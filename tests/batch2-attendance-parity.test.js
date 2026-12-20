import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { evaluateDailyAttendance, buildShiftWindowUtc, localPartsInZone } from '../shared/attendance/punchCalculator.js';
import { mintRotatingQrToken } from '../server/modules/attendance/qrKioskRoutes.js';
import { signSelfieToken, verifySelfieToken } from '../server/modules/attendance/selfieStorage.js';
import { invalidateFlagsCache } from '../server/modules/flags/flagsCache.js';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function setupBatch2Env(t) {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const setupKey = 'Test-only-setup-key-123456789012345';
  const server = createApp(db, { setupKey }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(async () => {
    await new Promise(r => server.close(r));
    await db.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const password = 'Testing-Password-2026!';
  const req = (path, method = 'GET', body, cookie, headers = {}) =>
    fetch(base + path, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  const login = async username =>
    (await req('/api/login', 'POST', { username, password })).headers.get('set-cookie').split(';')[0];

  assert.equal(
    (await req('/api/setup', 'POST', { setupKey, companyName: 'Acme Parity', username: 'admin', displayName: 'HR Admin', password })).status,
    201
  );
  const adminCookie = await login('admin');
  const companyId = (await db.query("SELECT id FROM companies WHERE name='Acme Parity'"))[0].id;

  // Enable ALL module flags including MOD_QR_KIOSK for the test company (kept isolated for QR tests)
  const site1Res = await req('/api/org/sites', 'POST', {
    code: 'BLR-HQ', name: 'Bengaluru HQ', timeZone: 'Asia/Kolkata',
    latitude: 12.9716, longitude: 77.5946, geofenceRadiusM: 150, requireGeofence: false, requireSelfie: false,
  }, adminCookie);
  assert.equal(site1Res.status, 201);
  const site1Id = (await site1Res.json()).id;

  const site2Res = await req('/api/org/sites', 'POST', {
    code: 'MUM-BR', name: 'Mumbai Branch', timeZone: 'Asia/Kolkata',
    latitude: 19.076, longitude: 72.8777, geofenceRadiusM: 150, requireGeofence: false, requireSelfie: false,
  }, adminCookie);
  assert.equal(site2Res.status, 201);
  const site2Id = (await site2Res.json()).id;

  const mkEmp = async (name, role, siteId) => {
    const made = await req('/api/employees', 'POST', {
      employeeNumber: name.toUpperCase(),
      displayName: name,
      email: `${name}@acme.test`,
      siteId,
      effectiveFrom: '2024-01-01',
    }, adminCookie);
    assert.equal(made.status, 201);
    const id = (await made.json()).id;
    assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: id, username: name, password, role }, adminCookie)).status, 201);
    return id;
  };

  const bossId = await mkEmp('boss', 'manager', site1Id);
  const workerId = await mkEmp('worker', 'employee', site1Id);
  const peerId = await mkEmp('peer', 'employee', site2Id);
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: workerId, managerEmployeeId: bossId }, adminCookie)).status, 204);

  const workerCookie = await login('worker');
  const bossCookie = await login('boss');
  const peerCookie = await login('peer');

  return { db, req, base, adminCookie, bossCookie, workerCookie, peerCookie, companyId, site1Id, site2Id, bossId, workerId, peerId };
}

