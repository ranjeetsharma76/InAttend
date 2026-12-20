import type {EmployeeCustomFieldValue,ExternalSourceMeta,PersonRelationship} from '../admin/customFields/types';

export type ModalAction=''|'edit'|'transfer'|'separate'|'rehire';
export type Employee360Tab='overview'|'attendance'|'leave'|'compensation'|'documents'|'history';

export type Site={
  id:string;
  code:string;
  name:string;
  time_zone:string;
  status:string;
  headcount:number;
};

export type Master={
  id:string;
  kind:string;
  code:string;
  name:string;
  parent_id:string|null;
  status:string;
};

export type Profile={
  employee:{
    id:string;
    employee_number:string;
    first_name?:string|null;
    last_name?:string|null;
    display_name:string;
    email:string;
    phone:string|null;
    whatsapp_number?:string|null;
    work_mode_default:string|null;
    access_mode?:string|null;
    default_shift_master_id?:string|null;
    biometric_code?:string|null;
    status:string;
    date_of_birth?:string|null;
    birthday_mmdd:string|null;
    row_version?:number;
  };
  employments:{
    id:string;
    start_date:string;
    end_date:string|null;
    end_reason:string|null;
    employment_type:string|null;
  }[];
  assignments:{
    id:string;
    employment_id:string;
    effective_from:string;
    effective_to:string|null;
    site_id:string;
    site_name:string;
    department_id?:string|null;
    department_name:string|null;
    designation_id?:string|null;
    designation_name:string|null;
    cost_centre_id?:string|null;
    cost_centre_name:string|null;
  }[];
  account:string|null;
  manager:{id:string;display_name:string}|null;
  directReports:number;
};

export type ManagerOption={
  id:string;
  employee_number:string;
  display_name:string;
};

export type LiveStatus={
  state:'clocked_in'|'clocked_out'|'wfh'|'on_leave'|'not_punched'|'off_day';
  label:string;
  subLabel:string;
  workMode:string|null;
  todayShift:{name:string;code:string|null;start_time:string;end_time:string}|null;
  lastPunchAt:string|null;
  lastPunchDir:string|null;
};

export type PulseDay={
  date:string;
  dayShort:string;
  weekday:string;
  status:'present'|'late'|'wfh'|'leave'|'absent'|'weekoff'|'holiday'|'not_punched'|'not_scheduled';
  shiftName:string;
  firstIn:string|null;
  lastOut:string|null;
  workedHours:number;
  lateMinutes:number;
  workMode:string|null;
};

export type ReadinessItem={
  key:string;
  label:string;
  done:boolean;
  target:string;
};

export type ReadinessSummary={
  scorePct:number;
  completedCount:number;
  totalCount:number;
  items:ReadinessItem[];
};

export type DocumentsSummary={
  total:number;
  verified:number;
  pending:number;
  rejected:number;
};

export type PolicySummary={
  shiftRule:string;
  weeklyOffs:string[];
  siteName:string;
  geofenceRadiusM:number|null;
  requireGeofence:boolean;
  requireSelfie:boolean;
  workModeDefault:string;
  wfhEligible:boolean;
};

export type SalaryTimelineStep={
  id:string;
  effectiveFrom:string;
  annualCtc:number;
  monthlyGross:number;
  currency:string;
  status:string;
  reason:string;
  incrementPct:number|null;
};

export type Profile360={
  liveStatus?:LiveStatus;
  readiness?:ReadinessSummary;
  documentsSummary?:DocumentsSummary;
  policySummary?:PolicySummary;
  customFields?:EmployeeCustomFieldValue[];
  externalSource?:ExternalSourceMeta|null;
  relationships?:PersonRelationship[];
  attendance:{
    windowDays:number;
    punchesCount:number;
    shiftsCount:number;
    onTimePct?:number|null;
    avgDailyHours?:number|null;
    pendingRegularizations:number;
    pendingWorkModes:number;
    pulse14?:PulseDay[];
    recentPunches:{id:string;occurred_at:string;direction:string;source:string;work_mode:string|null}[];
    recentShifts:{id:string;shift_date:string;shift_start:string;shift_end:string;status:string;shift_code:string|null;shift_name:string|null;start_time:string|null;end_time:string|null}[];
  };
  leave:{
    balances:{id:string;code:string;name:string;paid:boolean;tracksBalance:boolean;annualEntitlement:number|null;balance:number;pending:number;available:number}[];
    recentRequests:{id:string;start_date:string;end_date:string;leave_days:number;status:string;reason:string;submitted_at:string;leave_type:string|null}[];
  };
  devices?:{device_employee_code:string;device_name:string;device_code:string;vendor:string}[];
  deviceBinding?:{primaryDeviceId:string|null;deviceBoundAt:string|null;deviceResetCount:number;deviceLastResetAt:string|null;rowVersion:number}|null;
  directReportsList:{id:string;display_name:string;employee_number:string;email:string;designation_name:string|null}[];
  accountInfo:{userId:string;username:string;baseRole:string;roles:string[];activeSessions:number}|null;
  compensation:{
    structure:{
      id:string;
      templateId?:string|null;
      effectiveFrom:string;
      annualCtc:number;
      monthlyGross:number;
      currency:string;
      payBasis?:string;
      taxRegime:'new'|'old';
      pfEnabled:boolean;
      pfCapped?:boolean;
      pfBasis?:'inherit'|'full_basic'|'statutory_ceiling';
      esiEnabled:boolean;
      ptEnabled:boolean;
      monthlyTdsOverride?:number|null;
      otMultiplier?:number;
      bankName:string|null;
      bankAccountMasked:string|null;
      bankIfsc:string|null;
      panNumber:string|null;
      uanNumber:string|null;
      revisionReason?:string;
    }|null;
    timeline?:SalaryTimelineStep[];
    payslips:{
      id:string;
      payroll_run_id?:string;
      period:string;
      status:string;
      payable_days:number;
      calendar_days:number;
      lop_days:number;
      total_earnings:number;
      total_deductions:number;
      net_pay:number;
      currency:string;
      published_at:string|null;
    }[];
  }|null;
};

export type ExitCheck={
  directReports:{id:string;display_name:string;employee_number:string}[];
  pendingLeaveCount:number;
  futureShiftsCount:number;
  linkedUsername:string|null;
  pendingAssetsCount?:number;
  activeLoansCount?:number;
  openOffboardingCase?:{id:string;status:string}|null;
};

export interface Employee360Access{
  isManagerWorkspace:boolean;
  showLeaveTab:boolean;
  showCompensationTab:boolean;
  showDocumentsTab:boolean;
  showEmploymentAccessTab:boolean;
  canInspectManagerProfile:boolean;
  canEditSalary:boolean;
  canEditDetails:boolean;
  canTransfer:boolean;
  canSeparate:boolean;
  canRehire:boolean;
  canManageLogin:boolean;
  canProvisionAccount:boolean;
  canViewConfidentialDocs:boolean;
  canViewDob:boolean;
  maskDobYear:boolean;
}
