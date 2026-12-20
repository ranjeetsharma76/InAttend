// Declarative canonical dataset schemas, built-in SuccessFactors (28-col) & Workday templates, and auto-mapper.

export const DATASET_TYPES = [
  'EMPLOYEES',
  'DAILY_ATTENDANCE',
  'RAW_PUNCHES',
  'LEAVE_OPENING_BALANCES',
  'OT_OD_RECORDS',
  'HISTORICAL_PAYROLL',
];

export const DATASET_META = {
  EMPLOYEES: {
    id: 'EMPLOYEES',
    label: 'Employee Master & Relationships',
    desc: 'Upsert employees, HRIS external source locks, custom fields, and multi-manager reporting relationships.',
    moduleGate: null,
    fields: [
      { key: 'employee_number', label: 'Employee Code', required: false },
      { key: 'external_person_id', label: 'External HRIS Person ID (SFID / WorkerID)', required: false },
      { key: 'payroll_code', label: 'Payroll ID / Code', required: false },
      { key: 'full_name', label: 'Full Name', required: true },
      { key: 'work_email', label: 'Work Email', required: true },
      { key: 'phone', label: 'Phone Number', required: false },
      { key: 'worker_type', label: 'Worker / Employee Type', required: false },
      { key: 'designation', label: 'Designation / Job Title', required: false },
      { key: 'department_name', label: 'Department', required: false },
      { key: 'employment_status', label: 'Employment Status', required: false },
      { key: 'base_site_code', label: 'Base Location / Site Code', required: false },
      { key: 'work_site_code', label: 'Work Location / Site Code', required: false },
      { key: 'cost_center_code', label: 'Cost Center Code', required: false },
      { key: 'hire_date', label: 'Joining / Hire Date', required: false },
      { key: 'date_of_birth', label: 'Date of Birth', required: false },
      { key: 'exit_date', label: 'Exit / Termination Date', required: false },
      { key: 'work_mode', label: 'Default Work Mode', required: false },
      { key: 'rel:PRIMARY', label: 'Primary Team Manager Email', required: false },
      { key: 'rel:LOCAL_SITE', label: 'Local Site Manager Email', required: false },
      { key: 'rel:PR_ESCALATION', label: 'PR Escalation Manager Email', required: false },
      { key: 'rel:MATRIX', label: 'Matrix Manager Email(s)', required: false },
      { key: 'wm:core', label: 'Delta Watermark: Core Modified', required: false },
      { key: 'wm:pr_manager', label: 'Delta Watermark: PR Manager Modified', required: false },
      { key: 'wm:matrix_manager', label: 'Delta Watermark: Matrix Manager Modified', required: false },
    ],
  },
  DAILY_ATTENDANCE: {
    id: 'DAILY_ATTENDANCE',
    label: 'Daily Attendance Registers',
    desc: 'Backfill historical daily status, worked hours, and overtime directly into attendance_daily.',
    moduleGate: null,
    fields: [
      { key: 'identifier', label: 'Employee Code / Email / External ID', required: true },
      { key: 'attendance_date', label: 'Attendance Date', required: true },
      { key: 'status_code', label: 'Status (P / A / L / WO / H / HD / MP / LT)', required: true },
      { key: 'in_time', label: 'In Time (HH:MM or ISO)', required: false },
      { key: 'out_time', label: 'Out Time (HH:MM or ISO)', required: false },
      { key: 'worked_minutes', label: 'Worked Minutes', required: false },
      { key: 'overtime_minutes', label: 'Overtime Minutes', required: false },
      { key: 'late_minutes', label: 'Late Minutes', required: false },
      { key: 'shift_code', label: 'Shift Code', required: false },
    ],
  },
  RAW_PUNCHES: {
    id: 'RAW_PUNCHES',
    label: 'Raw Biometric / Web Punches',
    desc: 'Backfill historical IN/OUT punch logs tagged with batch lineage.',
    moduleGate: null,
    fields: [
      { key: 'identifier', label: 'Employee Code / Email / External ID', required: true },
      { key: 'punch_date', label: 'Punch Date', required: true },
      { key: 'punch_time', label: 'Punch Time (HH:MM[:SS])', required: false },
      { key: 'occurred_at', label: 'Full Timestamp (ISO)', required: false },
      { key: 'direction', label: 'Direction (IN / OUT)', required: true },
      { key: 'source', label: 'Source (Biometric / Historical)', required: false },
      { key: 'work_mode', label: 'Work Mode', required: false },
    ],
  },
  LEAVE_OPENING_BALANCES: {
    id: 'LEAVE_OPENING_BALANCES',
    label: 'Leave Opening Balances',
    desc: 'Snapshot opening leave balances as of cutover date directly into the append-only leave ledger.',
    moduleGate: 'MOD_LEAVE',
    fields: [
      { key: 'identifier', label: 'Employee Code / Email', required: true },
      { key: 'leave_type_code', label: 'Leave Type Code', required: true },
      { key: 'days', label: 'Opening Balance Days', required: true },
      { key: 'effective_date', label: 'As-Of Cutover Date', required: false },
      { key: 'reason', label: 'Ledger Reason', required: false },
    ],
  },
  OT_OD_RECORDS: {
    id: 'OT_OD_RECORDS',
    label: 'Overtime & On-Duty History',
    desc: 'Backfill historical OT & On-Duty claims without triggering manager approval queues.',
    moduleGate: null,
    fields: [
      { key: 'identifier', label: 'Employee Code / Email', required: true },
      { key: 'record_date', label: 'Record Date', required: true },
      { key: 'record_type', label: 'Type (OT / OD)', required: true },
      { key: 'minutes', label: 'Duration Minutes', required: true },
      { key: 'status', label: 'Final Status (Approved / Settled)', required: false },
      { key: 'remarks', label: 'Remarks', required: false },
    ],
  },
  HISTORICAL_PAYROLL: {
    id: 'HISTORICAL_PAYROLL',
    label: 'Historical Payroll Summaries',
    desc: 'Import historical monthly payable days, LOP, gross, and net summaries (requires Payroll module).',
    moduleGate: 'MOD_PAYROLL',
    fields: [
      { key: 'identifier', label: 'Employee Code / Email', required: true },
      { key: 'period', label: 'Pay Period (YYYY-MM)', required: true },
      { key: 'payable_days', label: 'Payable Days', required: true },
      { key: 'lop_days', label: 'LOP Days', required: false },
      { key: 'ot_minutes', label: 'OT Minutes', required: false },
      { key: 'gross_amount', label: 'Gross Pay', required: true },
      { key: 'net_amount', label: 'Net Pay', required: true },
      { key: 'currency', label: 'Currency', required: false },
    ],
  },
};

