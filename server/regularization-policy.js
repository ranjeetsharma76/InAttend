import {requestScopedDb} from './db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from './database.js';
import { siteLocalDateTime } from './domain/site-time.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, 'Invalid date.');

const MISSED_PUNCH_CATS = new Set(['forgot_punch', 'biometric_issue']);
const SHIFT_MISMATCH_CATS = new Set(['shift_mismatch']);
const STRIKE_DISRUPTION_CATS = new Set(['strike_bandh', 'weather_outage', 'company_event', 'early_leave']);

function hhmmToMin(hhmm) {
  const [h, m] = String(hhmm || '09:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function localDateInZone(iso, zone) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone || DEFAULT_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(iso));
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch { /* fallback below */ }
  return new Date(iso).toISOString().slice(0, 10);
}

async function resolveEmployeeZone(q, companyId, employeeId, date) {
  const asg = await q(
    `SELECT a.site_id, s.time_zone
     FROM employee_assignments a
     JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
     WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
     ORDER BY a.effective_from DESC LIMIT 1`,
    [companyId, employeeId, date, date]
  );
  if (asg[0]?.site_id) {
    const zh = await q(
      'SELECT time_zone FROM site_time_zones WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',
      [companyId, asg[0].site_id, date]
    );
    if (zh[0]?.time_zone) return zh[0].time_zone;
    if (asg[0].time_zone) return asg[0].time_zone;
  }
  return DEFAULT_TIME_ZONE;
}

async function resolveShiftWindow(q, companyId, employeeId, date, zone) {
  const rosters = await q(
    `SELECT shift_start, shift_end, grace_minutes, shift_master_id
     FROM active_shift_rosters
     WHERE company_id=? AND employee_id=? AND shift_date=?
     ORDER BY created_at DESC LIMIT 1`,
    [companyId, employeeId, date]
  );
  if (rosters[0]) {
    return {
      startMs: Date.parse(rosters[0].shift_start),
      endMs: Date.parse(rosters[0].shift_end),
      graceMinutes: Number(rosters[0].grace_minutes || 0),
      source: 'roster',
    };
  }
  const emp = await q(
    `SELECT m.start_time, m.end_time, m.overnight, m.grace_minutes
     FROM employees e
     JOIN shift_masters m ON m.id=e.default_shift_master_id AND m.company_id=e.company_id
     WHERE e.company_id=? AND e.id=?`,
    [companyId, employeeId]
  );
  if (emp[0]) {
    const startMs = Date.parse(siteLocalDateTime(date, emp[0].start_time, zone));
    let endMs = Date.parse(siteLocalDateTime(date, emp[0].end_time, zone));
    if (emp[0].overnight || endMs <= startMs) endMs += 86400000;
    return {
      startMs,
      endMs,
      graceMinutes: Number(emp[0].grace_minutes || 0),
      source: 'default_shift',
    };
  }
  // Standard 09:00-18:00 baseline when no roster/default shift is set
  return {
    startMs: Date.parse(siteLocalDateTime(date, '09:00', zone)),
    endMs: Date.parse(siteLocalDateTime(date, '18:00', zone)),
    graceMinutes: 15,
    source: 'baseline',
  };
}

export async function getActiveRegularizationPolicy(q, companyId, onDate) {
  const rows = await q(
    `SELECT * FROM regularization_policies
     WHERE company_id=? AND status='Active' AND effective_from<=?
     ORDER BY effective_from DESC LIMIT 1`,
    [companyId, onDate]
  );
  return rows[0] || null;
}

export async function getEmployeeAutoApproveUsage(q, companyId, employeeId, monthPrefix) {
  const rows = await q(
    `SELECT COUNT(*) AS totalAuto,
            SUM(CASE WHEN rule_matched='missed_punch' THEN 1 ELSE 0 END) AS missedAuto
     FROM regularization_requests
     WHERE company_id=? AND employee_id=? AND auto_approved=1 AND substr(occurred_at,1,7)=?`,
    [companyId, employeeId, monthPrefix]
  );
  return {
    totalAutoUsed: Number(rows[0]?.totalAuto || 0),
    missedAutoUsed: Number(rows[0]?.missedAuto || 0),
  };
}

/**
 * Evaluates a regularization request against the company's active enterprise policy.
 * Enforces forgiveness lookback windows, shift-mismatch tolerances, strike/disruption
 * limits, and auto-approval thresholds without altering backwards compatibility when no
 * policy has been configured yet.
 */
export async function evaluateRegularizationPolicy(q, companyId, employeeId, {
  occurredAt,
  outOccurredAt = null,
  direction = 'IN',
  requestMode = 'single',
  category = 'forgot_punch',
  locationNote = '',
  siteDate = null,
  timeZone = null,
}) {
  const inIso = new Date(occurredAt).toISOString();
  const roughDate = inIso.slice(0, 10);
  const zone = timeZone || await resolveEmployeeZone(q, companyId, employeeId, roughDate);
  const targetDate = siteDate || localDateInZone(inIso, zone);
  const policy = await getActiveRegularizationPolicy(q, companyId, targetDate);

  if (!policy) {
    return {
      hasPolicy: false,
      allowed: true,
      autoApprove: false,
      policyId: null,
      policyName: null,
      ruleMatched: 'standard_no_policy',
      targetDate,
      decisionReason: 'Manager approval required (no active regularization policy configured).',
      usage: { totalAutoUsed: 0, missedAutoUsed: 0, monthlyLimit: null },
    };
  }

  const todayLocal = localDateInZone(new Date().toISOString(), zone);
  const ageDays = Math.max(0, Math.round((Date.parse(`${todayLocal}T00:00:00Z`) - Date.parse(`${targetDate}T00:00:00Z`)) / 86400000));
  const maxLookback = Number(policy.max_lookback_days || 30);
  if (ageDays > maxLookback) {
    return {
      hasPolicy: true,
      allowed: false,
      statusCode: 409,
      autoApprove: false,
      policyId: policy.id,
      policyName: policy.name,
      ruleMatched: 'lookback_expired',
      targetDate,
      reason: `Request date ${targetDate} is ${ageDays} day(s) old, exceeding the company forgiveness lookback limit of ${maxLookback} days.`,
    };
  }

  const monthPrefix = inIso.slice(0, 7);
  const usage = await getEmployeeAutoApproveUsage(q, companyId, employeeId, monthPrefix);
  const monthlyLimit = Number(policy.monthly_auto_approve_limit || 0);
  const quotaRemaining = usage.totalAutoUsed < monthlyLimit;
  const shiftWin = await resolveShiftWindow(q, companyId, employeeId, targetDate, zone);
  const inMs = Date.parse(inIso);
  const outMs = outOccurredAt ? Date.parse(new Date(outOccurredAt).toISOString()) : null;

  // 1. Missed Punch Rule
  if (MISSED_PUNCH_CATS.has(category)) {
    if (!Number(policy.missed_punch_enabled)) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'missed_punch', targetDate,
        reason: `Missed punch regularization is disabled under policy "${policy.name}".`,
      };
    }
    const winDays = Number(policy.missed_punch_window_days || 7);
    if (ageDays > winDays) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'missed_punch', targetDate,
        reason: `Missed punch forgiveness window of ${winDays} day(s) has expired for ${targetDate}.`,
      };
    }

    let varianceMin;
    if (requestMode === 'single') {
      const targetAnchorMs = direction === 'OUT' ? shiftWin.endMs : shiftWin.startMs;
      varianceMin = Math.round(Math.abs(inMs - targetAnchorMs) / 60000);
    } else {
      const inDiff = Math.round(Math.abs(inMs - shiftWin.startMs) / 60000);
      const outDiff = outMs ? Math.round(Math.abs(outMs - shiftWin.endMs) / 60000) : 0;
      varianceMin = Math.max(inDiff, outDiff);
    }

    const maxAutoMin = Number(policy.missed_punch_auto_approve_max_minutes || 0);
    const missedCap = Number(policy.missed_punch_auto_approve_monthly_cap || 0);
    const withinThreshold = varianceMin <= maxAutoMin;
    const withinMissedCap = usage.missedAutoUsed < missedCap;

    if (withinThreshold && withinMissedCap && quotaRemaining) {
      return {
        hasPolicy: true, allowed: true, autoApprove: true,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'missed_punch', targetDate,
        varianceMinutes: varianceMin,
        decisionReason: `Auto-approved by ${policy.name}: missed punch variance (${varianceMin}m) is within ${maxAutoMin}m threshold.`,
        usage: { ...usage, monthlyLimit },
      };
    }
    return {
      hasPolicy: true, allowed: true, autoApprove: false,
      policyId: policy.id, policyName: policy.name, ruleMatched: 'missed_punch', targetDate,
      varianceMinutes: varianceMin,
      decisionReason: !withinThreshold
        ? `Manager review required: ${varianceMin}m variance exceeds ${maxAutoMin}m auto-approval threshold.`
        : 'Manager review required: monthly auto-approval quota reached.',
      usage: { ...usage, monthlyLimit },
    };
  }

  // 2. Shift-Mismatch Rule
  if (SHIFT_MISMATCH_CATS.has(category)) {
    if (!Number(policy.shift_mismatch_enabled)) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'shift_mismatch', targetDate,
        reason: `Shift-mismatch regularization is disabled under policy "${policy.name}".`,
      };
    }

    const inDiff = Math.round(Math.abs(inMs - shiftWin.startMs) / 60000);
    const outDiff = outMs ? Math.round(Math.abs(outMs - shiftWin.endMs) / 60000) : 0;
    const mismatchMinutes = requestMode === 'single'
      ? Math.round(Math.abs(inMs - (direction === 'OUT' ? shiftWin.endMs : shiftWin.startMs)) / 60000)
      : Math.max(inDiff, outDiff);

    const autoMaxMin = Number(policy.shift_mismatch_auto_approve_max_minutes || 0);
    const tolMin = Number(policy.shift_mismatch_tolerance_minutes || 0);

    // Check if proposed IN/OUT aligns with an active alternate shift master (e.g. worked Shift B instead of General)
    let matchedAltShift = null;
    if (Number(policy.shift_mismatch_allow_cross_shift)) {
      const masters = await q("SELECT id, name, start_time, end_time, overnight FROM shift_masters WHERE company_id=? AND status='Active'", [companyId]);
      for (const sm of masters) {
        const altStartMs = Date.parse(siteLocalDateTime(targetDate, sm.start_time, zone));
        let altEndMs = Date.parse(siteLocalDateTime(targetDate, sm.end_time, zone));
        if (sm.overnight || altEndMs <= altStartMs) altEndMs += 86400000;
        const altInDiff = Math.round(Math.abs(inMs - altStartMs) / 60000);
        const altOutDiff = outMs ? Math.round(Math.abs(outMs - altEndMs) / 60000) : 0;
        if (requestMode === 'single') {
          const d = direction === 'OUT' ? Math.round(Math.abs(inMs - altEndMs) / 60000) : altInDiff;
          if (d <= Math.max(autoMaxMin, 15)) { matchedAltShift = sm.name; break; }
        } else if (altInDiff <= Math.max(autoMaxMin, 15) && altOutDiff <= Math.max(autoMaxMin, 15)) {
          matchedAltShift = sm.name;
          break;
        }
      }
    }

    if (!matchedAltShift && mismatchMinutes > tolMin) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'shift_mismatch', targetDate,
        reason: `Shift mismatch of ${mismatchMinutes}m exceeds the policy forgiveness tolerance of ${tolMin}m${Number(policy.shift_mismatch_allow_cross_shift) ? ' and does not match an active shift schedule' : ''}.`,
      };
    }

    const autoEligible = (mismatchMinutes <= autoMaxMin || Boolean(matchedAltShift)) && quotaRemaining;
    if (autoEligible) {
      return {
        hasPolicy: true, allowed: true, autoApprove: true,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'shift_mismatch', targetDate,
        varianceMinutes: mismatchMinutes,
        decisionReason: matchedAltShift
          ? `Auto-approved by ${policy.name}: cross-shift alignment matched "${matchedAltShift}".`
          : `Auto-approved by ${policy.name}: shift mismatch (${mismatchMinutes}m) is within ${autoMaxMin}m threshold.`,
        usage: { ...usage, monthlyLimit },
      };
    }

    return {
      hasPolicy: true, allowed: true, autoApprove: false,
      policyId: policy.id, policyName: policy.name, ruleMatched: 'shift_mismatch', targetDate,
      varianceMinutes: mismatchMinutes,
      decisionReason: mismatchMinutes > autoMaxMin
        ? `Manager review required: ${mismatchMinutes}m shift mismatch exceeds ${autoMaxMin}m auto-approval threshold (within ${tolMin}m forgiveness window).`
        : 'Manager review required: monthly auto-approval quota reached.',
      usage: { ...usage, monthlyLimit },
    };
  }

  // 3. Strike / Disruption Forgiveness Rule
  if (STRIKE_DISRUPTION_CATS.has(category)) {
    if (!Number(policy.strike_forgiveness_enabled)) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'strike_disruption', targetDate,
        reason: `Strike / disruption forgiveness is disabled under policy "${policy.name}".`,
      };
    }
    const winDays = Number(policy.strike_window_days || 14);
    if (ageDays > winDays) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'strike_disruption', targetDate,
        reason: `Strike / disruption forgiveness window of ${winDays} day(s) has expired for ${targetDate}.`,
      };
    }
    if (Number(policy.strike_require_location_note) && !String(locationNote || '').trim()) {
      return {
        hasPolicy: true, allowed: false, statusCode: 400, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'strike_disruption', targetDate,
        reason: 'Please enter the incident/location note required by the strike & disruption policy.',
      };
    }

    let requestedHours = 1;
    if (outMs && outMs > inMs) {
      requestedHours = Number(((outMs - inMs) / 3600000).toFixed(2));
    } else if (requestMode === 'single') {
      const anchor = direction === 'OUT' ? shiftWin.endMs : shiftWin.startMs;
      requestedHours = Number((Math.max(15, Math.abs(inMs - anchor) / 60000) / 60).toFixed(2));
    }

    const maxDailyH = Number(policy.strike_max_daily_hours || 9);
    if (requestedHours > maxDailyH) {
      return {
        hasPolicy: true, allowed: false, statusCode: 409, autoApprove: false,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'strike_disruption', targetDate,
        reason: `Requested ${requestedHours}h exceeds the daily strike/disruption forgiveness limit of ${maxDailyH}h.`,
      };
    }

    const autoMaxH = Number(policy.strike_auto_approve_max_hours || 0);
    if (requestedHours <= autoMaxH && quotaRemaining) {
      return {
        hasPolicy: true, allowed: true, autoApprove: true,
        policyId: policy.id, policyName: policy.name, ruleMatched: 'strike_disruption', targetDate,
        requestedHours,
        decisionReason: `Auto-approved by ${policy.name}: ${requestedHours}h disruption forgiveness is within ${autoMaxH}h auto-approval threshold.`,
        usage: { ...usage, monthlyLimit },
      };
    }

    return {
      hasPolicy: true, allowed: true, autoApprove: false,
      policyId: policy.id, policyName: policy.name, ruleMatched: 'strike_disruption', targetDate,
      requestedHours,
      decisionReason: requestedHours > autoMaxH
        ? `Manager review required: ${requestedHours}h exceeds ${autoMaxH}h auto-approval threshold (within ${maxDailyH}h daily cap).`
        : 'Manager review required: monthly auto-approval quota reached.',
      usage: { ...usage, monthlyLimit },
    };
  }

  // 4. Other categories (visits, training, travel, custom) -> Manager Review
  return {
    hasPolicy: true, allowed: true, autoApprove: false,
    policyId: policy.id, policyName: policy.name, ruleMatched: 'manual_review', targetDate,
    decisionReason: 'Routed to reporting manager for standard approval.',
    usage: { ...usage, monthlyLimit },
  };
}

