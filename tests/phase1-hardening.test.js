import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { runScheduledMaintenanceTick } from '../server/scheduler.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

async function createTestHarness(t) {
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

  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'InAttend Hardening Corp',
    username: 'admin',
    displayName: 'System Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'admin', password: 'StrongPassword#1' }));
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Enable full payroll for Phase 1 tests' }, admin)).status, 204);

  const companies = await db.query('SELECT id FROM companies LIMIT 1');
  const companyId = companies[0].id;
  const adminUsers = await db.query("SELECT id FROM users WHERE username='admin' LIMIT 1");
  const adminUserId = adminUsers[0].id;

  const site = await json(req('/api/org/sites', 'POST', {
    code: 'MUM',
    name: 'Mumbai HQ',
    city: 'Mumbai',
    state: 'MH',
    timeZone: 'Asia/Kolkata',
  }, admin));
  await db.query('UPDATE sites SET state=? WHERE id=?', ['MH', site.id]);

  const tpl = await json(req('/api/salary/templates', 'POST', {
    code: 'STD-PHASE1',
    name: 'Standard CTC',
    pfApplicable: true,
    pfWageCeiling: 15000,
    esiApplicable: false,
    ptApplicable: true,
    otMultiplier: 1.5,
    components: [
      { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 40, prorateOnLop: true },
      { code: 'HRA', name: 'HRA', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
      { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
    ],
  }, admin));

  return { db, req, json, admin, adminUserId, companyId, site, tpl };
}

test('state editor keeps the default, rejects invalid months and preserves existing PT bands',async t=>{
  const {req,json,admin}=await createTestHarness(t);
  const path='/api/payroll/statutory/lwf-config';
  await json(req(path,'PUT',{stateCode:'KA',employeeContribution:50,employerContribution:100,frequency:'annual'},admin));
  const override={stateCode:'MH',stateOnly:true,employeeContribution:25,employerContribution:75,frequency:'half_yearly'};
  assert.equal((await req(path,'PUT',{...override,applicableMonths:'6,6'},admin)).status,400);
  const saved=await json(req(path,'PUT',{...override,applicableMonths:'6,12'},admin));
  assert.equal(saved.stateCode,'KA');
  assert.equal(saved.employeeContribution,50);
  assert.equal(saved.overrides.MH.employee_contribution,25);
  const pt='/api/payroll/statutory/pt-slabs';
  const before=await json(req(pt,'GET',undefined,admin));
  const band={minGross:1000,maxGross:2000,taxAmount:50};
  assert.equal((await req(pt,'PUT',{stateCode:'KA',slabs:[band,band]},admin)).status,400);
  assert.deepEqual(await json(req(pt,'GET',undefined,admin)),before);
});

test('self-service and logged overtime share caps and preserve the approved policy rate in payroll',async t=>{
 const ctx=await createTestHarness(t);
 const {db,req,json,admin,companyId,adminUserId,tpl}=ctx;
 const worker=await hireEmployee(ctx,{employeeNumber:'SELF-OT',displayName:'Demo Worker',email:'ot.worker@example.test',username:'otworker'});
 const manager=await hireEmployee(ctx,{employeeNumber:'SELF-MGR',displayName:'Demo Manager',email:'ot.manager@example.test',username:'otmanager',roleCode:'manager'});
 assert.equal((await req('/api/reporting-lines','PUT',{employeeId:worker.emp.id,managerEmployeeId:manager.emp.id},admin)).status,204);
 await json(req('/api/salary/employees/'+worker.emp.id,'POST',{templateId:tpl.id,annualCtc:1200000,effectiveFrom:'2026-04-01',taxRegime:'new',pfEnabled:true,pfCapped:true,esiEnabled:false,ptEnabled:true},admin));
 await json(req('/api/overtime/policy','PUT',{requirePreApproval:true,dailyCapMinutes:120,monthlyCapMinutes:180,defaultMultiplier:2},admin));
 const now=new Date().toISOString(),policy=randomUUID(),roster=randomUUID();
 await db.query('INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[policy,companyId,'2026-01-01',180,'Demo test',now,adminUserId]);
 await db.query('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[roster,companyId,worker.emp.id,'2026-05-12','2026-05-12T03:00:00.000Z','2026-05-12T11:00:00.000Z','2026-05-12T02:00:00.000Z','2026-05-12T15:00:00.000Z',0,now,adminUserId]);
 for(const [direction,at] of [['IN','2026-05-12T03:00:00.000Z'],['OUT','2026-05-12T14:00:00.000Z']])await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),companyId,worker.emp.id,at,direction,'Demo',now]);
 const logged=await json(req('/api/overtime/approvals','POST',{employeeId:worker.emp.id,workDate:'2026-05-10',recordedOtMinutes:90,reason:'Demo logged overtime'},admin));
 const submit=minutes=>req('/api/self/overtime','POST',{rosterId:roster,minutes,reason:'Demo self overtime'},worker.authCookie);
 assert.equal((await submit(121)).status,400);
 assert.equal((await submit(91)).status,400);
 const created=await submit(90);assert.equal(created.status,201);const self=await created.json();
 const employeeRows=await json(req('/api/self/overtime','GET',undefined,worker.authCookie));
 assert.equal(Number(employeeRows.find(row=>row.id===self.id).pay_multiplier),2);
 const managerRows=await json(req('/api/team/overtime','GET',undefined,manager.authCookie));
 assert.equal(Number(managerRows.find(row=>row.id===self.id).pay_multiplier),2);
 assert.equal((await req('/api/overtime/approvals','POST',{employeeId:worker.emp.id,workDate:'2026-05-13',recordedOtMinutes:15,reason:'Exceeds shared monthly cap'},admin)).status,400);
 assert.equal((await req('/api/overtime/approvals','POST',{employeeId:worker.emp.id,workDate:'2026-05-12',recordedOtMinutes:15,reason:'Duplicate workflow'},admin)).status,409);
 assert.equal((await req('/api/team/overtime/'+self.id+'/decision','POST',{decision:'Approved',reason:'Demo reviewed'},manager.authCookie)).status,204);
 await json(req('/api/overtime/approvals/'+logged.id+'/decision','POST',{decision:'Approved',reviewNote:'Demo reviewed'},admin));
 await json(req('/api/overtime/policy','PUT',{requirePreApproval:true,dailyCapMinutes:120,monthlyCapMinutes:180,defaultMultiplier:1.5},admin));
 const run=await json(req('/api/payroll-runs','POST',{period:'2026-05',payDate:'2026-05-31'},admin));
 const details=await json(req('/api/payroll-runs/'+run.id,'GET',undefined,admin));
 const slip=details.payslips.find(row=>row.employeeId===worker.emp.id);assert.equal(slip.overtimeMinutes,180);
 const doc=await json(req(`/api/payroll-runs/${run.id}/payslips/${slip.id}`,'GET',undefined,admin));
 assert.equal(doc.otBreakdown.length,1);assert.equal(doc.otBreakdown[0].multiplier,2);assert.equal(doc.otBreakdown[0].minutes,180);
 assert.ok(doc.earnings.some(row=>row.code==='OT_2X'&&row.amount>0));
});

async function hireEmployee({ db, req, json, admin, site }, { employeeNumber, displayName, email, username, hireDate = '2020-01-01', roleCode = 'employee' }) {
  const parts = displayName.split(' ');
  const firstName = parts[0];
  const lastName = parts.slice(1).join(' ') || 'Staff';
  const emp = await json(req('/api/employees', 'POST', {
    employeeNumber,
    firstName,
    lastName,
    email,
    hireDate,
    siteId: site.id,
  }, admin));
  const acct = await json(req('/api/employee-accounts', 'POST', {
    employeeId: emp.id,
    username,
    password: 'StrongPassword#1',
    role: roleCode,
  }, admin));
  const userRows = await db.query('SELECT id FROM users WHERE username=?', [username]);
  const user = { id: acct.userId || userRows[0].id };
  const loginRes = await req('/api/login', 'POST', { username, password: 'StrongPassword#1' });
  assert.equal(loginRes.status, 200);
  const authCookie = cookie(loginRes);
  return { emp, user, authCookie };
}

test('Phase 1.1: Offboarding access revocation disables account, clears RBAC/sessions/tokens/PIN/devices, and blocks login & reset', async t => {
  const ctx = await createTestHarness(t);
  const { db, req, json, admin, companyId } = ctx;
  const { emp, user, authCookie } = await hireEmployee(ctx, {
    employeeNumber: 'OFF01',
    displayName: 'Kiran Exiting',
    email: 'kiran@inattend.test',
    username: 'kiran',
    roleCode: 'manager',
  });
  await db.query(
    "INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,'payroll_admin',?,?)",
    [randomUUID(), user.id, companyId, new Date().toISOString(), ctx.adminUserId]
  );

  // Seed kiosk PIN, password reset token, MFA recovery hashes, and a biometric device mapping
  const now = new Date().toISOString();
  await db.query('UPDATE employees SET kiosk_pin_hash=? WHERE id=?', ['hashed-pin-1234', emp.id]);
  const resetToken = 'test-reset-token-12345';
  const futureExp = new Date(Date.now() + 3600000).toISOString();
  await db.query(
    'INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',
    [randomUUID(), companyId, user.id, 'dummy-hash', futureExp, now]
  );
  await db.query(
    'INSERT INTO user_mfa(user_id,company_id,secret_base32,enabled,recovery_hashes_json,enrolled_at,updated_at) VALUES(?,?,?,1,?,?,?)',
    [user.id, companyId, 'JBSWY3DPEHPK3PXP', JSON.stringify(['rhash1', 'rhash2']), now, now]
  );
  const devId = randomUUID();
  await db.query(
    "INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)",
    [devId, companyId, 'DEV-01', 'Gate 1', 'eSSL', now]
  );
  await db.query(
    'INSERT INTO device_employee_mappings(device_id,company_id,device_employee_code,employee_id) VALUES(?,?,?,?)',
    [devId, companyId, '1001', emp.id]
  );

  // Confirm active session works before revocation
  assert.equal((await req('/api/me', 'GET', undefined, authCookie)).status, 200);

  // Initiate offboarding & revoke access
  const offCase = await json(req('/api/offboarding', 'POST', {
    employeeId: emp.id,
    exitType: 'Resignation',
    resignationDate: '2026-05-01',
    lastWorkingDay: '2026-05-31',
    reason: 'Moving abroad',
  }, admin));
  const revokeRes = await json(req(`/api/offboarding/${offCase.id}/revoke-access`, 'POST', {}, admin));
  assert.equal(revokeRes.userDisabled, true);
  assert.ok(revokeRes.rolesRevoked >= 1);
  assert.ok(revokeRes.sessionsRevoked >= 1);
  assert.equal(revokeRes.resetTokensInvalidated, 1);
  assert.equal(revokeRes.mfaRecoveryCleared, true);
  assert.equal(revokeRes.kioskPinCleared, true);
  assert.equal(revokeRes.mappingsRemoved, 1);

  // DB assertions
  const uRow = (await db.query('SELECT status FROM users WHERE id=?', [user.id]))[0];
  assert.equal(uRow.status, 'Disabled');
  assert.equal((await db.query('SELECT id FROM role_assignments WHERE user_id=?', [user.id])).length, 0);
  assert.equal((await db.query('SELECT role FROM user_role_grants WHERE user_id=?', [user.id])).length, 0);
  assert.equal((await db.query('SELECT token_hash FROM sessions WHERE user_id=?', [user.id])).length, 0);
  assert.equal((await db.query('SELECT id FROM password_reset_tokens WHERE user_id=?', [user.id])).length, 0);
  assert.equal((await db.query('SELECT kiosk_pin_hash FROM employees WHERE id=?', [emp.id]))[0].kiosk_pin_hash, null);
  assert.equal((await db.query('SELECT device_employee_code FROM device_employee_mappings WHERE employee_id=?', [emp.id])).length, 0);
  assert.equal((await db.query('SELECT recovery_hashes_json FROM user_mfa WHERE user_id=?', [user.id]))[0].recovery_hashes_json, '[]');

  // Audit event assertion
  const audits = await db.query("SELECT action FROM audit_events WHERE company_id=? AND action='OFFBOARDING_ACCESS_REVOKED'", [companyId]);
  assert.equal(audits.length, 1);
  const auditedUser = await db.query("SELECT target_id FROM audit_events WHERE company_id=? AND action='OFFBOARDING_ACCESS_REVOKED_USER'", [companyId]);
  assert.equal(auditedUser[0]?.target_id, user.id);

  // Existing cookie is rejected with 401
  assert.equal((await req('/api/me', 'GET', undefined, authCookie)).status, 401);

  // Re-login attempt is blocked with 403
  const relogin = await req('/api/login', 'POST', { username: 'kiran', password: 'StrongPassword#1' });
  assert.equal(relogin.status, 403);

  // Forgot-password must not mint a new token for disabled account
  await req('/api/forgot-password', 'POST', { identifier: 'kiran@inattend.test' });
  assert.equal((await db.query('SELECT id FROM password_reset_tokens WHERE user_id=?', [user.id])).length, 0);
});

test('Phase 1.2: Approved 80C/HRA/80D/NPS tax proofs reduce monthly TDS, roll YTD across months, and reconcile with Form 16 Part B', async t => {
  const ctx = await createTestHarness(t);
  const { req, json, admin, tpl } = ctx;
  const { emp, authCookie } = await hireEmployee(ctx, {
    employeeNumber: 'TAX01',
    displayName: 'Ananya Taxproof',
    email: 'ananya@inattend.test',
    username: 'ananya',
  });

  await json(req(`/api/salary/employees/${emp.id}`, 'POST', {
    templateId: tpl.id,
    annualCtc: 2400000,
    effectiveFrom: '2026-04-01',
    taxRegime: 'old',
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    panNumber: 'ABCDE1234F',
    revisionReason: 'Initial Offer',
  }, admin));

  // Generate April 2026 run BEFORE tax proofs are approved
  const aprRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-04', payDate: '2026-04-30' }, admin));
  let aprDetail = await json(req(`/api/payroll-runs/${aprRun.id}`, 'GET', undefined, admin));
  let aprSlip = aprDetail.payslips.find(p => p.employeeId === emp.id);
  const baselineDoc = await json(req(`/api/payroll-runs/${aprRun.id}/payslips/${aprSlip.id}`, 'GET', undefined, admin));
  const baselineTds = baselineDoc.deductions.find(d => d.code === 'TDS')?.amount || 0;
  assert.ok(baselineTds > 25000, `Expected high baseline monthly TDS on ₹24L CTC, got ${baselineTds}`);
  assert.equal(baselineDoc.taxBreakdown.proofsApplied, false);

  // Employee submits Old Regime tax declaration (80C + 80D + HRA + NPS + Home Loan)
  const decl = await json(req('/api/self/tax-declarations', 'POST', {
    financialYear: '2026-27',
    regime: 'old',
    sec80c: 150000,
    sec80d: 50000,
    hraAnnual: 240000,
    homeLoanInterest: 200000,
    nps80ccd: 50000,
    otherExemptions: 0,
    proofReference: 'Form12BB-FY2627-Ananya.pdf',
  }, authCookie));
  await json(req(`/api/payroll/tax-declarations/${decl.id}/review`, 'POST', {
    status: 'Approved',
    reviewNote: 'All 80C, HRA rent receipts, and home loan certificate verified.',
  }, admin));

  const submitYear = financialYear => req('/api/self/tax-declarations', 'POST', { financialYear, regime: 'new' }, authCookie);
  assert.equal((await submitYear('2026-28')).status, 400);
  assert.equal((await submitYear('2026-2027')).status, 409);
  assert.equal((await req(`/api/payroll-runs/${aprRun.id}/status`, 'POST', {
    status: 'Approved', overrideReason: 'Stale tax cannot be overridden'
  }, admin)).status, 409);
  const future = await json(submitYear('2027-2028'));
  assert.equal((await req(`/api/payroll/tax-declarations/${future.id}/review`, 'POST', {
    status: 'Rejected', submittedAt: 'outdated', reviewNote: 'Stale review'
  }, admin)).status, 409);
  await json(req(`/api/payroll/tax-declarations/${future.id}/review`, 'POST', {
    status: 'Approved', reviewNote: 'Separate year election'
  }, admin));
  assert.equal((await json(req('/api/self/tax-declarations', 'GET', undefined, authCookie))).currentRegime, 'old');

  // Recalculate April 2026 run -> TDS should drop substantially with proofsApplied=true
  await json(req(`/api/payroll-runs/${aprRun.id}/recalculate`, 'POST', {}, admin));
  aprDetail = await json(req(`/api/payroll-runs/${aprRun.id}`, 'GET', undefined, admin));
  aprSlip = aprDetail.payslips.find(p => p.employeeId === emp.id);
  const afterProofDoc = await json(req(`/api/payroll-runs/${aprRun.id}/payslips/${aprSlip.id}`, 'GET', undefined, admin));
  const reducedTds = afterProofDoc.deductions.find(d => d.code === 'TDS')?.amount || 0;
  assert.ok(reducedTds < baselineTds - 10000, `Expected approved proofs to reduce monthly TDS sharply (before=${baselineTds}, after=${reducedTds})`);
  assert.equal(afterProofDoc.taxBreakdown.proofsApplied, true);
  assert.equal(afterProofDoc.taxBreakdown.approvedDeductions.total, 690000);
  assert.equal(afterProofDoc.taxBreakdown.remainingMonthsInFy, 12);

  // Publish April run (with super-admin override for this focused test)
  const overrideReason = 'Focused tax proof verification run approval';
  assert.equal((await req(`/api/payroll-runs/${aprRun.id}/status`, 'POST', { status: 'Approved', overrideReason }, admin)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${aprRun.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 204);

  // Generate May 2026 run -> YTD TDS paid must equal April's reducedTds and divide remaining liability across 11 months
  const mayRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-05', payDate: '2026-05-31' }, admin));
  const mayDetail = await json(req(`/api/payroll-runs/${mayRun.id}`, 'GET', undefined, admin));
  const maySlip = mayDetail.payslips.find(p => p.employeeId === emp.id);
  const mayDoc = await json(req(`/api/payroll-runs/${mayRun.id}/payslips/${maySlip.id}`, 'GET', undefined, admin));
  assert.equal(mayDoc.taxBreakdown.ytdTdsPaid, reducedTds);
  assert.equal(mayDoc.taxBreakdown.remainingMonthsInFy, 11);

  // Form 16 Part B reconciles with payslip approved deductions & TDS deducted
  const mayTds = mayDoc.deductions.find(d => d.code === 'TDS')?.amount || 0;
  const preview = await json(req('/api/self/form16?fy=2026-27', 'GET', undefined, authCookie));
  assert.equal(preview.monthsCovered, 1);
  assert.equal(preview.partB.tdsDeductedToDate, reducedTds);
  assert.equal((await req(`/api/payroll-runs/${mayRun.id}/status`, 'POST', { status: 'Approved', overrideReason }, admin)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${mayRun.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 204);
  const form16 = await json(req('/api/self/form16?fy=2026-27', 'GET', undefined, authCookie));
  assert.equal(form16.regime, 'old');
  assert.equal(form16.partB.hraExemption + form16.partB.chapterVia.total, 690000);
  assert.equal(form16.partB.tdsDeductedToDate, reducedTds + mayTds);
  assert.ok(form16.latestPayslipTaxBreakdown);
});

test('Phase 1.3: Tiered 1.5x & 2.0x OT entries calculate separately in payslips and prevent Comp-Off double-dipping', async t => {
  const ctx = await createTestHarness(t);
  const { req, json, admin, tpl } = ctx;
  await json(req('/api/overtime/policy', 'PUT', {dailyCapMinutes:240,monthlyCapMinutes:3000,requirePreApproval:true,defaultMultiplier:2}, admin));
  const { emp, authCookie } = await hireEmployee(ctx, {
    employeeNumber: 'OT01',
    displayName: 'Vikram Overtime',
    email: 'vikram@inattend.test',
    username: 'vikram',
  });

  await json(req(`/api/salary/employees/${emp.id}`, 'POST', {
    templateId: tpl.id,
    annualCtc: 1200000,
    effectiveFrom: '2026-04-01',
    taxRegime: 'new',
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
  }, admin));

  // Approve 2h weekday OT @ 1.5x and 3h holiday OT @ 2.0x via overtime_approvals
  const otWeekday = await json(req('/api/overtime/approvals', 'POST', {
    employeeId: emp.id,
    workDate: '2026-05-12',
    recordedOtMinutes: 120,
    multiplier: 1.5,
    reason: 'Weekday deployment window',
  }, authCookie));
  await json(req(`/api/overtime/approvals/${otWeekday.id}/decision`, 'POST', {
    decision: 'Approved',
    approvedOtMinutes: 120,
    multiplier: 1.5,
    reviewNote: 'Verified weekday logs',
  }, admin));

  const otHoliday = await json(req('/api/overtime/approvals', 'POST', {
    employeeId: emp.id,
    workDate: '2026-05-17',
    recordedOtMinutes: 180,
    reason: 'Sunday outage recovery',
  }, authCookie));
  await json(req(`/api/overtime/approvals/${otHoliday.id}/decision`, 'POST', {
    decision: 'Approved',
    approvedOtMinutes: 180,
    reviewNote: 'Verified Sunday logs',
  }, admin));

  // Generate May 2026 run -> must display two separate OT tiers (OT_1_5X and OT_2X)
  const run = await json(req('/api/payroll-runs', 'POST', { period: '2026-05', payDate: '2026-05-31' }, admin));
  const detail = await json(req(`/api/payroll-runs/${run.id}`, 'GET', undefined, admin));
  const slip = detail.payslips.find(p => p.employeeId === emp.id);
  assert.equal(slip.overtimeMinutes, 300);

  const doc = await json(req(`/api/payroll-runs/${run.id}/payslips/${slip.id}`, 'GET', undefined, admin));
  const ot15 = doc.earnings.find(e => e.code === 'OT_1_5X');
  const ot20 = doc.earnings.find(e => e.code === 'OT_2X');
  assert.ok(ot15 && ot20, `Expected separate OT_1_5X and OT_2X lines, got ${JSON.stringify(doc.earnings.map(e => e.code))}`);
  assert.equal(doc.otBreakdown.length, 2);
  // Check exact ratio: 3h @ 2.0x = 6.0 hourly-units vs 2h @ 1.5x = 3.0 hourly-units => 2x the amount (within rounding)
  assert.ok(Math.abs(ot20.amount - ot15.amount * 2) <= 2, `Expected 2.0x tier (${ot20.amount}) to be ~2x the 1.5x tier (${ot15.amount})`);

  // Assign reporting manager so employee can submit Comp-Off requests
  const { emp: mgrEmp } = await hireEmployee(ctx, {
    employeeNumber: 'OTMGR',
    displayName: 'Priya Manager',
    email: 'priya.mgr@inattend.test',
    username: 'priyamgr',
    roleCode: 'manager',
  });
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: emp.id, managerEmployeeId: mgrEmp.id }, admin)).status, 204);

  // Comp-Off double-dip check #1: cannot submit Comp-Off on a date with approved overtime_approvals
  const coDup = await req('/api/self/comp-off', 'POST', {
    workDate: '2026-05-17',
    hoursWorked: 8,
    creditDays: 1,
    reason: 'Attempting double dip for Sunday outage',
  }, authCookie);
  assert.equal(coDup.status, 409);

  // Comp-Off double-dip check #2: pending Comp-Off submitted BEFORE OT approval is blocked at Comp-Off approval time
  const coPending = await json(req('/api/self/comp-off', 'POST', {
    workDate: '2026-05-24',
    hoursWorked: 8,
    creditDays: 1,
    reason: 'Sunday maintenance work',
  }, authCookie));
  // Now insert an approved overtime_approvals entry directly (simulating race or manager OT approval)
  await ctx.db.query(
    `INSERT INTO overtime_approvals(id,company_id,employee_id,work_date,recorded_ot_minutes,approved_ot_minutes,multiplier,status,reason,created_at)
     VALUES(?,?,?,?,?,?,?,'Approved',?,?)`,
    [randomUUID(), ctx.companyId, emp.id, '2026-05-24', 120, 120, 2.0, 'Approved OT', new Date().toISOString()]
  );
  const coApproveBlocked = await req(`/api/team/comp-off/${coPending.id}/decision`, 'POST', {
    decision: 'Approved',
    reason: 'Should be blocked due to OT pay',
  }, admin);
  assert.equal(coApproveBlocked.status, 409);
});

test('Phase 1.4: Unsealed payroll periods cannot be approved/published (409); sealed draft passes governance gates; super-admin override is audited', async t => {
  const ctx = await createTestHarness(t);
  const { db, req, json, admin, companyId, tpl } = ctx;

  // Create a payroll_admin (non-super-admin) AND a second independent reviewer with payroll.close
  const { emp } = await hireEmployee(ctx, {
    employeeNumber: 'GOV01',
    displayName: 'Rohan PayrollEmp',
    email: 'rohan@inattend.test',
    username: 'rohan',
  });
  const payrollMgrUser = await json(req('/api/admin-users', 'POST', {
    username: 'paymgr',
    displayName: 'Payroll Manager',
    password: 'StrongPassword#1',
    roles: ['hr_admin', 'attendance_admin'],
  }, admin));
  await db.query(
    "INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,'payroll_admin',?,?)",
    [randomUUID(), payrollMgrUser.id, companyId, new Date().toISOString(), ctx.adminUserId]
  );
  const payMgr = cookie(await req('/api/login', 'POST', { username: 'paymgr', password: 'StrongPassword#1' }));
  assert.ok(payrollMgrUser.id);

  await json(req(`/api/salary/employees/${emp.id}`, 'POST', {
    templateId: tpl.id,
    annualCtc: 900000,
    effectiveFrom: '2026-04-01',
    taxRegime: 'new',
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
  }, admin));

  const run = await json(req('/api/payroll-runs', 'POST', { period: '2026-06', payDate: '2026-06-30' }, admin));

  // Unsealed period MUST return 409 Conflict
  const blockedRes = await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Approved' }, admin);
  assert.equal(blockedRes.status, 409);
  const blockedBody = await blockedRes.json();
  assert.match(blockedBody.error, /seal|governance/i);

  // Non-super-admin (payroll_admin) CANNOT bypass governance gates even with overrideReason
  const nonSuperOverride = await req(`/api/payroll-runs/${run.id}/status`, 'POST', {
    status: 'Approved',
    overrideReason: 'Payroll manager trying to override without system_admin role',
  }, payMgr);
  assert.equal(nonSuperOverride.status, 409);

  // Now properly seal the 2026-06 attendance draft via two-person governance
  await json(req('/api/payroll/policies', 'POST', { effectiveFrom: '2026-06-01', reason: 'Standard calendar day payroll policy' }, admin));
  // Assign a shift with clean IN/OUT punches for emp in 2026-06 so roster completeness has 0 blockers
  await db.query(
    `INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    [
      randomUUID(), companyId, emp.id, '2026-06-02',
      '2026-06-02T03:30:00.000Z', '2026-06-02T12:30:00.000Z',
      '2026-06-02T02:00:00.000Z', '2026-06-02T14:00:00.000Z',
      15, new Date().toISOString(), ctx.adminUserId,
    ]
  );
  await db.query(
    "INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,'web','Site',?)",
    [randomUUID(), companyId, emp.id, '2026-06-02T03:30:00.000Z', 'IN', new Date().toISOString()]
  );
  await db.query(
    "INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,'web','Site',?)",
    [randomUUID(), companyId, emp.id, '2026-06-02T12:30:00.000Z', 'OUT', new Date().toISOString()]
  );
  const draft = await json(req('/api/payroll/drafts', 'POST', { period: '2026-06' }, admin));
  const snap = await json(req(`/api/payroll/drafts/${draft.id}/snapshots`, 'POST', {}, admin));
  assert.equal((await req(`/api/payroll/drafts/${draft.id}/reconciliation`, 'POST', {
    state: 'Closing',
    reasonCode: 'review',
    reason: 'Start June reconciliation',
  }, admin)).status, 204);
  const calcVer = await json(req(`/api/payroll/drafts/${draft.id}/calculation-versions`, 'POST', {
    snapshotId: snap.id,
  }, admin));
  // Independent second reviewer (payMgr) seals the period
  await json(req(`/api/payroll/drafts/${draft.id}/seal`, 'POST', {
    calculationVersionId: calcVer.id,
    rosterComplete: true,
    certify: true,
    siteExcludedReviewed: true,
    reason: 'Independent payroll close certification',
  }, payMgr));

  // Verify payroll_period_drafts.status synced to 'Sealed'
  const draftRow = (await db.query('SELECT status FROM payroll_period_drafts WHERE id=?', [draft.id]))[0];
  assert.equal(draftRow.status, 'Sealed');

  // Now Approved & Published succeed WITHOUT any override!
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Approved' }, payMgr)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Published' }, payMgr)).status, 204);

  // Also test audited super-admin override on an unsealed period (2026-07)
  const julRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-07', payDate: '2026-07-31' }, admin));
  assert.equal((await req(`/api/payroll-runs/${julRun.id}/status`, 'POST', {
    status: 'Approved',
    overrideReason: 'Emergency off-cycle disbursement authorized by CFO',
  }, admin)).status, 204);
  const overrideAudits = await db.query(
    "SELECT target_id FROM audit_events WHERE company_id=? AND action='payroll_run.governance_override'",
    [companyId]
  );
  assert.equal(overrideAudits.length, 1);
  assert.match(overrideAudits[0].target_id, /Emergency off-cycle disbursement/);
});

test('Phase 1.5: State PT slabs (MH Feb ₹300) + LWF auto-deduction, attendance exceptions batch-confirm, F&F gratuity/leave-debit/bank-CSV, and background scheduler', async t => {
  const ctx = await createTestHarness(t);
  const { db, req, json, admin, companyId, site, tpl } = ctx;
  const { emp } = await hireEmployee(ctx, {
    employeeNumber: 'DIS01',
    displayName: 'Meera Disconnects',
    email: 'meera@inattend.test',
    username: 'meera',
    hireDate: '2019-01-15', // > 5 years tenure => eligible for statutory gratuity!
  });

  await json(req(`/api/salary/employees/${emp.id}`, 'POST', {
    templateId: tpl.id,
    annualCtc: 600000,
    effectiveFrom: '2025-01-01',
    taxRegime: 'new',
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    bankName: 'HDFC Bank',
    bankAccountNo: '50100999888777',
    bankIfsc: 'HDFC0000148',
  }, admin));

  // A. State PT slabs (MH February = ₹300 vs January = ₹200) & LWF in June (applicable month 6)
  const ptSlabs = await json(req('/api/payroll/statutory/pt-slabs', 'GET', undefined, admin));
  assert.ok(ptSlabs.some(s => s.stateCode === 'MH' && Number(s.specificMonth) === 2 && Number(s.taxAmount) === 300));

  await json(req('/api/payroll/statutory/lwf-config', 'PUT', {
    stateCode: 'MH',
    employeeContribution: 25,
    employerContribution: 75,
    frequency: 'half_yearly',
    applicableMonths: '6,12',
    enabled: true,
  }, admin));

  const febRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-02', payDate: '2026-02-28' }, admin));
  const febDetail = await json(req(`/api/payroll-runs/${febRun.id}`, 'GET', undefined, admin));
  const febDoc = await json(req(`/api/payroll-runs/${febRun.id}/payslips/${febDetail.payslips[0].id}`, 'GET', undefined, admin));
  assert.equal(febDoc.deductions.find(d => d.code === 'PT')?.amount, 300, 'Maharashtra PT in February must be ₹300');
  assert.equal(febDoc.deductions.find(d => d.code === 'LWF_EE'), undefined, 'LWF must not deduct in February');

  const junRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-06', payDate: '2026-06-30' }, admin));
  const junDetail = await json(req(`/api/payroll-runs/${junRun.id}`, 'GET', undefined, admin));
  const junDoc = await json(req(`/api/payroll-runs/${junRun.id}/payslips/${junDetail.payslips[0].id}`, 'GET', undefined, admin));
  assert.equal(junDoc.deductions.find(d => d.code === 'PT')?.amount, 200, 'Maharashtra PT in June must be ₹200');
  assert.equal(junDoc.deductions.find(d => d.code === 'LWF_EE')?.amount, 25, 'LWF employee share auto-deducts in June');
  assert.equal(junDoc.employerContributions.find(e => e.code === 'LWF_ER')?.amount, 75, 'LWF employer share auto-posts in June');

  // B. Attendance exceptions (half-day shortfall) -> batch-confirm into payroll_confirmed_absences (0.5d) -> reflected in payslip LOP
  const julDraft = await json(req('/api/payroll/drafts', 'POST', { period: '2026-07' }, admin));
  const shiftMaster = await json(req('/api/shifts/masters', 'POST', {
    code: 'GEN-9',
    name: 'General Shift',
    startTime: '09:00',
    endTime: '18:00',
    breakMinutes: 60,
    graceMinutes: 15,
    halfDayMinutes: 240,
    minPresentMinutes: 420,
    minRestHours: 11,
  }, admin));
  const rosterId = randomUUID();
  await db.query(
    `INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,shift_master_id,created_at,created_by)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      rosterId, companyId, emp.id, '2026-07-06',
      '2026-07-06T03:30:00.000Z', '2026-07-06T12:30:00.000Z',
      '2026-07-06T02:00:00.000Z', '2026-07-06T14:00:00.000Z',
      15, shiftMaster.id, new Date().toISOString(), ctx.adminUserId,
    ]
  );
  // Employee punches IN and OUT after only 120 minutes (< 240 min half-day threshold)
  await db.query(
    "INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,'web','Site',?)",
    [randomUUID(), companyId, emp.id, '2026-07-06T03:30:00.000Z', 'IN', new Date().toISOString()]
  );
  await db.query(
    "INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,created_at) VALUES(?,?,?,?,?,'web','Site',?)",
    [randomUUID(), companyId, emp.id, '2026-07-06T05:30:00.000Z', 'OUT', new Date().toISOString()]
  );

  const excRes = await json(req(`/api/payroll/drafts/${julDraft.id}/attendance-exceptions`, 'GET', undefined, admin));
  assert.equal(excRes.summary.halfDayShortfalls, 1);
  assert.equal(excRes.exceptions[0].suggestedDayFraction, 0.5);

  const batchConfirm = await json(req(`/api/payroll/drafts/${julDraft.id}/confirm-exceptions`, 'POST', {
    items: [{
      employeeId: emp.id,
      rosterId,
      absenceDate: '2026-07-06',
      dayFraction: 0.5,
      sourceType: 'half_day',
      reason: excRes.exceptions[0].detail,
    }],
  }, admin));
  assert.equal(batchConfirm.confirmedCount, 1);

  const julRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-07', payDate: '2026-07-31' }, admin));
  const julDetail = await json(req(`/api/payroll-runs/${julRun.id}`, 'GET', undefined, admin));
  assert.equal(julDetail.payslips[0].lopDays, 0.5, 'Half-day confirmed exception must propagate as 0.5 LOP day in payroll');

  // C. F&F auto-gratuity (>= 5 yrs tenure), leave_ledger debit on approval, and F&F Bank Advice CSV
  const leaveTypes = await db.query("SELECT id FROM leave_types WHERE company_id=? AND encashable=1 LIMIT 1", [companyId]);
  let encLtId = leaveTypes[0]?.id;
  if (!encLtId) {
    encLtId = randomUUID();
    await db.query(
      "INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,encashable,status,created_at) VALUES(?,?,?,?,1,1,18,'monthly',30,1,'Active',?)",
      [encLtId, companyId, 'EL', 'Earned Leave', new Date().toISOString()]
    );
  }
  await db.query(
    "INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,reason,created_at,actor_id) VALUES(?,?,?,?,'accrual',12,'2026-01-01','Opening EL',?,?)",
    [randomUUID(), companyId, emp.id, encLtId, new Date().toISOString(), ctx.adminUserId]
  );

  const offCase = await json(req('/api/offboarding', 'POST', {
    employeeId: emp.id,
    exitType: 'Resignation',
    resignationDate: '2026-07-01',
    lastWorkingDay: '2026-07-31',
    reason: 'Career transition',
  }, admin));
  const fnfGen = await json(req(`/api/offboarding/${offCase.id}/generate-fnf`, 'POST', {
    workedDays: 31,
    calendarDays: 31,
    leaveEncashmentDays: 10,
  }, admin));
  assert.ok(fnfGen.fnfId);
  assert.ok(fnfGen.gratuityAmount > 0, `Expected auto-computed statutory gratuity for >5 yrs tenure, got ${fnfGen.gratuityAmount}`);

  const fnfApp = await json(req(`/api/payroll/fnf/${fnfGen.fnfId}/approve`, 'POST', {}, admin));
  assert.equal(fnfApp.status, 'Approved');
  assert.equal(fnfApp.leaveDaysDebited, 10);

  const balAfter = (await db.query(
    'SELECT COALESCE(SUM(days),0) AS bal FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?',
    [companyId, emp.id, encLtId]
  ))[0].bal;
  assert.equal(Number(balAfter), 2, 'Encashed 10 days must be debited from 12-day balance leaving 2 days');

  const fnfBankRes = await req(`/api/payroll/fnf/${fnfGen.fnfId}/bank-advice/hdfc.csv`, 'GET', undefined, admin);
  assert.equal(fnfBankRes.status, 200);
  const fnfCsv = await fnfBankRes.text();
  assert.match(fnfCsv, /Meera Disconnects/);
  assert.match(fnfCsv, /50100999888777/);

  // D. Background scheduler: Comp-Off expiry lapse, idempotent leave accrual, and backup schedule execution
  const coLt = (await db.query("SELECT id FROM leave_types WHERE company_id=? AND code='CO' LIMIT 1", [companyId]))[0];
  let coLtId = coLt?.id;
  if (!coLtId) {
    coLtId = randomUUID();
    await db.query(
      "INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,encashable,status,created_at) VALUES(?,?,?,?,1,1,0,'none',0,0,'Active',?)",
      [coLtId, companyId, 'CO', 'Compensatory Off', new Date().toISOString()]
    );
  }
  const expiredCoId = randomUUID();
  await db.query(
    `INSERT INTO comp_off_requests(id,company_id,employee_id,work_date,hours_worked,credit_days,reason,status,expires_at,submitted_by,submitted_at)
     VALUES(?,?,?,?,?,?,?,'Approved','2026-01-01',?,?)`,
    [expiredCoId, companyId, emp.id, '2025-11-01', 8, 1, 'Expired weekend work', ctx.adminUserId, '2025-11-02T00:00:00.000Z']
  );
  await db.query(
    "INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,reason,created_at,actor_id) VALUES(?,?,?,?,'comp_off',1,'2025-11-01','Credited CO',?,?)",
    [randomUUID(), companyId, emp.id, coLtId, '2025-11-02T00:00:00.000Z', ctx.adminUserId]
  );

  // Add an active backup schedule
  await db.query(
    "INSERT INTO backup_schedules(company_id,enabled,cadence,retention_days,updated_at) VALUES(?,1,'daily',30,?)",
    [companyId, new Date().toISOString()]
  );

  const tick1 = await runScheduledMaintenanceTick(db, { now: new Date('2026-07-15T10:00:00.000Z') });
  assert.ok(tick1.compOffExpired >= 1, `Scheduler must lapse expired comp-off: ${JSON.stringify(tick1)}`);
  assert.equal(tick1.backupsExecuted, 1, `Scheduler must execute enabled backup schedule: ${JSON.stringify(tick1)}`);

  const coRow = (await db.query('SELECT status FROM comp_off_requests WHERE id=?', [expiredCoId]))[0];
  assert.equal(coRow.status, 'Expired');
  const coBal = (await db.query(
    'SELECT COALESCE(SUM(days),0) AS bal FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?',
    [companyId, emp.id, coLtId]
  ))[0].bal;
  assert.equal(Number(coBal), 0, 'Expired Comp-Off must be debited back to 0 in leave_ledger');

  // Idempotency: second tick on the same day must not double-run backups or double-lapse Comp-Off
  const tick2 = await runScheduledMaintenanceTick(db, { now: new Date('2026-07-15T10:30:00.000Z') });
  assert.equal(tick2.compOffExpired, 0);
  assert.equal(tick2.backupsExecuted, 0);
});
