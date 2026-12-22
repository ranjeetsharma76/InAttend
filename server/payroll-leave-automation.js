import {snapshotRows} from './modules/payroll/payout.js';
import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { computeRuleAccrualPlan, executeRuleAccrualRun } from './leave-accrual-service.js';
import { ensureDefaultPtSlabs, isLwfApplicableMonth } from './statutory-helpers.js';
import {loadPayrollStateRules,welfareForSite} from './payroll-state-rules.js';
import { addExact, decimalToNumberExact, mulDivExact, percentOfExact, productDivExact, round2Exact, subExact } from '../shared/finance/exactDecimal.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const LWF_STATE_PRESETS = {
  KA: { state: 'Karnataka', employee: 50, employer: 100, frequency: 'annual', applicableMonths: '12' },
  MH: { state: 'Maharashtra', employee: 25, employer: 75, frequency: 'half_yearly', applicableMonths: '6,12' },
  TN: { state: 'Tamil Nadu', employee: 20, employer: 40, frequency: 'annual', applicableMonths: '12' },
  DL: { state: 'Delhi', employee: 0.75, employer: 2.25, frequency: 'half_yearly', applicableMonths: '6,12' },
  GJ: { state: 'Gujarat', employee: 6, employer: 12, frequency: 'half_yearly', applicableMonths: '6,12' },
  HR: { state: 'Haryana', employee: 31, employer: 62, frequency: 'monthly', applicableMonths: '1,2,3,4,5,6,7,8,9,10,11,12' },
  TG: { state: 'Telangana', employee: 2, employer: 5, frequency: 'annual', applicableMonths: '12' },
  WB: { state: 'West Bengal', employee: 3, employer: 15, frequency: 'half_yearly', applicableMonths: '6,12' },
};



function round2(n) {
  return round2Exact(n ?? 0);
}

function extractBasicMonthly(componentsJson, monthlyGross) {
  let arr;
  try {
    arr = JSON.parse(componentsJson || '[]');
  } catch {}
  if (Array.isArray(arr)) {
    const b = arr.find(x => String(x.code || '').toUpperCase() === 'BASIC' || /basic/i.test(String(x.name || '')));
    if (b) {
      const amount = decimalToNumberExact(b.monthlyAmount || b.amount || 0);
      if (amount > 0) return amount;
    }
  }
  return percentOfExact(monthlyGross ?? 0, 45);
}

/**
 * Computes Payment of Gratuity Act (1972) liability for a single employee as of a given separation/valuation date.
 * Formula: (15 / 26) * Last Drawn Monthly Basic * Completed Years (capped at ₹20,00,000; eligible at >= 4.66 yrs / 4y 240d).
 */
export async function computeEmployeeGratuity(q, companyId, employeeId, asOfDate = null) {
  const refMs = asOfDate ? Date.parse(`${asOfDate}T00:00:00.000Z`) : Date.now();
  const rows = await q(
    `SELECT e.id, e.employee_number, e.display_name,
      (SELECT MIN(em.start_date) FROM employments em WHERE em.company_id=e.company_id AND em.employee_id=e.id) AS hire_date,
      (SELECT sal.monthly_gross FROM employee_salary_structures sal WHERE sal.company_id=e.company_id AND sal.employee_id=e.id ORDER BY CASE sal.status WHEN 'Active' THEN 0 ELSE 1 END, sal.effective_from DESC LIMIT 1) AS monthly_gross,
      (SELECT sal.components_json FROM employee_salary_structures sal WHERE sal.company_id=e.company_id AND sal.employee_id=e.id ORDER BY CASE sal.status WHEN 'Active' THEN 0 ELSE 1 END, sal.effective_from DESC LIMIT 1) AS components_json
     FROM employees e
     WHERE e.company_id=? AND e.id=?`,
    [companyId, employeeId]
  );
  if (!rows.length) {
    return { eligible: false, tenureYears: 0, completedYears: 0, basicMonthly: 0, gratuityPayable: 0, accruedProvision: 0 };
  }
  const e = rows[0];
  const hireMs = e.hire_date ? Date.parse(`${e.hire_date}T00:00:00.000Z`) : refMs;
  const tenureYears = Math.max(0, round2((refMs - hireMs) / (365.25 * 86400000)));
  const completedYears = Math.floor(tenureYears) + (tenureYears - Math.floor(tenureYears) >= 0.5 ? 1 : 0);
  const eligible = tenureYears >= 4.66;
  const basicMonthly = extractBasicMonthly(e.components_json, e.monthly_gross);
  const statutoryCap = 2000000;
  const accruedProvision = Math.min(statutoryCap, mulDivExact(basicMonthly, 15 * Math.max(0, completedYears), 26));
  return {
    employeeId: e.id,
    employeeNumber: e.employee_number,
    displayName: e.display_name,
    hireDate: e.hire_date || null,
    asOfDate: asOfDate || new Date(refMs).toISOString().slice(0, 10),
    tenureYears,
    completedYears,
    eligible,
    basicMonthly,
    accruedProvision,
    gratuityPayable: eligible ? accruedProvision : 0,
  };
}

