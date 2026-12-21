import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as openpgp from 'openpgp';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { createInMemorySftpStore } from '../server/modules/integrations/sftpTransport.js';
import { checkMissingFileDeadMansSwitch } from '../server/modules/integrations/sftpSyncEngine.js';
import { decryptInboundPgp, encryptOutboundPgp } from '../server/modules/integrations/pgpAdapter.js';
import { BUILTIN_MAPPING_PROFILES } from '../shared/imports/canonicalTemplates.js';

const ORIGIN = 'http://localhost:5173';
const PW = 'Testing-Password-2026!';
const SETUP_KEY = 'Test-only-setup-key-123456789012345';

async function setupBatch4Env(t) {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: SETUP_KEY });
  app.locals.mockSftpStores = new Map();
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(async () => {
    await new Promise(r => server.close(r));
    await db.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const req = (path, method = 'GET', body, cookie, headers = {}) =>
    fetch(base + path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  const login = async username =>
    (await req('/api/login', 'POST', { username, password: PW })).headers.get('set-cookie').split(';')[0];

  assert.equal((await req('/api/setup', 'POST', { setupKey: SETUP_KEY, companyName: 'Acme Edge Corp', username: 'admin', displayName: 'System Admin', password: PW })).status, 201);
  const admin = await login('admin');
  const companyId = (await db.query("SELECT id FROM companies WHERE name='Acme Edge Corp'"))[0].id;
  const siteId = (await (await req('/api/org/sites', 'POST', { code: 'BLR', name: 'Bengaluru HQ', timeZone: 'Asia/Kolkata' }, admin)).json()).id;

  const setModules = async (patch, reason) => {
    const entitlements = Object.fromEntries(Object.entries(patch).filter(([, v]) => v).map(([k]) => [k, true]));
    if (Object.keys(entitlements).length) {
      await req(`/api/platform/tenants/${companyId}/entitlements`, 'PUT', { entitlements, reason }, admin);
    }
    const modState = await (await req('/api/admin/modules', 'GET', undefined, admin)).json();
    const changes = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, { enabled: Boolean(v) }]));
    return req('/api/admin/modules', 'PUT', {
      scope: 'tenant',
      changes,
      rowVersions: modState.rowVersions,
      reason,
    }, admin);
  };

  return { db, app, req, login, admin, companyId, siteId, setModules };
}

test('mapping list paginates and filters within the active company',async t=>{
 const {db,req,admin,companyId,setModules}=await setupBatch4Env(t);
 assert.equal((await setModules({INT_HRIS_SYNC:true},'Enable mapping test')).status,200);
 const other=randomUUID(),now=new Date().toISOString();
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[other,'Other company',now]);
 for(let i=0;i<33;i++)await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),companyId,companyId,'WORKDAY','SITE',`CODE-${String(i).padStart(2,'0')}`,`SITE-${i}`,now]);
 await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),companyId,null,'WORKDAY','SITE','CODE-SHARED','SHARED',now]);
 await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),companyId,other,'WORKDAY','SITE','CODE-FOREIGN','FOREIGN',now]);
 const response=await req('/api/integrations/code-mappings?page=2&pageSize=10&search=CODE&externalSource=WORKDAY&category=SITE','GET',undefined,admin);
 assert.equal(response.status,200);const body=await response.json();assert.equal(body.total,34);assert.equal(body.mappings.length,10);assert.equal(body.mappings[0].externalCode,'CODE-10');assert.ok(body.mappings.every(x=>x.companyId===companyId||x.companyId===null));
 const last=await (await req('/api/integrations/code-mappings?page=4&pageSize=10&search=CODE','GET',undefined,admin)).json();assert.equal(last.total,34);assert.equal(last.mappings.length,4);assert.ok(last.mappings.some(x=>x.companyId===null));
 assert.equal((await req('/api/integrations/code-mappings?pageSize=101','GET',undefined,admin)).status,400);
 assert.equal((await req('/api/integrations/code-mappings?sortBy=invalid','GET',undefined,admin)).status,400);
});

