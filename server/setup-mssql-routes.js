import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { baselineStatements, migrations } from './database.js';
import { translateSqlForProvider } from './db-dialect.js';
import { defaultMssqlProvisionIdentities } from './setup-mssql-identities.js';
import { provisionSingleMssqlIdentity } from './setup-mssql-single-identity-provision.js';
import { protectSingleIdentityConnection } from './mssql-single-identity-secret.js';
import { createWindowsOrgSecretStore } from './modules/integrations/windowsOrgSecretStore.js';
import { createManagedSqlSetup, verifyManagedSqlRuntime } from './setup-mssql-managed-login.js';
import { hashPassword } from './security.js';
import { seedNewTenantModuleFlags } from './modules/flags/flagsStore.js';
import {
  isSetupLocked,
  markSetupCompleted,
  readInstallState,
  resolveInstallStatePath,
  verifySetupToken,
} from './installation-lifecycle.js';

const adminSchema = z.object({
  displayName: z.string().trim().min(1).max(150),
  username: z.string().trim().min(3).max(100),
  password: z.string().min(12).max(256).regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/),
});

const mssqlConfigSchema = z.object({
  setupKey: z.string().min(1).max(256).optional(),
  server: z.string().trim().min(1).max(255),
  port: z.coerce.number().int().min(1).max(65535).optional().default(1433),
  instance: z.string().trim().max(64).optional().default(''),
  database: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_.-]+$/),
  authMode: z.enum(['sql', 'windows']).default('sql'),
  username: z.string().trim().max(128).optional().default(''),
  password: z.string().max(256).optional().default(''),
  managedId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  encrypt: z.boolean().optional().default(true),
  trustServerCertificate: z.boolean().optional().default(false),
  createDatabaseIfMissing: z.boolean().optional().default(false),
  companyName: z.string().trim().max(160).optional().default(''),
  skipOrganization: z.boolean().optional().default(false),
  admin: adminSchema.optional(),
});

export function buildMssqlConnectionUrl(cfg) {
  const host = cfg.instance ? `${cfg.server}\\${cfg.instance}` : `${cfg.server}:${cfg.port}`;
  const auth = cfg.authMode === 'sql'
    ? `${encodeURIComponent(cfg.username)}:${encodeURIComponent(cfg.password)}@`
    : '';
  const params = new URLSearchParams({
    encrypt: cfg.encrypt ? 'true' : 'false',
    trustServerCertificate: cfg.trustServerCertificate ? 'true' : 'false',
  });
  if (cfg.authMode === 'windows') params.set('integratedSecurity', 'true');
  return `mssql://${auth}${host}/${encodeURIComponent(cfg.database)}?${params.toString()}`;
}

export function buildMssqlConnectionString(cfg) {
  const serverPart = cfg.instance ? `${cfg.server}\\${cfg.instance}` : `${cfg.server},${cfg.port || 1433}`;
  const escapeVal = v => String(v || '').includes(';') ? `{${String(v).replace(/}/g, '}}')}}` : String(v || '');
  const parts = [
    `Server=${serverPart}`,
    `Database=${escapeVal(cfg.database)}`,
    ...(cfg.authMode === 'sql'
      ? [`User Id=${escapeVal(cfg.username)}`, `Password=${escapeVal(cfg.password)}`]
      : ['Integrated Security=true']),
    `Encrypt=${cfg.encrypt ? 'true' : 'false'}`,
    `TrustServerCertificate=${cfg.trustServerCertificate ? 'true' : 'false'}`,
  ];
  return parts.join(';') + ';';
}

function poolOpts(cfg, databaseOverride) {
  return {
    server: cfg.server,
    port: cfg.instance ? undefined : cfg.port,
    database: databaseOverride || cfg.database,
    user: cfg.authMode === 'sql' ? cfg.username : undefined,
    password: cfg.authMode === 'sql' ? cfg.password : undefined,
    connectionTimeout: 8000,
    requestTimeout: 15000,
    options: {
      instanceName: cfg.instance || undefined,
      encrypt: cfg.encrypt,
      trustServerCertificate: cfg.trustServerCertificate,
      trustedConnection: cfg.authMode === 'windows',
    },
  };
}

