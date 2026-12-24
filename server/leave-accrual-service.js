import { randomUUID } from 'node:crypto';
import { round2Exact, addExact, decimalToNumberExact, subExact, mulDivExact, divExact } from '../shared/finance/exactDecimal.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const round2 = (n) => round2Exact(n);

/**
 * Unified, idempotent Leave Accrual, Year-End Rollover, and Carry-Forward/Comp-Off Expiry Engine.
 * Consolidates accrual execution across /api/leave/accrual/run, /api/leave/accrual-rules/run,
 * and the background maintenance scheduler.
 */

export async function insertIdempotentLedgerEntry(q, {
  companyId,
  employeeId,
  leaveTypeId,
  entryType,
  days,
  effectiveDate,
  period = null,
  requestId = null,
  idempotencyKey = null,
  reason,
  actorId = null,
}) {
  if (idempotencyKey) {
    const exists = await q(
      'SELECT id FROM leave_ledger WHERE company_id=? AND idempotency_key=?',
      [companyId, idempotencyKey]
    );
    if (exists.length) return false;
  }
  await q(
    `INSERT INTO leave_ledger(
      id, company_id, employee_id, leave_type_id, entry_type, days,
      effective_date, period, request_id, idempotency_key, reason, created_at, actor_id
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      randomUUID(),
      companyId,
      employeeId,
      leaveTypeId,
      entryType,
      round2(days),
      effectiveDate,
      period,
      requestId,
      idempotencyKey,
      reason,
      new Date().toISOString(),
      actorId || 'system',
    ]
  );
  return true;
}

/**
 * Computes a preview/execution plan for a specific leave type accrual or year-end rollover,
 * applying proration, minimum service days, max-balance caps, and carry-forward caps.
 */
export async function computeRuleAccrualPlan(q, companyId, { leaveTypeId, runKind, periodKey }) {
  const ruleRows = await q(
    `SELECT r.*, t.code, t.name, t.status AS type_status, t.tracks_balance, t.prorate_mid_period, t.min_service_days, t.annual_entitlement
     FROM leave_accrual_rules r
     JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id
     WHERE r.company_id=? AND r.leave_type_id=?`,
    [companyId, leaveTypeId]
  );
  if (!ruleRows.length) throw fail('Configure an accrual rule for this leave type first.', 400);
  const rule = ruleRows[0];
  if (Number(rule.enabled) === 0 || Number(rule.tracks_balance) === 0 || (rule.type_status && rule.type_status !== 'Active')) {
    throw fail('Enable the rule and its tracked leave type before running accruals.', 409);
  }
  const cadence = runKind === 'year_end_rollover' ? 'annual' : rule.cadence;
  const formats = {
    monthly: [/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM'],
    quarterly: [/^\d{4}-Q[1-4]$/, 'YYYY-Q1 to YYYY-Q4'],
    annual: [/^\d{4}$/, 'YYYY'],
  };
  const [pattern, format] = formats[cadence];
  if (!pattern.test(periodKey)) throw fail(`Use ${format} for this run.`);

  const prior = await q(
    'SELECT id, executed_at FROM leave_accrual_runs WHERE company_id=? AND run_kind=? AND period_key=? AND leave_type_id=?',
    [companyId, runKind, periodKey, leaveTypeId]
  );

  const isMonthlyKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey);
  let periodStart = `${periodKey.slice(0, 4)}-01-01`;
  let periodEnd = `${periodKey.slice(0, 4)}-12-31`;
  let daysInPeriod = 365;
  if (isMonthlyKey) {
    const [y, m] = periodKey.split('-').map(Number);
    periodStart = `${periodKey}-01`;
    periodEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    daysInPeriod = new Date(Date.UTC(y, m, 0)).getUTCDate();
  }

  if (cadence === 'quarterly') {
    const year = Number(periodKey.slice(0, 4));
    const endMonth = Number(periodKey.at(-1)) * 3;
    periodStart = new Date(Date.UTC(year, endMonth - 3, 1)).toISOString().slice(0, 10);
    periodEnd = new Date(Date.UTC(year, endMonth, 0)).toISOString().slice(0, 10);
  }

  const emps = await q(
    `SELECT e.id, e.employee_number, e.display_name,
            (SELECT MIN(em.start_date) FROM employments em WHERE em.company_id=e.company_id AND em.employee_id=e.id) AS hire_date,
            (SELECT MAX(CASE WHEN em.end_date IS NULL THEN '9999-12-31' ELSE em.end_date END) FROM employments em WHERE em.company_id=e.company_id AND em.employee_id=e.id) AS end_date
     FROM employees e
     WHERE e.company_id=? AND e.status='Active'
     ORDER BY e.display_name`,
    [companyId]
  );

  const ledger = await q(
    'SELECT employee_id, COALESCE(SUM(days), 0) AS balance FROM leave_ledger WHERE company_id=? AND leave_type_id=? GROUP BY employee_id',
    [companyId, leaveTypeId]
  );
  const balMap = new Map(ledger.map((r) => [r.employee_id, round2(r.balance)]));

  const creditDays = decimalToNumberExact(rule.credit_days ?? 0);
  const maxBal = decimalToNumberExact(rule.max_balance ?? 30);
  const cfCap = decimalToNumberExact(rule.carry_forward_cap ?? 15);
  const lapseExcess = Boolean(rule.lapse_excess);
  const minServiceDays = Number(rule.min_service_days || 0);
  const prorateMid = Number(rule.prorate_mid_period ?? 1) !== 0;

  const items = [];
  let totalCredit = 0;
  let totalLapse = 0;

  for (const e of emps) {
    const currentBalance = balMap.get(e.id) || 0;
    let delta = 0;
    let note = '';

    if (runKind === 'accrual') {
      const hireDate = e.hire_date || periodStart;
      const serviceDays = Math.floor((Date.parse(periodEnd + 'T00:00:00Z') - Date.parse(hireDate + 'T00:00:00Z')) / 86400000);
      if (!e.hire_date || hireDate > periodEnd || (e.end_date && e.end_date < periodStart)) {
        note = 'Skipped (not employed during this period)';
      } else if (minServiceDays > 0 && serviceDays < minServiceDays) {
        note = `Skipped (service ${Math.max(0, serviceDays)}d < ${minServiceDays}d minimum)`;
      } else {
        let baseCredit = creditDays;
        if (isMonthlyKey && rule.cadence === 'monthly' && prorateMid && (hireDate > periodStart || (e.end_date && e.end_date < periodEnd))) {
          const activeFrom = hireDate > periodStart ? hireDate : periodStart;
          const activeTo = e.end_date && e.end_date < periodEnd ? e.end_date : periodEnd;
          if (activeTo < activeFrom) {
            baseCredit = 0;
          } else {
            const employedDays = Math.max(1, Math.floor((Date.parse(activeTo + 'T00:00:00Z') - Date.parse(activeFrom + 'T00:00:00Z')) / 86400000) + 1);
            if (employedDays < daysInPeriod) {
              baseCredit = mulDivExact(creditDays, employedDays, daysInPeriod, 2);
              note = `Prorated (${employedDays}/${daysInPeriod}d)`;
            }
          }
        }
        const room = Math.max(0, subExact(maxBal, currentBalance));
        delta = round2(Math.min(baseCredit, room));
        if (!note) {
          note = delta < baseCredit ? `Capped at max balance (${maxBal}d)` : `${rule.cadence} credit`;
        }
        totalCredit = addExact([totalCredit, delta]);
      }
    } else {
      if (lapseExcess && currentBalance > cfCap) {
        delta = -subExact(currentBalance, cfCap);
        note = `Lapsed above carry-forward cap (${cfCap}d)`;
        totalLapse = addExact([totalLapse, Math.abs(delta)]);
      } else {
        note = `Carried forward within ${cfCap}d cap`;
      }
    }

    items.push({
      employeeId: e.id,
      employeeNumber: e.employee_number,
      displayName: e.display_name,
      currentBalance,
      delta,
      projectedBalance: addExact([currentBalance, delta]),
      note,
    });
  }

  return {
    leaveTypeId,
    leaveCode: rule.code,
    leaveName: rule.name,
    runKind,
    periodKey,
    effectiveDate: runKind === 'accrual' ? periodStart : periodEnd,
    alreadyExecuted: prior.length > 0,
    executedAt: prior[0]?.executed_at || null,
    employeesCount: items.length,
    totalCredit,
    totalLapse,
    items,
  };
}

/**
 * Executes a rule-driven accrual or year-end rollover idempotently using unified idempotency keys
 * shared with the monthly batch engine (`accrual:<leaveTypeId>:<employeeId>:<periodKey>`).
 */
export async function executeRuleAccrualRun(q, { companyId, actorId, leaveTypeId, runKind, periodKey, throwIfAlreadyExecuted = true }) {
  const plan = await computeRuleAccrualPlan(q, companyId, { leaveTypeId, runKind, periodKey });
  if (plan.alreadyExecuted) {
    if (throwIfAlreadyExecuted) {
      throw fail(`${runKind === 'accrual' ? 'Accrual' : 'Year-end rollover'} for ${plan.leaveCode} (${periodKey}) has already been executed.`, 409);
    }
    return { skipped: true, ...plan, employeesProcessed: 0 };
  }

  const now = new Date().toISOString();
  const effDate = plan.effectiveDate;

  let processed = 0;
  let creditedDays = 0;
  let lapsedDays = 0;

  for (const item of plan.items) {
    if (item.delta === 0) continue;
    const idem = runKind === 'accrual'
      ? `accrual:${leaveTypeId}:${item.employeeId}:${periodKey}`
      : `yearend:${leaveTypeId}:${item.employeeId}:${periodKey}`;
    const entryType = runKind === 'accrual' ? 'accrual' : 'lapse';
    const reason = runKind === 'accrual'
      ? `Automated ${plan.leaveCode} accrual for ${periodKey}`
      : `Year-end rollover lapse above carry-forward cap (${periodKey})`;

    const inserted = await insertIdempotentLedgerEntry(q, {
      companyId,
      employeeId: item.employeeId,
      leaveTypeId,
      entryType,
      days: item.delta,
      effectiveDate: effDate,
      period: periodKey.slice(0, 16),
      idempotencyKey: idem,
      reason,
      actorId,
    });
    if (inserted) {
      processed++;
      if (item.delta > 0) creditedDays = addExact([creditedDays, item.delta]);
      else lapsedDays = addExact([lapsedDays, Math.abs(item.delta)]);
    }
  }

  const runId = randomUUID();
  await q(
    `INSERT INTO leave_accrual_runs(
      id, company_id, run_kind, period_key, leave_type_id,
      employees_processed, total_days_credited, total_days_lapsed, executed_by, executed_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?)`,
    [runId, companyId, runKind, periodKey, leaveTypeId, processed, creditedDays, lapsedDays, actorId || 'system', now]
  );

  return {
    id: runId,
    skipped: false,
    ...plan,
    totalCredit: creditedDays,
    totalLapse: lapsedDays,
    employeesProcessed: processed,
    executedAt: now,
  };
}

/**
 * Unified monthly accrual batch runner used by POST /api/leave/accrual/run.
 * Respects both leave_types configuration and optional leave_accrual_rules max_balance caps,
 * sharing exact idempotency keys (`accrual:<leaveTypeId>:<employeeId>:<periodKey>`) with rule runs.
 */
export async function executeMonthlyCompanyAccrual(q, { companyId, actorId, month }) {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

  const types = await q(
    `SELECT id, code, name, annual_entitlement, accrual, prorate_mid_period, min_service_days
     FROM leave_types
     WHERE company_id=? AND status='Active' AND tracks_balance=1 AND accrual<>'none' AND annual_entitlement IS NOT NULL`,
    [companyId]
  );
  const rules = await q('SELECT * FROM leave_accrual_rules WHERE company_id=?', [companyId]);
  const people = await q(
    `SELECT em.employee_id,
            MIN(em.start_date) AS start_date,
            MAX(CASE WHEN em.end_date IS NULL THEN '9999-12-31' ELSE em.end_date END) AS end_date
     FROM employments em
     WHERE em.company_id=? AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?)
     GROUP BY em.employee_id`,
    [companyId, end, start]
  );

  const ruleMap = new Map(rules.map((r) => [r.leave_type_id, r]));
  let credited = 0;
  let skipped = 0;
  const byType = [];

  for (const t of types) {
    const rule = ruleMap.get(t.id);
    if (rule && Number(rule.enabled) === 0) {
      byType.push({ type: t.name, credited: 0, skipped: 0, note: 'Accrual rule disabled' });
      continue;
    }
    const cadence = rule?.cadence || (t.accrual === 'yearly' ? 'annual' : 'monthly');
    if (cadence === 'quarterly' && (m - 1) % 3 !== 0) {
      byType.push({ type: t.name, credited: 0, skipped: 0, note: 'Quarterly accrual runs at quarter start' });
      continue;
    }
    if (cadence === 'annual' && m !== 1) {
      byType.push({ type: t.name, credited: 0, skipped: 0, note: 'Yearly accrual runs in January' });
      continue;
    }
    const creditDays = rule?.credit_days == null ? 0 : decimalToNumberExact(rule.credit_days);
    const configuredMax = rule?.max_balance == null ? 0 : decimalToNumberExact(rule.max_balance);
    const baseAmount = rule?.credit_days != null ? creditDays
      : cadence === 'monthly' ? divExact(t.annual_entitlement, 12, 2) : decimalToNumberExact(t.annual_entitlement);
    const maxBal = rule?.max_balance != null ? configuredMax : null;
    const periodKey = cadence === 'annual' ? String(y)
      : cadence === 'quarterly' ? `${y}-Q${Math.ceil(m / 3)}` : month;

    let c = 0;
    let s = 0;
    let totalDaysForType = 0;

    for (const p of people) {
      const serviceDays = Math.floor((Date.parse(end + 'T00:00:00Z') - Date.parse(p.start_date + 'T00:00:00Z')) / 86400000);
      if (Number(t.min_service_days || 0) > 0 && serviceDays < Number(t.min_service_days)) {
        s++;
        continue;
      }

      let amount = baseAmount;
      let proratedNote = '';
      if (cadence === 'monthly' && Number(t.prorate_mid_period) !== 0 && (p.start_date > start || (p.end_date && p.end_date < end))) {
        const activeFrom = p.start_date > start ? p.start_date : start;
        const activeTo = p.end_date && p.end_date < end ? p.end_date : end;
        const employedDays = Math.max(1, Math.floor((Date.parse(activeTo + 'T00:00:00Z') - Date.parse(activeFrom + 'T00:00:00Z')) / 86400000) + 1);
        if (employedDays < daysInMonth) {
          amount = mulDivExact(baseAmount, employedDays, daysInMonth, 2);
          proratedNote = ` (prorated ${employedDays}/${daysInMonth}d)`;
        }
      }

      if (maxBal !== null) {
        const balRows = await q(
          'SELECT COALESCE(SUM(days),0) AS bal FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?',
          [companyId, p.employee_id, t.id]
        );
        const curBal = round2(decimalToNumberExact(balRows[0]?.bal ?? 0));
        const room = Math.max(0, subExact(maxBal, curBal));
        amount = round2(Math.min(amount, room));
      }

      if (amount <= 0) {
        s++;
        continue;
      }

      const inserted = await insertIdempotentLedgerEntry(q, {
        companyId,
        employeeId: p.employee_id,
        leaveTypeId: t.id,
        entryType: 'accrual',
        days: amount,
        effectiveDate: start,
        period: month,
        idempotencyKey: `accrual:${t.id}:${p.employee_id}:${periodKey}`,
        reason: `${cadence} accrual ${periodKey}${proratedNote}`,
        actorId,
      });
      if (inserted) {
        c++;
        totalDaysForType = addExact([totalDaysForType, amount]);
      } else {
        s++;
      }
    }

    // Record summary into leave_accrual_runs if not already logged for this periodKey
    if (c > 0) {
      const existingRun = await q(
        "SELECT id FROM leave_accrual_runs WHERE company_id=? AND run_kind='accrual' AND period_key=? AND leave_type_id=?",
        [companyId, periodKey, t.id]
      );
      if (!existingRun.length) {
        await q(
          `INSERT INTO leave_accrual_runs(
            id, company_id, run_kind, period_key, leave_type_id,
            employees_processed, total_days_credited, total_days_lapsed, executed_by, executed_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), companyId, 'accrual', periodKey, t.id, c, totalDaysForType, 0, actorId || 'system', new Date().toISOString()]
        );
      }
    }

    credited += c;
    skipped += s;
    byType.push({ type: t.name, amount: baseAmount, credited: c, skipped: s });
  }

  return { month, types: types.length, credited, skipped, byType };
}

