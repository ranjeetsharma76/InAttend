import {snapshotRows, payoutRows, reconcilePayout, validDestination} from './modules/payroll/payout.js';
import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getPendingEmployeeAssets } from './enterprise-ops.js';
import { isModuleActive } from './modules/flags/flagsCache.js';
import { computeAnnualTaxWithProofs } from './statutory-helpers.js';
import { addExact, subExact, mulExact, divExact, productDivExact, percentOfExact, round0Exact, round2Exact, decimalToNumberExact } from '../shared/finance/exactDecimal.js';
import { bankExportAmount, esicExportAmounts } from './modules/payroll/statutoryExportAmounts.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const round2 = v => round2Exact(v ?? 0);



function ecrClean(v) {
  return String(v ?? '').replace(/#~#/g, ' ').replace(/[\r\n]/g, ' ').trim();
}

function parseJson(raw, fallback) {
  try { return JSON.parse(raw || ''); } catch { return fallback; }
}

/**
 * Computes indicative annual Indian Income Tax under New Regime vs Old Regime (with 4% cess).
 */
export function compareTaxRegimes(annualGross, decl = {}) {
  const gross = Math.max(0, decimalToNumberExact(annualGross ?? 0));

  // New Regime (FY 2025-26 slabs + Rs 75,000 standard deduction + 87A rebate up to Rs 12L taxable)
  const newStdDed = Math.min(75000, gross);
  const newTaxable = Math.max(0, subExact(gross, newStdDed));
  let newBase = 0;
  if (newTaxable > 1200000) {
    const slabs = [
      [400000, 0],
      [800000, 0.05],
      [1200000, 0.10],
      [1600000, 0.15],
      [2000000, 0.20],
      [2400000, 0.25],
      [Infinity, 0.30]
    ];
    let prev = 0;
    for (const [cap, rate] of slabs) {
      if (newTaxable > prev) {
        newBase = addExact([newBase, mulExact(subExact(Math.min(newTaxable, cap), prev, 2), rate, 4)], 4);
        prev = cap;
      }
    }
  }
  const newTotal = round0Exact(mulExact(newBase, 1.04, 4));

  // Old Regime (Rs 50,000 standard deduction + chapter VI-A exemptions)
  const oldStdDed = Math.min(50000, gross);
  const c80c = Math.min(150000, Math.max(0, decimalToNumberExact(decl.sec_80c ?? decl.sec80c ?? 0)));
  const c80d = Math.min(100000, Math.max(0, decimalToNumberExact(decl.sec_80d ?? decl.sec80d ?? 0)));
  const cHra = Math.max(0, decimalToNumberExact(decl.hra_annual ?? decl.hraAnnual ?? 0));
  const cHome = Math.min(200000, Math.max(0, decimalToNumberExact(decl.home_loan_interest ?? decl.homeLoanInterest ?? 0)));
  const cNps = Math.min(50000, Math.max(0, decimalToNumberExact(decl.nps_80ccd ?? decl.nps80ccd ?? 0)));
  const cOther = Math.max(0, decimalToNumberExact(decl.other_exemptions ?? decl.otherExemptions ?? 0));
  const oldDeductions = addExact([oldStdDed, c80c, c80d, cHra, cHome, cNps, cOther]);
  const oldTaxable = Math.max(0, subExact(gross, oldDeductions));
  let oldBase = 0;
  if (oldTaxable > 500000) {
    const slabs = [
      [250000, 0],
      [500000, 0.05],
      [1000000, 0.20],
      [Infinity, 0.30]
    ];
    let prev = 0;
    for (const [cap, rate] of slabs) {
      if (oldTaxable > prev) {
        oldBase = addExact([oldBase, mulExact(subExact(Math.min(oldTaxable, cap), prev, 2), rate, 4)], 4);
        prev = cap;
      }
    }
  }
  const oldTotal = round0Exact(mulExact(oldBase, 1.04, 4));

  return {
    annualGross: round0Exact(gross),
    newRegime: { taxableIncome: round0Exact(newTaxable), standardDeduction: newStdDed, annualTax: newTotal, monthlyTds: divExact(newTotal, 12, 0) },
    oldRegime: { taxableIncome: round0Exact(oldTaxable), totalDeductions: round0Exact(oldDeductions), annualTax: oldTotal, monthlyTds: divExact(oldTotal, 12, 0) },
    recommended: newTotal <= oldTotal ? 'new' : 'old',
    savings: Math.abs(newTotal - oldTotal)
  };
}

export function registerStatutoryFinance(app, { db, auth, can, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q(
      'SELECT e.id, e.display_name, e.employee_number FROM employee_accounts a JOIN employees e ON e.id = a.employee_id AND e.company_id = a.company_id WHERE a.user_id = ? AND a.company_id = ? AND e.status = ?',
      [user.id, user.company_id, 'Active']
    );
    if (!rows.length) throw fail('No active employee is linked to this account.', 403);
    return rows[0];
  };

  async function loadRunContext(q, companyId, runId) {
    const runs = await q('SELECT * FROM payroll_runs WHERE id = ? AND company_id = ?', [runId, companyId]);
    if (!runs.length) throw fail('Payroll run not found.', 404);
    const run = runs[0];
    const slips = await q(
      "SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold' ORDER BY employee_id",
      [companyId, runId]
    );
    return { run, slips:snapshotRows(slips) };
  }

  // Summary endpoint for Statutory & Finance hub
  app.get('/api/payroll/statutory/summary', auth, can('payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [runs, fnfs, taxes] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT id, period, status, employee_count, total_gross, total_deductions, total_employer_contrib, total_net_pay, currency, pay_date FROM payroll_runs WHERE company_id = ? ORDER BY period DESC LIMIT 24', [c]),
      requestScopedDb(db,req.user).query('SELECT status, net_payable FROM fnf_settlements WHERE company_id = ?', [c]),
      requestScopedDb(db,req.user).query('SELECT status, regime FROM tax_declarations WHERE company_id = ?', [c])
    ]);
    res.json({
      runs,
      fnfCount: fnfs.length,
      fnfPending: fnfs.filter(f => f.status === 'Draft').length,
      fnfTotalPayable: addExact(fnfs.map(f => f.net_payable ?? 0)),
      taxTotal: taxes.length,
      taxPending: taxes.filter(t => t.status === 'Submitted').length
    });
  }));

  app.get('/api/payroll/runs/:runId/payout-check', auth, can('payroll.close'), wrap(async (req, res) => {
    const {run, slips} = await loadRunContext(requestScopedDb(db,req.user).query, req.user.company_id, req.params.runId);
    res.json(reconcilePayout(run, slips));
  }));

  // 1. EPF ECR v2 Text File (#~# delimited)
  app.get('/api/payroll/runs/:runId/statutory/epf-ecr.txt', auth, can('payroll.read'), wrap(async (req, res) => {
    const { run, slips } = await loadRunContext(requestScopedDb(db,req.user).query, req.user.company_id, req.params.runId);
    const lines = [];
    for (const sl of slips) {
      const deds = parseJson(sl.deductions_json, []);
      const empCont = parseJson(sl.employer_contrib_json, []);
      const pfDed = deds.find(x => String(x.code || '').toUpperCase().includes('PF'));
      const eePf = round0Exact(pfDed?.amount ?? 0);
      if (!eePf) continue;
      if (!sl.uan_number) throw fail('UAN missing for ' + sl.employee_number + '. Check the payroll snapshot before exporting ECR.', 409);
      const gross = round0Exact(sl.gross_earnings || sl.total_earnings || 0);
      const epfWages = Math.min(gross, eePf > 0 ? divExact(eePf, 0.12, 0) : 15000);
      const epsWages = Math.min(epfWages, 15000);
      const edliWages = epsWages;
      const epsContrib = percentOfExact(epsWages, 8.33, 0);
      const erPfTotal = round0Exact(empCont.find(x => String(x.code || '').toUpperCase().includes('PF'))?.amount || eePf);
      const epfEpsDiff = Math.max(0, subExact(erPfTotal, epsContrib));
      const ncpDays = round0Exact(sl.lop_days ?? 0);
      lines.push([
        ecrClean(sl.uan_number),
        ecrClean(sl.display_name),
        gross,
        epfWages,
        epsWages,
        edliWages,
        eePf,
        epsContrib,
        epfEpsDiff,
        ncpDays,
        0
      ].join('#~#'));
    }
    await audit(requestScopedDb(db,req.user).query, req.user, 'payroll.epf_ecr_exported', run.id);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="EPF-ECR-${run.period}.txt"`);
    res.send(lines.join('\r\n') + (lines.length ? '\r\n' : ''));
  }));

  // 2. ESIC Monthly Contribution CSV
  app.get('/api/payroll/runs/:runId/statutory/esic.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const { run, slips } = await loadRunContext(requestScopedDb(db,req.user).query, req.user.company_id, req.params.runId);
    const rows = [['IP Number', 'IP Name', 'No of Days Worked', 'Total Monthly Wages', 'Employee Share (0.75%)', 'Employer Share (3.25%)', 'Reason Code', 'Last Working Day']];
    for (const sl of slips) {
      const deds = parseJson(sl.deductions_json, []);
      const empCont = parseJson(sl.employer_contrib_json, []);
      const esiDed = deds.find(x => String(x.code || '').toUpperCase().includes('ESI'));
      const esiEmployer = empCont.find(x => String(x.code || '').toUpperCase().includes('ESI'));
      if (!esiDed?.amount && !esiEmployer?.amount) continue;
      const basis = sl.total_earnings == null ? sl.gross_earnings : subExact(sl.total_earnings, sl.reimbursement_amount ?? 0);
      const { gross, employee: eeEsi, employer: erEsi } = esicExportAmounts({ gross: basis,
        employeeContribution: esiDed?.amount, employerContribution: esiEmployer?.amount });
      if (!sl.esi_number) throw fail('ESI number missing for ' + sl.employee_number + '. Check the payroll snapshot.', 409);
      rows.push([
        sl.esi_number,
        sl.display_name,
        Number(sl.payable_days || 0),
        gross,
        eeEsi,
        erEsi,
        Number(sl.payable_days || 0) === 0 ? '1' : '0',
        ''
      ]);
    }
    await audit(requestScopedDb(db,req.user).query, req.user, 'payroll.esic_exported', run.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ESIC-${run.period}.csv"`);
    res.send(rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // 3. State-wise Professional Tax Register CSV
  app.get('/api/payroll/runs/:runId/statutory/pt.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const { run, slips } = await loadRunContext(requestScopedDb(db,req.user).query, req.user.company_id, req.params.runId);
    const rows = [['Period', 'Employee Number', 'Employee Name', 'Site', 'State', 'Gross Earnings', 'Professional Tax']];
    for (const sl of slips) {
      const deds = parseJson(sl.deductions_json, []);
      const pt = deds.find(x => String(x.code || '').toUpperCase() === 'PT')?.amount ?? 0;
      rows.push([
        run.period,
        sl.employee_number,
        sl.display_name,
        sl.site_name || 'Main Site',
        sl.site_state || 'Not set',
        round2(sl.gross_earnings ?? sl.total_earnings ?? 0),
        round2(pt)
      ]);
    }
    await audit(requestScopedDb(db,req.user).query, req.user, 'payroll.pt_exported', run.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="PT-Register-${run.period}.csv"`);
    res.send(rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // 4. Bank Advice / NEFT Bulk Salary Payout CSV (HDFC, ICICI, Axis, SBI, Generic)
  app.get('/api/payroll/runs/:runId/bank-advice/:bank.csv', auth, can('payroll.close'), wrap(async (req, res) => {
    const bank = z.enum(['hdfc', 'icici', 'axis', 'sbi', 'generic']).parse(String(req.params.bank || '').toLowerCase());
    const { run, slips } = await loadRunContext(requestScopedDb(db,req.user).query, req.user.company_id, req.params.runId);
    const payDate = run.pay_date || new Date().toISOString().slice(0, 10);
    const rows = [];
    if (bank === 'hdfc') {
      rows.push(['Transaction Type', 'Beneficiary Code', 'Beneficiary Account Number', 'Instrument Amount', 'Beneficiary Name', 'IFSC Code', 'Value Date', 'Payment Details 1', 'Email']);
    } else if (bank === 'icici') {
      rows.push(['Mode', 'Beneficiary Name', 'Account No', 'IFSC Code', 'Amount', 'Payment Date', 'Remarks', 'Employee Code']);
    } else if (bank === 'axis') {
      rows.push(['Payment Mode', 'Corporate Ref', 'Beneficiary Name', 'Account Number', 'IFSC', 'Amount', 'Value Date', 'Narration']);
    } else if (bank === 'sbi') {
      rows.push(['Employee ID', 'Beneficiary Name', 'Bank Name', 'IFSC Code', 'Account Number', 'Net Salary', 'Salary Period', 'Narration']);
    } else {
      rows.push(['Employee Number', 'Employee Name', 'Bank Name', 'Account Number', 'IFSC Code', 'Currency', 'Net Pay', 'Pay Date', 'Period', 'Narration']);
    }

    for (const sl of payoutRows(run, slips)) {
      const net = bankExportAmount(sl.net_pay);
      const {bank_account_no:acctNo, bank_ifsc:ifsc, bank_name:bankName} = sl;
      const mode = ifsc.toUpperCase().startsWith(bank.toUpperCase().slice(0, 4)) ? 'I' : 'N';
      const narration = `Salary ${run.period} ${sl.employee_number}`;

      if (bank === 'hdfc') rows.push([mode, sl.employee_number, acctNo, net, sl.display_name, ifsc, payDate, narration, sl.email || '']);
      else if (bank === 'icici') rows.push([mode === 'I' ? 'FT' : 'NEFT', sl.display_name, acctNo, ifsc, net, payDate, narration, sl.employee_number]);
      else if (bank === 'axis') rows.push(['NEFT', `${run.period}-${sl.employee_number}`, sl.display_name, acctNo, ifsc, net, payDate, narration]);
      else if (bank === 'sbi') rows.push([sl.employee_number, sl.display_name, bankName, ifsc, acctNo, net, run.period, narration]);
      else rows.push([sl.employee_number, sl.display_name, bankName, acctNo, ifsc, sl.currency || run.currency || 'INR', net, payDate, run.period, narration]);
    }
    await audit(requestScopedDb(db,req.user).query, req.user, `payroll.bank_advice_${bank}`, run.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Bank-Advice-${bank.toUpperCase()}-${run.period}.csv"`);
    res.send(rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // 5. Full & Final (F&F) Settlement Calculator & Register
  app.get('/api/payroll/fnf', auth, can('payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [items, employees] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT f.*, e.employee_number, e.display_name, e.status AS employee_status,
                u1.display_name AS created_by_name, u2.display_name AS approved_by_name,
                (SELECT COUNT(*) FROM company_assets a WHERE a.company_id = f.company_id AND a.assigned_employee_id = f.employee_id AND a.status = 'Assigned') AS pending_asset_count
         FROM fnf_settlements f
         JOIN employees e ON e.id = f.employee_id AND e.company_id = f.company_id
         LEFT JOIN users u1 ON u1.id = f.created_by
         LEFT JOIN users u2 ON u2.id = f.approved_by
         WHERE f.company_id = ?
         ORDER BY f.created_at DESC LIMIT 200`,
        [c]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT e.id, e.employee_number, e.display_name, e.status,
                (SELECT MAX(em.end_date) FROM employments em WHERE em.employee_id = e.id AND em.company_id = e.company_id) AS separation_date,
                (SELECT s.monthly_gross FROM employee_salary_structures s WHERE s.employee_id = e.id AND s.company_id = e.company_id AND s.status = 'Active' ORDER BY s.effective_from DESC LIMIT 1) AS monthly_gross,
                (SELECT COALESCE(SUM(l.days), 0) FROM leave_ledger l JOIN leave_types t ON t.id = l.leave_type_id WHERE l.company_id = e.company_id AND l.employee_id = e.id AND t.encashable = 1) AS encashable_days,
                (SELECT COUNT(*) FROM company_assets a WHERE a.company_id = e.company_id AND a.assigned_employee_id = e.id AND a.status = 'Assigned') AS pending_asset_count
         FROM employees e
         WHERE e.company_id = ?
         ORDER BY CASE WHEN e.status <> 'Active' THEN 0 ELSE 1 END, e.display_name`,
        [c]
      )
    ]);
    res.json({
      items: items.map(i => ({ ...i, pending_asset_count: Number(i.pending_asset_count || 0) })),
      employees: employees.map(e => ({ ...e, pending_asset_count: Number(e.pending_asset_count || 0) })),
    });
  }));

  app.post('/api/payroll/fnf/calculate', auth, can('payroll.close', 'payroll.prepare'), wrap(async (req, res) => {
    const d = z.object({
      employeeId: z.string().uuid(),
      separationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      workedDays: z.coerce.number().min(0).max(31),
      calendarDays: z.coerce.number().int().min(28).max(31).optional(),
      leaveEncashmentDays: z.coerce.number().min(0).max(365).default(0),
      gratuityAmount: z.coerce.number().min(0).max(100000000).default(0),
      bonusAmount: z.coerce.number().min(0).max(100000000).default(0),
      noticeRecoveryDays: z.coerce.number().min(0).max(180).default(0),
      otherDeductions: z.coerce.number().min(0).max(100000000).default(0),
      notes: z.string().trim().max(500).optional()
    }).parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    const separation = new Date(d.separationDate + 'T00:00:00Z');
    if (!Number.isFinite(separation.getTime()) || separation.toISOString().slice(0,10) !== d.separationDate)
      throw fail('Invalid separation date.', 400);
    d.calendarDays ??= new Date(Date.UTC(separation.getUTCFullYear(), separation.getUTCMonth()+1, 0)).getUTCDate();
    if (d.workedDays > d.calendarDays) throw fail('Worked days exceed the settlement period.', 400);
    let created;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const emp = await q('SELECT id, display_name FROM employees WHERE id = ? AND company_id = ?', [d.employeeId, c]);
      if (!emp.length) throw fail('Employee not found.', 404);
      const structs = await q(
        "SELECT monthly_gross, currency FROM employee_salary_structures WHERE company_id = ? AND employee_id = ? AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1",
        [c, d.employeeId, d.separationDate]
      );
      if (!structs.length) throw fail('Assign a salary structure to this employee before calculating Full & Final settlement.', 400);
      const monthlyGross = structs[0].monthly_gross ?? 0;
      const currency = structs[0].currency || 'INR';
      const proratedSalary = productDivExact([monthlyGross, d.workedDays], d.calendarDays, 2);
      const leaveEncashmentAmount = productDivExact([monthlyGross, d.leaveEncashmentDays], d.calendarDays, 2);
      const noticeRecoveryAmount = productDivExact([monthlyGross, d.noticeRecoveryDays], d.calendarDays, 2);
      const netPayable = subExact(
        addExact([proratedSalary, leaveEncashmentAmount, d.gratuityAmount, d.bonusAmount], 2),
        addExact([noticeRecoveryAmount, d.otherDeductions], 2),
        2,
      );

      await q(
        `INSERT INTO fnf_settlements(id, company_id, employee_id, separation_date, worked_days, calendar_days, prorated_salary, leave_encashment_days, leave_encashment_amount, gratuity_amount, bonus_amount, notice_recovery_days, notice_recovery_amount, other_deductions, net_payable, currency, status, notes, created_by, created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, c, d.employeeId, d.separationDate, d.workedDays, d.calendarDays, proratedSalary, d.leaveEncashmentDays, leaveEncashmentAmount, round2(d.gratuityAmount), round2(d.bonusAmount), d.noticeRecoveryDays, noticeRecoveryAmount, round2(d.otherDeductions), netPayable, currency, 'Draft', d.notes || null, req.user.id, now]
      );
      await audit(q, req.user, 'payroll.fnf_created', id);
      created = { id, proratedSalary, leaveEncashmentAmount, noticeRecoveryAmount, netPayable, currency, status: 'Draft' };
    });
    res.status(201).json(created);
  }));

  app.post('/api/payroll/fnf/:id/approve', auth, can('payroll.close'), wrap(async (req, res) => {
    const body = z.object({
      recoveryOverrideNote: z.string().trim().min(5).max(400).optional(),
    }).parse(req.body || {});
    const now = new Date().toISOString();
    let leaveDaysDebited = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM fnf_settlements WHERE id = ? AND company_id = ?', [req.params.id, c]);
      if (!rows.length) throw fail('F&F settlement not found.', 404);
      const fnf = rows[0];
      if (fnf.status !== 'Draft') throw fail('Only Draft settlements can be approved.', 409);
      const assetsEnabled = await isModuleActive(q, req.user.tenant_id||req.user.home_company_id|| c, c, 'MOD_ASSETS');
      const pendingAssets = assetsEnabled ? await getPendingEmployeeAssets(q, c, fnf.employee_id) : [];
      if (pendingAssets.length > 0 && !body.recoveryOverrideNote) {
        const list = pendingAssets.map(a => `${a.asset_tag} (${a.name})`).join(', ');
        throw fail(`Exit asset clearance pending: ${pendingAssets.length} unreturned asset(s) — ${list}. Return assets in IT & Physical Assets or record an audited recovery override note.`, 409);
      }
      const nextNotes = body.recoveryOverrideNote
        ? `${fnf.notes ? `${fnf.notes} | ` : ''}[Asset Recovery Override: ${body.recoveryOverrideNote}]`
        : fnf.notes;
      await q(
        "UPDATE fnf_settlements SET status = 'Approved', notes = ?, approved_by = ?, approved_at = ? WHERE id = ? AND company_id = ?",
        [nextNotes || null, req.user.id, now, req.params.id, c]
      );

      // Auto-debit encashed leave days from encashable tracked leave_types in leave_ledger (idempotent)
      let remainingToDebit = round2(Math.max(0, decimalToNumberExact(fnf.leave_encashment_days ?? 0)));
      if (remainingToDebit > 0) {
        const encashTypes = await q(
          `SELECT t.id, t.code, COALESCE(SUM(l.days), 0) AS bal
           FROM leave_types t
           LEFT JOIN leave_ledger l ON l.leave_type_id = t.id AND l.company_id = t.company_id AND l.employee_id = ?
           WHERE t.company_id = ? AND t.tracks_balance = 1 AND t.encashable = 1
           GROUP BY t.id, t.code
           ORDER BY bal DESC`,
          [fnf.employee_id, c]
        );
        for (const lt of encashTypes) {
          if (remainingToDebit <= 0) break;
          const avail = round2(Math.max(0, decimalToNumberExact(lt.bal ?? 0)));
          if (avail <= 0) continue;
          const take = round2(Math.min(avail, remainingToDebit));
          const idemKey = `fnf-encash:${fnf.id}:${lt.id}`;
          const exists = await q('SELECT id FROM leave_ledger WHERE company_id=? AND idempotency_key=?', [c, idemKey]);
          if (!exists.length) {
            await q(
              `INSERT INTO leave_ledger(id, company_id, employee_id, leave_type_id, entry_type, days, effective_date, period, request_id, idempotency_key, reason, created_at, actor_id)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
              [
                randomUUID(), c, fnf.employee_id, lt.id, 'fnf_encashment', -take,
                fnf.separation_date || now.slice(0, 10), (fnf.separation_date || now).slice(0, 7),
                fnf.id, idemKey, `Full & Final leave encashment settlement (${take}d)`, now, req.user.id,
              ]
            );
            leaveDaysDebited = addExact([leaveDaysDebited, take]);
          }
          remainingToDebit = subExact(remainingToDebit, take);
        }
      }

      if (pendingAssets.length > 0 && body.recoveryOverrideNote) {
        await audit(q, req.user, 'payroll.fnf_asset_override', req.params.id);
      }
      await audit(q, req.user, 'payroll.fnf_approved', `${req.params.id}:leave_debited=${leaveDaysDebited}`);
    });
    res.json({ status: 'Approved', leaveDaysDebited });
  }));

  app.get('/api/payroll/fnf/:id/bank-advice/:bank.csv', auth, can('payroll.close'), wrap(async (req, res) => {
    const bank = String(req.params.bank || 'generic').toLowerCase();
    if (!['hdfc', 'icici', 'axis', 'sbi', 'generic'].includes(bank)) throw fail('Unsupported bank template.', 400);
    const c = req.user.company_id;
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT f.*, e.employee_number, e.display_name, e.email,
              (SELECT s.bank_name FROM employee_salary_structures s WHERE s.company_id=f.company_id AND s.employee_id=f.employee_id ORDER BY CASE s.status WHEN 'Active' THEN 0 ELSE 1 END, s.effective_from DESC LIMIT 1) AS bank_name,
              (SELECT s.bank_account_no FROM employee_salary_structures s WHERE s.company_id=f.company_id AND s.employee_id=f.employee_id ORDER BY CASE s.status WHEN 'Active' THEN 0 ELSE 1 END, s.effective_from DESC LIMIT 1) AS bank_account_no,
              (SELECT s.bank_ifsc FROM employee_salary_structures s WHERE s.company_id=f.company_id AND s.employee_id=f.employee_id ORDER BY CASE s.status WHEN 'Active' THEN 0 ELSE 1 END, s.effective_from DESC LIMIT 1) AS bank_ifsc
       FROM fnf_settlements f
       JOIN employees e ON e.id = f.employee_id AND e.company_id = f.company_id
       WHERE f.id = ? AND f.company_id = ?`,
      [req.params.id, c]
    );
    if (!rows.length) throw fail('F&F settlement not found.', 404);
    const fnf = rows[0];
    if (fnf.status !== 'Approved') throw fail('Approve the F&F settlement before exporting a bank payout advice file.', 409);

    const net = bankExportAmount(fnf.net_payable);
    const acctNo = String(fnf.bank_account_no || '').trim();
    const ifsc = String(fnf.bank_ifsc || '').trim().toUpperCase();
    if (net === '0.00' || !validDestination(acctNo,ifsc)) throw fail('Check the settlement amount, bank account and IFSC before export.',409);
    const bankName = fnf.bank_name || '';
    const payDate = (fnf.approved_at || new Date().toISOString()).slice(0, 10);
    const mode = ifsc.toUpperCase().startsWith(bank.toUpperCase().slice(0, 4)) ? 'I' : 'N';
    const narration = `FnF Settlement ${fnf.employee_number} LWD ${fnf.separation_date}`;

    const csvRows = [];
    if (bank === 'hdfc') {
      csvRows.push(['Transaction Type', 'Beneficiary Code', 'Beneficiary Account No', 'Instrument Amount', 'Beneficiary Name', 'IFSC Code', 'Value Date', 'Narration', 'Email']);
      csvRows.push([mode, fnf.employee_number, acctNo, net, fnf.display_name, ifsc, payDate, narration, fnf.email || '']);
    } else if (bank === 'icici') {
      csvRows.push(['Mode', 'Beneficiary Name', 'Account Number', 'IFSC', 'Amount', 'Payment Date', 'Remarks', 'Employee Code']);
      csvRows.push([mode === 'I' ? 'FT' : 'NEFT', fnf.display_name, acctNo, ifsc, net, payDate, narration, fnf.employee_number]);
    } else if (bank === 'axis') {
      csvRows.push(['Payment Method', 'Corporate Reference', 'Beneficiary Name', 'Account Number', 'IFSC Code', 'Amount', 'Value Date', 'Narration']);
      csvRows.push(['NEFT', `FNF-${fnf.employee_number}`, fnf.display_name, acctNo, ifsc, net, payDate, narration]);
    } else if (bank === 'sbi') {
      csvRows.push(['Employee ID', 'Employee Name', 'Bank Name', 'IFSC', 'Account Number', 'Amount', 'Separation Date', 'Narration']);
      csvRows.push([fnf.employee_number, fnf.display_name, bankName, ifsc, acctNo, net, fnf.separation_date, narration]);
    } else {
      csvRows.push(['Employee Code', 'Employee Name', 'Bank Name', 'Account Number', 'IFSC / Routing', 'Currency', 'Net F&F Payable', 'Pay Date', 'Separation Date', 'Narration']);
      csvRows.push([fnf.employee_number, fnf.display_name, bankName, acctNo, ifsc, fnf.currency || 'INR', net, payDate, fnf.separation_date, narration]);
    }

    await audit(requestScopedDb(db,req.user).query, req.user, `payroll.fnf_bank_advice_${bank}`, fnf.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="FnF-Bank-Advice-${bank.toUpperCase()}-${fnf.employee_number}.csv"`);
    res.send(csvRows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // 6. Employee Tax Declarations & HR Proof Verification
  const taxLock = db.provider === 'mssql' ? ' WITH (UPDLOCK,HOLDLOCK)' : '';
  function taxYear(value) {
    const year = Number(String(value).slice(0, 4));
    const short = year + '-' + String(year + 1).slice(-2);
    if (!Number.isInteger(year) || year < 1000 || year > 9998 ||
        (value !== short && value !== year + '-' + (year + 1))) {
      throw fail('Use consecutive financial years like 2026-27.', 400);
    }
    return short;
  }
  const taxSchema = z.object({
    financialYear: z.string().regex(/^\d{4}-\d{2,4}$/, 'Use financial year format like 2026-27.'),
    regime: z.enum(['new', 'old']),
    sec80c: z.coerce.number().min(0).max(500000).default(0),
    sec80d: z.coerce.number().min(0).max(200000).default(0),
    hraAnnual: z.coerce.number().min(0).max(5000000).default(0),
    homeLoanInterest: z.coerce.number().min(0).max(500000).default(0),
    nps80ccd: z.coerce.number().min(0).max(200000).default(0),
    otherExemptions: z.coerce.number().min(0).max(5000000).default(0),
    proofReference: z.string().trim().max(300).optional()
  });

  app.get('/api/self/tax-declarations', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const [declarations, structs] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT * FROM tax_declarations WHERE company_id = ? AND employee_id = ? ORDER BY financial_year DESC', [req.user.company_id, emp.id]),
      requestScopedDb(db,req.user).query("SELECT annual_ctc, monthly_gross, currency, tax_regime FROM employee_salary_structures WHERE company_id = ? AND employee_id = ? AND status = 'Active' ORDER BY effective_from DESC LIMIT 1", [req.user.company_id, emp.id])
    ]);
    const annualGross = structs.length ? mulExact(structs[0].monthly_gross ?? 0, 12) : 0;
    const latest = declarations[0] || {};
    res.json({
      employee: emp,
      annualGross,
      currency: structs[0]?.currency || 'INR',
      currentRegime: structs[0]?.tax_regime || 'new',
      comparison: compareTaxRegimes(annualGross, latest),
      declarations
    });
  }));

  app.post('/api/self/tax-declarations', auth, wrap(async (req, res) => {
    const d = taxSchema.parse(req.body);
    d.financialYear = taxYear(d.financialYear);
    const year = Number(d.financialYear.slice(0,4));
    const now = new Date().toISOString();
    let declId;
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await linked(q, req.user);
      const existing = await q('SELECT id, status FROM tax_declarations' + taxLock + ' WHERE company_id = ? AND employee_id = ? AND financial_year IN (?,?,?)', [req.user.company_id, emp.id, d.financialYear, year+'-'+(year+1), 'FY '+d.financialYear]);
      if (existing.some(row => row.status === 'Approved')) throw fail('Approved tax declarations are locked.', 409);
      if (existing.length) {
        declId = existing[0].id;
        await q(
          `UPDATE tax_declarations SET financial_year=?, regime=?, sec_80c=?, sec_80d=?, hra_annual=?, home_loan_interest=?, nps_80ccd=?, other_exemptions=?, proof_reference=?, status='Submitted', review_note=NULL, submitted_at=?, reviewed_by=NULL, reviewed_at=NULL WHERE id=? AND company_id=?`,
          [d.financialYear, d.regime, round2(d.sec80c), round2(d.sec80d), round2(d.hraAnnual), round2(d.homeLoanInterest), round2(d.nps80ccd), round2(d.otherExemptions), d.proofReference || null, now, declId, req.user.company_id]
        );
      } else {
        declId = randomUUID();
        await q(
          `INSERT INTO tax_declarations(id, company_id, employee_id, financial_year, regime, sec_80c, sec_80d, hra_annual, home_loan_interest, nps_80ccd, other_exemptions, proof_reference, status, submitted_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [declId, req.user.company_id, emp.id, d.financialYear, d.regime, round2(d.sec80c), round2(d.sec80d), round2(d.hraAnnual), round2(d.homeLoanInterest), round2(d.nps80ccd), round2(d.otherExemptions), d.proofReference || null, 'Submitted', now]
        );
      }
      await audit(q, req.user, 'tax.declaration_submitted', declId);
    });
    res.status(201).json({ id: declId, status: 'Submitted' });
  }));

  app.get('/api/payroll/tax-declarations', auth, can('payroll.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT d.*, e.employee_number, e.display_name,
              (SELECT s.monthly_gross FROM employee_salary_structures s WHERE s.company_id = d.company_id AND s.employee_id = d.employee_id AND s.status = 'Active' ORDER BY s.effective_from DESC LIMIT 1) AS monthly_gross,
              u.display_name AS reviewed_by_name
       FROM tax_declarations d
       JOIN employees e ON e.id = d.employee_id AND e.company_id = d.company_id
       LEFT JOIN users u ON u.id = d.reviewed_by
       WHERE d.company_id = ?
       ORDER BY CASE WHEN d.status = 'Submitted' THEN 0 ELSE 1 END, d.submitted_at DESC LIMIT 200`,
      [req.user.company_id]
    );
    res.json(rows.map(r => ({
      ...r,
      comparison: compareTaxRegimes(mulExact(r.monthly_gross ?? 0, 12), r)
    })));
  }));

  app.post('/api/payroll/tax-declarations/:id/review', auth, can('payroll.close', 'payroll.prepare'), wrap(async (req, res) => {
    const d = z.object({
      status: z.enum(['Approved', 'Rejected']),
      submittedAt: z.string().optional(),
      reviewNote: z.string().trim().min(1).max(500)
    }).parse(req.body);
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT id, employee_id, status, submitted_at FROM tax_declarations' + taxLock + ' WHERE id = ? AND company_id = ?', [req.params.id, req.user.company_id]);
      if (!rows.length) throw fail('Tax declaration not found.', 404);
      const row = rows[0];
      if (row.status !== 'Submitted' || (d.submittedAt && row.submitted_at !== d.submittedAt))
        throw fail('Declaration changed. Refresh before reviewing.', 409);
      const own = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=? AND employee_id=?', [req.user.id, req.user.company_id, row.employee_id]);
      if (own.length) throw fail('A different reviewer must verify your declaration.', 403);
      await q(
        "UPDATE tax_declarations SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND company_id = ? AND status='Submitted' AND submitted_at=?",
        [d.status, d.reviewNote, req.user.id, now, req.params.id, req.user.company_id, row.submitted_at]
      );
      await audit(q, req.user, `tax.declaration_${d.status.toLowerCase()}`, req.params.id);
    });
    res.json({ status: d.status });
  }));

  // 7. Form 16 (Part B) Annual Tax Summary & Bulk Payslip Packet
  async function buildForm16Summary(q, companyId, employeeId, fyParam) {
    const now = new Date();
    const defStartYr = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    const fy = fyParam ? taxYear(fyParam) : `${defStartYr}-${String(defStartYr + 1).slice(-2)}`;
    const startYear = Number(fy.slice(0, 4));
    const endYear = startYear + 1;
    const fromPeriod = `${startYear}-04`;
    const toPeriod = `${endYear}-03`;

    const companies = await q('SELECT name, legal_code, registration_number, tax_id, address, currency FROM companies WHERE id = ?', [companyId]);
    const emps = await q('SELECT id, employee_number, display_name, email FROM employees WHERE id = ? AND company_id = ?', [employeeId, companyId]);
    const slips = await q(
      `SELECT period, status, payable_days, calendar_days, earnings_json, deductions_json, total_earnings, total_deductions, net_pay, bank_snapshot_json, tax_breakdown_json
       FROM payslips
       WHERE company_id = ? AND employee_id = ? AND period >= ? AND period <= ? AND status = 'Published'
       ORDER BY period ASC`,
      [companyId, employeeId, fromPeriod, toPeriod]
    );
    const decls = await q(
      `SELECT * FROM tax_declarations
       WHERE company_id = ? AND employee_id = ? AND financial_year IN (?, ?, ?) AND status = 'Approved'
       ORDER BY reviewed_at DESC, submitted_at DESC LIMIT 1`,
      [companyId, employeeId, fy, `${startYear}-${endYear}`, `FY ${fy}`]
    );
    const structs = await q("SELECT pan_number, uan_number, tax_regime, currency FROM employee_salary_structures WHERE company_id = ? AND employee_id = ? ORDER BY effective_from DESC LIMIT 1", [companyId, employeeId]);
    if (!emps.length) throw fail('Employee not found.', 404);
    const comp = companies[0] || {};
    const emp = emps[0];
    const decl = decls[0] || null;
    const struct = structs[0] || {};

    let grossSalary = 0, exemptReimbursements = 0, pfTotal = 0, ptTotal = 0, tdsDeducted = 0;
    let latestTaxBreakdown = null;
    const monthly = [];
    for (const s of slips) {
      let earn = [], ded = [], tb = null;
      try { earn = JSON.parse(s.earnings_json || '[]'); } catch { earn = []; }
      try { ded = JSON.parse(s.deductions_json || '[]'); } catch { ded = []; }
      try { tb = s.tax_breakdown_json ? JSON.parse(s.tax_breakdown_json) : null; } catch { tb = null; }
      if (tb) latestTaxBreakdown = tb;
      const reimb = addExact(earn.filter(x => x.code === 'REIMB').map(x => x.amount ?? 0));
      const pf = addExact(ded.filter(x => x.code === 'PF_EE').map(x => x.amount ?? 0));
      const pt = addExact(ded.filter(x => x.code === 'PT').map(x => x.amount ?? 0));
      const tds = addExact(ded.filter(x => x.code === 'TDS' || x.code === 'RETRO_TDS').map(x => x.amount ?? 0));
      grossSalary = addExact([grossSalary, s.total_earnings ?? 0]);
      exemptReimbursements = addExact([exemptReimbursements, reimb]);
      pfTotal = addExact([pfTotal, pf]);
      ptTotal = addExact([ptTotal, pt]);
      tdsDeducted = addExact([tdsDeducted, tds]);
      monthly.push({
        period: s.period,
        gross: round2(s.total_earnings),
        pf: round2(pf),
        pt: round2(pt),
        tds: round2(tds),
        netPay: round2(s.net_pay),
        taxBreakdown: tb,
      });
    }

    const regime = (latestTaxBreakdown?.regime || decl?.regime || struct.tax_regime || 'new').toLowerCase() === 'old' ? 'old' : 'new';
    const annualGrossForTax = Math.max(0, subExact(grossSalary, exemptReimbursements));
    const annualCalc = computeAnnualTaxWithProofs({
      annualGross: annualGrossForTax,
      regime,
      declaration: latestTaxBreakdown && !latestTaxBreakdown.proofsApplied ? null : decl,
      annualPfEmployee: pfTotal,
    });
    const standardDeduction = annualCalc.standardDeduction;
    const sec80c = annualCalc.approvedDeductions.sec80c;
    const sec80d = annualCalc.approvedDeductions.sec80d;
    const hraExempt = annualCalc.approvedDeductions.hraAnnual;
    const homeLoan = annualCalc.approvedDeductions.homeLoanInterest;
    const nps = annualCalc.approvedDeductions.nps80ccd;
    const otherEx = annualCalc.approvedDeductions.otherExemptions;
    const chapterViaTotal = addExact([sec80c, sec80d, homeLoan, nps, otherEx]);
    const netSalary = Math.max(0, subExact(subExact(grossSalary, exemptReimbursements), hraExempt));
    const incomeChargeable = Math.max(0, subExact(netSalary, standardDeduction));
    const totalTaxableIncome = annualCalc.taxableAnnualIncome;
    const estimatedAnnualTax = annualCalc.annualTax;
    const balanceTax = subExact(estimatedAnnualTax, tdsDeducted);

    return {
      financialYear: fy,
      assessmentYear: `${endYear}-${String(endYear + 1).slice(-2)}`,
      periodFrom: `${startYear}-04-01`,
      periodTo: `${endYear}-03-31`,
      generatedAt: new Date().toISOString(),
      currency: struct.currency || comp.currency || 'INR',
      employer: {
        name: comp.name || '',
        tanOrTaxId: comp.tax_id || '—',
        registrationNumber: comp.registration_number || '—',
        address: comp.address || '',
      },
      employee: {
        id: emp.id,
        employeeNumber: emp.employee_number,
        displayName: emp.display_name,
        email: emp.email,
        panNumber: struct.pan_number || '—',
        uanNumber: struct.uan_number || '—',
      },
      regime,
      approvedDeclarationId: latestTaxBreakdown ? latestTaxBreakdown.declarationId : decl?.id || null,
      monthsCovered: monthly.length,
      partB: {
        grossSalary: round2(grossSalary),
        exemptReimbursements: round2(exemptReimbursements),
        hraExemption: round2(hraExempt),
        netSalary,
        standardDeduction,
        professionalTax: round2(ptTotal),
        incomeChargeable,
        chapterVia: { sec80c, sec80d, homeLoan, nps, otherEx, total: chapterViaTotal },
        totalTaxableIncome,
        estimatedAnnualTax: round2(estimatedAnnualTax),
        tdsDeductedToDate: round2(tdsDeducted),
        balanceTaxPayable: balanceTax,
        pfEmployeeTotal: round2(pfTotal),
      },
      latestPayslipTaxBreakdown: latestTaxBreakdown,
      monthly,
    };
  }

  app.get('/api/self/form16', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    res.json(await buildForm16Summary(requestScopedDb(db,req.user).query, req.user.company_id, emp.id, String(req.query.fy || '')));
  }));

  app.get('/api/payroll/form16/:employeeId', auth, can('payroll.read'), wrap(async (req, res) => {
    const employeeId = z.string().uuid().parse(req.params.employeeId);
    res.json(await buildForm16Summary(requestScopedDb(db,req.user).query, req.user.company_id, employeeId, String(req.query.fy || '')));
  }));

  app.get('/api/payroll-runs/:id/bulk-payslips', auth, can('payroll.read'), wrap(async (req, res) => {
    const runId = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const [runs, companies, slips] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT id, period, status, pay_date, published_at, currency FROM payroll_runs WHERE id=? AND company_id=?', [runId, c]),
      requestScopedDb(db,req.user).query('SELECT name, legal_code, registration_number, tax_id, address, contact_email, contact_phone, currency FROM companies WHERE id=?', [c]),
      requestScopedDb(db,req.user).query("SELECT * FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold' ORDER BY id ASC", [c, runId]),
    ]);
    if (!runs.length) throw fail('Pay run not found.', 404);
    const run = runs[0];
    const comp = companies[0] || {};
    const items = slips.map(s => {
      let snap = {}, earnings = [], deductions = [], employerContributions = [];
      try { snap = JSON.parse(s.bank_snapshot_json || '{}'); } catch {}
      try { earnings = JSON.parse(s.earnings_json || '[]'); } catch {}
      try { deductions = JSON.parse(s.deductions_json || '[]'); } catch {}
      try { employerContributions = JSON.parse(s.employer_contrib_json || '[]'); } catch {}
      const rawAcc = String(snap.bankAccountNo || '');
      const bankAccountMasked = rawAcc.length >= 4 ? `XXXX${rawAcc.slice(-4)}` : rawAcc || '—';
      return {
        id: s.id,
        period: s.period,
        status: s.status,
        payDate: run.pay_date || null,
        currency: s.currency || comp.currency || 'INR',
        employee: {
          employeeNumber: snap.employeeNumber || '',
          displayName: snap.displayName || '',
          siteName: snap.siteName || 'Unassigned',
          departmentName: snap.departmentName || '—',
          designationName: snap.designationName || '—',
          bankName: snap.bankName || '—',
          bankAccountMasked,
          panNumber: snap.panNumber || '—',
          uanNumber: snap.uanNumber || '—',
        },
        attendance: {
          calendarDays: Number(s.calendar_days),
          payableDays: Number(s.payable_days),
          lopDays: Number(s.lop_days),
        },
        earnings,
        deductions,
        employerContributions,
        totals: {
          totalEarnings: Number(s.total_earnings),
          totalDeductions: Number(s.total_deductions),
          totalEmployerContrib: Number(s.total_employer_contrib),
          netPay: Number(s.net_pay),
        },
      };
    });
    items.sort((a, b) => a.employee.displayName.localeCompare(b.employee.displayName));
    res.json({
      run: { id: run.id, period: run.period, status: run.status, payDate: run.pay_date, currency: run.currency || comp.currency || 'INR' },
      company: { name: comp.name || '', address: comp.address || '', taxId: comp.tax_id || '' },
      count: items.length,
      payslips: items,
    });
  }));
}
