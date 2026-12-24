import {requestScopedDb} from './db-scoped-view.js';
import {expireSharedSessions} from './auth-session-scope.js';
import {publishInitialRoster} from './modules/onboarding/initialRoster.js';
import {validateBinaryDataUrl} from './upload-validation.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { computeEmployeeGratuity } from './payroll-leave-automation.js';
import { getPendingEmployeeAssets } from './enterprise-ops.js';
import { isModuleActive } from './modules/flags/flagsCache.js';
import { triggerTransactionalEvent } from './analytics-alerts.js';
import {addExact,subExact,mulDivExact,round2Exact,decimalToNumberExact} from '../shared/finance/exactDecimal.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const optText = max => z.string().trim().max(max).optional().nullable().or(z.literal('').transform(() => null));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.').refine(value => {
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+day) && day.toISOString().slice(0, 10) === value;
}, 'Choose a valid calendar date.');

const EXIT_TYPES = ['Resignation', 'Termination', 'Retirement', 'End of Contract', 'Absconding'];
const POLICY_CATEGORIES = ['Handbook', 'Code of Conduct', 'IT & Security', 'Leave & Attendance', 'POSH / Compliance', 'Expense Policy', 'Other'];

const DEFAULT_OFFBOARDING_TASKS = [
  { department: 'IT Assets', title: 'Return all assigned company laptops, ID cards, SIMs & badges', autoCheckKey: 'assets' },
  { department: 'IT Access', title: 'Revoke active login sessions, Kiosk PIN & biometric device mappings', autoCheckKey: 'access' },
  { department: 'Finance & Loans', title: 'Clear or foreclose outstanding salary advances & employee loans', autoCheckKey: 'loans' },
  { department: 'Leave & Payroll', title: 'Verify encashable leave balance & generate Full & Final settlement', autoCheckKey: 'fnf' },
  { department: 'Manager / KT', title: 'Complete project handover & knowledge transfer sign-off', autoCheckKey: null },
  { department: 'HR Admin', title: 'Conduct exit interview & confirm relieving letter details', autoCheckKey: null },
];

const DEFAULT_PREBOARDING_ITEMS = [
  { stage: 'Pre-Joining', category: 'Offer', title: 'Accept formal employment offer letter & joining date', required: 1 },
  { stage: 'Pre-Joining', category: 'KYC Documents', title: 'Upload KYC identity proofs (PAN, Aadhaar / Passport) for HR verification', required: 1 },
  { stage: 'Pre-Joining', category: 'Bank & Statutory', title: 'Submit salary bank account, IFSC & PF/UAN details', required: 1 },
  { stage: 'Day 1', category: 'Policy Sign-Off', title: 'Review & digitally sign all mandatory company policies & handbook', required: 1 },
  { stage: 'Day 1', category: 'IT Setup', title: 'Receive laptop, ID card, login credentials & site access badge', required: 1 },
  { stage: 'First Week', category: 'Orientation', title: 'Complete HR orientation, reporting manager check-in & shift briefing', required: 0 },
];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function daysBetween(startIso, endIso) {
  const a = Date.parse(`${startIso}T00:00:00Z`);
  const b = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 30;
  return Math.max(0, Math.round((b - a) / 86400000));
}

