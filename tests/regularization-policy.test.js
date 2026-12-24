import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import {siteLocalDateTime} from '../server/domain/site-time.js';
import {checkedInstant} from '../server/modules/attendance/onBehalfPunch.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('site-local punch conversion rejects missing and repeated DST times',()=>{
 assert.throws(()=>checkedInstant('2026-03-08','02:30','America/New_York'),/does not exist/);
 assert.throws(()=>checkedInstant('2026-11-01','01:30','America/New_York'),/ambiguous/);
 assert.equal(checkedInstant('2026-03-08','03:30','America/New_York'),'2026-03-08T07:30:00.000Z');
});

function utcYmdOffset(daysOffset) {
  const d = new Date(Date.now() + daysOffset * 86400000);
  return d.toISOString().slice(0, 10);
}

test('Bulk Shift-Group & Anomaly-Filtered Regularization + Enterprise Regularization Policy Engine', async t => {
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

  // 1. Setup company, site, department, two shift masters (Shift A 09:00-18:00, Shift B 14:00-23:00)
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Aether Dynamics India Pvt Ltd',
    username: 'sysadmin',
    displayName: 'Vikram Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'sysadmin', password: 'StrongPassword#1' }));

  const sites = await json(req('/api/org/sites', 'GET', undefined, admin));
  const siteA = sites[0].id;
  const deptEng = (await json(req('/api/org/masters', 'POST', {
    kind: 'department', code: 'ENG', name: 'Engineering',
  }, admin))).id;

  const shiftA = (await json(req('/api/shifts/masters', 'POST', {
    code: 'SHFA', name: 'General Shift A', startTime: '09:00', endTime: '18:00',
    breakMinutes: 0, graceMinutes: 15, minPresentMinutes: 480, halfDayMinutes: 240,
  }, admin))).id;
  const shiftB = (await json(req('/api/shifts/masters', 'POST', {
    code: 'SHFB', name: 'Afternoon Shift B', startTime: '14:00', endTime: '23:00',
    breakMinutes: 0, graceMinutes: 15, minPresentMinutes: 480, halfDayMinutes: 240,
  }, admin))).id;

  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [] }, admin)).status, 204);

  const mgrId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'M01', displayName: 'Meera Manager', email: 'meera@aether.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01',
  }, admin))).id;
  const e1Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E01', displayName: 'Arjun ShiftA', email: 'arjun@aether.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01', defaultShiftMasterId: shiftA,
  }, admin))).id;
  const e2Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E02', displayName: 'Neha ShiftA', email: 'neha@aether.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01', defaultShiftMasterId: shiftA,
  }, admin))).id;
  const e3Id = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E03', displayName: 'Rohan ShiftB', email: 'rohan@aether.in',
    siteId: siteA, departmentId: deptEng, startDate: '2025-01-01', defaultShiftMasterId: shiftB,
  }, admin))).id;

  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrId, username: 'meera', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: e1Id, username: 'arjun', password: 'StrongPassword#3', role: 'employee' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: e2Id, username: 'neha', password: 'StrongPassword#4', role: 'employee' }, admin));

  for (const eid of [e1Id, e2Id, e3Id]) {
    assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: eid, managerEmployeeId: mgrId }, admin)).status, 204);
  }

  const empCookie = cookie(await req('/api/login', 'POST', { username: 'arjun', password: 'StrongPassword#3' }));
  const nehaCookie = cookie(await req('/api/login', 'POST', { username: 'neha', password: 'StrongPassword#4' }));
  const mgrCookie = cookie(await req('/api/login', 'POST', { username: 'meera', password: 'StrongPassword#2' }));

  // 2. Test Bulk Regularization by Shift Group + Anomaly Filter + Dry-Run Preview
  // Set up 2026-08-10 and 2026-08-11:
  // - e1 (Shift A): Present cleanly on both days (09:00-18:00 IST) -> should NOT be touched by anomalies_only
  // - e2 (Shift A): Absent on 2026-08-10, Open IN punch (missing OUT) on 2026-08-11 -> SHOULD be rectified
  // - e3 (Shift B): Absent on both days, but NOT in Shift A -> SHOULD NOT be touched by Shift A targetScope
  for (const eid of [e1Id, e2Id]) {
    await json(req('/api/rosters/from-master', 'POST', {
      employeeId: eid, dates: ['2026-08-10', '2026-08-11'], shiftMasterId: shiftA, status: 'Published',
    }, admin));
  }
  await json(req('/api/rosters/from-master', 'POST', {
    employeeId: e3Id, dates: ['2026-08-10', '2026-08-11'], shiftMasterId: shiftB, status: 'Published',
  }, admin));

  // e1 clean punches
  await json(req('/api/punches', 'POST', { employeeId: e1Id, direction: 'IN', occurredAt: '2026-08-10T03:30:00.000Z' }, admin));
  await json(req('/api/punches', 'POST', { employeeId: e1Id, direction: 'OUT', occurredAt: '2026-08-10T12:30:00.000Z' }, admin));
  await json(req('/api/punches', 'POST', { employeeId: e1Id, direction: 'IN', occurredAt: '2026-08-11T03:30:00.000Z' }, admin));
  await json(req('/api/punches', 'POST', { employeeId: e1Id, direction: 'OUT', occurredAt: '2026-08-11T12:30:00.000Z' }, admin));
  // e2 missing OUT on 2026-08-11
  await json(req('/api/punches', 'POST', { employeeId: e2Id, direction: 'IN', occurredAt: '2026-08-11T03:30:00.000Z' }, admin));

  const preview = await json(req('/api/regularizations/bulk-preview', 'POST', {
    targetScope: 'shift_group',
    shiftMasterId: shiftA,
    anomalyFilter: 'missing_or_absent',
    durationType: 'full_day',
    fromDate: '2026-08-10',
    toDate: '2026-08-11',
    inTime: '09:00',
    outTime: '18:00',
    category: 'biometric_issue',
    reason: 'Shift A biometric outage dry-run',
  }, mgrCookie));

  assert.equal(preview.targetEmployeesCount, 2); // e1 and e2 only, not e3
  assert.equal(preview.appliedCount, 2); // e2 on Aug 10 (Absent) and e2 on Aug 11 (Missing Punch)
  assert.equal(preview.skippedCount, 2); // e1 on Aug 10 and Aug 11 (clean Present)
  assert.equal(preview.anomalyBreakdown.absent, 1);
  assert.equal(preview.anomalyBreakdown.missingPunch, 1);

  const applyShiftRes = await json(req('/api/regularizations/bulk-apply', 'POST', {
    targetScope: 'shift_group',
    shiftMasterId: shiftA,
    anomalyFilter: 'missing_or_absent',
    durationType: 'full_day',
    fromDate: '2026-08-10',
    toDate: '2026-08-11',
    inTime: '09:00',
    outTime: '18:00',
    category: 'biometric_issue',
    reason: 'Shift A biometric outage rectification',
  }, mgrCookie));

  assert.equal(applyShiftRes.appliedCount, 2);
  assert.equal(applyShiftRes.skippedCount, 2);

  // Verify e2 is now Present on both Aug 10 and Aug 11, while e3 (Shift B) remains Absent
  const augCheck = await json(req('/api/attendance/outcomes?from=2026-08-10&to=2026-08-11', 'GET', undefined, admin));
  const e2Aug10 = augCheck.items.find(r => r.employeeId === e2Id && r.shiftDate === '2026-08-10');
  const e2Aug11 = augCheck.items.find(r => r.employeeId === e2Id && r.shiftDate === '2026-08-11');
  const e3Aug10 = augCheck.items.find(r => r.employeeId === e3Id && r.shiftDate === '2026-08-10');
  assert.equal(e2Aug10.outcome, 'Present');
  assert.equal(e2Aug11.outcome, 'Present');
  assert.equal(e3Aug10.outcome, 'Absent');

  // 3. Enterprise Regularization Policy Engine RBAC & Configuration
  assert.equal((await req('/api/regularization/policies', 'POST', {
    name: 'Unauthorized Policy',
    effectiveFrom: '2025-01-01',
  }, empCookie)).status, 403);

  const policyRes = await json(req('/api/regularization/policies', 'POST', {
    name: 'FY26 Auto-Approval & Forgiveness Policy',
    effectiveFrom: '2025-01-01',
    maxLookbackDays: 30,
    monthlyAutoApproveLimit: 3,
    missedPunchEnabled: true,
    missedPunchWindowDays: 5,
    missedPunchAutoApproveMaxMinutes: 30,
    missedPunchAutoApproveMonthlyCap: 1,
    shiftMismatchEnabled: true,
    shiftMismatchToleranceMinutes: 120,
    shiftMismatchAutoApproveMaxMinutes: 30,
    shiftMismatchAllowCrossShift: true,
    strikeForgivenessEnabled: true,
    strikeWindowDays: 10,
    strikeMaxDailyHours: 9,
    strikeAutoApproveMaxHours: 4,
    strikeRequireLocationNote: false,
    notes: 'Enterprise attendance policy v1',
  }, admin));
  assert.ok(policyRes.id);

  // A manager-submitted correction uses the employee's site time zone and
  // remains pending even if the policy would auto-approve a self request.
  const nySite=(await json(req('/api/org/sites','POST',{code:'NY',name:'New York',timeZone:'America/New_York'},admin))).id;
  const nyEmployee=(await json(req('/api/employees','POST',{employeeNumber:'NY01',displayName:'New York Employee',email:'ny@example.invalid',siteId:nySite,startDate:utcYmdOffset(-20)},admin))).id;
  assert.equal((await req('/api/reporting-lines','PUT',{employeeId:nyEmployee,managerEmployeeId:mgrId},admin)).status,204);
  const localDate=utcYmdOffset(-2);
  const onBehalf=await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:localDate,time:'09:00',direction:'IN',requestMode:'single',category:'forgot_punch',reason:'Missed terminal'},mgrCookie);
  assert.equal(onBehalf.status,201,await onBehalf.clone().text());
  const onBehalfId=(await onBehalf.json()).id;
  const saved=(await db.query('SELECT occurred_at,status,auto_approved FROM regularization_requests WHERE id=?',[onBehalfId]))[0];
  assert.equal(saved.occurred_at,siteLocalDateTime(localDate,'09:00','America/New_York'));
  assert.equal(saved.status,'Pending');assert.equal(saved.auto_approved,0);
  assert.equal((await db.query('SELECT id FROM punches WHERE employee_id=?',[nyEmployee])).length,0);
  assert.equal((await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:localDate,time:'09:00',direction:'IN',reason:'Duplicate correction'},mgrCookie)).status,409);
  assert.equal((await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:localDate,time:'09:30',direction:'IN',reason:'Not a manager'},empCookie)).status,403);
  assert.equal((await req(`/api/team/regularizations/${onBehalfId}/decision`,'POST',{decision:'Approved',reason:'Review'},mgrCookie)).status,403);
  assert.equal((await req('/api/team/regularizations/on-behalf','POST',{employeeId:mgrId,date:localDate,time:'09:00',direction:'IN',reason:'Personal request'},mgrCookie)).status,403);
  assert.equal((await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:utcYmdOffset(2),time:'09:00',direction:'IN',reason:'Future punch'},mgrCookie)).status,400);
  const tooOld=utcYmdOffset(-12);
  assert.equal((await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:tooOld,time:'09:00',direction:'IN',reason:'Expired request'},mgrCookie)).status,409);
  const leadId=(await json(req('/api/employees','POST',{employeeNumber:'LEAD01',displayName:'Senior Manager',email:'lead@example.invalid',siteId:siteA,startDate:utcYmdOffset(-20)},admin))).id;
  await json(req('/api/employee-accounts','POST',{employeeId:leadId,username:'lead01',password:'StrongPassword#2',role:'manager'},admin));
  assert.equal((await req('/api/reporting-lines','PUT',{employeeId:mgrId,managerEmployeeId:leadId},admin)).status,204);
  const leadCookie=cookie(await req('/api/login','POST',{username:'lead01',password:'StrongPassword#2'}));
  const workMode=await req('/api/team/requests/on-behalf','POST',{kind:'work_mode',employeeId:nyEmployee,from:localDate,to:localDate,mode:'WFH',reason:'Terminal outage'},mgrCookie);
  assert.equal(workMode.status,201,await workMode.clone().text());
  const workModeId=(await workMode.json()).id;
  const requestLeave = day => req('/api/team/requests/on-behalf','POST',{kind:'leave',employeeId:nyEmployee,from:day,to:day,reason:'Medical appointment'},mgrCookie);
  assert.equal((await requestLeave(localDate)).status,409);
  // Keep the leave in the same period as WFH for the closing checks, on a distinct date.
  const leaveDate = localDate.endsWith('-01') ? utcYmdOffset(-1) : utcYmdOffset(-3);
  const leave=await requestLeave(leaveDate);
  assert.equal(leave.status,201,await leave.clone().text());
  const leaveId=(await leave.json()).id;
  const draftRes=await json(req('/api/payroll/drafts','POST',{period:localDate.slice(0,7)},admin));
  const companyId=(await db.query('SELECT company_id FROM employees WHERE id=?',[nyEmployee]))[0].company_id;
  await db.query('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draftRes.id,companyId,'Closing',new Date().toISOString(),'fixture']);
  const closeDecision=await req(`/api/team/regularizations/${onBehalfId}/decision`,'POST',{decision:'Approved',reason:'Review'},leadCookie);
  assert.equal(closeDecision.status,409);
  assert.equal((await req(`/api/team/work-modes/${workModeId}/decision`,'POST',{decision:'Approved',reason:'Review'},leadCookie)).status,409);
  const workModeBulk=await json(req('/api/team/work-modes/bulk-decision','POST',{ids:[workModeId],decision:'Approved',reason:'Review'},leadCookie));
  assert.equal(workModeBulk.processed,0);assert.equal(workModeBulk.skipped.length,1);
  assert.equal((await db.query('SELECT status FROM work_mode_requests WHERE id=?',[workModeId]))[0].status,'Pending');
  assert.equal((await req(`/api/team/leave/${leaveId}/decision`,'POST',{decision:'Approved',reason:'Review'},leadCookie)).status,409);
  assert.equal((await req(`/api/leave/requests/${leaveId}/decision`,'POST',{decision:'Approved',reason:'Review'},admin)).status,409);
  const leaveBulk=await json(req('/api/team/leave/bulk-decision','POST',{ids:[leaveId],decision:'Approved',reason:'Review'},leadCookie));
  assert.equal(leaveBulk.processed,0);assert.equal(leaveBulk.skipped.length,1);
  assert.equal((await db.query('SELECT status FROM leave_requests WHERE id=?',[leaveId]))[0].status,'Pending');
  assert.equal((await db.query('SELECT id FROM punches WHERE employee_id=?',[nyEmployee])).length,0);
  const inClosed=await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:localDate,time:'10:00',direction:'OUT',reason:'Closing period'},mgrCookie);
  assert.equal(inClosed.status,409);
  await db.query("UPDATE payroll_reconciliation SET state='Sealed' WHERE draft_id=?",[draftRes.id]);
  assert.equal((await req(`/api/team/leave/${leaveId}/decision`,'POST',{decision:'Approved',reason:'Review sealed period'},leadCookie)).status,409);
  assert.equal((await req(`/api/team/work-modes/${workModeId}/decision`,'POST',{decision:'Approved',reason:'Review sealed period'},leadCookie)).status,409);
  assert.equal((await req(`/api/team/regularizations/${onBehalfId}/decision`,'POST',{decision:'Approved',reason:'Review sealed period'},leadCookie)).status,409);
  assert.equal((await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:localDate,time:'10:00',direction:'OUT',reason:'Sealed period'},mgrCookie)).status,409);
  await db.query("UPDATE payroll_reconciliation SET state='Reopened' WHERE draft_id=?",[draftRes.id]);
  assert.equal((await req(`/api/team/leave/${leaveId}/decision`,'POST',{decision:'Approved',reason:'Independent review'},leadCookie)).status,204);
  assert.equal((await req(`/api/team/work-modes/${workModeId}/decision`,'POST',{decision:'Approved',reason:'Independent review'},leadCookie)).status,204);
  assert.equal((await req(`/api/team/regularizations/${onBehalfId}/decision`,'POST',{decision:'Approved',reason:'Independent review'},leadCookie)).status,204);
  assert.equal((await db.query('SELECT id FROM punches WHERE employee_id=?',[nyEmployee])).length,1);
  const overnightDate=utcYmdOffset(-3);
  const pair=await req('/api/team/regularizations/on-behalf','POST',{employeeId:nyEmployee,date:overnightDate,time:'22:00',direction:'IN',requestMode:'full_day',outDate:localDate,outTime:'06:00',reason:'Overnight terminal outage'},mgrCookie);
  assert.equal(pair.status,201,await pair.clone().text());
  const pairId=(await pair.json()).id;
  const paired=(await db.query('SELECT occurred_at,pair_out_at,status FROM regularization_requests WHERE id=?',[pairId]))[0];
  assert.equal(paired.occurred_at,siteLocalDateTime(overnightDate,'22:00','America/New_York'));
  assert.equal(paired.pair_out_at,siteLocalDateTime(localDate,'06:00','America/New_York'));
  assert.equal(paired.status,'Pending');
  // A storage failure on the OUT insert must roll back the preceding IN insert.
  await db.query(`CREATE TRIGGER test_pair_out_failure BEFORE INSERT ON punches WHEN NEW.employee_id='${nyEmployee}' AND NEW.direction='OUT' BEGIN SELECT RAISE(ABORT, 'Injected OUT failure'); END`);
  const failedBulk=await req('/api/team/regularizations/bulk-decision','POST',{ids:[pairId],decision:'Approved',reason:'Independent review'},leadCookie);
  assert.equal(failedBulk.status,500);
  assert.equal((await db.query('SELECT id FROM punches WHERE company_id=? AND employee_id=? AND occurred_at=?',[companyId,nyEmployee,paired.occurred_at])).length,0);
  assert.equal((await db.query('SELECT status FROM regularization_requests WHERE id=?',[pairId]))[0].status,'Pending');
  await db.query('DROP TRIGGER test_pair_out_failure');

  // Use yesterday and 2 days ago (always <= now and within forgiveness windows)
  const d1 = utcYmdOffset(-1); // yesterday
  const d2 = utcYmdOffset(-2); // 2 days ago
  const d3 = utcYmdOffset(-3); // 3 days ago
  const d12 = utcYmdOffset(-12); // 12 days ago (expired for missed_punch 5d & strike 10d)

  // Roster Arjun (e1) on Shift A for d1, d2, d3 and Neha (e2) on Shift A for d1, d2
  await json(req('/api/rosters/from-master', 'POST', {
    employeeId: e1Id, dates: [d1, d2, d3], shiftMasterId: shiftA, status: 'Published',
  }, admin));
  await json(req('/api/rosters/from-master', 'POST', {
    employeeId: e2Id, dates: [d1, d2], shiftMasterId: shiftA, status: 'Published',
  }, admin));

  // 3A. Self policy check & Missed Punch auto-approval (within 5d window and <=30m variance from 09:00 IST = 03:30Z)
  const selfPol = await json(req('/api/self/regularizations/policy', 'GET', undefined, empCookie));
  assert.equal(selfPol.policy.id, policyRes.id);

  const evalMissedOk = await json(req('/api/self/regularizations/evaluate', 'POST', {
    requestMode: 'single',
    occurredAt: `${d1}T03:45:00.000Z`, // 09:15 IST -> 15m variance from 09:00 Shift A
    direction: 'IN',
    category: 'forgot_punch',
  }, empCookie));
  assert.equal(evalMissedOk.allowed, true);
  assert.equal(evalMissedOk.autoApprove, true);
  assert.equal(evalMissedOk.ruleMatched, 'missed_punch');

  const missedAutoRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'single',
    occurredAt: `${d1}T03:45:00.000Z`,
    direction: 'IN',
    category: 'forgot_punch',
    reason: 'Forgot badge scan at gate',
  }, empCookie));
  assert.equal(missedAutoRes.status, 'Approved');
  assert.equal(missedAutoRes.autoApproved, true);
  assert.equal(missedAutoRes.ruleMatched, 'missed_punch');

  // Verify punch was immediately created in ledger
  const d1Out = await json(req(`/api/attendance/outcomes?from=${d1}&to=${d1}&employeeId=${e1Id}`, 'GET', undefined, admin));
  assert.equal(d1Out.items[0].punchCount, 1);

  // 3B. Missed Punch monthly cap enforcement (missedPunchAutoApproveMonthlyCap = 1 -> 2nd missed punch in same month routes to Pending)
  const missedCapRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'single',
    occurredAt: `${d1}T12:35:00.000Z`, // 18:05 IST -> 5m variance from 18:00 Shift A, same month!
    direction: 'OUT',
    category: 'forgot_punch',
    reason: 'Second missed punch in same month',
  }, empCookie));
  assert.equal(missedCapRes.status, 'Pending');
  assert.equal(missedCapRes.autoApproved, false);

  // 3C. Missed Punch exceeding threshold (60m variance > 30m) for Neha -> Pending
  const missedThresholdRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'single',
    occurredAt: `${d1}T04:30:00.000Z`, // 10:00 IST -> 60m variance from 09:00 Shift A
    direction: 'IN',
    category: 'biometric_issue',
    reason: 'Late arrival biometric issue',
  }, nehaCookie));
  assert.equal(missedThresholdRes.status, 'Pending');
  assert.equal(missedThresholdRes.autoApproved, false);

  // 3D. Missed Punch past forgiveness window (12 days ago > 5 days) -> 409
  const missedExpiredRes = await req('/api/self/regularizations', 'POST', {
    requestMode: 'single',
    occurredAt: `${d12}T03:30:00.000Z`,
    direction: 'IN',
    category: 'forgot_punch',
    reason: 'Very old missed punch',
  }, empCookie);
  assert.equal(missedExpiredRes.status, 409);
  assert.match((await missedExpiredRes.json()).error, /forgiveness window/i);

  // 3E. Shift-Mismatch Rule: Cross-shift alignment to Shift B (14:00-23:00 IST = 08:30Z-17:30Z) -> Auto-Approved!
  const shiftCrossRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'full_day',
    occurredAt: `${d2}T08:30:00.000Z`, // 14:00 IST
    outOccurredAt: `${d2}T17:30:00.000Z`, // 23:00 IST
    direction: 'IN',
    category: 'shift_mismatch',
    reason: 'Covered Afternoon Shift B for production cutover',
  }, empCookie));
  assert.equal(shiftCrossRes.status, 'Approved');
  assert.equal(shiftCrossRes.autoApproved, true);
  assert.equal(shiftCrossRes.ruleMatched, 'shift_mismatch');

  // Shift-mismatch exceeding tolerance (e.g. 12:00-21:00 IST = 180m off Shift A, doesn't match Shift B within 30m) -> 409
  const shiftExceedRes = await req('/api/self/regularizations', 'POST', {
    requestMode: 'full_day',
    occurredAt: `${d2}T06:30:00.000Z`, // 12:00 IST
    outOccurredAt: `${d2}T15:30:00.000Z`, // 21:00 IST
    direction: 'IN',
    category: 'shift_mismatch',
    reason: 'Arbitrary unaligned schedule',
  }, nehaCookie);
  assert.equal(shiftExceedRes.status, 409);
  assert.match((await shiftExceedRes.json()).error, /mismatch/i);

  // Shift-mismatch within tolerance (90m > 30m auto, <= 120m tolerance) -> Pending
  const shiftPendingRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'full_day',
    occurredAt: `${d2}T05:00:00.000Z`, // 10:30 IST (90m off 09:00)
    outOccurredAt: `${d2}T14:00:00.000Z`, // 19:30 IST (90m off 18:00)
    direction: 'IN',
    category: 'shift_mismatch',
    reason: 'Started 90m late due to client sync',
  }, nehaCookie));
  assert.equal(shiftPendingRes.status, 'Pending');
  assert.equal(shiftPendingRes.autoApproved, false);

  // 3F. Strike / Disruption Forgiveness Rule:
  // - Partial hours 3h (<= 4h auto-approve threshold) -> Auto-Approved
  const strikeAutoRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'partial_hours',
    occurredAt: `${d3}T09:30:00.000Z`, // 15:00 IST
    outOccurredAt: `${d3}T12:30:00.000Z`, // 18:00 IST (3h)
    direction: 'IN',
    category: 'strike_bandh',
    locationNote: 'Pune Metro Bandh',
    reason: 'Dispersed 3h early due to transit strike',
  }, empCookie));
  assert.equal(strikeAutoRes.status, 'Approved');
  assert.equal(strikeAutoRes.autoApproved, true);
  assert.equal(strikeAutoRes.ruleMatched, 'strike_disruption');

  // - Full day 8h (> 4h auto threshold, <= 9h daily cap) -> Pending
  const strikePendingRes = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'full_day',
    occurredAt: `${d1}T03:30:00.000Z`, // 09:00 IST
    outOccurredAt: `${d1}T11:30:00.000Z`, // 17:00 IST (8h)
    direction: 'IN',
    category: 'strike_bandh',
    locationNote: 'Citywide Bandh',
    reason: 'Full day transit closure',
  }, nehaCookie));
  assert.equal(strikePendingRes.status, 'Pending');
  assert.equal(strikePendingRes.autoApproved, false);

  // - Exceeding daily strike cap (10h > 9h) -> 409
  const strikeCapRes = await req('/api/self/regularizations', 'POST', {
    requestMode: 'full_day',
    occurredAt: `${d2}T03:30:00.000Z`,
    outOccurredAt: `${d2}T13:30:00.000Z`, // 10h
    direction: 'IN',
    category: 'strike_bandh',
    reason: 'Over daily cap strike claim',
  }, nehaCookie);
  assert.equal(strikeCapRes.status, 409);
  assert.match((await strikeCapRes.json()).error, /daily strike\/disruption forgiveness limit/i);

  // 4. Policy list stats & Archive fallback
  const listRes = await json(req('/api/regularization/policies', 'GET', undefined, admin));
  assert.equal(listRes.policies.length, 1);
  assert.ok(listRes.monthStats.autoApprovedCount >= 3);

  assert.equal((await req(`/api/regularization/policies/${policyRes.id}/status`, 'POST', { status: 'Archived' }, admin)).status, 204);

  // After archiving, requests revert cleanly to Pending manual review
  const afterArchive = await json(req('/api/self/regularizations', 'POST', {
    requestMode: 'single',
    occurredAt: `${d12}T03:30:00.000Z`,
    direction: 'IN',
    category: 'forgot_punch',
    reason: 'Standard manager approval when no active policy',
  }, empCookie));
  assert.equal(afterArchive.status, 'Pending');
  assert.equal(afterArchive.autoApproved, false);

  // 5. Sealed payroll period blocks creating a regularization policy effective in or before the sealed period (409)
  for (const eid of [mgrId, e1Id, e2Id, e3Id]) {
    await json(req('/api/rosters/from-master', 'POST', {
      employeeId: eid, dates: ['2026-07-15'], shiftMasterId: shiftA, status: 'Published',
    }, admin));
    await json(req('/api/punches', 'POST', { employeeId: eid, direction: 'IN', occurredAt: '2026-07-15T03:30:00.000Z' }, admin));
    await json(req('/api/punches', 'POST', { employeeId: eid, direction: 'OUT', occurredAt: '2026-07-15T12:30:00.000Z' }, admin));
  }
  await json(req('/api/admin-users', 'POST', {
    username: 'preparer', displayName: 'Payroll Preparer', password: 'StrongPassword#6', roles: ['attendance_admin'],
  }, admin));
  const preparerCookie = cookie(await req('/api/login', 'POST', { username: 'preparer', password: 'StrongPassword#6' }));
  await req('/api/payroll/policies', 'POST', { effectiveFrom: '2026-07-01', reason: 'Policy' }, admin);
  const correction = { occurredAt: '2026-07-15T04:00:00.000Z', direction: 'IN', reason: 'Late correction' };
  const pending = await json(req('/api/self/regularizations', 'POST', correction, empCookie));
  const draft = await json(req('/api/payroll/drafts', 'POST', { period: '2026-07' }, admin));
  assert.equal((await req(`/api/payroll/drafts/${draft.id}/reconciliation`, 'POST', { state: 'Closing', reasonCode: 'review', reason: 'Close' }, admin)).status, 204);
  const decisionPath = '/api/team/regularizations/' + pending.id + '/decision';
  const approve = { decision: 'Approved', reason: 'Review after closing started' };
  assert.equal((await req(decisionPath, 'POST', approve, mgrCookie)).status, 409);
  const bulk = await json(req('/api/team/regularizations/bulk-decision', 'POST', { ...approve, ids: [pending.id] }, mgrCookie));
  assert.equal(bulk.processed, 0);
  assert.match(bulk.skipped[0].error, /2026-07.*locked/);
  assert.equal((await req(decisionPath, 'POST', { ...approve, decision: 'Rejected' }, mgrCookie)).status, 204);
  const snap = await json(req(`/api/payroll/drafts/${draft.id}/snapshots`, 'POST', {}, preparerCookie));
  const ver = await json(req(`/api/payroll/drafts/${draft.id}/calculation-versions`, 'POST', { snapshotId: snap.id }, preparerCookie));
  const sealRes = await req(`/api/payroll/drafts/${draft.id}/seal`, 'POST', {
    calculationVersionId: ver.id, rosterComplete: true, certify: true, reason: 'Month-end seal',
  }, admin);
  assert.equal(sealRes.status, 201);

  const lockedRequest = await req('/api/self/regularizations', 'POST', correction, empCookie);
  assert.equal(lockedRequest.status, 409);
  assert.match((await lockedRequest.json()).error, /2026-07.*sealed/i);

  const sealedPolicyRes = await req('/api/regularization/policies', 'POST', {
    name: 'Backdated Policy In Sealed Period',
    effectiveFrom: '2026-07-10',
  }, admin);
  assert.equal(sealedPolicyRes.status, 409);
  assert.match((await sealedPolicyRes.json()).error, /sealed payroll period/i);
});
