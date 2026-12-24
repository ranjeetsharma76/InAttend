import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Compensation Revision Workflow, Retroactive Arrears, Expenses/Loans Chains & System Backup', async t => {
  const tmpSqlite = path.join(os.tmpdir(), `inattend-test-${randomUUID()}.sqlite`);
  const db = await openDatabase({ sqlitePath: tmpSqlite });
  const app = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' });
  const server = app.listen(0);
  t.after(async () => {
    await new Promise(r => server.close(r));
    await db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpSqlite + suffix); } catch { /* ignore */ }
    }
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (urlPath, method = 'GET', body, auth = '') =>
    fetch(base + urlPath, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  const json = async p => {
    const r = await p;
    assert.ok(r.ok, `${r.url} -> ${r.status}: ${await r.clone().text()}`);
    return r.json();
  };

  // Bootstrap company + System/HR Admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'InAttend Compensation Corp',
    username: 'admin',
    displayName: 'Meera Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'admin', password: 'StrongPassword#1' }));

  // Enable Full Payroll mode
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Full payroll test' }, admin)).status, 204);

  // Create site, manager, and employee
  const site = await json(req('/api/org/sites', 'POST', {
    code: 'BLR-01', name: 'Bengaluru HQ', city: 'Bengaluru', timeZone: 'Asia/Kolkata',
  }, admin));
  const mgrEmp = await json(req('/api/employees', 'POST', {
    firstName: 'Vikram', lastName: 'Manager', email: 'vikram@inattend.in', hireDate: '2024-01-01', siteId: site.id,
  }, admin));
  const emp = await json(req('/api/employees', 'POST', {
    firstName: 'Aarav', lastName: 'Engineer', email: 'aarav@inattend.in', hireDate: '2024-04-01', siteId: site.id,
  }, admin));

  // Create accounts + reporting line (Aarav reports to Vikram)
  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrEmp.id, username: 'vikram', password: 'StrongPassword#1', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: emp.id, username: 'aarav', password: 'StrongPassword#1', role: 'employee' }, admin));
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: emp.id, managerEmployeeId: mgrEmp.id }, admin)).status, 204);

  const mgrCookie = cookie(await req('/api/login', 'POST', { username: 'vikram', password: 'StrongPassword#1' }));
  const empCookie = cookie(await req('/api/login', 'POST', { username: 'aarav', password: 'StrongPassword#1' }));

  // Verify auth.login_failed is recorded in audit_events on bad password
  const badLogin = await req('/api/login', 'POST', { username: 'aarav', password: 'WrongPassword#99' });
  assert.equal(badLogin.status, 401);
  const failedAudits = await db.query("SELECT action FROM audit_events WHERE action='auth.login_failed'");
  assert.ok(failedAudits.length >= 1, 'Expected auth.login_failed audit event');

  // Verify System Admin backup endpoint returns valid SQLite snapshot, while employee gets 403
  const empBackup = await req('/api/system/maintenance/backup', 'GET', undefined, empCookie);
  assert.equal(empBackup.status, 403);
  const adminBackup = await req('/api/system/maintenance/backup', 'GET', undefined, admin);
  assert.equal(adminBackup.status, 200);
  const backupBuf = Buffer.from(await adminBackup.arrayBuffer());
  assert.equal(backupBuf.subarray(0, 15).toString('utf8'), 'SQLite format 3');

  // =========================================================================
  // 1. INITIAL SALARY STRUCTURE + CLOSED PUBLISHED PAYSLIP (2026-04)
  // =========================================================================
  const tpl = await json(req('/api/salary/templates', 'POST', {
    code: 'STD-ENG',
    name: 'Standard Engineering Package',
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
  assert.ok(tpl.id, 'Expected created salary template');

  const initStruct = await json(req(`/api/salary/employees/${emp.id}`, 'POST', {
    templateId: tpl.id,
    annualCtc: 1200000,
    effectiveFrom: '2025-04-01',
    taxRegime: 'new',
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    revisionReason: 'Initial Offer',
  }, admin));
  assert.ok(initStruct.id);

  // Create & publish April 2026 Pay Run so April becomes a closed/published payslip
  const overrideReason = 'Automated test suite approval without sealed attendance draft';
  const aprRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-04', payDate: '2026-04-30' }, admin));
  assert.equal((await req(`/api/payroll-runs/${aprRun.id}/status`, 'POST', { status: 'Approved', overrideReason }, admin)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${aprRun.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 204);

  const empSlipsApr = await json(req('/api/self/payslips', 'GET', undefined, empCookie));
  assert.equal(empSlipsApr.payslips.length, 1);
  const aprilNetBefore = empSlipsApr.payslips[0].netPay;
  const aprilEarningsBefore = empSlipsApr.payslips[0].totalEarnings;

  // =========================================================================
  // 2. COMPENSATION REVISION WORKFLOW + RBAC + RETROACTIVE ARREARS
  // =========================================================================
  // Preview with 15% increment effective 2026-04-01 (retroactive over closed April 2026!)
  const preview = await json(req('/api/compensation/revisions/preview', 'POST', {
    employeeId: emp.id,
    incrementPct: 15,
    effectiveFrom: '2026-04-01',
  }, admin));
  assert.equal(preview.currentAnnualCtc, 1200000);
  assert.equal(preview.proposedAnnualCtc, 1380000);
  assert.equal(preview.retroArrears.length, 1, 'Expected 1 closed month retro arrears');
  assert.equal(preview.retroArrears[0].sourcePeriod, '2026-04');
  assert.ok(preview.retroArrears[0].earningsDelta > 0);

  // Create Draft revision
  const draftRev = await json(req('/api/compensation/revisions', 'POST', {
    employeeId: emp.id,
    incrementPct: 15,
    effectiveFrom: '2026-04-01',
    revisionReason: 'Annual Merit',
    approvalChain: 'manager_hr_finance',
    internalNotes: 'Top quartile performance',
    submitNow: false,
  }, admin));
  assert.equal(draftRev.status, 'Draft');

  // Strict RBAC: employee cannot list admin revisions and cannot see Draft in /api/self/compensation
  assert.equal((await req('/api/compensation/revisions', 'GET', undefined, empCookie)).status, 403);
  const selfCompDuringDraft = await json(req('/api/self/compensation', 'GET', undefined, empCookie));
  assert.equal(selfCompDuringDraft.current.annualCtc, 1200000);
  assert.equal(selfCompDuringDraft.history.length, 1);

  // Submit Draft -> Pending Approval
  assert.equal((await req(`/api/compensation/revisions/${draftRev.id}/submit`, 'POST', {}, admin)).status, 204);

  // Return requires mandatory comment (empty comment -> 400)
  const badReturn = await req(`/api/compensation/revisions/${draftRev.id}/decide`, 'POST', { action: 'Return', comment: '' }, admin);
  assert.equal(badReturn.status, 400);

  // Return with comment -> Returned -> Edit & Re-submit
  const returned = await json(req(`/api/compensation/revisions/${draftRev.id}/decide`, 'POST', { action: 'Return', comment: 'Adjust to 14% per band' }, admin));
  assert.equal(returned.status, 'Returned');

  assert.equal((await req(`/api/compensation/revisions/${draftRev.id}`, 'PATCH', {
    proposedAnnualCtc: 1368000,
    effectiveFrom: '2026-04-01',
    revisionReason: 'Annual Merit',
  }, admin)).status, 204);
  assert.equal((await req(`/api/compensation/revisions/${draftRev.id}/submit`, 'POST', {}, admin)).status, 204);

  // Multi-level Approval: Manager -> HR -> Finance -> Approved
  const mgrApp = await json(req(`/api/compensation/revisions/${draftRev.id}/decide`, 'POST', { action: 'Approve', comment: 'Manager endorsed' }, mgrCookie));
  assert.equal(mgrApp.status, 'Manager Approved');

  const hrApp = await json(req(`/api/compensation/revisions/${draftRev.id}/decide`, 'POST', { action: 'Approve', comment: 'HR benchmark approved' }, admin));
  assert.equal(hrApp.status, 'HR Approved');

  const finApp = await json(req(`/api/compensation/revisions/${draftRev.id}/decide`, 'POST', { action: 'Approve', comment: 'Finance budget approved' }, admin));
  assert.equal(finApp.status, 'Approved');

  // Publish revision atomically
  const published = await json(req(`/api/compensation/revisions/${draftRev.id}/publish`, 'POST', {}, admin));
  assert.equal(published.status, 'Published');
  assert.ok(published.letterDocId, 'Expected auto-generated Salary Revision Letter in Documents');
  assert.equal(published.queuedArrearsCount, 1, 'Expected April 2026 retro arrears queued');
  assert.ok(published.queuedArrearsTotal > 0, 'Expected positive retro arrears total');

  // Verify old structure superseded with effective_to = 2026-03-31, new structure Active
  const selfCompAfter = await json(req('/api/self/compensation', 'GET', undefined, empCookie));
  assert.equal(selfCompAfter.current.annualCtc, 1368000);
  assert.equal(selfCompAfter.history.length, 2);
  const activeHist = selfCompAfter.history.find(h => h.status === 'Active');
  const superHist = selfCompAfter.history.find(h => h.status === 'Superseded');
  assert.ok(activeHist && superHist);
  assert.equal(superHist.effectiveTo, '2026-03-31');
  assert.equal(Math.round(activeHist.hikePct), 14);
  assert.equal(activeHist.revisionId, draftRev.id);

  // Verify revision letter is in employee_documents AND downloadable via self endpoint
  const empDocs = await json(req('/api/self/documents', 'GET', undefined, empCookie));
  assert.ok(empDocs.documents.some(d => d.id === published.letterDocId && d.category === 'Salary Revision Letter'));
  const letter = await json(req(`/api/self/compensation/letter/${draftRev.id}`, 'GET', undefined, empCookie));
  assert.equal(letter.compensation.previousAnnualCtc, 1200000);
  assert.equal(letter.compensation.newAnnualCtc, 1368000);

  // Verify closed April 2026 payslip was NOT mutated!
  const empSlipsCheck = await json(req('/api/self/payslips', 'GET', undefined, empCookie));
  assert.equal(empSlipsCheck.payslips[0].netPay, aprilNetBefore);
  assert.equal(empSlipsCheck.payslips[0].totalEarnings, aprilEarningsBefore);

  // =========================================================================
  // 3. EXPENSES (PAYROLL VS OFF-CYCLE) & LOANS (MANAGER -> HR -> FINANCE + PAUSE EMI)
  // =========================================================================
  // Claim A: Payroll-settled expense
  const expPayroll = await json(req('/api/self/expenses', 'POST', {
    title: 'Client Travel Payroll',
    claimDate: '2026-05-05',
    category: 'Travel',
    merchant: 'IndiGo',
    amount: 4500,
    description: 'BLR-BOM flight',
    payoutMode: 'payroll',
  }, empCookie));
  // Claim B: Off-cycle bank-settled expense
  const expOffCycle = await json(req('/api/self/expenses', 'POST', {
    title: 'Emergency Hardware Off-Cycle',
    claimDate: '2026-05-06',
    category: 'Office Supplies',
    merchant: 'Croma',
    amount: 3200,
    description: 'USB-C hub',
    payoutMode: 'off_cycle',
  }, empCookie));
  assert.equal(expOffCycle.payoutMode, 'off_cycle');

  // Manager approves Claim A -> Approved (payroll); Manager approves Claim B -> L1 Approved (routes to Finance because off_cycle!)
  assert.equal((await req(`/api/team/expenses/${expPayroll.id}/decision`, 'POST', { decision: 'Approved', note: 'OK' }, mgrCookie)).status, 204);
  assert.equal((await req(`/api/team/expenses/${expOffCycle.id}/decision`, 'POST', { decision: 'Approved', note: 'Send to Finance' }, mgrCookie)).status, 204);
  const paymentPath='/api/expenses/'+expOffCycle.id+'/decision';
  assert.equal((await req(paymentPath,'POST',{decision:'Paid',note:'Missing reference'},admin)).status,400);
  // Finance pays Claim B off-cycle with bank UTR
  assert.equal((await req(`/api/expenses/${expOffCycle.id}/decision`, 'POST', {
    decision: 'Paid', note: 'NEFT transferred', payoutMode: 'off_cycle', payoutReference: 'NEFT260507001',
  }, admin)).status, 204);

  assert.equal((await req(paymentPath,'POST',{decision:'Rejected',note:'Already paid'},admin)).status,409);
  // Employee requests a Salary Advance -> Manager -> HR -> Finance -> Active -> Pause EMI
  const loan = await json(req('/api/self/loans', 'POST', {
    loanType: 'Salary Advance',
    principalAmount: 30000,
    totalInstallments: 3,
    startPeriod: '2026-05',
    reason: 'Relocation deposit',
  }, empCookie));
  // Manager sees team loan & approves -> Manager Approved
  const teamLoans = await json(req('/api/team/loans', 'GET', undefined, mgrCookie));
  assert.ok(teamLoans.some(l => l.id === loan.id));
  assert.equal((await req(`/api/team/loans/${loan.id}/decision`, 'POST', { decision: 'Manager Approved', note: 'Endorsed' }, mgrCookie)).status, 204);
  // HR approves -> HR Approved, then Finance activates -> Active, then pauses EMI -> Paused!
  assert.equal((await req(`/api/loans/${loan.id}/decision`, 'POST', { decision: 'HR Approved', note: 'HR checked' }, admin)).status, 204);
  assert.equal((await req(`/api/loans/${loan.id}/decision`, 'POST', { decision: 'Active', note: 'Disbursed' }, admin)).status, 204);
  assert.equal((await req(`/api/loans/${loan.id}/decision`, 'POST', { decision: 'Paused', note: 'Skip May EMI per employee request' }, admin)).status, 204);

  // =========================================================================
  // 4. NEXT OPEN MONTHLY PAY RUN (2026-05): PICKS UP RETRO ARREARS + PAYROLL EXPENSE ONLY, SKIPS OFF-CYCLE & PAUSED EMI
  // =========================================================================
  const mayRun = await json(req('/api/payroll-runs', 'POST', { period: '2026-05', payDate: '2026-05-31' }, admin));
  const mayRunDetail = await json(req(`/api/payroll-runs/${mayRun.id}`, 'GET', undefined, admin));
  const maySlipRow = mayRunDetail.payslips.find(p => p.employeeId === emp.id);
  assert.ok(maySlipRow, 'Expected May payslip for employee');
  const mayDoc = await json(req(`/api/payroll-runs/${mayRun.id}/payslips/${maySlipRow.id}`, 'GET', undefined, admin));

  const retroEarning = mayDoc.earnings.find(e => e.code === 'RETRO_ARREARS');
  const expReimb = mayDoc.earnings.find(e => e.code === 'REIMB');
  const loanEmi = mayDoc.deductions.find(d => d.code === 'LOAN_EMI');

  assert.ok(retroEarning && retroEarning.amount > 0, 'Expected RETRO_ARREARS in May payslip');
  assert.equal(expReimb?.amount, 4500, 'Expected ONLY payroll-mode expense (4500) — NOT off-cycle 3200');
  assert.equal(loanEmi, undefined, 'Expected Paused loan EMI to be skipped in May payslip');

  // Publish May run -> retro arrears marked Applied, payroll expense marked Paid
  assert.equal((await req(`/api/payroll-runs/${mayRun.id}/status`, 'POST', { status: 'Approved', overrideReason }, admin)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${mayRun.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 204);

  const revState = await json(req('/api/compensation/revisions', 'GET', undefined, admin));
  assert.equal(revState.arrearsQueue[0].status, 'Applied');

  // Resume EMI and Foreclose loan
  assert.equal((await req(`/api/loans/${loan.id}/decision`, 'POST', { decision: 'Active', note: 'Resumed EMI' }, admin)).status, 204);
  assert.equal((await req(`/api/loans/${loan.id}/decision`, 'POST', { decision: 'Closed', note: 'Employee paid balance directly' }, admin)).status, 204);
  assert.equal((await req('/api/loans/'+loan.id+'/decision','POST',{decision:'Rejected',note:'Already closed'},admin)).status,409);
});
