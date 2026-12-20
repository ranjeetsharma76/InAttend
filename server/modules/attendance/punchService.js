import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_TIME_ZONE } from '../../database.js';
import { evaluatePunchGeofence } from '../../field-kiosk.js';
import { sealedPeriodForPunch } from '../../sealed-time.js';
import { localPartsInZone, evaluateDailyAttendance, buildShiftWindowUtc } from '../../../shared/attendance/punchCalculator.js';
import { savePrivateSelfie } from './selfieStorage.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });

function hashCanonicalPayload(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function checkIdempotency(q, companyId, endpoint, idemKey, requestHash) {
  if (!idemKey) return null;
  const rows = await q(
    'SELECT response_status, response_json FROM api_idempotency_keys WHERE company_id=? AND endpoint=? AND idem_key=?',
    [companyId, endpoint, idemKey]
  ).catch(() => []);
  if (!rows.length) return null;
  const stored = JSON.parse(rows[0].response_json);
  if (stored._requestHash && stored._requestHash !== requestHash) {
    throw fail('Idempotency-Key conflict: request payload differs from original submission.', 409, { code: 'IDEMPOTENCY_CONFLICT' });
  }
  return {
    replayed: true,
    status: Number(rows[0].response_status),
    body: stored.body !== undefined ? stored.body : stored,
  };
}

export async function saveIdempotency(q, companyId, endpoint, idemKey, status, requestHash, body) {
  if (!idemKey) return;
  await q(
    'INSERT INTO api_idempotency_keys(id,company_id,endpoint,idem_key,response_status,response_json,created_at) VALUES(?,?,?,?,?,?,?)',
    [randomUUID(), companyId, endpoint, idemKey, status, JSON.stringify({ _requestHash: requestHash, body }), new Date().toISOString()]
  ).catch(() => {});
}

async function resolveEmployeeContext(q, companyId, employeeId, attendanceDate) {
  const empRows = await q('SELECT id, primary_device_id, device_bound_at, device_reset_count FROM employees WHERE id=? AND company_id=?', [employeeId, companyId]);
  const policyRows = await q('SELECT punch_mode, auto_break_minutes, break_threshold_minutes, geofence_max_accuracy_m FROM attendance_policies WHERE company_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1', [companyId, attendanceDate]);
  const siteRows = await q(
    `SELECT s.id, COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id AND z.company_id=s.company_id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1), s.time_zone) AS time_zone
     FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
     WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
     ORDER BY a.effective_from DESC LIMIT 1`,
    [attendanceDate, companyId, employeeId, attendanceDate, attendanceDate]
  );
  const shiftRows = await q(
    `SELECT r.shift_date, r.shift_start, r.shift_end, r.capture_start, r.capture_end, r.grace_minutes, r.break_minutes, r.half_day_minutes, r.min_present_minutes,
            m.punch_mode, m.auto_break_minutes, m.break_threshold_minutes, m.geofence_max_accuracy_m
     FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id
     WHERE r.company_id=? AND r.employee_id=? AND r.shift_date=? LIMIT 1`,
    [companyId, employeeId, attendanceDate]
  );
  const policy = policyRows[0] || {};
  const shift = shiftRows[0] || null;
  const timeZone = siteRows[0]?.time_zone || DEFAULT_TIME_ZONE;
  return {
    emp: empRows[0] || null,
    timeZone,
    shift,
    punchMode: shift?.punch_mode || policy.punch_mode || 'FIRST_LAST',
    autoBreakMinutes: Number(shift?.auto_break_minutes ?? policy.auto_break_minutes ?? 0),
    breakThresholdMinutes: Number(shift?.break_threshold_minutes ?? policy.break_threshold_minutes ?? 360),
    geofenceMaxAccuracyM: Number(shift?.geofence_max_accuracy_m ?? policy.geofence_max_accuracy_m ?? 100),
  };
}

export async function recordAttendancePunch({
  q,
  req,
  audit,
  employeeId,
  input,
  endpoint = '/api/self/punches',
  source = 'Web',
  captureMethod = 'WEB',
  beforeInsertHook = null,
}) {
  const companyId = req.user.company_id;
  const idemKey = String(req.get('idempotency-key') || '').trim().slice(0, 128);
  const requestHash = hashCanonicalPayload({
    employeeId,
    direction: input.direction,
    workMode: input.workMode || null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    accuracyM: input.accuracyM ?? null,
    deviceId: input.deviceId || null,
    isMockLocation: Boolean(input.isMockLocation),
    captureMethod,
    qrTokenNonce: input.qrTokenNonce || null,
  });

  const existingReplay = await checkIdempotency(q, companyId, endpoint, idemKey, requestHash);
  if (existingReplay) return existingReplay;

  if (beforeInsertHook) {
    await beforeInsertHook(q);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let occurredAt = nowIso;
  if (input.direction === 'OUT') {
    const winFrom = new Date(nowMs - 24 * 3600000).toISOString();
    const winTo = new Date(nowMs + 24 * 3600000).toISOString();
    const latest = await q(
      'SELECT occurred_at, direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<=? ORDER BY occurred_at DESC, id DESC LIMIT 1',
      [companyId, employeeId, winFrom, winTo]
    );
    if (latest.length && latest[0].direction === 'IN') {
      const latestMs = Date.parse(latest[0].occurred_at);
      if (Number.isFinite(latestMs) && latestMs >= nowMs) occurredAt = new Date(latestMs + 1000).toISOString();
    }
  }

  const sealedPeriod = await sealedPeriodForPunch(q, companyId, employeeId, occurredAt);
  if (sealedPeriod) {
    throw fail(`Period ${sealedPeriod} is sealed; new punches cannot be recorded against it.`, 409, { code: 'PERIOD_SEALED' });
  }

  const approxDate = localPartsInZone(occurredAt, DEFAULT_TIME_ZONE).date;
  const ctx = await resolveEmployeeContext(q, companyId, employeeId, approxDate);
  const attendanceDate = localPartsInZone(occurredAt, ctx.timeZone).date;

  const geo = await evaluatePunchGeofence(
    q,
    companyId,
    employeeId,
    input.workMode,
    { latitude: input.latitude, longitude: input.longitude, accuracyM: input.accuracyM },
    input.selfieData
  );

  const reviewFlags = [];
  if (input.isMockLocation) reviewFlags.push('MOCK_LOCATION');
  const accuracyVal = input.accuracyM !== undefined && input.accuracyM !== null ? Math.round(Number(input.accuracyM)) : null;
  if (accuracyVal !== null && accuracyVal > ctx.geofenceMaxAccuracyM) {
    reviewFlags.push('LOW_GPS_ACCURACY');
  }
  let outsideGeofenceM = null;
  if (geo.geofenceStatus === 'outside' && geo.distanceM !== null) {
    reviewFlags.push('OUTSIDE_GEOFENCE');
    outsideGeofenceM = geo.distanceM;
  }

  const deviceId = input.deviceId ? String(input.deviceId).trim().slice(0, 128) : null;
  let deviceBoundNow = false;
  if (deviceId && ctx.emp) {
    if (!ctx.emp.primary_device_id) {
      await q(
        'UPDATE employees SET primary_device_id=?, device_bound_at=? WHERE id=? AND company_id=?',
        [deviceId, nowIso, employeeId, companyId]
      );
      deviceBoundNow = true;
    } else if (ctx.emp.primary_device_id !== deviceId) {
      reviewFlags.push('DEVICE_MISMATCH');
    }
  }

  const punchId = randomUUID();
  let selfieObjectKey = null;
  if (geo.selfieData) {
    selfieObjectKey = await savePrivateSelfie({
      companyId,
      punchId,
      selfieData: geo.selfieData,
      occurredAt,
    });
  }

  const reviewStatus = reviewFlags.length ? 'REVIEW_PENDING' : 'NONE';
  await q(
    `INSERT INTO punches(
      id,company_id,employee_id,occurred_at,attendance_date,direction,source,capture_method,created_at,
      work_mode,latitude,longitude,accuracy_m,gps_accuracy_m,outside_geofence_m,device_id,is_mock_location,
      geofence_status,distance_m,selfie_data,selfie_object_key,review_status,review_flags_json,location_note,row_version
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      punchId, companyId, employeeId, occurredAt, attendanceDate, input.direction, source, captureMethod, nowIso,
      input.workMode || null, geo.latitude, geo.longitude, geo.accuracyM, accuracyVal, outsideGeofenceM, deviceId,
      input.isMockLocation ? 1 : 0, geo.geofenceStatus, geo.distanceM, null, selfieObjectKey, reviewStatus,
      reviewFlags.length ? JSON.stringify(reviewFlags) : null, input.locationNote || null, 1,
    ]
  );

  await audit(q, req.user, captureMethod === 'ROTATING_QR' ? 'punch.qr_kiosk_recorded' : 'punch.self_recorded', punchId);

  const dayPunches = await q(
    'SELECT id, occurred_at, direction, review_status FROM punches WHERE company_id=? AND employee_id=? AND attendance_date=? ORDER BY occurred_at, id',
    [companyId, employeeId, attendanceDate]
  );
  const shiftWin = ctx.shift
    ? {
      shiftStartUtc: ctx.shift.shift_start,
      shiftEndUtc: ctx.shift.shift_end,
      captureStartUtc: ctx.shift.capture_start,
      captureEndUtc: ctx.shift.capture_end,
    }
    : buildShiftWindowUtc({ attendanceDate, timeZone: ctx.timeZone });

  const dailySummary = evaluateDailyAttendance({
    punchMode: ctx.punchMode,
    punches: dayPunches,
    shift: shiftWin,
    autoBreakMinutes: ctx.autoBreakMinutes,
    breakThresholdMinutes: ctx.breakThresholdMinutes,
    halfDayMinutes: Number(ctx.shift?.half_day_minutes ?? 240),
    minPresentMinutes: Number(ctx.shift?.min_present_minutes ?? 420),
    graceMinutes: Number(ctx.shift?.grace_minutes ?? 10),
    timeZone: ctx.timeZone,
  });

  const body = {
    id: punchId,
    occurredAt,
    attendanceDate,
    captureMethod,
    geofenceStatus: geo.geofenceStatus,
    distanceM: geo.distanceM,
    hasSelfie: Boolean(selfieObjectKey),
    reviewStatus,
    reviewFlags,
    deviceBoundNow,
    dailySummary,
  };

  await saveIdempotency(q, companyId, endpoint, idemKey, 201, requestHash, body);
  return { replayed: false, status: 201, body };
}
