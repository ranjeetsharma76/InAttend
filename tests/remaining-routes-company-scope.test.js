import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { invalidateFlagsCache } from '../server/modules/flags/flagsCache.js';
import { triggerTransactionalEvent } from '../server/analytics-alerts.js';
import { withPostgresCompanyScope, createScopedTransaction } from '../server/db-tenant-scope.js';

const setupKey = '0123456789abcdef0123456789abcdef';
const origin = 'http://localhost:3000';

async function startFixture(t) {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const rawQuery = db.query.bind(db);
  const rawTx = db.transaction.bind(db);
  const rawScoped = db.scopedTransaction.bind(db);
  const tracker = { sharedQueries: [], sharedTxs: [], scopedCalls: [] };
  let active = false;
  db.query = async (sql, args = []) => {
    if (active) tracker.sharedQueries.push(sql);
    return rawQuery(sql, args);
  };
  db.transaction = async fn => {
    if (active) tracker.sharedTxs.push(new Error().stack.split('\n')[2]?.trim() || 'unknown');
    return rawTx(fn);
  };
  db.scopedTransaction = async (identity, fn) => {
    if (active) tracker.scopedCalls.push({ companyId: identity.company_id, tenantId: identity.tenant_id || null });
    return rawScoped(identity, fn);
  };
  const server = createApp(db, { setupKey }).listen(0);
  const close = async () => {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    await db.close();
  };
  t?.after(() => close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (method, path, { cookie, body, headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
    return { status: res.status, headers: res.headers, text, json };
  };
  const setup = await req('POST', '/api/setup', {
    body: { setupKey, companyName: 'Company A', username: 'admin.a', displayName: 'Admin A', password: 'StrongPassword#1' },
  });
  assert.equal(setup.status, 201);
  const login = await req('POST', '/api/login', { body: { username: 'admin.a', password: 'StrongPassword#1' } });
  assert.equal(login.status, 200);
  const cookieA = login.headers.get('set-cookie').split(';')[0];
  const compA = (await rawQuery('SELECT id FROM companies'))[0].id;
  const siteA = (await rawQuery('SELECT id FROM sites WHERE company_id=?', [compA]))[0].id;
  const adminA = (await rawQuery('SELECT id FROM users WHERE company_id=?', [compA]))[0].id;

  // Create isolated Company B with its own admin and data
  const compB = randomUUID();
  const siteB = randomUUID();
  const adminB = randomUUID();
  const now = new Date().toISOString();
  await rawQuery('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)', [compB, 'Company B', now]);
  await rawQuery("INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)", [siteB, compB, 'MAINB', 'Site B', 'Asia/Kolkata', 'Active', now]);
  await rawQuery("INSERT INTO users(id,company_id,username,display_name,password_hash,role) SELECT ?,?,'admin.b','Admin B',password_hash,'admin' FROM users WHERE id=?", [adminB, compB, adminA]);
  for (const role of ['hr_admin', 'attendance_admin', 'system_admin']) {
    await rawQuery('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)', [randomUUID(), adminB, compB, role, now, adminB]);
  }
  await rawQuery("INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) SELECT ? || ':' || module_key, ?, NULL, module_key, is_entitled, is_enabled, 1, ? FROM tenant_module_flags WHERE tenant_id=?", [compB, compB, now, compA]);
  const loginB = await req('POST', '/api/login', { body: { username: 'admin.b', password: 'StrongPassword#1' } });
  assert.equal(loginB.status, 200);
  const cookieB = loginB.headers.get('set-cookie').split(';')[0];

  // Enable optional modules for both companies
  for (const key of ['MOD_QR_KIOSK', 'MOD_ALERTS_DIGEST', 'MOD_BIOMETRIC_HW']) {
    await rawQuery("INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,NULL,?,1,1,1,?) ON CONFLICT(id) DO UPDATE SET is_entitled=1,is_enabled=1", [`${compA}:${key}`, compA, key, now]);
    await rawQuery("INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,NULL,?,1,1,1,?) ON CONFLICT(id) DO UPDATE SET is_entitled=1,is_enabled=1", [`${compB}:${key}`, compB, key, now]);
  }
  invalidateFlagsCache();

  // Link an employee to admin.a and admin.b
  const empA = randomUUID(), empB = randomUUID();
  await rawQuery("INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)", [empA, compA, 'EA1', 'Emp A', 'ea1@example.invalid', 'Active', now]);
  await rawQuery("INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)", [adminA, compA, empA]);
  await rawQuery("INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)", [randomUUID(), compA, empA, '2025-01-01', now, adminA]);
  await rawQuery("INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) SELECT ?,?,?,id,'2025-01-01',?,?,? FROM employments WHERE employee_id=?", [randomUUID(), compA, empA, siteA, now, adminA, empA]);

  await rawQuery("INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)", [empB, compB, 'EB1', 'Emp B', 'eb1@example.invalid', 'Active', now]);
  await rawQuery("INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)", [adminB, compB, empB]);

  const track = () => {
    tracker.sharedQueries.length = 0;
    tracker.sharedTxs.length = 0;
    tracker.scopedCalls.length = 0;
    active = true;
  };
  const stopTrack = () => { active = false; };
  // Filter out the expected pre-request auth session-candidate + role_assignments discovery queries
  const unexpectedSharedQueries = () => tracker.sharedQueries.filter(sql =>
    !sql.includes('FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=?') &&
    !sql.includes('SELECT DISTINCT company_id FROM role_assignments WHERE user_id=?')
  );
  return { db, rawQuery, req, cookieA, cookieB, compA, compB, siteA, siteB, empA, empB, tracker, track, stopTrack, unexpectedSharedQueries, close };
}

test('newly migrated kiosk, QR, selfie, analytics, alerts, import and backup routes use scoped connections and isolate companies', async t => {
  const f = await startFixture(t);

  // 1. Field kiosk routes
  f.track();
  assert.equal((await f.req('POST', '/api/self/kiosk-pin', { cookie: f.cookieA, body: { pin: '4829' } })).status, 200);
  assert.equal((await f.req('GET', '/api/self/kiosk-pin', { cookie: f.cookieA })).json.configured, true);
  assert.equal((await f.req('GET', '/api/kiosk/overview', { cookie: f.cookieA })).status, 200);
  assert.equal((await f.req('POST', '/api/kiosk/heartbeat', { cookie: f.cookieA, body: { siteId: f.siteA, terminalLabel: 'Gate 1' } })).status, 200);
  // Cross-company kiosk heartbeat blocked
  assert.equal((await f.req('POST', '/api/kiosk/heartbeat', { cookie: f.cookieA, body: { siteId: f.siteB, terminalLabel: 'Evil' } })).status, 404);
  assert.equal((await f.req('GET', '/api/self/field-trail', { cookie: f.cookieA })).status, 200);
  assert.equal((await f.req('GET', '/api/team/field-trail', { cookie: f.cookieA })).status, 200);
  f.stopTrack();
  assert.deepEqual(f.unexpectedSharedQueries(), []);
  assert.deepEqual(f.tracker.sharedTxs, []);
  assert.ok(f.tracker.scopedCalls.length > 0);

  // 2. QR kiosk routes + cross-company token rejection
  f.track();
  const qrTok = await f.req('GET', `/api/qr-kiosk/token?siteId=${f.siteA}`, { cookie: f.cookieA });
  assert.equal(qrTok.status, 200);
  // Company B cannot scan Company A's rotating QR token
  const crossScan = await f.req('POST', '/api/qr-kiosk/scan', {
    cookie: f.cookieB,
    body: { token: qrTok.json.token, direction: 'IN' },
  });
  assert.equal(crossScan.status, 403);
  assert.equal(crossScan.json.code, 'QR_TENANT_MISMATCH');
  f.stopTrack();
  assert.deepEqual(f.unexpectedSharedQueries(), []);
  assert.deepEqual(f.tracker.sharedTxs, []);

  // 3. Analytics workforce runs in a single scoped transaction per route
  f.track();
  const analytics = await f.req('GET', '/api/analytics/workforce?days=7', { cookie: f.cookieA });
  assert.equal(analytics.status, 200);
  f.stopTrack();
  assert.deepEqual(f.unexpectedSharedQueries(), []);
  assert.deepEqual(f.tracker.sharedTxs, []);

  // 4. Alerts CRUD + cross-company isolation
  f.track();
  const chCreate = await f.req('POST', '/api/alerts/channels', {
    cookie: f.cookieA,
    body: { name: 'Ops Webhook', kind: 'webhook', url: 'https://example.com/hook' },
  });
  assert.equal(chCreate.status, 201);
  const channelId = chCreate.json.id;
  assert.equal((await f.req('GET', '/api/alerts/channels', { cookie: f.cookieA })).json.length, 1);
  assert.equal((await f.req('GET', '/api/alerts/channels', { cookie: f.cookieB })).json.length, 0);
  assert.equal((await f.req('DELETE', `/api/alerts/channels/${channelId}`, { cookie: f.cookieB })).status, 404);
  assert.equal((await f.req('PUT', '/api/alerts/scheduler', {
    cookie: f.cookieA,
    body: { digestEnabled: false, digestHourUtc: 4, digestWeekdaysOnly: true, slaThresholdHours: 48, deviceMonitorEnabled: false, deviceOfflineMinutes: 60, kioskOfflineMinutes: 30 },
  })).status, 200);
  assert.equal((await f.req('GET', '/api/alerts/scheduler', { cookie: f.cookieA })).status, 200);
  assert.equal((await f.req('GET', '/api/alerts/sla-digest/preview', { cookie: f.cookieA })).status, 200);
  assert.equal((await f.req('GET', '/api/alerts/deliveries', { cookie: f.cookieA })).status, 200);
  f.stopTrack();
  assert.deepEqual(f.unexpectedSharedQueries(), []);
  assert.deepEqual(f.tracker.sharedTxs, []);

  // 5. Bulk imports & backup/restore/export routes
  f.track();
  const preview = await f.req('POST', '/api/imports/employees/preview', {
    cookie: f.cookieA,
    body: { csvText: 'employee_number,first_name,last_name,email,hire_date\nIMP-1,Asha,Rao,asha@example.invalid,2026-12-01' },
  });
  assert.equal(preview.status, 200);
  assert.equal((await f.req('PUT', '/api/system/maintenance/backup-schedule', {
    cookie: f.cookieA,
    body: { enabled: true, cadence: 'daily', retentionDays: 30 },
  })).status, 200);
  assert.equal((await f.req('GET', '/api/system/maintenance/backup-schedule', { cookie: f.cookieA })).json.enabled, true);
  assert.equal((await f.req('GET', '/api/system/maintenance/backup-schedule', { cookie: f.cookieB })).json.enabled, false);
  const verify = await f.req('POST', '/api/system/maintenance/verify-restore', { cookie: f.cookieA });
  assert.equal(verify.status, 200);
  assert.equal(verify.json.companyId, f.compA);
  const exp = await f.req('GET', '/api/system/maintenance/export-json', { cookie: f.cookieA });
  assert.equal(exp.status, 200);
  assert.equal(exp.json.company.id, f.compA);
  f.stopTrack();
  assert.deepEqual(f.unexpectedSharedQueries(), []);
  assert.deepEqual(f.tracker.sharedTxs, []);

  // 6. Selfie routes: cross-company punch selfie access denied and scoped
  const punchId = randomUUID();
  const now = new Date().toISOString();
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await f.rawQuery("INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at,selfie_data) VALUES(?,?,?,?,?,?,?,?)", [punchId, f.compA, f.empA, now, 'IN', 'Web', now, tinyPng]);
  f.track();
  const urlA = await f.req('GET', `/api/attendance/punches/${punchId}/selfie-url`, { cookie: f.cookieA });
  assert.equal(urlA.status, 200);
  const urlB = await f.req('GET', `/api/attendance/punches/${punchId}/selfie-url`, { cookie: f.cookieB });
  assert.equal(urlB.status, 404);
  const signedB = await f.req('GET', urlA.json.signedUrl, { cookie: f.cookieB });
  assert.equal(signedB.status, 403);
  f.stopTrack();
  assert.deepEqual(f.unexpectedSharedQueries(), []);
  assert.deepEqual(f.tracker.sharedTxs, []);
});

test('triggerTransactionalEvent resolves explicit tenantId separately from companyId', async t => {
  invalidateFlagsCache();
  t.after(() => invalidateFlagsCache());
  const seen = [];
  const fakeDb = {
    async query(sql, args = []) {
      if (sql.includes('tenant_module_flags')) {
        seen.push(args);
        return [{ module_key: 'MOD_ALERTS_DIGEST', company_id: null, is_entitled: 1, is_enabled: 0 }];
      }
      return [];
    },
  };
  const out = await triggerTransactionalEvent(fakeDb, 'company-b', 'leave_decision', {
    tenantId: 'tenant-a',
    subject: 'Test',
    summary: 'Test summary',
  });
  assert.equal(out.skippedReason, 'MODULE_DISABLED');
  assert.ok(seen.some(args => args[0] === 'tenant-a' && args[1] === 'company-b'));
});

test('PostgreSQL scoped transaction clears context on checkout, rolls back and discards connection on failure', async () => {
  const companyA = '11111111-1111-4111-8111-111111111111';
  const events = [];
  let setting = '99999999-9999-4999-8999-999999999999';
  let releasedWith = 'unset';
  const pool = {
    async connect() {
      return {
        async query(sql, args = []) {
          events.push([sql, args]);
          if (sql.includes("set_config('inattend.company_id', '', false)")) setting = '';
          else if (sql.includes("set_config('inattend.company_id', $1, true)")) setting = args[0];
          else if (sql.includes('current_setting')) return { rows: [{ company_id: setting }] };
          return { rows: [] };
        },
        release(err) { releasedWith = err; },
      };
    },
  };

  // Simulated mid-transaction failure triggers ROLLBACK, clears scope and releases cleanly
  await assert.rejects(
    withPostgresCompanyScope(pool, { company_id: companyA, companies: [companyA] }, async () => {
      throw new Error('boom');
    }),
    /boom/
  );
  assert.equal(setting, '');
  assert.ok(events.some(([s]) => s === 'ROLLBACK'));
  assert.equal(releasedWith, undefined);

  // Simulated scope tampering triggers failure and rollback
  await assert.rejects(
    withPostgresCompanyScope(pool, { company_id: companyA, companies: [companyA] }, async conn => {
      await conn.query("SELECT set_config('inattend.company_id', $1, true)", ['22222222-2222-4222-8222-222222222222']);
    }),
    /changed during the transaction/
  );
  assert.equal(setting, '');

  // Unprovisioned principal check fails closed before running caller callback
  let callbackRan = false;
  const scoped = createScopedTransaction({
    provider: 'postgres',
    pool,
    execute: async (_c, sql) => (sql.includes('inattend_company_scope_authorized') ? [{ authorized: false }] : []),
    resolveCompanyConnection: () => 'postgres://unprovisioned:pw@localhost/db',
    postgresPoolFor: () => pool,
  });
  await assert.rejects(
    scoped({ company_id: companyA, companies: [companyA] }, async () => { callbackRan = true; }),
    /not authorized for this company/
  );
  assert.equal(callbackRan, false);
});
