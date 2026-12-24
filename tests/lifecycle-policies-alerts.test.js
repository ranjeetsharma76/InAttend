import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Lifecycle, Policies, Pre-Boarding, Offboarding & Ops Alerts E2E', async t => {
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

  const json = async p => {
    const r = await p;
    assert.ok(r.ok, `${r.url} -> ${r.status}: ${await r.clone().text()}`);
    if (r.status === 204) return null;
    return r.json();
  };

  // 1. Setup company & HR/System Admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Helios Manufacturing Ltd',
    username: 'hr.admin',
    displayName: 'Kavita HR Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'hr.admin', password: 'StrongPassword#1' }));

  // Enable full payroll mode and license optional MOD_ASSETS add-on
  const featRes = await req('/api/org/features', 'PUT', {
    leave: true,
    payrollMode: 'full',
    setupMode: 'advanced',
    reason: 'Enable full payroll for lifecycle E2E',
  }, admin);
  assert.ok(featRes.ok, `org features update failed: ${featRes.status}`);
  const meInfo = await json(req('/api/me', 'GET', undefined, admin));
  await json(req(`/api/platform/tenants/${meInfo.company.id}/entitlements`, 'PUT', { entitlements: { MOD_ASSETS: true }, reason: 'License IT Assets add-on' }, admin));
  assert.equal((await req('/api/org/features', 'PUT', { modules: { assets: true }, reason: 'Enable IT Assets add-on' }, admin)).status, 204);

  const sites = await json(req('/api/org/sites', 'GET', undefined, admin));
  const siteId = sites[0].id;

  // 2. Create employee -> auto-initializes 6-item pre-boarding checklist
  const empId = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'EMP-501',
    displayName: 'Vikram Joshi',
    email: 'vikram@helios.test',
    siteId,
  }, admin))).id;

  await json(req('/api/employee-accounts', 'POST', {
    employeeId: empId,
    username: 'vikram.j',
    password: 'StrongPassword#1',
    role: 'employee',
  }, admin));
  const empCookie = cookie(await req('/api/login', 'POST', { username: 'vikram.j', password: 'StrongPassword#1' }));

  // Verify pre-boarding auto-initialization
  const selfPre = await json(req('/api/self/preboarding', 'GET', undefined, empCookie));
  assert.equal(selfPre.items.length, 6, 'New employee should automatically receive 6 pre-boarding items');
  assert.equal(selfPre.progressPct, 0);

  // Employee submits first item, HR verifies it
  const offerItem = selfPre.items.find(i => i.category === 'Offer');
  await json(req(`/api/self/preboarding/${offerItem.id}/submit`, 'POST', { note: 'Signed offer uploaded' }, empCookie));
  const verifyRes = await req(`/api/preboarding/items/${offerItem.id}`, 'PATCH', { status: 'Verified', hrNote: 'Confirmed' }, admin);
  assert.equal(verifyRes.status, 204);

  // 3. Company Policies & Digital Sign-Off + Auto-verification of Policy Sign-Off pre-boarding item
  const polCreated = await json(req('/api/policies', 'POST', {
    title: 'Employee Handbook & Code of Conduct',
    category: 'Handbook',
    version: '1.0',
    summary: 'Core workplace policies and ethics standards.',
    content: 'All employees must adhere to company safety, confidentiality, and ethical standards at all times.',
    effectiveDate: '2026-01-01',
    mandatory: true,
    appliesTo: 'All',
  }, admin));
  assert.ok(polCreated.id);

  // Employee sees 1 pending mandatory policy
  const myPolsBefore = await json(req('/api/self/policies', 'GET', undefined, empCookie));
  assert.equal(myPolsBefore.pendingMandatoryCount, 1);

  // Employee digitally signs policy
  const ackRes = await json(req(`/api/self/policies/${polCreated.id}/acknowledge`, 'POST', {
    version: '1.0',
    signedName: 'Vikram Joshi',
    confirmed: true,
  }, empCookie));
  assert.equal(ackRes.acknowledged, true);

  // Signing all mandatory policies must auto-verify the Policy Sign-Off pre-boarding task
  const selfPreAfter = await json(req('/api/self/preboarding', 'GET', undefined, empCookie));
  const polPreItem = selfPreAfter.items.find(i => i.category === 'Policy Sign-Off');
  assert.equal(polPreItem.status, 'Verified', 'Signing all mandatory policies must auto-verify Policy Sign-Off pre-boarding task');

  // HR checks policy sign-off audit trail
  const auditDetail = await json(req(`/api/policies/${polCreated.id}/acknowledgements`, 'GET', undefined, admin));
  assert.equal(auditDetail.acknowledged.length, 1);
  assert.equal(auditDetail.acknowledged[0].signed_name, 'Vikram Joshi');
  assert.equal(auditDetail.pending.length, 0);

  const policyPath='/api/policies/'+polCreated.id;
  const acknowledge=()=>req('/api/self/policies/'+polCreated.id+'/acknowledge','POST',{
    version:'1.0',signedName:'Vikram Joshi',confirmed:true,
  },empCookie);
  assert.equal((await acknowledge()).status,409);
  assert.equal((await req(policyPath,'PATCH',{content:'Revised handbook text'},admin)).status,409);

  // Bumping policy version requires re-acknowledgement
  const bumpRes = await req(`/api/policies/${polCreated.id}`, 'PATCH', { version: '2.0' }, admin);
  assert.equal(bumpRes.status, 204);
  assert.equal((await acknowledge()).status,409);
  assert.equal((await req(policyPath,'PATCH',{version:'1.0'},admin)).status,409);
  const myPolsAfterBump = await json(req('/api/self/policies', 'GET', undefined, empCookie));
  assert.equal(myPolsAfterBump.pendingMandatoryCount, 1, 'Bumping policy version must require employee re-sign');

  // 4. Structured Offboarding & F&F Automation E2E
  // Assign salary structure, Kiosk PIN, IT asset, and an active loan to Vikram
  await json(req(`/api/salary/employees/${empId}`, 'POST', {
    effectiveFrom: '2026-01-01',
    annualCtc: 1200000,
    currency: 'INR',
  }, admin));

  await json(req(`/api/kiosk/employees/${empId}/pin`, 'POST', { pin: '4321' }, admin));

  const asset = await json(req('/api/assets', 'POST', {
    assetTag: 'LAP-9001',
    name: 'ThinkPad X1 Carbon',
    category: 'Laptop',
    purchaseValue: 115000,
  }, admin));
  await json(req(`/api/assets/${asset.id}/assign`, 'POST', { employeeId: empId, note: 'Onboarding issue' }, admin));

  const loan = await json(req('/api/self/loans', 'POST', {
    loanType: 'Salary Advance',
    principalAmount: 20000,
    totalInstallments: 4,
    startPeriod: '2026-02',
    reason: 'Relocation advance',
  }, empCookie));
  const loanAct = await req(`/api/loans/${loan.id}/decision`, 'POST', {
    decision: 'Active',
    note: 'Approved and disbursed',
  }, admin);
  assert.ok(loanAct.ok, `Loan activation failed: ${loanAct.status} ${await loanAct.text()}`);

  // Employee submits resignation via self-service
  const todayIso = new Date().toISOString().slice(0, 10);
  const lwdDate = new Date();
  lwdDate.setUTCDate(lwdDate.getUTCDate() + 15);
  const lwdIso = lwdDate.toISOString().slice(0, 10);

  const draft = {employeeId:empId,resignationDate:todayIso,lastWorkingDay:lwdIso};
  assert.equal((await req('/api/offboarding','POST',{...draft,lastWorkingDay:'2099-02-30'},admin)).status,400);
  const future = (await json(req('/api/offboarding','POST',draft,admin))).id;
  const exitPath = '/api/offboarding/'+future;
  assert.equal((await req('/api/employees/'+empId+'/separate','POST',{lastWorkingDate:todayIso,reason:'Exit'},admin)).status,409);
  assert.equal((await req(exitPath+'/cancel','POST',{},admin)).status,204);
  assert.equal((await req(exitPath+'/complete','POST',{},admin)).status,409);
  assert.equal((await req(exitPath+'/cancel','POST',{},admin)).status,409);

  const resignCreated = await json(req('/api/self/resignation', 'POST', {
    lastWorkingDay: todayIso,
    reason: 'Moving abroad for higher studies',
  }, empCookie));
  const caseId = resignCreated.id;
  assert.ok(caseId);

  // HR inspects live clearance -> Assets, Access, Loans must all show pending
  const offList1 = await json(req('/api/offboarding', 'GET', undefined, admin));
  const oc1 = offList1.cases.find(c => c.id === caseId);
  assert.equal(oc1.liveClearance.assetsCleared, false);
  assert.equal(oc1.access_revoked, false);
  assert.equal(oc1.liveClearance.loansCleared, false);
  assert.ok(oc1.liveClearance.activeSessions >= 1);
  assert.equal(oc1.liveClearance.hasKioskPin, true);

  // Attempting to finalize prematurely must be blocked (409)
  const blockedComplete = await req(`/api/offboarding/${caseId}/complete`, 'POST', {}, admin);
  assert.equal(blockedComplete.status, 409, 'Finalize must be blocked while assets/access/loans are open');

  // Employee pre-fills Exit Interview via self-service (before access is revoked)
  const selfEiRes = await json(req('/api/self/resignation/exit-interview', 'POST', {
    primaryExitReason: 'Higher Education',
    ratings: { role: 5, manager: 4, compensation: 3, culture: 5 },
    openFeedback: 'Great engineering culture and supportive manager.',
  }, empCookie));
  assert.ok(selfEiRes.id);

  // HR completes exit interview -> auto-clears HR Admin row; employee view must never leak HR private fields
  await json(req(`/api/offboarding/${caseId}/exit-interview`, 'POST', {
    primaryExitReason: 'Higher Education',
    ratings: { role: 5, manager: 4, compensation: 3, culture: 5 },
    openFeedback: 'Great engineering culture and supportive manager.',
    attritionType: 'Regrettable',
    eligibleForRehire: 'Yes',
    hrNotes: 'Welcome back after Masters degree completion.',
  }, admin));

  const selfResignView = await json(req('/api/self/resignation', 'GET', undefined, empCookie));
  assert.equal(selfResignView.activeCase.exitInterview.primaryExitReason, 'Higher Education');
  assert.equal(selfResignView.activeCase.exitInterview.attritionType, undefined);
  assert.equal(selfResignView.activeCase.exitInterview.eligibleForRehire, undefined);
  assert.equal(selfResignView.activeCase.exitInterview.hrNotes, undefined);

  const ktTask = oc1.tasks.find(tk => tk.department === 'Manager / KT');
  const hrAdminTask = oc1.tasks.find(tk => tk.department === 'HR Admin');
  assert.ok(ktTask && hrAdminTask);

  // Waiving without a mandatory waiver reason must fail 400
  const badWaive = await req(`/api/offboarding/${caseId}/tasks/${ktTask.id}`, 'POST', { status: 'Waived' }, admin);
  assert.equal(badWaive.status, 400, 'Waive without a reason must return 400');

  // Structured Manager / KT Handover Sign-Off clears Manager / KT task
  const ktSave = await req(`/api/offboarding/${caseId}/tasks/${ktTask.id}`, 'POST', {
    status: 'Cleared',
    formData: {
      checklist: [
        { id: 'proj_deliverables', label: 'Active project deliverables handed over', checked: true },
        { id: 'docs_repos', label: 'SOPs & repositories transferred', checked: true },
      ],
      credentialsTransferred: true,
      remarks: 'Transitioned cleanly to lead engineer.',
      signerName: 'Kavita HR Admin',
    },
  }, admin);
  assert.equal(ktSave.status, 204);

  const offAfterForms = await json(req('/api/offboarding', 'GET', undefined, admin));
  const ocForms = offAfterForms.cases.find(c => c.id === caseId);
  assert.equal(ocForms.tasks.find(tk => tk.department === 'HR Admin').liveStatus, 'Cleared');
  assert.equal(ocForms.tasks.find(tk => tk.department === 'Manager / KT').liveStatus, 'Cleared');
  assert.equal(ocForms.tasks.find(tk => tk.department === 'Manager / KT').formData.credentialsTransferred, true);
  assert.equal(ocForms.exitInterview.eligibleForRehire, 'Yes');

  // Step A: HR revokes access -> terminates Vikram's active session & clears Kiosk PIN
  const revRes = await json(req(`/api/offboarding/${caseId}/revoke-access`, 'POST', { clearDeviceMappings: true }, admin));
  assert.ok(revRes.sessionsRevoked >= 1);
  assert.equal(revRes.kioskPinCleared, true);

  const empAfterRevoke = await req('/api/me', 'GET', undefined, empCookie);
  assert.equal(empAfterRevoke.status, 401, 'Employee session must be immediately invalidated upon access revocation');

  // Step B: HR forecloses active loan
  const loanRes = await json(req(`/api/offboarding/${caseId}/foreclose-loans`, 'POST', {}, admin));
  assert.equal(loanRes.foreclosedCount, 1);
  assert.equal(loanRes.recoveredBalance, 20000);

  // Step C: IT marks laptop returned
  await json(req(`/api/assets/${asset.id}/return`, 'POST', { condition: 'Good', note: 'Returned to IT desk' }, admin));

  // Step D: Payroll auto-generates F&F settlement & approves it (verifying foreclosed loan recovery auto-carries when otherDeductions is omitted)
  const fnfCreated = await json(req(`/api/offboarding/${caseId}/generate-fnf`, 'POST', {
    workedDays: 15,
    leaveEncashmentDays: 5,
  }, admin));
  assert.ok(fnfCreated.fnfId);
  assert.equal(fnfCreated.status, 'Draft');
  assert.equal(fnfCreated.otherDeductions, 20000, 'Foreclosed loan recovery must auto-carry into F&F deductions');

  const notifAdmin = await json(req('/api/notifications/summary', 'GET', undefined, admin));
  assert.ok(notifAdmin.badges.offboarding >= 1, 'HR offboarding badge should reflect active case');
  assert.ok(notifAdmin.badges.hrPolicies >= 1, 'HR policies badge should reflect company-wide unsigned mandatory policies');

  const approveFnf = await req(`/api/payroll/fnf/${fnfCreated.fnfId}/approve`, 'POST', {}, admin);
  assert.ok(approveFnf.ok, `F&F approve failed: ${approveFnf.status}`);

  // Separation Letter Generator: load auto-populated fields, save draft, reject invalid PDF, publish valid PDF to portal
  const letterDraft = await json(req(`/api/offboarding/${caseId}/letter`, 'GET', undefined, admin));
  assert.equal(letterDraft.fields.employeeName, 'Vikram Joshi');
  assert.equal(letterDraft.fields.employeeCode, 'EMP-501');

  const samplePdfData = 'data:application/pdf;base64,JVBERi0xLjQK';
  const savedLetter = await json(req(`/api/offboarding/${caseId}/letter`, 'PUT', {
    letterFormat: 'combined',
    referenceNo: 'HL/REL-EXP/2026/EMP-501',
    issuedOn: todayIso,
    fields: letterDraft.fields,
    bodyText: 'This certifies that Vikram Joshi served Helios Manufacturing Ltd diligently through last working day.',
  }, admin));
  assert.equal(savedLetter.saved, true);

  const badPdfPub = await req(`/api/offboarding/${caseId}/letter/publish`, 'POST', {
    letterFormat: 'combined',
    referenceNo: 'HL/REL-EXP/2026/EMP-501',
    issuedOn: todayIso,
    fields: letterDraft.fields,
    bodyText: 'This certifies that Vikram Joshi served Helios Manufacturing Ltd diligently through last working day.',
    pdfData: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  }, admin);
  assert.equal(badPdfPub.status, 400, 'Non-PDF payloads must be rejected on publish');
  const fakePdfPub = await req(`/api/offboarding/${caseId}/letter/publish`, 'POST', {
    letterFormat:'combined',referenceNo:'HL/REL-EXP/2026/EMP-501',issuedOn:todayIso,fields:letterDraft.fields,
    bodyText:'This certifies that Vikram Joshi served Helios Manufacturing Ltd diligently through last working day.',
    pdfData:'data:application/pdf;base64,'+Buffer.from('not a PDF').toString('base64'),
  },admin);
  assert.equal(fakePdfPub.status,400,'Mismatched PDF magic bytes must be rejected');

  const publishedLetter = await json(req(`/api/offboarding/${caseId}/letter/publish`, 'POST', {
    letterFormat: 'combined',
    referenceNo: 'HL/REL-EXP/2026/EMP-501',
    issuedOn: todayIso,
    fields: letterDraft.fields,
    bodyText: 'This certifies that Vikram Joshi served Helios Manufacturing Ltd diligently through last working day.',
    pdfData: samplePdfData,
  }, admin));
  assert.ok(publishedLetter.publishedDocId);

  // Step E: HR finalizes separation -> marks Separated, closes spans, reuses published Relieving Letter
  const compRes = await json(req(`/api/offboarding/${caseId}/complete`, 'POST', { note: 'Clean exit' }, admin));
  assert.equal(compRes.status, 'Completed');
  assert.equal(compRes.relievingDocId, publishedLetter.publishedDocId, 'Completion should reuse the published portal letter document');

  const empDocs = await json(req(`/api/employees/${empId}/documents`, 'GET', undefined, admin));
  const relDoc = empDocs.find(d => d.id === compRes.relievingDocId);
  assert.ok(relDoc, 'Relieving Letter must be archived in employee_documents');
  assert.equal(relDoc.category, 'Relieving Letter');
  assert.equal(relDoc.status, 'Verified');
  assert.equal(relDoc.mime_type, 'application/pdf');

  const empRow = (await db.query('SELECT status FROM employees WHERE id=?', [empId]))[0];
  assert.equal(empRow.status, 'Separated');

  // 5. Operational Polish: Site Kiosk Heartbeat, SLA Digest Scheduler & Hardware Health
  const hb = await json(req('/api/kiosk/heartbeat', 'POST', {
    siteId,
    terminalLabel: 'Main Gate Tablet',
  }, admin));
  assert.equal(hb.ok, true);

  const kioskOv = await json(req('/api/kiosk/overview', 'GET', undefined, admin));
  assert.equal(kioskOv.terminals.length, 1);
  assert.equal(kioskOv.terminals[0].status, 'Online');

  // Save scheduler settings & fetch live SLA snapshot + hardware monitor
  const savedSched = await json(req('/api/alerts/scheduler', 'PUT', {
    digestEnabled: true,
    digestHourUtc: 3,
    digestWeekdaysOnly: true,
    slaThresholdHours: 24,
    deviceMonitorEnabled: true,
    deviceOfflineMinutes: 45,
    kioskOfflineMinutes: 20,
  }, admin));
  assert.equal(savedSched.config.digestEnabled, true);
  assert.equal(savedSched.config.slaThresholdHours, 24);
  assert.equal(savedSched.config.deviceMonitorEnabled, true);

  const schedView = await json(req('/api/alerts/scheduler', 'GET', undefined, admin));
  assert.equal(schedView.hardware.kiosksOnline, 1);
  assert.equal(schedView.slaSnapshot.slaHours, 24);
  assert.ok('leave' in schedView.slaSnapshot.buckets);
  assert.ok('regularization' in schedView.slaSnapshot.buckets);
  assert.ok('expenses' in schedView.slaSnapshot.buckets);
  assert.ok('compensation' in schedView.slaSnapshot.buckets);

  const preview = await json(req('/api/alerts/sla-digest/preview?slaHours=12', 'GET', undefined, admin));
  assert.equal(preview.slaHours, 12);

  const devCheck = await json(req('/api/alerts/run-device-check', 'POST', {}, admin));
  assert.equal(devCheck.hardware.kiosksOnline, 1);

  // Operations dashboard includes live devices online/offline + lifecycle metrics
  const ops = await json(req(`/api/dashboard/operations?from=${todayIso}T00:00:00.000Z&to=${todayIso}T23:59:59.999Z&date=${todayIso}`, 'GET', undefined, admin));
  assert.equal(ops.devices.kiosksOnline, 1);
  assert.equal(ops.lifecycle.mandatoryPolicies, 1);
});
