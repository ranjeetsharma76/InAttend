export type KtChecklistItem = {
  id: string;
  label: string;
  checked: boolean;
};

export type KtFormData = {
  checklist: KtChecklistItem[];
  credentialsTransferred: boolean;
  remarks: string | null;
  signerName: string;
  signedAt: string;
};

export type OffboardingTask = {
  id: string;
  department: string;
  title: string;
  auto_check_key: 'assets' | 'access' | 'loans' | 'fnf' | null;
  status: 'Pending' | 'Cleared' | 'Waived';
  liveStatus: 'Pending' | 'Cleared' | 'Waived';
  note: string | null;
  waiver_reason?: string | null;
  formData?: KtFormData | null;
  cleared_by_name?: string | null;
  cleared_at?: string | null;
};

export type PendingAsset = {
  id: string;
  asset_tag: string;
  name: string;
  category: string;
  purchase_value: number;
};

export type ActiveLoan = {
  id: string;
  loan_type: string;
  principal_amount: number;
  remaining_balance: number;
  emi_amount: number;
  status: string;
};

export type LinkedFnf = {
  id: string;
  status: string;
  net_payable: number;
  currency: string;
  leave_encashment_days: number;
  other_deductions: number;
  approved_at: string | null;
};

export type ExitInterviewData = {
  id: string;
  primaryExitReason: string;
  ratings: {
    role: number;
    manager: number;
    compensation: number;
    culture: number;
  };
  openFeedback: string;
  submittedBySource: 'Employee' | 'HR';
  submittedAt: string;
  updatedAt: string;
  attritionType?: 'Regrettable' | 'Non-Regrettable' | null;
  eligibleForRehire?: 'Yes' | 'No' | 'Conditional' | null;
  hrNotes?: string;
};

export type SeparationLetterSummary = {
  id: string;
  letterFormat: LetterFormat;
  referenceNo: string;
  issuedOn: string;
  publishedDocId: string | null;
  publishedAt: string | null;
  updatedAt: string;
};

export type OffboardingCase = {
  id: string;
  employee_id: string;
  employee_number?: string;
  display_name?: string;
  email?: string;
  site_name?: string | null;
  department_name?: string | null;
  designation_name?: string | null;
  exit_type: string;
  initiated_by_source: string;
  resignation_date: string;
  last_working_day: string;
  notice_period_days: number;
  reason: string | null;
  status: 'Initiated' | 'In Clearance' | 'Ready for F&F' | 'Completed' | 'Cancelled';
  access_revoked: boolean;
  access_revoked_at?: string | null;
  loans_cleared: boolean;
  fnf_settlement_id?: string | null;
  relieving_doc_id?: string | null;
  completed_at?: string | null;
  created_at: string;
  tasks: OffboardingTask[];
  clearedCount: number;
  totalTasks: number;
  progressPct: number;
  exitInterview?: ExitInterviewData | null;
  separationLetterSummary?: SeparationLetterSummary | null;
  liveClearance: {
    assetsCleared: boolean;
    pendingAssets: PendingAsset[];
    accessCleared: boolean;
    activeSessions: number;
    hasKioskPin: boolean;
    deviceMappings: number;
    loansCleared: boolean;
    activeLoans: ActiveLoan[];
    totalLoanBalance: number;
    foreclosedLoanRecovery?: number;
    encashableDays: number;
    monthlyGross: number;
    currency: string;
    fnf: LinkedFnf | null;
    payrollEnabled: boolean;
    readyToComplete: boolean;
  };
};

export type OffboardingPayload = {
  summary: {
    active: number;
    pendingAssets: number;
    pendingAccessRevoke: number;
    pendingFnf: number;
    completed: number;
  };
  cases: OffboardingCase[];
  eligibleEmployees: { id: string; employee_number: string; display_name: string; email: string }[];
  exitTypes: string[];
};

export type LetterFormat = 'combined' | 'relieving' | 'experience';

export type SeparationLetterFields = {
  companyName: string;
  companyLegalHeader: string;
  companyAddress: string;
  companyContact: string;
  employeeName: string;
  employeeCode: string;
  designation: string;
  department: string;
  workLocation: string;
  dateOfJoining: string;
  resignationDate: string;
  lastWorkingDay: string;
  signatoryName: string;
  signatoryTitle: string;
  exitType?: string;
  clearanceConfirmed?: boolean;
  fnfStatus?: string | null;
};

export type SeparationLetterPayload = {
  caseId: string;
  employeeId: string;
  saved: boolean;
  letterFormat: LetterFormat;
  referenceNo: string;
  issuedOn: string;
  fields: SeparationLetterFields;
  defaultFields: SeparationLetterFields;
  bodyText: string;
  publishedDocId: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  docId?: string;
};