const policySchema = z.object({
  name: z.string().trim().min(2).max(120).default('Enterprise Regularization Policy'),
  effectiveFrom: isoDate,
  maxLookbackDays: z.coerce.number().int().min(1).max(365).default(30),
  monthlyAutoApproveLimit: z.coerce.number().int().min(0).max(31).default(3),
  missedPunchEnabled: z.boolean().default(true),
  missedPunchWindowDays: z.coerce.number().int().min(1).max(90).default(7),
  missedPunchAutoApproveMaxMinutes: z.coerce.number().int().min(0).max(480).default(60),
  missedPunchAutoApproveMonthlyCap: z.coerce.number().int().min(0).max(31).default(2),
  shiftMismatchEnabled: z.boolean().default(true),
  shiftMismatchToleranceMinutes: z.coerce.number().int().min(0).max(720).default(120),
  shiftMismatchAutoApproveMaxMinutes: z.coerce.number().int().min(0).max(480).default(45),
  shiftMismatchAllowCrossShift: z.boolean().default(true),
  strikeForgivenessEnabled: z.boolean().default(true),
  strikeWindowDays: z.coerce.number().int().min(1).max(90).default(14),
  strikeMaxDailyHours: z.coerce.number().min(0.5).max(24).default(9),
  strikeAutoApproveMaxHours: z.coerce.number().min(0).max(24).default(4),
  strikeRequireLocationNote: z.boolean().default(false),
  notes: z.string().trim().max(500).optional().default(''),
});

