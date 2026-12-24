import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { buildReportingTree, heatmapPresentPercent } from '../server/heatmap.js';
import { randomUUID } from 'node:crypto';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];
// Minimal valid 1x1 JPEG data URL
const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

test('heatmap attendance percentage counts late marks as full attended days', () => {
  assert.equal(heatmapPresentPercent(1, 1, 2), 100);
  assert.equal(heatmapPresentPercent(1, 1, 4), 50);
  assert.equal(heatmapPresentPercent(0, 1, 1), 100);
  assert.equal(heatmapPresentPercent(0, 0, 0), 100);
});

test('buildReportingTree resolves L1->L2->L3 and guards against cycles', () => {
  const lines = [
    { manager_employee_id: 'mgr0', employee_id: 'l1a' },
    { manager_employee_id: 'l1a', employee_id: 'l2a' },
    { manager_employee_id: 'l2a', employee_id: 'l3a' },
    // Intentional cycle back to root and L1
    { manager_employee_id: 'l3a', employee_id: 'mgr0' },
    { manager_employee_id: 'l3a', employee_id: 'l1a' },
  ];
  const { nodes, nodeById } = buildReportingTree(lines, ['mgr0'], 4);
  assert.equal(nodes.length, 3);
  assert.equal(nodeById.get('l1a').depth, 1);
  assert.equal(nodeById.get('l2a').depth, 2);
  assert.equal(nodeById.get('l3a').depth, 3);
  assert.deepEqual(nodeById.get('l1a').descendantIds, ['l2a', 'l3a']);
});