test('Punch calculator covers EVERY_PUNCH, FIRST_LAST, SINGLE_PUNCH, auto-break threshold, clamping >=0, and cross-midnight IST', () => {
  const shiftDay = buildShiftWindowUtc({ attendanceDate: '2026-05-10', startTime: '09:00', endTime: '18:00', overnight: false, timeZone: 'Asia/Kolkata' });

  // 1. EVERY_PUNCH even pairs + auto-break deduction >= threshold
  const even = evaluateDailyAttendance({
    punchMode: 'EVERY_PUNCH',
    shift: shiftDay,
    autoBreakMinutes: 30,
    breakThresholdMinutes: 360,
    punches: [
      { id: '1', occurred_at: '2026-05-10T03:30:00.000Z', direction: 'IN' },   // 09:00 IST
      { id: '2', occurred_at: '2026-05-10T07:30:00.000Z', direction: 'OUT' },  // 13:00 IST (240m)
      { id: '3', occurred_at: '2026-05-10T08:00:00.000Z', direction: 'IN' },   // 13:30 IST
      { id: '4', occurred_at: '2026-05-10T12:00:00.000Z', direction: 'OUT' },  // 17:30 IST (240m) => 480m >= 360 => -30m = 450m
    ],
  });
  assert.equal(even.grossWorkedMinutes, 480);
  assert.equal(even.autoBreakDeducted, 30);
  assert.equal(even.netWorkedMinutes, 450);
  assert.equal(even.reviewStatus, 'NONE');

  // 1b. EVERY_PUNCH odd unpaired punch => REVIEW_PENDING + MISSING_PAIR_PUNCH
  const odd = evaluateDailyAttendance({
    punchMode: 'EVERY_PUNCH',
    shift: shiftDay,
    punches: [{ id: '1', occurred_at: '2026-05-10T03:30:00.000Z', direction: 'IN' }],
  });
  assert.equal(odd.reviewStatus, 'REVIEW_PENDING');
  assert.ok(odd.reviewFlags.includes('MISSING_PAIR_PUNCH'));
  assert.equal(odd.netWorkedMinutes, 0);

  // 2. FIRST_LAST single punch vs multi-punch below break threshold
  const firstLastSingle = evaluateDailyAttendance({
    punchMode: 'FIRST_LAST',
    shift: shiftDay,
    punches: [{ id: '1', occurred_at: '2026-05-10T03:30:00.000Z', direction: 'IN' }],
  });
  assert.equal(firstLastSingle.status, 'HALF_DAY');
  assert.ok(firstLastSingle.reviewFlags.includes('MISSING_OUT'));

  const belowThreshold = evaluateDailyAttendance({
    punchMode: 'FIRST_LAST',
    shift: shiftDay,
    autoBreakMinutes: 30,
    breakThresholdMinutes: 360,
    punches: [
      { id: '1', occurred_at: '2026-05-10T03:30:00.000Z', direction: 'IN' },
      { id: '2', occurred_at: '2026-05-10T06:30:00.000Z', direction: 'OUT' }, // 180m < 360m
    ],
  });
  assert.equal(belowThreshold.autoBreakDeducted, 0);
  assert.equal(belowThreshold.netWorkedMinutes, 180);

  // 3. SINGLE_PUNCH credits full scheduled shift minutes & respects leave conflict + clamping >= 0
  const singleOk = evaluateDailyAttendance({
    punchMode: 'SINGLE_PUNCH',
    shift: shiftDay,
    autoBreakMinutes: 60,
    breakThresholdMinutes: 360,
    punches: [{ id: '1', occurred_at: '2026-05-10T03:35:00.000Z', direction: 'IN' }], // 09:05 IST
  });
  assert.equal(singleOk.status, 'PRESENT');
  assert.equal(singleOk.grossWorkedMinutes, 540);
  assert.equal(singleOk.netWorkedMinutes, 480);

  const singleLeave = evaluateDailyAttendance({
    punchMode: 'SINGLE_PUNCH',
    shift: shiftDay,
    onApprovedLeave: true,
    punches: [{ id: '1', occurred_at: '2026-05-10T03:35:00.000Z', direction: 'IN' }],
  });
  assert.equal(singleLeave.status, 'CONFLICT');
  assert.ok(singleLeave.reviewFlags.includes('LEAVE_CONFLICT'));
  assert.equal(singleLeave.netWorkedMinutes, 0);

  // 4. Auto-break larger than gross clamps strictly at >= 0
  const clamped = evaluateDailyAttendance({
    punchMode: 'FIRST_LAST',
    shift: shiftDay,
    autoBreakMinutes: 200,
    breakThresholdMinutes: 60,
    punches: [
      { id: '1', occurred_at: '2026-05-10T03:30:00.000Z', direction: 'IN' },
      { id: '2', occurred_at: '2026-05-10T05:00:00.000Z', direction: 'OUT' }, // 90m >= 60 -> 90-200 clamped to 0
    ],
  });
  assert.equal(clamped.netWorkedMinutes, 0);

  // 5. Cross-midnight shift in Asia/Kolkata (22:00 IST -> 06:00 IST +1d = 480m)
  const nightShift = buildShiftWindowUtc({ attendanceDate: '2026-05-10', startTime: '22:00', endTime: '06:00', overnight: true, timeZone: 'Asia/Kolkata' });
  const nightEval = evaluateDailyAttendance({
    punchMode: 'EVERY_PUNCH',
    shift: nightShift,
    punches: [
      { id: 'n1', occurred_at: '2026-05-10T16:30:00.000Z', direction: 'IN' },  // 22:00 IST on May 10
      { id: 'n2', occurred_at: '2026-05-11T00:30:00.000Z', direction: 'OUT' }, // 06:00 IST on May 11
    ],
  });
  assert.equal(nightEval.grossWorkedMinutes, 480);
  assert.equal(nightEval.status, 'PRESENT');
});