export const BUILTIN_MAPPING_PROFILES = [
  {
    id: 'builtin:sf_28',
    name: 'SuccessFactors 28-Column Master',
    datasetType: 'EMPLOYEES',
    sourceSystem: 'SUCCESSFACTORS',
    dateFormat: 'YYYY-MM-DD',
    isSystemTemplate: true,
    mapping: {
      SFID: { target: 'external_person_id' },
      PayrollID: { target: 'payroll_code' },
      EmployeeCode: { target: 'employee_number' },
      EmployeeName: { target: 'full_name' },
      EmployeeEmail: { target: 'work_email' },
      PhoneNumber: { target: 'phone' },
      EmployeeType: { target: 'worker_type' },
      EmployeeDesignation: { target: 'designation' },
      EmployeeDepartment: { target: 'department_name' },
      EmployeeStatus: { target: 'employment_status' },
      BaseLocation: { target: 'base_site_code' },
      WorkLocation: { target: 'work_site_code' },
      ProductLine: { target: 'cf_01' },
      CostCenterCode: { target: 'cost_center_code' },
      PlexCode: { target: 'cf_02' },
      JoiningDate: { target: 'hire_date' },
      DateOfBirth: { target: 'date_of_birth' },
      DateOfExit: { target: 'exit_date' },
      MedicalCheckupLimit: { target: 'IGNORE' },
      TeamManagerEmail: { target: 'rel:PRIMARY' },
      LocalManagerEmail: { target: 'rel:LOCAL_SITE' },
      PRManagerEmail: { target: 'rel:PR_ESCALATION' },
      MatrixManagerEmail: { target: 'rel:MATRIX', isMultiValue: true, delimiter: ';' },
      LastModifiedDate: { target: 'wm:core' },
      LastModifiedDatePR: { target: 'wm:pr_manager' },
      LastModifiedDateMatrix: { target: 'wm:matrix_manager' },
      CompanyCode: { target: 'IGNORE' },
      Division: { target: 'IGNORE' },
    },
  },
  {
    id: 'builtin:workday_matrix',
    name: 'Workday Worker & Matrix Delimited',
    datasetType: 'EMPLOYEES',
    sourceSystem: 'WORKDAY',
    dateFormat: 'YYYY-MM-DD',
    lookupKey: 'external_person_id',
    isSystemTemplate: true,
    mapping: {
      WID: { target: 'external_person_id' },
      Worker_ID: { target: 'external_person_id' },
      WorkerID: { target: 'external_person_id' },
      EmployeeID: { target: 'employee_number' },
      Employee_ID: { target: 'employee_number' },
      PayrollID: { target: 'payroll_code' },
      FullName: { target: 'full_name' },
      Legal_Name: { target: 'full_name' },
      WorkEmail: { target: 'work_email' },
      Work_Email: { target: 'work_email' },
      WorkerType: { target: 'worker_type' },
      BusinessTitle: { target: 'designation' },
      SupervisoryOrg: { target: 'department_name' },
      WorkerStatus: { target: 'employment_status' },
      PrimaryLocation: { target: 'base_site_code' },
      WorkLocation: { target: 'work_site_code' },
      CostCenter: { target: 'cost_center_code' },
      HireDate: { target: 'hire_date' },
      TerminationDate: { target: 'exit_date' },
      PrimaryManagerEmail: { target: 'rel:PRIMARY' },
      MatrixManagerEmail: { target: 'rel:MATRIX', isMultiValue: true, delimiter: ';' },
      Matrix_Manager_Emails: { target: 'rel:MATRIX', isMultiValue: true, delimiter: ';' },
      LastModified: { target: 'wm:core' },
    },
  },
];

