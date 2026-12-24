import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Phase 5: Bulk Manager Approvals, Who-Is-Away Calendar & Attendance Outcomes Filtering', async t => {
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

  // 1. Bootstrap company, sites, departments, shift, leave type, manager + reports + outsider
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Indozuki Systems Pvt Ltd',
    username: 'sysadmin',
    displayName: 'Vikram Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'sysadmin', password: 'StrongPassword#1' }));

  const existingSites = await json(req('/api/org/sites', 'GET', undefined, admin));
  const siteA = existingSites[0].id;
  const siteAName = existingSites[0].name;
  const siteB = (await json(req('/api/org/sites', 'POST', {
    code: 'BLR', name: 'Bengaluru Hub', timeZone: 'Asia/Kolkata',
  }, admin))).id;

  const deptEng = (await json(req('/api/org/masters', 'POST', {
    kind: 'department', code: 'ENG', name: 'Engineering',
  }, admin))).id;
  const deptOps = (await json(req('/api/org/masters', 'POST', {
    kind: 'department', code: 'OPS', name: 'Operations',
  }, admin))).id;

  const shiftId = (await json(req('/api/shifts/masters', 'POST', {
    code: 'GEN', name: 'General Shift', startTime: '09:00', endTime: '18:00',
    breakMinutes: 60, graceMinutes: 15, minPresentMinutes: 480, halfDayMinutes: 240,
  }, admin))).id;

  const leaveTypeId = (await json(req('/api/leave/types', 'POST', {
    code: 'CL', name: 'Casual Leave', paid: true, tracksBalance: true,
  }, admin))).id;

  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, admin)).status, 204);
  await json(req('/api/leave/holidays', 'POST', { date: '2026-08-15', name: 'Independence Day' }, admin));

  const mgrId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'M001', displayName: 'Meera Manager', email: 'meera@indozuki.in',
    siteId: siteA, departmentId: deptEng, hireDate: '2025-01-01',
  }, admin))).id;
  const rep1Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E101', displayName: 'Asha Report', email: 'asha@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const rep2Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E102', displayName: 'Rohan Report', email: 'rohan@indozuki.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const otherId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E201', displayName: 'Kiran OtherSite', email: 'kiran@indozuki.in',
    siteId: siteB, departmentId: deptOps, startDate: '2025-01-01',
  }, admin))).id;

  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrId, username: 'meera', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: rep1Id, username: 'asha', password: 'StrongPassword#3', role: 'employee' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: rep2Id, username: 'rohan', password: 'StrongPassword#4', role: 'employee' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: otherId, username: 'kiran', password: 'StrongPassword#5', role: 'employee' }, admin));

  // Create a second manager for Kiran so Kiran can submit leave/regularization/work-mode requests
  const otherMgrId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'M002', displayName: 'Suresh OtherMgr', email: 'suresh@indozuki.in',
    siteId: siteB, departmentId: deptOps, startDate: '2025-01-01',
  }, admin))).id;
  await json(req('/api/employee-accounts', 'POST', { employeeId: otherMgrId, username: 'suresh', password: 'StrongPassword#6', role: 'manager' }, admin));

  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: rep1Id, managerEmployeeId: mgrId }, admin)).status, 204);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: rep2Id, managerEmployeeId: mgrId }, admin)).status, 204);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: otherId, managerEmployeeId: otherMgrId }, admin)).status, 204);

  for (const eid of [rep1Id, rep2Id, otherId]) {
    assert.equal((await req('/api/leave/balances/adjust', 'POST', {
      employeeId: eid, leaveTypeId, days: 10, reason: 'Opening balance',
    }, admin)).status, 204);
    await json(req('/api/rosters/from-master', 'POST', {
      employeeId: eid, dates: ['2026-08-03'], shiftMasterId: shiftId, status: 'Published',
    }, admin));
  }

  const mgr = cookie(await req('/api/login', 'POST', { username: 'meera', password: 'StrongPassword#2' }));
  const asha = cookie(await req('/api/login', 'POST', { username: 'asha', password: 'StrongPassword#3' }));
  const rohan = cookie(await req('/api/login', 'POST', { username: 'rohan', password: 'StrongPassword#4' }));
  const kiran = cookie(await req('/api/login', 'POST', { username: 'kiran', password: 'StrongPassword#5' }));

  // 2. Bulk Leave Approvals — direct reports approved, outsider skipped, employee caller blocked
  const lv1 = (await json(req('/api/self/leave', 'POST', {
    leaveTypeId, from: '2026-08-10', to: '2026-08-11', reason: 'Family function',
  }, asha))).id;
  const lv2 = (await json(req('/api/self/leave', 'POST', {
    leaveTypeId, from: '2026-08-12', to: '2026-08-12', reason: 'Personal work',
  }, rohan))).id;
  const lvOther = (await json(req('/api/self/leave', 'POST', {
    leaveTypeId, from: '2026-08-13', to: '2026-08-13', reason: 'Dental visit',
  }, kiran))).id;

  // Regular employee cannot call bulk team decision
  assert.equal((await req('/api/team/leave/bulk-decision', 'POST', {
    ids: [lv1], decision: 'Approved', reason: 'Trying to self approve',
  }, asha)).status, 403);

  const bulkLvRes = await json(req('/api/team/leave/bulk-decision', 'POST', {
    ids: [lv1, lv2, lvOther], decision: 'Approved', reason: 'Team coverage confirmed',
  }, mgr));
  assert.equal(bulkLvRes.processed, 2);
  assert.equal(bulkLvRes.skipped.length, 1);
  assert.equal(bulkLvRes.skipped[0].id, lvOther);

  // Verify balance debited for Asha (10 - 2 = 8)
  const allBals = await json(req('/api/leave/balances', 'GET', undefined, admin));
  const clBal = allBals.find(b => b.employee_id === rep1Id && b.leave_type_id === leaveTypeId);
  assert.equal(Number(clBal.days), 8);

  // 3. Bulk Regularizations — approve creates punches for 2026-08-03 and skips non-direct-report
  const reg1 = (await json(req('/api/self/regularizations', 'POST', {
    occurredAt: '2026-08-03T09:05:00+05:30', direction: 'IN', reason: 'Forgot card at home',
  }, asha))).id;
  const reg2 = (await json(req('/api/self/regularizations', 'POST', {
    occurredAt: '2026-08-03T18:10:00+05:30', direction: 'OUT', reason: 'Biometric terminal offline',
  }, asha))).id;
  const regOther = (await json(req('/api/self/regularizations', 'POST', {
    occurredAt: '2026-08-03T09:15:00+05:30', direction: 'IN', reason: 'Late entry',
  }, kiran))).id;

  const bulkRegRes = await json(req('/api/team/regularizations/bulk-decision', 'POST', {
    ids: [reg1, reg2, regOther], decision: 'Approved', reason: 'Verified with security log',
  }, mgr));
  assert.equal(bulkRegRes.processed, 2);
  assert.equal(bulkRegRes.skipped.length, 1);
  assert.equal(bulkRegRes.skipped[0].id, regOther);

  // 4. Bulk Work Modes (WFH / On-Duty)
  const wm1 = (await json(req('/api/self/work-modes', 'POST', {
    mode: 'WFH', startDate: '2026-08-14', endDate: '2026-08-14', locationNote: 'Home office', reason: 'Focused sprint work',
  }, rohan))).id;
  const wmOther = (await json(req('/api/self/work-modes', 'POST', {
    mode: 'OnDuty', startDate: '2026-08-14', endDate: '2026-08-14', locationNote: 'Client site', reason: 'Deployment',
  }, kiran))).id;

  assert.equal((await req('/api/self/work-modes','POST',{
    mode:'WFH',startDate:'2026-08-11',endDate:'2026-08-12',reason:'Already on leave',
  },rohan)).status,409);
  assert.equal((await req('/api/self/leave','POST',{
    leaveTypeId,from:'2026-08-14',to:'2026-08-14',reason:'Already working remotely',
  },rohan)).status,409);

  const bulkWmRes = await json(req('/api/team/work-modes/bulk-decision', 'POST', {
    ids: [wm1, wmOther], decision: 'Approved', reason: 'Approved for sprint',
  }, mgr));
  assert.equal(bulkWmRes.processed, 1);
  assert.equal(bulkWmRes.skipped.length, 1);
  assert.equal(bulkWmRes.skipped[0].id, wmOther);

  // 5. Who's Away Calendar — team scope isolation, company scope authorization, and holiday payload
  assert.equal((await req('/api/leave/who-is-away?from=2026-08-01&to=2026-08-31&scope=team', 'GET', undefined, asha)).status, 403);
  assert.equal((await req('/api/leave/who-is-away?from=2026-08-01&to=2026-08-31&scope=company', 'GET', undefined, mgr)).status, 403);

  const teamAway = await json(req('/api/leave/who-is-away?from=2026-08-01&to=2026-08-31&scope=team', 'GET', undefined, mgr));
  assert.equal(teamAway.employees.length, 2);
  assert.ok(teamAway.employees.every(e => e.id === rep1Id || e.id === rep2Id));
  assert.equal(teamAway.leaves.length, 2);
  assert.equal(teamAway.workModes.length, 1);
  assert.ok(teamAway.holidays.some(h => h.holiday_date === '2026-08-15'));

  const companyAway = await json(req(`/api/leave/who-is-away?from=2026-08-01&to=2026-08-31&scope=company&siteId=${siteB}`, 'GET', undefined, admin));
  assert.equal(companyAway.employees.length, 2); // Kiran + Suresh at siteB
  assert.equal(companyAway.leaves.length, 1);
  assert.equal(companyAway.leaves[0].id, lvOther);

  // 6. Attendance Outcomes — site/department filtering + punches[] drill-down evidence
  const outAll = await json(req('/api/attendance/outcomes?from=2026-08-03&to=2026-08-03', 'GET', undefined, admin));
  assert.ok(outAll.sites.length >= 2);
  assert.ok(outAll.departments.length >= 2);
  const ashaDay = outAll.items.find(r => r.employeeId === rep1Id);
  assert.ok(ashaDay);
  assert.equal(ashaDay.siteName, siteAName);
  assert.equal(ashaDay.departmentName, 'Engineering');
  assert.equal(ashaDay.outcome, 'Present');
  assert.equal(ashaDay.punches.length, 2);

  const outSiteB = await json(req(`/api/attendance/outcomes?from=2026-08-03&to=2026-08-03&siteId=${siteB}&departmentId=${deptOps}`, 'GET', undefined, admin));
  assert.equal(outSiteB.items.length, 1);
  assert.equal(outSiteB.items[0].employeeId, otherId);
});