/**
 * Automatically lapses expired Comp-Off credits (past comp_off_requests.expires_at)
 * and expired carry-forward credits for leave types with expiry_months > 0.
 */
export async function lapseExpiredLeaveAndCompOff(q, { companyId, actorId = null, asOfDate = null }) {
  const today = asOfDate || new Date().toISOString().slice(0, 10);
  let compOffExpiredCount = 0;
  let compOffDaysLapsed = 0;
  let carryForwardDaysLapsed = 0;

  // 1. Expire Approved comp_off_requests past expires_at
  const coTypeRows = await q("SELECT id FROM leave_types WHERE company_id=? AND code='CO' LIMIT 1", [companyId]);
  const coTypeId = coTypeRows[0]?.id || null;

  const expiredCo = await q(
    `SELECT id, employee_id, credit_days, work_date, expires_at
     FROM comp_off_requests
     WHERE company_id=? AND status='Approved' AND expires_at IS NOT NULL AND expires_at<? ORDER BY expires_at, id`,
    [companyId, today]
  );

  for (const co of expiredCo) {
    let lapsed = 0;
    if (coTypeId) {
      const balRows = await q(
        'SELECT COALESCE(SUM(days),0) AS bal FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?',
        [companyId, co.employee_id, coTypeId]
      );
      const curBal = round2(Number(balRows[0]?.bal || 0));
      // Consume oldest credits first. A spent credit must never expire against a newer one.
      const newer = await q(
        "SELECT COALESCE(SUM(credit_days),0) AS days FROM comp_off_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND expires_at>=?",
        [companyId, co.employee_id, today]
      );
      const expirable = Math.max(0, subExact(curBal, Number(newer[0]?.days || 0)));
      const toLapse = round2(Math.min(expirable, Number(co.credit_days || 0)));
      if (toLapse > 0) {
        const inserted = await insertIdempotentLedgerEntry(q, {
          companyId,
          employeeId: co.employee_id,
          leaveTypeId: coTypeId,
          entryType: 'lapse',
          days: -toLapse,
          effectiveDate: today,
          period: today.slice(0, 7),
          requestId: co.id,
          idempotencyKey: `compoff-lapse:${co.id}`,
          reason: `Auto-lapsed expired Comp-Off from ${co.work_date} (expired ${co.expires_at})`,
          actorId,
        });
        if (inserted) {
          lapsed = toLapse;
          compOffDaysLapsed = addExact([compOffDaysLapsed, lapsed]);
        }
      }
    }
    await q(
      "UPDATE comp_off_requests SET status='Expired' WHERE id=? AND company_id=?",
      [co.id, companyId]
    );
    compOffExpiredCount++;
  }

  // 2. Lapse expired carry-forward credits on leave_types with expiry_months > 0 (excluding CO handled above)
  const expiringTypes = await q(
    "SELECT id, code, name, expiry_months FROM leave_types WHERE company_id=? AND status='Active' AND tracks_balance=1 AND expiry_months IS NOT NULL AND expiry_months>0 AND code<>'CO'",
    [companyId]
  );
  for (const lt of expiringTypes) {
    const expMonths = Number(lt.expiry_months || 0);
    if (expMonths <= 0) continue;
    const cutoff = new Date(Date.parse(today + 'T00:00:00Z'));
    cutoff.setUTCMonth(cutoff.getUTCMonth() - expMonths);
    const cutoffDate = cutoff.toISOString().slice(0, 10);

    const oldCredits = await q(
      `SELECT id, employee_id, days, effective_date
       FROM leave_ledger
       WHERE company_id=? AND leave_type_id=? AND days>0 AND entry_type IN ('accrual','credit','opening')
         AND effective_date<=?`,
      [companyId, lt.id, cutoffDate]
    );
    for (const cr of oldCredits) {
      const idem = `expiry-lapse:${cr.id}`;
      const already = await q('SELECT id FROM leave_ledger WHERE company_id=? AND idempotency_key=?', [companyId, idem]);
      if (already.length) continue;

      // Only lapse up to remaining unused balance that was not already debited since effective_date
      const balRows = await q('SELECT COALESCE(SUM(days),0) AS bal FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?', [companyId, cr.employee_id, lt.id]);
      const debRows = await q('SELECT COALESCE(SUM(ABS(days)),0) AS used FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=? AND days<0 AND effective_date>=?', [companyId, cr.employee_id, lt.id, cr.effective_date]);
      const curBal = Math.max(0, round2(Number(balRows[0]?.bal || 0)));
      const usedSince = Math.max(0, round2(Number(debRows[0]?.used || 0)));
      const remainingFromCredit = Math.max(0, subExact(Number(cr.days || 0), usedSince));
      const toLapse = round2(Math.min(curBal, remainingFromCredit));

      if (toLapse > 0) {
        const inserted = await insertIdempotentLedgerEntry(q, {
          companyId,
          employeeId: cr.employee_id,
          leaveTypeId: lt.id,
          entryType: 'lapse',
          days: -toLapse,
          effectiveDate: today,
          period: today.slice(0, 7),
          idempotencyKey: idem,
          reason: `Auto-lapsed ${lt.code} balance older than ${expMonths} month(s) (credited ${cr.effective_date})`,
          actorId,
        });
        if (inserted) {
          carryForwardDaysLapsed = addExact([carryForwardDaysLapsed, toLapse]);
        }
      }
    }
  }

  return { compOffExpiredCount, compOffDaysLapsed, carryForwardDaysLapsed };
}
