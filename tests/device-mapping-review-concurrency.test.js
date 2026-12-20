import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { tokenHash } from '../server/security.js';

async function seedFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'inattend-mrev-'));
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: join(dir, 'test.db') });
  const now = new Date().toISOString();
  const cA = randomUUID(), cB = randomUUID();
  const s1 = randomUUID(), s2 = randomUUID(), sB = randomUUID();
  const emp1 = randomUUID(), empSelf = randomUUID(), em1 = randomUUID(), em2 = randomUUID();
  const dev1 = randomUUID(), draftId = randomUUID();
  const uMaker = randomUUID(), uRev = randomUUID(), uSelf = randomUUID(), uNoPerm = randomUUID(), uDbSite2 = randomUUID(), uCompB = randomUUID();
  const tok = {};
  const addUser = async (id, company, username, role) => {
    await db.query('INSERT INTO users(id,company_id,username,display_name,password_hash,role,status) VALUES(?,?,?,?,?,?,?)', [id, company, username, username, 'x', role, 'Active']);
    const t = randomBytes(24).toString('hex');
    await db.query('INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)', [tokenHash(t), id, company, new Date(Date.now() + 3600_000).toISOString()]);
    tok[id] = t;
  };
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)', [cA, 'Co A', now]);
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)', [cB, 'Co B', now]);
  await db.query('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)', [s1, cA, 'S1', 'Site 1', 'Asia/Kolkata', 'Active', now]);
  await db.query('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)', [s2, cA, 'S2', 'Site 2', 'Asia/Kolkata', 'Active', now]);
  await db.query('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)', [sB, cB, 'SB', 'Site B', 'Asia/Kolkata', 'Active', now]);
  await addUser(uMaker, cA, 'maker@a.test', 'system_admin');
  await addUser(uRev, cA, 'rev@a.test', 'system_admin');
  await addUser(uSelf, cA, 'self@a.test', 'system_admin');
  await addUser(uNoPerm, cA, 'att@a.test', 'attendance_admin');
  await addUser(uDbSite2, cA, 'dbsite2@a.test', 'system_admin');
  await addUser(uCompB, cB, 'admin@b.test', 'system_admin');
  for (const [u, c, role, s] of [
    [uMaker, cA, 'system_admin', null],
    [uRev, cA, 'system_admin', null],
    [uSelf, cA, 'system_admin', null],
    [uNoPerm, cA, 'attendance_admin', null],
    // Direct DB row only (role API rejects site-scoped system_admin with 400).
    [uDbSite2, cA, 'system_admin', s2],
    [uCompB, cB, 'system_admin', null],
  ]) {
    await db.query('INSERT INTO role_assignments(id,company_id,user_id,role,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?)', [randomUUID(), c, u, role, s, now, u]);
  }
  await db.query('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)', [emp1, cA, 'E1', 'Emp One', 'e1@a.test', 'Active', now]);
  await db.query('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)', [empSelf, cA, 'E2', 'Emp Self', 'self@a.test', 'Active', now]);
  await db.query('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)', [uSelf, cA, empSelf]);
  await db.query('INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)', [dev1, cA, 'D1', 'Gate 1', 'generic', now]);
  await db.query('UPDATE devices SET site_id=? WHERE id=?', [s1, dev1]);
  await db.query('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)', [em1, cA, emp1, '2026-01-01', now, uMaker]);
  await db.query('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)', [em2, cA, empSelf, '2026-01-01', now, uMaker]);
  await db.query('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), cA, emp1, em1, '2026-01-01', s1, now, uMaker]);
  await db.query('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), cA, empSelf, em2, '2026-01-01', s1, now, uMaker]);
  const openAt = '2026-11-10T04:00:00.000Z';
  const sealedAt = '2026-10-10T04:00:00.000Z';
  await db.query('INSERT INTO device_mapping_history(id,company_id,device_id,device_employee_code,old_employee_id,new_employee_id,changed_by,changed_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), cA, dev1, 'BAD1', emp1, empSelf, uMaker, '2026-11-11T00:00:00.000Z']);
  await db.query('INSERT INTO device_mapping_history(id,company_id,device_id,device_employee_code,old_employee_id,new_employee_id,changed_by,changed_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), cA, dev1, 'SEAL1', emp1, empSelf, uMaker, '2026-10-11T00:00:00.000Z']);
  await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)', [draftId, cA, '2026-10', now, uMaker]);
  await db.query('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)', [draftId, cA, 'Sealed', now, uMaker]);
  const evOpen = randomUUID(), evSealed = randomUUID();
  await db.query('INSERT INTO device_event_log(id,company_id,device_id,external_id,received_at,last_seen_at,occurred_at,direction,device_employee_code,status,reason,duplicate_count,conflict_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [evOpen, cA, dev1, 'ext-open-1', openAt, openAt, openAt, 'IN', 'BAD1', 'rejected', 'Device user mapping changed after the event', 0, 0]);
  await db.query('INSERT INTO device_event_log(id,company_id,device_id,external_id,received_at,last_seen_at,occurred_at,direction,device_employee_code,status,reason,duplicate_count,conflict_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [evSealed, cA, dev1, 'ext-sealed-1', sealedAt, sealedAt, sealedAt, 'IN', 'SEAL1', 'rejected', 'Device user mapping changed after the event', 0, 0]);
  return { dir, db, cA, s2, emp1, empSelf, uMaker, uRev, uSelf, uNoPerm, uDbSite2, uCompB, evOpen, evSealed, tok };
}

test('device mapping review enforces SQL Server lock/affected-row contract', () => {
  const src = readFileSync(new URL('../server/device-events.js', import.meta.url), 'utf8');
  assert.match(src, /WITH \(UPDLOCK, HOLDLOCK\)/);
  assert.match(src, /SELECT @@ROWCOUNT AS affected/);
  assert.match(src, /SELECT changes\(\) AS affected/);
  assert.match(src, /if \(affectedRows !== 1\) throw fail\('This event is no longer eligible for mapping review\.', 409\);/);
});

test('device mapping review distinguishes permission, API site-grant rejection, cross-company, site-scope, maker-checker, self-review, sealed, race, and rollback layers', async () => {
  const fx = await seedFixture();
  const app = createApp(fx.db, { startSchedulers: false });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (evId, user, employeeId) =>
    fetch(`${base}/api/devices/events/${evId}/mapping-review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, cookie: `inattend_session=${fx.tok[user]}` },
      body: JSON.stringify({ employeeId, reason: 'Conflict reviewed' }),
    });
  try {
    // 1. Role catalog rejects site-scoped system_admin via API (devices.manage is company-wide only).
    const grantRes = await fetch(`${base}/api/access/assignments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, cookie: `inattend_session=${fx.tok[fx.uRev]}` },
      body: JSON.stringify({ userId: fx.uNoPerm, role: 'system_admin', siteId: fx.s2 }),
    });
    assert.equal(grantRes.status, 400);

    // 2. Missing devices.manage permission (real attendance_admin role) -> 403 from canAtSite.
    assert.equal((await post(fx.evOpen, fx.uNoPerm, fx.emp1)).status, 403);
    // 3. Cross-company denial (company B system_admin) -> 404.
    assert.equal((await post(fx.evOpen, fx.uCompB, fx.emp1)).status, 404);
    // 4. Defensive cross-site check (direct DB site-scoped system_admin row on s2) -> 404 from assertDeviceSite.
    assert.equal((await post(fx.evOpen, fx.uDbSite2, fx.emp1)).status, 404);
    // 5. Maker-checker -> 403.
    assert.equal((await post(fx.evOpen, fx.uMaker, fx.emp1)).status, 403);
    // 6. Self-review -> 403.
    assert.equal((await post(fx.evOpen, fx.uSelf, fx.empSelf)).status, 403);
    // 7. Sealed period -> 409.
    assert.equal((await post(fx.evSealed, fx.uRev, fx.emp1)).status, 409);

    // 8. Forced zero-row conditional transition -> 409 and full rollback.
    const origScoped = fx.db.scopedTransaction.bind(fx.db);
    fx.db.scopedTransaction = (user, fn) => origScoped(user, q => fn(async (sql, args) => {
      if (sql === 'SELECT changes() AS affected') return [{ affected: 0 }];
      return q(sql, args);
    }));
    assert.equal((await post(fx.evOpen, fx.uRev, fx.emp1)).status, 409);
    assert.equal((await fx.db.query('SELECT COUNT(*) AS cnt FROM punches WHERE company_id=?', [fx.cA]))[0].cnt, 0);
    assert.equal((await fx.db.query('SELECT COUNT(*) AS cnt FROM device_mapping_reviews WHERE company_id=?', [fx.cA]))[0].cnt, 0);
    assert.equal((await fx.db.query('SELECT status FROM device_event_log WHERE id=?', [fx.evOpen]))[0].status, 'rejected');

    // 9. Concurrent reviews -> exactly [201, 409] with single punch/review/accepted transition.
    fx.db.scopedTransaction = origScoped;
    const [r1, r2] = await Promise.all([post(fx.evOpen, fx.uRev, fx.emp1), post(fx.evOpen, fx.uRev, fx.emp1)]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
    assert.equal((await fx.db.query('SELECT COUNT(*) AS cnt FROM punches WHERE company_id=?', [fx.cA]))[0].cnt, 1);
    assert.equal((await fx.db.query('SELECT COUNT(*) AS cnt FROM device_mapping_reviews WHERE company_id=?', [fx.cA]))[0].cnt, 1);
    assert.equal((await fx.db.query('SELECT status FROM device_event_log WHERE id=?', [fx.evOpen]))[0].status, 'accepted');
  } finally {
    await new Promise(r => server.close(r));
    await fx.db.close();
    rmSync(fx.dir, { recursive: true, force: true });
  }
});
