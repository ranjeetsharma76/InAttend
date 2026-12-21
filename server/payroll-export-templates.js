import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { randomUUID } from 'node:crypto';
import { divExact } from '../shared/finance/exactDecimal.js';
import { z } from 'zod';
import { loadFeatures, salaryModuleEnabled } from './company-settings.js';
import { maskAccount } from './salary-payroll.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);



export const EXPORT_FIELD_CATALOG = [
  { key: 'employee_code', label: 'Employee Code', group: 'Identity' },
  { key: 'employee_name', label: 'Employee Name', group: 'Identity' },
  { key: 'email', label: 'Work Email', group: 'Identity' },
  { key: 'site_name', label: 'Site / Location', group: 'Organization' },
  { key: 'site_code', label: 'Site Code', group: 'Organization' },
  { key: 'department_name', label: 'Department', group: 'Organization' },
  { key: 'designation_name', label: 'Designation', group: 'Organization' },
  { key: 'cost_centre', label: 'Cost Centre', group: 'Organization' },
  { key: 'period', label: 'Payroll Month (YYYY-MM)', group: 'Attendance' },
  { key: 'calendar_days', label: 'Calendar Days', group: 'Attendance' },
  { key: 'rostered_shifts', label: 'Rostered Shifts', group: 'Attendance' },
  { key: 'punch_count', label: 'Total Punches', group: 'Attendance' },
  { key: 'payable_days', label: 'Payable Days', group: 'Attendance' },
  { key: 'lop_days', label: 'Unpaid Leave (LOP) Days', group: 'Attendance' },
  { key: 'confirmed_absences', label: 'Confirmed Absence Days', group: 'Attendance' },
  { key: 'total_unpaid_days', label: 'Total Unpaid (LOP + Absence)', group: 'Attendance' },
  { key: 'approved_ot_hours', label: 'Approved Overtime (Hours)', group: 'Attendance' },
  { key: 'arrears_days', label: 'Arrears Payable Days', group: 'Attendance' },
  { key: 'encashment_days', label: 'Leave Encashment Days', group: 'Attendance' },
  { key: 'annual_ctc', label: 'Annual CTC', group: 'Compensation' },
  { key: 'monthly_gross', label: 'Monthly Gross', group: 'Compensation' },
  { key: 'total_deductions', label: 'Total Deductions', group: 'Compensation' },
  { key: 'net_pay', label: 'Net Pay', group: 'Compensation' },
  { key: 'bank_name', label: 'Bank Name', group: 'Statutory & Bank' },
  { key: 'bank_ifsc', label: 'Bank IFSC / Routing', group: 'Statutory & Bank' },
  { key: 'bank_account_masked', label: 'Bank Account (Masked)', group: 'Statutory & Bank' },
  { key: 'pan_number', label: 'PAN / Tax ID', group: 'Statutory & Bank' },
  { key: 'uan_number', label: 'UAN / PF Account', group: 'Statutory & Bank' },
];

const VALID_FIELD_KEYS = new Set(EXPORT_FIELD_CATALOG.map(f => f.key));