function daysInMonth(ymd) {
  const [y, m] = String(ymd || '').split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export async function initializePreboardingForEmployee(q, companyId, employeeId) {
  const existing = await q(
    'SELECT id FROM preboarding_items WHERE company_id=? AND employee_id=? LIMIT 1',
    [companyId, employeeId]
  );
  if (existing.length) return existing.length;
  const now = new Date().toISOString();
  for (const item of DEFAULT_PREBOARDING_ITEMS) {
    await q(
      `INSERT INTO preboarding_items(id,company_id,employee_id,stage,category,title,required,status,created_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      [randomUUID(), companyId, employeeId, item.stage, item.category, item.title, item.required, 'Pending', now]
    );
  }
  return DEFAULT_PREBOARDING_ITEMS.length;
}

export async function getLifecycleOverviewMetrics(q, companyId) {
  const activeOff = await q("SELECT COUNT(*) AS count FROM offboarding_cases WHERE company_id=? AND status IN ('Initiated','In Clearance','Ready for F&F')", [companyId]).catch(() => [{ count: 0 }]);
  const activePolicies = await q("SELECT id, version FROM company_policies WHERE company_id=? AND status='Active' AND mandatory=1", [companyId]).catch(() => []);
  const activeEmps = await q("SELECT id FROM employees WHERE company_id=? AND status='Active'", [companyId]).catch(() => []);
  const preboardingPending = await q(
    `SELECT COUNT(DISTINCT p.employee_id) AS count
     FROM preboarding_items p
     JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id
     WHERE p.company_id=? AND e.status='Active' AND p.required=1 AND p.status IN ('Pending','Submitted')`,
    [companyId]
  ).catch(() => [{ count: 0 }]);

  let pendingPolicySignoffs = 0;
  let pendingPolicyEmployees = 0;
  if (activePolicies.length && activeEmps.length) {
    const acks = await q(
      'SELECT policy_id, policy_version, employee_id FROM policy_acknowledgements WHERE company_id=?',
      [companyId]
    ).catch(() => []);
    const ackSet = new Set(acks.map(a => `${a.policy_id}|${a.policy_version}|${a.employee_id}`));
    const empWithPending = new Set();
    for (const pol of activePolicies) {
      for (const emp of activeEmps) {
        if (!ackSet.has(`${pol.id}|${pol.version}|${emp.id}`)) {
          pendingPolicySignoffs++;
          empWithPending.add(emp.id);
        }
      }
    }
    pendingPolicyEmployees = empWithPending.size;
  }

  return {
    activeOffboardings: Number(activeOff[0]?.count || 0),
    mandatoryPolicies: activePolicies.length,
    pendingPolicySignoffs,
    pendingPolicyEmployees,
    onboardingInProgress: Number(preboardingPending[0]?.count || 0),
  };
}

export function registerLifecycleCompliance(app, { db, auth, can, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q(
      'SELECT e.id, e.employee_number, e.display_name, e.email, e.status FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=?',
      [user.id, user.company_id]
    );
    if (!rows.length) throw fail('No employee profile is linked to this account.', 403);
    return rows[0];
  };

  function parseJsonSafe(raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  async function enrichOffboardingCase(q, c, row, { includeHrPrivate = true, tenantId = c } = {}) {
    const nowIso = new Date().toISOString();
    const tasks = await q(
      `SELECT t.*, u.display_name AS cleared_by_name
       FROM offboarding_tasks t
       LEFT JOIN users u ON u.id=t.cleared_by
       WHERE t.company_id=? AND t.case_id=?
       ORDER BY t.created_at ASC`,
      [c, row.id]
    );
    const pendingAssets = await getPendingEmployeeAssets(q, c, row.employee_id);
    const activeLoans = await q(
      "SELECT id, loan_type, principal_amount, remaining_balance, emi_amount, status FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')",
      [c, row.employee_id]
    );
    const encashRows = await q(
      `SELECT COALESCE(SUM(l.days), 0) AS encashable_days
       FROM leave_ledger l
       JOIN leave_types t ON t.id=l.leave_type_id AND t.company_id=l.company_id
       WHERE l.company_id=? AND l.employee_id=? AND t.encashable=1`,
      [c, row.employee_id]
    );
    const salRows = await q(
      "SELECT monthly_gross, currency FROM employee_salary_structures WHERE company_id=? AND employee_id=? ORDER BY CASE status WHEN 'Active' THEN 0 ELSE 1 END, effective_from DESC LIMIT 1",
      [c, row.employee_id]
    );
    const userLinks = await q(
      `SELECT ea.user_id, e.kiosk_pin_hash,
              (SELECT COUNT(*) FROM sessions s WHERE s.user_id=ea.user_id AND s.expires_at>?) AS active_sessions,
              (SELECT COUNT(*) FROM device_employee_mappings dm WHERE dm.company_id=ea.company_id AND dm.employee_id=ea.employee_id) AS device_mappings
       FROM employees e
       LEFT JOIN employee_accounts ea ON ea.employee_id=e.id AND ea.company_id=e.company_id
       WHERE e.company_id=? AND e.id=?`,
      [nowIso, c, row.employee_id]
    );
    const fnfRows = row.fnf_settlement_id
      ? await q('SELECT id, status, net_payable, currency, leave_encashment_days, other_deductions, approved_at FROM fnf_settlements WHERE company_id=? AND id=?', [c, row.fnf_settlement_id])
      : await q('SELECT id, status, net_payable, currency, leave_encashment_days, other_deductions, approved_at FROM fnf_settlements WHERE company_id=? AND employee_id=? ORDER BY created_at DESC LIMIT 1', [c, row.employee_id]);
    const interviewRows = await q('SELECT * FROM offboarding_exit_interviews WHERE company_id=? AND case_id=? LIMIT 1', [c, row.id]);
    const letterRows = await q('SELECT id, letter_format, reference_no, issued_on, published_doc_id, published_at, updated_at FROM offboarding_separation_letters WHERE company_id=? AND case_id=? LIMIT 1', [c, row.id]);

    const link = userLinks[0] || {};
    const activeSessions = Number(link.active_sessions || 0);
    const hasKioskPin = Boolean(link.kiosk_pin_hash);
    const deviceMappings = Number(link.device_mappings || 0);
    const totalLoanBalance = round2(activeLoans.reduce((s, l) => s + Number(l.remaining_balance || 0), 0));
    const loansTask = tasks.find(t => t.auto_check_key === 'loans');
    const foreclosedMatch = String(loansTask?.note || '').match(/recovery amount:\s*([0-9]+(?:\.[0-9]+)?)/i);
    const foreclosedLoanRecovery = foreclosedMatch ? round2(Number(foreclosedMatch[1])) : 0;
    const encashableDays = round2(Math.max(0, Number(encashRows[0]?.encashable_days || 0)));
    const monthlyGross = Number(salRows[0]?.monthly_gross || 0);
    const currency = salRows[0]?.currency || 'INR';
    const fnf = fnfRows[0] || null;

    const assetsModuleOn = await isModuleActive(q, tenantId, c, 'MOD_ASSETS');
    const assetsCleared = !assetsModuleOn || pendingAssets.length === 0;
    const accessCleared = Boolean(Number(row.access_revoked)) || (activeSessions === 0 && !hasKioskPin && deviceMappings === 0);
    const loansCleared = activeLoans.length === 0;
    const fnfApproved = Boolean(fnf && fnf.status === 'Approved');

    const payrollEnabled = await isModuleActive(q, tenantId, c, 'MOD_PAYROLL');
    const enrichedTasks = tasks.filter(t => t.auto_check_key !== 'fnf' || payrollEnabled || fnf).map(t => {
      let liveStatus = t.status;
      if (t.auto_check_key === 'assets') {
        liveStatus = assetsCleared ? 'Cleared' : (t.status === 'Waived' ? 'Waived' : 'Pending');
      } else if (t.auto_check_key === 'access') {
        liveStatus = Boolean(Number(row.access_revoked)) ? 'Cleared' : t.status;
      } else if (t.auto_check_key === 'loans') {
        liveStatus = loansCleared ? 'Cleared' : (t.status === 'Waived' ? 'Waived' : 'Pending');
      } else if (t.auto_check_key === 'fnf') {
        liveStatus = fnfApproved ? 'Cleared' : (t.status === 'Waived' ? 'Waived' : 'Pending');
      }
      return {
        ...t,
        formData: parseJsonSafe(t.form_data_json),
        liveStatus,
      };
    });

    const clearedCount = enrichedTasks.filter(t => t.liveStatus === 'Cleared' || t.liveStatus === 'Waived').length;
    const progressPct = enrichedTasks.length ? Math.round((clearedCount / enrichedTasks.length) * 100) : 0;
    const iv = interviewRows[0] || null;
    const ltr = letterRows[0] || null;

    return {
      ...row,
      access_revoked: Boolean(Number(row.access_revoked)),
      loans_cleared: loansCleared,
      liveClearance: {
        payrollEnabled,
        assetsCleared,
        pendingAssets: pendingAssets.map(a => ({ ...a, purchase_value: Number(a.purchase_value || 0) })),
        accessCleared,
        activeSessions,
        hasKioskPin,
        deviceMappings,
        loansCleared,
        activeLoans: activeLoans.map(l => ({ ...l, principal_amount: Number(l.principal_amount || 0), remaining_balance: Number(l.remaining_balance || 0), emi_amount: Number(l.emi_amount || 0) })),
        totalLoanBalance,
        foreclosedLoanRecovery,
        encashableDays,
        monthlyGross,
        currency,
        fnf: fnf ? { ...fnf, net_payable: Number(fnf.net_payable || 0), leave_encashment_days: Number(fnf.leave_encashment_days || 0), other_deductions: Number(fnf.other_deductions || 0) } : null,
        readyToComplete:
          row.status !== 'Completed' &&
          row.status !== 'Cancelled' &&
          row.last_working_day <= new Date().toISOString().slice(0, 10) &&
          (assetsCleared || fnfApproved) &&
          loansCleared &&
          enrichedTasks.every(t => t.auto_check_key || t.liveStatus === 'Cleared' || t.liveStatus === 'Waived') &&
          Boolean(Number(row.access_revoked)),
      },
      exitInterview: iv ? {
        id: iv.id,
        primaryExitReason: iv.primary_exit_reason,
        ratings: {
          role: Number(iv.rating_role || 3),
          manager: Number(iv.rating_manager || 3),
          compensation: Number(iv.rating_compensation || 3),
          culture: Number(iv.rating_culture || 3),
        },
        openFeedback: iv.open_feedback || '',
        submittedBySource: iv.submitted_by_source,
        submittedAt: iv.submitted_at,
        updatedAt: iv.updated_at,
        ...(includeHrPrivate ? {
          attritionType: iv.attrition_type || null,
          eligibleForRehire: iv.eligible_for_rehire || null,
          hrNotes: iv.hr_notes || '',
        } : {}),
      } : null,
      separationLetterSummary: ltr ? {
        id: ltr.id,
        letterFormat: ltr.letter_format,
        referenceNo: ltr.reference_no,
        issuedOn: ltr.issued_on,
        publishedDocId: ltr.published_doc_id || null,
        publishedAt: ltr.published_at || null,
        updatedAt: ltr.updated_at,
      } : null,
      tasks: enrichedTasks,
      clearedCount,
      totalTasks: enrichedTasks.length,
      progressPct,
    };
  }

  async function checkExitDate(q, c, employeeId, day) {
    const later = await q('SELECT id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from>?', [c, employeeId, day]);
    if (later.length) throw fail('Last working day precedes an existing assignment.', 409);
  }

  async function lockOpenCase(q, c, caseId) {
    await q('UPDATE companies SET name=name WHERE id=?', [c]);
    const [oc] = await q('SELECT * FROM offboarding_cases WHERE id=? AND company_id=?', [caseId, c]);
    if (!oc) throw fail('Offboarding case not found.', 404);
    if (oc.status === 'Completed' || oc.status === 'Cancelled') throw fail('Cannot modify a closed offboarding case.', 409);
    return oc;
  }

  async function createOffboardingCaseTx(q, user, { employeeId, exitType, initiatedBySource, resignationDate, lastWorkingDay, reason }) {
    const c = user.company_id;
    await q('UPDATE companies SET name=name WHERE id=?', [c]);
    const emps = await q("SELECT id, employee_number, display_name, email, status FROM employees WHERE id=? AND company_id=?", [employeeId, c]);
    if (!emps.length) throw fail('Employee not found.', 404);
    if (emps[0].status !== 'Active') throw fail('Only active employees can enter offboarding.', 409);

    const existingOpen = await q(
      "SELECT id FROM offboarding_cases WHERE company_id=? AND employee_id=? AND status IN ('Initiated','In Clearance','Ready for F&F')",
      [c, employeeId]
    );
    if (existingOpen.length) throw fail('An active offboarding case already exists for this employee.', 409);

    if (lastWorkingDay < resignationDate) throw fail('Last working day cannot be earlier than resignation/initiation date.', 400);
    await checkExitDate(q, c, employeeId, lastWorkingDay);
    const noticeDays = daysBetween(resignationDate, lastWorkingDay);
    const id = randomUUID();
    const now = new Date().toISOString();

    await q(
      `INSERT INTO offboarding_cases(id,company_id,employee_id,exit_type,initiated_by_source,resignation_date,last_working_day,notice_period_days,reason,status,created_by,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, c, employeeId, exitType, initiatedBySource, resignationDate, lastWorkingDay, noticeDays, reason || null, 'In Clearance', user.id, now, now]
    );

    const assetsModuleOn = await isModuleActive(q, user.tenant_id||user.home_company_id||c, c, 'MOD_ASSETS');
    const payrollEnabled = await isModuleActive(q, user.tenant_id||user.home_company_id||c, c, 'MOD_PAYROLL');
    for (const def of DEFAULT_OFFBOARDING_TASKS) {
      if (def.autoCheckKey === 'fnf' && !payrollEnabled) continue;
      if (def.autoCheckKey === 'assets' && !assetsModuleOn) continue;
      await q(
        `INSERT INTO offboarding_tasks(id,company_id,case_id,department,title,auto_check_key,status,created_at)
         VALUES(?,?,?,?,?,?,?,?)`,
        [randomUUID(), c, id, def.department, def.title, def.autoCheckKey, 'Pending', now]
      );
    }

    await audit(q, user, 'offboarding.initiated', id);
    return { id, employee: emps[0], noticeDays };
  }

  // ==================== 1. STRUCTURED OFFBOARDING & F&F AUTOMATION ====================

  app.get('/api/offboarding', auth, can('people.read', 'payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [caseRows, eligibleEmps] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT oc.*, e.employee_number, e.display_name, e.email, e.status AS employee_status,
                s.name AS site_name, dp.name AS department_name, dg.name AS designation_name,
                u1.display_name AS created_by_name, u2.display_name AS completed_by_name
         FROM offboarding_cases oc
         JOIN employees e ON e.id=oc.employee_id AND e.company_id=oc.company_id
         LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_to IS NULL
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
         LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=e.company_id
         LEFT JOIN users u1 ON u1.id=oc.created_by
         LEFT JOIN users u2 ON u2.id=oc.completed_by
         WHERE oc.company_id=?
         ORDER BY CASE oc.status WHEN 'In Clearance' THEN 0 WHEN 'Initiated' THEN 1 WHEN 'Ready for F&F' THEN 2 WHEN 'Completed' THEN 3 ELSE 4 END, oc.last_working_day ASC
         LIMIT 200`,
        [c]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT e.id, e.employee_number, e.display_name, e.email
         FROM employees e
         WHERE e.company_id=? AND e.status='Active'
           AND NOT EXISTS (
             SELECT 1 FROM offboarding_cases oc
             WHERE oc.company_id=e.company_id AND oc.employee_id=e.id AND oc.status IN ('Initiated','In Clearance','Ready for F&F')
           )
         ORDER BY e.display_name ASC`,
        [c]
      ),
    ]);

    const cases = [];
    for (const row of caseRows) {
      cases.push(await enrichOffboardingCase(requestScopedDb(db,req.user).query, c, row, {tenantId:req.user.tenant_id||req.user.home_company_id||c}));
    }

    const summary = {
      active: cases.filter(x => ['Initiated', 'In Clearance', 'Ready for F&F'].includes(x.status)).length,
      pendingAssets: cases.filter(x => ['Initiated', 'In Clearance', 'Ready for F&F'].includes(x.status) && !x.liveClearance.assetsCleared).length,
      pendingAccessRevoke: cases.filter(x => ['Initiated', 'In Clearance', 'Ready for F&F'].includes(x.status) && !x.access_revoked).length,
      pendingFnf: cases.filter(x => x.liveClearance.payrollEnabled && ['Initiated', 'In Clearance', 'Ready for F&F'].includes(x.status) && x.liveClearance.fnf?.status !== 'Approved').length,
      completed: cases.filter(x => x.status === 'Completed').length,
    };

    res.json({ summary, cases, eligibleEmployees: eligibleEmps, exitTypes: EXIT_TYPES });
  }));

  app.post('/api/offboarding', auth, can('people.write'), wrap(async (req, res) => {
    const d = z.object({
      employeeId: z.string().uuid(),
      exitType: z.enum(EXIT_TYPES).default('Resignation'),
      resignationDate: isoDate,
      lastWorkingDay: isoDate,
      reason: optText(500),
    }).parse(req.body);

    const created = await requestScopedDb(db,req.user).transaction(q =>
      createOffboardingCaseTx(q, req.user, {
        employeeId: d.employeeId,
        exitType: d.exitType,
        initiatedBySource: 'HR',
        resignationDate: d.resignationDate,
        lastWorkingDay: d.lastWorkingDay,
        reason: d.reason,
      })
    );

    void triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'offboarding_initiated', {
      tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
      subject: `Exit Initiated: ${created.employee.display_name} (${created.employee.employee_number})`,
      summary: `${d.exitType} offboarding started for ${created.employee.display_name}. Last working day: ${d.lastWorkingDay} (${created.noticeDays}d notice). Clearance checklist across IT Assets, Access, Loans & F&F is active.`,
      payload: { caseId: created.id, employeeId: d.employeeId, exitType: d.exitType, lastWorkingDay: d.lastWorkingDay },
    });

    res.status(201).json({ id: created.id });
  }));

  app.get('/api/self/resignation', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT * FROM offboarding_cases WHERE company_id=? AND employee_id=? ORDER BY created_at DESC LIMIT 5',
      [req.user.company_id, emp.id]
    );
    const enriched = [];
    for (const r of rows) {
      enriched.push(await enrichOffboardingCase(requestScopedDb(db,req.user).query, req.user.company_id, r, { includeHrPrivate: false,tenantId:req.user.tenant_id||req.user.home_company_id||req.user.company_id }));
    }
    res.json({ employee: emp, activeCase: enriched.find(x => ['Initiated', 'In Clearance', 'Ready for F&F'].includes(x.status)) || null, history: enriched });
  }));

  app.post('/api/self/resignation/exit-interview', auth, wrap(async (req, res) => {
    const d = z.object({
      primaryExitReason: text(2, 80),
      ratings: z.object({
        role: z.coerce.number().int().min(1).max(5),
        manager: z.coerce.number().int().min(1).max(5),
        compensation: z.coerce.number().int().min(1).max(5),
        culture: z.coerce.number().int().min(1).max(5),
      }),
      openFeedback: optText(2000),
    }).parse(req.body);

    const now = new Date().toISOString();
    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const emp = await linked(q, req.user);
      const cases = await q(
        "SELECT id FROM offboarding_cases WHERE company_id=? AND employee_id=? AND status IN ('Initiated','In Clearance','Ready for F&F') ORDER BY created_at DESC LIMIT 1",
        [c, emp.id]
      );
      if (!cases.length) throw fail('No active offboarding case found for exit interview.', 404);
      const caseId = cases[0].id;
      const existing = await q('SELECT id FROM offboarding_exit_interviews WHERE company_id=? AND case_id=? LIMIT 1', [c, caseId]);
      if (existing.length) {
        await q(
          `UPDATE offboarding_exit_interviews
           SET primary_exit_reason=?, rating_role=?, rating_manager=?, rating_compensation=?, rating_culture=?, open_feedback=?, updated_by=?, updated_at=?
           WHERE id=? AND company_id=?`,
          [d.primaryExitReason, d.ratings.role, d.ratings.manager, d.ratings.compensation, d.ratings.culture, d.openFeedback || null, req.user.id, now, existing[0].id, c]
        );
        result = { id: existing[0].id, updated: true };
      } else {
        const id = randomUUID();
        await q(
          `INSERT INTO offboarding_exit_interviews(id,company_id,case_id,employee_id,primary_exit_reason,rating_role,rating_manager,rating_compensation,rating_culture,open_feedback,submitted_by_source,submitted_by,submitted_at,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id, c, caseId, emp.id, d.primaryExitReason, d.ratings.role, d.ratings.manager, d.ratings.compensation, d.ratings.culture, d.openFeedback || null, 'Employee', req.user.id, now, req.user.id, now]
        );
        result = { id, updated: false };
      }
      await q(
        "UPDATE offboarding_tasks SET note=? WHERE company_id=? AND case_id=? AND department='HR Admin' AND status='Pending'",
        [`Employee pre-filled exit interview (${d.primaryExitReason}); pending HR review & completion.`, c, caseId]
      );
      await audit(q, req.user, 'offboarding.exit_interview_self_prefill', caseId);
    });
    res.json(result);
  }));

  app.post('/api/self/resignation', auth, wrap(async (req, res) => {
    const d = z.object({
      lastWorkingDay: isoDate,
      reason: text(5, 500),
    }).parse(req.body);

    const today = new Date().toISOString().slice(0, 10);
    const created = await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linked(q, req.user);
      return createOffboardingCaseTx(q, req.user, {
        employeeId: emp.id,
        exitType: 'Resignation',
        initiatedBySource: 'Employee',
        resignationDate: today,
        lastWorkingDay: d.lastWorkingDay,
        reason: d.reason,
      });
    });

    void triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'offboarding_initiated', {
      tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
      subject: `Resignation Submitted: ${created.employee.display_name} (${created.employee.employee_number})`,
      summary: `${created.employee.display_name} submitted resignation requesting last working day ${d.lastWorkingDay}. Offboarding clearance checklist has been created for HR, IT, and Finance.`,
      payload: { caseId: created.id, employeeId: created.employee.id, lastWorkingDay: d.lastWorkingDay, source: 'Employee' },
    });

    res.status(201).json({ id: created.id });
  }));

  const ktFormSchema = z.object({
    checklist: z.array(z.object({
      id: z.string().min(1).max(60),
      label: z.string().trim().min(1).max(200),
      checked: z.boolean(),
    })).min(1).max(20),
    credentialsTransferred: z.boolean(),
    remarks: optText(800),
    signerName: text(2, 120),
    signedAt: z.string().trim().min(4).max(40).optional(),
  });

  app.post('/api/offboarding/:id/tasks/:taskId', auth, can('people.write', 'payroll.close', 'access.employees'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const taskId = z.string().uuid().parse(req.params.taskId);
    const d = z.object({
      status: z.enum(['Pending', 'Cleared', 'Waived']),
      note: optText(400),
      waiverReason: optText(400),
      formData: ktFormSchema.optional().nullable(),
    }).parse(req.body);

    const now = new Date().toISOString();
    if (d.status === 'Waived') {
      const reasonText = (d.waiverReason || d.note || '').trim();
      if (reasonText.length < 3) {
        throw fail('A waiver reason (minimum 3 characters) is required when waiving a clearance requirement.', 400);
      }
    }

    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      await lockOpenCase(q, c, caseId);
      const rows = await q('SELECT id, department, form_data_json FROM offboarding_tasks WHERE id=? AND case_id=? AND company_id=?', [taskId, caseId, c]);
      if (!rows.length) throw fail('Offboarding clearance task not found.', 404);

      let noteVal = d.note || null;
      let waiverVal = d.status === 'Waived' ? (d.waiverReason || d.note || '').trim() : null;
      let formJson = rows[0].form_data_json || null;

      if (d.formData) {
        const checkedCnt = d.formData.checklist.filter(x => x.checked).length;
        const normalizedForm = {
          ...d.formData,
          signedAt: d.formData.signedAt || now,
        };
        formJson = JSON.stringify(normalizedForm);
        noteVal = `KT signed by ${normalizedForm.signerName} (${checkedCnt}/${normalizedForm.checklist.length} items · Docs/Credentials: ${normalizedForm.credentialsTransferred ? 'Transferred' : 'Pending'})${normalizedForm.remarks ? ` — ${normalizedForm.remarks.slice(0, 140)}` : ''}`;
      } else if (d.status === 'Waived') {
        noteVal = `Waived: ${waiverVal}`;
      } else if (d.status === 'Pending') {
        waiverVal = null;
      }

      await q(
        'UPDATE offboarding_tasks SET status=?, note=?, waiver_reason=?, form_data_json=?, cleared_by=?, cleared_at=? WHERE id=? AND company_id=?',
        [d.status, noteVal, waiverVal, formJson, d.status === 'Pending' ? null : req.user.id, d.status === 'Pending' ? null : now, taskId, c]
      );
      await q('UPDATE offboarding_cases SET updated_at=? WHERE id=? AND company_id=?', [now, caseId, c]);
      await audit(q, req.user, `offboarding.task_${d.status.toLowerCase()}`, taskId);
    });
    res.status(204).end();
  }));

  app.post('/api/offboarding/:id/exit-interview', auth, can('people.write'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      primaryExitReason: text(2, 80),
      ratings: z.object({
        role: z.coerce.number().int().min(1).max(5),
        manager: z.coerce.number().int().min(1).max(5),
        compensation: z.coerce.number().int().min(1).max(5),
        culture: z.coerce.number().int().min(1).max(5),
      }),
      openFeedback: optText(2000),
      attritionType: z.enum(['Regrettable', 'Non-Regrettable']),
      eligibleForRehire: z.enum(['Yes', 'No', 'Conditional']),
      hrNotes: optText(2000),
    }).parse(req.body);

    const now = new Date().toISOString();
    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const cases = await q('SELECT id, employee_id, status FROM offboarding_cases WHERE id=? AND company_id=?', [caseId, c]);
      if (!cases.length) throw fail('Offboarding case not found.', 404);
      const oc = cases[0];
      if (oc.status === 'Cancelled') throw fail('Cannot record exit interview on a cancelled case.', 409);

      const existing = await q('SELECT id FROM offboarding_exit_interviews WHERE company_id=? AND case_id=? LIMIT 1', [c, caseId]);
      if (existing.length) {
        await q(
          `UPDATE offboarding_exit_interviews
           SET primary_exit_reason=?, rating_role=?, rating_manager=?, rating_compensation=?, rating_culture=?, open_feedback=?, attrition_type=?, eligible_for_rehire=?, hr_notes=?, updated_by=?, updated_at=?
           WHERE id=? AND company_id=?`,
          [
            d.primaryExitReason, d.ratings.role, d.ratings.manager, d.ratings.compensation, d.ratings.culture,
            d.openFeedback || null, d.attritionType, d.eligibleForRehire, d.hrNotes || null, req.user.id, now, existing[0].id, c,
          ]
        );
        result = { id: existing[0].id, updated: true };
      } else {
        const id = randomUUID();
        await q(
          `INSERT INTO offboarding_exit_interviews(id,company_id,case_id,employee_id,primary_exit_reason,rating_role,rating_manager,rating_compensation,rating_culture,open_feedback,attrition_type,eligible_for_rehire,hr_notes,submitted_by_source,submitted_by,submitted_at,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id, c, caseId, oc.employee_id, d.primaryExitReason,
            d.ratings.role, d.ratings.manager, d.ratings.compensation, d.ratings.culture,
            d.openFeedback || null, d.attritionType, d.eligibleForRehire, d.hrNotes || null,
            'HR', req.user.id, now, req.user.id, now,
          ]
        );
        result = { id, updated: false };
      }

      const taskNote = `Exit interview completed (${d.primaryExitReason}) · Attrition: ${d.attritionType} · Rehire: ${d.eligibleForRehire}`;
      await q(
        "UPDATE offboarding_tasks SET status='Cleared', note=?, waiver_reason=NULL, cleared_by=?, cleared_at=? WHERE company_id=? AND case_id=? AND department='HR Admin'",
        [taskNote, req.user.id, now, c, caseId]
      );
      await q('UPDATE offboarding_cases SET updated_at=? WHERE id=? AND company_id=?', [now, caseId, c]);
      await audit(q, req.user, 'offboarding.exit_interview_completed', caseId);
    });
    res.json(result);
  }));

  async function buildSeparationLetterPayload(q, c, caseId) {
    const cases = await q('SELECT * FROM offboarding_cases WHERE id=? AND company_id=?', [caseId, c]);
    if (!cases.length) throw fail('Offboarding case not found.', 404);
    const oc = cases[0];
    const companies = await q('SELECT name, legal_code, registration_number, address, contact_email, contact_phone FROM companies WHERE id=?', [c]);
    const emps = await q('SELECT id, employee_number, display_name, email, status FROM employees WHERE id=? AND company_id=?', [oc.employee_id, c]);
    const assignRows = await q(
      `SELECT s.name AS site_name, s.city, dp.name AS department_name, dg.name AS designation_name
       FROM employee_assignments a
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
       LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=a.company_id
       WHERE a.company_id=? AND a.employee_id=?
       ORDER BY CASE WHEN a.effective_to IS NULL THEN 0 ELSE 1 END, a.effective_from DESC LIMIT 1`,
      [c, oc.employee_id]
    );
    const empSpans = await q('SELECT start_date, end_date FROM employments WHERE company_id=? AND employee_id=? ORDER BY start_date ASC LIMIT 1', [c, oc.employee_id]);
    const tasks = await q('SELECT status, auto_check_key FROM offboarding_tasks WHERE company_id=? AND case_id=?', [c, caseId]);
    const savedRows = await q('SELECT * FROM offboarding_separation_letters WHERE company_id=? AND case_id=? LIMIT 1', [c, caseId]);
    const fnfRows = oc.fnf_settlement_id ? await q('SELECT status FROM fnf_settlements WHERE company_id=? AND id=?', [c, oc.fnf_settlement_id]) : [];

    const comp = companies[0] || {};
    const emp = emps[0] || {};
    const asg = assignRows[0] || {};
    const span = empSpans[0] || {};
    const saved = savedRows[0] || null;
    const today = new Date().toISOString().slice(0, 10);

    const defaultFields = {
      companyName: comp.name || 'Organization',
      companyLegalHeader: [comp.legal_code ? `Reg. Code: ${comp.legal_code}` : '', comp.registration_number ? `CIN/Reg: ${comp.registration_number}` : ''].filter(Boolean).join(' · '),
      companyAddress: comp.address || '',
      companyContact: [comp.contact_email, comp.contact_phone].filter(Boolean).join(' · '),
      employeeName: emp.display_name || '',
      employeeCode: emp.employee_number || '',
      designation: asg.designation_name || 'Associate',
      department: asg.department_name || 'Operations',
      workLocation: [asg.site_name, asg.city].filter(Boolean).join(', ') || 'Head Office',
      dateOfJoining: span.start_date || oc.resignation_date,
      resignationDate: oc.resignation_date,
      lastWorkingDay: oc.last_working_day,
      exitType: oc.exit_type,
      signatoryName: 'Head — Human Resources',
      signatoryTitle: `Authorized Signatory · ${comp.name || 'Human Resources'}`,
      clearanceConfirmed: tasks.every(t => t.status === 'Cleared' || t.status === 'Waived') || oc.status === 'Completed',
      fnfStatus: fnfRows[0]?.status || null,
    };

    const parsedSavedFields = saved ? (parseJsonSafe(saved.fields_json) || {}) : {};
    return {
      caseId,
      employeeId: oc.employee_id,
      saved: Boolean(saved),
      letterFormat: saved?.letter_format || 'combined',
      referenceNo: saved?.reference_no || `${comp.legal_code || 'HR'}/REL-EXP/${oc.last_working_day.slice(0, 4)}/${emp.employee_number || 'EMP'}`,
      issuedOn: saved?.issued_on || today,
      fields: { ...defaultFields, ...parsedSavedFields },
      defaultFields,
      bodyText: saved?.body_text || '',
      publishedDocId: saved?.published_doc_id || oc.relieving_doc_id || null,
      publishedAt: saved?.published_at || null,
      updatedAt: saved?.updated_at || null,
    };
  }

  app.get('/api/offboarding/:id/letter', auth, can('people.read', 'payroll.read'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const payload = await buildSeparationLetterPayload(requestScopedDb(db,req.user).query, req.user.company_id, caseId);
    res.json(payload);
  }));

  const separationLetterSaveSchema = z.object({
    letterFormat: z.enum(['combined', 'relieving', 'experience']),
    referenceNo: text(3, 80),
    issuedOn: isoDate,
    fields: z.object({
      companyName: text(2, 160),
      companyLegalHeader: optText(240),
      companyAddress: optText(320),
      companyContact: optText(240),
      employeeName: text(2, 160),
      employeeCode: text(1, 64),
      designation: text(1, 120),
      department: text(1, 120),
      workLocation: optText(160),
      dateOfJoining: isoDate,
      resignationDate: isoDate,
      lastWorkingDay: isoDate,
      signatoryName: text(2, 120),
      signatoryTitle: text(2, 160),
    }),
    bodyText: text(20, 12000),
    pdfData: z.string().max(3200000).optional().nullable(),
  });

  app.put('/api/offboarding/:id/letter', auth, can('people.write'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = separationLetterSaveSchema.parse(req.body);
    const now = new Date().toISOString();

    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const cases = await q('SELECT id, employee_id FROM offboarding_cases WHERE id=? AND company_id=?', [caseId, c]);
      if (!cases.length) throw fail('Offboarding case not found.', 404);
      const existing = await q('SELECT id FROM offboarding_separation_letters WHERE company_id=? AND case_id=? LIMIT 1', [c, caseId]);
      if (existing.length) {
        await q(
          `UPDATE offboarding_separation_letters
           SET letter_format=?, reference_no=?, issued_on=?, fields_json=?, body_text=?, updated_by=?, updated_at=?
           WHERE id=? AND company_id=?`,
          [d.letterFormat, d.referenceNo, d.issuedOn, JSON.stringify(d.fields), d.bodyText, req.user.id, now, existing[0].id, c]
        );
      } else {
        await q(
          `INSERT INTO offboarding_separation_letters(id,company_id,case_id,employee_id,letter_format,reference_no,issued_on,fields_json,body_text,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), c, caseId, cases[0].employee_id, d.letterFormat, d.referenceNo, d.issuedOn, JSON.stringify(d.fields), d.bodyText, req.user.id, now]
        );
      }
      await audit(q, req.user, 'offboarding.letter_saved', `${caseId}:${d.letterFormat}`);
    });
    res.json(await buildSeparationLetterPayload(requestScopedDb(db,req.user).query, req.user.company_id, caseId));
  }));

  app.post('/api/offboarding/:id/letter/publish', auth, can('people.write'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = separationLetterSaveSchema.parse(req.body);
    if (d.pdfData) validateBinaryDataUrl(d.pdfData,['application/pdf'],2200000);

    const now = new Date().toISOString();
    const formatTitle =
      d.letterFormat === 'relieving'
        ? 'Relieving Letter'
        : d.letterFormat === 'experience'
          ? 'Experience Certificate'
          : 'Relieving & Experience Letter';
    const safeCode = d.fields.employeeCode.replace(/[^A-Za-z0-9._-]/g, '_');
    const fileName = `${formatTitle.replace(/[^A-Za-z0-9]+/g, '-')}-${safeCode}.pdf`;

    let docId;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const cases = await q('SELECT id, employee_id, relieving_doc_id FROM offboarding_cases WHERE id=? AND company_id=?', [caseId, c]);
      if (!cases.length) throw fail('Offboarding case not found.', 404);
      const oc = cases[0];

      const existingLetter = await q('SELECT id, published_doc_id FROM offboarding_separation_letters WHERE company_id=? AND case_id=? LIMIT 1', [c, caseId]);
      docId = existingLetter[0]?.published_doc_id || oc.relieving_doc_id || randomUUID();

      const existingDoc = await q('SELECT id FROM employee_documents WHERE id=? AND company_id=?', [docId, c]);
      if (existingDoc.length) {
        await q(
          `UPDATE employee_documents
           SET title=?, doc_number=?, file_name=?, mime_type=?, file_data=?, status='Verified', review_note=?, reviewed_by=?, reviewed_at=?
           WHERE id=? AND company_id=?`,
          [
            `${formatTitle} (LWD ${d.fields.lastWorkingDay})`,
            d.referenceNo,
            d.pdfData ? fileName : null,
            d.pdfData ? 'application/pdf' : null,
            d.pdfData || null,
            `Published by HR on ${d.issuedOn} (${d.referenceNo})`,
            req.user.id,
            now,
            docId,
            c,
          ]
        );
      } else {
        await q(
          `INSERT INTO employee_documents(id,company_id,employee_id,category,title,doc_number,file_name,mime_type,file_data,status,review_note,uploaded_by,reviewed_by,reviewed_at,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            docId, c, oc.employee_id, 'Relieving Letter',
            `${formatTitle} (LWD ${d.fields.lastWorkingDay})`,
            d.referenceNo,
            d.pdfData ? fileName : null,
            d.pdfData ? 'application/pdf' : null,
            d.pdfData || null,
            'Verified',
            `Published by HR on ${d.issuedOn} (${d.referenceNo})`,
            req.user.id, req.user.id, now, now,
          ]
        );
      }

      if (existingLetter.length) {
        await q(
          `UPDATE offboarding_separation_letters
           SET letter_format=?, reference_no=?, issued_on=?, fields_json=?, body_text=?, published_doc_id=?, published_at=?, updated_by=?, updated_at=?
           WHERE id=? AND company_id=?`,
          [d.letterFormat, d.referenceNo, d.issuedOn, JSON.stringify(d.fields), d.bodyText, docId, now, req.user.id, now, existingLetter[0].id, c]
        );
      } else {
        await q(
          `INSERT INTO offboarding_separation_letters(id,company_id,case_id,employee_id,letter_format,reference_no,issued_on,fields_json,body_text,published_doc_id,published_at,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), c, caseId, oc.employee_id, d.letterFormat, d.referenceNo, d.issuedOn, JSON.stringify(d.fields), d.bodyText, docId, now, req.user.id, now]
        );
      }

      await q('UPDATE offboarding_cases SET relieving_doc_id=?, updated_at=? WHERE id=? AND company_id=?', [docId, now, caseId, c]);
      await audit(q, req.user, 'offboarding.letter_published', caseId);
      await audit(q, req.user, 'offboarding.letter_published_document', docId);
    });

    const payload = await buildSeparationLetterPayload(requestScopedDb(db,req.user).query, req.user.company_id, caseId);
    res.json({ ...payload, docId });
  }));

  app.post('/api/offboarding/:id/revoke-access', auth, can('people.write', 'access.employees', 'access.admins'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      clearDeviceMappings: z.boolean().default(true),
      note: optText(300),
    }).parse(req.body || {});

    const now = new Date().toISOString();
    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const oc = await lockOpenCase(q, c, caseId);


      const links = await q('SELECT user_id FROM employee_accounts WHERE company_id=? AND employee_id=?', [c, oc.employee_id]);
      const targetUserId = links[0]?.user_id || null;
      if (targetUserId && targetUserId === req.user.id) {
        throw fail('You cannot revoke your own active administrator session from an offboarding case. Have another HR or System Administrator execute this step.', 409);
      }

      let sessionsRevoked = 0;
      let rolesRevoked = 0;
      let resetTokensInvalidated = 0;
      let mfaRecoveryCleared = false;
      let userDisabled = false;
      if (targetUserId) {
        await q("UPDATE users SET status='Disabled' WHERE id=?", [targetUserId]);
        userDisabled = true;

        const raCnt = await q(db.singleIdentityRouting?'SELECT COUNT(*) AS count FROM role_assignments WHERE user_id=? AND company_id=?':'SELECT COUNT(*) AS count FROM role_assignments WHERE user_id=?', db.singleIdentityRouting?[targetUserId,c]:[targetUserId]);
        const urgCnt = await q(db.singleIdentityRouting?'SELECT COUNT(*) AS count FROM user_role_grants WHERE user_id=? AND company_id=?':'SELECT COUNT(*) AS count FROM user_role_grants WHERE user_id=?', db.singleIdentityRouting?[targetUserId,c]:[targetUserId]);
        const sCount = await q(db.singleIdentityRouting?'SELECT COUNT(*) AS count FROM sessions WHERE user_id=? AND company_id=? AND expires_at>?':'SELECT COUNT(*) AS count FROM sessions WHERE user_id=?', db.singleIdentityRouting?[targetUserId,c,now]:[targetUserId]);
        const rtCount = await q(db.singleIdentityRouting?'SELECT COUNT(*) AS count FROM password_reset_tokens WHERE user_id=? AND company_id=? AND used_at IS NULL':'SELECT COUNT(*) AS count FROM password_reset_tokens WHERE user_id=? AND used_at IS NULL', db.singleIdentityRouting?[targetUserId,c]:[targetUserId]);
        rolesRevoked = Number(raCnt[0]?.count || 0) + Number(urgCnt[0]?.count || 0);
        sessionsRevoked = Number(sCount[0]?.count || 0);
        resetTokensInvalidated = Number(rtCount[0]?.count || 0);

        if (db.singleIdentityRouting) {
          await expireSharedSessions(q,{companyId:c,userId:targetUserId});
          await q('UPDATE password_reset_tokens SET used_at=? WHERE user_id=? AND company_id=? AND used_at IS NULL',[now,targetUserId,c]);
        } else if (db.provider === 'mssql') {
          await q('EXEC dbo.inattend_scoped_revoke_role_assignment ?, ?, NULL', [targetUserId, c]);
          await q('EXEC dbo.inattend_scoped_revoke_user_role_grant ?, ?, NULL', [targetUserId, c]);
          await q('EXEC dbo.inattend_revoke_user_sessions ?, ?', [targetUserId, c]);
          await q('EXEC dbo.inattend_scoped_invalidate_password_resets ?, ?, 0', [targetUserId, c]);
        } else {
          await q('DELETE FROM role_assignments WHERE user_id=?', [targetUserId]);
          await q('DELETE FROM user_role_grants WHERE user_id=?', [targetUserId]);
          await q('DELETE FROM sessions WHERE user_id=?', [targetUserId]);
          await q('DELETE FROM password_reset_tokens WHERE user_id=?', [targetUserId]);
        }

        const mfaRows = await q('SELECT user_id FROM user_mfa WHERE user_id=?', [targetUserId]);
        if (mfaRows.length) {
          await q("UPDATE user_mfa SET enabled=0, recovery_hashes_json='[]', updated_at=? WHERE user_id=?", [now, targetUserId]);
          mfaRecoveryCleared = true;
        }
      }

      await q('UPDATE employees SET kiosk_pin_hash=NULL WHERE id=? AND company_id=?', [oc.employee_id, c]);

      let mappingsRemoved = 0;
      if (d.clearDeviceMappings) {
        const mCount = await q('SELECT COUNT(*) AS count FROM device_employee_mappings WHERE company_id=? AND employee_id=?', [c, oc.employee_id]);
        mappingsRemoved = Number(mCount[0]?.count || 0);
        if (mappingsRemoved > 0) {
          if (db.singleIdentityRouting) { /* handled together with role cleanup below */ }
          else if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_device_employee_mappings ?, ?', [oc.employee_id, c]);
          else await q('DELETE FROM device_employee_mappings WHERE company_id=? AND employee_id=?', [c, oc.employee_id]);
        }
      }
      if(db.singleIdentityRouting)await q('EXEC dbo.inattend_single_identity_offboard_cleanup ?,?,?,?,?,?,?',[req.sessionTokenHash,req.user.id,c,caseId,oc.employee_id,targetUserId,d.clearDeviceMappings?1:0]);

      await q(
        'UPDATE offboarding_cases SET access_revoked=1, access_revoked_at=?, access_revoked_by=?, updated_at=? WHERE id=? AND company_id=?',
        [now, req.user.id, now, caseId, c]
      );
      await q(
        "UPDATE offboarding_tasks SET status='Cleared', note=?, cleared_by=?, cleared_at=? WHERE company_id=? AND case_id=? AND auto_check_key='access'",
        [
          d.note || `Disabled login account, revoked ${rolesRevoked} RBAC role grant(s) & ${sessionsRevoked} session(s), cleared Kiosk PIN, invalidated ${resetTokensInvalidated} reset token(s) & MFA recovery codes, removed ${mappingsRemoved} device mapping(s).`,
          req.user.id, now, c, caseId
        ]
      );
      await audit(
        q,
        req.user,
        'OFFBOARDING_ACCESS_REVOKED',
        caseId
      );
      if (targetUserId) await audit(q, req.user, 'OFFBOARDING_ACCESS_REVOKED_USER', targetUserId);
      result = {
        userDisabled,
        rolesRevoked,
        sessionsRevoked,
        resetTokensInvalidated,
        mfaRecoveryCleared,
        kioskPinCleared: true,
        mappingsRemoved,
      };
    });
    res.json(result);
  }));

  app.post('/api/offboarding/:id/foreclose-loans', auth, can('payroll.close', 'payroll.prepare', 'people.write'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      note: optText(300),
    }).parse(req.body || {});

    const now = new Date().toISOString();
    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const oc = await lockOpenCase(q, c, caseId);
      const activeLoans = await q(
        "SELECT id, remaining_balance FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')",
        [c, oc.employee_id]
      );
      const recoveredBalance = addExact(activeLoans.map(l => l.remaining_balance ?? 0));
      for (const ln of activeLoans) {
        await q(
          "UPDATE employee_loans SET status='Closed', remaining_balance=0, foreclosed_at=?, foreclosure_note=? WHERE id=? AND company_id=?",
          [now, d.note || `Foreclosed on exit offboarding (${oc.last_working_day}) — carried to F&F recovery`, ln.id, c]
        );
      }
      await q('UPDATE offboarding_cases SET loans_cleared=1, updated_at=? WHERE id=? AND company_id=?', [now, caseId, c]);
      await q(
        "UPDATE offboarding_tasks SET status='Cleared', note=?, cleared_by=?, cleared_at=? WHERE company_id=? AND case_id=? AND auto_check_key='loans'",
        [d.note || `Foreclosed ${activeLoans.length} loan(s); recovery amount: ${recoveredBalance.toFixed(2)}.`, req.user.id, now, c, caseId]
      );
      await audit(q, req.user, 'offboarding.loans_foreclosed', caseId);
      result = { foreclosedCount: activeLoans.length, recoveredBalance };
    });
    res.json(result);
  }));

  app.post('/api/offboarding/:id/generate-fnf', auth, can('payroll.close', 'payroll.prepare'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      workedDays: z.coerce.number().min(0).max(31).optional(),
      leaveEncashmentDays: z.coerce.number().min(0).max(365).optional(),
      gratuityAmount: z.coerce.number().min(0).max(100000000).optional(),
      bonusAmount: z.coerce.number().min(0).max(100000000).default(0),
      noticeRecoveryDays: z.coerce.number().min(0).max(180).default(0),
      otherDeductions: z.coerce.number().min(0).max(100000000).optional(),
      notes: optText(400),
    }).parse(req.body || {});

    const now = new Date().toISOString();
    let created;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const oc = await lockOpenCase(q, c, caseId);
      const structs = await q(
        "SELECT monthly_gross, currency FROM employee_salary_structures WHERE company_id=? AND employee_id=? ORDER BY CASE status WHEN 'Active' THEN 0 ELSE 1 END, effective_from DESC LIMIT 1",
        [c, oc.employee_id]
      );
      if (!structs.length) {
        throw fail('Assign a salary structure to this employee before generating Full & Final settlement.', 400);
      }

      const calDays = daysInMonth(oc.last_working_day);
      const defaultWorkedDays = Math.min(calDays, Number(oc.last_working_day.slice(8, 10)) || 15);
      const workedDays = d.workedDays !== undefined ? d.workedDays : defaultWorkedDays;

      const encashRows = await q(
        `SELECT COALESCE(SUM(l.days), 0) AS encashable_days
         FROM leave_ledger l
         JOIN leave_types t ON t.id=l.leave_type_id AND t.company_id=l.company_id
         WHERE l.company_id=? AND l.employee_id=? AND t.encashable=1`,
        [c, oc.employee_id]
      );
      const leaveDays = d.leaveEncashmentDays !== undefined
        ? d.leaveEncashmentDays
        : Math.max(0, round2Exact(encashRows[0]?.encashable_days ?? 0));

      const loanRows = await q(
        "SELECT COALESCE(SUM(remaining_balance), 0) AS bal FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')",
        [c, oc.employee_id]
      );
      const loansTaskRows = await q(
        "SELECT note FROM offboarding_tasks WHERE company_id=? AND case_id=? AND auto_check_key='loans' LIMIT 1",
        [c, caseId]
      );
      const gratuityCalc = await computeEmployeeGratuity(q, c, oc.employee_id, oc.last_working_day);
      const activeLoanBal = round2Exact(loanRows[0]?.bal ?? 0);
      const foreclosedMatch = String(loansTaskRows[0]?.note || '').match(/recovery amount:\s*([0-9]+(?:\.[0-9]+)?)/i);
      const foreclosedRecovery = foreclosedMatch ? round2Exact(foreclosedMatch[1]) : 0;
      const defaultLoanRecovery = activeLoanBal > 0 ? activeLoanBal : foreclosedRecovery;
      const otherDeductions = d.otherDeductions !== undefined ? round2Exact(d.otherDeductions) : defaultLoanRecovery;

      const gratuityAmount = d.gratuityAmount !== undefined ? round2Exact(d.gratuityAmount) : round2Exact(gratuityCalc.gratuityPayable);

      const monthlyGross = decimalToNumberExact(structs[0].monthly_gross ?? 0);
      const currency = structs[0].currency || 'INR';
      const proratedSalary = mulDivExact(monthlyGross, workedDays, calDays);
      const leaveEncashmentAmount = mulDivExact(monthlyGross, leaveDays, calDays);
      const noticeRecoveryAmount = mulDivExact(monthlyGross, d.noticeRecoveryDays, calDays);
      const netPayable = subExact(subExact(addExact([proratedSalary,leaveEncashmentAmount,gratuityAmount,d.bonusAmount]),noticeRecoveryAmount),otherDeductions);

      const fnfId = randomUUID();
      await q(
        `INSERT INTO fnf_settlements(id,company_id,employee_id,separation_date,worked_days,calendar_days,prorated_salary,leave_encashment_days,leave_encashment_amount,gratuity_amount,bonus_amount,notice_recovery_days,notice_recovery_amount,other_deductions,net_payable,currency,status,notes,created_by,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          fnfId, c, oc.employee_id, oc.last_working_day, workedDays, calDays,
          proratedSalary, leaveDays, leaveEncashmentAmount, gratuityAmount, round2Exact(d.bonusAmount),
          d.noticeRecoveryDays, noticeRecoveryAmount, otherDeductions, netPayable, currency,
          'Draft', d.notes || `Auto-generated from Offboarding Case (${oc.exit_type})${gratuityCalc.eligible ? ` · Statutory Gratuity (${gratuityCalc.completedYears}y)` : ''}`, req.user.id, now,
        ]
      );

      await q(
        "UPDATE offboarding_cases SET fnf_settlement_id=?, status='Ready for F&F', updated_at=? WHERE id=? AND company_id=?",
        [fnfId, now, caseId, c]
      );
      await audit(q, req.user, 'offboarding.fnf_generated', caseId);
      await audit(q, req.user, 'offboarding.fnf_created', fnfId);
      created = { fnfId, proratedSalary, leaveEncashmentDays: leaveDays, leaveEncashmentAmount, gratuityAmount, gratuityDetails: gratuityCalc, otherDeductions, netPayable, currency, status: 'Draft' };
    });

    res.status(201).json(created);
  }));

  app.post('/api/offboarding/:id/complete', auth, can('people.write'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      forceWithoutFnf: z.boolean().default(false),
      note: optText(400),
    }).parse(req.body || {});

    const now = new Date().toISOString();
    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const oc = await lockOpenCase(q, c, caseId);
      if (oc.last_working_day > now.slice(0, 10)) throw fail('Finalize on or after the last working day.', 409);
      await checkExitDate(q, c, oc.employee_id, oc.last_working_day);
      const reports = await q("SELECT r.employee_id FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.manager_employee_id=? AND r.company_id=? AND e.status='Active'", [oc.employee_id, c]);
      if (reports.length) throw fail('Reassign direct reports before separating this manager.', 409);

      const assetsModuleOn = await isModuleActive(q, req.user.tenant_id||req.user.home_company_id||c, c, 'MOD_ASSETS');
      const pendingAssets = assetsModuleOn ? await getPendingEmployeeAssets(q, c, oc.employee_id) : [];
      const fnfRows = oc.fnf_settlement_id
        ? await q('SELECT id, status FROM fnf_settlements WHERE company_id=? AND id=?', [c, oc.fnf_settlement_id])
        : [];
      const fnfApproved = fnfRows[0]?.status === 'Approved';

      if (pendingAssets.length > 0 && !fnfApproved) {
        throw fail(`Exit blocked: ${pendingAssets.length} assigned asset(s) have not been returned yet.`, 409);
      }
      if (!Number(oc.access_revoked)) {
        throw fail('Exit blocked: revoke employee sessions, Kiosk PIN & device access first.', 409);
      }
      const openLoans = await q(
        "SELECT id FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')",
        [c, oc.employee_id]
      );
      if (openLoans.length > 0) {
        throw fail(`Exit blocked: ${openLoans.length} active loan(s) must be foreclosed or cleared first.`, 409);
      }
      if (!d.forceWithoutFnf && oc.fnf_settlement_id && !fnfApproved) {
        throw fail('Linked Full & Final settlement is still Draft. Approve it in Statutory & F&F or confirm override.', 409);
      }

      const pending = await q("SELECT id FROM offboarding_tasks WHERE company_id=? AND case_id=? AND auto_check_key IS NULL AND status NOT IN ('Cleared','Waived')", [c, caseId]);
      if (pending.length) throw fail('Complete or waive outstanding handover and HR tasks before finalizing.', 409);

      // Close active employment spans & site assignments cleanly at last_working_day
      await q(
        'UPDATE employments SET end_date=?, end_reason=? WHERE company_id=? AND employee_id=? AND end_date IS NULL',
        [oc.last_working_day, oc.exit_type, c, oc.employee_id]
      );
      await q(
        'UPDATE employee_assignments SET effective_to=? WHERE company_id=? AND employee_id=? AND effective_to IS NULL',
        [oc.last_working_day, c, oc.employee_id]
      );
      await q("UPDATE employees SET status='Separated' WHERE id=? AND company_id=?", [oc.employee_id, c]);

      // Archive an official Relieving & Experience Letter entry in employee_documents (reuse if already published)
      let relievingDocId = oc.relieving_doc_id || null;
      if (relievingDocId) {
        const existingDocs = await q('SELECT id FROM employee_documents WHERE id=? AND company_id=?', [relievingDocId, c]);
        if (!existingDocs.length) relievingDocId = null;
      }
      if (!relievingDocId) {
        relievingDocId = randomUUID();
        await q(
          `INSERT INTO employee_documents(id,company_id,employee_id,category,title,doc_number,status,review_note,uploaded_by,reviewed_by,reviewed_at,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            relievingDocId, c, oc.employee_id, 'Relieving Letter',
            `Relieving & Experience Certificate (LWD ${oc.last_working_day})`,
            `REL-${oc.last_working_day.replace(/-/g, '')}`,
            'Verified', d.note || `Issued upon completed ${oc.exit_type} offboarding`,
            req.user.id, req.user.id, now, now,
          ]
        );
      }

      await q(
        "UPDATE offboarding_cases SET status='Completed', relieving_doc_id=?, completed_at=?, completed_by=?, updated_at=? WHERE id=? AND company_id=?",
        [relievingDocId, now, req.user.id, now, caseId, c]
      );
      await audit(q, req.user, 'offboarding.completed', caseId);
      result = { status: 'Completed', relievingDocId, lastWorkingDay: oc.last_working_day };
    });

    res.json(result);
  }));

  app.post('/api/offboarding/:id/cancel', auth, can('people.write'), wrap(async (req, res) => {
    const caseId = z.string().uuid().parse(req.params.id);
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await lockOpenCase(q, req.user.company_id, caseId);
      await q("UPDATE offboarding_cases SET status='Cancelled', updated_at=? WHERE id=? AND company_id=?", [now, caseId, req.user.company_id]);
      await audit(q, req.user, 'offboarding.cancelled', caseId);
    });
    res.status(204).end();
  }));

  // ==================== 2. COMPANY POLICIES & DIGITAL E-ACKNOWLEDGEMENTS ====================

  app.get('/api/policies', auth, can('people.read', 'org.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [policies, activeEmps, acks] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT p.*, u.display_name AS created_by_name
         FROM company_policies p
         LEFT JOIN users u ON u.id=p.created_by
         WHERE p.company_id=?
         ORDER BY CASE p.status WHEN 'Active' THEN 0 ELSE 1 END, p.mandatory DESC, p.updated_at DESC`,
        [c]
      ),
      requestScopedDb(db,req.user).query("SELECT id, employee_number, display_name, email FROM employees WHERE company_id=? AND status='Active' ORDER BY display_name ASC", [c]),
      requestScopedDb(db,req.user).query('SELECT policy_id, policy_version, employee_id, acknowledged_at FROM policy_acknowledgements WHERE company_id=?', [c]),
    ]);

    const ackByKey = new Map();
    for (const a of acks) {
      const k = `${a.policy_id}|${a.policy_version}`;
      if (!ackByKey.has(k)) ackByKey.set(k, new Set());
      ackByKey.get(k).add(a.employee_id);
    }

    const totalActive = activeEmps.length;
    const enriched = policies.map(p => {
      const signedSet = ackByKey.get(`${p.id}|${p.version}`) || new Set();
      const acknowledgedCount = activeEmps.filter(e => signedSet.has(e.id)).length;
      const pendingCount = p.status === 'Active' ? Math.max(0, totalActive - acknowledgedCount) : 0;
      return {
        ...p,
        mandatory: Boolean(Number(p.mandatory)),
        targetCount: totalActive,
        acknowledgedCount,
        pendingCount,
        compliancePct: totalActive ? Math.round((acknowledgedCount / totalActive) * 100) : 100,
      };
    });

    const summary = {
      activePolicies: enriched.filter(p => p.status === 'Active').length,
      mandatoryPolicies: enriched.filter(p => p.status === 'Active' && p.mandatory).length,
      pendingMandatorySignoffs: enriched.filter(p => p.status === 'Active' && p.mandatory).reduce((s, p) => s + p.pendingCount, 0),
      totalAcknowledged: enriched.filter(p => p.status === 'Active').reduce((s, p) => s + p.acknowledgedCount, 0),
    };

    res.json({ summary, policies: enriched, categories: POLICY_CATEGORIES });
  }));

  app.post('/api/policies', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const d = z.object({
      title: text(2, 180),
      category: z.enum(POLICY_CATEGORIES).default('Handbook'),
      version: text(1, 24).default('1.0'),
      summary: optText(400),
      content: text(10, 20000),
      effectiveDate: isoDate,
      mandatory: z.boolean().default(true),
      appliesTo: z.enum(['All', 'New Hires']).default('All'),
    }).parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q(
        `INSERT INTO company_policies(id,company_id,title,category,version,summary,content,effective_date,mandatory,applies_to,status,created_by,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, d.title, d.category, d.version, d.summary || null, d.content, d.effectiveDate, d.mandatory ? 1 : 0, d.appliesTo, 'Active', req.user.id, now, now]
      );
      await audit(q, req.user, 'policy.created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/policies/:id', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      title: text(2, 180).optional(),
      category: z.enum(POLICY_CATEGORIES).optional(),
      version: text(1, 24).optional(),
      summary: optText(400),
      content: text(10, 20000).optional(),
      effectiveDate: isoDate.optional(),
      mandatory: z.boolean().optional(),
      status: z.enum(['Active', 'Archived']).optional(),
    }).parse(req.body);

    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const rows = await q('SELECT * FROM company_policies WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Policy not found.', 404);
      const cur = rows[0];
      const changed = ['title','content','category','summary'].some(key =>
        d[key] !== undefined && (d[key] || '') !== (cur[key] || '')
      ) || (d.effectiveDate !== undefined && d.effectiveDate !== cur.effective_date)
        || (d.mandatory !== undefined && Number(d.mandatory) !== Number(cur.mandatory));
      const nextVersion = d.version ?? cur.version;
      if (changed && nextVersion === cur.version) throw fail('Enter a new version when changing a published policy.', 409);
      if (nextVersion !== cur.version) {
        const signed = await q('SELECT id FROM policy_acknowledgements WHERE company_id=? AND policy_id=? AND policy_version=?', [req.user.company_id,id,nextVersion]);
        if (signed.length) throw fail('That policy version already has signatures. Choose a new version.', 409);
      }
      await q(
        `UPDATE company_policies
         SET title=?, category=?, version=?, summary=?, content=?, effective_date=?, mandatory=?, status=?, updated_at=?
         WHERE id=? AND company_id=?`,
        [
          d.title ?? cur.title,
          d.category ?? cur.category,
          d.version ?? cur.version,
          d.summary !== undefined ? d.summary : cur.summary,
          d.content ?? cur.content,
          d.effectiveDate ?? cur.effective_date,
          d.mandatory !== undefined ? (d.mandatory ? 1 : 0) : Number(cur.mandatory),
          d.status ?? cur.status,
          now,
          id,
          req.user.company_id,
        ]
      );
      await audit(q, req.user, 'policy.updated', `${id}:v${d.version ?? cur.version}`);
    });
    res.status(204).end();
  }));

  app.get('/api/policies/:id/acknowledgements', auth, can('people.read', 'org.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const polRows = await requestScopedDb(db,req.user).query('SELECT * FROM company_policies WHERE id=? AND company_id=?', [id, c]);
    if (!polRows.length) throw fail('Policy not found.', 404);
    const pol = polRows[0];

    const [acks, emps] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT a.id, a.employee_id, a.policy_version, a.signed_name, a.ip_address, a.acknowledged_at,
                e.employee_number, e.display_name, e.email
         FROM policy_acknowledgements a
         JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id
         WHERE a.company_id=? AND a.policy_id=? AND a.policy_version=?
         ORDER BY a.acknowledged_at DESC`,
        [c, id, pol.version]
      ),
      requestScopedDb(db,req.user).query("SELECT id, employee_number, display_name, email FROM employees WHERE company_id=? AND status='Active' ORDER BY display_name ASC", [c]),
    ]);

    const signedIds = new Set(acks.map(a => a.employee_id));
    const pending = emps.filter(e => !signedIds.has(e.id));

    res.json({
      policy: { ...pol, mandatory: Boolean(Number(pol.mandatory)) },
      acknowledged: acks,
      pending,
    });
  }));

  app.post('/api/policies/:id/remind', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const polRows = await requestScopedDb(db,req.user).query('SELECT * FROM company_policies WHERE id=? AND company_id=?', [id, c]);
    if (!polRows.length) throw fail('Policy not found.', 404);
    const pol = polRows[0];
    if (pol.status !== 'Active') throw fail('Archived policies cannot send reminders.', 409);

    const [acks, emps] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT employee_id FROM policy_acknowledgements WHERE company_id=? AND policy_id=? AND policy_version=?', [c, id, pol.version]),
      requestScopedDb(db,req.user).query("SELECT id, email FROM employees WHERE company_id=? AND status='Active'", [c]),
    ]);
    const signedIds = new Set(acks.map(a => a.employee_id));
    const pendingEmps = emps.filter(e => !signedIds.has(e.id));

    if (pendingEmps.length > 0) {
      await triggerTransactionalEvent(requestScopedDb(db,req.user), c, 'policy_signoff_reminder', {
        tenantId: req.user.tenant_id || req.user.home_company_id || c,
        subject: `Action Required: Sign "${pol.title}" (v${pol.version})`,
        summary: `${pendingEmps.length} employee(s) have pending digital sign-off for "${pol.title}" (effective ${pol.effective_date}).`,
        recipientEmail: pendingEmps.map(e => e.email).filter(Boolean).slice(0, 50).join(', '),
        payload: { policyId: pol.id, title: pol.title, version: pol.version, pendingCount: pendingEmps.length },
      });
      await audit(requestScopedDb(db,req.user).query, req.user, 'policy.reminder_sent', `${id}:pending=${pendingEmps.length}`);
    }

    res.json({ pendingCount: pendingEmps.length, notified: pendingEmps.length > 0 });
  }));

  // Employee self-service policies & digital sign-off
  app.get('/api/self/policies', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const [policies, myAcks] = await Promise.all([
      requestScopedDb(db,req.user).query("SELECT * FROM company_policies WHERE company_id=? AND status='Active' ORDER BY mandatory DESC, effective_date DESC", [c]),
      requestScopedDb(db,req.user).query('SELECT policy_id, policy_version, signed_name, acknowledged_at FROM policy_acknowledgements WHERE company_id=? AND employee_id=?', [c, emp.id]),
    ]);
    const ackMap = new Map(myAcks.map(a => [`${a.policy_id}|${a.policy_version}`, a]));
    const items = policies.map(p => {
      const ack = ackMap.get(`${p.id}|${p.version}`) || null;
      return {
        ...p,
        mandatory: Boolean(Number(p.mandatory)),
        acknowledged: Boolean(ack),
        signedName: ack?.signed_name || null,
        acknowledgedAt: ack?.acknowledged_at || null,
      };
    });
    res.json({
      employee: emp,
      pendingMandatoryCount: items.filter(i => i.mandatory && !i.acknowledged).length,
      items,
    });
  }));

  app.post('/api/self/policies/:id/acknowledge', auth, wrap(async (req, res) => {
    const policyId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      version: text(1, 24),
      signedName: text(2, 150),
      confirmed: z.literal(true, { errorMap: () => ({ message: 'Please confirm that you have read and agree to this policy.' }) }),
    }).parse(req.body);

    const now = new Date().toISOString();
    const ip = String(req.ip || '').slice(0, 80) || null;
    const ua = String(req.get('user-agent') || '').slice(0, 240) || null;

    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const emp = await linked(q, req.user);
      await q('UPDATE companies SET name=name WHERE id=?', [c]);
      const polRows = await q("SELECT * FROM company_policies WHERE id=? AND company_id=? AND status='Active'", [policyId, c]);
      if (!polRows.length) throw fail('Active policy not found.', 404);
      const pol = polRows[0];
      if (pol.version !== d.version) throw fail('This policy has changed. Refresh and read the latest version before signing.', 409);

      const existing = await q(
        'SELECT id FROM policy_acknowledgements WHERE company_id=? AND policy_id=? AND policy_version=? AND employee_id=?',
        [c, policyId, pol.version, emp.id]
      );
      if (existing.length) throw fail('You have already signed this version.', 409);
      await q(
          `INSERT INTO policy_acknowledgements(id,company_id,policy_id,policy_version,employee_id,user_id,signed_name,ip_address,user_agent,acknowledged_at)
           VALUES(?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), c, policyId, pol.version, emp.id, req.user.id, d.signedName, ip, ua, now]
      );

      // Check if employee has now signed all mandatory active policies -> auto-verify their Policy Sign-Off pre-boarding task!
      const mandatoryPols = await q("SELECT id, version FROM company_policies WHERE company_id=? AND status='Active' AND mandatory=1", [c]);
      const empAcks = await q('SELECT policy_id, policy_version FROM policy_acknowledgements WHERE company_id=? AND employee_id=?', [c, emp.id]);
      const ackSet = new Set(empAcks.map(a => `${a.policy_id}|${a.policy_version}`));
      const allSigned = mandatoryPols.every(mp => ackSet.has(`${mp.id}|${mp.version}`));
      if (allSigned) {
        await q(
          "UPDATE preboarding_items SET status='Verified', completed_at=COALESCE(completed_at,?), verified_at=? WHERE company_id=? AND employee_id=? AND category='Policy Sign-Off' AND status IN ('Pending','Submitted')",
          [now, now, c, emp.id]
        );
      }

      await audit(q, req.user, 'policy.acknowledged', `${policyId}:v${pol.version}`);
    });

    res.status(201).json({ acknowledged: true, acknowledgedAt: now });
  }));

  // ==================== 3. PRE-BOARDING & DAY-1 ONBOARDING CHECKLISTS ====================

  app.get('/api/preboarding', auth, can('people.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [emps, items, docs, assets, policies, acks] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT e.id, e.employee_number, e.display_name, e.email, e.created_at,
                (SELECT MAX(em.start_date) FROM employments em WHERE em.employee_id=e.id AND em.company_id=e.company_id) AS hire_date
         FROM employees e
         WHERE e.company_id=? AND e.status='Active'
         ORDER BY e.created_at DESC LIMIT 200`,
        [c]
      ),
      requestScopedDb(db,req.user).query('SELECT * FROM preboarding_items WHERE company_id=? ORDER BY stage ASC, created_at ASC', [c]),
      requestScopedDb(db,req.user).query("SELECT employee_id, COUNT(*) AS total, SUM(CASE WHEN status='Verified' THEN 1 ELSE 0 END) AS verified FROM employee_documents WHERE company_id=? GROUP BY employee_id", [c]),
      requestScopedDb(db,req.user).query("SELECT assigned_employee_id AS employee_id, COUNT(*) AS cnt FROM company_assets WHERE company_id=? AND status='Assigned' GROUP BY assigned_employee_id", [c]),
      requestScopedDb(db,req.user).query("SELECT id, version FROM company_policies WHERE company_id=? AND status='Active' AND mandatory=1", [c]),
      requestScopedDb(db,req.user).query('SELECT employee_id, policy_id, policy_version FROM policy_acknowledgements WHERE company_id=?', [c]),
    ]);

    const itemsByEmp = new Map();
    for (const it of items) {
      if (!itemsByEmp.has(it.employee_id)) itemsByEmp.set(it.employee_id, []);
      itemsByEmp.get(it.employee_id).push({ ...it, required: Boolean(Number(it.required)) });
    }
    const docMap = new Map(docs.map(d => [d.employee_id, { total: Number(d.total || 0), verified: Number(d.verified || 0) }]));
    const assetMap = new Map(assets.map(a => [a.employee_id, Number(a.cnt || 0)]));
    const ackSet = new Set(acks.map(a => `${a.policy_id}|${a.policy_version}|${a.employee_id}`));

    const employees = emps.map(e => {
      const list = itemsByEmp.get(e.id) || [];
      const done = list.filter(i => i.status === 'Verified' || i.status === 'Waived').length;
      const submitted = list.filter(i => i.status === 'Submitted').length;
      const mandatorySigned = policies.filter(p => ackSet.has(`${p.id}|${p.version}|${e.id}`)).length;
      return {
        ...e,
        initialized: list.length > 0,
        items: list,
        totalItems: list.length,
        verifiedItems: done,
        submittedItems: submitted,
        progressPct: list.length ? Math.round((done / list.length) * 100) : 0,
        kycDocs: docMap.get(e.id) || { total: 0, verified: 0 },
        assignedAssets: assetMap.get(e.id) || 0,
        mandatoryPoliciesSigned: mandatorySigned,
        mandatoryPoliciesTotal: policies.length,
      };
    });

    const initializedList = employees.filter(e => e.initialized);
    res.json({
      summary: {
        trackedEmployees: initializedList.length,
        fullyOnboarded: initializedList.filter(e => e.progressPct === 100).length,
        awaitingHrReview: initializedList.reduce((s, e) => s + e.submittedItems, 0),
        uninitializedCount: employees.length - initializedList.length,
      },
      employees,
    });
  }));

  app.post('/api/preboarding/:employeeId/initialize', auth, can('people.write'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    let created = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const emps = await q("SELECT id FROM employees WHERE id=? AND company_id=? AND status IN ('Active','Preboarding')", [employeeId, req.user.company_id]);
      if (!emps.length) throw fail('Employee not found.', 404);
      created = await initializePreboardingForEmployee(q, req.user.company_id, employeeId);
      await audit(q, req.user, 'preboarding.initialized', employeeId);
    });
    res.status(201).json({ initialized: true, itemCount: created });
  }));

  app.patch('/api/preboarding/items/:itemId', auth, can('people.write'), wrap(async (req, res) => {
    const itemId = z.string().uuid().parse(req.params.itemId);
    const d = z.object({
      status: z.enum(['Pending', 'Submitted', 'Verified', 'Waived']),
      hrNote: optText(300),
    }).parse(req.body);

    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT id FROM preboarding_items WHERE id=? AND company_id=?', [itemId, req.user.company_id]);
      if (!rows.length) throw fail('Pre-boarding checklist item not found.', 404);
      await q(
        'UPDATE preboarding_items SET status=?, hr_note=?, verified_by=?, verified_at=? WHERE id=? AND company_id=?',
        [d.status, d.hrNote || null, ['Verified', 'Waived'].includes(d.status) ? req.user.id : null, ['Verified', 'Waived'].includes(d.status) ? now : null, itemId, req.user.company_id]
      );
      await audit(q, req.user, `preboarding.item_${d.status.toLowerCase()}`, itemId);
    });
    res.status(204).end();
  }));

  // ==================== 4. UPCOMING JOINERS & DAY-1 READINESS ====================
  const DOC_SLOT_CATEGORIES = {
    identity_kyc: new Set(['PAN Card', 'Aadhaar / National ID', 'Passport']),
    offer_letter: new Set(['Offer Letter', 'Appointment Letter']),
    profile_photo: new Set(['Profile Photo']),
    bank_statutory: new Set(['Bank Proof']),
    policy_acks: new Set(['Policy Acknowledgement']),
  };

  function resolveDocSlot(doc) {
    if (doc.slot_key && DOC_SLOT_CATEGORIES[doc.slot_key]) return doc.slot_key;
    for (const [slot, cats] of Object.entries(DOC_SLOT_CATEGORIES)) {
      if (cats.has(doc.category)) return slot;
    }
    return 'custom';
  }

  app.get('/api/onboarding/upcoming-joiners', auth, can('people.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const todayIso = new Date().toISOString().slice(0, 10);
    const past7Iso = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const next30Iso = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

    const [emps, allDocs, allPre, activePolicies, allAcks, shiftMasters, rosterCounts, leaveTypes, leaveBalances, deviceMaps, holidaysCount] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT e.id, e.employee_number, e.display_name, e.email, e.phone, e.whatsapp_number,
                e.work_mode_default, e.access_mode, e.default_shift_master_id, e.biometric_code,
                CASE WHEN e.kiosk_pin_hash IS NOT NULL AND e.kiosk_pin_hash<>'' THEN 1 ELSE 0 END AS has_kiosk_pin,
                e.status, e.created_at,
                em.start_date AS hire_date,
                a.site_id, s.name AS site_name,
                a.department_id, dp.name AS department_name,
                a.designation_id, dg.name AS designation_name,
                u.id AS user_id, u.username,
                mgr.display_name AS manager_name
         FROM employees e
         LEFT JOIN employments em ON em.id=(
           SELECT em2.id FROM employments em2 WHERE em2.employee_id=e.id AND em2.company_id=e.company_id
           ORDER BY CASE WHEN em2.end_date IS NULL THEN 0 ELSE 1 END, em2.start_date DESC LIMIT 1
         )
         LEFT JOIN employee_assignments a ON a.id=(
           SELECT a2.id FROM employee_assignments a2 WHERE a2.employment_id=em.id
           ORDER BY CASE WHEN a2.effective_to IS NULL THEN 0 ELSE 1 END, a2.effective_from DESC LIMIT 1
         )
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id
         LEFT JOIN org_masters dg ON dg.id=a.designation_id
         LEFT JOIN employee_accounts ea ON ea.employee_id=e.id AND ea.company_id=e.company_id
         LEFT JOIN users u ON u.id=ea.user_id AND u.company_id=e.company_id
         LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id
         LEFT JOIN employees mgr ON mgr.id=rl.manager_employee_id AND mgr.company_id=e.company_id
         WHERE e.company_id=? AND e.status IN ('Preboarding','Active')
         ORDER BY em.start_date ASC, e.display_name ASC`,
        [c]
      ),
      requestScopedDb(db,req.user).query('SELECT id, employee_id, category, slot_key, status, review_note FROM employee_documents WHERE company_id=?', [c]),
      requestScopedDb(db,req.user).query('SELECT * FROM preboarding_items WHERE company_id=? ORDER BY stage ASC, created_at ASC', [c]),
      requestScopedDb(db,req.user).query("SELECT id, version FROM company_policies WHERE company_id=? AND status='Active' AND mandatory=1", [c]),
      requestScopedDb(db,req.user).query('SELECT policy_id, policy_version, employee_id FROM policy_acknowledgements WHERE company_id=?', [c]),
      requestScopedDb(db,req.user).query("SELECT id, code, name, start_time, end_time FROM shift_masters WHERE company_id=? AND status='Active' ORDER BY name", [c]),
      requestScopedDb(db,req.user).query('SELECT employee_id, COUNT(*) AS cnt FROM active_shift_rosters WHERE company_id=? AND shift_date>=? GROUP BY employee_id', [c, past7Iso]),
      requestScopedDb(db,req.user).query("SELECT id, code, name FROM leave_types WHERE company_id=? AND status='Active'", [c]),
      requestScopedDb(db,req.user).query('SELECT employee_id, COUNT(DISTINCT leave_type_id) AS cnt FROM leave_ledger WHERE company_id=? GROUP BY employee_id', [c]),
      requestScopedDb(db,req.user).query('SELECT employee_id, COUNT(*) AS cnt FROM device_employee_mappings WHERE company_id=? GROUP BY employee_id', [c]),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS cnt FROM leave_holidays WHERE company_id=?', [c]),
    ]);

    const shiftMap = new Map(shiftMasters.map(s => [s.id, s]));
    const rosterSet = new Set(rosterCounts.filter(r => Number(r.cnt) > 0).map(r => r.employee_id));
    const leaveBalMap = new Map(leaveBalances.map(r => [r.employee_id, Number(r.cnt || 0)]));
    const devMap = new Map(deviceMaps.map(r => [r.employee_id, Number(r.cnt || 0)]));
    const ackSet = new Set(allAcks.map(a => `${a.policy_id}|${a.policy_version}|${a.employee_id}`));

    const docsByEmp = new Map();
    for (const d of allDocs) {
      if (!docsByEmp.has(d.employee_id)) docsByEmp.set(d.employee_id, []);
      docsByEmp.get(d.employee_id).push(d);
    }
    const preByEmp = new Map();
    for (const p of allPre) {
      if (!preByEmp.has(p.employee_id)) preByEmp.set(p.employee_id, []);
      preByEmp.get(p.employee_id).push({ ...p, required: Boolean(Number(p.required)) });
    }

    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    const hasCompanyLeavePolicy = leaveTypes.length > 0;
    const holidayCount = Number(holidaysCount[0]?.cnt || 0);

    const joiners = [];
    for (const e of emps) {
      const doj = e.hire_date || null;
      const dojMs = doj ? Date.parse(`${doj}T00:00:00Z`) : NaN;
      const daysUntilDoj = Number.isFinite(dojMs) ? Math.round((dojMs - todayMs) / 86400000) : null;
      const within7Days = daysUntilDoj !== null && daysUntilDoj >= -7 && daysUntilDoj <= 7;
      const isUpcoming = e.status === 'Preboarding' || (doj && doj >= past7Iso && doj <= next30Iso);
      if (!isUpcoming) continue;

      const empDocs = docsByEmp.get(e.id) || [];
      const mandatorySigned = activePolicies.filter(p => ackSet.has(`${p.id}|${p.version}|${e.id}`)).length;
      const policiesComplete = activePolicies.length === 0 ? true : mandatorySigned >= activePolicies.length;

      const slotOrder = ['identity_kyc', 'offer_letter', 'profile_photo', 'bank_statutory', 'policy_acks'];
      const slotStatus = {};
      for (const slot of slotOrder) {
        if (slot === 'policy_acks') {
          const uploadedPolicyDocs = empDocs.filter(d => resolveDocSlot(d) === 'policy_acks');
          if (activePolicies.length > 0 && policiesComplete) {
            slotStatus[slot] = 'Verified';
          } else if (uploadedPolicyDocs.some(d => d.status === 'Verified')) {
            slotStatus[slot] = 'Verified';
          } else if (uploadedPolicyDocs.some(d => d.status === 'Rejected')) {
            slotStatus[slot] = 'Action Required';
          } else if (uploadedPolicyDocs.some(d => d.status === 'Pending')) {
            slotStatus[slot] = 'Pending Review';
          } else if (activePolicies.length === 0) {
            slotStatus[slot] = 'Verified';
          } else {
            slotStatus[slot] = 'Missing';
          }
          continue;
        }
        const matched = empDocs.filter(d => resolveDocSlot(d) === slot);
        if (matched.some(d => d.status === 'Verified')) slotStatus[slot] = 'Verified';
        else if (matched.some(d => d.status === 'Rejected')) slotStatus[slot] = 'Action Required';
        else if (matched.some(d => d.status === 'Pending')) slotStatus[slot] = 'Pending Review';
        else slotStatus[slot] = 'Missing';
      }

      const docsTotalSlots = slotOrder.length;
      const docsVerifiedCount = slotOrder.filter(s => slotStatus[s] === 'Verified').length;
      const docsPendingCount = empDocs.filter(d => d.status === 'Pending').length;
      const docsActionRequiredCount = empDocs.filter(d => d.status === 'Rejected').length;
      const docsMissingSlots = slotOrder.filter(s => slotStatus[s] === 'Missing').length;

      const shiftObj = e.default_shift_master_id ? shiftMap.get(e.default_shift_master_id) : null;
      const hasShift = Boolean(shiftObj || rosterSet.has(e.id));
      const hasLeavePolicy = hasCompanyLeavePolicy || (leaveBalMap.get(e.id) || 0) > 0;
      const hasBiometric = Boolean(e.biometric_code || (devMap.get(e.id) || 0) > 0 || Number(e.has_kiosk_pin) === 1);
      const hasWhatsApp = Boolean(e.whatsapp_number || e.phone);
      const hasBiometricOrWhatsApp = hasBiometric || hasWhatsApp;
      const hasLogin = Boolean(e.user_id);

      const preItems = preByEmp.get(e.id) || [];
      const preDone = preItems.filter(i => i.status === 'Verified' || i.status === 'Waived').length;

      const missingDocuments = docsMissingSlots > 0 || docsActionRequiredCount > 0;
      const pendingVerification = docsPendingCount > 0 || preItems.some(i => i.status === 'Submitted');
      const setupIncomplete = !hasShift || !hasLeavePolicy || !hasBiometricOrWhatsApp || (e.access_mode !== 'biometric_whatsapp_only' && !hasLogin);
      const readyForDay1 = !missingDocuments && !pendingVerification && !setupIncomplete;

      joiners.push({
        id: e.id,
        employee_number: e.employee_number,
        display_name: e.display_name,
        email: e.email,
        phone: e.phone,
        whatsapp_number: e.whatsapp_number,
        work_mode_default: e.work_mode_default || 'Site',
        access_mode: e.access_mode || 'ess_now',
        default_shift_master_id: e.default_shift_master_id || null,
        default_shift_name: shiftObj ? `${shiftObj.name} (${shiftObj.code})` : (rosterSet.has(e.id) ? 'Rostered' : null),
        biometric_code: e.biometric_code || null,
        status: e.status,
        hire_date: doj,
        daysUntilDoj,
        within7Days,
        site_id: e.site_id,
        site_name: e.site_name,
        department_name: e.department_name,
        designation_name: e.designation_name,
        manager_name: e.manager_name,
        username: e.username || null,
        readiness: {
          docsVerifiedCount,
          docsTotalSlots,
          docsPendingCount,
          docsActionRequiredCount,
          docsMissingSlots,
          slotStatus,
          mandatoryPoliciesSigned: mandatorySigned,
          mandatoryPoliciesTotal: activePolicies.length,
          hasShift,
          hasLeavePolicy,
          leavePolicySummary: hasCompanyLeavePolicy ? `${leaveTypes.length} leave type(s)` : 'Not configured',
          holidayCount,
          hasBiometric,
          hasWhatsApp,
          hasBiometricOrWhatsApp,
          hasLogin,
          preboardingDone: preDone,
          preboardingTotal: preItems.length,
          missingDocuments,
          pendingVerification,
          setupIncomplete,
          readyForDay1,
        },
        preboardingItems: preItems,
      });
    }

    res.json({
      summary: {
        total: joiners.length,
        preboardingCount: joiners.filter(j => j.status === 'Preboarding').length,
        missingDocuments: joiners.filter(j => j.readiness.missingDocuments).length,
        pendingVerification: joiners.filter(j => j.readiness.pendingVerification).length,
        setupIncomplete: joiners.filter(j => j.readiness.setupIncomplete).length,
        readyForDay1: joiners.filter(j => j.readiness.readyForDay1).length,
      },
      shiftMasters,
      companyDefaults: {
        leaveTypesCount: leaveTypes.length,
        holidayCount,
      },
      joiners,
    });
  }));

  app.post('/api/onboarding/:employeeId/quick-setup', auth, can('people.write'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    const d = z.object({
      defaultShiftMasterId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
      publishInitialRoster: z.boolean().optional().default(false),
      biometricCode: optText(64),
      whatsappNumber: optText(40),
      workModeDefault: z.enum(['Site', 'Office', 'WFH', 'Hybrid', 'Field']).optional(),
      accessMode: z.enum(['ess_now', 'preboarding_doj', 'biometric_whatsapp_only']).optional(),
      activateNow: z.boolean().optional().default(false),
    }).parse(req.body);

    const c = req.user.company_id;
    const now = new Date().toISOString();
    let publishedDays = 0;

    await requestScopedDb(db,req.user).transaction(async q => {
      const emps = await q(
        `SELECT e.id, e.status, e.default_shift_master_id, e.biometric_code, e.whatsapp_number, e.work_mode_default, e.access_mode,
                (SELECT start_date FROM employments WHERE company_id=e.company_id AND employee_id=e.id ORDER BY start_date DESC LIMIT 1) AS hire_date
         FROM employees e WHERE e.id=? AND e.company_id=?`,
        [employeeId, c]
      );
      if (!emps.length) throw fail('Employee not found.', 404);
      const cur = emps[0];

      let shiftInfo = null;
      const nextShiftId = d.defaultShiftMasterId !== undefined ? (d.defaultShiftMasterId || null) : cur.default_shift_master_id;
      if (nextShiftId) {
        const sm = await q('SELECT id, start_time, end_time, grace_minutes, late_mark_after_minutes, half_day_hours, full_day_hours FROM shift_masters WHERE id=? AND company_id=?', [nextShiftId, c]);
        if (!sm.length) throw fail('Shift master not found.', 404);
        shiftInfo = sm[0];
      }

      const nextStatus = d.activateNow && cur.status === 'Preboarding' ? 'Active' : cur.status;
      await q(
        'UPDATE employees SET default_shift_master_id=?, biometric_code=?, whatsapp_number=?, work_mode_default=?, access_mode=?, status=? WHERE id=? AND company_id=?',
        [
          nextShiftId,
          d.biometricCode !== undefined ? d.biometricCode : cur.biometric_code,
          d.whatsappNumber !== undefined ? d.whatsappNumber : cur.whatsapp_number,
          d.workModeDefault !== undefined ? d.workModeDefault : cur.work_mode_default,
          d.accessMode !== undefined ? d.accessMode : (cur.access_mode || 'ess_now'),
          nextStatus,
          employeeId,
          c,
        ]
      );

      if (d.publishInitialRoster && shiftInfo) {
        publishedDays=await publishInitialRoster(q,{company:c,employeeId,shiftId:shiftInfo.id,startDate:cur.hire_date||now.slice(0,10),user:req.user,siteScope:req.siteScope});
      }

      await audit(q, req.user, d.activateNow ? 'employee.activated_from_preboarding' : 'employee.onboarding_quick_setup', employeeId);
    });

    res.json({ ok: true, publishedDays });
  }));

  app.post('/api/onboarding/:employeeId/activate', auth, can('people.write'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    await requestScopedDb(db,req.user).transaction(async q => {
      const emps = await q('SELECT id, status FROM employees WHERE id=? AND company_id=?', [employeeId, req.user.company_id]);
      if (!emps.length) throw fail('Employee not found.', 404);
      if (emps[0].status === 'Active') return;
      if (emps[0].status !== 'Preboarding') throw fail('Only Preboarding employees can be activated here.', 409);
      await q("UPDATE employees SET status='Active' WHERE id=? AND company_id=?", [employeeId, req.user.company_id]);
      await audit(q, req.user, 'employee.activated', employeeId);
    });
    res.json({ status: 'Active' });
  }));

  app.get('/api/self/preboarding', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const items = await requestScopedDb(db,req.user).query(
      'SELECT * FROM preboarding_items WHERE company_id=? AND employee_id=? ORDER BY stage ASC, created_at ASC',
      [req.user.company_id, emp.id]
    );
    const mapped = items.map(i => ({ ...i, required: Boolean(Number(i.required)) }));
    const done = mapped.filter(i => i.status === 'Verified' || i.status === 'Waived').length;
    res.json({
      employee: emp,
      items: mapped,
      progressPct: mapped.length ? Math.round((done / mapped.length) * 100) : 100,
      pendingCount: mapped.filter(i => i.status === 'Pending').length,
    });
  }));

  app.post('/api/self/preboarding/:itemId/submit', auth, wrap(async (req, res) => {
    const itemId = z.string().uuid().parse(req.params.itemId);
    const d = z.object({
      note: optText(300),
    }).parse(req.body || {});
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linked(q, req.user);
      const rows = await q('SELECT id, status FROM preboarding_items WHERE id=? AND company_id=? AND employee_id=?', [itemId, req.user.company_id, emp.id]);
      if (!rows.length) throw fail('Checklist item not found.', 404);
      if (rows[0].status === 'Verified') throw fail('This item is already verified by HR.', 409);
      await q(
        "UPDATE preboarding_items SET status='Submitted', employee_note=?, completed_at=? WHERE id=? AND company_id=?",
        [d.note || null, now, itemId, req.user.company_id]
      );
      await audit(q, req.user, 'preboarding.item_submitted', itemId);
    });
    res.json({ status: 'Submitted', completedAt: now });
  }));
}