test('Anti-spoofing soft-flags, Idempotency-Key conflict, review row_version lock, HR device reset & Manager stripping, and signed selfie RBAC', async t => {
  const { db, req, adminCookie, bossCookie, workerCookie, peerCookie, companyId, site1Id, workerId, bossId } = await setupBatch2Env(t);

  // Insert policy requiring max GPS accuracy 50m so LOW_GPS_ACCURACY triggers cleanly
  await db.query(
    'INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,punch_mode,auto_break_minutes,break_threshold_minutes,geofence_max_accuracy_m,row_version,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [randomUUID(), companyId, '2024-01-01', 120, 'FIRST_LAST', 0, 360, 50, 1, 'Strict accuracy', new Date().toISOString(), 'test']
  );

  // 1st punch binds primary_device_id = dev-alpha and saves private disk selfie
  const idem1 = `idem-${randomUUID()}`;
  const r1 = await req('/api/self/punches', 'POST', {
    direction: 'IN',
    workMode: 'Site',
    deviceId: 'dev-alpha',
    latitude: 12.9716,
    longitude: 77.5946,
    accuracyM: 15,
    selfieData: TINY_PNG_DATA_URL,
  }, workerCookie, { 'Idempotency-Key': idem1 });
  assert.equal(r1.status, 201);
  const p1 = await r1.json();
  assert.equal(p1.reviewStatus, 'NONE');
  assert.equal(p1.hasSelfie, true);

  // Verify selfie saved to private object key, NOT in raw base64 DB column
  const dbP1 = (await db.query('SELECT selfie_object_key, selfie_data FROM punches WHERE id=?', [p1.id]))[0];
  assert.ok(dbP1.selfie_object_key && dbP1.selfie_object_key.includes(companyId));
  assert.equal(dbP1.selfie_data, null);

  // Legacy inline images and current private object keys are metadata-only in lists.
  const legacyPunch=randomUUID();
  await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at,selfie_data) VALUES(?,?,?,?,?,?,?,?)',
    [legacyPunch,companyId,workerId,'2020-01-01T00:00:00.000Z','IN','Manual','2020-01-01T00:00:00.000Z',TINY_PNG_DATA_URL]);
  const punchListResponse=await req('/api/punches','GET',undefined,adminCookie);
  assert.equal(punchListResponse.status,200);
  const punchList=await punchListResponse.json();
  for(const id of [p1.id,legacyPunch]){
    const row=punchList.find(item=>item.id===id);assert.ok(row);assert.equal(Number(row.has_selfie),1);
    assert.equal('selfie_data' in row,false);assert.equal('selfie_object_key' in row,false);
  }

  // Idempotency-Key exact replay returns identical body; different payload returns 409 IDEMPOTENCY_CONFLICT
  const r1Replay = await req('/api/self/punches', 'POST', {
    direction: 'IN',
    workMode: 'Site',
    deviceId: 'dev-alpha',
    latitude: 12.9716,
    longitude: 77.5946,
    accuracyM: 15,
    selfieData: TINY_PNG_DATA_URL,
  }, workerCookie, { 'Idempotency-Key': idem1 });
  assert.equal(r1Replay.status, 201);
  assert.equal((await r1Replay.json()).id, p1.id);

  const r1Conflict = await req('/api/self/punches', 'POST', {
    direction: 'OUT',
    workMode: 'Site',
    deviceId: 'dev-alpha',
  }, workerCookie, { 'Idempotency-Key': idem1 });
  assert.equal(r1Conflict.status, 409);

  // 2nd punch triggers DEVICE_MISMATCH + MOCK_LOCATION + LOW_GPS_ACCURACY + OUTSIDE_GEOFENCE
  const r2 = await req('/api/self/punches', 'POST', {
    direction: 'OUT',
    workMode: 'Site',
    deviceId: 'dev-beta',
    isMockLocation: true,
    latitude: 12.9900, // ~2 km away
    longitude: 77.6100,
    accuracyM: 250,
    selfieData: TINY_PNG_DATA_URL,
  }, workerCookie, { 'Idempotency-Key': `idem-${randomUUID()}` });
  assert.equal(r2.status, 201);
  const p2 = await r2.json();
  assert.equal(p2.reviewStatus, 'REVIEW_PENDING');
  assert.ok(p2.reviewFlags.includes('DEVICE_MISMATCH'));
  assert.ok(p2.reviewFlags.includes('MOCK_LOCATION'));
  assert.ok(p2.reviewFlags.includes('LOW_GPS_ACCURACY'));
  assert.ok(p2.reviewFlags.includes('OUTSIDE_GEOFENCE'));

  // Signed selfie RBAC: peer in another site/non-reporting blocked 403; boss & admin allowed; expired token blocked 403
  assert.equal((await req(`/api/attendance/punches/${p2.id}/selfie-url`, 'GET', undefined, peerCookie)).status, 403);
  const bossUrlRes = await req(`/api/attendance/punches/${p2.id}/selfie-url`, 'GET', undefined, bossCookie);
  assert.equal(bossUrlRes.status, 200);
  const { url: signedUrl } = await bossUrlRes.json();
  assert.equal((await req(signedUrl, 'GET', undefined, bossCookie)).status, 200);
  assert.equal((await req(signedUrl, 'GET', undefined, peerCookie)).status, 403);
  const expiredTok = signSelfieToken({ companyId, punchId: p2.id, objectKey: dbP1.selfie_object_key, nowSec: Math.floor(Date.now() / 1000) - 600 });
  assert.throws(() => verifySelfieToken(expiredTok.token), /expired/i);

  // Manager Workspace strictly strips deviceBinding from Employee 360° profile; HR Workspace reveals it
  const mgrProfile = await (await req(`/api/employees/${workerId}/profile-360?workspace=manager`, 'GET', undefined, bossCookie)).json();
  assert.equal(mgrProfile.deviceBinding, null);
  assert.equal(Object.hasOwn(mgrProfile, 'devices'), false);
  assert.doesNotMatch(JSON.stringify(mgrProfile), /"(?:biometric_code|device_id|device_reset_count|device_employee_code|primaryDeviceId)"/);
  const adminManagerProfile = await (await req(`/api/employees/${workerId}/profile-360?workspace=manager`, 'GET', undefined, adminCookie)).json();
  assert.equal(Object.hasOwn(adminManagerProfile, 'devices'), false);
  const managerDetail = await (await req(`/api/employees/${workerId}?workspace=manager`, 'GET', undefined, bossCookie)).json();
  assert.equal(Object.hasOwn(managerDetail.employee, 'biometric_code'), false);
  const mgrQueue = await (await req('/api/attendance/review-queue?status=ALL&workspace=manager', 'GET', undefined, bossCookie)).json();
  assert.ok(mgrQueue.length > 0);
  assert.ok(mgrQueue.every(row => !Object.hasOwn(row, 'device_id')));
  const hrProfile = await (await req(`/api/employees/${workerId}/profile-360?workspace=hr`, 'GET', undefined, adminCookie)).json();
  assert.equal(hrProfile.deviceBinding.primaryDeviceId, 'dev-alpha');
  assert.ok(Array.isArray(hrProfile.devices));

  // Review queue optimistic locking: stale rowVersion rejected 409; valid review increments rowVersion
  assert.equal(
    (await req(`/api/attendance/punches/${p2.id}/review`, 'POST', { decision: 'APPROVED', reason: 'Stale test', rowVersion: 99 }, bossCookie)).status,
    409
  );
  // Self-review blocked 403 even if employee had permission (worker cannot approve own)
  assert.equal(
    (await req(`/api/attendance/punches/${p2.id}/review`, 'POST', { decision: 'APPROVED', reason: 'Self', rowVersion: 1 }, workerCookie)).status,
    403
  );
  const revOk = await req(`/api/attendance/punches/${p2.id}/review`, 'POST', { decision: 'APPROVED', reason: 'Verified gate log', rowVersion: 1 }, bossCookie);
  assert.equal(revOk.status, 200);
  assert.equal((await revOk.json()).rowVersion, 2);

  // HR-only device reset clears primaryDeviceId & increments deviceResetCount (manager blocked 403)
  assert.equal((await req(`/api/employees/${workerId}/reset-device`, 'POST', { reason: 'Attempt by manager' }, bossCookie)).status, 403);
  const resetRes = await req(`/api/employees/${workerId}/reset-device`, 'POST', { reason: 'Phone replaced' }, adminCookie);
  assert.equal(resetRes.status, 200);
  const resetJson = await resetRes.json();
  assert.equal(resetJson.primaryDeviceId, null);
  assert.equal(resetJson.deviceResetCount, 1);

  void site1Id; void bossId;
});