export const BUILTIN_EXPORT_PRESETS = [
  {
    id: 'preset:keka',
    name: 'Keka Payroll Attendance & LOP Import',
    vendor_preset: 'keka',
    delimiter: ',',
    include_header: true,
    builtin: true,
    description: 'Standard Keka HR monthly attendance, LOP, overtime, and encashment import columns.',
    columns: [
      { field: 'employee_code', header: 'Employee Number' },
      { field: 'employee_name', header: 'Employee Name' },
      { field: 'period', header: 'Pay Period' },
      { field: 'calendar_days', header: 'Total Days' },
      { field: 'total_unpaid_days', header: 'LOP Days' },
      { field: 'payable_days', header: 'Payable Days' },
      { field: 'approved_ot_hours', header: 'Overtime Hours' },
      { field: 'arrears_days', header: 'Arrear Days' },
      { field: 'encashment_days', header: 'Leave Encashment Days' },
      { field: 'site_name', header: 'Location' },
    ],
  },
  {
    id: 'preset:greythr',
    name: 'greytHR Monthly LOP & Attendance Sheet',
    vendor_preset: 'greythr',
    delimiter: ',',
    include_header: true,
    builtin: true,
    description: 'Compatible with greytHR Payroll LOP / Work Days bulk Excel & CSV importer.',
    columns: [
      { field: 'employee_code', header: 'Employee No' },
      { field: 'employee_name', header: 'Name' },
      { field: 'department_name', header: 'Department' },
      { field: 'site_name', header: 'Location' },
      { field: 'calendar_days', header: 'Month Days' },
      { field: 'payable_days', header: 'Work Days' },
      { field: 'lop_days', header: 'Unpaid Leave' },
      { field: 'confirmed_absences', header: 'Absent Days' },
      { field: 'approved_ot_hours', header: 'OT Hours' },
      { field: 'encashment_days', header: 'Encash Days' },
    ],
  },
  {
    id: 'preset:zoho',
    name: 'Zoho Payroll Monthly Pay Input',
    vendor_preset: 'zoho',
    delimiter: ',',
    include_header: true,
    builtin: true,
    description: 'Formatted for Zoho Payroll monthly LOP, arrears, and compensation reconciliation.',
    columns: [
      { field: 'employee_code', header: 'Employee ID' },
      { field: 'employee_name', header: 'Employee Name' },
      { field: 'email', header: 'Work Email' },
      { field: 'period', header: 'Month' },
      { field: 'payable_days', header: 'Paid Days' },
      { field: 'total_unpaid_days', header: 'LOP' },
      { field: 'approved_ot_hours', header: 'Overtime Hours' },
      { field: 'arrears_days', header: 'Arrears Days' },
      { field: 'monthly_gross', header: 'Gross Pay' },
      { field: 'net_pay', header: 'Net Pay' },
    ],
  },
  {
    id: 'preset:tally',
    name: 'Tally Prime Payroll Voucher Register',
    vendor_preset: 'tally',
    delimiter: ',',
    include_header: true,
    builtin: true,
    description: 'Cost-centre and bank-ready register for Tally Prime payroll accounting entries.',
    columns: [
      { field: 'employee_code', header: 'EmpCode' },
      { field: 'employee_name', header: 'LedgerName' },
      { field: 'cost_centre', header: 'CostCentre' },
      { field: 'department_name', header: 'Department' },
      { field: 'period', header: 'VoucherMonth' },
      { field: 'payable_days', header: 'AttendanceDays' },
      { field: 'approved_ot_hours', header: 'OvertimeHrs' },
      { field: 'monthly_gross', header: 'GrossAmount' },
      { field: 'total_deductions', header: 'Deductions' },
      { field: 'net_pay', header: 'NetPayable' },
      { field: 'bank_name', header: 'BankName' },
      { field: 'bank_ifsc', header: 'IFSC' },
    ],
  },
  {
    id: 'preset:adp',
    name: 'ADP / SAP Global Time & Pay Feed',
    vendor_preset: 'adp',
    delimiter: ',',
    include_header: true,
    builtin: true,
    description: 'Flat time-and-pay register for enterprise ERP and global payroll bureaus.',
    columns: [
      { field: 'employee_code', header: 'FILE_NUMBER' },
      { field: 'employee_name', header: 'EMPLOYEE_NAME' },
      { field: 'site_code', header: 'WORK_LOCATION_CODE' },
      { field: 'cost_centre', header: 'COST_CENTER' },
      { field: 'period', header: 'PAY_PERIOD' },
      { field: 'payable_days', header: 'PAYABLE_DAYS' },
      { field: 'total_unpaid_days', header: 'UNPAID_DAYS' },
      { field: 'approved_ot_hours', header: 'OT_HOURS' },
      { field: 'arrears_days', header: 'RETRO_DAYS' },
      { field: 'encashment_days', header: 'LEAVE_PAYOUT_DAYS' },
    ],
  },
];

const columnSchema = z.object({
  field: z.string().refine(k => VALID_FIELD_KEYS.has(k), 'Unknown export field.'),
  header: text(1, 80),
});

const templateBodySchema = z.object({
  name: text(2, 140),
  vendorPreset: z.enum(['custom', 'keka', 'greythr', 'zoho', 'tally', 'adp']).default('custom'),
  delimiter: z.enum([',', ';', '\t']).default(','),
  includeHeader: z.boolean().default(true),
  columns: z.array(columnSchema).min(1).max(30),
});

