import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { generateTotp, isIpAllowed, ipMatchesRule } from '../server/security-governance.js';
import { isSafeWebhookUrl } from '../server/analytics-alerts.js';
import { haversineMeters, evaluatePunchGeofence } from '../server/field-kiosk.js';
const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Phase 7 unit checks: Geofence distance, SSRF webhook guard, CIDR IP allowlist', () => {
  // Haversine sanity: same point is 0m, ~111m per 0.001 deg lat
  assert.equal(Math.round(haversineMeters(12.9716, 77.5946, 12.9716, 77.5946)), 0);
  const d = haversineMeters(12.9716, 77.5946, 12.9726, 77.5946);
  assert.ok(d > 100 && d < 120, `expected ~111m, got ${d}`);

  // SSRF webhook checks
  assert.equal(isSafeWebhookUrl('https://hooks.slack.com/services/T000/B000/XXXX'), true);
  assert.equal(isSafeWebhookUrl('http://hooks.slack.com/services/insecure'), false);
  assert.equal(isSafeWebhookUrl('https://127.0.0.1/hook'), false);
  assert.equal(isSafeWebhookUrl('https://localhost/hook'), false);
  assert.equal(isSafeWebhookUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeWebhookUrl('https://10.0.0.5/internal'), false);
  assert.equal(isSafeWebhookUrl('https://192.168.1.10/hook'), false);
  assert.equal(isSafeWebhookUrl('https://[::1]/hook'), false);
  assert.equal(isSafeWebhookUrl('https://metadata.google.internal/computeMetadata'), false);

  // CIDR / IP matching
  assert.equal(ipMatchesRule('203.0.113.45', '203.0.113.0/24'), true);
  assert.equal(ipMatchesRule('::ffff:203.0.113.45', '203.0.113.0/24'), true);
  assert.equal(ipMatchesRule('203.0.114.1', '203.0.113.0/24'), false);
  assert.equal(isIpAllowed('198.51.100.9', []), true);
  assert.equal(isIpAllowed('198.51.100.9', ['198.51.100.9']), true);
  assert.equal(isIpAllowed('198.51.100.10', ['198.51.100.9']), false);
});

test('strict site geofence does not require site coordinates for remote work modes', async () => {
  const site={id:'site',name:'Test site',latitude:12.9716,longitude:77.5946,geofence_radius_m:250,require_geofence:1,require_selfie:0};
  const q=async()=>[site];
  for(const mode of ['WFH','Duty','Field']){
    const result=await evaluatePunchGeofence(q,'company','employee',mode,undefined,null);
    assert.equal(result.geofenceStatus,'unchecked',mode);
  }
});