export function autoSuggestMapping(headers, datasetType, customFields = []) {
  const meta = DATASET_META[datasetType];
  if (!meta) return {};
  const sfDefaults = datasetType === 'EMPLOYEES' ? BUILTIN_MAPPING_PROFILES[0].mapping : {};
  const wdDefaults = datasetType === 'EMPLOYEES' ? BUILTIN_MAPPING_PROFILES[1].mapping : {};
  const out = {};
  for (const h of headers) {
    if (sfDefaults[h]) { out[h] = { ...sfDefaults[h] }; continue; }
    if (wdDefaults[h]) { out[h] = { ...wdDefaults[h] }; continue; }
    const norm = h.toLowerCase().replace(/[^a-z0-9]/g, '');
    const field = meta.fields.find(f => f.key.toLowerCase().replace(/[^a-z0-9]/g, '') === norm || f.label.toLowerCase().replace(/[^a-z0-9]/g, '') === norm);
    if (field) {
      out[h] = { target: field.key, ...(field.key === 'rel:MATRIX' ? { isMultiValue: true, delimiter: ';|,' } : {}) };
      continue;
    }
    const cf = customFields.find(c => c.slotKey === h || (c.label && c.label.toLowerCase().replace(/[^a-z0-9]/g, '') === norm));
    out[h] = cf ? { target: cf.slotKey } : { target: 'IGNORE' };
  }
  return out;
}