export async function buildGratuityReport(q, companyId) {
  const todayMs = Date.now();
  const emps = await q(
    `SELECT e.id, e.employee_number, e.display_name,
      (SELECT MIN(em.start_date) FROM employments em WHERE em.company_id=e.company_id AND em.employee_id=e.id) AS hire_date,
      sal.monthly_gross, sal.components_json
     FROM employees e
     LEFT JOIN employee_salary_structures sal ON sal.employee_id=e.id AND sal.company_id=e.company_id AND sal.status='Active'
     WHERE e.company_id=? AND e.status='Active'
     ORDER BY e.display_name`,
    [companyId]
  );
  const rows = emps.map(e => {
    const hireMs = e.hire_date ? Date.parse(`${e.hire_date}T00:00:00.000Z`) : todayMs;
    const tenureYears = Math.max(0, round2((todayMs - hireMs) / (365.25 * 86400000)));
    const completedYears = Math.floor(tenureYears) + (tenureYears - Math.floor(tenureYears) >= 0.5 ? 1 : 0);
    const eligible = tenureYears >= 4.66;
    const basicMonthly = extractBasicMonthly(e.components_json, e.monthly_gross);
    const statutoryCap = 2000000;
    const accruedProvision = Math.min(statutoryCap, mulDivExact(basicMonthly, 15 * Math.max(0, completedYears), 26));
    return {
      employeeId: e.id,
      employeeNumber: e.employee_number,
      displayName: e.display_name,
      hireDate: e.hire_date || '—',
      tenureYears,
      completedYears,
      eligible,
      basicMonthly,
      accruedProvision,
    };
  });
  return {
    formula: '(15 / 26) × Last Drawn Basic × Completed Years (₹20L statutory cap; eligible at 5 years / 4y 240d)',
    totals: {
      employees: rows.length,
      eligibleCount: rows.filter(r => r.eligible).length,
      eligibleLiability: addExact(rows.filter(r => r.eligible).map(r => r.accruedProvision)),
      totalProvision: addExact(rows.map(r => r.accruedProvision)),
    },
    rows,
  };
}

function financialYearFor(period) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  if (!m) {
    const now = new Date();
    const y = now.getUTCFullYear();
    const mo = now.getUTCMonth() + 1;
    return mo >= 4 ? `${y}-${String(y + 1).slice(-2)}` : `${y - 1}-${String(y).slice(-2)}`;
  }
  const y = Number(m[1]), mo = Number(m[2]);
  return mo >= 4 ? `${y}-${String(y + 1).slice(-2)}` : `${y - 1}-${String(y).slice(-2)}`;
}

function quarterPeriods(fy, quarter) {
  const startYear = Number(String(fy).split('-')[0]);
  if (!Number.isFinite(startYear)) return [];
  if (quarter === 'Q1') return [`${startYear}-04`, `${startYear}-05`, `${startYear}-06`];
  if (quarter === 'Q2') return [`${startYear}-07`, `${startYear}-08`, `${startYear}-09`];
  if (quarter === 'Q3') return [`${startYear}-10`, `${startYear}-11`, `${startYear}-12`];
  return [`${startYear + 1}-01`, `${startYear + 1}-02`, `${startYear + 1}-03`];
}

