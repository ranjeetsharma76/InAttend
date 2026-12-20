import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];
const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

test('Enterprise Wave 2: Notifications, Night Shift Allowance Payroll, Multi-Level Workflows & SLAs, IT Assets + F&F Clearance, Offline Punch Sync & Field Trail', async t => {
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
    return r.json();
  };

  // Bootstrap company & admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'InAttend Enterprise Ltd',
    username: 'admin',
    displayName: 'Kavita Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'admin', password: 'StrongPassword#1' }));

  // Enable full payroll mode and license optional MOD_ASSETS add-on
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Enable full enterprise payroll' }, admin)).status, 204);
  const meInfo = await json(req('/api/me', 'GET', undefined, admin));
  await json(req(`/api/platform/tenants/${meInfo.company.id}/entitlements`, 'PUT', { entitlements: { MOD_ASSETS: true }, reason: 'License IT Assets add-on' }, admin));
  assert.equal((await req('/api/org/features', 'PUT', { modules: { assets: true }, reason: 'Turn on IT Assets add-on' }, admin)).status, 204);

  // Create site
  const site = await json(req('/api/org/sites', 'POST', {
    code: 'PUN-01',
    name: 'Pune Plant',
    city: 'Pune',
    timeZone: 'Asia/Kolkata',
    latitude: 18.5204,
    longitude: 73.8567,
    geofenceRadiusM: 500,
  }, admin));

  // Configure weekly offs (Sun=0, Sat=6) & create a tracked paid leave type
  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, admin)).status, 204);
  const existingTypes = await json(req('/api/leave/types', 'GET', undefined, admin));
  let paidLeaveType = existingTypes.find(lt => lt.paid && lt.tracks_balance);
  if (!paidLeaveType) {
    paidLeaveType = await json(req('/api/leave/types', 'POST', {
      code: 'EL',
      name: 'Earned Leave',
      paid: true,
      tracksBalance: true,
      accrualPerMonth: 1.5,
      annualCap: 24,
    }, admin));
  }

  // Create Manager + Employee + Exiting Employee
  const mgrEmp = await json(req('/api/employees', 'POST', {
    firstName: 'Rajesh', lastName: 'Manager', email: 'rajesh@inattend.in', hireDate: '2025-01-01', siteId: site.id,
  }, admin));
  const emp = await json(req('/api/employees', 'POST', {
    firstName: 'Neha', lastName: 'FieldOps', email: 'neha@inattend.in', hireDate: '2025-02-01', siteId: site.id,
  }, admin));
  const exitEmp = await json(req('/api/employees', 'POST', {
    firstName: 'Siddharth', lastName: 'Exiting', email: 'sid@inattend.in', hireDate: '2024-06-01', siteId: site.id,
  }, admin));

  // =========================================================================
  // 1. REAL NOTIFICATIONS (Slack / WhatsApp SSRF guard + onboarding_welcome)
  // =========================================================================
  const ssrfBad = await req('/api/alerts/channels', 'POST', {
    name: 'Localhost Bad Slack',
    kind: 'slack',
    url: 'http://127.0.0.1:8080/hook',
  }, admin);
  assert.equal(ssrfBad.status, 400, 'Private IP Slack webhook must be blocked by SSRF guard');

  const ssrfWaBad = await req('/api/alerts/channels', 'POST', {
    name: 'Metadata Bad WhatsApp',
    kind: 'whatsapp',
    url: 'http://169.254.169.254/latest/meta-data',
  }, admin);
  assert.equal(ssrfWaBad.status, 400, 'Metadata IP WhatsApp webhook must be blocked by SSRF guard');

  // Create valid Slack & WhatsApp channels and verify rule registration
  const slackCh = await json(req('/api/alerts/channels', 'POST', {
    name: 'HR Ops Slack',
    kind: 'slack',
    url: 'https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXX',
  }, admin));
  assert.ok(slackCh.id);

  const waCh = await json(req('/api/alerts/channels', 'POST', {
    name: 'WhatsApp Alerts',
    kind: 'whatsapp',
    url: 'https://graph.facebook.com/v20.0/100000000/messages',
    phoneNumberId: '100000000',
    defaultRecipient: '+919876543210',
  }, admin));
  assert.ok(waCh.id);

  // Register and modify a transactional rule & alert channel (including SSRF check on update)
  const txRule = await json(req('/api/alerts/rules', 'POST', {
    channelId: slackCh.id,
    eventType: 'onboarding_welcome',
    enabled: false,
  }, admin));
  assert.ok(txRule.id);

  // Modify channel name, label, and status -> succeeds; private IP URL on update -> 400
  const updCh = await json(req(`/api/alerts/channels/${slackCh.id}`, 'PUT', {
    name: 'HR Ops Slack (Primary)',
    kind: 'slack',
    url: 'https://hooks.slack.com/services/T11111111/B11111111/YYYYYYYYYYYYYYYY',
    channelLabel: '#hr-ops',
    status: 'Active',
  }, admin));
  assert.equal(updCh.name, 'HR Ops Slack (Primary)');
  assert.equal(updCh.config.channelLabel, '#hr-ops');

  const badUpdCh = await req(`/api/alerts/channels/${slackCh.id}`, 'PUT', {
    name: 'Bad SSRF Update',
    kind: 'slack',
    url: 'http://127.0.0.1:9000/internal',
  }, admin);
  assert.equal(badUpdCh.status, 400, 'Private IP update must be rejected by SSRF guard');

  // Modify alert rule target channel, eventType, threshold, recipients
  assert.equal((await req(`/api/alerts/rules/${txRule.id}`, 'PATCH', {
    channelId: waCh.id,
    eventType: 'leave_decision',
    thresholdValue: 2,
    recipients: '+919876543210',
    enabled: false,
  }, admin)).status, 204);
  const rulesAfterUpd = await json(req('/api/alerts/rules', 'GET', undefined, admin));
  const updatedRule = rulesAfterUpd.find(r => r.id === txRule.id);
  assert.equal(updatedRule.channelId, waCh.id);
  assert.equal(updatedRule.eventType, 'leave_decision');
  assert.equal(updatedRule.thresholdValue, 2);

  // Create accounts & reporting lines (triggers onboarding_welcome — never contains plaintext password)
  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrEmp.id, username: 'rajesh.mgr', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: emp.id, username: 'neha.ops', password: 'SuperSecretPassword#9', role: 'employee' }, admin));
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: emp.id, managerEmployeeId: mgrEmp.id }, admin)).status, 204);

  const mgrCookie = cookie(await req('/api/login', 'POST', { username: 'rajesh.mgr', password: 'StrongPassword#2' }));
  const empCookie = cookie(await req('/api/login', 'POST', { username: 'neha.ops', password: 'SuperSecretPassword#9' }));

  // =========================================================================
  // 2. SHIFT & NIGHT ALLOWANCE AUTOMATION IN MONTHLY PAY RUNS
  // =========================================================================
  const nightMaster = await json(req('/api/shifts/masters', 'POST', {
    code: 'NIGHT-A',
    name: 'Night Operations Shift',
    startTime: '22:00',
    endTime: '06:00',
    overnight: true,
    breakMinutes: 30,
    graceMinutes: 15,
    halfDayMinutes: 240,
    minPresentMinutes: 420,
    captureBeforeMinutes: 60,
    captureAfterMinutes: 90,
    minRestHours: 11,
    shiftAllowance: 250,
    allowanceLabel: 'Night Shift Allowance',
    siteId: site.id,
  }, admin));
  assert.ok(nightMaster.id);

  const mastersList = await json(req('/api/shifts/masters', 'GET', undefined, admin));
  const savedNight = mastersList.find(m => m.id === nightMaster.id);
  assert.equal(Number(savedNight.shift_allowance), 250);
  assert.equal(savedNight.allowance_label, 'Night Shift Allowance');

  // Assign salary structures to emp and exitEmp using default template
  const templates = await json(req('/api/salary/templates', 'GET', undefined, admin));
  const tplId = templates[0]?.id;
  await json(req(`/api/salary/employees/${emp.id}`, 'POST', {
    templateId: tplId,
    effectiveFrom: '2025-01-01',
    annualCtc: 600000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    taxRegime: 'new',
    revisionReason: 'Initial package',
  }, admin));
  await json(req(`/api/salary/employees/${exitEmp.id}`, 'POST', {
    templateId: tplId,
    effectiveFrom: '2025-01-01',
    annualCtc: 480000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    taxRegime: 'new',
    revisionReason: 'Initial package',
  }, admin));

  // Publish 2 night shifts in 2026-12 for emp: Dec 10 (worked) and Dec 12 (unworked)
  await json(req('/api/rosters/from-master', 'POST', {
    employeeId: emp.id,
    shiftMasterId: nightMaster.id,
    dates: ['2026-12-10', '2026-12-12'],
    status: 'Published',
  }, admin));

  // Record verified IN & OUT punch for Dec 10 night shift (22:00 IST = 16:30Z)
  await json(req('/api/punches', 'POST', {
    employeeId: emp.id,
    direction: 'IN',
    occurredAt: '2026-12-10T16:25:00.000Z',
    workMode: 'Site',
    reason: 'Verified night shift start',
  }, admin));
  await json(req('/api/punches', 'POST', {
    employeeId: emp.id,
    direction: 'OUT',
    occurredAt: '2026-12-11T00:35:00.000Z',
    workMode: 'Site',
    reason: 'Verified night shift end',
  }, admin));

  // Generate Monthly Pay Run for 2026-12
  const run = await json(req('/api/payroll-runs', 'POST', { period: '2026-12', payDate: '2026-12-31' }, admin));
  const runDetail = await json(req(`/api/payroll-runs/${run.id}`, 'GET', undefined, admin));
  const empSlip = runDetail.payslips.find(p => p.employeeId === emp.id);
  assert.ok(empSlip, 'Employee payslip must exist in 2026-12 pay run');
  assert.equal(Number(empSlip.shiftAllowanceDays), 1, 'Only 1 of 2 rostered night shifts had a verified IN punch');
  assert.equal(Number(empSlip.shiftAllowancePay), 250, 'Shift allowance must equal 1 * ₹250');

  const slipDoc = await json(req(`/api/payroll-runs/${run.id}/payslips/${empSlip.id}`, 'GET', undefined, admin));
  const shiftLine = slipDoc.earnings.find(e => e.code === 'SHFT_ALW');
  assert.ok(shiftLine, 'Payslip document must include SHFT_ALW earning line');
  assert.equal(Number(shiftLine.amount), 250);

  // =========================================================================
  // 3. MULTI-LEVEL L1 -> L2 APPROVAL WORKFLOWS & 48H ESCALATION SLA
  // =========================================================================
  const wfRulesRes = await json(req('/api/workflows/rules', 'GET', undefined, admin));
  assert.equal(wfRulesRes.rules.length, 3);
  const expRule = wfRulesRes.rules.find(r => r.domain === 'expense');
  assert.equal(Number(expRule.thresholdValue), 10000);

  // Submit high-value expense claim (₹14,500 >= ₹10,000 -> requires L2)
  const highExp = await json(req('/api/self/expenses', 'POST', {
    title: 'Client Audit Travel — Mumbai',
    items: [
      { itemDate: '2026-12-08', category: 'Travel', merchant: 'IndiGo Airlines', amount: 9500, description: 'Return flight' },
      { itemDate: '2026-12-08', category: 'Lodging', merchant: 'Taj Lands End', amount: 5000, description: '1 night stay' },
    ],
  }, empCookie));
  assert.ok(highExp.id);

  // L1 Manager approves -> must move to 'L1 Approved', NOT final 'Approved'
  assert.equal((await req(`/api/team/expenses/${highExp.id}/decision`, 'POST', {
    decision: 'Approved',
    note: 'L1 Manager verified flight and hotel receipts',
  }, mgrCookie)).status, 204);

  // Verify it appears in unified L2 queue with status 'L1 Approved'
  const pendingL2 = await json(req('/api/workflows/pending-l2', 'GET', undefined, admin));
  assert.ok(pendingL2.expenses.some(item => item.id === highExp.id && item.status === 'L1 Approved'), 'High-value expense must pause at L1 Approved awaiting L2 Finance/HR');

  // L2 Finance / HR finalizes approval
  assert.equal((await req(`/api/expenses/${highExp.id}/decision`, 'POST', {
    decision: 'Approved',
    note: 'Finance L2 approved for payroll disbursement',
  }, admin)).status, 204);
  const allExpenses = await json(req('/api/expenses', 'GET', undefined, admin));
  assert.equal(allExpenses.find(x => x.id === highExp.id).status, 'Approved');

  // Seed 20 days leave balance for emp and test Long Leave (>5 working days) L1 -> L2 flow
  assert.equal((await req('/api/leave/balances/credit', 'POST', {
    employeeId: emp.id,
    leaveTypeId: paidLeaveType.id,
    days: 20,
    reason: 'Opening balance for workflow test',
  }, admin)).status, 204);

  // 2026-12-14 (Mon) to 2026-12-22 (Tue) = 7 working days (>5 day threshold)
  const longLeave = await json(req('/api/self/leave', 'POST', {
    leaveTypeId: paidLeaveType.id,
    from: '2026-12-14',
    to: '2026-12-22',
    reason: 'Family wedding out of state',
  }, empCookie));
  assert.ok(longLeave.id);
  assert.equal(longLeave.requiresL2, true);

  // L1 Manager approves long leave -> status must become 'L1 Approved' and balance must NOT be debited yet
  assert.equal((await req(`/api/team/leave/${longLeave.id}/decision`, 'POST', {
    decision: 'Approved',
    reason: 'Handover complete, forwarding to HR L2',
  }, mgrCookie)).status, 204);
  const myLeavesMid = await json(req('/api/self/leave', 'GET', undefined, empCookie));
  assert.equal(myLeavesMid.find(x => x.id === longLeave.id).status, 'L1 Approved');

  const balMid = await json(req('/api/self/leave-balance', 'GET', undefined, empCookie));
  const midType = balMid.types.find(x => x.id === paidLeaveType.id);
  assert.equal(Number(midType.balance), 20, 'Leave balance must NOT be debited until L2 HR final approval');

  // L2 HR approves -> status becomes 'Approved' and balance debits 7 days
  assert.equal((await req(`/api/leave/requests/${longLeave.id}/decision`, 'POST', {
    decision: 'Approved',
    reason: 'HR L2 final approval granted',
  }, admin)).status, 204);
  const myLeavesAfter = await json(req('/api/self/leave', 'GET', undefined, empCookie));
  assert.equal(myLeavesAfter.find(x => x.id === longLeave.id).status, 'Approved');

  const balAfter = await json(req('/api/self/leave-balance', 'GET', undefined, empCookie));
  const afterType = balAfter.types.find(x => x.id === paidLeaveType.id);
  assert.equal(Number(afterType.balance), 13, 'Leave balance must debit 7 working days upon L2 approval');

  // Test 48h SLA auto-escalation
  const staleExp = await json(req('/api/self/expenses', 'POST', {
    title: 'Overdue Client Cab',
    items: [{ itemDate: '2026-12-01', category: 'Travel', merchant: 'Uber', amount: 1200, description: 'Airport cab' }],
  }, empCookie));
  const past60h = new Date(Date.now() - 60 * 3600 * 1000).toISOString();
  await db.query('UPDATE expense_claims SET created_at=? WHERE id=?', [past60h, staleExp.id]);

  const escResult = await json(req('/api/workflows/escalate', 'POST', {}, admin));
  assert.ok(escResult.totalEscalated >= 1, 'Stale expense older than 48h SLA must be escalated');

  // =========================================================================
  // 4. IT & PHYSICAL ASSET TRACKING + F&F EXIT CLEARANCE GATE
  // =========================================================================
  const laptop = await json(req('/api/assets', 'POST', {
    assetTag: 'LAP-2026-009',
    category: 'Laptop',
    name: 'MacBook Pro 14 M3',
    serialNumber: 'C02XYZ9988',
    purchaseValue: 185000,
    notes: 'Mint condition',
  }, admin));
  assert.ok(laptop.id);

  // Assign laptop to exiting employee
  assert.equal((await req(`/api/assets/${laptop.id}/assign`, 'POST', {
    employeeId: exitEmp.id,
    note: 'Issued with charger and sleeve',
  }, admin)).status, 204);

  // Verify self-service asset view for emp after assigning an ID card
  const badge = await json(req('/api/assets', 'POST', {
    assetTag: 'ID-2026-042',
    category: 'ID Card',
    name: 'RFID Site Access Card',
    purchaseValue: 500,
  }, admin));
  assert.equal((await req(`/api/assets/${badge.id}/assign`, 'POST', { employeeId: emp.id }, admin)).status, 204);
  const myAssets = await json(req('/api/self/assets', 'GET', undefined, empCookie));
  assert.equal(myAssets.length, 1);
  assert.equal(myAssets[0].asset_tag, 'ID-2026-042');

  // Calculate F&F for exiting employee -> pending_asset_count must be 1
  const fnfCalc = await json(req('/api/payroll/fnf/calculate', 'POST', {
    employeeId: exitEmp.id,
    separationDate: '2026-12-20',
    workedDays: 20,
    calendarDays: 31,
    leaveEncashmentDays: 5,
    gratuityAmount: 0,
    bonusAmount: 0,
    noticeRecoveryDays: 0,
    otherDeductions: 0,
    notes: 'Standard resignation',
  }, admin));
  assert.ok(fnfCalc.id);

  const fnfList = await json(req('/api/payroll/fnf', 'GET', undefined, admin));
  const fnfRow = fnfList.items.find(x => x.id === fnfCalc.id);
  assert.equal(Number(fnfRow.pending_asset_count), 1);

  // Attempt to approve F&F while laptop is unreturned -> MUST fail with 409 Conflict
  const blockedFnf = await req(`/api/payroll/fnf/${fnfCalc.id}/approve`, 'POST', {}, admin);
  assert.equal(blockedFnf.status, 409, 'F&F approval must be blocked (409) when employee holds unreturned company assets');

  // Return the laptop -> F&F approval now succeeds!
  assert.equal((await req(`/api/assets/${laptop.id}/return`, 'POST', {
    returnCondition: 'Good',
    nextStatus: 'Available',
    note: 'Returned clean to IT desk',
  }, admin)).status, 204);
  const approvedFnf = await json(req(`/api/payroll/fnf/${fnfCalc.id}/approve`, 'POST', {}, admin));
  assert.equal(approvedFnf.status, 'Approved');

  // Also test audited recoveryOverrideNote when an unreturned asset exists
  const fnfOverrideCalc = await json(req('/api/payroll/fnf/calculate', 'POST', {
    employeeId: emp.id,
    separationDate: '2026-12-28',
    workedDays: 28,
    calendarDays: 31,
    leaveEncashmentDays: 0,
    otherDeductions: 500,
    notes: 'Lost RFID card recovered in other deductions',
  }, admin));
  const overrideRes = await json(req(`/api/payroll/fnf/${fnfOverrideCalc.id}/approve`, 'POST', {
    recoveryOverrideNote: 'RFID badge cost ₹500 deducted under F&F other deductions',
  }, admin));
  assert.equal(overrideRes.status, 'Approved');
  const auditRows = await db.query("SELECT action FROM audit_events WHERE action='payroll.fnf_asset_override' AND target_id=?", [fnfOverrideCalc.id]);
  assert.equal(auditRows.length, 1, 'Asset override approval must record payroll.fnf_asset_override audit event');

  // =========================================================================
  // 5. OFFLINE PWA PUNCH QUEUE SYNC (IDEMPOTENT) & FIELD CHECK-IN TRAIL
  // =========================================================================
  const offlineBatch = {
    punches: [
      {
        clientEventId: 'off-test-in-001',
        direction: 'IN',
        occurredAt: '2026-12-11T04:00:00.000Z',
        workMode: 'Duty',
        latitude: 18.5205,
        longitude: 73.8568,
        accuracyM: 18,
        selfieData: TINY_JPEG,
        locationNote: 'Client Plant Pune — Gate 2',
      },
      {
        clientEventId: 'off-test-out-002',
        direction: 'OUT',
        occurredAt: '2026-12-11T12:30:00.000Z',
        workMode: 'Duty',
        latitude: 18.5210,
        longitude: 73.8570,
        accuracyM: 22,
        locationNote: 'Client Plant Pune — Gate 2',
      },
    ],
  };

  const sync1 = await json(req('/api/self/punches/sync', 'POST', offlineBatch, empCookie));
  assert.equal(sync1.syncedCount, 2);
  assert.equal(sync1.duplicateCount, 0);
  assert.equal(sync1.rejectedCount, 0);

  // Re-sync identical batch -> must be 100% idempotent (0 synced, 2 duplicates)
  const sync2 = await json(req('/api/self/punches/sync', 'POST', offlineBatch, empCookie));
  assert.equal(sync2.syncedCount, 0);
  assert.equal(sync2.duplicateCount, 2);

  // Self Field Check-In Trail returns both synced field punches with GPS, offline flag & note
  const myTrail = await json(req('/api/self/field-trail?from=2026-12-01&to=2026-12-31', 'GET', undefined, empCookie));
  assert.ok(myTrail.length >= 2);
  const inTrail = myTrail.find(x => x.location_note === 'Client Plant Pune — Gate 2' && x.direction === 'IN');
  assert.ok(inTrail, 'Field trail must contain synced IN punch with location_note');
  assert.equal(Number(inTrail.offline_queued), 1);
  assert.equal(Number(inTrail.has_selfie), 1);
  assert.ok(Math.abs(Number(inTrail.latitude) - 18.5205) < 0.0001);
  assert.ok(Math.abs(Number(inTrail.longitude) - 73.8568) < 0.0001);

  // Manager Team Field Trail returns reportee's field punches
  const teamTrail = await json(req('/api/team/field-trail?date=2026-12-11', 'GET', undefined, mgrCookie));
  assert.ok(teamTrail.items.some(x => x.employee_id === emp.id && x.location_note === 'Client Plant Pune — Gate 2'));

  // =========================================================================
  // 6. LIVE SMTP SSRF GUARD, STATUS TOGGLE, REPLAY & POST-HIRE NOTIFICATIONS
  // =========================================================================
  const smtpSsrfCh = await req('/api/alerts/channels', 'POST', {
    name: 'Localhost SMTP',
    kind: 'email',
    host: '127.0.0.1',
    port: 587,
    from: 'noreply@inattend.in',
  }, admin);
  assert.equal(smtpSsrfCh.status, 400, 'Loopback SMTP host must be blocked by SSRF guard');

  const smtpVerifyBad = await req('/api/alerts/verify-smtp', 'POST', {
    host: '169.254.169.254',
    port: 587,
  }, admin);
  assert.equal(smtpVerifyBad.status, 400, 'Metadata IP SMTP verify must be blocked by SSRF guard');

  // Pause & resume channel status
  const pausedCh = await json(req(`/api/alerts/channels/${slackCh.id}/status`, 'PATCH', { status: 'Paused' }, admin));
  assert.equal(pausedCh.status, 'Paused');
  const resumedCh = await json(req(`/api/alerts/channels/${slackCh.id}/status`, 'PATCH', { status: 'Active' }, admin));
  assert.equal(resumedCh.status, 'Active');

  // Set company HR contact email and enable onboarding_welcome on an email channel (log-only/no live SMTP host needed for safe verification)
  const companies = await json(req('/api/org/companies', 'GET', undefined, admin));
  assert.equal((await req(`/api/org/companies/${companies[0].id}`, 'PATCH', { contactEmail: 'hr-team@inattend.in' }, admin)).status, 204);

  const newHire = await json(req('/api/employees', 'POST', {
    firstName: 'Meera', lastName: 'Kulkarni', email: 'meera.k@inattend.in', hireDate: '2026-12-12', siteId: site.id,
  }, admin));
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: newHire.id, managerEmployeeId: mgrEmp.id }, admin)).status, 204);

  const rawTempPwd = 'UniqueOnboardPwd#987';
  const createdAcct = await json(req('/api/employee-accounts', 'POST', {
    employeeId: newHire.id,
    username: 'meera.kulkarni',
    password: rawTempPwd,
    role: 'employee',
    notifyHr: true,
    notifyManager: true,
    notifyEmployee: true,
  }, admin));
  assert.ok(createdAcct.id);
  assert.ok(createdAcct.notifiedRecipients.includes('hr-team@inattend.in'), 'HR contact email must be notified');
  assert.ok(createdAcct.notifiedRecipients.includes('rajesh@inattend.in'), 'Reporting manager email must be notified');
  assert.ok(createdAcct.notifiedRecipients.includes('meera.k@inattend.in'), 'Employee email must be notified');

  // Ensure plaintext password is never persisted in deliveries or audit logs
  const badDeliv = await db.query('SELECT id FROM alert_deliveries WHERE payload_summary LIKE ? OR detail LIKE ?', [`%${rawTempPwd}%`, `%${rawTempPwd}%`]);
  assert.equal(badDeliv.length, 0, 'Plaintext temporary password must never appear in alert_deliveries');

  // =========================================================================
  // 7. FULL ADD / MODIFY / DELETE COMPLETENESS ACROSS SETUP AREAS
  // =========================================================================
  // Organization Setup: Site & Master delete (409 when referenced, 204 when unused)
  const delUsedSite = await req(`/api/org/sites/${site.id}`, 'DELETE', undefined, admin);
  assert.equal(delUsedSite.status, 409, 'Referenced site must not be deleted');

  const tempSite = await json(req('/api/org/sites', 'POST', { code: 'TMP-DEL', name: 'Temporary Warehouse', timeZone: 'Asia/Kolkata' }, admin));
  assert.equal((await req(`/api/org/sites/${tempSite.id}`, 'DELETE', undefined, admin)).status, 204);

  const tempDept = await json(req('/api/org/masters', 'POST', { kind: 'department', code: 'TMPDEPT', name: 'Temp Department' }, admin));
  const childDept = await json(req('/api/org/masters', 'POST', { kind: 'department', code: 'TMPCHILD', name: 'Temp Sub-Dept', parentId: tempDept.id }, admin));
  assert.equal((await req(`/api/org/masters/${tempDept.id}`, 'DELETE', undefined, admin)).status, 409, 'Parent org master with children cannot be deleted');
  assert.equal((await req(`/api/org/masters/${childDept.id}`, 'DELETE', undefined, admin)).status, 204);
  assert.equal((await req(`/api/org/masters/${tempDept.id}`, 'DELETE', undefined, admin)).status, 204);

  // Leave Types: 409 when referenced, 204 when unused
  assert.equal((await req(`/api/leave/types/${paidLeaveType.id}`, 'DELETE', undefined, admin)).status, 409);
  const unusedLeave = await json(req('/api/leave/types', 'POST', { code: 'TMP-LV', name: 'Temp Leave', paid: true, tracksBalance: false }, admin));
  assert.equal((await req(`/api/leave/types/${unusedLeave.id}`, 'DELETE', undefined, admin)).status, 204);

  // Shift Masters: 409 when referenced by roster, 204 when unused
  assert.equal((await req(`/api/shifts/masters/${nightMaster.id}`, 'DELETE', undefined, admin)).status, 409);
  const unusedShift = await json(req('/api/shifts/masters', 'POST', {
    code: 'TMP-SH', name: 'Temp Shift', startTime: '10:00', endTime: '19:00',
    breakMinutes: 30, graceMinutes: 10, halfDayMinutes: 240, minPresentMinutes: 420,
    overnight: false, captureBeforeMinutes: 60, captureAfterMinutes: 60, minRestHours: 11,
  }, admin));
  assert.equal((await req(`/api/shifts/masters/${unusedShift.id}`, 'DELETE', undefined, admin)).status, 204);

  // Salary Components & Templates: delete unused custom component & unused template (and 409 when template is assigned)
  const customComp = await json(req('/api/salary/components', 'POST', {
    code: 'TMP_ALW', name: 'Temp Allowance', category: 'earning', calcType: 'fixed', defaultValue: 1000, taxable: true, prorateOnLop: true,
  }, admin));
  assert.equal((await req(`/api/salary/components/${customComp.id}`, 'DELETE', undefined, admin)).status, 204);
  const usedTpl = await json(req('/api/salary/templates', 'POST', {
    code: 'USED-TPL', name: 'Used Grade', pfApplicable: true, pfWageCeiling: 15000, esiApplicable: false, ptApplicable: true, otMultiplier: 1.5,
    components: [{ code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 50, prorateOnLop: true }, { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true }],
  }, admin));
  await json(req(`/api/salary/employees/${newHire.id}`, 'POST', {
    templateId: usedTpl.id, effectiveFrom: '2026-12-12', annualCtc: 540000, pfEnabled: true, pfCapped: true, esiEnabled: false, ptEnabled: true, taxRegime: 'new', revisionReason: 'Test template link',
  }, admin));
  assert.equal((await req(`/api/salary/templates/${usedTpl.id}`, 'DELETE', undefined, admin)).status, 409, 'Assigned salary template must not be deleted');
  const unusedTpl = await json(req('/api/salary/templates', 'POST', {
    code: 'TMP-TPL', name: 'Temp Grade', pfApplicable: true, pfWageCeiling: 15000, esiApplicable: false, ptApplicable: true, otMultiplier: 1.5,
    components: [{ code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 50, prorateOnLop: true }, { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true }],
  }, admin));
  assert.equal((await req(`/api/salary/templates/${unusedTpl.id}`, 'DELETE', undefined, admin)).status, 204);

  // IT & Physical Assets: Edit + Delete (409 when Assigned, 204 when Available)
  assert.equal((await req(`/api/assets/${badge.id}`, 'DELETE', undefined, admin)).status, 409, 'Assigned asset cannot be deleted');
  assert.equal((await req(`/api/assets/${laptop.id}`, 'PATCH', { name: 'MacBook Pro 14 M3 (Refurbished)', purchaseValue: 170000 }, admin)).status, 204);
  assert.equal((await req(`/api/assets/${laptop.id}`, 'DELETE', undefined, admin)).status, 204);
});