test('MOD_QR_KIOSK gating, 45s expiry, anti-replay nonce 409, and cross-site/cross-tenant 403', async t => {
  const { db, req, adminCookie, workerCookie, peerCookie, companyId, site1Id, site2Id } = await setupBatch2Env(t);

  // 1. When MOD_QR_KIOSK is disabled (default false), routes fail closed with 403
  const disabledRes = await req(`/api/qr-kiosk/token?siteId=${site1Id}`, 'GET', undefined, adminCookie);
  assert.equal(disabledRes.status, 403);

  // Enable MOD_QR_KIOSK in tenant_module_flags (insert or update row)
  await db.query(
    'DELETE FROM tenant_module_flags WHERE tenant_id=? AND module_key=?',
    [companyId, 'MOD_QR_KIOSK']
  );
  await db.query(
    'INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?)',
    [`${companyId}:MOD_QR_KIOSK`, companyId, null, 'MOD_QR_KIOSK', 1, 1, 1, new Date().toISOString()]
  );
  invalidateFlagsCache(companyId);

  // Mint valid rotating token from station
  const tokRes = await req(`/api/qr-kiosk/token?siteId=${site1Id}`, 'GET', undefined, adminCookie);
  assert.equal(tokRes.status, 200);
  const { token } = await tokRes.json();

  // Cross-site employee (peer assigned to site2) rejected 403 QR_SITE_MISMATCH
  const wrongSite = await req('/api/qr-kiosk/scan', 'POST', { token, direction: 'IN', deviceId: 'dev-peer' }, peerCookie);
  assert.equal(wrongSite.status, 403);

  // Valid worker at site1 succeeds
  const okScan = await req('/api/qr-kiosk/scan', 'POST', { token, direction: 'IN', deviceId: 'dev-worker' }, workerCookie, { 'Idempotency-Key': `qr-${randomUUID()}` });
  assert.equal(okScan.status, 201);

  // Replay of same nonce with new Idempotency-Key fails with 409 QR_REPLAYED
  const replayScan = await req('/api/qr-kiosk/scan', 'POST', { token, direction: 'OUT', deviceId: 'dev-worker' }, workerCookie, { 'Idempotency-Key': `qr-${randomUUID()}` });
  assert.equal(replayScan.status, 409);

  // Expired token (>45s + 10s skew) fails with 400 QR_EXPIRED
  const expired = mintRotatingQrToken({ tenantId: companyId, siteId: site1Id, nowMs: Date.now() - 65000 }).token;
  assert.equal((await req('/api/qr-kiosk/scan', 'POST', { token: expired, direction: 'IN', deviceId: 'dev-worker' }, workerCookie)).status, 400);

  // Cross-tenant token fails with 403 QR_TENANT_MISMATCH
  const foreign = mintRotatingQrToken({ tenantId: randomUUID(), siteId: site1Id }).token;
  assert.equal((await req('/api/qr-kiosk/scan', 'POST', { token: foreign, direction: 'IN', deviceId: 'dev-worker' }, workerCookie)).status, 403);

  void site2Id;
});

