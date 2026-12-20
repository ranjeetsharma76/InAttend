import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Bulk Attendance Regularization: Full-day, Few-hours (Early Leave / Strike / Event), Scope & Sealed Locks', async t => {
  const db = await openDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(() => db.close().then(r))));
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (path, method = 'GET', body, auth = '') =>
    fetch(base + path, {
      method,
      headers: {
        origin,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  const json = async p => {
    const r = await p;
    assert.ok(r.ok, `${r.url} -> ${r.status}: ${await r.clone().text()}`);
    return r.json();
  };

  // 1. Setup company, two sites, two departments, shift master, calendar + holiday
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Indozuki Mobility Pvt Ltd',
    username: 'sysadmin',
    displayName: 'Vikram Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'sysadmin', password: 'StrongPassword#1' }));

  const sites = await json(req('/api/org/sites', 'GET', undefined, admin));
  const siteA = sites[0].id;
  const siteB = (await json(req('/api/org/sites', 'POST', {
    code: 'PUN', name: 'Pune Plant', timeZone: 'Asia/Kolkata',
  }, admin))).id;

  const deptEng = (await json(req('/api/org/masters', 'POST', {
    kind: 'department', code: 'ENG', name: 'Engineering',
  }, admin))).id;
  const deptOps = (await json(req('/api/org/masters', 'POST', {
    kind: 'department', code: 'OPS', name: 'Plant Ops',
  }, admin))).id;

  const shiftId = (await json(req('/api/shifts/masters', 'POST', {
    code: 'GEN', name: 'General 9-6', startTime: '09:00', endTime: '18:00',
    breakMinutes: 0, graceMinutes: 15, minPresentMinutes: 480, halfDayMinutes: 240,
  }, admin))).id;

  const leaveTypeId = (await json(req('/api/leave/types', 'POST', {
    code: 'CL', name: 'Casual Leave', paid: true, tracksBalance: true,
  }, admin))).id;

  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, admin)).status, 204);
  await json(req('/api/leave/holidays', 'POST', { date: '2026-08-15', name: 'Independence Day' }, admin));

  // Employees: manager + 4 reports (at siteA) + siteAdmin (siteA) + outsider (siteB)
  const mgrId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'M01', displayName: 'Meera Lead', email: 'meera@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const e1Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E01', displayName: 'Asha Absent', email: 'asha@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const e2Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E02', displayName: 'Rohan OpenIn', email: 'rohan@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const e3Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E03', displayName: 'Priya EarlyExit', email: 'priya@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const e4Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E04', displayName: 'Kabir OnLeave', email: 'kabir@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const outsiderId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E99', displayName: 'Kiran PuneSite', email: 'kiran@indozuki.in',
    siteId: siteB, departmentId: deptOps, startDate: '2025-01-01',
  }, admin))).id;

  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrId, username: 'meera', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: e1Id, username: 'asha', password: 'StrongPassword#3', role: 'employee' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: e4Id, username: 'kabir', password: 'StrongPassword#4', role: 'employee' }, admin));

  // Site-scoped attendance_admin for siteA only
  const siteAdminRes = await json(req('/api/admin-users', 'POST', {
    username: 'siteops', displayName: 'Site Admin A', password: 'StrongPassword#5', roles: ['attendance_admin'],
  }, admin));
  assert.equal((await req('/api/access/assignments/revoke', 'POST', { userId: siteAdminRes.id, role: 'attendance_admin' }, admin)).status, 204);
  assert.equal((await req('/api/access/assignments', 'POST', { userId: siteAdminRes.id, role: 'attendance_admin', siteId: siteA }, admin)).status, 204);

  for (const eid of [e1Id, e2Id, e3Id, e4Id]) {
    assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: eid, managerEmployeeId: mgrId }, admin)).status, 204);
  }
  for (const eid of [e1Id, e2Id, e3Id, e4Id, outsiderId]) {
    await json(req('/api/rosters/from-master', 'POST', {
      employeeId: eid, dates: ['2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15'], shiftMasterId: shiftId, status: 'Published',
    }, admin));
  }

  // Give Kabir approved leave on 2026-08-12
  assert.equal((await req('/api/leave/balances/adjust', 'POST', {
    employeeId: e4Id, leaveTypeId, days: 5, reason: 'Opening balance',
  }, admin)).status, 204);
  const kabirCookie = cookie(await req('/api/login', 'POST', { username: 'kabir', password: 'StrongPassword#4' }));
  const lvId = (await json(req('/api/self/leave', 'POST', {
    leaveTypeId, from: '2026-08-12', to: '2026-08-12', reason: 'Personal',
  }, kabirCookie))).id;

  const mgrCookie = cookie(await req('/api/login', 'POST', { username: 'meera', password: 'StrongPassword#2' }));
  const empCookie = cookie(await req('/api/login', 'POST', { username: 'asha', password: 'StrongPassword#3' }));
  const siteOpsCookie = cookie(await req('/api/login', 'POST', { username: 'siteops', password: 'StrongPassword#5' }));

  assert.equal((await req(`/api/team/leave/${lvId}/decision`, 'POST', {
    decision: 'Approved', reason: 'Approved',
  }, mgrCookie)).status, 204);

  // 2. Authorization & scope isolation checks
  assert.equal((await req('/api/regularizations/bulk-context', 'GET', undefined, empCookie)).status, 403);
  assert.equal((await req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'all', durationType: 'full_day', fromDate: '2026-08-12', reason: 'Unauthorized attempt',
  }, empCookie)).status, 403);

  const mgrCtx = await json(req('/api/regularizations/bulk-context', 'GET', undefined, mgrCookie));
  assert.equal(mgrCtx.roleScope, 'manager');
  assert.equal(mgrCtx.employees.length, 4);
  assert.ok(!mgrCtx.employees.some(e => e.id === outsiderId));

  // Manager cannot bulk-apply to outsider
  assert.equal((await req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'selected', employeeIds: [outsiderId], durationType: 'partial_hours',
    fromDate: '2026-08-12', hoursMode: 'credit_hours', creditHours: 2, category: 'early_leave',
    reason: 'Cross-team attempt',
  }, mgrCookie)).status, 403);

  // Site Admin only sees siteA employees and gets 403 for siteB employee
  const siteCtx = await json(req('/api/regularizations/bulk-context', 'GET', undefined, siteOpsCookie));
  assert.equal(siteCtx.roleScope, 'site_admin');
  assert.ok(!siteCtx.employees.some(e => e.id === outsiderId));
  assert.equal((await req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'selected', employeeIds: [outsiderId], durationType: 'full_day',
    fromDate: '2026-08-12', reason: 'Cross-site attempt',
  }, siteOpsCookie)).status, 403);

  // 3. Partial-hours Time Window (Early Leave 15:00-18:00 due to strike) with smart punch pairing
  // Seed 2026-08-12:
  // - e1 (Asha): no punches
  // - e2 (Rohan): open IN at 09:00 IST (03:30Z)
  // - e3 (Priya): IN 09:00 IST (03:30Z) and early OUT 15:00 IST (09:30Z)
  // - e4 (Kabir): on approved leave (should be skipped)
  await json(req('/api/punches', 'POST', { employeeId: e2Id, direction: 'IN', occurredAt: '2026-08-12T03:30:00.000Z' }, admin));
  await json(req('/api/punches', 'POST', { employeeId: e3Id, direction: 'IN', occurredAt: '2026-08-12T03:30:00.000Z' }, admin));
  await json(req('/api/punches', 'POST', { employeeId: e3Id, direction: 'OUT', occurredAt: '2026-08-12T09:30:00.000Z' }, admin));

  const earlyLeaveRes = await json(req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'all',
    durationType: 'partial_hours',
    fromDate: '2026-08-12',
    hoursMode: 'time_window',
    inTime: '15:00',
    outTime: '18:00',
    category: 'strike_bandh',
    locationNote: 'City Transit Shutdown',
    reason: 'Early dispersal approved from 15:00 due to transport bandh',
  }, mgrCookie));

  assert.equal(earlyLeaveRes.appliedCount, 3);
  assert.equal(earlyLeaveRes.skippedCount, 1);
  assert.equal(earlyLeaveRes.skipped[0].employeeId, e4Id);
  assert.match(earlyLeaveRes.skipped[0].reason, /approved leave/i);

  // Verify Attendance Outcomes after partial-hours smart pairing
  const outAug12 = await json(req('/api/attendance/outcomes?from=2026-08-12&to=2026-08-12', 'GET', undefined, admin));
  const e2Out = outAug12.items.find(r => r.employeeId === e2Id);
  const e3Out = outAug12.items.find(r => r.employeeId === e3Id);
  const e1Out = outAug12.items.find(r => r.employeeId === e1Id);
  assert.equal(e2Out.outcome, 'Present');
  assert.equal(e2Out.punchCount, 2); // Open IN + closed OUT (no consecutive IN!)
  assert.equal(e3Out.outcome, 'Present');
  assert.equal(e3Out.punchCount, 4); // 09:00-15:00 + 15:00:01-18:00
  assert.ok(e3Out.workedMinutes >= 539);
  assert.equal(e1Out.punchCount, 2);
  assert.equal(e1Out.workedMinutes, 180);

  // 4. Partial-hours Credit +Hours mode (e.g. +2h company event on 2026-08-13 for Engineering dept)
  await json(req('/api/punches', 'POST', { employeeId: e3Id, direction: 'IN', occurredAt: '2026-08-13T03:30:00.000Z' }, admin));
  await json(req('/api/punches', 'POST', { employeeId: e3Id, direction: 'OUT', occurredAt: '2026-08-13T10:30:00.000Z' }, admin)); // 16:00 IST (7h)
  const creditRes = await json(req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'department',
    departmentId: deptEng,
    durationType: 'partial_hours',
    fromDate: '2026-08-13',
    hoursMode: 'credit_hours',
    creditHours: 2,
    category: 'company_event',
    locationNote: 'Annual Town Hall',
    reason: '+2h event credit for Engineering town hall',
  }, admin));
  assert.ok(creditRes.appliedCount >= 4);

  const outAug13 = await json(req('/api/attendance/outcomes?from=2026-08-13&to=2026-08-13', 'GET', undefined, admin));
  const e3Aug13 = outAug13.items.find(r => r.employeeId === e3Id);
  assert.equal(e3Aug13.outcome, 'Present');
  assert.ok(e3Aug13.workedMinutes >= 538); // 7h + 2h = 9h

  // 5. Full-day range (2026-08-14 + 2026-08-15 Independence Day holiday) with skipWeekOffAndHolidays
  const fullDayRes = await json(req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'site',
    siteId: siteB,
    durationType: 'full_day',
    fromDate: '2026-08-14',
    toDate: '2026-08-15',
    inTime: '09:00',
    outTime: '18:00',
    skipWeekOffAndHolidays: true,
    category: 'strike_bandh',
    reason: 'Pune plant closure regularization',
  }, admin));
  assert.equal(fullDayRes.appliedCount, 1); // Only 2026-08-14 applied for outsiderId
  assert.equal(fullDayRes.skippedCount, 1); // 2026-08-15 holiday skipped
  assert.match(fullDayRes.skipped[0].reason, /holiday/i);

  const outPune = await json(req('/api/attendance/outcomes?from=2026-08-14&to=2026-08-14&siteId=' + siteB, 'GET', undefined, admin));
  assert.equal(outPune.items[0].outcome, 'Present');

  // 6. Sealed payroll period lock blocks bulk regularization with 409 (using a clean period 2026-07 and two-person seal)
  for (const eid of [mgrId, e1Id, e2Id, e3Id, e4Id, outsiderId]) {
    await json(req('/api/rosters/from-master', 'POST', {
      employeeId: eid, dates: ['2026-07-15'], shiftMasterId: shiftId, status: 'Published',
    }, admin));
    await json(req('/api/punches', 'POST', { employeeId: eid, direction: 'IN', occurredAt: '2026-07-15T03:30:00.000Z' }, admin));
    await json(req('/api/punches', 'POST', { employeeId: eid, direction: 'OUT', occurredAt: '2026-07-15T12:30:00.000Z' }, admin));
  }
  await json(req('/api/admin-users', 'POST', {
    username: 'preparer', displayName: 'Payroll Preparer', password: 'StrongPassword#6', roles: ['attendance_admin'],
  }, admin));
  const preparerCookie = cookie(await req('/api/login', 'POST', { username: 'preparer', password: 'StrongPassword#6' }));
  await req('/api/payroll/policies', 'POST', { effectiveFrom: '2026-07-01', reason: 'Policy' }, admin);
  const draft = await json(req('/api/payroll/drafts', 'POST', { period: '2026-07' }, admin));
  assert.equal((await req(`/api/payroll/drafts/${draft.id}/reconciliation`, 'POST', { state: 'Closing', reasonCode: 'review', reason: 'Close' }, admin)).status, 204);
  const snap = await json(req(`/api/payroll/drafts/${draft.id}/snapshots`, 'POST', {}, preparerCookie));
  const ver = await json(req(`/api/payroll/drafts/${draft.id}/calculation-versions`, 'POST', { snapshotId: snap.id }, preparerCookie));
  const sealRes = await req(`/api/payroll/drafts/${draft.id}/seal`, 'POST', {
    calculationVersionId: ver.id, rosterComplete: true, certify: true, reason: 'Month-end seal',
  }, admin);
  assert.equal(sealRes.status, 201, `Expected 201 seal, got ${sealRes.status}: ${await sealRes.clone().text()}`);

  const lockedRes = await req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'all', durationType: 'full_day', fromDate: '2026-07-15', reason: 'Attempt on sealed month',
  }, admin);
  assert.equal(lockedRes.status, 409);
  assert.match((await lockedRes.json()).error, /sealed/i);
});
