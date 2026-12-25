import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import {
  hashSetupToken,
  isSetupLocked,
  markSetupCompleted,
  readInstallState,
  verifySetupToken,
} from '../server/installation-lifecycle.js';
import { buildMssqlConnectionUrl, registerMssqlSetupRoutes, mssqlSetupRelaunchEnv } from '../server/setup-mssql-routes.js';
import { buildIdentityNames, buildTrustedRoutingEnvLines } from '../server/setup-mssql-identities.js';

const TOKEN = 'a'.repeat(40);

for(const mode of ['managed','cleanup failure','manual'])test(`single identity setup ${mode} handles temporary login cleanup safely`,async()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-managed-route-')),events=[];
 const app=express();app.use(express.json());const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
 const id='b'.repeat(32),username='inattend_setup_'+id;
 const managed={prepare:async()=>({managedId:id,username}),resolve:async(_id,cfg)=>({...cfg,password:'temporary-secret'}),remove:async()=>{events.push('remove');if(mode==='cleanup failure')throw Error('cleanup failed')}};
 registerMssqlSetupRoutes(app,{db:{provider:'sqlite'},setupKey:TOKEN,limit:(_req,_res,next)=>next(),wrap,singleIdentitySetup:true,singleIdentitySecretDirectory:dir,secretStoreFactory:()=>({check:async()=>{}}),managedLogin:managed,statePath:join(dir,'state.json'),envOutputPath:join(dir,'.env'),
  probe:async()=>({databaseName:'fresh',willCreateDatabase:true,rlsPolicies:0}),createAndMigrate:async()=>({createdDatabase:true,schemaVersion:142}),
  provision:async()=>({initialAdminProvisioned:true,organizationProvisioned:true,companyId:'company'}),
  provisionIdentities:async()=>({applicationLogin:'fresh_app',envLines:['INATTEND_SQL_SECRET_REF=sql-app-'+ 'c'.repeat(32)]}),
  verifyManagedRuntime:async()=>{events.push('verify');assert.equal(readInstallState(join(dir,'state.json')).lifecycleState,'COMPLETED')},
 });
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base=`http://127.0.0.1:${server.address().port}`;
 const payload={server:'localhost',database:'fresh',authMode:'sql',username:mode==='manual'?'shared_admin':username,password:mode==='manual'?'existing-secret':'',createDatabaseIfMissing:true,admin:{displayName:'Fixture',username:'fixture',password:'StrongPassword!99'},...(mode==='manual'?{}:{managedId:id})};
 try{
  const post=(path,body,token=TOKEN)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',...(token?{'X-InAttend-Setup-Token':token}:{})},body:JSON.stringify(body)});
  const noToken=await post('/api/setup/mssql/managed-login',{...payload,username:'',password:'',managedId:undefined},'');assert.equal(noToken.status,403);
  const shared=await post('/api/setup/mssql/managed-login',{...payload,username:'shared_admin',password:'',managedId:undefined});assert.equal(shared.status,400);
  const response=await post('/api/setup/mssql/save',payload);assert.equal(response.status,201);const body=await response.json();
  assert.equal(body.temporaryLogin?.status,mode==='manual'?undefined:mode==='cleanup failure'?'cleanup_pending':'removed');
  assert.deepEqual(events,mode==='manual'?[]:['verify','remove']);assert.doesNotMatch(JSON.stringify(body),/temporary-secret|existing-secret/);
  assert.doesNotMatch(readFileSync(join(dir,'.env'),'utf8'),/temporary-secret|existing-secret/);
 }finally{server.close();rmSync(dir,{recursive:true,force:true})}
});

test('installer relaunch lets its newly written database settings override inherited credentials',()=>{
 const source={DATABASE_URL:'stale',INATTEND_COMPANY_DB_URLS:'stale',INATTEND_SQL_SECRET_REF:'stale',INATTEND_SINGLE_SQL_IDENTITY:'1',INATTEND_SETUP_KEY:TOKEN,PORT:'3000'};
 const env=mssqlSetupRelaunchEnv(source);assert.equal(env.DB_PROVIDER,'mssql');assert.equal(env.PORT,'3000');
 assert.equal(env.DATABASE_URL,undefined);assert.equal(env.INATTEND_COMPANY_DB_URLS,undefined);assert.equal(env.INATTEND_SQL_SECRET_REF,undefined);assert.equal(env.INATTEND_SINGLE_SQL_IDENTITY,undefined);assert.equal(env.INATTEND_SETUP_KEY,undefined);assert.equal(source.DATABASE_URL,'stale');
 const desktop=mssqlSetupRelaunchEnv({INATTEND_DESKTOP_SETUP:'1'});assert.equal(desktop.INATTEND_DESKTOP_AUTOSTOP,'1');assert.equal(desktop.INATTEND_DESKTOP_SETUP,undefined);
 const service=mssqlSetupRelaunchEnv({INATTEND_DESKTOP_SETUP:'1',INATTEND_SERVICE_HOST:'1',INATTEND_DESKTOP_AUTOSTOP:'1'});assert.equal(service.INATTEND_DESKTOP_AUTOSTOP,undefined);
});