test('Enterprise suite: Extended Heatmap, Selfie Punch, Docs/Letters, Expenses/Loans Payroll Sync, Announcements, Helpdesk, Form 16, Bulk Payslips, Auto Rotation & OT Approvals', async t => {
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

  // Bootstrap company & admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'InAttend Tech Pvt Ltd',
    username: 'admin',
    displayName: 'Priya Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'admin', password: 'StrongPassword#1' }));

  // Enable full payroll mode
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Enable full suite' }, admin)).status, 204);

  // Create site with requireSelfie = true
  const site = await json(req('/api/org/sites', 'POST', {
    code: 'BLR-HQ',
    name: 'Bengaluru HQ',
    city: 'Bengaluru',
    timeZone: 'Asia/Kolkata',
    requireSelfie: true,
    kioskPin: '4321',
  }, admin));
  const sitesList = await json(req('/api/org/sites', 'GET', undefined, admin));
  const createdSite = sitesList.find(s => s.id === site.id);
  assert.equal(Boolean(createdSite.require_selfie), true);

  // Create 4 employees: Director (root) -> L1 Manager -> L2 Lead -> L3 IC
  const mkEmp = (firstName, lastName, email) => json(req('/api/employees', 'POST', {
    firstName, lastName, email, hireDate: '2026-01-01', siteId: site.id,
  }, admin));
  const dirEmp = await mkEmp('Vikram', 'Director', 'vikram@inattend.in');
  const l1Emp = await mkEmp('Ananya', 'LeadOne', 'ananya@inattend.in');
  const l2Emp = await mkEmp('Rohan', 'LeadTwo', 'rohan@inattend.in');
  const l3Emp = await mkEmp('Meera', 'Contributor', 'meera@inattend.in');
  const outsider = await mkEmp('External', 'Colleague', 'external@inattend.in');
  const department = await json(req('/api/org/masters', 'POST', {kind:'department',code:'SCOPE',name:'Scope Test'}, admin));
  await db.query('UPDATE employee_assignments SET department_id=? WHERE employee_id IN (?,?,?)', [department.id,dirEmp.id,l1Emp.id,outsider.id]);

  // Create accounts & reporting chain: dir -> l1 -> l2 -> l3
  await json(req('/api/employee-accounts', 'POST', { employeeId: dirEmp.id, username: 'vikram.dir', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: l1Emp.id, username: 'ananya.l1', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: l2Emp.id, username: 'rohan.l2', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: l3Emp.id, username: 'meera.l3', password: 'StrongPassword#2', role: 'employee' }, admin));

  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: l1Emp.id, managerEmployeeId: dirEmp.id }, admin)).status, 204);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: l2Emp.id, managerEmployeeId: l1Emp.id }, admin)).status, 204);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: l3Emp.id, managerEmployeeId: l2Emp.id }, admin)).status, 204);

  const dirCookie = cookie(await req('/api/login', 'POST', { username: 'vikram.dir', password: 'StrongPassword#2' }));
  const l3Cookie = cookie(await req('/api/login', 'POST', { username: 'meera.l3', password: 'StrongPassword#2' }));


  // 1. Selfie capture enforcement on web punch & kiosk punch
  const noSelfieWeb = await req('/api/self/punches', 'POST', { direction: 'IN', workMode: 'Site' }, l3Cookie);
  assert.equal(noSelfieWeb.status, 403, 'Web punch without selfie must be blocked at selfie-required site');

  const badSelfieWeb = await req('/api/self/punches', 'POST', { direction: 'IN', workMode: 'Site', selfieData: 'data:text/html;base64,PHNjcmlwdD4=' }, l3Cookie);
  assert.equal(badSelfieWeb.status, 400, 'Non-image selfie data URL must be rejected');

  const okSelfieWeb = await json(req('/api/self/punches', 'POST', { direction: 'IN', workMode: 'Site', selfieData: TINY_JPEG }, l3Cookie));
  assert.ok(okSelfieWeb.id);

  // Set employee Kiosk PIN, then verify kiosk punch without selfie is blocked (403) and with selfie is accepted
  await json(req(`/api/kiosk/employees/${l2Emp.id}/pin`, 'POST', { pin: '4321' }, admin));
  const noSelfieKiosk = await req('/api/kiosk/punch', 'POST', { siteId: site.id, employeeNumber: l2Emp.employeeNumber, direction: 'IN', pin: '4321' }, admin);
  assert.equal(noSelfieKiosk.status, 403, 'Kiosk punch without selfie must be blocked');
  const okSelfieKiosk = await json(req('/api/kiosk/punch', 'POST', { siteId: site.id, employeeNumber: l2Emp.employeeNumber, direction: 'IN', pin: '4321', selfieData: TINY_JPEG }, admin));
  assert.ok(okSelfieKiosk.id);

  const nySite=await json(req('/api/org/sites','POST',{code:'NY-1',name:'New York',timeZone:'America/New_York'},admin));
  assert.equal((await req(`/api/employees/${l3Emp.id}/transfer`,'POST',{effectiveFrom:'2026-12-15',siteId:nySite.id},admin)).status,204);
  const company=(await db.query('SELECT company_id FROM employees WHERE id=?',[l3Emp.id]))[0].company_id;
  const localToday=zone=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const indiaDay=localToday('Asia/Kolkata')==='2026-12-11'?'2026-12-10':'2026-12-11';
  const nyDay=localToday('America/New_York')==='2026-12-20'?'2026-12-19':'2026-12-20';
  const indiaPrevious=new Date(Date.parse(`${indiaDay}T12:00:00Z`)-86400000).toISOString().slice(0,10);
  const nyNext=new Date(Date.parse(`${nyDay}T12:00:00Z`)+86400000).toISOString().slice(0,10);
  for(const [instant,direction] of [[`${indiaPrevious}T23:00:00.000Z`,'IN'],[`${indiaDay}T00:00:00.000Z`,'OUT'],[`${nyNext}T01:00:00.000Z`,'IN'],[`${nyNext}T02:00:00.000Z`,'OUT']])
    await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,l3Emp.id,instant,direction,'Web',instant]);

  // 2. Multi-scope Extended Team Heatmap (L1 -> L2 -> L3), CSV export & direct regularize-action
  const hmDirect = await json(req('/api/heatmap/attendance?scope=direct&month=2026-12', 'GET', undefined, dirCookie));
  assert.equal(hmDirect.rows.length, 1, 'Direct scope for Director should include only L1');
  assert.equal(hmDirect.rows[0].employeeId, l1Emp.id);

  const hmExt = await json(req('/api/heatmap/attendance?scope=extended&month=2026-12&maxDepth=3', 'GET', undefined, dirCookie));
  assert.equal(hmExt.rows.length, 3, 'Extended L1-L3 scope for Director should include L1, L2, L3');
  assert.deepEqual(hmExt.rows.map(r => r.depth), [1, 2, 3]);
  const transferRow=hmExt.rows.find(r=>r.employeeId===l3Emp.id);
  assert.equal(transferRow.cells[indiaDay].firstIn,'04:30 am');
  assert.equal(transferRow.cells[nyDay].firstIn,'08:00 pm');
  const deptUrl=`/api/heatmap/attendance?scope=department&departmentId=${department.id}&month=2026-12`;
  const deptHeatmap=await json(req(deptUrl,'GET',undefined,dirCookie));
  assert.ok(deptHeatmap.rows.some(r=>r.employeeId===l1Emp.id));
  assert.ok(!deptHeatmap.rows.some(r=>r.employeeId===outsider.id));
  const adminDept=await json(req(deptUrl,'GET',undefined,admin));assert.equal(adminDept.total,3);assert.equal(adminDept.summaryScope,'page');
  const future = new Date(); future.setUTCDate(1); future.setUTCMonth(future.getUTCMonth()+2);
  const futureMonth=future.toISOString().slice(0,7);
  const futureRollup=await json(req(`/api/heatmap/attendance?scope=org_rollup&month=${futureMonth}`,'GET',undefined,admin));
  assert.ok(futureRollup.orgRollup.length>0);
  for(const group of futureRollup.orgRollup) for(const cell of Object.values(group.daily)){
    assert.equal(cell.isFuture,true);assert.equal(cell.total,0);
  }
  const managerOptions=await json(req(`/api/directory/options?ids=${l1Emp.id},${outsider.id}&workspace=manager`,'GET',undefined,dirCookie));
  assert.deepEqual(managerOptions.items.map(r=>r.id),[l1Emp.id]);
  const deptCsv=await (await req(`/api/heatmap/export.csv?scope=department&departmentId=${department.id}&month=2026-12`,'GET',undefined,dirCookie)).text();
  assert.match(deptCsv,/Ananya LeadOne/);assert.doesNotMatch(deptCsv,/External Colleague/);

  const hmCsvRes = await req('/api/heatmap/export.csv?scope=extended&month=2026-12&maxDepth=3', 'GET', undefined, dirCookie);
  assert.equal(hmCsvRes.status, 200);
  const hmCsv = await hmCsvRes.text();
  assert.match(hmCsv, /Ananya LeadOne/);
  assert.match(hmCsv, /Meera Contributor/);

  const regAct = await json(req('/api/heatmap/regularize-action', 'POST', {
    employeeId: l3Emp.id,
    date: '2026-12-03',
    reason: 'Approved client site attendance from heatmap',
  }, dirCookie));
  assert.equal(regAct.ok, true);
  assert.equal(regAct.status, 'P');

  // 3. Announcements, Employee Documents Vault & HR Letters, Helpdesk
  const ann = await json(req('/api/announcements', 'POST', {
    title: 'Q4 Townhall & Holiday Notice',
    body: 'Townhall is scheduled for Friday 4 PM IST.',
    category: 'HR Update',
    priority: 'Important',
    pinned: true,
  }, admin));
  const empAnns = await json(req('/api/announcements', 'GET', undefined, l3Cookie));
  assert.ok(empAnns.some(a => a.id === ann.id && a.pinned === true));

  const docUpload = await json(req('/api/self/documents', 'POST', {
    category: 'PAN Card',
    title: 'PAN Card Scan',
    docNumber: 'ABCDE1234F',
    fileName: 'pan.jpg',
    mimeType: 'image/jpeg',
    fileData: TINY_JPEG,
  }, l3Cookie));
  assert.equal((await req(`/api/documents/${docUpload.id}/verify`, 'POST', { status: 'Verified', reviewNote: 'Matched' }, admin)).status, 204);
  const docDl = await json(req(`/api/documents/${docUpload.id}/download`, 'GET', undefined, l3Cookie));
  assert.equal(docDl.fileName, 'pan.jpg');

  const letter = await json(req(`/api/documents/letter/${l3Emp.id}?type=offer`, 'GET', undefined, l3Cookie));
  assert.equal(letter.type, 'offer');
  assert.equal(letter.employee.displayName, 'Meera Contributor');

  const ticket = await json(req('/api/self/tickets', 'POST', {
    category: 'Payroll & Tax',
    priority: 'High',
    subject: 'Form 16 PAN check',
    description: 'Please confirm my PAN number is linked before Form 16 generation.',
  }, l3Cookie));
  assert.match(ticket.ticketNumber, /^HD-/);
  await json(req(`/api/helpdesk/tickets/${ticket.id}/comments`, 'POST', { body: 'Verified and updated.', isInternal: false }, admin));
  assert.equal((await req(`/api/helpdesk/tickets/${ticket.id}`, 'PATCH', { status: 'Resolved', assignToMe: true, resolutionNote: 'PAN confirmed' }, admin)).status, 204);
  const ticketDetail = await json(req(`/api/helpdesk/tickets/${ticket.id}`, 'GET', undefined, l3Cookie));
  assert.equal(ticketDetail.ticket.status, 'Resolved');
  assert.equal(ticketDetail.comments.length, 1);
  const thread='/api/helpdesk/tickets/'+ticket.id;
  await json(req(thread+'/comments','POST',{body:'Internal review',isInternal:true},admin));
  assert.equal((await json(req(thread,'GET',undefined,l3Cookie))).comments.length,1);
  assert.equal((await json(req(thread,'GET',undefined,admin))).comments.length,2);
  assert.equal((await req(thread,'PATCH',{status:'Closed'},admin)).status,204);
  assert.equal((await req(thread+'/comments','POST',{body:'Late reply'},l3Cookie)).status,409);
  assert.equal((await req(thread,'PATCH',{status:'In Progress'},admin)).status,204);
  const reopened=await json(req(thread,'GET',undefined,l3Cookie));
  assert.equal(reopened.ticket.resolution_note,null);
  assert.equal(reopened.ticket.resolved_at,null);
  assert.equal((await req(thread+'/comments','POST',{body:'Follow up'},l3Cookie)).status,201);

  // 4. Expenses + Loans + Overtime Approvals -> Auto-synced into Monthly Pay Run -> Form 16 & Bulk Payslips
  await json(req(`/api/salary/employees/${l3Emp.id}`, 'POST', {
    effectiveFrom: '2026-01-01',
    annualCtc: 1200000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    taxRegime: 'new',
    panNumber: 'ABCDE1234F',
  }, admin));

  const reviewer = cookie(await req('/api/login', 'POST', { username: 'rohan.l2', password: 'StrongPassword#2' }));
  // Assigned employees require manager review before Finance can act.
  const exp = await json(req('/api/self/expenses', 'POST', {
    claimDate: '2026-05-10',
    category: 'Travel',
    merchant: 'IndiGo Airlines',
    amount: 2500,
    description: 'Client plant visit flight',
    receiptName: 'ticket.jpg',
    receiptMime: 'image/jpeg',
    receiptData: TINY_JPEG,
  }, l3Cookie));
  assert.equal((await req('/api/expenses/'+exp.id+'/decision', 'POST', { decision: 'Approved', note: 'Premature' }, admin)).status, 409);
  assert.equal((await req('/api/team/expenses/'+exp.id+'/decision', 'POST', { decision: 'Approved', note: 'Approved for May payroll' }, reviewer)).status, 204);

  // Employee requests ₹10,000 advance in 2 EMIs (₹5,000/mo) starting 2026-05 -> Admin activates
  const loan = await json(req('/api/self/loans', 'POST', {
    loanType: 'Salary Advance',
    principalAmount: 10000,
    totalInstallments: 2,
    startPeriod: '2026-05',
    reason: 'Relocation deposit assistance',
  }, l3Cookie));
  assert.equal(loan.emiAmount, 5000);
  const decisionPath='/api/loans/'+loan.id+'/decision';
  assert.equal((await req(decisionPath,'POST',{decision:'Active',note:'Premature'},admin)).status,409);
  assert.equal((await req('/api/team/loans/'+loan.id+'/decision','POST',{decision:'Manager Approved',note:'Checked'},reviewer)).status,204);
  assert.equal((await req(decisionPath,'POST',{decision:'Active',note:'Before HR'},admin)).status,409);
  assert.equal((await req(decisionPath,'POST',{decision:'HR Approved',note:'Verified'},admin)).status,204);
  assert.equal((await req(`/api/loans/${loan.id}/decision`, 'POST', { decision: 'Active', note: 'Approved 2 EMIs' }, admin)).status, 204);

  // Overtime request & approval for 2026-05 (120 mins @ 1.5x)
  const otReq = await json(req('/api/overtime/approvals', 'POST', {
    employeeId: l3Emp.id,
    workDate: '2026-05-14',
    recordedOtMinutes: 120,
    multiplier: 1.5,
    reason: 'Production cutover support',
  }, l3Cookie));
  // Self-approval must be blocked
  const selfOtApprove = await req(`/api/overtime/approvals/${otReq.id}/decision`, 'POST', {
    decision: 'Approved', reviewNote: 'Self approve attempt',
  }, l3Cookie);
  assert.equal(selfOtApprove.status, 403);
  await json(req(`/api/overtime/approvals/${otReq.id}/decision`, 'POST', {
    decision: 'Approved', approvedOtMinutes: 120, multiplier: 1.5, reviewNote: 'Verified shift logs',
  }, admin));

  // Generate May 2026 pay run -> should auto-include ₹2,500 reimbursement, ₹5,000 LOAN_EMI deduction, and 120m OT pay
  const run = await json(req('/api/payroll-runs', 'POST', { period: '2026-05', payDate: '2026-05-31' }, admin));
  const runDetail = await json(req(`/api/payroll-runs/${run.id}`, 'GET', undefined, admin));
  const l3Slip = runDetail.payslips.find(p => p.employeeId === l3Emp.id);
  assert.ok(l3Slip, 'L3 employee payslip generated');
  assert.equal(l3Slip.reimbursementAmount, 2500, 'Approved expense auto-pulled into payslip reimbursement');
  assert.equal(l3Slip.overtimeMinutes, 120, 'Approved OT minutes auto-pulled into payslip');
  const fullSlip = await json(req(`/api/payroll-runs/${run.id}/payslips/${l3Slip.id}`, 'GET', undefined, admin));
  const loanLine = fullSlip.deductions.find(d => d.code === 'LOAN_EMI');
  assert.ok(loanLine && loanLine.amount === 5000, 'Active loan EMI auto-deducted');

  // Approve & Publish pay run -> settles expense as Paid & decrements loan balance to ₹5,000 (1/2 paid)
  const overrideReason = 'Automated test suite approval without sealed attendance draft';
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Approved', overrideReason }, admin)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 204);

  const myExpensesAfter = await json(req('/api/self/expenses', 'GET', undefined, l3Cookie));
  assert.equal(myExpensesAfter.find(x => x.id === exp.id).status, 'Paid');
  const myLoansAfter = await json(req('/api/self/loans', 'GET', undefined, l3Cookie));
  const loanAfter = myLoansAfter.find(l => l.id === loan.id);
  assert.equal(loanAfter.paid_installments, 1);
  assert.equal(loanAfter.remaining_balance, 5000);

  // Bulk Payslips Packet & Form 16 Part B
  const bulkPacket = await json(req(`/api/payroll-runs/${run.id}/bulk-payslips`, 'GET', undefined, admin));
  assert.equal(bulkPacket.count, 1);
  assert.equal(bulkPacket.payslips[0].employee.displayName, 'Meera Contributor');

  const form16 = await json(req('/api/self/form16?fy=2026-27', 'GET', undefined, l3Cookie));
  assert.equal(form16.financialYear, '2026-27');
  assert.equal(form16.monthsCovered, 1);
  assert.ok(form16.partB.grossSalary > 0);

  // 5. Auto Shift Rotation Rules & Application
  const smDay = await json(req('/api/shifts/masters', 'POST', {
    code: 'DAY-A', name: 'Morning Shift', startTime: '08:00', endTime: '16:30',
    breakMinutes: 30, graceMinutes: 10, halfDayMinutes: 240, minPresentMinutes: 420, minRestHours: 11,
  }, admin));
  const smEve = await json(req('/api/shifts/masters', 'POST', {
    code: 'EVE-B', name: 'Evening Shift', startTime: '14:00', endTime: '22:30',
    breakMinutes: 30, graceMinutes: 10, halfDayMinutes: 240, minPresentMinutes: 420, minRestHours: 11,
  }, admin));
  const rotRule = await json(req('/api/shifts/rotations', 'POST', {
    name: 'Weekly Day/Evening Rotation',
    shiftMasterIds: [smDay.id, smEve.id],
    cadenceDays: 7,
  }, admin));
  const rotApplied = await json(req('/api/rosters/apply-rotation', 'POST', {
    ruleId: rotRule.id,
    employeeIds: [l3Emp.id],
    from: '2026-07-06',
    to: '2026-07-17',
    workDaysPattern: 'mon_fri',
    status: 'Draft',
  }, admin));
  assert.equal(rotApplied.assigned, 10, '2 weeks Mon-Fri should assign 10 rotating shifts');

  const pubRes = await json(req('/api/rosters/publish', 'POST', {
    from: '2026-07-06', to: '2026-07-17', employeeIds: [l3Emp.id],
  }, admin));
  assert.equal(pubRes.published, 10);

  // 6. Shift Roster CSV & Excel (.xls) exports with filtered date ranges and search query
  const csvExp = await req(`/api/rosters/export.csv?from=2026-07-06&to=2026-07-17&siteId=${site.id}&q=Meera`, 'GET', undefined, admin);
  assert.equal(csvExp.status, 200);
  assert.match(csvExp.headers.get('content-type') || '', /text\/csv/i);
  const csvText = await csvExp.text();
  assert.match(csvText, /Meera Contributor/);
  assert.match(csvText, /DAY-A/);
  assert.match(csvText, /EVE-B/);
  assert.doesNotMatch(csvText, /Ananya LeadOne/, 'Search query filter should exclude non-matching employees');

  const xlsExp = await req(`/api/rosters/export.xls?from=2026-07-06&to=2026-07-17&siteId=${site.id}&q=Meera`, 'GET', undefined, admin);
  assert.equal(xlsExp.status, 200);
  assert.match(xlsExp.headers.get('content-type') || '', /application\/vnd\.ms-excel/i);
  const xlsText = await xlsExp.text();
  assert.match(xlsText, /<Workbook /);
  assert.match(xlsText, /Worksheet ss:Name="Shift Roster"/);
  assert.match(xlsText, /Worksheet ss:Name="Daily Coverage"/);
  assert.match(xlsText, /Meera Contributor/);

  // 7. Multi-document batch upload (2 documents in one request)
  const batchDocs = await json(req('/api/self/documents/batch', 'POST', {
    items: [
      { category: 'Aadhaar / National ID', title: 'Aadhaar Front', docNumber: '1234-5678-9012', fileName: 'aadhaar.jpg', mimeType: 'image/jpeg', fileData: TINY_JPEG },
      { category: 'Bank Proof', title: 'Cancelled Cheque', fileName: 'cheque.jpg', mimeType: 'image/jpeg', fileData: TINY_JPEG },
    ],
  }, l3Cookie));
  assert.equal(batchDocs.count, 2);
  assert.equal(batchDocs.ids.length, 2);

  // 8. Multi-item expense claim with server-calculated sum & per-item receipt download
  const multiExp = await json(req('/api/self/expenses', 'POST', {
    title: 'Pune Plant Audit Trip',
    description: 'Two-day client plant audit travel & meals',
    items: [
      { itemDate: '2026-06-04', category: 'Travel', merchant: 'Uber Intercity', amount: 2200, description: 'Airport & plant transfer', receiptName: 'cab.jpg', receiptMime: 'image/jpeg', receiptData: TINY_JPEG },
      { itemDate: '2026-06-05', category: 'Meals & Client', merchant: 'Mainland China', amount: 1550, description: 'Client working lunch' },
    ],
  }, l3Cookie));
  assert.equal(multiExp.amount, 3750);
  assert.equal(multiExp.itemCount, 2);

  const allAdminExp = await json(req('/api/expenses', 'GET', undefined, admin));
  const foundMulti = allAdminExp.find(x => x.id === multiExp.id);
  assert.ok(foundMulti);
  assert.equal(foundMulti.title, 'Pune Plant Audit Trip');
  assert.equal(foundMulti.itemCount, 2);
  assert.equal(foundMulti.items.length, 2);
  const firstItem = foundMulti.items[0];
  assert.equal(firstItem.hasReceipt, true);
  const itemReceipt = await json(req(`/api/expenses/${multiExp.id}/items/${firstItem.id}/receipt`, 'GET', undefined, admin));
  assert.equal(itemReceipt.fileName, 'cab.jpg');
});