test('Batch 4: Module gating, disable lock, SSRF/host-key, SFTP atomic sync, PGP, DLQ retry, Workday matrix, and Sealed exports', async t => {
  const { db, app, req, login, admin, companyId, siteId, setModules } = await setupBatch4Env(t);

  // 1. Built-in Workday matrix profile includes WID & semicolon-delimited MATRIX managers
  const wdProfile = BUILTIN_MAPPING_PROFILES.find(p => p.id === 'builtin:workday_matrix');
  assert.ok(wdProfile);
  assert.equal(wdProfile.lookupKey, 'external_person_id');
  assert.equal(wdProfile.mapping.WID.target, 'external_person_id');
  assert.equal(wdProfile.mapping.MatrixManagerEmail.target, 'rel:MATRIX');
  assert.equal(wdProfile.mapping.MatrixManagerEmail.delimiter, ';');

  // 2. INT_HRIS_SYNC defaults to OFF -> 403 MODULE_NOT_ENTITLED / MODULE_DISABLED on SFTP endpoints
  const gatedRes = await req('/api/integrations/connections', 'GET', undefined, admin);
  assert.equal(gatedRes.status, 403);
  assert.ok(['MODULE_NOT_ENTITLED', 'MODULE_DISABLED'].includes((await gatedRes.json()).code));

  // Enable INT_HRIS_SYNC + INT_PAYROLL_CONNECTOR + MOD_PERIOD_CLOSE
  const enableRes = await setModules({ INT_HRIS_SYNC: true, INT_PAYROLL_CONNECTOR: true, MOD_PERIOD_CLOSE: true }, 'Enable Batch 4');
  assert.equal(enableRes.status, 200);

  // 3. Static routes before /:id (never mistaken for UUID param)
  assert.equal((await req('/api/integrations/code-mappings/unmapped', 'GET', undefined, admin)).status, 200);
  assert.equal((await req('/api/integrations/exports/templates', 'GET', undefined, admin)).status, 200);

  // 4. SSRF rejection for private/loopback/metadata IPs
  for (const badHost of ['127.0.0.1', '10.0.0.1', '192.168.1.5', '169.254.169.254', 'localhost']) {
    const r = await req('/api/integrations/connections/test', 'POST', {
      host: badHost, port: 22, username: 'sftpuser', authMethod: 'PASSWORD', secret: 'secret',
    }, admin);
    assert.equal(r.status, 400, `Expected SSRF 400 for ${badHost}`);
    assert.equal((await r.json()).code, 'SSRF_BLOCKED_HOST');
  }

  // 5. Create SFTP connection + verify secret_ciphertext never leaks + SSH host-key fingerprint mismatch check
  const connRes = await req('/api/integrations/connections', 'POST', {
    scope: 'company',
    name: 'SuccessFactors SFTP',
    externalSource: 'SUCCESSFACTORS',
    direction: 'BIDIRECTIONAL',
    transport: 'SFTP',
    host: 'sftp.partner.example.com',
    port: 22,
    username: 'sf_svc',
    authMethod: 'PASSWORD',
    secret: 'SuperSecretSftp#2026',
    knownHostFingerprint: 'SHA256:expectedValidFingerprint',
    inboundPath: '/inbound',
    outboundPath: '/outbound',
    archivePath: '/archive',
    requireReadyMarker: true,
    expectedIntervalMinutes: 60,
  }, admin);
  assert.equal(connRes.status, 201);
  const conn = await connRes.json();
  assert.equal(conn.hasSecret, true);
  assert.equal(conn.secret_ciphertext, undefined);
  assert.equal(conn.secret, undefined);
  const changedDestination=await req('/api/integrations/connections/test','POST',{
    connectionId:conn.id,host:'other.example.com',port:22,username:'sf_svc',authMethod:'PASSWORD',knownHostFingerprint:'SHA256:expectedValidFingerprint',
  },admin);
  assert.equal(changedDestination.status,400);
  assert.equal((await changedDestination.json()).code,'CONNECTION_DETAILS_CHANGED');
  const changedSavedDestination=await req(`/api/integrations/connections/${conn.id}`,'PUT',{...conn,host:'other.example.com'},admin);
  assert.equal(changedSavedDestination.status,400);
  assert.equal((await changedSavedDestination.json()).code,'CONNECTION_DETAILS_CHANGED');

  // Attach mock SFTP store with wrong host key first -> must fail HOST_KEY_MISMATCH
  const mockStore = createInMemorySftpStore({ hostFingerprint: 'SHA256:tamperedHostKey' });
  app.locals.mockSftpStores.set(conn.id, mockStore);
  const badKeyRes = await req('/api/integrations/connections/test', 'POST', {
    connectionId: conn.id, host: 'sftp.partner.example.com', port: 22, username: 'sf_svc',
    authMethod: 'PASSWORD', knownHostFingerprint: 'SHA256:expectedValidFingerprint',
  }, admin);
  assert.equal(badKeyRes.status, 403);
  assert.equal((await badKeyRes.json()).code, 'HOST_KEY_MISMATCH');

  // Fix fingerprint & verify test passes
  mockStore.hostFingerprint = 'SHA256:expectedValidFingerprint';
  const okKeyRes = await req('/api/integrations/connections/test', 'POST', {
    connectionId: conn.id, host: 'sftp.partner.example.com', port: 22, username: 'sf_svc',
    authMethod: 'PASSWORD', knownHostFingerprint: 'SHA256:expectedValidFingerprint',
  }, admin);
  assert.equal(okKeyRes.status, 200);
  assert.equal((await okKeyRes.json()).ok, true);

  // Seed mapping for MGR1's cost center so MGR1 creates cleanly while EMP1 quarantines on CC-UNMAPPED
  assert.equal((await req('/api/integrations/code-mappings', 'POST', {
    scope: 'company',
    externalSource: 'SUCCESSFACTORS',
    category: 'COST_CENTER',
    externalCode: 'CC-ENG-EXT',
    internalCode: 'CC-ENG',
  }, admin)).status, 201);

  // 6. Atomic SFTP inbound (.tmp ignored, .ready gate honored, missing COST_CENTER + missing manager quarantined to DLQ)
  const sfCsv = [
    'SFID,EmployeeCode,EmployeeName,EmployeeEmail,JoiningDate,BaseLocation,EmployeeDepartment,CostCenterCode,EmployeeStatus,TeamManagerEmail',
    'SF-MGR1,MGR1,Priya Nair,priya.nair@acme.test,2024-01-01,BLR,ENG,CC-ENG-EXT,Active,',
    'SF-EMP1,EMP1,Rohan Das,rohan.das@acme.test,2024-02-01,BLR,ENG,CC-UNMAPPED,Active,kiran@acme.test',
  ].join('\n');

  // .tmp file must be ignored; CSV without .ready must be ignored when requireReadyMarker=true
  mockStore.seedFile('/inbound', 'employees.csv.tmp', sfCsv);
  mockStore.seedFile('/inbound', 'employees.csv', sfCsv);
  const preSync = await req(`/api/integrations/connections/${conn.id}/run-sync`, 'POST', { auditNote: 'Before ready' }, admin);
  assert.equal(preSync.status, 200);
  assert.equal((await preSync.json()).processedFiles, 0);

  // Seed .ready marker -> triggers ingest of employees.csv + archives both files
  mockStore.seedFile('/inbound', 'employees.csv.ready', 'ready\n');
  const sync1 = await req(`/api/integrations/connections/${conn.id}/run-sync`, 'POST', { auditNote: 'Ready sync 1' }, admin, { 'Idempotency-Key': 'sync-run-1' });
  assert.equal(sync1.status, 200);
  const sync1Json = await sync1.json();
  assert.equal(sync1Json.processedFiles, 1);
  assert.equal(sync1Json.runs[0].createdCount, 1);
  assert.equal(sync1Json.runs[0].dlqCount, 1);
  assert.equal(mockStore.files.has('/inbound/employees.csv'), false);
  assert.equal(mockStore.files.has('/archive/employees.csv'), true);

  // Re-seeding identical checksum CSV must skip as duplicate without re-importing
  mockStore.seedFile('/inbound', 'employees_dup.csv', sfCsv);
  mockStore.seedFile('/inbound', 'employees_dup.csv.ready', 'ready\n');
  const syncDup = await req(`/api/integrations/connections/${conn.id}/run-sync`, 'POST', { auditNote: 'Dup check' }, admin, { 'Idempotency-Key': 'sync-run-dup' });
  assert.equal(syncDup.status, 200);
  const syncDupJson = await syncDup.json();
  assert.equal(syncDupJson.skippedDuplicates, 1);
  assert.equal(syncDupJson.processedFiles, 0);

  const originalScoped=db.scopedTransaction,dlqScopes=[],integrationScopes=[];
  db.scopedTransaction=(identity,fn)=>originalScoped(identity,q=>fn(async(sql,args=[])=>{if(sql.includes('integration_dlq'))dlqScopes.push(identity.company_id);if(sql.includes('integration_connections')||sql.includes('external_code_mappings'))integrationScopes.push(identity.company_id);return q(sql,args)}));
  const dlqBefore = await (await req('/api/integrations/dlq?status=OPEN', 'GET', undefined, admin)).json();
  assert.equal(dlqBefore.items.length, 1);
  assert.equal(dlqBefore.items[0].error_code, 'UNMAPPED_COST_CENTER');
  const foreignCompany=randomUUID(),foreignRun=randomUUID(),foreignDlq=randomUUID(),foreignConnection=randomUUID(),foreignMapping=randomUUID(),foreignNow=new Date().toISOString();
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[foreignCompany,'Foreign',foreignNow]);
  await db.query('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,transport,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[foreignConnection,companyId,foreignCompany,'Foreign feed','SUCCESSFACTORS','SFTP',foreignNow,foreignNow]);
  assert.equal((await req(`/api/integrations/connections/${foreignConnection}`,'DELETE',undefined,admin)).status,404);
  assert.equal((await req(`/api/integrations/connections/${foreignConnection}`,'PUT',conn,admin)).status,404);
  assert.equal((await req(`/api/integrations/connections/${foreignConnection}/run-sync`,'POST',{},admin)).status,404);
  assert.equal((await req('/api/integrations/connections/test','POST',{connectionId:foreignConnection,host:'sftp.partner.example.com',port:22,username:'sf_svc',authMethod:'PASSWORD'},admin)).status,404);
  await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[foreignMapping,companyId,foreignCompany,'SUCCESSFACTORS','COST_CENTER','FOREIGN','FOREIGN',foreignNow]);
  assert.equal((await req(`/api/integrations/code-mappings/${foreignMapping}`,'DELETE',undefined,admin)).status,404);
  assert.equal((await req(`/api/integrations/code-mappings/${foreignMapping}`,'PUT',{externalSource:'SUCCESSFACTORS',category:'COST_CENTER',externalCode:'FOREIGN',internalCode:'CHANGED'},admin)).status,404);
  const adminId=(await db.query("SELECT id FROM users WHERE username='admin'"))[0].id;
  await db.query('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),adminId,foreignCompany,'system_admin',foreignNow,adminId]);
  const otherHeaders={'x-company-id':foreignCompany};
  const sharedConnection=randomUUID(),sharedMapping=randomUUID();
  await db.query('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,transport,created_at,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[sharedConnection,companyId,'Shared fixture','GENERIC','MANUAL_ONLY',foreignNow,foreignNow]);
  await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[sharedMapping,companyId,'GENERIC','SITE','SHARED','SHARED',foreignNow]);
  const otherConnections=await (await req('/api/integrations/connections','GET',undefined,admin,otherHeaders)).json();
  assert.ok(!otherConnections.connections.some(x=>x.id===conn.id));
  assert.ok(otherConnections.connections.some(x=>x.id===sharedConnection));
  assert.ok(otherConnections.connections.some(x=>x.id===foreignConnection));
  const otherMappings=await (await req('/api/integrations/code-mappings','GET',undefined,admin,otherHeaders)).json();
  assert.ok(otherMappings.mappings.some(x=>x.id===foreignMapping));
  assert.ok(otherMappings.mappings.some(x=>x.companyId===null));
  assert.ok(integrationScopes.includes(foreignCompany));
  await db.query("INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_checksum_sha256,status,audit_note,created_by,created_at) VALUES(?,?,?,?,?,?,?,'COMMITTED','test',?,?)",[foreignRun,foreignCompany,companyId,'EMPLOYEES','LIVE','SUCCESSFACTORS','foreign-checksum','test',foreignNow]);
  await db.query('INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,raw_row_json,created_at) VALUES(?,?,?,?,?,?,?,?)',[foreignDlq,foreignCompany,foreignRun,1,'FOREIGN','Foreign','{}',foreignNow]);
  assert.equal((await req('/api/integrations/dlq/retry-selected','POST',{ids:[foreignDlq]},admin)).status,404);
  assert.equal((await req(`/api/integrations/dlq/${foreignDlq}/dismiss`,'POST',{reason:'Foreign row'},admin)).status,404);

  // 7. Add COST_CENTER mapping, verify retry now creates employee & quarantines on missing manager, then insert manager & retry -> succeeds!
  const mapRes = await req('/api/integrations/code-mappings', 'POST', {
    scope: 'company',
    externalSource: 'SUCCESSFACTORS',
    category: 'COST_CENTER',
    externalCode: 'CC-UNMAPPED',
    internalCode: 'CC-OPS',
  }, admin);
  assert.equal(mapRes.status, 201);

  // First retry resolves CC-UNMAPPED, creates SF-EMP1, and records MANAGER_EMAIL_NOT_FOUND for kiran@acme.test
  const retry1 = await (await req('/api/integrations/dlq/retry-all', 'POST', {}, admin)).json();
  assert.equal(retry1.resolvedCount, 0);
  assert.equal(retry1.failedCount, 1);
  const dlqMid = await (await req('/api/integrations/dlq?status=OPEN', 'GET', undefined, admin)).json();
  assert.equal(dlqMid.items[0].error_code, 'MANAGER_EMAIL_NOT_FOUND');

  // Create manager kiran@acme.test, then retry selected DLQ row -> succeeds!
  assert.equal((await req('/api/employees', 'POST', {
    employeeNumber: 'MGR2', externalPersonId: 'SF-MGR2', displayName: 'Kiran Rao', email: 'kiran@acme.test', siteId, hireDate: '2024-01-01',
  }, admin)).status, 201);

  const retry2 = await (await req('/api/integrations/dlq/retry-selected', 'POST', { ids: [dlqMid.items[0].id] }, admin)).json();
  assert.equal(retry2.resolvedCount, 1);
  assert.equal(retry2.failedCount, 0);
  assert.ok(dlqScopes.length>0);
  assert.ok(dlqScopes.every(company=>company===companyId));
  db.scopedTransaction=originalScoped;

  const empRohan = await db.query("SELECT cost_center_code FROM employees WHERE company_id=? AND external_person_id='SF-EMP1'", [companyId]);
  assert.equal(empRohan[0].cost_center_code, 'CC-OPS');

  // 8. OpenPGP encrypt/decrypt adapter round-trip + encrypted SFTP .csv.pgp ingest
  const { publicKey, privateKey } = await openpgp.generateKey({
    type: 'rsa', rsaBits: 2048, userIDs: [{ name: 'inAttend Test', email: 'pgp@inattend.test' }],
  });
  process.env.TEST_BATCH4_PGP_PRIV = privateKey;
  t.after(() => { delete process.env.TEST_BATCH4_PGP_PRIV; });

  const samplePlain = [
    'SFID,EmployeeCode,EmployeeName,EmployeeEmail,JoiningDate,BaseLocation,EmployeeDepartment,CostCenterCode,EmployeeStatus',
    'SF-PGP1,PGP1,Meera Sen,meera.sen@acme.test,2024-03-01,BLR,ENG,CC-ENG-EXT,Active',
  ].join('\n');
  const cipherArmored = await encryptOutboundPgp(samplePlain, publicKey);
  assert.ok(cipherArmored.includes('BEGIN PGP MESSAGE'));
  const decryptedRoundTrip = await decryptInboundPgp(cipherArmored, { privateKeyArmored: privateKey });
  assert.equal(decryptedRoundTrip, samplePlain);

  // Update connection with PGP enabled + publicKey + privateKeyRef, and drop encrypted .csv.pgp on mock SFTP
  const updConn = await req(`/api/integrations/connections/${conn.id}`, 'PUT', {
    ...conn,
    pgpEnabled: true,
    pgpPublicKeyArmored: publicKey,
    pgpPrivateKeyRef: 'TEST_BATCH4_PGP_PRIV',
    rowVersion: conn.rowVersion,
  }, admin);
  assert.equal(updConn.status, 200);
  mockStore.seedFile('/inbound', 'pgp_batch.csv.pgp', cipherArmored);
  mockStore.seedFile('/inbound', 'pgp_batch.csv.pgp.ready', 'ready\n');
  const pgpSync = await req(`/api/integrations/connections/${conn.id}/run-sync`, 'POST', { auditNote: 'PGP SFTP ingest' }, admin);
  assert.equal(pgpSync.status, 200);
  const pgpJson = await pgpSync.json();
  assert.equal(pgpJson.processedFiles, 1);
  assert.equal(pgpJson.runs[0].pgpEncrypted, true);
  assert.equal(pgpJson.runs[0].createdCount, 1);

  // 9. Missing-file dead-man's-switch dedupe + disable lock while RUNNING sync exists
  await db.query('UPDATE integration_connections SET last_success_at=?, last_missing_alert_at=NULL WHERE id=?', ['2020-01-01T00:00:00.000Z', conn.id]);
  const alerts1 = await checkMissingFileDeadMansSwitch(db, { nowMs: Date.now(), companyId });
  assert.equal(alerts1.length, 1);
  const alerts2 = await checkMissingFileDeadMansSwitch(db, { nowMs: Date.now() + 60_000, companyId });
  assert.equal(alerts2.length, 0, 'Dedupes repeat missing-file alerts until next success');

  // RUNNING sync run blocks disabling INT_HRIS_SYNC with 409 MODULE_DISABLE_BLOCKED
  const runningId = randomUUID();
  await db.query(
    "INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_checksum_sha256,status,audit_note,created_by,created_at) VALUES(?,?,?,?,?,?,?,'RUNNING','In-flight SFTP job',?,?)",
    [runningId, companyId, companyId, 'EMPLOYEES', 'LIVE', 'SUCCESSFACTORS', 'abc', 'admin', new Date().toISOString()]
  );
  const blockedDisable = await setModules({ INT_HRIS_SYNC: false }, 'Try disabling while running');
  assert.equal(blockedDisable.status, 409);
  assert.equal((await blockedDisable.json()).code, 'MODULE_DISABLE_BLOCKED');
  await db.query("UPDATE integration_sync_runs SET status='COMMITTED' WHERE id=?", [runningId]);

  // 10. Sealed Outbound Exports: Open period 409 guard, cross-midnight SF_EXTERNAL_TIME_DATA rule, SF_OT_NON_RECURRING seqNumber, RETRO_DELTA (v2 - v1), formula neutralization, atomic SFTP+PGP push
  await req('/api/admin-users', 'POST', { username: 'prep2', displayName: 'Prep Two', password: PW, roles: ['attendance_admin'] }, admin);
  const prepCookie = await login('prep2');
  await req('/api/payroll/policies', 'POST', { effectiveFrom: '2025-01-01', reason: 'Policy' }, admin);
  const attPolicyId = randomUUID();
  await db.query(
    'INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,punch_mode,auto_break_minutes,break_threshold_minutes,geofence_max_accuracy_m,row_version,reason,created_at,created_by) VALUES(?,?,?,?,?,0,360,100,1,?,?,?)',
    [attPolicyId, companyId, '2025-01-01', 180, 'FIRST_LAST', 'OT policy', new Date().toISOString(), 'admin']
  );

  const empTarget = await db.query("SELECT id FROM employees WHERE company_id=? AND external_person_id='SF-EMP1'", [companyId]);
  const empTargetId = empTarget[0].id;
  await db.query("UPDATE employees SET cost_center_code='=SUM(1,2)' WHERE company_id=? AND external_person_id='SF-PGP1'", [companyId]);

  const period = '2025-02';
  const allActiveEmps = await db.query("SELECT id FROM employees WHERE company_id=? AND status='Active'", [companyId]);
  let targetSameDayRosterId = '';

  for (const eRow of allActiveEmps) {
    const sh = {
      employeeId: eRow.id, date: '2025-02-10',
      shiftStart: '2025-02-10T03:30:00.000Z', shiftEnd: '2025-02-10T12:00:00.000Z',
      captureStart: '2025-02-10T03:00:00.000Z', captureEnd: '2025-02-10T15:00:00.000Z', graceMinutes: 0,
    };
    const rRes = await req('/api/rosters', 'POST', sh, admin);
    const rText = await rRes.text();
    assert.equal(rRes.status, 201, rText);
    const rJson = JSON.parse(rText);
    if (eRow.id === empTargetId) targetSameDayRosterId = rJson.id;
    for (const [dir, at] of [['IN', sh.shiftStart], ['OUT', sh.shiftEnd]]) {
      await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',
        [randomUUID(), companyId, eRow.id, at, dir, 'Test', new Date().toISOString()]);
    }
  }

  // Cross-midnight shift for SF-EMP1 (2025-02-11 22:00 IST -> 2025-02-12 06:00 IST)
  const nightShift = {
    employeeId: empTargetId, date: '2025-02-11',
    shiftStart: '2025-02-11T16:30:00.000Z', shiftEnd: '2025-02-12T00:30:00.000Z',
    captureStart: '2025-02-11T16:00:00.000Z', captureEnd: '2025-02-12T01:00:00.000Z', graceMinutes: 0,
  };
  assert.equal((await req('/api/rosters', 'POST', nightShift, admin)).status, 201);
  for (const [dir, at] of [['IN', nightShift.shiftStart], ['OUT', nightShift.shiftEnd]]) {
    await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',
      [randomUUID(), companyId, empTargetId, at, dir, 'Test', new Date().toISOString()]);
  }

  const draftId = (await (await req('/api/payroll/drafts', 'POST', { period }, admin)).json()).id;
  const unsealedPreview = await req('/api/integrations/exports/preview', 'POST', { periodKey: period, templateType: 'PAYROLL_LOP_SUMMARY' }, admin);
  assert.equal(unsealedPreview.status, 409);
  assert.equal((await unsealedPreview.json()).code, 'PERIOD_NOT_SEALED');

  assert.equal((await req(`/api/payroll/drafts/${draftId}/reconciliation`, 'POST', { state: 'Closing', reasonCode: 'review', reason: 'Close Feb' }, admin)).status, 204);
  const snap1 = (await (await req(`/api/payroll/drafts/${draftId}/snapshots`, 'POST', {}, prepCookie)).json()).id;
  const ver1 = (await (await req(`/api/payroll/drafts/${draftId}/calculation-versions`, 'POST', { snapshotId: snap1 }, prepCookie)).json()).id;
  const seal1Res = await req(`/api/payroll/drafts/${draftId}/seal`, 'POST', { calculationVersionId: ver1, rosterComplete: true, certify: true, reason: 'Seal v1' }, admin);
  assert.equal(seal1Res.status, 201, await seal1Res.text());

  // Verify SF_EXTERNAL_TIME_DATA cross-midnight endDate rule
  const sfTimePreview = await (await req('/api/integrations/exports/preview', 'POST', { periodKey: period, templateType: 'SF_EXTERNAL_TIME_DATA' }, admin)).json();
  const empTimeRows = sfTimePreview.previewRows.filter(r => r[1] === 'SF-EMP1');
  assert.equal(empTimeRows.length, 2);
  const sameDayRow = empTimeRows.find(r => r[2] === '2025-02-10');
  const nightRow = empTimeRows.find(r => r[2] === '2025-02-11');
  assert.equal(sameDayRow[4], '', 'Same-day SF ExternalTimeData endDate MUST be blank');
  assert.equal(nightRow[4], '2025-02-12', 'Cross-midnight SF ExternalTimeData endDate MUST be populated');
  assert.ok(sfTimePreview.adminNote.includes('SF Admin Alerts'));

  const localPush = await (await req('/api/integrations/exports/push', 'POST', {
    periodKey: period, templateType: 'PAYROLL_LOP_SUMMARY',
  }, admin, { 'Idempotency-Key': 'exp-v1-local' })).json();
  assert.ok(localPush.csvText.includes("'=SUM(1,2)"));

  // CA/Tally can be downloaded without an SFTP connection in attendance-only mode.
  await db.query("INSERT INTO custom_field_definitions(id,company_id,tenant_id,slot_key,label,data_type,is_enabled,include_in_export,updated_at) VALUES(?,?,?,?,?,'TEXT',1,1,?)", [randomUUID(), companyId, companyId, 'cf_01', 'Reference', new Date().toISOString()]);
  await db.query("UPDATE employees SET cf_01=? WHERE company_id=? AND id=?", ['=HYPERLINK("bad")', companyId, empTargetId]);
  for (const templateType of ['GENERIC_CA_MUSTER', 'TALLY_ZOHO_SUMMARY']) {
    const response = await req('/api/integrations/exports/push', 'POST', { periodKey: period, templateType }, admin, { 'Idempotency-Key': `sme-${templateType}` });
    assert.equal(response.status, 201, await response.clone().text());
    const data = await response.json();
    assert.equal(data.deliveredTransport, 'MANUAL_DOWNLOAD');
    assert.match(data.csvText, /"cf_01"/);
    assert.match(data.csvText, /"snapshot_version"/);
    assert.match(data.csvText, /'\=HYPERLINK/);
    assert.match(data.csvText, /"present_days"/);
  }

  // Reopen, add an unpunched shift + confirmed absence for SF-EMP1 + approved 120m OT, reseal v2, and verify RETRO_DELTA (v2 - v1)
  assert.equal((await req(`/api/payroll/drafts/${draftId}/reconciliation`, 'POST', { state: 'Reopened', reasonCode: 'correction', reason: 'Add absence and OT correction' }, admin)).status, 204);
  const absentShift = {
    employeeId: empTargetId, date: '2025-02-14',
    shiftStart: '2025-02-14T03:30:00.000Z', shiftEnd: '2025-02-14T12:00:00.000Z',
    captureStart: '2025-02-14T03:00:00.000Z', captureEnd: '2025-02-14T12:30:00.000Z', graceMinutes: 0,
  };
  assert.equal((await req('/api/rosters', 'POST', absentShift, admin)).status, 201);
  assert.equal((await req('/api/payroll/absences', 'POST', { employeeId: empTargetId, date: '2025-02-14', reason: 'Confirmed unplanned absence' }, admin)).status, 201);

  const { attendanceEvidence } = await import('../server/attendance-policy.js');
  const evHash = (await attendanceEvidence(db.query, companyId, targetSameDayRosterId)).hash;
  const otPolicies = await db.query('SELECT id FROM attendance_policies WHERE company_id=? LIMIT 1', [companyId]);
  await db.query(
    "INSERT INTO overtime_requests(id,company_id,roster_id,employee_id,policy_id,requested_minutes,evidence_hash,reason,status,submitted_by,submitted_at,decided_by,decided_at,decision_reason) VALUES(?,?,?,?,?,?,?,?,'Approved',?,?,?,?,?)",
    [randomUUID(), companyId, targetSameDayRosterId, empTargetId, otPolicies[0].id, 120, evHash, 'Approved release OT', 'admin', new Date().toISOString(), 'admin', new Date().toISOString(), 'Approved']
  );

  assert.equal((await req(`/api/payroll/drafts/${draftId}/reconciliation`, 'POST', { state: 'Closing', reasonCode: 'review', reason: 'Reclose Feb' }, admin)).status, 204);
  const snap2 = (await (await req(`/api/payroll/drafts/${draftId}/snapshots`, 'POST', {}, prepCookie)).json()).id;
  const ver2 = (await (await req(`/api/payroll/drafts/${draftId}/calculation-versions`, 'POST', { snapshotId: snap2 }, prepCookie)).json()).id;
  const seal2Res = await req(`/api/payroll/drafts/${draftId}/seal`, 'POST', { calculationVersionId: ver2, rosterComplete: true, certify: true, reason: 'Seal v2' }, admin);
  assert.equal(seal2Res.status, 201, await seal2Res.text());

  // Add OT_PAY_COMPONENT mapping, preview SF_OT_NON_RECURRING + RETRO_DELTA, verify deterministic seqNumber & deltaHrs=2
  await req('/api/integrations/code-mappings', 'POST', {
    scope: 'company',
    externalSource: 'SUCCESSFACTORS', category: 'OT_PAY_COMPONENT', externalCode: 'PC_OT_150', internalCode: 'OT_REGULAR',
  }, admin);
  const otDeltaPreview = await (await req('/api/integrations/exports/preview', 'POST', {
    periodKey: period, templateType: 'SF_OT_NON_RECURRING', retroDelta: true,
  }, admin)).json();
  assert.equal(otDeltaPreview.isRetroDelta, true);
  assert.equal(otDeltaPreview.snapshotVersion, 2);
  assert.equal(otDeltaPreview.previousSnapshotVersion, 1);
  assert.equal(otDeltaPreview.previewRows.length, 1);
  assert.equal(otDeltaPreview.previewRows[0][1], 'PC_OT_150');
  assert.equal(otDeltaPreview.previewRows[0][2], 2);
  assert.equal(otDeltaPreview.previewRows[0][5], 20250202);

  // Push sealed export via SFTP + PGP -> writes encrypted .csv.pgp + .ready to /outbound
  const foreignPush=await req('/api/integrations/exports/push','POST',{
    periodKey:period,templateType:'PAYROLL_LOP_SUMMARY',retroDelta:true,connectionId:foreignConnection,
  },admin);
  assert.equal(foreignPush.status,404);
  const sftpPush = await req('/api/integrations/exports/push', 'POST', {
    periodKey: period, templateType: 'PAYROLL_LOP_SUMMARY', retroDelta: true, connectionId: conn.id,
  }, admin, { 'Idempotency-Key': 'exp-v2-sftp' });
  assert.equal(sftpPush.status, 201);
  const sftpPushJson = await sftpPush.json();
  assert.equal(sftpPushJson.deliveredTransport, 'SFTP_PUSH');
  assert.ok(sftpPushJson.filename.endsWith('.csv.pgp'));
  assert.equal(mockStore.files.has(`/outbound/${sftpPushJson.filename}`), true);
  assert.equal(mockStore.files.has(`/outbound/${sftpPushJson.filename}.ready`), true);

  const encryptedOutbound = mockStore.files.get(`/outbound/${sftpPushJson.filename}`).content.toString('utf8');
  const decryptedOutbound = await decryptInboundPgp(encryptedOutbound, { privateKeyArmored: privateKey });
  assert.match(decryptedOutbound, /"external_person_id","payroll_code"/);
  assert.ok(decryptedOutbound.includes('RETRO_DELTA'));
  assert.ok(decryptedOutbound.includes('SF-EMP1'));
});