function escapeSqlIdent(name) {
  return `[${String(name).replace(/\]/g, ']]')}]`;
}

export async function defaultMssqlProbe(cfg) {
  const sql = (await import('mssql')).default;
  if (cfg.createDatabaseIfMissing) {
    const masterPool = new sql.ConnectionPool(poolOpts(cfg, 'master'));
    let exists = false;
    let productVersion = '';
    try {
      await masterPool.connect();
      const chk = await masterPool.request().input('db', cfg.database).query(
        "SELECT CONVERT(nvarchar(64),SERVERPROPERTY('ProductVersion')) AS product_version, DB_ID(@db) AS db_id"
      );
      productVersion = String(chk.recordset?.[0]?.product_version || '');
      exists = chk.recordset?.[0]?.db_id !== null && chk.recordset?.[0]?.db_id !== undefined;
    } finally {
      await masterPool.close().catch(() => {});
    }
    if (!exists) {
      return {
        ok: true,
        productVersion,
        databaseName: cfg.database,
        databaseId: null,
        databaseExists: false,
        willCreateDatabase: true,
        schemaVersion: null,
        rlsPolicies: 0,
        userCount: 0,
        companyCount: 0,
      };
    }
  }
  const pool = new sql.ConnectionPool(poolOpts(cfg));
  try {
    await pool.connect();
    const meta = await pool.request().query(
      "SELECT CONVERT(nvarchar(64),SERVERPROPERTY('ProductVersion')) AS product_version, DB_NAME() AS database_name, DB_ID() AS database_id, (SELECT COUNT(*) FROM sys.security_policies) AS rls_policies"
    );
    const row = meta.recordset?.[0] || {};
    let schemaVersion = null;
    try {
      const sv = await pool.request().query("SELECT MAX(version) AS max_version FROM dbo.schema_migrations");
      const v = Number(sv.recordset?.[0]?.max_version);
      if (Number.isSafeInteger(v)) schemaVersion = v;
    } catch {
      schemaVersion = null;
    }
    let userCount = null;
    let companyCount = null;
    try {
      const uc = await pool.request().query("SELECT (SELECT COUNT(*) FROM dbo.users) AS users_n, (SELECT COUNT(*) FROM dbo.companies) AS companies_n");
      userCount = Number(uc.recordset?.[0]?.users_n ?? 0);
      companyCount = Number(uc.recordset?.[0]?.companies_n ?? 0);
    } catch {
      userCount = null;
      companyCount = null;
    }
    return {
      ok: true,
      productVersion: String(row.product_version || ''),
      databaseName: String(row.database_name || cfg.database),
      databaseId: Number(row.database_id || 0),
      databaseExists: true,
      willCreateDatabase: false,
      schemaVersion,
      rlsPolicies: Number(row.rls_policies || 0),
      userCount,
      companyCount,
    };
  } finally {
    await pool.close().catch(() => {});
  }
}

export async function defaultMssqlCreateAndMigrate(cfg) {
  const sql = (await import('mssql')).default;
  const masterPool = new sql.ConnectionPool(poolOpts(cfg, 'master'));
  let created = false;
  try {
    await masterPool.connect();
    const chk = await masterPool.request().input('db', cfg.database).query('SELECT DB_ID(@db) AS db_id');
    if (chk.recordset?.[0]?.db_id === null || chk.recordset?.[0]?.db_id === undefined) {
      await masterPool.request().query(`CREATE DATABASE ${escapeSqlIdent(cfg.database)}`);
      created = true;
    }
  } finally {
    await masterPool.close().catch(() => {});
  }
  if (!created) return { createdDatabase: false, schemaVersion: null };

  const pool = new sql.ConnectionPool({ ...poolOpts(cfg), requestTimeout: 30000 });
  try {
    await pool.connect();
    const execSql = async (text, args = []) => {
      const req = pool.request();
      args.forEach((v, i) => req.input(`p${i}`, v === undefined ? null : v));
      const res = await req.query(translateSqlForProvider('mssql', String(text)));
      return res.recordset || [];
    };
    for (const stmt of baselineStatements) await execSql(stmt);
    await execSql('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL, applied_at VARCHAR(40) NOT NULL)');
    for (const m of migrations) {
      if (m.version === 68) continue;
      for (const stmt of m.statements || []) await execSql(stmt);
      if (m.run) await m.run(execSql, 'mssql');
      await execSql('INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)', [m.version, m.name, new Date().toISOString()]);
    }
    const maxV = await pool.request().query('SELECT MAX(version) AS v FROM dbo.schema_migrations');
    return { createdDatabase: true, schemaVersion: Number(maxV.recordset?.[0]?.v || 0) };
  } finally {
    await pool.close().catch(() => {});
  }
}

