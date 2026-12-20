import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Wave 3: System health WAL/expired sessions, audited prune-sessions maintenance, and paged leave requests', async t => {
  const db = await openDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' });
  const server = app.listen(0);
  t.after(() => new Promise(r => server.close(() => db.close().then(r))));
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (path, method = 'GET', body, auth = '') =>
    fetch(base + path, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  // 1. Bootstrap company & initial admin
  let r = await req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Wave3 Enterprise Ltd',
    username: 'sysadmin',
    displayName: 'Primary Admin',
    password: 'StrongPassword!123',
  });
  assert.equal(r.status, 201);

  r = await req('/api/login', 'POST', { username: 'sysadmin', password: 'StrongPassword!123' });
  assert.equal(r.status, 200);
  const adminCookie = cookie(r);

  // Create a non-system employee account to verify RBAC enforcement on maintenance route
  r = await req('/api/org/sites', 'GET', undefined, adminCookie);
  const sites = await r.json();
  const siteId = sites[0].id;

  r = await req('/api/employees', 'POST', {
    employeeNumber: 'EMP-W3',
    displayName: 'Neha Staff',
    email: 'neha@wave3.test',
    hireDate: '2025-01-01',
    siteId,
  }, adminCookie);
  assert.equal(r.status, 201);
  const emp = await r.json();

  r = await req('/api/employee-accounts', 'POST', {
    employeeId: emp.id,
    username: 'neha.staff',
    password: 'StrongPassword!123',
    role: 'employee',
  }, adminCookie);
  assert.equal(r.status, 201);

  r = await req('/api/login', 'POST', { username: 'neha.staff', password: 'StrongPassword!123' });
  assert.equal(r.status, 200);
  const staffCookie = cookie(r);

  // 2. Insert 2 expired sessions for this company directly to verify reporting & pruning
  const users = await db.query('SELECT id FROM users WHERE username=?', ['sysadmin']);
  const adminUserId = users[0].id;
  const past = new Date(Date.now() - 3600_000).toISOString();
  const created = new Date(Date.now() - 7200_000).toISOString();
  await db.query('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)', ['expired-tok-1-' + randomUUID(), adminUserId, past, created]);
  await db.query('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)', ['expired-tok-2-' + randomUUID(), adminUserId, past, created]);

  // 3. Health reports expiredSessions >= 2 and boolean walMode
  r = await req('/api/system/health', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const healthBefore = await r.json();
  assert.equal(typeof healthBefore.database.walMode, 'boolean');
  assert.equal(healthBefore.security.expiredSessions, 2);
  assert.ok(healthBefore.security.activeSessions >= 2);

  // 4. Non-system user cannot invoke maintenance endpoint
  r = await req('/api/system/maintenance/prune-sessions', 'POST', {}, staffCookie);
  assert.equal(r.status, 403);

  // 5. System admin purges expired sessions cleanly, active sessions stay valid, audit logged
  r = await req('/api/system/maintenance/prune-sessions', 'POST', {}, adminCookie);
  assert.equal(r.status, 200);
  const pruneOut = await r.json();
  assert.equal(pruneOut.pruned, 2);

  r = await req('/api/system/health', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const healthAfter = await r.json();
  assert.equal(healthAfter.security.expiredSessions, 0);
  assert.ok(healthAfter.security.activeSessions >= 2);

  const auditRows = await db.query("SELECT action,target_id FROM audit_events WHERE action='system.sessions_pruned'");
  assert.equal(auditRows.length, 1);
  assert.equal(auditRows[0].target_id, 'pruned:2');

  // 6. Leave requests optional server-side pagination + backward-compatible unpaged array
  r = await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, adminCookie);
  assert.equal(r.status, 204);

  r = await req('/api/leave/requests', 'POST', {
    employeeId: emp.id,
    from: '2026-06-08',
    to: '2026-06-09',
    reason: 'Family travel',
  }, adminCookie);
  assert.equal(r.status, 201);

  // Backward-compatible unpaged call returns array
  r = await req('/api/leave/requests', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const unpaged = await r.json();
  assert.ok(Array.isArray(unpaged));
  assert.equal(unpaged.length, 1);

  // Paged call returns { items, total, page, pageSize, pages } with status & search filtering
  r = await req('/api/leave/requests?paged=1&page=1&pageSize=10&status=Pending&q=family', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const paged = await r.json();
  assert.equal(paged.total, 1);
  assert.equal(paged.page, 1);
  assert.equal(paged.pageSize, 10);
  assert.equal(paged.pages, 1);
  assert.equal(paged.items.length, 1);
  assert.equal(paged.items[0].display_name, 'Neha Staff');

  r = await req('/api/leave/requests?paged=1&status=Approved', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const pagedApproved = await r.json();
  assert.equal(pagedApproved.total, 0);
  assert.equal(pagedApproved.items.length, 0);
});