test('Bulk shift future-date slicing preserves < effectiveFrom history and enforces 409 PERIOD_SEALED locks', async t => {
  const { db, req, adminCookie, bossCookie, workerCookie, companyId, site1Id, workerId } = await setupBatch2Env(t);
  const nowIso = new Date().toISOString();

  // Create active shift master
  const mRes = await req('/api/shifts/masters', 'POST', {
    code: 'GEN-A', name: 'General A', startTime: '09:00', endTime: '18:00',
    breakMinutes: 30, graceMinutes: 10, halfDayMinutes: 240, minPresentMinutes: 480, overnight: false,
  }, adminCookie);
  assert.equal(mRes.status, 201);
  const masterId = (await mRes.json()).id;

  // Seed historical shift roster before siteToday
  const siteToday = localPartsInZone(nowIso, 'Asia/Kolkata').date;
  const histDate = '2024-02-01';
  const histRosterId = randomUUID();
  await db.query(
    'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [histRosterId, companyId, workerId, histDate, `${histDate}T03:30:00.000Z`, `${histDate}T12:30:00.000Z`, `${histDate}T02:30:00.000Z`, `${histDate}T14:00:00.000Z`, 0, nowIso, 'test', 'Published']
  );

  // Preview + Commit bulk shift change starting siteToday
  const commitPayload = {
    effectiveFrom: siteToday,
    targetShiftId: masterId,
    weeklyOffDays: [0, 6],
    siteId: site1Id,
    employeeIds: [workerId],
    horizonDays: 7,
    reason: 'Q4 schedule rollout',
  };
  const prevRes = await req('/api/rosters/bulk-shift-change/preview', 'POST', commitPayload, adminCookie);
  assert.equal(prevRes.status, 200);
  const prev = await prevRes.json();
  assert.equal(prev.canCommit, true);
  assert.equal(prev.affectedCount, 1);

  const commitKey = `bulk-${randomUUID()}`;
  const commitRes = await req('/api/rosters/bulk-shift-change/commit', 'POST', commitPayload, adminCookie, { 'Idempotency-Key': commitKey });
  assert.equal(commitRes.status, 201);
  const committed = await commitRes.json();
  assert.ok(committed.rostersUpdated >= 5);

  // Historical roster (< effectiveFrom) MUST remain untouched
  const histCheck = await db.query('SELECT id FROM shift_rosters WHERE id=?', [histRosterId]);
  assert.equal(histCheck.length, 1);

  // employee_shift_assignments has active open-ended row at siteToday
  const assignCheck = await db.query('SELECT effective_from, effective_to, shift_master_id FROM employee_shift_assignments WHERE company_id=? AND employee_id=?', [companyId, workerId]);
  assert.equal(assignCheck.length, 1);
  assert.equal(assignCheck[0].effective_from, siteToday);
  assert.equal(assignCheck[0].effective_to, null);

  // Seed an active attendance_policy BEFORE sealing the current period
  const curPeriod = siteToday.slice(0, 7);
  const polId = randomUUID();
  await db.query(
    'INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,reason,row_version,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',
    [polId, companyId, `${curPeriod}-01`, 120, 'Cur policy', 1, nowIso, 'test']
  );

  // Now create a Sealed period for current month and verify 409 PERIOD_SEALED across policy edit, punch submit, and bulk shift commit
  const draftId = randomUUID();
  await db.query(
    'INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',
    [draftId, companyId, curPeriod, nowIso, 'test']
  );
  await db.query(
    'INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',
    [draftId, companyId, 'Sealed', nowIso, 'test']
  );

  // Sealed period blocks policy edit 409
  const polPatch = await req(`/api/attendance/policies/${polId}`, 'PATCH', { reason: 'Attempt sealed edit', rowVersion: 1 }, adminCookie);
  assert.equal(polPatch.status, 409);

  // Sealed period blocks new punch submission 409
  const sealedPunch = await req('/api/self/punches', 'POST', { direction: 'IN', workMode: 'Site', deviceId: 'dev-x' }, workerCookie, { 'Idempotency-Key': `p-${randomUUID()}` });
  assert.equal(sealedPunch.status, 409);

  // Sealed period blocks bulk shift commit 409
  const sealedCommit = await req('/api/rosters/bulk-shift-change/commit', 'POST', commitPayload, adminCookie, { 'Idempotency-Key': `bulk-${randomUUID()}` });
  assert.equal(sealedCommit.status, 409);

  void bossCookie;
});