export function writeProtectedMssqlEnv(filePath, cfg, extraLines = []) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const secretKey = process.env.INATTEND_SECRET_KEY && process.env.INATTEND_SECRET_KEY.length >= 32
    ? process.env.INATTEND_SECRET_KEY
    : randomBytes(32).toString('hex');
  const hasCustomDbUrl = extraLines.some(l => l.startsWith('DATABASE_URL=')||l.startsWith('INATTEND_SQL_SECRET_REF='));
  const lines = [
    '# Generated by InAttend Setup Wizard. Protect ACLs (SYSTEM, Administrators, NT SERVICE\\InAttend).',
    'DB_PROVIDER=mssql',
    ...(hasCustomDbUrl ? [] : [`DATABASE_URL=${buildMssqlConnectionString(cfg)}`]),
    ...extraLines,
    `INATTEND_SECRET_KEY=${secretKey}`,
    'PORT=3000',
  ];
  const tmp = join(dir, `.env.mssql.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  writeFileSync(tmp, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, filePath);
}

const isLoopbackReq = req => {
  const addr = String(req?.socket?.remoteAddress || req?.ip || '').trim();
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
};

// Node's --env-file does not override inherited variables. A relaunch must use
// the just-written database configuration instead of stale parent credentials.
export function mssqlSetupRelaunchEnv(source=process.env){
 const env={...source,DB_PROVIDER:'mssql'};
 for(const key of ['DATABASE_URL','INATTEND_BOOTSTRAP_DATABASE_URL','INATTEND_COMPANY_DB_URLS','INATTEND_SINGLE_SQL_IDENTITY','INATTEND_SINGLE_SQL_COMPANIES','INATTEND_SQL_SECRET_REF','INATTEND_SQL_SECRET_DIR_B64','INATTEND_TRUSTED_TENANT_ROUTING','INATTEND_SETUP_KEY'])delete env[key];
 if(source.INATTEND_DESKTOP_SETUP==='1'&&source.INATTEND_SERVICE_HOST!=='1')env.INATTEND_DESKTOP_AUTOSTOP='1';else delete env.INATTEND_DESKTOP_AUTOSTOP;
 delete env.INATTEND_DESKTOP_SETUP;
 return env;
}

function describeMssqlProbeError(err, cfg) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  if (/self[- ]signed|unable to verify|certificate|tls|ssl/i.test(msg)) {
    return 'TLS certificate validation failed. For local/dev SQL Server with a self-signed certificate, check "Trust server certificate" and retry.';
  }
  if (/failed to open the explicitly specified database|cannot open database/i.test(msg) || Number(err?.number) === 4060) {
    return `Database "${cfg.database}" does not exist or this login cannot open it. Check "Create database if it does not exist" to create it automatically, or pick an existing database.`;
  }
  if (code === 'ELOGIN' || /login failed/i.test(msg)) {
    return 'SQL Server rejected the login. Verify the username and password, and confirm the login is enabled and unlocked.';
  }
  if (code === 'ESOCKET' || code === 'ETIMEOUT' || code === 'EINSTLOOKUP' || /failed to connect/i.test(msg)) {
    return `Cannot reach SQL Server at ${cfg.server}${cfg.instance ? `\\${cfg.instance}` : `:${cfg.port}`}. Verify the host, port, and SQL Server TCP/IP service.`;
  }
  if (code === 'EREQUEST' || Number(err?.number) === 229) {
    return 'Connected to SQL Server, but could not run setup actions (check CREATE DATABASE or table permissions).';
  }
  return `SQL Server connection test failed${code ? ` (${code})` : ''}. Verify host, port, TLS settings, and credentials.`;
}

export async function defaultMssqlProvision(cfg, { admin, companyName, skipOrganization }) {
  const sql = (await import('mssql')).default;
  const pool = new sql.ConnectionPool({
    server: cfg.server,
    port: cfg.instance ? undefined : cfg.port,
    database: cfg.database,
    user: cfg.authMode === 'sql' ? cfg.username : undefined,
    password: cfg.authMode === 'sql' ? cfg.password : undefined,
    connectionTimeout: 8000,
    requestTimeout: 10000,
    options: {
      instanceName: cfg.instance || undefined,
      encrypt: cfg.encrypt,
      trustServerCertificate: cfg.trustServerCertificate,
      trustedConnection: cfg.authMode === 'windows',
    },
  });
  try {
    await pool.connect();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const check = await new sql.Request(tx).query("SELECT (SELECT COUNT(*) FROM dbo.users) AS users_n, (SELECT COUNT(*) FROM dbo.companies) AS companies_n");
      if (Number(check.recordset?.[0]?.users_n || 0) > 0) {
        await tx.rollback();
        return { initialAdminProvisioned: false, organizationProvisioned: false, reason: 'existing_users' };
      }
      const companyId = randomUUID();
      const userId = randomUUID();
      const now = new Date().toISOString();
      const effectiveOrgName = (!skipOrganization && companyName) ? companyName : 'Primary Organization';
      const defaultTz = process.env.INATTEND_DEFAULT_TIME_ZONE || 'Asia/Kolkata';

      const req = () => new sql.Request(tx);
      await req().input('id', 'initial').query('IF NOT EXISTS (SELECT 1 FROM dbo.setup_lock WHERE id=@id) INSERT INTO dbo.setup_lock(id) VALUES(@id)');
      await req().input('id', companyId).input('name', effectiveOrgName).input('now', now)
        .query('INSERT INTO dbo.companies(id,name,created_at) VALUES(@id,@name,@now)');
      await req().input('id', userId).input('cid', companyId).input('u', admin.username.toLowerCase())
        .input('dn', admin.displayName).input('ph', hashPassword(admin.password)).input('role', 'admin')
        .query('INSERT INTO dbo.users(id,company_id,username,display_name,password_hash,role) VALUES(@id,@cid,@u,@dn,@ph,@role)');
      for (const role of ['hr_admin', 'attendance_admin', 'system_admin']) {
        await req().input('id', randomUUID()).input('uid', userId).input('cid', companyId).input('r', role).input('now', now)
          .query('INSERT INTO dbo.role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(@id,@uid,@cid,@r,@now,@uid)');
      }
      await req().input('id', randomUUID()).input('cid', companyId).input('tz', defaultTz).input('now', now)
        .query("INSERT INTO dbo.sites(id,company_id,code,name,time_zone,status,created_at) VALUES(@id,@cid,N'MAIN',N'Main site',@tz,N'Active',@now)");
      const txExec = async (text, args = []) => {
        const r = req();
        args.forEach((v, i) => r.input(`p${i}`, v === undefined ? null : v));
        const out = await r.query(translateSqlForProvider('mssql', String(text)));
        return out.recordset || [];
      };
      await seedNewTenantModuleFlags(txExec, companyId, userId);
      await req().input('id', randomUUID()).input('cid', companyId).input('aid', userId).input('now', now)
        .query("INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(@id,@cid,@aid,N'organization.created',@cid,@now)");
      await tx.commit();
      return {
        initialAdminProvisioned: true,
        organizationProvisioned: !skipOrganization && Boolean(companyName),
        organizationName: effectiveOrgName,
        companyId,
        tenantId: companyId,
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  } finally {
    await pool.close().catch(() => {});
  }
}

export function registerMssqlSetupRoutes(app, { db, setupKey = '', limit, wrap, probe = defaultMssqlProbe, createAndMigrate = defaultMssqlCreateAndMigrate, provision = defaultMssqlProvision, singleIdentitySetup = process.env.INATTEND_EXPERIMENTAL_SINGLE_SQL_SETUP === '1', provisionIdentities = singleIdentitySetup ? provisionSingleMssqlIdentity : defaultMssqlProvisionIdentities, singleIdentitySecretDirectory=process.env.INATTEND_SQL_SECRET_DIR, secretStoreFactory, managedLogin, verifyManagedRuntime=verifyManagedSqlRuntime, statePath, envOutputPath }) {
  const resolvedState = resolveInstallStatePath({ statePath, sqlitePath: db?.sqlitePath });
  const resolvedEnvPath = resolve(envOutputPath || process.env.INATTEND_MSSQL_ENV_OUTPUT || join(process.cwd(), '.env.mssql'));
  let generatedToken = '';
  const hasEnvKey = typeof setupKey === 'string' && setupKey.length >= 32;
  const getActiveSetupKey = () => (hasEnvKey ? setupKey : generatedToken);
  const getTokenSource = () => (hasEnvKey ? 'env' : generatedToken ? 'local' : 'none');
  const tokenFromReq = (req, body) => String(req.get('X-InAttend-Setup-Token') || body?.setupKey || '');
  const managed = singleIdentitySetup && (managedLogin || (process.platform==='win32' && typeof singleIdentitySecretDirectory==='string' && isAbsolute(singleIdentitySecretDirectory) ? createManagedSqlSetup({directory:singleIdentitySecretDirectory,storeFactory:secretStoreFactory}) : null));

  app.get('/api/setup/lifecycle', wrap(async (req, res) => {
    const state = readInstallState(resolvedState);
    const locked = isSetupLocked(state);
    const activeKey = getActiveSetupKey();
    res.json({
      lifecycleState: state?.lifecycleState || 'UNINITIALIZED',
      locked,
      activeDialect: state?.activeDialect || db?.provider || 'sqlite',
      setupTokenConfigured: activeKey.length >= 32,
      activeTokenSource: getTokenSource(),
      canGenerateLocalToken: !locked && !hasEnvKey && isLoopbackReq(req),
      mssqlSetupEnabled: true,
      mssqlIdentityModel: singleIdentitySetup ? 'single' : 'legacy',
      managedSqlSetupAvailable: Boolean(managed),
      hasExternalState: Boolean(state),
    });
  }));

  app.post('/api/setup/generate-token', limit, wrap(async (req, res) => {
    if (!isLoopbackReq(req)) {
      return res.status(403).json({ error: 'Local setup token generation is only allowed from localhost.' });
    }
    const state = readInstallState(resolvedState);
    if (isSetupLocked(state)) {
      return res.status(409).json({ error: `Setup is locked (state: ${state.lifecycleState}).` });
    }
    if (hasEnvKey) {
      return res.status(409).json({ error: 'A setup token is already configured in the server environment.' });
    }
    generatedToken = randomBytes(32).toString('hex');
    res.status(201).json({ token: generatedToken, length: generatedToken.length, source: 'local' });
  }));

  app.post('/api/setup/mssql/managed-login', limit, wrap(async (req,res)=>{
    const cfg=mssqlConfigSchema.parse(req.body);
    if(!isLoopbackReq(req))return res.status(403).json({error:'Temporary SQL setup is only available on localhost.'});
    const auth=verifySetupToken({provided:tokenFromReq(req,cfg),configured:getActiveSetupKey(),state:readInstallState(resolvedState)});
    if(!auth.ok)return res.status(auth.status).json({error:auth.error});
    if(!managed||cfg.authMode!=='sql'||cfg.username||cfg.password||cfg.managedId||!cfg.createDatabaseIfMissing)return res.status(400).json({error:'Automatic temporary SQL setup requires a new database and Windows SQL administrator access.'});
    try{return res.status(201).json(await managed.prepare(cfg))}catch(err){return res.status(err.status===409?409:400).json({error:err.status===409?'A temporary SQL setup login is already prepared.':'Automatic temporary SQL login preparation failed. If cleanup could not be confirmed, ask a SQL administrator to inspect the server before retrying.'})}
  }));

  app.post('/api/setup/mssql/managed-login/remove', limit, wrap(async (req,res)=>{
    const cfg=mssqlConfigSchema.parse(req.body);
    if(!isLoopbackReq(req))return res.status(403).json({error:'Temporary SQL setup is only available on localhost.'});
    const auth=verifySetupToken({provided:tokenFromReq(req,cfg),configured:getActiveSetupKey(),state:readInstallState(resolvedState)});
    if(!auth.ok)return res.status(auth.status).json({error:auth.error});
    if(!managed||!cfg.managedId)return res.status(400).json({error:'No managed temporary SQL login was supplied.'});
    try{return res.json(await managed.remove(cfg.managedId,cfg))}catch{return res.status(400).json({error:'Temporary SQL login removal could not be confirmed. Contact a SQL administrator.'})}
  }));

  app.post('/api/setup/mssql/test', limit, wrap(async (req, res) => {
    let cfg = mssqlConfigSchema.parse(req.body);
    const state = readInstallState(resolvedState);
    const auth = verifySetupToken({ provided: tokenFromReq(req, cfg), configured: getActiveSetupKey(), state });
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
    if(cfg.managedId){try{if(!managed)throw Error();cfg=await managed.resolve(cfg.managedId,cfg)}catch{return res.status(400).json({error:'Managed temporary SQL login does not match this setup.'})}}
    if (cfg.authMode === 'sql' && !cfg.username) {
      return res.status(400).json({ error: 'SQL username is required for SQL authentication.' });
    }
    try {
      const info = await probe(cfg);
      res.json(info);
    } catch (err) {
      res.status(400).json({ error: describeMssqlProbeError(err, cfg) });
    }
  }));

  app.post('/api/setup/mssql/save', limit, wrap(async (req, res) => {
    let cfg = mssqlConfigSchema.parse(req.body);
    const state = readInstallState(resolvedState);
    const auth = verifySetupToken({ provided: tokenFromReq(req, cfg), configured: getActiveSetupKey(), state });
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
    if(cfg.managedId){try{if(!managed)throw Error();cfg=await managed.resolve(cfg.managedId,cfg)}catch{return res.status(400).json({error:'Managed temporary SQL login does not match this setup.'})}}
    if (cfg.authMode === 'sql' && (!cfg.username || !cfg.password)) {
      return res.status(400).json({ error: 'SQL username and password are required for SQL authentication.' });
    }
    let info;
    try {
      info = await probe(cfg);
    } catch (err) {
      return res.status(400).json({ error: describeMssqlProbeError(err, cfg) });
    }
    if(singleIdentitySetup&&(!cfg.createDatabaseIfMissing||!info.willCreateDatabase||!cfg.admin)){
      return res.status(400).json({error:'Single-identity setup requires a new database and an initial administrator.'});
    }
    if(singleIdentitySetup&&(typeof singleIdentitySecretDirectory!=='string'||!isAbsolute(singleIdentitySecretDirectory)||/[\r\n]/.test(singleIdentitySecretDirectory))){
      return res.status(400).json({error:'Single-identity setup requires a protected Windows secret directory for the service account.'});
    }
    if(singleIdentitySetup){
      try{const directory=lstatSync(singleIdentitySecretDirectory);if(!directory.isDirectory()||directory.isSymbolicLink()||(process.platform!=='win32'&&!secretStoreFactory))throw new Error('Invalid directory.');const store=(secretStoreFactory||createWindowsOrgSecretStore)({directory:singleIdentitySecretDirectory});if(typeof store.check!=='function')throw new Error('Secret-store preflight unavailable.');await store.check();}
      catch{return res.status(400).json({error:'The protected Windows secret directory is unavailable or has unsafe permissions.'})}
    }
    let createdDb = { createdDatabase: false, schemaVersion: info.schemaVersion };
    if (cfg.createDatabaseIfMissing && info.willCreateDatabase) {
      try {
        createdDb = await createAndMigrate(cfg);
      } catch (err) {
        return res.status(400).json({ error: describeMssqlProbeError(err, cfg) });
      }
    }
    let provisioned = { initialAdminProvisioned: false, organizationProvisioned: false };
    if (cfg.admin && (info.userCount === 0 || createdDb.createdDatabase)) {
      try {
        provisioned = await provision(cfg, {
          admin: cfg.admin,
          companyName: cfg.companyName,
          skipOrganization: cfg.skipOrganization,
        });
      } catch (err) {
        return res.status(400).json({ error: describeMssqlProbeError(err, cfg) });
      }
    }
    let identities = null;
    if (createdDb.createdDatabase && provisioned.companyId) {
      try {
        identities = await provisionIdentities(cfg, {
          companyId: provisioned.companyId,
          tenantId: provisioned.tenantId || provisioned.companyId,
        },singleIdentitySetup?{protectConnection:identity=>protectSingleIdentityConnection(identity,singleIdentitySecretDirectory,secretStoreFactory)}:undefined);
        if(singleIdentitySetup&&!identities.envLines?.some(line=>line.startsWith('INATTEND_SQL_SECRET_REF=')))identities=await protectSingleIdentityConnection(identities,singleIdentitySecretDirectory,secretStoreFactory);
      } catch (err) {
        return res.status(400).json({ error: describeMssqlProbeError(err, cfg) });
      }
    }
    if(singleIdentitySetup&&(!createdDb.createdDatabase||!provisioned.initialAdminProvisioned||!provisioned.companyId||!identities?.envLines?.some(line=>line.startsWith('INATTEND_SQL_SECRET_REF=')))){
      return res.status(400).json({error:'Setup did not establish the protected application SQL identity. The setup login has not been removed; ask a SQL administrator to inspect the incomplete installation.'});
    }
    const finalSchemaVersion = createdDb.schemaVersion ?? info.schemaVersion;
    writeProtectedMssqlEnv(resolvedEnvPath, cfg, identities?.envLines || []);
    markSetupCompleted(resolvedState, {
      activeDialect: 'mssql',
      tokenDigest: auth.digest,
      databaseName: info.databaseName,
      schemaVersion: finalSchemaVersion,
    });
    generatedToken = '';
    let temporaryLogin=null;
    if(cfg.managedId){
      try{await verifyManagedRuntime(cfg,identities,{directory:singleIdentitySecretDirectory,storeFactory:secretStoreFactory});await managed.remove(cfg.managedId,cfg);temporaryLogin={status:'removed',username:cfg.username}}
      catch{temporaryLogin={status:'cleanup_pending',username:cfg.username}}
    }
    res.status(201).json({
      ok: true,
      restartRequired: true,
      createdDatabase: createdDb.createdDatabase,
      configPath: resolvedEnvPath,
      databaseName: info.databaseName,
      schemaVersion: finalSchemaVersion,
      rlsPolicies: info.rlsPolicies,
      initialAdminProvisioned: provisioned.initialAdminProvisioned,
      organizationProvisioned: provisioned.organizationProvisioned,
      organizationName: provisioned.organizationName || (cfg.companyName || null),
      temporaryLogin,
      identities: identities ? {
        ...(identities.applicationLogin ? {applicationLogin:identities.applicationLogin} : {}),
        bootLogin: identities.bootLogin,
        runtimeLogin: identities.runtimeLogin,
        companyLogin: identities.companyLogin,
        tenantRoutingEnabled: identities.tenantRoutingEnabled,
      } : null,
      note: createdDb.createdDatabase
        ? `Created database "${info.databaseName}", initialized schema v${finalSchemaVersion}, provisioned administrator and ${identities?.applicationLogin ? 'one application SQL login' : 'restricted SQL identities'}, and locked setup.`
        : provisioned.initialAdminProvisioned
          ? 'Administrator account created, SQL Server configuration saved, and setup token locked.'
          : 'SQL Server configuration saved and setup token locked (existing users preserved).',
    });
  }));

  app.post('/api/setup/relaunch', limit, wrap(async (req, res) => {
    if (!isLoopbackReq(req)) {
      return res.status(403).json({ error: 'Automatic relaunch is only allowed from localhost.' });
    }
    const state = readInstallState(resolvedState);
    if (!state || state.lifecycleState !== 'COMPLETED' || state.activeDialect !== 'mssql') {
      return res.status(409).json({ error: 'SQL Server setup is not completed yet.' });
    }
    res.status(202).json({ ok: true, relaunching: true });
    setTimeout(() => {
      try {
        const child = spawn(
          process.execPath,
          [`--env-file=${resolvedEnvPath}`, 'server/index.js'],
          {
            cwd: process.cwd(),
            detached: true,
            stdio: 'ignore',
            env: mssqlSetupRelaunchEnv(),
          }
        );
        child.unref();
      } finally {
        process.exit(0);
      }
    }, 350);
  }));

  return { getActiveSetupKey, clearGeneratedToken: () => { generatedToken = ''; } };
}