export function registerPayrollExportTemplates(app, { db, auth, can, wrap, audit }) {
  app.get('/api/payroll/export-templates', auth, can('payroll.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT id,name,vendor_preset,delimiter,include_header,columns_json,created_at,updated_at FROM payroll_export_templates WHERE company_id=? ORDER BY name',
      [req.user.company_id]
    );
    const custom = rows.map(r => ({
      id: r.id,
      name: r.name,
      vendor_preset: r.vendor_preset,
      delimiter: r.delimiter,
      include_header: !!Number(r.include_header),
      builtin: false,
      columns: JSON.parse(r.columns_json),
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
    res.json({
      fields: EXPORT_FIELD_CATALOG,
      templates: [...BUILTIN_EXPORT_PRESETS, ...custom],
    });
  }));

  app.post('/api/payroll/export-templates', auth, can('payroll.prepare', 'payroll.close'), wrap(async (req, res) => {
    const d = templateBodySchema.parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q(
        'INSERT INTO payroll_export_templates(id,company_id,name,vendor_preset,delimiter,include_header,columns_json,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)',
        [id, req.user.company_id, d.name, d.vendorPreset, d.delimiter, d.includeHeader ? 1 : 0, JSON.stringify(d.columns), now, now, req.user.id]
      );
      await audit(q, req.user, 'payroll.export_template_created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/payroll/export-templates/:id', auth, can('payroll.prepare', 'payroll.close'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = templateBodySchema.partial().parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const existing = await q('SELECT * FROM payroll_export_templates WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!existing.length) throw fail('Export template not found.', 404);
      const cur = existing[0];
      await q(
        'UPDATE payroll_export_templates SET name=?,vendor_preset=?,delimiter=?,include_header=?,columns_json=?,updated_at=? WHERE id=? AND company_id=?',
        [
          d.name ?? cur.name,
          d.vendorPreset ?? cur.vendor_preset,
          d.delimiter ?? cur.delimiter,
          d.includeHeader !== undefined ? (d.includeHeader ? 1 : 0) : cur.include_header,
          d.columns ? JSON.stringify(d.columns) : cur.columns_json,
          new Date().toISOString(),
          id,
          req.user.company_id,
        ]
      );
      await audit(q, req.user, 'payroll.export_template_updated', id);
    });
    res.status(204).end();
  }));

  app.delete('/api/payroll/export-templates/:id', auth, can('payroll.prepare', 'payroll.close'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const existing = await q('SELECT id FROM payroll_export_templates WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!existing.length) throw fail('Export template not found.', 404);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_payroll_export_template ?, ?', [id, req.user.company_id]);
      else await q('DELETE FROM payroll_export_templates WHERE id=? AND company_id=?', [id, req.user.company_id]);
      await audit(q, req.user, 'payroll.export_template_deleted', id);
    });
    res.status(204).end();
  }));

  app.get('/api/payroll/drafts/:draftId/export-template/:templateId', auth, can('payroll.read'), wrap(async (req, res) => {
    const draftId = z.string().uuid().parse(req.params.draftId);
    const rawTplId = String(req.params.templateId || '').replace(/\.csv$/i, '');
    let template = BUILTIN_EXPORT_PRESETS.find(p => p.id === rawTplId);
    if (!template) {
      const tplId = z.string().uuid().parse(rawTplId);
      const rows = await requestScopedDb(db,req.user).query(
        'SELECT id,name,vendor_preset,delimiter,include_header,columns_json FROM payroll_export_templates WHERE id=? AND company_id=?',
        [tplId, req.user.company_id]
      );
      if (!rows.length) throw fail('Export template not found.', 404);
      template = {
        id: rows[0].id,
        name: rows[0].name,
        vendor_preset: rows[0].vendor_preset,
        delimiter: rows[0].delimiter || ',',
        include_header: !!Number(rows[0].include_header),
        columns: JSON.parse(rows[0].columns_json),
      };
    }

    const c = req.user.company_id;
    const draftRows = await requestScopedDb(db,req.user).query('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?', [draftId, c]);
    if (!draftRows.length) throw fail('Payroll period draft not found.', 404);
    const period = draftRows[0].period;
    const [yr, mo] = period.split('-').map(Number);
    const calendarDays = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const from = `${period}-01`;
    const to = `${period}-${String(calendarDays).padStart(2, '0')}`;
    const features = await loadFeatures(requestScopedDb(db,req.user), c, req.user.tenant_id||req.user.home_company_id||c);
    const salaryOn = salaryModuleEnabled(features);

    const employees = await requestScopedDb(db,req.user).query(
      `SELECT e.id,e.employee_number,e.display_name,e.email,
        s.name AS site_name,s.code AS site_code,
        dp.name AS department_name,dg.name AS designation_name,cc.name AS cost_centre
       FROM employees e
       LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id
       LEFT JOIN org_masters dg ON dg.id=a.designation_id
       LEFT JOIN org_masters cc ON cc.id=a.cost_centre_id
       WHERE e.company_id=? AND e.status='Active'
       ORDER BY e.employee_number, a.effective_from DESC`,
      [to, from, c]
    );
    const seen = new Set();
    const uniqueEmps = [];
    for (const e of employees) {
      if (!seen.has(e.id)) {
        seen.add(e.id);
        uniqueEmps.push(e);
      }
    }

    const [rosters, punches, unpaidLeaves, absences, ot, arrears, encashments, payslips, structures] = await requestScopedDb(db,req.user).transaction(async q => [
      await q('SELECT employee_id,COUNT(*) AS n FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<=? GROUP BY employee_id', [c, from, to]),
      await q('SELECT employee_id,COUNT(*) AS n FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<=? GROUP BY employee_id', [c, `${from}T00:00:00.000Z`, `${to}T23:59:59.999Z`]),
      await q("SELECT r.employee_id,SUM(r.leave_days) AS days FROM leave_requests r JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.status='Approved' AND t.paid=0 AND r.start_date<=? AND r.end_date>=? GROUP BY r.employee_id", [c, to, from]),
      await q('SELECT employee_id,COUNT(*) AS n FROM payroll_confirmed_absences WHERE company_id=? AND absence_date>=? AND absence_date<=? AND revoked_at IS NULL GROUP BY employee_id', [c, from, to]),
      await q("SELECT o.employee_id,SUM(o.requested_minutes) AS mins FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id WHERE o.company_id=? AND o.status='Approved' AND r.shift_date>=? AND r.shift_date<=? GROUP BY o.employee_id", [c, from, to]),
      await q("SELECT a.employee_id,SUM(a.payable_day_delta) AS days FROM payroll_arrears a LEFT JOIN payroll_arrears_voids v ON v.arrears_id=a.id WHERE a.company_id=? AND a.target_draft_id=? AND a.status='Approved' AND v.id IS NULL GROUP BY a.employee_id", [c, draftId]),
      await q("SELECT employee_id,SUM(days) AS days FROM leave_encashment_requests WHERE company_id=? AND status='Approved' AND period=? GROUP BY employee_id", [c, period]),
      salaryOn ? await q('SELECT employee_id,annual_ctc,gross_earnings,total_earnings,total_deductions,net_pay FROM payslips WHERE company_id=? AND period=?', [c, period]) : [],
      salaryOn ? await q("SELECT employee_id,annual_ctc,monthly_gross,bank_name,bank_account_no,bank_ifsc,pan_number,uan_number FROM employee_salary_structures WHERE company_id=? AND status='Active' AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY effective_from DESC", [c, to, from]) : [],
    ]);

    const byMap = (arr, field) => new Map(arr.map(x => [x.employee_id, Number(x[field] || 0)]));
    const mRoster = byMap(rosters, 'n');
    const mPunch = byMap(punches, 'n');
    const mUnpaid = byMap(unpaidLeaves, 'days');
    const mAbs = byMap(absences, 'n');
    const mOt = byMap(ot, 'mins');
    const mArr = byMap(arrears, 'days');
    const mEnc = byMap(encashments, 'days');
    const mSlip = new Map(payslips.map(p => [p.employee_id, p]));
    const mStruct = new Map();
    for (const s of structures) {
      if (!mStruct.has(s.employee_id)) mStruct.set(s.employee_id, s);
    }

    const lines = [];
    if (template.include_header) {
      lines.push(template.columns.map(col => csvCell(col.header)).join(template.delimiter));
    }

    for (const e of uniqueEmps) {
      const lopDays = mUnpaid.get(e.id) || 0;
      const absDays = mAbs.get(e.id) || 0;
      const totalUnpaid = lopDays + absDays;
      const payableDays = Math.max(0, calendarDays - totalUnpaid);
      const otHours = divExact(mOt.get(e.id) || 0, 60, 2);
      const slip = mSlip.get(e.id);
      const struct = mStruct.get(e.id);

      const record = {
        employee_code: e.employee_number,
        employee_name: e.display_name,
        email: e.email,
        site_name: e.site_name || '',
        site_code: e.site_code || '',
        department_name: e.department_name || '',
        designation_name: e.designation_name || '',
        cost_centre: e.cost_centre || '',
        period,
        calendar_days: calendarDays,
        rostered_shifts: mRoster.get(e.id) || 0,
        punch_count: mPunch.get(e.id) || 0,
        payable_days: payableDays,
        lop_days: lopDays,
        confirmed_absences: absDays,
        total_unpaid_days: totalUnpaid,
        approved_ot_hours: otHours,
        arrears_days: mArr.get(e.id) || 0,
        encashment_days: mEnc.get(e.id) || 0,
        annual_ctc: slip ? Number(slip.annual_ctc || 0) : struct ? Number(struct.annual_ctc || 0) : '',
        monthly_gross: slip ? Number(slip.total_earnings || slip.gross_earnings || 0) : struct ? Number(struct.monthly_gross || 0) : '',
        total_deductions: slip ? Number(slip.total_deductions || 0) : '',
        net_pay: slip ? Number(slip.net_pay || 0) : '',
        bank_name: struct?.bank_name || '',
        bank_ifsc: struct?.bank_ifsc || '',
        bank_account_masked: struct?.bank_account_no ? maskAccount(struct.bank_account_no) : '',
        pan_number: struct?.pan_number || '',
        uan_number: struct?.uan_number || '',
      };

      lines.push(template.columns.map(col => csvCell(record[col.field] ?? '')).join(template.delimiter));
    }

    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'payroll.export_template_downloaded', `${draftId}:${template.id}`));
    const slug = template.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'export';
    res
      .type('text/csv; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="${slug}-${period}.csv"`)
      .send(lines.join('\r\n') + '\r\n');
  }));
}