export function registerRegularizationPolicy(app, { db, auth, can, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?', [user.id, user.company_id, 'Active']);
    if (!rows.length) throw fail('No active employee is linked to this account.', 403);
    return rows[0].id;
  };

  app.get('/api/regularization/policies', auth, can('attendance.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [policies, stats] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT * FROM regularization_policies WHERE company_id=? ORDER BY effective_from DESC, created_at DESC LIMIT 100', [c]),
      requestScopedDb(db,req.user).query(
        `SELECT COUNT(*) AS totalRequests,
                SUM(CASE WHEN auto_approved=1 THEN 1 ELSE 0 END) AS autoApprovedCount,
                SUM(CASE WHEN auto_approved=1 AND rule_matched='missed_punch' THEN 1 ELSE 0 END) AS missedAutoCount,
                SUM(CASE WHEN auto_approved=1 AND rule_matched='shift_mismatch' THEN 1 ELSE 0 END) AS shiftMismatchAutoCount,
                SUM(CASE WHEN auto_approved=1 AND rule_matched='strike_disruption' THEN 1 ELSE 0 END) AS strikeAutoCount
         FROM regularization_requests WHERE company_id=? AND substr(occurred_at,1,7)=?`,
        [c, new Date().toISOString().slice(0, 7)]
      ),
    ]);
    res.json({
      policies,
      monthStats: {
        totalRequests: Number(stats[0]?.totalRequests || 0),
        autoApprovedCount: Number(stats[0]?.autoApprovedCount || 0),
        missedAutoCount: Number(stats[0]?.missedAutoCount || 0),
        shiftMismatchAutoCount: Number(stats[0]?.shiftMismatchAutoCount || 0),
        strikeAutoCount: Number(stats[0]?.strikeAutoCount || 0),
      },
    });
  }));

  app.post('/api/regularization/policies', auth, can('attendance.write'), wrap(async (req, res) => {
    const d = policySchema.parse(req.body);
    if (d.shiftMismatchAutoApproveMaxMinutes > d.shiftMismatchToleranceMinutes) {
      throw fail('Shift-mismatch auto-approval threshold cannot exceed the tolerance forgiveness window.', 400);
    }
    if (d.strikeAutoApproveMaxHours > d.strikeMaxDailyHours) {
      throw fail('Strike auto-approval hours cannot exceed the daily strike forgiveness maximum.', 400);
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const c = req.user.company_id;

    await db.scopedTransaction(req.user, async q => {
      const sealedRows = await q(
        `SELECT d.period FROM payroll_period_drafts d
         JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed'
         WHERE d.company_id=? ORDER BY d.period DESC`,
        [c]
      );
      const effPeriod = d.effectiveFrom.slice(0, 7);
      const sealed = sealedRows.filter(r => effPeriod <= r.period);
      if (sealed.length) {
        throw fail(`Cannot create a policy effective in or before sealed payroll period ${sealed[0].period}.`, 409);
      }
      const dup = await q('SELECT id FROM regularization_policies WHERE company_id=? AND effective_from=?', [c, d.effectiveFrom]);
      if (dup.length) {
        throw fail(`A regularization policy already exists for effective date ${d.effectiveFrom}. Choose a different date or update the existing version.`, 409);
      }

      await q(
        `INSERT INTO regularization_policies(
          id, company_id, name, effective_from, status,
          max_lookback_days, monthly_auto_approve_limit,
          missed_punch_enabled, missed_punch_window_days, missed_punch_auto_approve_max_minutes, missed_punch_auto_approve_monthly_cap,
          shift_mismatch_enabled, shift_mismatch_tolerance_minutes, shift_mismatch_auto_approve_max_minutes, shift_mismatch_allow_cross_shift,
          strike_forgiveness_enabled, strike_window_days, strike_max_daily_hours, strike_auto_approve_max_hours, strike_require_location_note,
          notes, created_by, created_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, c, d.name, d.effectiveFrom, 'Active',
          d.maxLookbackDays, d.monthlyAutoApproveLimit,
          d.missedPunchEnabled ? 1 : 0, d.missedPunchWindowDays, d.missedPunchAutoApproveMaxMinutes, d.missedPunchAutoApproveMonthlyCap,
          d.shiftMismatchEnabled ? 1 : 0, d.shiftMismatchToleranceMinutes, d.shiftMismatchAutoApproveMaxMinutes, d.shiftMismatchAllowCrossShift ? 1 : 0,
          d.strikeForgivenessEnabled ? 1 : 0, d.strikeWindowDays, d.strikeMaxDailyHours, d.strikeAutoApproveMaxHours, d.strikeRequireLocationNote ? 1 : 0,
          d.notes || null, req.user.id, now,
        ]
      );
      await audit(q, req.user, 'regularization.policy_created', id);
    });

    res.status(201).json({ id });
  }));

  app.post('/api/regularization/policies/:id/status', auth, can('attendance.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { status } = z.object({ status: z.enum(['Active', 'Archived']) }).parse(req.body);
    const c = req.user.company_id;
    await db.scopedTransaction(req.user, async q => {
      const existing = await q('SELECT id FROM regularization_policies WHERE id=? AND company_id=?', [id, c]);
      if (!existing.length) throw fail('Regularization policy not found.', 404);
      await q('UPDATE regularization_policies SET status=? WHERE id=? AND company_id=?', [status, id, c]);
      await audit(q, req.user, `regularization.policy_${status.toLowerCase()}`, id);
    });
    res.status(204).end();
  }));

  app.get('/api/self/regularizations/policy', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const empId = await linked(requestScopedDb(db,req.user).query, req.user);
    const today = new Date().toISOString().slice(0, 10);
    const policy = await getActiveRegularizationPolicy(requestScopedDb(db,req.user).query, c, today);
    const usage = await getEmployeeAutoApproveUsage(requestScopedDb(db,req.user).query, c, empId, today.slice(0, 7));
    res.json({ policy, usage });
  }));

  app.post('/api/self/regularizations/evaluate', auth, wrap(async (req, res) => {
    const d = z.object({
      requestMode: z.enum(['single', 'full_day', 'partial_hours']).default('single'),
      occurredAt: z.string().datetime({ offset: true }),
      outOccurredAt: z.string().datetime({ offset: true }).optional().nullable(),
      direction: z.enum(['IN', 'OUT']).default('IN'),
      category: z.string().min(1).max(40).default('forgot_punch'),
      locationNote: z.string().trim().max(200).optional().default(''),
    }).parse(req.body);
    const empId = await linked(requestScopedDb(db,req.user).query, req.user);
    const evaluation = await evaluateRegularizationPolicy(requestScopedDb(db,req.user).query, req.user.company_id, empId, d);
    res.json(evaluation);
  }));
}