test('Phase 7 E2E: Geofence, Kiosk PIN, Statutory/Bank/F&F/Tax, Analytics, Alerts, TOTP 2FA, IP Allowlist & Delegation', async t => {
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

  // 1. Setup company & admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Apex Precision Works',
    username: 'admin.ops',
    displayName: 'Rajesh Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'admin.ops', password: 'StrongPassword#1' }));

  // Enable Full Payroll mode for statutory / F&F / bank advice tests
  const companyCfg = await req('/api/org/features', 'PUT', {
    leave: true,
    payrollMode: 'full',
    setupMode: 'advanced',
    reason: 'Enable full payroll for Phase 7 test',
  }, admin);
  assert.ok(companyCfg.ok, `company settings failed: ${companyCfg.status} ${await companyCfg.text()}`);

  // Configure geofence on main site
  const sites = await json(req('/api/org/sites', 'GET', undefined, admin));
  const siteId = sites[0].id;
  const patchSite = await req(`/api/org/sites/${siteId}`, 'PATCH', {
    latitude: 12.9716,
    longitude: 77.5946,
    geofenceRadiusM: 250,
    requireGeofence: true,
  }, admin);
  assert.ok(patchSite.ok);

  // Create Manager A, Manager B (delegate), and Employee C
  const empMgrA = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'EMP-101', displayName: 'Meera Manager', email: 'meera@apex.test', siteId,
  }, admin))).id;
  const empMgrB = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'EMP-102', displayName: 'Arjun Delegate', email: 'arjun@apex.test', siteId,
  }, admin))).id;
  const empWorker = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'EMP-103', displayName: 'Rahul Engineer', email: 'rahul@apex.test', siteId,
  }, admin))).id;

  await json(req('/api/employee-accounts', 'POST', { employeeId: empMgrA, username: 'meera.mgr', password: 'StrongPassword#1', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: empMgrB, username: 'arjun.mgr', password: 'StrongPassword#1', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: empWorker, username: 'rahul.emp', password: 'StrongPassword#1', role: 'employee' }, admin));

  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: empWorker, managerEmployeeId: empMgrA }, admin)).status, 204);

  const mgrA = cookie(await req('/api/login', 'POST', { username: 'meera.mgr', password: 'StrongPassword#1' }));
  const mgrB = cookie(await req('/api/login', 'POST', { username: 'arjun.mgr', password: 'StrongPassword#1' }));
  const worker = cookie(await req('/api/login', 'POST', { username: 'rahul.emp', password: 'StrongPassword#1' }));

  // 2. GPS Geofence enforcement
  const blockedGeo = await req('/api/self/punches', 'POST', {
    direction: 'IN', workMode: 'Site', latitude: 13.05, longitude: 77.65, accuracyM: 15,
  }, worker);
  assert.equal(blockedGeo.status, 403, 'Outside geofence must be blocked when requireGeofence is true');

  const blockedOffice = await req('/api/self/punches', 'POST', {
    direction: 'IN', workMode: 'Office', latitude: 13.05, longitude: 77.65, accuracyM: 15,
  }, worker);
  assert.equal(blockedOffice.status, 403, 'Office punches must also obey the strict geofence');

  const missingOffice = await req('/api/self/punches', 'POST', {
    direction: 'IN', workMode: 'Office',
  }, worker);
  assert.equal(missingOffice.status, 403, 'Office punches must provide a location when the geofence is strict');

  const okGeo = await json(req('/api/self/punches', 'POST', {
    direction: 'IN', workMode: 'Site', latitude: 12.9717, longitude: 77.5947, accuracyM: 10,
  }, worker));
  assert.equal(okGeo.geofenceStatus, 'inside');
  assert.ok(okGeo.distanceM <= 250);

  // 3. Site Kiosk PIN & punch
  assert.ok((await req('/api/self/kiosk-pin', 'POST', { pin: '4829' }, worker)).ok);
  const pinStatus = await json(req('/api/self/kiosk-pin', 'GET', undefined, worker));
  assert.equal(pinStatus.configured, true);
  assert.equal(pinStatus.pin, undefined);
  assert.equal(pinStatus.kiosk_pin_hash, undefined);

  const badPin = await req('/api/kiosk/punch', 'POST', {
    employeeNumber: 'EMP-103', pin: '0000', direction: 'OUT', siteId,
  }, admin);
  assert.equal(badPin.status, 401);

  const kioskBase = {employeeNumber:'EMP-103',pin:'4829',direction:'OUT',siteId};
  assert.equal((await req('/api/kiosk/punch','POST',kioskBase,admin)).status,403,'Strict kiosk requires its actual location');
  assert.equal((await req('/api/kiosk/punch','POST',{...kioskBase,latitude:13.05,longitude:77.65,accuracyM:15},admin)).status,403,'Outside kiosk must be blocked');

  const goodKiosk = await json(req('/api/kiosk/punch', 'POST', {
    ...kioskBase, latitude:12.9717, longitude:77.5947, accuracyM:10,
  }, admin));
  assert.equal(goodKiosk.direction, 'OUT');
  const kioskPunch=(await db.query('SELECT latitude,longitude,geofence_status,distance_m FROM punches WHERE id=?',[goodKiosk.id]))[0];
  assert.equal(kioskPunch.geofence_status,'inside');
  assert.equal(Number(kioskPunch.latitude),12.9717);
  assert.ok(kioskPunch.distance_m>0&&kioskPunch.distance_m<250);

  const queuedBase={siteId,employeeNumber:'EMP-103',pin:'4829',direction:'IN',occurredAt:new Date().toISOString()};
  const offline = await json(req('/api/kiosk/punch/sync','POST',{punches:[
    {...queuedBase,clientEventId:'gps-test-missing'},
    {...queuedBase,clientEventId:'gps-test-outside',latitude:13.05,longitude:77.65},
    {...queuedBase,clientEventId:'gps-test-inside',latitude:12.9717,longitude:77.5947,accuracyM:10},
  ]},admin));
  assert.equal(offline.rejectedCount,2);
  assert.equal(offline.syncedCount,1);
  const syncedPunch=(await db.query('SELECT latitude,geofence_status,distance_m FROM punches WHERE client_event_id=?',['gps-test-inside']))[0];
  assert.equal(syncedPunch.geofence_status,'inside');
  assert.equal(Number(syncedPunch.latitude),12.9717);
  const duplicate = await json(req('/api/kiosk/punch/sync','POST',{punches:[
    {...queuedBase,clientEventId:'gps-test-inside'},
  ]},admin));
  assert.equal(duplicate.duplicateCount,1,'Previously synced punches remain idempotent even without coordinates');

  // 4. Statutory Filings, Bank Advice, F&F Settlement & Tax Declarations
  const tpl = await json(req('/api/salary/templates', 'POST', {
    code: 'STD-CTC',
    name: 'Standard CTC',
    currency: 'INR',
    pfApplicable: true,
    esiApplicable: true,
    ptApplicable: true,
    otMultiplier: 1.5,
    components: [
      { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 40, prorateOnLop: true },
      { code: 'HRA', name: 'House Rent Allowance', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
      { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
    ],
  }, admin));
  await json(req(`/api/salary/employees/${empWorker}`, 'POST', {
    templateId: tpl.id,
    effectiveFrom: '2026-04-01',
    annualCtc: 1200000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: false,
    ptEnabled: true,
    taxRegime: 'new',
    bankName: 'HDFC Bank',
    bankAccountNo: '50100099887766',
    bankIfsc: 'HDFC0000123',
    panNumber: 'ABCDE1234F',
    uanNumber: '100900800700',
    revisionReason: 'Initial package',
  }, admin));

  const taxSubmitted = await json(req('/api/self/tax-declarations', 'POST', {
    financialYear: '2026-27',
    regime: 'old',
    sec80c: 150000,
    sec80d: 25000,
    hraAnnual: 120000,
    homeLoanInterest: 0,
    nps80ccd: 50000,
    otherExemptions: 0,
    proofReference: 'PPF + LIC + Rent receipts',
  }, worker));
  assert.equal(taxSubmitted.status, 'Submitted');

  const selfTax = await json(req('/api/self/tax-declarations', 'GET', undefined, worker));
  assert.ok(selfTax.comparison.oldRegime.annualTax >= 0);
  assert.ok(selfTax.comparison.newRegime.annualTax >= 0);

  const hrTaxList = await json(req('/api/payroll/tax-declarations', 'GET', undefined, admin));
  assert.equal(hrTaxList.length, 1);
  const taxReviewed = await json(req(`/api/payroll/tax-declarations/${hrTaxList[0].id}/review`, 'POST', {
    status: 'Approved', reviewNote: 'Proofs verified',
  }, admin));
  assert.equal(taxReviewed.status, 'Approved');

  for (const separationDate of ['2026-02-30','2025-12-31']) {
    const invalid = await req('/api/payroll/fnf/calculate', 'POST', {
      employeeId:empWorker, separationDate, workedDays:10
    },admin);
    assert.equal(invalid.status,400);
  }
  const fnf = await json(req('/api/payroll/fnf/calculate', 'POST', {
    employeeId: empWorker,
    separationDate: '2026-12-31',
    workedDays: 20,
    leaveEncashmentDays: 5,
    gratuityAmount: 25000,
    bonusAmount: 10000,
    noticeRecoveryDays: 0,
    otherDeductions: 0,
    notes: 'Relieving settlement',
  }, admin));
  assert.ok(fnf.id && fnf.netPayable > 0);
  const fnfApproved = await json(req(`/api/payroll/fnf/${fnf.id}/approve`, 'POST', {}, admin));
  assert.equal(fnfApproved.status, 'Approved');

  const period = '2026-12';
  const payRun = await json(req('/api/payroll-runs', 'POST', { period, payDate: '2026-12-31' }, admin));
  const statSummary = await json(req(`/api/payroll/statutory/summary?runId=${payRun.id}`, 'GET', undefined, admin));
  assert.ok(statSummary.runs.length >= 1);

  const epfResp = await req(`/api/payroll/runs/${payRun.id}/statutory/epf-ecr.txt`, 'GET', undefined, admin);
  assert.ok(epfResp.ok);
  const epfText = await epfResp.text();
  assert.ok(epfText.includes('#~#'), 'EPF ECR must use #~# delimiter');

  const bankDenied = await req(`/api/payroll/runs/${payRun.id}/bank-advice/hdfc.csv`, 'GET', undefined, worker);
  assert.equal(bankDenied.status, 403);
  const advice = `/api/payroll/runs/${payRun.id}/bank-advice/hdfc.csv`;
  assert.equal((await req(advice, 'GET', undefined, admin)).status, 409);
  assert.equal((await req(`/api/payroll-runs/${payRun.id}/bank-file.csv`, 'GET', undefined, worker)).status, 403);
  const preview = await req(`/api/payroll-runs/${payRun.id}/bank-file.csv`, 'GET', undefined, admin);
  assert.equal(preview.status, 200);
  assert.ok(!(await preview.text()).includes('50100099887766'));
  const approval = await req(`/api/payroll-runs/${payRun.id}/status`, 'POST',
    {status:'Approved', overrideReason:'Synthetic payroll export regression test'}, admin);
  assert.equal(approval.status,204);
  const bankOk = await req(advice, 'GET', undefined, admin);
  assert.ok(bankOk.ok);
  const bankCsv = await bankOk.text();
  assert.ok(bankCsv.includes('50100099887766'));

  // 5. Executive Analytics & Alerts (SSRF + Webhook Channel + Rules + Delivery Log)
  const analytics = await json(req('/api/analytics/workforce?days=30', 'GET', undefined, admin));
  assert.equal(analytics.kpis.activeHeadcount, 3);
  assert.ok(analytics.kpis.totalPunches >= 2);
  assert.equal(analytics.dailyTrend.length, 30);

  const ssrfBlocked = await req('/api/alerts/channels', 'POST', {
    name: 'Evil SSRF', kind: 'webhook', url: 'http://169.254.169.254/latest/meta-data',
  }, admin);
  assert.equal(ssrfBlocked.status, 400);

  const ch = await json(req('/api/alerts/channels', 'POST', {
    name: 'Ops Webhook', kind: 'webhook', url: 'https://example.com/inattend-hook', secret: 'super-secret-signing-key',
  }, admin));
  assert.equal(ch.config.hasSecret, true);
  assert.equal(ch.config.secret, undefined);

  const rule = await json(req('/api/alerts/rules', 'POST', {
    channelId: ch.id, eventType: 'pending_approvals_digest', thresholdValue: 99, enabled: true,
  }, admin));
  assert.ok(rule.id);

  const runCheck = await json(req('/api/alerts/run-check', 'POST', {}, admin));
  assert.equal(runCheck.evaluated, 1);
  assert.equal(runCheck.results[0].status, 'Skipped');

  const deliveries = await json(req('/api/alerts/deliveries', 'GET', undefined, admin));
  assert.equal(deliveries.length, 1);

  // 6. Manager Out-of-Office Approval Delegation
  await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, admin);
  const leaveReq = await json(req('/api/self/leave', 'POST', {
    from: '2026-12-22', to: '2026-12-23', reason: 'Family travel',
  }, worker));

  // Before delegation, Manager B cannot see Rahul's leave request
  const beforeDel = await json(req('/api/team/leave', 'GET', undefined, mgrB));
  assert.equal(beforeDel.some(x => x.id === leaveReq.id), false);

  // Manager A delegates approvals to Manager B for today
  const today = new Date().toISOString().slice(0, 10);
  const delCreated = await json(req('/api/team/delegations', 'POST', {
    delegateEmployeeId: empMgrB, startDate: today, endDate: today, reason: 'Out on annual leave',
  }, mgrA));
  assert.ok(delCreated.id);

  // Now Manager B sees and approves Rahul's leave request
  const afterDel = await json(req('/api/team/leave', 'GET', undefined, mgrB));
  assert.equal(afterDel.some(x => x.id === leaveReq.id), true);
  const approveDel = await req(`/api/team/leave/${leaveReq.id}/decision`, 'POST', {
    decision: 'Approved', reason: 'Approved as acting delegate',
  }, mgrB);
  assert.equal(approveDel.status, 204);

  // 7. Built-in RFC 6238 TOTP 2FA + One-time Recovery Codes + Company IP Allowlist
  const mfaSetup = await json(req('/api/self/mfa/setup', 'POST', {}, worker));
  assert.ok(mfaSetup.secret && mfaSetup.qrDataUrl.startsWith('data:image/png;base64,'));
  const liveCode = generateTotp(mfaSetup.secret);
  const mfaEnabled = await json(req('/api/self/mfa/enable', 'POST', { code: liveCode }, worker));
  assert.equal(mfaEnabled.enabled, true);
  assert.equal(mfaEnabled.recoveryCodes.length, 8);

  // Login without TOTP returns mfaRequired with NO cookie
  const step1 = await req('/api/login', 'POST', { username: 'rahul.emp', password: 'StrongPassword#1' });
  assert.equal(step1.status, 200);
  assert.equal(step1.headers.get('set-cookie'), null);
  assert.equal((await step1.json()).mfaRequired, true);

  // Login with bad TOTP returns 401
  const badTotp = await req('/api/login', 'POST', { username: 'rahul.emp', password: 'StrongPassword#1', totpCode: '000000' });
  assert.equal(badTotp.status, 401);

  // Login with valid TOTP succeeds and issues cookie
  const goodTotp = await req('/api/login', 'POST', {
    username: 'rahul.emp', password: 'StrongPassword#1', totpCode: generateTotp(mfaSetup.secret),
  });
  assert.equal(goodTotp.status, 200);
  assert.ok(cookie(goodTotp).startsWith('inattend_session='));

  // Login with one-time recovery code succeeds once and fails on reuse
  const recCode = mfaEnabled.recoveryCodes[0];
  const recOk = await req('/api/login', 'POST', {
    username: 'rahul.emp', password: 'StrongPassword#1', totpCode: recCode,
  });
  assert.equal(recOk.status, 200);
  const recReuse = await req('/api/login', 'POST', {
    username: 'rahul.emp', password: 'StrongPassword#1', totpCode: recCode,
  });
  assert.equal(recReuse.status, 401);

  // Company IP allowlist enforcement: block loopback by allowing only 203.0.113.0/24
  assert.equal((await req('/api/security/policy', 'PUT', { requireAdminMfa: true, requireAllMfa: false }, admin)).status, 204);
  const ipRule = await json(req('/api/security/ip-allowlist', 'POST', {
    label: 'Office VPN', cidrOrIp: '203.0.113.0/24',
  }, admin));
  assert.ok(ipRule.id);

  // Requests from 127.0.0.1 are now blocked by allowlist
  const blockedMe = await req('/api/me', 'GET', undefined, worker);
  assert.equal(blockedMe.status, 403);
});
