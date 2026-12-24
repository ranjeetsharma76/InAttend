import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

async function harness(t) {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const server = createApp(db, { setupKey: 'Test-only-setup-key-123456789012345' }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(async () => {
    await new Promise(r => server.close(r));
    await db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const password = 'Testing-Password-2026!';
  const req = (path, method = 'GET', body, cookie) =>
    fetch(base + path, {
      method,
      headers: {
        origin: 'http://localhost:3000',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  assert.equal((await req('/api/setup', 'POST', {
    setupKey: 'Test-only-setup-key-123456789012345',
    companyName: 'InAttend Enterprise Test',
    username: 'admin',
    displayName: 'Primary Admin',
    password,
  })).status, 201);
  const login = async username => (await req('/api/login', 'POST', { username, password })).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin');
  return { db, req, login, admin, password };
}

test('shift masters versioning, roster planning, rest checks, swaps, and attendance outcomes', async t => {
  const { db, req, login, admin, password } = await harness(t);

  // Create manager + 2 employees
  const mgrId = (await (await req('/api/employees', 'POST', { employeeNumber: 'M01', displayName: 'Team Manager', email: 'm@example.test', hireDate: '2025-01-01' }, admin)).json()).id;
  const e1Id = (await (await req('/api/employees', 'POST', { employeeNumber: 'E01', displayName: 'Asha Rao', email: 'asha@example.test', hireDate: '2025-01-01' }, admin)).json()).id;
  const e2Id = (await (await req('/api/employees', 'POST', { employeeNumber: 'E02', displayName: 'Vikram Nair', email: 'vikram@example.test', hireDate: '2025-01-01' }, admin)).json()).id;

  assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: mgrId, username: 'mgr', password, role: 'manager' }, admin)).status, 201);
  assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: e1Id, username: 'asha', password, role: 'employee' }, admin)).status, 201);
  assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: e2Id, username: 'vikram', password, role: 'employee' }, admin)).status, 201);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: e1Id, managerEmployeeId: mgrId }, admin)).status, 204);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: e2Id, managerEmployeeId: mgrId }, admin)).status, 204);

  const mgr = await login('mgr');
  const asha = await login('asha');
  const vikram = await login('vikram');

  // 1. Shift master creation & versioning (managers cannot create)
  assert.equal((await req('/api/shifts/masters', 'POST', { code: 'DAY', name: 'Day Shift', startTime: '09:00', endTime: '18:00' }, mgr)).status, 403);
  const v1 = (await (await req('/api/shifts/masters', 'POST', { code: 'DAY', name: 'Day Shift', startTime: '09:00', endTime: '18:00', breakMinutes: 60, graceMinutes: 10, halfDayMinutes: 240, minPresentMinutes: 420, minRestHours: 11 }, admin)).json()).id;
  const v2 = (await (await req('/api/shifts/masters', 'POST', { code: 'DAY', name: 'Day Shift Revised', startTime: '09:30', endTime: '18:30', breakMinutes: 60, graceMinutes: 15, halfDayMinutes: 240, minPresentMinutes: 420, minRestHours: 11 }, admin)).json()).id;
  const nightId = (await (await req('/api/shifts/masters', 'POST', { code: 'NIGHT', name: 'Night Shift', startTime: '22:00', endTime: '06:00', overnight: true, breakMinutes: 30, graceMinutes: 10, halfDayMinutes: 240, minPresentMinutes: 420, minRestHours: 11 }, admin)).json()).id;

  const masters = await (await req('/api/shifts/masters', 'GET', undefined, mgr)).json();
  assert.equal(masters.find(m => m.id === v1).status, 'Superseded');
  assert.equal(masters.find(m => m.id === v2).version, 2);
  assert.equal(masters.find(m => m.id === v2).status, 'Active');

  // 2. Manager assigns Draft shifts in future week + overnight minimum rest check
  const futureYear = new Date().getUTCFullYear() + 1;
  const d1 = `${futureYear}-03-02`;
  const d2 = `${futureYear}-03-03`;
  const d3 = `${futureYear}-03-04`;

  assert.equal((await req('/api/rosters/from-master', 'POST', { employeeId: e1Id, dates: [d1], shiftMasterId: nightId, status: 'Draft' }, mgr)).status, 201);
  // Next day morning shift starts 09:30, only 3.5h after 06:00 night end -> must fail minRestHours (11h)
  assert.equal((await req('/api/rosters/from-master', 'POST', { employeeId: e1Id, dates: [d2], shiftMasterId: v2, status: 'Draft' }, mgr)).status, 409);

  // Assign published future shifts for swap test
  const r1Res = await req('/api/rosters/from-master', 'POST', { employeeId: e1Id, dates: [d3], shiftMasterId: v2, status: 'Draft' }, mgr);
  assert.equal(r1Res.status, 201);
  const r2Res = await req('/api/rosters/from-master', 'POST', { employeeId: e2Id, dates: [d3], shiftMasterId: nightId, status: 'Draft' }, mgr);
  assert.equal(r2Res.status, 201);

  // Draft shifts must NOT appear in employee published roster yet
  const beforePub = await (await req('/api/self/published-rosters', 'GET', undefined, asha)).json();
  assert.equal(beforePub.mine.length, 0);

  // Publish drafts
  const pubRes = await (await req('/api/rosters/publish', 'POST', { from: d1, to: d3, employeeIds: [e1Id, e2Id] }, mgr)).json();
  assert.equal(pubRes.published, 3);

  // Copy week
  const copyRes = await (await req('/api/rosters/copy-week', 'POST', { sourceWeekStart: d1, targetWeekStart: `${futureYear}-03-09`, employeeIds: [e1Id, e2Id], status: 'Draft' }, mgr)).json();
  assert.equal(copyRes.copied, 3);

  // 3. Employee shift swap: colleague consent + manager approval atomic swap
  const r1Id = (await r1Res.json()).ids[0];
  const r2Id = (await r2Res.json()).ids[0];
  const swapCreate = await req('/api/self/swaps', 'POST', { requesterRosterId: r1Id, colleagueRosterId: r2Id, reason: 'Family commitment' }, asha);
  assert.equal(swapCreate.status, 201);
  const swapId = (await swapCreate.json()).id;
  const reverse = { requesterRosterId:r2Id, colleagueRosterId:r1Id, reason:'Competing swap' };
  assert.equal((await req('/api/self/swaps','POST',reverse,vikram)).status,409);
  const pagedSwaps=await req('/api/team/swaps/paged?page=1&pageSize=1','GET',null,mgr);
  assert.equal(pagedSwaps.status,200);
  const swapPage=await pagedSwaps.json();
  assert.equal(swapPage.total,1);
  assert.equal(swapPage.items[0].id,swapId);

  // Manager cannot approve before colleague consents
  assert.equal((await req(`/api/team/swaps/${swapId}/decision`, 'POST', { decision: 'Approved', reason: 'Premature' }, mgr)).status, 409);
  // Colleague consents
  assert.equal((await req(`/api/self/swaps/${swapId}/colleague`, 'POST', { decision: 'Accept' }, vikram)).status, 204);
  const outsideId=(await (await req('/api/employees','POST',{employeeNumber:'OUT01',displayName:'Other Manager',email:'other-manager@example.test',hireDate:'2025-01-01'},admin)).json()).id;
  assert.equal((await req('/api/employee-accounts','POST',{employeeId:outsideId,username:'outside-manager',password,role:'manager'},admin)).status,201);
  const outside=await login('outside-manager');
  assert.equal((await req(`/api/team/swaps/${swapId}/decision`,'POST',{decision:'Rejected',reason:'Out of scope'},outside)).status,404);
  assert.equal((await req('/api/self/swaps','POST',reverse,vikram)).status,409);
  // A neighboring overnight shift can become incompatible after the request
  // was created. Approval must recheck the recipient's rest gap atomically.
  const adjacentRes=await req('/api/rosters/from-master','POST',{employeeId:e2Id,dates:[d2],shiftMasterId:nightId,status:'Published'},mgr);
  assert.equal(adjacentRes.status,201);
  const adjacentId=(await adjacentRes.json()).ids[0];
  const rejectedGap=await req(`/api/team/swaps/${swapId}/decision`,'POST',{decision:'Approved',reason:'Check rest gap'},mgr);
  assert.equal(rejectedGap.status,409);
  assert.match((await rejectedGap.json()).error,/rest gap/i);
  assert.equal((await db.query('SELECT status FROM shift_swap_requests WHERE id=?',[swapId]))[0].status,'PendingManager');
  assert.equal((await db.query('SELECT shift_master_id FROM shift_rosters WHERE id=?',[r1Id]))[0].shift_master_id,v2);
  await db.query("UPDATE shift_rosters SET status='Cancelled' WHERE id=?",[adjacentId]);
  const originalCapture=(await db.query('SELECT capture_start FROM shift_rosters WHERE id=?',[r1Id]))[0].capture_start;
  await db.query('UPDATE shift_rosters SET capture_start=? WHERE id=?',['2000-01-01T00:00:00.000Z',r1Id]);
  const expired=await req(`/api/team/swaps/${swapId}/decision`,'POST',{decision:'Approved',reason:'Shift already started'},mgr);
  assert.equal(expired.status,409);
  assert.match((await expired.json()).error,/future shifts/i);
  assert.equal((await db.query('SELECT status FROM shift_swap_requests WHERE id=?',[swapId]))[0].status,'PendingManager');
  await db.query('UPDATE shift_rosters SET capture_start=? WHERE id=?',[originalCapture,r1Id]);
  // Manager approves -> swaps both rosters atomically & records revisions
  assert.equal((await req(`/api/team/swaps/${swapId}/decision`, 'POST', { decision: 'Approved', reason: 'Coverage verified' }, mgr)).status, 204);

  const r1After = (await db.query('SELECT shift_master_id FROM shift_rosters WHERE id=?', [r1Id]))[0];
  const r2After = (await db.query('SELECT shift_master_id FROM shift_rosters WHERE id=?', [r2Id]))[0];
  assert.equal(r1After.shift_master_id, nightId);
  assert.equal(r2After.shift_master_id, v2);
  const revs = await (await req(`/api/rosters/${r1Id}/revisions`, 'GET', undefined, mgr)).json();
  assert.equal(revs.length, 1);

  // 4. Attendance outcomes (Present, Late, Half-day, Missing punch, Absent)
  const pastDays = ['2026-01-12', '2026-01-13', '2026-01-14', '2026-01-15', '2026-01-16'];
  assert.equal((await req('/api/rosters/from-master', 'POST', { employeeId: e1Id, dates: pastDays, shiftMasterId: v2, status: 'Published' }, admin)).status, 201);
  const companyId = (await db.query('SELECT company_id FROM employees WHERE id=?', [e1Id]))[0].company_id;
  const now = new Date().toISOString();
  // Asia/Kolkata is UTC+05:30 -> 09:30 IST = 04:00 UTC, 18:30 IST = 13:00 UTC
  const punches = [
    ['2026-01-12T04:00:00.000Z', 'IN'], ['2026-01-12T13:00:00.000Z', 'OUT'], // Present (540-60 = 480m >= 420m)
    ['2026-01-13T04:30:00.000Z', 'IN'], ['2026-01-13T13:30:00.000Z', 'OUT'], // Late (+15m beyond 15m grace, 480m net)
    ['2026-01-14T04:00:00.000Z', 'IN'], ['2026-01-14T10:00:00.000Z', 'OUT'], // Half-day (360-60 = 300m, between 240 and 420)
    ['2026-01-15T04:00:00.000Z', 'IN'],                                      // Missing punch
    // 2026-01-16: no punches -> Absent
  ];
  for (const [at, dir] of punches) {
    await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), companyId, e1Id, at, dir, 'device', 'office', now]);
  }
  const outcomes = await (await req(`/api/attendance/outcomes?from=2026-01-12&to=2026-01-16&employeeId=${e1Id}`, 'GET', undefined, admin)).json();
  const byDate = Object.fromEntries(outcomes.items.map(i => [i.shiftDate, i.outcome]));
  assert.equal(byDate['2026-01-12'], 'Present');
  assert.equal(byDate['2026-01-13'], 'Late');
  assert.equal(byDate['2026-01-14'], 'Half-day');
  assert.equal(byDate['2026-01-15'], 'Missing punch');
  assert.equal(byDate['2026-01-16'], 'Absent');
});

