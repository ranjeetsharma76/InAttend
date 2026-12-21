import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildMssqlConnectionString } from './setup-mssql-routes.js';

const GRANT_MANIFEST = JSON.parse(
  readFileSync(new URL('./setup-mssql-grant-manifest.json', import.meta.url), 'utf8')
);

function escapeIdent(name) {
  return `[${String(name).replace(/\]/g, ']]')}]`;
}

function makeStrongPassword() {
  return `Ia!${randomBytes(20).toString('base64url')}9z`;
}

export function buildIdentityNames(databaseName) {
  const safe = String(databaseName || 'inattend')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 48);
  return {
    boot: `${safe}_boot`,
    runtime: `${safe}_run`,
    company: `${safe}_co1`,
  };
}

export function buildTrustedRoutingEnvLines({ cfg, companyId, names, passwords }) {
  const makeUrl = (username, password) => buildMssqlConnectionString({
    ...cfg,
    authMode: 'sql',
    username,
    password,
  });
  const runtimeUrl = makeUrl(names.runtime, passwords.runtime);
  const bootUrl = makeUrl(names.boot, passwords.boot);
  const companyUrl = makeUrl(names.company, passwords.company);
  const companyMap = JSON.stringify({ [companyId]: companyUrl });
  return [
    'INATTEND_TRUSTED_TENANT_ROUTING=1',
    `DATABASE_URL=${runtimeUrl}`,
    `INATTEND_BOOTSTRAP_DATABASE_URL=${bootUrl}`,
    `INATTEND_COMPANY_DB_URLS=${companyMap}`,
  ];
}

export async function defaultMssqlProvisionIdentities(cfg, { companyId, tenantId }) {
  const sql = (await import('mssql')).default;
  const names = buildIdentityNames(cfg.database);
  const passwords = {
    boot: makeStrongPassword(),
    runtime: makeStrongPassword(),
    company: makeStrongPassword(),
  };

  const masterPool = new sql.ConnectionPool({
    server: cfg.server,
    port: cfg.instance ? undefined : cfg.port,
    database: 'master',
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
  });

  try {
    await masterPool.connect();
    for (const [key, login] of Object.entries(names)) {
      const pw = passwords[key].replace(/'/g, "''");
      await masterPool.request().query(
        `IF SUSER_ID(N'${login}') IS NULL CREATE LOGIN ${escapeIdent(login)} WITH PASSWORD=N'${pw}', CHECK_POLICY=ON, DEFAULT_DATABASE=${escapeIdent(cfg.database)}; ELSE ALTER LOGIN ${escapeIdent(login)} WITH PASSWORD=N'${pw}', CHECK_POLICY=ON;`
      );
    }
  } finally {
    await masterPool.close().catch(() => {});
  }

  const dbPool = new sql.ConnectionPool({
    server: cfg.server,
    port: cfg.instance ? undefined : cfg.port,
    database: cfg.database,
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
  });

  try {
    await dbPool.connect();
    for (const login of Object.values(names)) {
      await dbPool.request().query(
        `IF DATABASE_PRINCIPAL_ID(N'${login}') IS NULL CREATE USER ${escapeIdent(login)} FOR LOGIN ${escapeIdent(login)};`
      );
    }
    // Bind active tenant + company principal grant for the new company login
    if (companyId && tenantId) {
      await dbPool.request()
        .input('t', tenantId)
        .input('c', companyId)
        .input('p', names.company)
        .query(`
          IF OBJECT_ID(N'dbo.inattend_tenants') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.inattend_tenants WHERE id=@t)
            INSERT INTO dbo.inattend_tenants(id, name, status, created_at) VALUES(@t, N'Primary Tenant', N'Active', CONVERT(NVARCHAR(30),SYSUTCDATETIME(),126)+N'Z');
          IF OBJECT_ID(N'dbo.inattend_company_tenants') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.inattend_company_tenants WHERE company_id=@c AND tenant_id=@t)
            INSERT INTO dbo.inattend_company_tenants(company_id, tenant_id, approved_by, approved_at) VALUES(@c, @t, N'setup-wizard', CONVERT(NVARCHAR(30),SYSUTCDATETIME(),126)+N'Z');
          IF OBJECT_ID(N'dbo.inattend_company_principal_grants') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.inattend_company_principal_grants WHERE principal_name=@p AND company_id=@c)
            INSERT INTO dbo.inattend_company_principal_grants(principal_name, company_id) VALUES(@p, @c);
        `);
    }
    // Apply exact proven minimal grant manifest (no db_owner, no ddladmin, no audit_events UPDATE/DELETE, no legacy cleanup procs)
    for (const [roleKey, entries] of [
      ['boot', GRANT_MANIFEST.boot || []],
      ['runtime', GRANT_MANIFEST.runtime || []],
      ['company', GRANT_MANIFEST.company || []],
    ]) {
      const target = escapeIdent(names[roleKey]);
      const stmts = [];
      for (const entry of entries) {
        const sep = entry.indexOf(':');
        if (sep <= 0) continue;
        const perm = entry.slice(0, sep).trim();
        const qual = entry.slice(sep + 1).trim();
        const dot = qual.indexOf('.');
        if (dot <= 0) continue;
        const schema = qual.slice(0, dot).trim();
        const obj = qual.slice(dot + 1).trim();
        stmts.push(`IF OBJECT_ID(N'${schema}.${obj}') IS NOT NULL GRANT ${perm} ON OBJECT::${escapeIdent(schema)}.${escapeIdent(obj)} TO ${target};`);
      }
      if (stmts.length) await dbPool.request().query(stmts.join('\n'));
    }
  } finally {
    await dbPool.close().catch(() => {});
  }

  return {
    bootLogin: names.boot,
    runtimeLogin: names.runtime,
    companyLogin: names.company,
    tenantRoutingEnabled: true,
    envLines: companyId
      ? buildTrustedRoutingEnvLines({ cfg, companyId, names, passwords })
      : [],
  };
}