test('single identity installer requires a new database and an initial administrator before creating anything',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-single-installer-'));let touched=false;
 const app=express();app.use(express.json());
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
 registerMssqlSetupRoutes(app,{db:{provider:'sqlite'},setupKey:TOKEN,limit:(_req,_res,next)=>next(),wrap,singleIdentitySetup:true,statePath:join(dir,'state.json'),envOutputPath:join(dir,'.env'),probe:async()=>({databaseName:'fresh',willCreateDatabase:true}),createAndMigrate:async()=>{touched=true}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/setup/mssql/save`,{method:'POST',headers:{'content-type':'application/json','X-InAttend-Setup-Token':TOKEN},body:JSON.stringify({server:'localhost',database:'fresh',authMode:'sql',username:'setup',password:'password',createDatabaseIfMissing:true})});
  assert.equal(response.status,400);assert.equal(touched,false);
 }finally{server.close();rmSync(dir,{recursive:true,force:true})}
});

test('single identity installer checks protected storage before creating the database',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-storage-preflight-'));let touched=false;
 const app=express();app.use(express.json());const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
 registerMssqlSetupRoutes(app,{db:{provider:'sqlite'},setupKey:TOKEN,limit:(_req,_res,next)=>next(),wrap,singleIdentitySetup:true,singleIdentitySecretDirectory:dir,secretStoreFactory:()=>({check:async()=>{throw new Error('unsafe')}}),statePath:join(dir,'state.json'),envOutputPath:join(dir,'.env'),probe:async()=>({databaseName:'fresh',willCreateDatabase:true}),createAndMigrate:async()=>{touched=true}});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/setup/mssql/save`,{method:'POST',headers:{'content-type':'application/json','X-InAttend-Setup-Token':TOKEN},body:JSON.stringify({server:'localhost',database:'fresh',authMode:'sql',username:'setup',password:'password',createDatabaseIfMissing:true,admin:{displayName:'Fixture',username:'fixture',password:'StrongPassword!99'}})});
  assert.equal(response.status,400);assert.match((await response.json()).error,/unsafe permissions/);assert.equal(touched,false);
 }finally{server.close();rmSync(dir,{recursive:true,force:true})}
});

test('installation lifecycle persists state, rejects replay, and locks after completion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inattend-lifecycle-'));
  const statePath = join(dir, 'installation-state.json');
  try {
    assert.equal(readInstallState(statePath), null);
    assert.equal(isSetupLocked(null), false);

    const ok = verifySetupToken({ provided: TOKEN, configured: TOKEN, state: null });
    assert.equal(ok.ok, true);
    assert.equal(ok.digest, hashSetupToken(TOKEN));

    assert.equal(verifySetupToken({ provided: 'short', configured: TOKEN, state: null }).status, 403);
    assert.equal(verifySetupToken({ provided: TOKEN, configured: 'short', state: null }).status, 403);

    const saved = markSetupCompleted(statePath, {
      activeDialect: 'mssql',
      tokenDigest: ok.digest,
      databaseName: 'inattend_local',
      schemaVersion: 135,
    });
    assert.equal(saved.lifecycleState, 'COMPLETED');
    assert.equal(isSetupLocked(readInstallState(statePath)), true);
    assert.equal(verifySetupToken({ provided: TOKEN, configured: TOKEN, state: readInstallState(statePath) }).status, 409);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildMssqlConnectionUrl encodes sql and windows auth modes cleanly', () => {
  const sqlUrl = buildMssqlConnectionUrl({
    server: 'localhost',
    port: 1433,
    instance: '',
    database: 'inattend_local',
    authMode: 'sql',
    username: 'app_user',
    password: 'p@ss:word/1',
    encrypt: true,
    trustServerCertificate: false,
  });
  assert.match(sqlUrl, /^mssql:\/\/app_user:p%40ss%3Aword%2F1@localhost:1433\/inattend_local\?/);
  assert.match(sqlUrl, /encrypt=true/);
  assert.match(sqlUrl, /trustServerCertificate=false/);

  const winUrl = buildMssqlConnectionUrl({
    server: 'sql.corp',
    port: 1433,
    instance: 'INST1',
    database: 'inattend',
    authMode: 'windows',
    encrypt: true,
    trustServerCertificate: true,
  });
  assert.match(winUrl, /^mssql:\/\/sql\.corp\\INST1\/inattend\?/);
  assert.match(winUrl, /integratedSecurity=true/);
});

