// Shared deterministic Attendance Punch & Auto-Break Engine (ESM + JS/TS compatible).
// Evaluates EVERY_PUNCH, FIRST_LAST, and SINGLE_PUNCH modes in site-local IANA timezones
// with cross-midnight shift handling and durations strictly clamped >= 0.

export const PUNCH_MODES = ['EVERY_PUNCH', 'FIRST_LAST', 'SINGLE_PUNCH'];

export function localPartsInZone(isoInstant, timeZone = 'Asia/Kolkata') {
  const dt = new Date(isoInstant);
  if (!Number.isFinite(dt.getTime())) throw new Error('Invalid instant for local timezone evaluation.');
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(dt).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const minutesOfDay = Number(p.hour) * 60 + Number(p.minute);
  return { date, hhmm: `${p.hour}:${p.minute}`, minutesOfDay };
}

export function zoneLocalToUtcIso(dateYmd, hhmm, timeZone = 'Asia/Kolkata') {
  const [y, m, d] = dateYmd.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const target = Date.UTC(y, m - 1, d, hh, mm, 0);
  let instant = target;
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (let i = 0; i < 4; i++) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(instant)).map(x => [x.type, Number(x.value)]));
    const delta = target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    instant += delta;
    if (delta === 0) break;
  }
  return new Date(instant).toISOString();
}