test('leave proration, comp-off vs overtime exclusion, encashment, payroll overview, and paged exports', async t => {
  const { db, req, login, admin, password } = await harness(t);

  // Configure leave calendar
  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, admin)).status, 204);

  // Create manager, mid-month joiner, and veteran employee
  const mgrId = (await (await req('/api/employees', 'POST', { employeeNumber: 'M10', displayName: 'Mgr Priya', email: 'mp@example.test', hireDate: '2025-01-01' }, admin)).json()).id;
  const midJoinId = (await (await req('/api/employees', 'POST', { employeeNumber: 'E10', displayName: 'Mid Joiner', email: 'mid@example.test', hireDate: '2026-01-16' }, admin)).json()).id;
  const vetId = (await (await req('/api/employees', 'POST', { employeeNumber: 'E11', displayName: 'Senior Dev', email: 'vet@example.test', hireDate: '2025-01-01' }, admin)).json()).id;

  assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: mgrId, username: 'mpriya', password, role: 'manager' }, admin)).status, 201);
  assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: vetId, username: 'sdev', password, role: 'employee' }, admin)).status, 201);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: vetId, managerEmployeeId: mgrId }, admin)).status, 204);
  const mgr = await login('mpriya');
  const emp = await login('sdev');

  // 1. Leave type with monthly accrual, proration, minServiceDays=0, and encashable
  const elId = (await (await req('/api/leave/types', 'POST', {
    code: 'EL', name: 'Earned Leave', paid: true, tracksBalance: true,
    annualEntitlement: 24, accrual: 'monthly', carryForwardMax: 30,
    prorateMidPeriod: true, minServiceDays: 0, encashable: true, encashmentMax: 10,
  }, admin)).json()).id;

  // Run accrual for 2026-01 (31 days): vet gets 2.0 days; midJoin (16..31 = 16/31) gets ~1.03 days
  const acc = await (await req('/api/leave/accrual/run', 'POST', { month: '2026-01' }, admin)).json();
  assert.equal(acc.credited, 3);
  const bals = await (await req('/api/leave/balances', 'GET', undefined, admin)).json();
  const vetBal = bals.find(b => b.employee_id === vetId && b.leave_type_id === elId).days;
  const midBal = bals.find(b => b.employee_id === midJoinId && b.leave_type_id === elId).days;
  assert.equal(vetBal, 2);
  assert.ok(midBal > 0.9 && midBal < 1.2, `Expected prorated ~1.03, got ${midBal}`);

  // 2. Comp-off mutual exclusion with overtime on same shift
  const masterId = (await (await req('/api/shifts/masters', 'POST', { code: 'GEN', name: 'General', startTime: '09:00', endTime: '18:00' }, admin)).json()).id;
  const rId = (await (await req('/api/rosters/from-master', 'POST', { employeeId: vetId, dates: ['2026-01-18'], shiftMasterId: masterId, status: 'Published' }, admin)).json()).ids[0];
  const rRow = (await db.query('SELECT company_id, shift_start, shift_end FROM shift_rosters WHERE id=?', [rId]))[0];
  const companyId = rRow.company_id;
  const adminUserId = (await db.query('SELECT id FROM users WHERE company_id=? LIMIT 1', [companyId]))[0].id;
  const now = new Date().toISOString();
  const punchIn = rRow.shift_start;
  const punchOut = new Date(Date.parse(rRow.shift_end) + 70 * 60000).toISOString();
  await db.query('INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)', [randomUUID(), companyId, '2026-01-01', 180, 'Standard OT cap', now, adminUserId]);
  await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), companyId, vetId, punchIn, 'IN', 'device', 'office', now]);
  await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), companyId, vetId, punchOut, 'OUT', 'device', 'office', now]);

  assert.equal((await req('/api/self/comp-off', 'POST', { workDate: '2026-01-19', rosterId: rId, hoursWorked: 8, creditDays: 1, reason: 'Wrong date' }, emp)).status, 400);
  assert.equal((await req('/api/self/comp-off', 'POST', { workDate: '2026-02-30', hoursWorked: 8, creditDays: 1, reason: 'Invalid date' }, emp)).status, 400);
  const dateOnly = { workDate: '2026-01-18', hoursWorked: 8, creditDays: 1, reason: 'Sunday release' };
  const firstClaim = await req('/api/self/comp-off', 'POST', dateOnly, emp);
  assert.equal(firstClaim.status, 201);
  assert.equal((await req('/api/self/comp-off', 'POST', { ...dateOnly, rosterId: rId }, emp)).status, 409);
  const firstClaimId = (await firstClaim.json()).id;
  assert.equal((await req('/api/team/comp-off/' + firstClaimId + '/decision', 'POST', { decision: 'Rejected', reason: 'Attach roster' }, mgr)).status, 204);
  const coRes = await req('/api/self/comp-off', 'POST', { workDate: '2026-01-18', rosterId: rId, hoursWorked: 8, creditDays: 1, reason: 'Sunday release' }, emp);
  assert.equal(coRes.status, 201);
  const coId = (await coRes.json()).id;
  // Paid overtime on the SAME shift must be rejected with 409 due to comp-off mutual exclusion
  const otRes = await req('/api/self/overtime', 'POST', { rosterId: rId, minutes: 60, reason: 'Double dip' }, emp);
  assert.equal(otRes.status, 409);
  assert.match((await otRes.json()).error, /comp-off/i);
  // Manager approves comp-off -> credits CO balance
  assert.equal((await req(`/api/team/comp-off/${coId}/decision`, 'POST', { decision: 'Approved', reason: 'Verified release work' }, mgr)).status, 204);
  const typesAfter = await (await req('/api/leave/types', 'GET', undefined, admin)).json();
  const coType = typesAfter.find(x => x.code === 'CO');
  assert.ok(coType, 'CO leave type should be auto-created on approval');
  const balsAfterCo = await (await req('/api/leave/balances', 'GET', undefined, admin)).json();
  assert.equal(balsAfterCo.find(b => b.employee_id === vetId && b.leave_type_id === coType.id).days, 1);

  // 3. Leave encashment + payroll overview & breakdown
  const encRes = await req('/api/self/encashment', 'POST', { leaveTypeId: elId, days: 1, period: '2026-01', reason: 'Encash 1 day' }, emp);
  assert.equal(encRes.status, 201);
  const encId = (await encRes.json()).id;
  assert.equal((await req(`/api/leave/encashment/${encId}/decision`, 'POST', { decision: 'Approved', reason: 'Approved for Jan payroll' }, admin)).status, 204);

  const draftId = (await (await req('/api/payroll/drafts', 'POST', { period: '2026-01' }, admin)).json()).id;
  const overview = await (await req('/api/payroll/periods/overview', 'GET', undefined, admin)).json();
  const jan = overview.find(p => p.id === draftId);
  assert.equal(jan.approvedEncashmentDays, 1);

  const empBreakdown = await (await req(`/api/payroll/drafts/${draftId}/employees`, 'GET', undefined, admin)).json();
  const vetPay = empBreakdown.employees.find(e => e.employeeId === vetId);
  assert.equal(vetPay.encashmentDays, 1);
  assert.equal(vetPay.payableDays, 31);

  const sumCsv = await req(`/api/payroll/drafts/${draftId}/summary.csv`, 'GET', undefined, admin);
  assert.equal(sumCsv.status, 200);
  const sumText = await sumCsv.text();
  assert.match(sumText, /approved_encashment_days/);
  assert.match(sumText, /Senior Dev/);

  // 4. Paginated APIs and permission-checked CSV exports
  const pagedEmps = await (await req('/api/employees/paged?page=1&pageSize=10&sort=name&dir=asc&q=Senior', 'GET', undefined, admin)).json();
  assert.equal(pagedEmps.total, 1);
  assert.equal(pagedEmps.items[0].display_name, 'Senior Dev');
  assert.equal((await req('/api/employees/paged', 'GET', undefined, emp)).status, 403);
  assert.equal((await req('/api/exports/employees.csv', 'GET', undefined, emp)).status, 403);
  const expCsv = await req('/api/exports/employees.csv', 'GET', undefined, admin);
  assert.equal(expCsv.status, 200);
  assert.match(await expCsv.text(), /employee_number/);
});