test('setup mssql routes enforce token, save protected env, lock state, and never leak password', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inattend-setup-api-'));
  const statePath = join(dir, 'state.json');
  const envOutputPath = join(dir, '.env.mssql');
  const app = express();
  app.use(express.json());
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  registerMssqlSetupRoutes(app, {
    db: { provider: 'sqlite' },
    setupKey: TOKEN,
    limit: (_req, _res, next) => next(),
    wrap,
    statePath,
    envOutputPath,
    probe: async () => ({
      ok: true,
      productVersion: '16.0.1000.6',
      databaseName: 'inattend_local',
      databaseId: 7,
      schemaVersion: 135,
      rlsPolicies: 0,
    }),
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const lifecycle0 = await (await fetch(`${base}/api/setup/lifecycle`)).json();
    assert.equal(lifecycle0.mssqlSetupEnabled, true);
    assert.equal(lifecycle0.locked, false);

    const unauth = await fetch(`${base}/api/setup/mssql/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ server: 'localhost', database: 'inattend_local', authMode: 'windows' }),
    });
    assert.equal(unauth.status, 403);

    const tested = await fetch(`${base}/api/setup/mssql/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-InAttend-Setup-Token': TOKEN },
      body: JSON.stringify({ server: 'localhost', database: 'inattend_local', authMode: 'windows' }),
    });
    assert.equal(tested.status, 200);
    assert.equal((await tested.json()).schemaVersion, 135);

    const savedRes = await fetch(`${base}/api/setup/mssql/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-InAttend-Setup-Token': TOKEN },
      body: JSON.stringify({
        server: 'localhost',
        database: 'inattend_local',
        authMode: 'sql',
        username: 'inattend_app',
        password: 'SuperSecretPassword!99',
        encrypt: true,
        trustServerCertificate: false,
      }),
    });
    assert.equal(savedRes.status, 201);
    const savedBodyText = await savedRes.text();
    assert.ok(!savedBodyText.includes('SuperSecretPassword!99'));
    assert.match(readFileSync(envOutputPath, 'utf8'), /DB_PROVIDER=mssql/);

    // Subsequent attempt is locked out
    const replay = await fetch(`${base}/api/setup/mssql/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-InAttend-Setup-Token': TOKEN },
      body: JSON.stringify({ server: 'localhost', database: 'inattend_local', authMode: 'windows' }),
    });
    assert.equal(replay.status, 409);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local token generator works on loopback only when unlocked and no env key is set', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inattend-gen-token-'));
  const statePath = join(dir, 'state.json');
  const envOutputPath = join(dir, '.env.mssql');
  const app = express();
  app.use(express.json());
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  registerMssqlSetupRoutes(app, {
    db: { provider: 'sqlite' },
    setupKey: '',
    limit: (_req, _res, next) => next(),
    wrap,
    statePath,
    envOutputPath,
    probe: async () => ({ ok: true, productVersion: '16.0', databaseName: 'inattend_local', databaseId: 7, schemaVersion: 135, rlsPolicies: 0 }),
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const lc = await (await fetch(`${base}/api/setup/lifecycle`)).json();
    assert.equal(lc.canGenerateLocalToken, true);
    assert.equal(lc.activeTokenSource, 'none');

    const gen = await fetch(`${base}/api/setup/generate-token`, { method: 'POST' });
    assert.equal(gen.status, 201);
    const { token } = await gen.json();
    assert.equal(token.length, 64);

    const tested = await fetch(`${base}/api/setup/mssql/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-InAttend-Setup-Token': token },
      body: JSON.stringify({ server: 'localhost', database: 'inattend_local', authMode: 'windows' }),
    });
    assert.equal(tested.status, 200);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mssql save provisions admin and optional org only when target DB has zero users', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inattend-prov-'));
  const statePath = join(dir, 'state.json');
  const envOutputPath = join(dir, '.env.mssql');
  let provisionedArg = null;
  const app = express();
  app.use(express.json());
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  registerMssqlSetupRoutes(app, {
    db: { provider: 'sqlite' },
    setupKey: TOKEN,
    limit: (_req, _res, next) => next(),
    wrap,
    statePath,
    envOutputPath,
    probe: async () => ({ ok: true, productVersion: '16.0', databaseName: 'fresh_db', databaseId: 9, schemaVersion: 135, rlsPolicies: 0, userCount: 0, companyCount: 0 }),
    provision: async (_cfg, payload) => {
      provisionedArg = payload;
      return { initialAdminProvisioned: true, organizationProvisioned: false, organizationName: 'Primary Organization' };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/setup/mssql/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-InAttend-Setup-Token': TOKEN },
      body: JSON.stringify({
        server: 'localhost',
        database: 'fresh_db',
        authMode: 'windows',
        skipOrganization: true,
        admin: { displayName: 'Alice Admin', username: 'alice', password: 'StrongPassword!99' },
      }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.initialAdminProvisioned, true);
    assert.equal(body.organizationProvisioned, false);
    assert.equal(provisionedArg.skipOrganization, true);
    assert.equal(provisionedArg.admin.username, 'alice');
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mssql save creates and migrates missing database when createDatabaseIfMissing is true', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inattend-createdb-'));
  const statePath = join(dir, 'state.json');
  const envOutputPath = join(dir, '.env.mssql');
  const order = [];
  const app = express();
  app.use(express.json());
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  registerMssqlSetupRoutes(app, {
    db: { provider: 'sqlite' },
    setupKey: TOKEN,
    limit: (_req, _res, next) => next(),
    wrap,
    statePath,
    envOutputPath,
    probe: async () => ({ ok: true, productVersion: '16.0', databaseName: 'inattendE', databaseExists: false, willCreateDatabase: true, schemaVersion: null, rlsPolicies: 0, userCount: 0, companyCount: 0 }),
    createAndMigrate: async () => { order.push('createAndMigrate'); return { createdDatabase: true, schemaVersion: 135 }; },
    provision: async () => { order.push('provision'); return { initialAdminProvisioned: true, organizationProvisioned: true, organizationName: 'Acme', companyId: '11111111-1111-4111-8111-111111111111', tenantId: '11111111-1111-4111-8111-111111111111' }; },
    provisionIdentities: async (_cfg, { companyId }) => {
      order.push('provisionIdentities');
      const names = buildIdentityNames('inattendE');
      const envLines = buildTrustedRoutingEnvLines({
        cfg: { server: 'localhost', port: 1433, instance: '', database: 'inattendE', encrypt: true, trustServerCertificate: true },
        companyId,
        names,
        passwords: { boot: 'b'.repeat(24), runtime: 'r'.repeat(24), company: 'c'.repeat(24) },
      });
      return { bootLogin: names.boot, runtimeLogin: names.runtime, companyLogin: names.company, tenantRoutingEnabled: true, envLines };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/setup/mssql/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-InAttend-Setup-Token': TOKEN },
      body: JSON.stringify({
        server: 'localhost',
        database: 'inattendE',
        authMode: 'windows',
        createDatabaseIfMissing: true,
        companyName: 'Acme',
        admin: { displayName: 'Bob Admin', username: 'bob', password: 'StrongPassword!99' },
      }),
    });
    assert.equal(res.status, 201);
    const raw = await res.text();
    assert.ok(!raw.includes('bbbbbbbbbbbb'));
    const body = JSON.parse(raw);
    assert.equal(body.createdDatabase, true);
    assert.equal(body.schemaVersion, 135);
    assert.equal(body.identities.bootLogin, 'inattende_boot');
    assert.equal(body.identities.runtimeLogin, 'inattende_run');
    assert.equal(body.identities.companyLogin, 'inattende_co1');
    assert.deepEqual(order, ['createAndMigrate', 'provision', 'provisionIdentities']);
    const envContent = readFileSync(envOutputPath, 'utf8');
    assert.match(envContent, /INATTEND_TRUSTED_TENANT_ROUTING=1/);
    assert.match(envContent, /INATTEND_BOOTSTRAP_DATABASE_URL=/);
    assert.match(envContent, /INATTEND_COMPANY_DB_URLS=/);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('setup grant manifest excludes audit_events UPDATE/DELETE and legacy cleanup procs', async () => {
  const { SINGLE_ORG_FORBIDDEN_RUNTIME_PROCS } = await import('../scripts/lib/mssql-single-org-grant-candidate.mjs');
  const forbidden = new Set(SINGLE_ORG_FORBIDDEN_RUNTIME_PROCS.map(p => String(p).toLowerCase()));
  const manifest = JSON.parse(readFileSync(new URL('../server/setup-mssql-grant-manifest.json', import.meta.url), 'utf8'));
  assert.ok(manifest.boot.length > 0 && manifest.runtime.length > 0 && manifest.company.length > 0);
  for (const entries of [manifest.boot, manifest.runtime, manifest.company]) {
    for (const e of entries) {
      const [perm, qual] = e.split(':');
      const obj = qual.split('.')[1].toLowerCase();
      assert.ok(!(obj === 'audit_events' && ['UPDATE', 'DELETE'].includes(perm)), `Forbidden audit grant: ${e}`);
      assert.ok(!(perm === 'EXECUTE' && forbidden.has(obj)), `Forbidden legacy proc grant: ${e}`);
    }
  }
});