export function registerPayrollLeaveAutomation(app, { db, auth, can, wrap, audit }) {
  // ── 1. Automated Leave Accrual & Year-End Rollover Engine ───────────────────
  app.get('/api/leave/accrual-rules', auth, can('leave.read'), wrap(async (req, res) => {
    const [types, rules, runs] = await requestScopedDb(db,req.user).transaction(async q => [
      await q("SELECT id, code, name, paid, tracks_balance FROM leave_types WHERE company_id=? AND status='Active' AND tracks_balance=1 ORDER BY name", [req.user.company_id]),
      await q('SELECT * FROM leave_accrual_rules WHERE company_id=?', [req.user.company_id]),
      await q(
        `SELECT r.*, t.code AS leave_code, t.name AS leave_name, u.display_name AS executed_by_name
         FROM leave_accrual_runs r
         JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id
         LEFT JOIN users u ON u.id=r.executed_by
         WHERE r.company_id=?
         ORDER BY r.executed_at DESC
         LIMIT 40`,
        [req.user.company_id]
      ),
    ]);
    const ruleMap = new Map(rules.map(r => [r.leave_type_id, r]));
    res.json({
      rules: types.map(t => {
        const r = ruleMap.get(t.id);
        return {
          leaveTypeId: t.id,
          code: t.code,
          name: t.name,
          cadence: r?.cadence || 'monthly',
          creditDays: Number(r?.credit_days ?? 1.5),
          maxBalance: Number(r?.max_balance ?? 30),
          carryForwardCap: Number(r?.carry_forward_cap ?? 15),
          lapseExcess: r ? Boolean(r.lapse_excess) : true,
          enabled: r ? Boolean(r.enabled) : false,
          updatedAt: r?.updated_at || null,
        };
      }),
      runs: runs.map(r => ({
        ...r,
        employees_processed: Number(r.employees_processed || 0),
        total_days_credited: Number(r.total_days_credited || 0),
        total_days_lapsed: Number(r.total_days_lapsed || 0),
      })),
    });
  }));

  app.put('/api/leave/accrual-rules/:leaveTypeId', auth, can('leave.admin'), wrap(async (req, res) => {
    const leaveTypeId = z.string().uuid().parse(req.params.leaveTypeId);
    const d = z.object({
      cadence: z.enum(['monthly', 'quarterly', 'annual']).default('monthly'),
      creditDays: z.coerce.number().min(0).max(60),
      maxBalance: z.coerce.number().min(0).max(365),
      carryForwardCap: z.coerce.number().min(0).max(365),
      lapseExcess: z.boolean().default(true),
      enabled: z.boolean().default(true),
    }).parse(req.body);
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const lt = await q("SELECT id FROM leave_types WHERE id=? AND company_id=? AND tracks_balance=1", [leaveTypeId, req.user.company_id]);
      if (!lt.length) throw fail('Tracked leave type not found.', 404);
      const existing = await q('SELECT id FROM leave_accrual_rules WHERE company_id=? AND leave_type_id=?', [req.user.company_id, leaveTypeId]);
      if (existing.length) {
        await q(
          'UPDATE leave_accrual_rules SET cadence=?, credit_days=?, max_balance=?, carry_forward_cap=?, lapse_excess=?, enabled=?, updated_by=?, updated_at=? WHERE id=? AND company_id=?',
          [d.cadence, d.creditDays, d.maxBalance, d.carryForwardCap, d.lapseExcess ? 1 : 0, d.enabled ? 1 : 0, req.user.id, now, existing[0].id, req.user.company_id]
        );
      } else {
        await q(
          'INSERT INTO leave_accrual_rules(id,company_id,leave_type_id,cadence,credit_days,max_balance,carry_forward_cap,lapse_excess,enabled,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          [randomUUID(), req.user.company_id, leaveTypeId, d.cadence, d.creditDays, d.maxBalance, d.carryForwardCap, d.lapseExcess ? 1 : 0, d.enabled ? 1 : 0, req.user.id, now]
        );
      }
      await audit(q, req.user, 'leave.accrual_rule_updated', leaveTypeId);
    });
    res.json({ leaveTypeId, ...d, updatedAt: now });
  }));

  app.post('/api/leave/accrual-rules/preview', auth, can('leave.read'), wrap(async (req, res) => {
    const d = z.object({
      leaveTypeId: z.string().uuid(),
      runKind: z.enum(['accrual', 'year_end_rollover']),
      periodKey: z.string().trim().min(4).max(20),
    }).parse(req.body);
    res.json(await computeRuleAccrualPlan(requestScopedDb(db,req.user).query, req.user.company_id, d));
  }));

  app.post('/api/leave/accrual-rules/run', auth, can('leave.admin'), wrap(async (req, res) => {
    const d = z.object({
      leaveTypeId: z.string().uuid(),
      runKind: z.enum(['accrual', 'year_end_rollover']),
      periodKey: z.string().trim().min(4).max(20),
    }).parse(req.body);

    let summary = null;
    await requestScopedDb(db,req.user).transaction(async q => {
      // Serialize concurrent rule runs for the same company so duplicate periodKey returns 409.
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      summary = await executeRuleAccrualRun(q, {
        companyId: req.user.company_id,
        actorId: req.user.id,
        leaveTypeId: d.leaveTypeId,
        runKind: d.runKind,
        periodKey: d.periodKey,
        throwIfAlreadyExecuted: true,
      });
      await audit(q, req.user, `leave.${d.runKind}_executed`, `${summary.leaveCode}:${d.periodKey}:n=${summary.employeesProcessed}`);
    });

    res.status(201).json(summary);
  }));

  // ── 2. Extra Indian Statutory Compliance: PT Slabs, LWF, Form 24Q, Gratuity, Bonus ───
  app.get('/api/payroll/statutory/pt-slabs', auth, can('payroll.read'), wrap(async (req, res) => {
    await requestScopedDb(db,req.user).transaction(async q => ensureDefaultPtSlabs(q, req.user.company_id, req.user.id));
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT * FROM pt_state_slabs WHERE company_id=? ORDER BY state_code ASC, specific_month DESC, min_gross ASC',
      [req.user.company_id]
    );
    res.json(rows.map(r => ({
      id: r.id,
      stateCode: r.state_code,
      minGross: decimalToNumberExact(r.min_gross ?? 0),
      maxGross: r.max_gross === null || r.max_gross === undefined ? null : decimalToNumberExact(r.max_gross),
      taxAmount: decimalToNumberExact(r.tax_amount ?? 0),
      specificMonth: r.specific_month === null || r.specific_month === undefined ? null : Number(r.specific_month),
      genderFilter: r.gender_filter || 'ALL',
      active: Boolean(r.active),
    })));
  }));

  app.put('/api/payroll/statutory/pt-slabs', auth, can('payroll.prepare', 'payroll.close'), wrap(async (req, res) => {
    const d = z.object({
      stateCode: z.string().trim().min(2).max(16),
      slabs: z.array(z.object({
        minGross: z.coerce.number().min(0),
        maxGross: z.coerce.number().min(0).nullable().optional(),
        taxAmount: z.coerce.number().min(0).max(5000),
        specificMonth: z.coerce.number().int().min(1).max(12).nullable().optional(),
        genderFilter: z.enum(['ALL', 'M', 'F']).default('ALL'),
        active: z.boolean().default(true),
      })).min(1).max(40),
    }).parse(req.body);
    const code = d.stateCode.toUpperCase();
    for (const [idx,row] of d.slabs.entries()) {
      if (row.maxGross != null && row.maxGross < row.minGross) throw fail('The upper salary limit must cover the lower limit.',400);
      if (row.active && d.slabs.slice(0,idx).some(other => other.active &&
          other.genderFilter === row.genderFilter && (other.specificMonth ?? null) === (row.specificMonth ?? null) &&
          other.minGross <= (row.maxGross ?? Infinity) && row.minGross <= (other.maxGross ?? Infinity)))
        throw fail('Active tax bands for the same category and month cannot overlap.',400);
    }
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await ensureDefaultPtSlabs(q, req.user.company_id, req.user.id);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_pt_state_slabs ?, ?', [code, req.user.company_id]);
      else await q('DELETE FROM pt_state_slabs WHERE company_id=? AND state_code=?', [req.user.company_id, code]);
      for (const s of d.slabs) {
        await q(
          `INSERT INTO pt_state_slabs(id,company_id,state_code,min_gross,max_gross,tax_amount,specific_month,gender_filter,active,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), req.user.company_id, code, s.minGross, s.maxGross ?? null, s.taxAmount, s.specificMonth ?? null, s.genderFilter, s.active ? 1 : 0, req.user.id, now]
        );
      }
      await audit(q, req.user, 'payroll.pt_slabs_updated', `${code}:count=${d.slabs.length}`);
    });
    res.json({ stateCode: code, count: d.slabs.length, updatedAt: now });
  }));

  async function getLwfConfig(q, companyId) {
    const rows = await q('SELECT * FROM lwf_state_configs WHERE company_id=?', [companyId]);
    const r = rows[0];
    const st = r?.state_code || 'KA';
    return {
      stateCode: st,
      stateName: LWF_STATE_PRESETS[st]?.state || 'Karnataka',
      employeeContribution: decimalToNumberExact(r?.employee_contribution ?? 50),
      employerContribution: decimalToNumberExact(r?.employer_contribution ?? 100),
      frequency: r?.frequency || 'annual',
      applicableMonths: r?.applicable_months || LWF_STATE_PRESETS[st]?.applicableMonths || '12',
      enabled: r ? Number(r.enabled ?? 1) !== 0 : false,
      bonusPct: decimalToNumberExact(r?.bonus_pct ?? 8.33),
      bonusWageCeiling: decimalToNumberExact(r?.bonus_wage_ceiling ?? 21000),
      presets: LWF_STATE_PRESETS,
      overrides: (await loadPayrollStateRules(q,companyId))?.welfare ?? {},
    };
  }

  app.get('/api/payroll/statutory/lwf-config', auth, can('payroll.read'), wrap(async (req, res) => {
    res.json(await getLwfConfig(requestScopedDb(db,req.user).query, req.user.company_id));
  }));

  app.put('/api/payroll/statutory/lwf-config', auth, can('payroll.prepare', 'payroll.close'), wrap(async (req, res) => {
    const d = z.object({
      stateCode: z.string().trim().min(2).max(16),
      stateOnly: z.boolean().default(false),
      employeeContribution: z.coerce.number().min(0).max(500),
      employerContribution: z.coerce.number().min(0).max(1500),
      frequency: z.enum(['monthly', 'half_yearly', 'annual']).default('annual'),
      applicableMonths: z.string().trim().max(40).optional(),
      enabled: z.boolean().default(true),
      bonusPct: z.coerce.number().min(8.33).max(20).default(8.33),
      bonusWageCeiling: z.coerce.number().min(7000).max(100000).default(21000),
    }).parse(req.body);
    const now = new Date().toISOString();
    const stCode = d.stateCode.toUpperCase();
    const monthsVal = d.applicableMonths || (d.frequency === 'monthly' ? '1,2,3,4,5,6,7,8,9,10,11,12' : d.frequency === 'half_yearly' ? '6,12' : '12');
    const months = monthsVal.split(',');
    if (!months.every(m=>/^(?:[1-9]|1[0-2])$/.test(m)) || new Set(months).size!==months.length ||
        months.length!==({monthly:12,half_yearly:2,annual:1})[d.frequency]) throw fail('Select contribution months matching the frequency.',400);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c=req.user.company_id;
      const existing = await q('SELECT company_id,state_code FROM lwf_state_configs WHERE company_id=?', [c]);
      if (d.stateOnly) {
        if (!existing.length || existing[0].state_code===stCode || !/^[A-Z]{2}$/.test(stCode))
          throw fail('Choose a different state from the company default.',400);
        const [row]=await q('SELECT data,updated_at FROM company_settings WHERE company_id=?',[c]);
        const data=JSON.parse(row?.data || '{}');
        const rules=data.payrollStateRules ??= {welfare:{}};
        rules.welfare ??= {};
        rules.welfare[stCode]={employee_contribution:d.employeeContribution,employer_contribution:d.employerContribution,
          applicable_months:monthsVal,frequency:d.frequency};
        const json=JSON.stringify(data);
        if (row) {
          await q('UPDATE company_settings SET data=?,updated_by=?,updated_at=? WHERE company_id=? AND updated_at=?',[json,req.user.id,now,c,row.updated_at]);
          const [saved]=await q('SELECT data FROM company_settings WHERE company_id=?',[c]);
          if(saved?.data!==json)throw fail('Settings changed. Reload and retry.',409);
        } else await q('INSERT INTO company_settings(company_id,data,updated_by,updated_at) VALUES(?,?,?,?)',[c,json,req.user.id,now]);
        await loadPayrollStateRules(q,c);
        await audit(q,req.user,'payroll.welfare_override_updated',stCode);
        return;
      }
      if (existing.length) {
        await q(
          'UPDATE lwf_state_configs SET state_code=?, employee_contribution=?, employer_contribution=?, frequency=?, applicable_months=?, enabled=?, bonus_pct=?, bonus_wage_ceiling=?, updated_by=?, updated_at=? WHERE company_id=?',
          [stCode, d.employeeContribution, d.employerContribution, d.frequency, monthsVal, d.enabled ? 1 : 0, d.bonusPct, d.bonusWageCeiling, req.user.id, now, req.user.company_id]
        );
      } else {
        await q(
          'INSERT INTO lwf_state_configs(company_id,state_code,employee_contribution,employer_contribution,frequency,applicable_months,enabled,bonus_pct,bonus_wage_ceiling,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          [req.user.company_id, stCode, d.employeeContribution, d.employerContribution, d.frequency, monthsVal, d.enabled ? 1 : 0, d.bonusPct, d.bonusWageCeiling, req.user.id, now]
        );
      }
      await audit(q, req.user, 'payroll.lwf_bonus_config_updated', stCode);
    });
    res.json(await getLwfConfig(requestScopedDb(db,req.user).query, req.user.company_id));
  }));

  async function buildLwfReport(q, companyId, period) {
    const cfg = await getLwfConfig(q, companyId);
    const rules = Object.keys(cfg.overrides).length ? {welfare:cfg.overrides} : null;
    const month = Number((period || new Date().toISOString().slice(0,7)).slice(5,7));
    const emps = await q(
      `SELECT e.id, e.employee_number, e.display_name, s.name AS site_name, s.state AS site_state,
        COALESCE(sal.monthly_gross, 0) AS monthly_gross
       FROM employees e
       LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_to IS NULL
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
       LEFT JOIN employee_salary_structures sal ON sal.employee_id=e.id AND sal.company_id=e.company_id AND sal.status='Active'
       WHERE e.company_id=? AND e.status='Active'
       ORDER BY e.display_name`,
      [companyId]
    );
    const rows = emps.map(e => {
      const fund = welfareForSite({...cfg,state_code:cfg.stateCode,employee_contribution:cfg.employeeContribution,
        employer_contribution:cfg.employerContribution},rules,e.site_state);
      const due = isLwfApplicableMonth(fund,month) && Number(e.monthly_gross)>0;
      const employeeShare = due ? fund.employee_contribution : 0;
      const employerShare = due ? fund.employer_contribution : 0;
      return {
      employeeId: e.id,
      employeeNumber: e.employee_number,
      displayName: e.display_name,
      siteName: e.site_name || 'Main site',
      monthlyGross: round2(e.monthly_gross),
      stateName: LWF_STATE_PRESETS[fund.state_code]?.state || fund.state_code,
      frequency: fund.frequency, employeeShare, employerShare,
      totalContribution: addExact([employeeShare, employerShare]),
      };
    });
    return {
      period: period || new Date().toISOString().slice(0, 7),
      config: cfg,
      totals: {
        employees: rows.length,
        employeeTotal: addExact(rows.map(r => r.employeeShare)),
        employerTotal: addExact(rows.map(r => r.employerShare)),
        grandTotal: addExact(rows.map(r => r.totalContribution)),
      },
      rows,
    };
  }

  app.get('/api/payroll/statutory/lwf', auth, can('payroll.read'), wrap(async (req, res) => {
    res.json(await buildLwfReport(requestScopedDb(db,req.user).query, req.user.company_id, String(req.query.period || '')));
  }));

  app.get('/api/payroll/statutory/lwf.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const rep = await buildLwfReport(requestScopedDb(db,req.user).query, req.user.company_id, String(req.query.period || ''));
    const lines = [['Employee Code', 'Employee Name', 'Site', 'State', 'Frequency', 'Monthly Gross', 'Employee LWF', 'Employer LWF', 'Total LWF'].map(csvCell).join(',')];
    for (const r of rep.rows) {
      lines.push([r.employeeNumber, r.displayName, r.siteName, r.stateName, r.frequency, r.monthlyGross, r.employeeShare, r.employerShare, r.totalContribution].map(csvCell).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="lwf-register-${rep.config.stateCode}-${rep.period}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));

  function extractTds(deductionsJson) {
    let arr;
    try { arr = JSON.parse(deductionsJson || '[]'); } catch { return 0; }
    if (!Array.isArray(arr)) return 0;
    const amounts = arr.filter(item => {
      const code = String(item?.code || '').toUpperCase();
      const name = String(item?.name || '').toLowerCase();
      return ['TDS','RETRO_TDS','IT','INCOME_TAX'].includes(code) || (!code && /\b(tds|income tax)\b/.test(name));
    }).map(item => item?.amount ?? 0);
    return addExact(amounts);
  }

  async function buildForm24QReport(q, companyId, params) {
    const value = params.fy ?? financialYearFor();
    const year = Number(String(value).slice(0,4));
    const fy = year + '-' + String(year + 1).slice(-2);
    if (!Number.isInteger(year) || year < 1000 || year > 9998 ||
        (value !== fy && value !== year+'-'+(year+1))) throw fail('Use consecutive financial years like 2026-27.');
    const quarters = ['Q1','Q2','Q3','Q4'];
    const quarter = params.quarter ?? quarters[Math.floor(((new Date().getUTCMonth()+9)%12)/3)];
    if (!quarters.includes(quarter)) throw fail('Select Q1, Q2, Q3 or Q4.');
    const preview = params.preview === '1';
    const periods = quarterPeriods(fy, quarter);
    const yearSlips = await q(
      `SELECT p.employee_id, p.bank_snapshot_json, r.period, r.status, p.status AS slip_status, p.total_earnings, p.deductions_json
       FROM payslips p
       JOIN payroll_runs r ON r.id=p.payroll_run_id AND r.company_id=p.company_id
       WHERE p.company_id=? AND r.period BETWEEN ? AND ? AND r.status IN ('Approved','Published','Draft')
       ORDER BY r.period DESC, p.employee_id`,
      [companyId, year+'-04', (year+1)+'-03']
    );
    const included = yearSlips.filter(s => s.status !== 'Draft' && s.slip_status === s.status);
    const published = included.filter(s => s.status === 'Published');
    const blockers = new Set();
    const pans = new Map();
    const identities = new Map();
    const monthly = periods.map(period => {
      const paid = published.filter(s => s.period === period);
      if (!paid.length) blockers.add(period + ' has no published payslips.');
      if (yearSlips.some(s => s.period === period && (s.status !== 'Published' || s.slip_status !== 'Published')))
        blockers.add(period + ' has held or unpublished payroll.');
      for (const s of paid) {
        const snap = JSON.parse(s.bank_snapshot_json || '{}') || {};
        const pan = String(snap.panNumber || '').trim().toUpperCase();
        const code = snap.employeeNumber || 'Unknown employee';
        if (!snap.employeeNumber || !snap.displayName) blockers.add(period + ' has incomplete employee details.');
        if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) blockers.add(code + ' has a missing or invalid PAN.');
        else {
          if (pans.has(pan) && pans.get(pan) !== s.employee_id) blockers.add(code + ' shares a PAN with another employee.');
          if (identities.has(s.employee_id) && identities.get(s.employee_id) !== pan) blockers.add(code + ' has inconsistent PANs.');
          pans.set(pan,s.employee_id);
          identities.set(s.employee_id,pan);
        }
        if (extractTds(s.deductions_json) < 0) blockers.add(code + ' has a negative TDS adjustment to review.');
      }
      return {period, tds: addExact(paid.map(s => extractTds(s.deductions_json)))};
    });
    const reconciliation = quarters.map(key => {
      const months = quarterPeriods(fy,key);
      const paid = published.filter(s => months.includes(s.period));
      const covered = new Set(paid.map(s => s.period));
      return {
        quarter: key,
        missingPeriods: months.filter(m => !covered.has(m)),
        grossPaid: addExact(paid.map(s => s.total_earnings)),
        tdsDeducted: addExact(paid.map(s => extractTds(s.deductions_json))),
      };
    });
    const slips = (preview ? included : published).filter(s => periods.includes(s.period));
    const byEmp = new Map();
    for (const s of slips) {
      const snap = JSON.parse(s.bank_snapshot_json || '{}') || {};
      const cur = byEmp.get(s.employee_id) || {
        employeeId: s.employee_id,
        employeeNumber: snap.employeeNumber,
        displayName: snap.displayName,
        panNumber: snap.panNumber || 'MISSING',
        taxRegime: snap.taxRegime || 'new',
        monthsIncluded: 0,
        grossPaid: 0,
        tdsDeducted: 0,
      };
      cur.monthsIncluded += 1;
      cur.grossPaid = addExact([cur.grossPaid, s.total_earnings ?? 0]);
      cur.tdsDeducted = addExact([cur.tdsDeducted, extractTds(s.deductions_json)]);
      if (snap.taxRegime && snap.taxRegime !== cur.taxRegime) cur.taxRegime = 'mixed';
      byEmp.set(s.employee_id, cur);
    }
    const rows = [...byEmp.values()];
    const missingPan = rows.filter(r => r.panNumber === 'MISSING').length;
    return {
      financialYear: fy,
      quarter,
      preview,
      filing: {companyId, monthly, blockers:[...blockers]},
      reconciliation,
      yearTotals: {
        grossPaid: addExact(reconciliation.map(r => r.grossPaid)),
        tdsDeducted: addExact(reconciliation.map(r => r.tdsDeducted)),
      },
      periods,
      totals: {
        deductees: rows.length,
        grossPaid: addExact(rows.map(r => r.grossPaid)),
        tdsDeducted: addExact(rows.map(r => r.tdsDeducted)),
        missingPanCount: missingPan,
      },
      rows,
    };
  }

  app.get('/api/payroll/statutory/form24q', auth, can('payroll.read'), wrap(async (req, res) => {
    res.json(await buildForm24QReport(requestScopedDb(db,req.user).query, req.user.company_id, req.query));
  }));

  app.get('/api/payroll/statutory/form24q.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const rep = await buildForm24QReport(requestScopedDb(db,req.user).query, req.user.company_id, req.query);
    const lines = [['Employee Code', 'Employee Name', 'PAN', 'Regime', 'Months', 'Quarterly Gross (INR)', 'TDS Deducted (INR)', 'Financial Year', 'Quarter', 'Scope'].map(csvCell).join(',')];
    for (const r of rep.rows) {
      lines.push([r.employeeNumber, r.displayName, r.panNumber, r.taxRegime, r.monthsIncluded, r.grossPaid, r.tdsDeducted, rep.financialYear, rep.quarter, rep.preview ? 'PREVIEW including approved' : 'Published'].map(csvCell).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="form24q-${rep.financialYear}-${rep.quarter}${rep.preview ? "-preview" : ""}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));

  app.get('/api/payroll/statutory/gratuity', auth, can('payroll.read'), wrap(async (req, res) => {
    res.json(await buildGratuityReport(requestScopedDb(db,req.user).query, req.user.company_id));
  }));

  app.get('/api/payroll/statutory/gratuity.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const rep = await buildGratuityReport(requestScopedDb(db,req.user).query, req.user.company_id);
    const lines = [['Employee Code', 'Employee Name', 'Hire Date', 'Tenure (Yrs)', 'Completed Yrs', 'Eligible (5Y Rule)', 'Monthly Basic (INR)', 'Gratuity Provision (INR)'].map(csvCell).join(',')];
    for (const r of rep.rows) {
      lines.push([r.employeeNumber, r.displayName, r.hireDate, r.tenureYears, r.completedYears, r.eligible ? 'Yes' : 'Accruing', r.basicMonthly, r.accruedProvision].map(csvCell).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="gratuity-provision-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));

  async function buildBonusReport(q, companyId, fyParam) {
    const cfg = await getLwfConfig(q, companyId);
    const fy = fyParam || financialYearFor();
    const emps = await q(
      `SELECT e.id, e.employee_number, e.display_name, sal.monthly_gross, sal.components_json
       FROM employees e
       LEFT JOIN employee_salary_structures sal ON sal.employee_id=e.id AND sal.company_id=e.company_id AND sal.status='Active'
       WHERE e.company_id=? AND e.status='Active'
       ORDER BY e.display_name`,
      [companyId]
    );
    const rows = emps.map(e => {
      const basicMonthly = extractBasicMonthly(e.components_json, e.monthly_gross);
      const eligible = basicMonthly > 0 && basicMonthly <= cfg.bonusWageCeiling;
      // Payment of Bonus Act calculation ceiling is max(7000, basicMonthly capped at 7000) when eligible
      const calcWageMonthly = eligible ? Math.min(basicMonthly, 7000) : 0;
      const annualBonus = eligible ? productDivExact([calcWageMonthly, 12, cfg.bonusPct], 100) : 0;
      return {
        employeeId: e.id,
        employeeNumber: e.employee_number,
        displayName: e.display_name,
        monthlyGross: round2(e.monthly_gross),
        basicMonthly,
        eligible,
        calcWageMonthly,
        bonusPct: cfg.bonusPct,
        annualBonus,
      };
    });
    return {
      financialYear: fy,
      bonusPct: cfg.bonusPct,
      wageCeiling: cfg.bonusWageCeiling,
      totals: {
        employees: rows.length,
        eligibleCount: rows.filter(r => r.eligible).length,
        totalBonusPayable: addExact(rows.map(r => r.annualBonus)),
      },
      rows,
    };
  }

  app.get('/api/payroll/statutory/bonus', auth, can('payroll.read'), wrap(async (req, res) => {
    res.json(await buildBonusReport(requestScopedDb(db,req.user).query, req.user.company_id, String(req.query.fy || '')));
  }));

  app.get('/api/payroll/statutory/bonus.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const rep = await buildBonusReport(requestScopedDb(db,req.user).query, req.user.company_id, String(req.query.fy || ''));
    const lines = [['Employee Code', 'Employee Name', 'Monthly Gross', 'Monthly Basic', 'Eligible', 'Calc Wage/Mo', 'Bonus %', 'Annual Statutory Bonus (INR)'].map(csvCell).join(',')];
    for (const r of rep.rows) {
      lines.push([r.employeeNumber, r.displayName, r.monthlyGross, r.basicMonthly, r.eligible ? 'Yes' : 'Above Ceiling', r.calcWageMonthly, r.bonusPct, r.annualBonus].map(csvCell).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="statutory-bonus-${rep.financialYear}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));

  // ── 3. Payroll Variance & Pre-Seal Audit Report ─────────────────────────────
  async function buildVarianceReport(q, companyId, runId) {
    const runs = await q('SELECT * FROM payroll_runs WHERE id=? AND company_id=?', [runId, companyId]);
    if (!runs.length) throw fail('Payroll run not found.', 404);
    const currentRun = runs[0];
    const prevRuns = await q(
      'SELECT * FROM payroll_runs WHERE company_id=? AND period<? ORDER BY period DESC, generated_at DESC LIMIT 1',
      [companyId, currentRun.period]
    );
    const prevRun = prevRuns[0] || null;

    async function readVarianceSlips(run) {
      if (!run) return [];
      const slips = await q('SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=? ORDER BY employee_id', [companyId, run.id]);
      return snapshotRows(slips);
    }
    const currSlips = await readVarianceSlips(currentRun);
    const prevSlips = await readVarianceSlips(prevRun);
    const prevMap = new Map(prevSlips.map(s => [s.employee_id, s]));
    const currMap = new Map(currSlips.map(s => [s.employee_id, s]));
    const rows = [];
    let newJoiners = 0;
    let exits = 0;
    let largeSpikes = 0;
    let complianceWarnings = 0;

    for (const c of currSlips) {
      const p = prevMap.get(c.employee_id);
      const currGross = round2(c.gross_earnings);
      const prevGross = p ? round2(p.gross_earnings) : 0;
      const currNet = round2(c.net_pay);
      const prevNet = p ? round2(p.net_pay) : 0;
      const netDelta = subExact(currNet, prevNet);
      const netDeltaPct = prevNet > 0 ? mulDivExact(netDelta, 100, prevNet) : (p ? 0 : 100);

      const flags = [];
      if (!p && prevRun) { flags.push('New Joiner'); newJoiners++; }
      else if (p && Math.abs(netDeltaPct) >= 10) { flags.push(netDelta > 0 ? `+${netDeltaPct}% Net Jump` : `${netDeltaPct}% Net Drop`); largeSpikes++; }
      if (!c.bank_account_no || !c.bank_ifsc) { flags.push('Missing Bank/IFSC'); complianceWarnings++; }
      if (!c.uan_number && JSON.parse(c.deductions_json || '[]').some(d => d.code === 'PF_EE' && d.amount > 0)) { flags.push('Missing UAN'); complianceWarnings++; }
      if (extractTds(c.deductions_json) > 0 && !c.pan_number) { flags.push('Missing PAN'); complianceWarnings++; }

      rows.push({
        employeeId: c.employee_id,
        employeeNumber: c.employee_number,
        displayName: c.display_name,
        category: !p && prevRun ? 'New Joiner' : (Math.abs(netDeltaPct) >= 10 ? 'Variance Alert' : 'Normal'),
        prevGross,
        currGross,
        grossDelta: subExact(currGross, prevGross),
        prevNet,
        currNet,
        netDelta,
        netDeltaPct,
        flags,
      });
    }

    for (const p of prevSlips) {
      if (currMap.has(p.employee_id)) continue;
      exits++;
      rows.push({
        employeeId: p.employee_id,
        employeeNumber: p.employee_number,
        displayName: p.display_name,
        category: 'Exited / Missing',
        prevGross: round2(p.gross_earnings),
        currGross: 0,
        grossDelta: subExact(0, p.gross_earnings ?? 0),
        prevNet: round2(p.net_pay),
        currNet: 0,
        netDelta: subExact(0, p.net_pay ?? 0),
        netDeltaPct: -100,
        flags: ['Not in current run'],
      });
    }

    const totalCurrGross = addExact(currSlips.map(r => r.gross_earnings ?? 0));
    const totalPrevGross = addExact(prevSlips.map(r => r.gross_earnings ?? 0));
    const totalCurrNet = addExact(currSlips.map(r => r.net_pay ?? 0));
    const totalPrevNet = addExact(prevSlips.map(r => r.net_pay ?? 0));

    return {
      currentRun: { id: currentRun.id, period: currentRun.period, status: currentRun.status },
      previousRun: prevRun ? { id: prevRun.id, period: prevRun.period, status: prevRun.status } : null,
      summary: {
        currHeadcount: currSlips.length,
        prevHeadcount: prevSlips.length,
        totalCurrGross,
        totalPrevGross,
        grossDelta: subExact(totalCurrGross, totalPrevGross),
        totalCurrNet,
        totalPrevNet,
        netDelta: subExact(totalCurrNet, totalPrevNet),
        newJoiners,
        exits,
        largeSpikes,
        complianceWarnings,
      },
      rows,
    };
  }

  app.get('/api/payroll-runs/:id/variance', auth, can('payroll.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    res.json(await buildVarianceReport(requestScopedDb(db,req.user).query, req.user.company_id, id));
  }));

  app.get('/api/payroll-runs/:id/variance.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rep = await buildVarianceReport(requestScopedDb(db,req.user).query, req.user.company_id, id);
    const lines = [['Employee Code', 'Employee Name', 'Category', 'Prev Gross', 'Curr Gross', 'Gross Delta', 'Prev Net', 'Curr Net', 'Net Delta', 'Net %', 'Audit Flags'].map(csvCell).join(',')];
    for (const r of rep.rows) {
      lines.push([r.employeeNumber, r.displayName, r.category, r.prevGross, r.currGross, r.grossDelta, r.prevNet, r.currNet, r.netDelta, `${r.netDeltaPct}%`, r.flags.join('; ')].map(csvCell).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="payroll-variance-${rep.currentRun.period}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));
}
