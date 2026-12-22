import {requestScopedDb} from './db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { computeStructureBreakdown, DEFAULT_TEMPLATE_COMPONENTS, estimateMonthlyTds, resolveEffectivePf } from './salary-payroll.js';
import { getEffectiveManagerEmployeeIds } from './security-governance.js';
import { round2Exact, round0Exact, decimalToNumberExact, addExact, subExact, mulExact, productDivExact, percentOfExact } from '../shared/finance/exactDecimal.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.').refine(value => {
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}, 'Choose a valid effective date.');
const optText = max => z.string().trim().max(max).optional().nullable().or(z.literal('').transform(() => null));
const round2 = n => round2Exact(n ?? 0);
const round0 = n => round0Exact(n ?? 0);

export const REVISION_REASONS = [
  'Annual Merit',
  'Promotion',
  'Market Correction',
  'Confirmation',
  'Role Change',
];

export const APPROVAL_CHAINS = [
  'manager_hr_finance',
  'hr_finance',
  'hr_only',
];

function safeJson(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function dayBefore(ymd) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function assertPayrollRevisionAllowed(req) {
  const mode = req.features?.payrollMode || 'attendance_only';
  if (!['basic', 'full'].includes(mode)) {
    throw fail('Compensation revisions require Basic Salary or Full Payroll mode.', 403);
  }
}

function firstApprovalStage(chain) {
  if (chain === 'hr_only') return 'HR';
  if (chain === 'hr_finance') return 'HR';
  return 'Manager';
}

function nextStageAfterApprove(chain, currentStatus) {
  if (chain === 'hr_only') {
    return { status: 'Approved', stage: 'Approved' };
  }
  if (chain === 'hr_finance') {
    if (currentStatus === 'Pending Approval' || currentStatus === 'Manager Approved') {
      return { status: 'HR Approved', stage: 'Finance' };
    }
    return { status: 'Approved', stage: 'Approved' };
  }
  // manager_hr_finance
  if (currentStatus === 'Pending Approval') {
    return { status: 'Manager Approved', stage: 'HR' };
  }
  if (currentStatus === 'Manager Approved') {
    return { status: 'HR Approved', stage: 'Finance' };
  }
  return { status: 'Approved', stage: 'Approved' };
}

async function loadCompanyPfPolicy(q, companyId) {
  const rows = await q('SELECT pf_calculation_basis, pf_wage_ceiling FROM companies WHERE id=?', [companyId]);
  const rawBasis = rows[0]?.pf_calculation_basis;
  const calculationBasis = ['full_basic', 'statutory_ceiling', 'employee_specific'].includes(rawBasis)
    ? rawBasis
    : 'statutory_ceiling';
  const wageCeiling = Math.max(1000, decimalToNumberExact(rows[0]?.pf_wage_ceiling ?? 0) || 15000);
  return { calculationBasis, wageCeiling };
}

export async function calculateRetroArrearsPreview(q, companyId, employeeId, effectiveFrom, currentBreakdown, proposedBreakdown, structure, statutoryMode, pfPolicy) {
  const effMonth = effectiveFrom.slice(0, 7);
  const closedSlips = await q(
    `SELECT id, period, calendar_days, payable_days, lop_days, total_earnings, total_deductions, net_pay, earnings_json, deductions_json
     FROM payslips
     WHERE company_id=? AND employee_id=? AND status='Published' AND period>=?
     ORDER BY period ASC`,
    [companyId, employeeId, effMonth]
  );
  if (!closedSlips.length) return [];

  const fullStatutory = statutoryMode === 'full';
  const curMonthlyGross = decimalToNumberExact(currentBreakdown.monthlyGross ?? 0);
  const propMonthlyGross = decimalToNumberExact(proposedBreakdown.monthlyGross ?? 0);
  const curBasic = decimalToNumberExact(currentBreakdown.basicMonthly ?? 0);
  const propBasic = decimalToNumberExact(proposedBreakdown.basicMonthly ?? 0);

  const pfRule = resolveEffectivePf({
    companyBasis: pfPolicy.calculationBasis,
    companyCeiling: pfPolicy.wageCeiling,
    pfEnabled: Number(structure?.pf_enabled ?? 1) === 1,
    pfBasis: structure?.pf_basis || 'inherit',
    pfCapped: Number(structure?.pf_capped ?? 1) === 1,
  });

  const rows = [];
  for (const slip of closedSlips) {
    const calDays = Math.max(1, decimalToNumberExact(slip.calendar_days ?? 0) || 30);
    const lopDays = Math.max(0, decimalToNumberExact(slip.lop_days ?? 0));
    const paidDays = Math.max(0, subExact(calDays, lopDays));
    // If effective_from is mid-month within this period, prorate only the days from effective_from onward
    let numeratorDays = [paidDays];
    let divisorDays = calDays;
    if (slip.period === effMonth) {
      const startDay = Number(effectiveFrom.slice(8, 10)) || 1;
      if (startDay > 1) {
        const eligibleCalDays = Math.max(0, calDays - (startDay - 1));
        numeratorDays = [eligibleCalDays, paidDays];
        divisorDays = mulExact(calDays, calDays, 0);
      }
    }

    const earningsDelta = productDivExact([subExact(propMonthlyGross, curMonthlyGross), ...numeratorDays], divisorDays, 0);
    if (earningsDelta === 0) continue;

    let pfDelta = 0;
    if (fullStatutory && pfRule.enabled) {
      // Apply the ceiling to the month's combined basic, including pre-revision days.
      const previousBasic = productDivExact([curBasic, paidDays], calDays, 0);
      const basicChange = productDivExact([subExact(propBasic, curBasic), ...numeratorDays], divisorDays, 0);
      const contribution = basic => percentOfExact(pfRule.capped ? Math.min(basic, pfRule.ceiling) : basic, 12, 0);
      pfDelta = subExact(contribution(addExact([previousBasic, basicChange])), contribution(previousBasic));
    }

    let tdsDelta = 0;
    if (fullStatutory && structure?.monthly_tds_override === null) {
      const regime = structure?.tax_regime || 'new';
      const oldMonthlyTds = estimateMonthlyTds(mulExact(curMonthlyGross, 12), regime, mulExact(pfRule.enabled ? percentOfExact(pfRule.capped ? Math.min(curBasic, pfRule.ceiling) : curBasic, 12, 0) : 0, 12));
      const newMonthlyTds = estimateMonthlyTds(mulExact(propMonthlyGross, 12), regime, mulExact(pfRule.enabled ? percentOfExact(pfRule.capped ? Math.min(propBasic, pfRule.ceiling) : propBasic, 12, 0) : 0, 12));
      tdsDelta = productDivExact([subExact(newMonthlyTds, oldMonthlyTds), ...numeratorDays], divisorDays, 0);
    }

    const netDelta = round0(subExact(subExact(earningsDelta, pfDelta), tdsDelta));
    rows.push({
      sourcePeriod: slip.period,
      earningsDelta,
      pfDelta,
      tdsDelta,
      netDelta,
    });
  }
  return rows;
}

export function registerCompensationRevisions(app, { db, auth, can, wrap, audit }) {
  const canManageComp = can('payroll.prepare', 'payroll.close', 'people.write');

  const linkedEmployee = async (q, user) => {
    const rows = await q(
      'SELECT e.id, e.employee_number, e.display_name, e.email FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',
      [user.id, user.company_id, 'Active']
    );
    if (!rows.length) throw fail('No active employee profile linked to this account.', 403);
    return rows[0];
  };

  function isHrOrPayrollAdmin(user) {
    const perms = new Set(user.permissions || []);
    return perms.has('payroll.read') || perms.has('payroll.prepare') || perms.has('payroll.close') || perms.has('people.write');
  }

  async function assertManagerOrAdminScope(q, user, employeeId) {
    if (isHrOrPayrollAdmin(user)) return { isAdmin: true };
    if (!user.roles.includes('manager')) throw fail('Insufficient permissions to access compensation revisions.', 403);
    const mgr = await linkedEmployee(q, user);
    if (mgr.id === employeeId) throw fail('You cannot view or manage your own draft compensation revision.', 403);
    const mgrIds = await getEffectiveManagerEmployeeIds(q, user.company_id, mgr.id);
    const rep = await q(
      `SELECT employee_id FROM reporting_lines WHERE company_id=? AND employee_id=? AND manager_employee_id IN (${mgrIds.map(() => '?').join(',')})`,
      [user.company_id, employeeId, ...mgrIds]
    );
    if (!rep.length) throw fail('Employee is not in your reporting team.', 403);
    return { isAdmin: false, managerEmpId: mgr.id };
  }

  async function computeRevisionSnapshot(q, companyId, { employeeId, templateId, incrementPct, proposedAnnualCtc, effectiveFrom, statutoryMode }) {
    const emps = await q('SELECT id, employee_number, display_name, email FROM employees WHERE id=? AND company_id=? AND status=?', [employeeId, companyId, 'Active']);
    if (!emps.length) throw fail('Active employee not found.', 404);

    const activeStructs = await q(
      `SELECT es.*, t.name AS template_name, t.components_json AS tpl_components_json, t.pf_wage_ceiling AS tpl_pf_ceiling
       FROM employee_salary_structures es
       LEFT JOIN salary_templates t ON t.id=es.template_id AND t.company_id=es.company_id
       WHERE es.company_id=? AND es.employee_id=? AND es.status='Active'
       ORDER BY es.effective_from DESC, es.created_at DESC LIMIT 1`,
      [companyId, employeeId]
    );
    const cur = activeStructs[0] || null;
    const pfPolicy = await loadCompanyPfPolicy(q, companyId);

    const chosenTemplateId = templateId || cur?.template_id || null;
    let templateRules = DEFAULT_TEMPLATE_COMPONENTS;
    let pfWageCeiling = pfPolicy.wageCeiling;
    let templateName = cur?.template_name || 'Standard CTC Structure';

    if (chosenTemplateId) {
      const tpls = await q('SELECT id, name, components_json, pf_wage_ceiling FROM salary_templates WHERE id=? AND company_id=?', [chosenTemplateId, companyId]);
      if (tpls.length) {
        templateRules = safeJson(tpls[0].components_json, DEFAULT_TEMPLATE_COMPONENTS);
        pfWageCeiling = decimalToNumberExact(tpls[0].pf_wage_ceiling ?? 0) || pfPolicy.wageCeiling;
        templateName = tpls[0].name;
      }
    } else if (cur?.components_json) {
      const existingComps = safeJson(cur.components_json, []);
      if (existingComps.length && existingComps.every(x => x.calcType)) {
        templateRules = existingComps.map(x => ({
          code: x.code,
          name: x.name,
          calcType: x.calcType,
          value: decimalToNumberExact(x.value ?? 0),
          prorateOnLop: x.prorateOnLop !== false,
        }));
      }
    }

    const currentAnnualCtc = cur ? decimalToNumberExact(cur.annual_ctc ?? 0) : 0;
    let targetAnnualCtc = 0;
    let calcPct = 0;

    if (proposedAnnualCtc !== undefined && proposedAnnualCtc !== null && proposedAnnualCtc > 0) {
      targetAnnualCtc = round0(proposedAnnualCtc);
      calcPct = currentAnnualCtc > 0 ? productDivExact([subExact(targetAnnualCtc, currentAnnualCtc), 100], currentAnnualCtc, 2) : 0;
    } else if (incrementPct !== undefined && incrementPct !== null) {
      if (currentAnnualCtc <= 0) {
        throw fail('Employee has no active CTC structure yet; specify a Proposed Annual CTC instead of % increment.', 400);
      }
      calcPct = round2(incrementPct);
      targetAnnualCtc = productDivExact([currentAnnualCtc, addExact([100, calcPct])], 100, 0);
    } else {
      throw fail('Provide either a % Increment or a Proposed Annual CTC.', 400);
    }

    if (targetAnnualCtc < 12000 || targetAnnualCtc > 500000000) {
      throw fail('Proposed Annual CTC must be between 12,000 and 500,000,000.', 400);
    }

    const statutoryFlags = {
      pfEnabled: cur ? Number(cur.pf_enabled) === 1 : true,
      pfCapped: cur ? Number(cur.pf_capped) === 1 : true,
      pfBasis: cur?.pf_basis || 'inherit',
      pfWageCeiling,
      companyPfBasis: pfPolicy.calculationBasis,
      companyPfWageCeiling: pfPolicy.wageCeiling,
      esiEnabled: cur ? Number(cur.esi_enabled) === 1 : true,
      ptEnabled: cur ? Number(cur.pt_enabled) === 1 : true,
      taxRegime: cur?.tax_regime || 'new',
      monthlyTdsOverride: cur && cur.monthly_tds_override !== null ? decimalToNumberExact(cur.monthly_tds_override) : null,
      statutoryMode,
    };

    // A different proposed template must not reprice the old salary.
    const savedComponents = safeJson(cur?.components_json, []);
    const currentBreakdown = cur
      ? computeStructureBreakdown({
          annualCtc: currentAnnualCtc,
          components: savedComponents.length ? savedComponents : templateRules,
          ...statutoryFlags,
          pfWageCeiling: Number(cur.tpl_pf_ceiling) || pfPolicy.wageCeiling,
        })
      : {
          annualCtc: 0,
          monthlyCtc: 0,
          monthlyGross: 0,
          basicMonthly: 0,
          earnings: [],
          deductions: [],
          employerContributions: [],
          totalDeductions: 0,
          totalEmployerContrib: 0,
          estimatedNetPay: 0,
        };

    if (cur && savedComponents.length) {
      currentBreakdown.monthlyGross = Number(cur.monthly_gross);
      currentBreakdown.earnings = savedComponents;
      currentBreakdown.basicMonthly = Number(savedComponents.find(c => c.code === 'BASIC')?.monthlyAmount ?? currentBreakdown.basicMonthly);
    }
    const proposedBreakdown = computeStructureBreakdown({
      annualCtc: targetAnnualCtc,
      components: templateRules,
      ...statutoryFlags,
    });

    const retroArrears = effectiveFrom
      ? await calculateRetroArrearsPreview(q, companyId, employeeId, effectiveFrom, currentBreakdown, proposedBreakdown, cur, statutoryMode, pfPolicy)
      : [];

    // Build unified component diff table (Current vs Proposed)
    const diffCodes = new Map();
    for (const e of currentBreakdown.earnings) {
      diffCodes.set(e.code, { code: e.code, name: e.name, category: 'earning', currentMonthly: e.monthlyAmount, proposedMonthly: 0 });
    }
    for (const e of proposedBreakdown.earnings) {
      const existing = diffCodes.get(e.code) || { code: e.code, name: e.name, category: 'earning', currentMonthly: 0, proposedMonthly: 0 };
      existing.proposedMonthly = e.monthlyAmount;
      diffCodes.set(e.code, existing);
    }
    for (const ec of currentBreakdown.employerContributions) {
      diffCodes.set(ec.code, { code: ec.code, name: ec.name, category: 'employer_contribution', currentMonthly: ec.amount, proposedMonthly: 0 });
    }
    for (const ec of proposedBreakdown.employerContributions) {
      const existing = diffCodes.get(ec.code) || { code: ec.code, name: ec.name, category: 'employer_contribution', currentMonthly: 0, proposedMonthly: 0 };
      existing.proposedMonthly = ec.amount;
      diffCodes.set(ec.code, existing);
    }
    const componentDiff = [...diffCodes.values()].map(item => ({
      ...item,
      deltaMonthly: round2(item.proposedMonthly - item.currentMonthly),
    }));

    return {
      employee: emps[0],
      currentStructure: cur,
      templateId: chosenTemplateId,
      templateName,
      currentAnnualCtc,
      currentMonthlyGross: cur ? Number(cur.monthly_gross) : 0,
      proposedAnnualCtc: targetAnnualCtc,
      proposedMonthlyGross: proposedBreakdown.monthlyGross,
      incrementPct: calcPct,
      incrementAmount: round2(targetAnnualCtc - currentAnnualCtc),
      currentBreakdown,
      proposedBreakdown,
      componentDiff,
      retroArrears,
      retroTotalEarnings: addExact(retroArrears.map(r => r.earningsDelta)),
      retroTotalNet: addExact(retroArrears.map(r => r.netDelta)),
    };
  }

  // ==================== 1. LIST COMPENSATION REVISIONS ====================
  app.get('/api/compensation/revisions', auth, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const c = req.user.company_id;
    const isAdmin = isHrOrPayrollAdmin(req.user);
    if (!isAdmin && !req.user.roles.includes('manager')) {
      throw fail('Insufficient permissions to view compensation revisions.', 403);
    }

    let where = 'r.company_id=?';
    const params = [c];
    if (!isAdmin) {
      const mgr = await linkedEmployee(requestScopedDb(db,req.user).query, req.user);
      const mgrIds = await getEffectiveManagerEmployeeIds(requestScopedDb(db,req.user).query, c, mgr.id);
      const marks = mgrIds.map(() => '?').join(',');
      where += ` AND r.employee_id<>? AND EXISTS (SELECT 1 FROM reporting_lines rl WHERE rl.company_id=r.company_id AND rl.employee_id=r.employee_id AND rl.manager_employee_id IN (${marks}))`;
      params.push(mgr.id, ...mgrIds);
    }

    const statusFilter = typeof req.query.status === 'string' && req.query.status !== 'All' ? req.query.status : '';
    if (statusFilter) {
      where += ' AND r.status=?';
      params.push(statusFilter);
    }

    const rows = await requestScopedDb(db,req.user).query(
      `SELECT r.*,
              e.employee_number, e.display_name, e.email,
              t.name AS template_name,
              u_sub.display_name AS submitted_by_name,
              u_mgr.display_name AS manager_approved_by_name,
              u_hr.display_name AS hr_approved_by_name,
              u_fin.display_name AS finance_approved_by_name,
              u_pub.display_name AS published_by_name
       FROM compensation_revisions r
       JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id
       LEFT JOIN salary_templates t ON t.id=r.template_id AND t.company_id=r.company_id
       LEFT JOIN users u_sub ON u_sub.id=r.submitted_by
       LEFT JOIN users u_mgr ON u_mgr.id=r.manager_approved_by
       LEFT JOIN users u_hr ON u_hr.id=r.hr_approved_by
       LEFT JOIN users u_fin ON u_fin.id=r.finance_approved_by
       LEFT JOIN users u_pub ON u_pub.id=r.published_by
       WHERE ${where}
       ORDER BY r.created_at DESC LIMIT 300`,
      params
    );

    const arrearsRows = isAdmin
      ? await requestScopedDb(db,req.user).query(
          `SELECT a.*, e.employee_number, e.display_name, r.effective_from, r.revision_reason
           FROM compensation_arrears_queue a
           JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id
           JOIN compensation_revisions r ON r.id=a.revision_id AND r.company_id=a.company_id
           WHERE a.company_id=?
           ORDER BY CASE a.status WHEN 'Queued' THEN 0 ELSE 1 END, a.created_at DESC LIMIT 200`,
          [c]
        )
      : [];

    res.json({
      payrollMode: req.features.payrollMode,
      revisions: rows.map(r => ({
        ...r,
        current_annual_ctc: Number(r.current_annual_ctc),
        current_monthly_gross: Number(r.current_monthly_gross),
        proposed_annual_ctc: Number(r.proposed_annual_ctc),
        proposed_monthly_gross: Number(r.proposed_monthly_gross),
        increment_pct: Number(r.increment_pct),
        increment_amount: Number(r.increment_amount),
        budget_cap_pct: r.budget_cap_pct !== null ? Number(r.budget_cap_pct) : null,
        proposed_components: safeJson(r.proposed_components_json, []),
      })),
      arrearsQueue: arrearsRows.map(a => ({
        ...a,
        earnings_delta: Number(a.earnings_delta),
        pf_delta: Number(a.pf_delta),
        tds_delta: Number(a.tds_delta),
        net_delta: Number(a.net_delta),
      })),
    });
  }));

  // ==================== 2. LIVE PREVIEW (CURRENT VS PROPOSED DIFF + RETRO ESTIMATE) ====================
  app.post('/api/compensation/revisions/preview', auth, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const d = z.object({
      employeeId: z.string().uuid(),
      templateId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
      incrementPct: z.coerce.number().min(-50).max(300).optional().nullable(),
      proposedAnnualCtc: z.coerce.number().min(12000).max(500000000).optional().nullable(),
      effectiveFrom: isoDate.optional(),
    }).parse(req.body);

    await assertManagerOrAdminScope(requestScopedDb(db,req.user).query, req.user, d.employeeId);
    const snap = await computeRevisionSnapshot(requestScopedDb(db,req.user).query, req.user.company_id, {
      ...d,
      statutoryMode: req.features.payrollMode,
    });
    res.json({
      employee: snap.employee,
      templateId: snap.templateId,
      templateName: snap.templateName,
      currentAnnualCtc: snap.currentAnnualCtc,
      currentMonthlyGross: snap.currentMonthlyGross,
      proposedAnnualCtc: snap.proposedAnnualCtc,
      proposedMonthlyGross: snap.proposedMonthlyGross,
      incrementPct: snap.incrementPct,
      incrementAmount: snap.incrementAmount,
      currentEstimatedNetPay: snap.currentBreakdown.estimatedNetPay,
      proposedEstimatedNetPay: snap.proposedBreakdown.estimatedNetPay,
      componentDiff: snap.componentDiff,
      retroArrears: snap.retroArrears,
      retroTotalEarnings: snap.retroTotalEarnings,
      retroTotalNet: snap.retroTotalNet,
    });
  }));

  // ==================== 3. CREATE SINGLE REVISION (DRAFT OR SUBMIT) ====================
  const createRevisionSchema = z.object({
    employeeId: z.string().uuid(),
    templateId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
    incrementPct: z.coerce.number().min(-50).max(300).optional().nullable(),
    proposedAnnualCtc: z.coerce.number().min(12000).max(500000000).optional().nullable(),
    effectiveFrom: isoDate,
    revisionReason: z.enum(REVISION_REASONS),
    internalNotes: optText(600),
    cycleName: optText(120),
    approvalChain: z.enum(APPROVAL_CHAINS).default('manager_hr_finance'),
    budgetCapPct: z.coerce.number().min(0).max(200).optional().nullable(),
    submitImmediately: z.boolean().default(false),
  });

  app.post('/api/compensation/revisions', auth, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const d = createRevisionSchema.parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    let result = null;

    await requestScopedDb(db,req.user).transaction(async q => {
      await assertManagerOrAdminScope(q, req.user, d.employeeId);
      const snap = await computeRevisionSnapshot(q, req.user.company_id, {
        employeeId: d.employeeId,
        templateId: d.templateId,
        incrementPct: d.incrementPct,
        proposedAnnualCtc: d.proposedAnnualCtc,
        effectiveFrom: d.effectiveFrom,
        statutoryMode: req.features.payrollMode,
      });

      const status = d.submitImmediately ? 'Pending Approval' : 'Draft';
      const stage = d.submitImmediately ? firstApprovalStage(d.approvalChain) : 'Draft';

      await q(
        `INSERT INTO compensation_revisions(
          id,company_id,employee_id,cycle_name,current_structure_id,template_id,
          current_annual_ctc,current_monthly_gross,proposed_annual_ctc,proposed_monthly_gross,
          increment_pct,increment_amount,effective_from,revision_reason,internal_notes,
          proposed_components_json,status,approval_chain,current_stage,budget_cap_pct,
          submitted_by,submitted_at,created_by,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, req.user.company_id, d.employeeId, d.cycleName || null, snap.currentStructure?.id || null, snap.templateId || null,
          snap.currentAnnualCtc, snap.currentMonthlyGross, snap.proposedAnnualCtc, snap.proposedMonthlyGross,
          snap.incrementPct, snap.incrementAmount, d.effectiveFrom, d.revisionReason, d.internalNotes || null,
          JSON.stringify(snap.proposedBreakdown.earnings), status, d.approvalChain, stage, d.budgetCapPct ?? null,
          d.submitImmediately ? req.user.id : null, d.submitImmediately ? now : null,
          req.user.id, now, now,
        ]
      );
      await audit(q, req.user, d.submitImmediately ? 'compensation.revision_submitted' : 'compensation.revision_drafted', id);
      result = {
        id,
        status,
        currentStage: stage,
        incrementPct: snap.incrementPct,
        proposedAnnualCtc: snap.proposedAnnualCtc,
        proposedMonthlyGross: snap.proposedMonthlyGross,
        exceedsBudgetCap: d.budgetCapPct !== null && d.budgetCapPct !== undefined ? snap.incrementPct > d.budgetCapPct : false,
      };
    });

    res.status(201).json(result);
  }));

  // ==================== 4. BULK INCREMENT CYCLE ====================
  app.post('/api/compensation/revisions/bulk', auth, canManageComp, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const d = z.object({
      cycleName: z.string().trim().min(2).max(120),
      effectiveFrom: isoDate,
      revisionReason: z.enum(REVISION_REASONS).default('Annual Merit'),
      approvalChain: z.enum(APPROVAL_CHAINS).default('manager_hr_finance'),
      budgetCapPct: z.coerce.number().min(0).max(200).optional().nullable(),
      submitImmediately: z.boolean().default(false),
      items: z.array(z.object({
        employeeId: z.string().uuid(),
        incrementPct: z.coerce.number().min(-50).max(300).optional().nullable(),
        proposedAnnualCtc: z.coerce.number().min(12000).max(500000000).optional().nullable(),
        internalNotes: optText(600),
      })).min(1).max(200),
    }).parse(req.body);

    if (new Set(d.items.map(item => item.employeeId)).size !== d.items.length) {
      throw fail('Each employee can appear only once in a revision cycle.', 400);
    }
    const createdIds = [];
    const now = new Date().toISOString();
    const status = d.submitImmediately ? 'Pending Approval' : 'Draft';
    const stage = d.submitImmediately ? firstApprovalStage(d.approvalChain) : 'Draft';
    let totalAnnualDelta = 0;

    await requestScopedDb(db,req.user).transaction(async q => {
      for (const item of d.items) {
        const snap = await computeRevisionSnapshot(q, req.user.company_id, {
          employeeId: item.employeeId,
          incrementPct: item.incrementPct,
          proposedAnnualCtc: item.proposedAnnualCtc,
          effectiveFrom: d.effectiveFrom,
          statutoryMode: req.features.payrollMode,
        });
        const id = randomUUID();
        await q(
          `INSERT INTO compensation_revisions(
            id,company_id,employee_id,cycle_name,current_structure_id,template_id,
            current_annual_ctc,current_monthly_gross,proposed_annual_ctc,proposed_monthly_gross,
            increment_pct,increment_amount,effective_from,revision_reason,internal_notes,
            proposed_components_json,status,approval_chain,current_stage,budget_cap_pct,
            submitted_by,submitted_at,created_by,created_at,updated_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id, req.user.company_id, item.employeeId, d.cycleName, snap.currentStructure?.id || null, snap.templateId || null,
            snap.currentAnnualCtc, snap.currentMonthlyGross, snap.proposedAnnualCtc, snap.proposedMonthlyGross,
            snap.incrementPct, snap.incrementAmount, d.effectiveFrom, d.revisionReason, item.internalNotes || null,
            JSON.stringify(snap.proposedBreakdown.earnings), status, d.approvalChain, stage, d.budgetCapPct ?? null,
            d.submitImmediately ? req.user.id : null, d.submitImmediately ? now : null,
            req.user.id, now, now,
          ]
        );
        createdIds.push(id);
        totalAnnualDelta = round2(totalAnnualDelta + snap.incrementAmount);
      }
      await audit(q, req.user, 'compensation.bulk_cycle_created', `${d.cycleName}:${createdIds.length}`);
    });

    res.status(201).json({ count: createdIds.length, ids: createdIds, totalAnnualDelta, status });
  }));

  // ==================== 5. EDIT DRAFT / RETURNED REVISION ====================
  app.patch('/api/compensation/revisions/:id', auth, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      templateId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
      incrementPct: z.coerce.number().min(-50).max(300).optional().nullable(),
      proposedAnnualCtc: z.coerce.number().min(12000).max(500000000).optional().nullable(),
      effectiveFrom: isoDate.optional(),
      revisionReason: z.enum(REVISION_REASONS).optional(),
      internalNotes: optText(600),
      approvalChain: z.enum(APPROVAL_CHAINS).optional(),
      budgetCapPct: z.coerce.number().min(0).max(200).optional().nullable(),
    }).parse(req.body);

    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM compensation_revisions WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Compensation revision not found.', 404);
      const rev = rows[0];
      if (!['Draft', 'Returned'].includes(rev.status)) {
        throw fail('Only Draft or Returned revisions can be edited.', 409);
      }
      await assertManagerOrAdminScope(q, req.user, rev.employee_id);

      const nextEffective = d.effectiveFrom || rev.effective_from;
      const snap = await computeRevisionSnapshot(q, req.user.company_id, {
        employeeId: rev.employee_id,
        templateId: d.templateId !== undefined ? d.templateId : rev.template_id,
        incrementPct: d.incrementPct,
        proposedAnnualCtc: d.proposedAnnualCtc ?? (d.incrementPct === undefined ? Number(rev.proposed_annual_ctc) : undefined),
        effectiveFrom: nextEffective,
        statutoryMode: req.features.payrollMode,
      });

      await q(
        `UPDATE compensation_revisions SET
          current_structure_id=?, current_annual_ctc=?, current_monthly_gross=?,
          template_id=?, proposed_annual_ctc=?, proposed_monthly_gross=?, increment_pct=?, increment_amount=?,
          effective_from=?, revision_reason=?, internal_notes=?, proposed_components_json=?,
          approval_chain=?, budget_cap_pct=?, updated_at=?
         WHERE id=? AND company_id=?`,
        [
          snap.currentStructure?.id || null, snap.currentAnnualCtc, snap.currentMonthlyGross,
          snap.templateId || null, snap.proposedAnnualCtc, snap.proposedMonthlyGross, snap.incrementPct, snap.incrementAmount,
          nextEffective, d.revisionReason || rev.revision_reason, d.internalNotes !== undefined ? d.internalNotes : rev.internal_notes,
          JSON.stringify(snap.proposedBreakdown.earnings), d.approvalChain || rev.approval_chain,
          d.budgetCapPct !== undefined ? d.budgetCapPct : rev.budget_cap_pct,
          new Date().toISOString(), id, req.user.company_id,
        ]
      );
      await audit(q, req.user, 'compensation.revision_updated', id);
    });

    res.status(204).end();
  }));

  // ==================== 6. SUBMIT DRAFT / RETURNED FOR APPROVAL ====================
  app.post('/api/compensation/revisions/:id/submit', auth, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const id = z.string().uuid().parse(req.params.id);
    const now = new Date().toISOString();

    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM compensation_revisions WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Compensation revision not found.', 404);
      const rev = rows[0];
      if (!['Draft', 'Returned'].includes(rev.status)) {
        throw fail('Only Draft or Returned revisions can be submitted for approval.', 409);
      }
      await assertManagerOrAdminScope(q, req.user, rev.employee_id);
      const stage = firstApprovalStage(rev.approval_chain || 'manager_hr_finance');
      await q(
        `UPDATE compensation_revisions
         SET status='Pending Approval', current_stage=?, submitted_by=?, submitted_at=?, decision_comment=NULL,
             manager_approved_by=NULL, manager_approved_at=NULL, hr_approved_by=NULL, hr_approved_at=NULL,
             finance_approved_by=NULL, finance_approved_at=NULL, updated_at=?
         WHERE id=? AND company_id=?`,
        [stage, req.user.id, now, now, id, req.user.company_id]
      );
      await audit(q, req.user, 'compensation.revision_submitted', id);
    });

    res.status(204).end();
  }));

  // ==================== 7. MULTI-LEVEL APPROVAL / RETURN / REJECT ====================
  app.post('/api/compensation/revisions/:id/decide', auth, wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      action: z.enum(['Approve', 'Return', 'Reject']),
      comment: z.string().trim().max(500).optional().default(''),
    }).parse(req.body);

    if ((d.action === 'Return' || d.action === 'Reject') && d.comment.length < 2) {
      throw fail('A mandatory comment is required when returning or rejecting a compensation revision.', 400);
    }

    let nextState = null;
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM compensation_revisions WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Compensation revision not found.', 404);
      const rev = rows[0];
      if (!['Pending Approval', 'Manager Approved', 'HR Approved'].includes(rev.status)) {
        throw fail(`Revision in status "${rev.status}" is not awaiting approval.`, 409);
      }

      // Prevent self-approval
      const own = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?', [req.user.id, req.user.company_id]);
      if (own.length && own[0].employee_id === rev.employee_id) {
        throw fail('You cannot approve or decide your own compensation revision.', 403);
      }

      const stage = rev.current_stage || 'Manager';
      const perms = new Set(req.user.permissions || []);
      const isFinance = perms.has('payroll.close');
      const isHr = perms.has('payroll.prepare') || perms.has('people.write') || isFinance;

      if (stage === 'Manager') {
        await assertManagerOrAdminScope(q, req.user, rev.employee_id);
      } else if (stage === 'HR') {
        if (!isHr) throw fail('HR or Payroll administrator permission is required for the HR approval stage.', 403);
      } else if (stage === 'Finance') {
        if (!isFinance && !perms.has('payroll.prepare')) {
          throw fail('Finance / Payroll approval permission is required for the final approval stage.', 403);
        }
      }

      const now = new Date().toISOString();
      if (d.action === 'Return' || d.action === 'Reject') {
        const status = d.action === 'Return' ? 'Returned' : 'Rejected';
        await q(
          'UPDATE compensation_revisions SET status=?, current_stage=?, decision_comment=?, updated_at=? WHERE id=? AND company_id=?',
          [status, status, d.comment, now, id, req.user.company_id]
        );
        await audit(q, req.user, `compensation.revision_${status.toLowerCase()}`, id);
        nextState = { status, currentStage: status };
        return;
      }

      const next = nextStageAfterApprove(rev.approval_chain || 'manager_hr_finance', rev.status);
      const stageCol = stage === 'Manager'
        ? 'manager_approved_by=?, manager_approved_at=?'
        : stage === 'HR'
          ? 'hr_approved_by=?, hr_approved_at=?'
          : 'finance_approved_by=?, finance_approved_at=?';

      await q(
        `UPDATE compensation_revisions SET status=?, current_stage=?, ${stageCol}, decision_comment=?, updated_at=? WHERE id=? AND company_id=?`,
        [next.status, next.stage, req.user.id, now, d.comment || null, now, id, req.user.company_id]
      );
      await audit(q, req.user, `compensation.revision_${stage.toLowerCase()}_approved`, id);
      nextState = { status: next.status, currentStage: next.stage };
    });

    res.json(nextState);
  }));

  // ==================== 8. ATOMIC PUBLISH: ACTIVATE STRUCTURE + QUEUE RETRO ARREARS + STORE LETTER ====================
  app.post('/api/compensation/revisions/:id/publish', auth, can('payroll.close', 'payroll.prepare'), wrap(async (req, res) => {
    assertPayrollRevisionAllowed(req);
    const id = z.string().uuid().parse(req.params.id);
    const now = new Date().toISOString();
    let payload = null;

    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      // Serialize with pay-run approval and publication before reading queue state.
      await q('UPDATE companies SET name=name WHERE id=?', [c]);
      const rows = await q('SELECT * FROM compensation_revisions WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Compensation revision not found.', 404);
      const rev = rows[0];
      if (rev.status !== 'Approved') {
        throw fail('Only fully Approved revisions can be published.', 409);
      }

      // Compute fresh snapshot against current active structure
      const snap = await computeRevisionSnapshot(q, c, {
        employeeId: rev.employee_id,
        templateId: rev.template_id,
        proposedAnnualCtc: Number(rev.proposed_annual_ctc),
        effectiveFrom: rev.effective_from,
        statutoryMode: req.features.payrollMode,
      });

      const cur = snap.currentStructure;
      if ((cur?.id ?? null) !== rev.current_structure_id ||
          snap.proposedMonthlyGross !== Number(rev.proposed_monthly_gross) ||
          JSON.stringify(snap.proposedBreakdown.earnings) !== rev.proposed_components_json) {
        throw fail('Salary or template changed after review. Create a new revision using the current salary.', 409);
      }
      if (cur && rev.effective_from < cur.effective_from) {
        throw fail('Revision predates the current salary structure. Review the effective date.', 409);
      }
      const newStructId = randomUUID();

      // 1. Atomically supersede prior active structure with effective_to = effective_from - 1 day
      if (cur) {
        const prevEnd = dayBefore(rev.effective_from);
        await q(
          "UPDATE employee_salary_structures SET status='Superseded', effective_to=? WHERE id=? AND company_id=?",
          [prevEnd >= cur.effective_from ? prevEnd : cur.effective_from, cur.id, c]
        );
      }

      // 2. Insert newly Active salary structure carrying forward bank/statutory details
      await q(
        `INSERT INTO employee_salary_structures(
          id,company_id,employee_id,template_id,effective_from,effective_to,annual_ctc,monthly_gross,currency,pay_basis,
          pf_enabled,pf_capped,pf_basis,esi_enabled,pt_enabled,tax_regime,monthly_tds_override,ot_multiplier,
          components_json,bank_name,bank_account_no,bank_ifsc,pan_number,uan_number,pf_number,esi_number,
          revision_reason,status,created_at,created_by
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newStructId, c, rev.employee_id, snap.templateId || null, rev.effective_from, null,
          snap.proposedAnnualCtc, snap.proposedMonthlyGross, cur?.currency || 'INR', cur?.pay_basis || 'monthly',
          cur ? Number(cur.pf_enabled) : 1, cur ? Number(cur.pf_capped) : 1, cur?.pf_basis || 'inherit',
          cur ? Number(cur.esi_enabled) : 1, cur ? Number(cur.pt_enabled) : 1,
          cur?.tax_regime || 'new', cur?.monthly_tds_override ?? null, cur ? Number(cur.ot_multiplier || 1.5) : 1.5,
          JSON.stringify(snap.proposedBreakdown.earnings),
          cur?.bank_name || null, cur?.bank_account_no || null, cur?.bank_ifsc || null,
          cur?.pan_number || null, cur?.uan_number || null, cur?.pf_number || null, cur?.esi_number || null,
          rev.revision_reason, 'Active', now, req.user.id,
        ]
      );

      // 3. Queue Retroactive Salary Arrears for already-closed/published payslips (NEVER mutating closed payslips)
      let queuedArrearsCount = 0;
      let queuedArrearsTotal = 0;
      for (const arr of snap.retroArrears) {
        await q(
          `INSERT INTO compensation_arrears_queue(
            id,company_id,employee_id,revision_id,source_period,earnings_delta,pf_delta,tds_delta,net_delta,status,created_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          [
            randomUUID(), c, rev.employee_id, id, arr.sourcePeriod,
            arr.earningsDelta, arr.pfDelta, arr.tdsDelta, arr.netDelta, 'Queued', now,
          ]
        );
        queuedArrearsCount++;
        queuedArrearsTotal = round2(queuedArrearsTotal + arr.earningsDelta);
      }

      // 4. Store verified Salary Revision Letter record in Documents & Letters (`employee_documents`)
      const letterDocId = randomUUID();
      const compRows = await q('SELECT legal_code FROM companies WHERE id=?', [c]);
      const refCode = `${compRows[0]?.legal_code || 'HR'}/REV/${rev.effective_from.slice(0, 4)}/${snap.employee.employee_number}`;
      const letterTitle = `Salary Revision Letter · ${rev.revision_reason} (Eff. ${rev.effective_from})`;
      await q(
        `INSERT INTO employee_documents(
          id,company_id,employee_id,category,title,doc_number,file_name,mime_type,file_data,status,review_note,uploaded_by,reviewed_by,reviewed_at,created_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          letterDocId, c, rev.employee_id, 'Salary Revision Letter', letterTitle, refCode,
          null, 'application/pdf', null, 'Verified',
          `Auto-generated on compensation revision publish (+${snap.incrementPct}% to ${snap.proposedAnnualCtc}). Revision ID: ${id}`,
          req.user.id, req.user.id, now, now,
        ]
      );

      // 5. Mark revision Published
      await q(
        `UPDATE compensation_revisions
         SET status='Published', current_stage='Published', published_by=?, published_at=?, new_structure_id=?, letter_doc_id=?, updated_at=?
         WHERE id=? AND company_id=?`,
        [req.user.id, now, newStructId, letterDocId, now, id, c]
      );

      await audit(q, req.user, 'compensation.revision_published', id);
      payload = {
        id,
        status: 'Published',
        newStructureId: newStructId,
        letterDocId,
        queuedArrearsCount,
        queuedArrearsTotal,
      };
    });

    res.json(payload);
  }));

  // ==================== 9. REVISION LETTER PAYLOAD (FOR DOWNLOADABLE PDF) ====================
  async function buildRevisionLetterPayload(q, companyId, employeeId, structureOrRevisionId) {
    const today = new Date().toISOString().slice(0, 10);
    // Look up by revision id OR new_structure_id
    let revRows = await q(
      "SELECT * FROM compensation_revisions WHERE company_id=? AND employee_id=? AND status='Published' AND (id=? OR new_structure_id=?) LIMIT 1",
      [companyId, employeeId, structureOrRevisionId, structureOrRevisionId]
    );
    let rev = revRows[0] || null;

    let structRows = rev?.new_structure_id
      ? await q('SELECT * FROM employee_salary_structures WHERE id=? AND company_id=?', [rev.new_structure_id, companyId])
      : await q("SELECT * FROM employee_salary_structures WHERE id=? AND company_id=? AND employee_id=? AND status IN ('Active','Superseded')", [structureOrRevisionId, companyId, employeeId]);

    if (!structRows.length && !rev) {
      throw fail('Published compensation revision or salary structure not found.', 404);
    }
    const st = structRows[0] || null;

    // Determine previous structure CTC if no explicit revision row
    let prevAnnualCtc = rev ? Number(rev.current_annual_ctc) : 0;
    let prevMonthlyGross = rev ? Number(rev.current_monthly_gross) : 0;
    if (!rev && st) {
      const prevRows = await q(
        `SELECT annual_ctc, monthly_gross FROM employee_salary_structures
         WHERE company_id=? AND employee_id=? AND id<>? AND effective_from<=?
         ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
        [companyId, employeeId, st.id, st.effective_from]
      );
      if (prevRows.length) {
        prevAnnualCtc = Number(prevRows[0].annual_ctc);
        prevMonthlyGross = Number(prevRows[0].monthly_gross);
      }
    }

    const companies = await q('SELECT name, legal_code, registration_number, address, contact_email, contact_phone, currency FROM companies WHERE id=?', [companyId]);
    const emps = await q('SELECT id, employee_number, display_name, email FROM employees WHERE id=? AND company_id=?', [employeeId, companyId]);
    const assigns = await q(
      `SELECT s.name AS site_name, dp.name AS department_name, dg.name AS designation_name
       FROM employee_assignments a
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
       LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=a.company_id
       WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
       ORDER BY a.effective_from DESC LIMIT 1`,
      [companyId, employeeId, today, today]
    );
    const spans = await q('SELECT start_date FROM employments WHERE company_id=? AND employee_id=? ORDER BY start_date DESC LIMIT 1', [companyId, employeeId]);

    const comp = companies[0] || {};
    const emp = emps[0] || {};
    const asg = assigns[0] || {};
    const newAnnualCtc = rev ? Number(rev.proposed_annual_ctc) : Number(st.annual_ctc);
    const newMonthlyGross = rev ? Number(rev.proposed_monthly_gross) : Number(st.monthly_gross);
    const incrementPct = rev
      ? Number(rev.increment_pct)
      : prevAnnualCtc > 0
        ? round2(((newAnnualCtc - prevAnnualCtc) / prevAnnualCtc) * 100)
        : 0;
    const effectiveFrom = rev ? rev.effective_from : st.effective_from;
    const reason = rev ? rev.revision_reason : (st.revision_reason || 'Compensation Revision');
    const components = rev
      ? safeJson(rev.proposed_components_json, [])
      : safeJson(st?.components_json, []);

    return {
      referenceNo: `${comp.legal_code || 'HR'}/REV/${effectiveFrom.slice(0, 4)}/${emp.employee_number || 'EMP'}`,
      issuedOn: (rev?.published_at || st?.created_at || today).slice(0, 10),
      effectiveFrom,
      revisionReason: reason,
      cycleName: rev?.cycle_name || null,
      currency: st?.currency || comp.currency || 'INR',
      company: {
        name: comp.name || 'Organization',
        address: comp.address || '',
        registrationNumber: comp.registration_number || '',
        contactEmail: comp.contact_email || '',
        contactPhone: comp.contact_phone || '',
      },
      employee: {
        id: emp.id,
        employeeNumber: emp.employee_number || '',
        displayName: emp.display_name || '',
        email: emp.email || '',
        siteName: asg.site_name || 'Main Office',
        departmentName: asg.department_name || 'Operations',
        designationName: asg.designation_name || 'Associate',
        hireDate: spans[0]?.start_date || null,
      },
      compensation: {
        previousAnnualCtc: prevAnnualCtc,
        previousMonthlyGross: prevMonthlyGross,
        newAnnualCtc,
        newMonthlyGross,
        incrementPct,
        incrementAmount: round2(newAnnualCtc - prevAnnualCtc),
        components: components.map(x => ({
          code: x.code,
          name: x.name,
          monthlyAmount: Number(x.monthlyAmount || 0),
          annualAmount: round0(Number(x.monthlyAmount || 0) * 12),
        })),
      },
    };
  }

  // Self-service: employee can ONLY download letters for their OWN published structures/revisions
  app.get('/api/self/compensation/letter/:id', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const me = await linkedEmployee(requestScopedDb(db,req.user).query, req.user);
    res.json(await buildRevisionLetterPayload(requestScopedDb(db,req.user).query, req.user.company_id, me.id, id));
  }));

  // Admin: HR/Payroll can download revision letter for any published revision
  app.get('/api/compensation/revisions/:id/letter', auth, can('payroll.read', 'people.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await requestScopedDb(db,req.user).query("SELECT employee_id FROM compensation_revisions WHERE id=? AND company_id=? AND status='Published'", [id, req.user.company_id]);
    if (!rows.length) throw fail('Published compensation revision not found.', 404);
    res.json(await buildRevisionLetterPayload(requestScopedDb(db,req.user).query, req.user.company_id, rows[0].employee_id, id));
  }));
}