export function addDaysYmd(dateYmd, deltaDays) {
  const [y, m, d] = dateYmd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

export function buildShiftWindowUtc({
  attendanceDate,
  startTime = '09:00',
  endTime = '18:00',
  overnight = false,
  timeZone = 'Asia/Kolkata',
  captureBeforeMinutes = 60,
  captureAfterMinutes = 120,
}) {
  const isOvernight = Boolean(overnight) || endTime <= startTime;
  const endDate = isOvernight ? addDaysYmd(attendanceDate, 1) : attendanceDate;
  const shiftStartUtc = zoneLocalToUtcIso(attendanceDate, startTime, timeZone);
  const shiftEndUtc = zoneLocalToUtcIso(endDate, endTime, timeZone);
  const startMs = Date.parse(shiftStartUtc);
  const endMs = Date.parse(shiftEndUtc);
  const scheduledMinutes = Math.max(0, Math.floor((endMs - startMs) / 60000));
  const captureStartUtc = new Date(startMs - Math.max(0, Number(captureBeforeMinutes || 0)) * 60000).toISOString();
  const captureEndUtc = new Date(endMs + Math.max(0, Number(captureAfterMinutes || 0)) * 60000).toISOString();
  return {
    attendanceDate,
    timeZone,
    overnight: isOvernight,
    shiftStartUtc,
    shiftEndUtc,
    captureStartUtc,
    captureEndUtc,
    scheduledMinutes,
  };
}

export function evaluateDailyAttendance({
  punchMode = 'FIRST_LAST',
  punches = [],
  shift = null,
  autoBreakMinutes = 0,
  breakThresholdMinutes = 360,
  halfDayMinutes = 240,
  minPresentMinutes = 420,
  graceMinutes = 10,
  onApprovedLeave = false,
  isHoliday = false,
  isWeeklyOff = false,
  timeZone = 'Asia/Kolkata',
} = {}) {
  const mode = PUNCH_MODES.includes(punchMode) ? punchMode : 'FIRST_LAST';
  const validPunches = [...(punches || [])]
    .filter(p => p && p.review_status !== 'REJECTED' && p.reviewStatus !== 'REJECTED' && Number.isFinite(Date.parse(p.occurred_at || p.occurredAt)))
    .map(p => ({
      id: String(p.id || ''),
      occurredAt: new Date(p.occurred_at || p.occurredAt).toISOString(),
      direction: String(p.direction || 'IN').toUpperCase() === 'OUT' ? 'OUT' : 'IN',
      reviewFlags: Array.isArray(p.reviewFlags) ? p.reviewFlags : [],
    }))
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));

  const reviewFlags = [];
  const exceptions = [];
  let grossWorkedMinutes = 0;
  let reviewStatus = 'NONE';
  let status = 'ABSENT';
  let pairsCompleted = 0;

  const firstPunch = validPunches[0] || null;
  const lastPunch = validPunches.length ? validPunches[validPunches.length - 1] : null;
  const firstIn = validPunches.find(p => p.direction === 'IN') || firstPunch;

  const startMs = shift?.shiftStartUtc ? Date.parse(shift.shiftStartUtc) : null;
  const endMs = shift?.shiftEndUtc ? Date.parse(shift.shiftEndUtc) : null;
  const scheduledMinutes = shift?.scheduledMinutes !== undefined
    ? Math.max(0, Number(shift.scheduledMinutes))
    : (Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, Math.floor((endMs - startMs) / 60000)) : 480);

  if (validPunches.length === 0) {
    status = isHoliday ? 'HOLIDAY' : onApprovedLeave ? 'ON_LEAVE' : isWeeklyOff ? 'WEEK_OFF' : 'ABSENT';
  } else if (mode === 'EVERY_PUNCH') {
    let openIn = null;
    for (const p of validPunches) {
      if (p.direction === 'IN') {
        if (openIn) {
          exceptions.push('Consecutive IN punches');
          reviewFlags.push('MISSING_PAIR_PUNCH');
        }
        openIn = p;
      } else {
        if (!openIn) {
          exceptions.push('OUT without IN');
          reviewFlags.push('MISSING_PAIR_PUNCH');
        } else {
          grossWorkedMinutes += Math.max(0, Math.floor((Date.parse(p.occurredAt) - Date.parse(openIn.occurredAt)) / 60000));
          pairsCompleted += 1;
          openIn = null;
        }
      }
    }
    if (openIn) {
      exceptions.push('Missing pair OUT punch');
      reviewFlags.push('MISSING_PAIR_PUNCH');
    }
    if (reviewFlags.length) reviewStatus = 'REVIEW_PENDING';
  } else if (mode === 'FIRST_LAST') {
    if (validPunches.length === 1) {
      exceptions.push('Missing OUT punch');
      reviewFlags.push('MISSING_OUT');
      reviewStatus = 'REVIEW_PENDING';
      grossWorkedMinutes = 0;
    } else {
      grossWorkedMinutes = Math.max(0, Math.floor((Date.parse(lastPunch.occurredAt) - Date.parse(firstPunch.occurredAt)) / 60000));
      pairsCompleted = 1;
    }
  } else if (mode === 'SINGLE_PUNCH') {
    if (onApprovedLeave) {
      exceptions.push('Punch recorded during approved leave');
      reviewFlags.push('LEAVE_CONFLICT');
      reviewStatus = 'REVIEW_PENDING';
    } else {
      const capStartMs = shift?.captureStartUtc ? Date.parse(shift.captureStartUtc) : (Number.isFinite(startMs) ? startMs - 60 * 60000 : -Infinity);
      const capEndMs = shift?.captureEndUtc ? Date.parse(shift.captureEndUtc) : (Number.isFinite(endMs) ? endMs + Math.max(0, Number(graceMinutes || 0)) * 60000 : Infinity);
      const insideWindow = validPunches.some(p => {
        const ms = Date.parse(p.occurredAt);
        return ms >= capStartMs && ms <= capEndMs;
      });
      if (insideWindow) {
        grossWorkedMinutes = Math.max(0, scheduledMinutes);
        pairsCompleted = 1;
      } else {
        exceptions.push('Single punch outside shift window');
        reviewFlags.push('OUTSIDE_SHIFT_WINDOW');
        reviewStatus = 'REVIEW_PENDING';
        grossWorkedMinutes = 0;
      }
    }
  }

  grossWorkedMinutes = Math.max(0, grossWorkedMinutes);
  const autoBreakMin = Math.max(0, Number(autoBreakMinutes || 0));
  const thresholdMin = Math.max(0, Number(breakThresholdMinutes || 0));
  const autoBreakDeducted = grossWorkedMinutes > 0 && autoBreakMin > 0 && grossWorkedMinutes >= thresholdMin ? autoBreakMin : 0;
  const netWorkedMinutes = Math.max(0, grossWorkedMinutes - autoBreakDeducted);

  const firstInMs = firstIn ? Date.parse(firstIn.occurredAt) : NaN;
  const lateMinutes = Number.isFinite(startMs) && Number.isFinite(firstInMs)
    ? Math.max(0, Math.floor((firstInMs - (startMs + Math.max(0, Number(graceMinutes || 0)) * 60000)) / 60000))
    : 0;

  if (validPunches.length > 0) {
    if (onApprovedLeave && !isHoliday && !isWeeklyOff) {
      status = 'CONFLICT';
    } else if (mode === 'FIRST_LAST' && validPunches.length === 1) {
      status = 'HALF_DAY';
    } else if (reviewFlags.includes('OUTSIDE_SHIFT_WINDOW') && netWorkedMinutes === 0) {
      status = 'REVIEW_PENDING';
    } else if (mode === 'SINGLE_PUNCH' && netWorkedMinutes > 0) {
      status = isHoliday ? 'HOLIDAY_WORKED' : isWeeklyOff ? 'WEEK_OFF_WORKED' : 'PRESENT';
    } else if (netWorkedMinutes < Number(halfDayMinutes || 240)) {
      status = reviewFlags.includes('MISSING_PAIR_PUNCH') && pairsCompleted === 0 ? 'MISSING_PUNCH' : 'ABSENT';
    } else if (netWorkedMinutes < Number(minPresentMinutes || 420)) {
      status = 'HALF_DAY';
    } else if (lateMinutes > 0) {
      status = 'LATE';
    } else {
      status = 'PRESENT';
    }
  }

  return {
    punchMode: mode,
    timeZone,
    punchCount: validPunches.length,
    pairsCompleted,
    grossWorkedMinutes,
    autoBreakDeducted,
    netWorkedMinutes,
    lateMinutes,
    firstInAt: firstIn?.occurredAt || null,
    lastPunchAt: lastPunch?.occurredAt || null,
    status,
    reviewStatus,
    reviewFlags: [...new Set(reviewFlags)],
    exceptions: [...new Set(exceptions)],
  };
}
