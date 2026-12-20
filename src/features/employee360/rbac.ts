import type {Employee360Access} from './types';

export function resolveEmployee360Access({
  workspace,
  can,
  roles,
  salaryOn,
  documentsOn,
  leaveOn=true,
}:{
  workspace:string;
  can:(perm:string)=>boolean;
  roles:string[];
  salaryOn:boolean;
  documentsOn:boolean;
  leaveOn?:boolean;
}):Employee360Access{
  const isManagerWorkspace=workspace==='manager'||workspace==='site'||workspace==='my';
  const isHrOrOps=workspace==='hr'||workspace==='ops'||(!isManagerWorkspace&&(can('people.read')||can('people.write')||can('payroll.read')));
  const isHrAdminRole=roles.includes('hr_admin')||roles.includes('admin')||can('people.write')||can('payroll.read');

  if(isManagerWorkspace){
    return {
      isManagerWorkspace:true,
      showLeaveTab:leaveOn,
      showCompensationTab:false,
      showDocumentsTab:documentsOn,
      showEmploymentAccessTab:false,
      canInspectManagerProfile:false,
      canEditSalary:false,
      canEditDetails:false,
      canTransfer:false,
      canSeparate:false,
      canRehire:false,
      canManageLogin:false,
      canProvisionAccount:false,
      canViewConfidentialDocs:false,
      canViewDob:can('people.read')||can('people.write')||roles.includes('manager'),
      maskDobYear:true,
    };
  }

  return {
    isManagerWorkspace:false,
    showLeaveTab:leaveOn,
    showCompensationTab:isHrOrOps&&salaryOn&&(can('payroll.read')||can('people.write')),
    showDocumentsTab:documentsOn,
    showEmploymentAccessTab:isHrOrOps,
    canInspectManagerProfile:isHrOrOps&&can('people.read'),
    canEditSalary:isHrOrOps&&salaryOn&&(can('payroll.prepare')||can('payroll.close')),
    canEditDetails:can('people.write'),
    canTransfer:isHrOrOps&&can('people.write'),
    canSeparate:isHrOrOps&&can('people.write'),
    canRehire:isHrOrOps&&can('people.write'),
    canManageLogin:isHrOrOps&&can('access.employees'),
    canProvisionAccount:isHrOrOps&&can('access.employees'),
    canViewConfidentialDocs:isHrOrOps&&isHrAdminRole,
    canViewDob:can('people.read')||can('people.write'),
    maskDobYear:false,
  };
}

const SHORT_DOB_FMT=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
const FULL_DOB_FMT=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

export function formatEmployeeDob(
  dateOfBirth?:string|null,
  birthdayMmdd?:string|null,
  opts:{canViewDob?:boolean;maskYear?:boolean}={}
):string{
  if(opts.canViewDob===false)return '••-••';
  if(dateOfBirth&&/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)){
    const [y,m,d]=dateOfBirth.split('-').map(Number);
    const dt=new Date(Date.UTC(y,m-1,d));
    if(Number.isFinite(dt.getTime())){
      return opts.maskYear?SHORT_DOB_FMT.format(dt):FULL_DOB_FMT.format(dt);
    }
  }
  if(birthdayMmdd&&/^\d{2}-\d{2}$/.test(birthdayMmdd)){
    const [m,d]=birthdayMmdd.split('-').map(Number);
    const dt=new Date(Date.UTC(2000,m-1,d));
    if(Number.isFinite(dt.getTime())){
      return SHORT_DOB_FMT.format(dt);
    }
  }
  return '—';
}

export function formatTenure(startDate?:string|null):string{
  if(!startDate||!/^\d{4}-\d{2}-\d{2}$/.test(startDate))return 'New';
  const [y,m,d]=startDate.split('-').map(Number);
  const start=new Date(Date.UTC(y,m-1,d));
  const now=new Date();
  if(!Number.isFinite(start.getTime())||start.getTime()>now.getTime())return 'Preboarding';
  let months=(now.getUTCFullYear()-start.getUTCFullYear())*12+(now.getUTCMonth()-start.getUTCMonth());
  if(now.getUTCDate()<start.getUTCDate())months=Math.max(0,months-1);
  const yrs=Math.floor(months/12);
  const rem=months%12;
  if(yrs>0&&rem>0)return `${yrs}y ${rem}m`;
  if(yrs>0)return `${yrs}y`;
  if(rem>0)return `${rem}m`;
  const days=Math.max(1,Math.floor((now.getTime()-start.getTime())/86400000));
  return `${days}d`;
}

export function formatSpanDuration(startDate?:string|null,endDate?:string|null):string{
  if(!startDate||!/^\d{4}-\d{2}-\d{2}$/.test(startDate))return '—';
  const [sy,sm,sd]=startDate.split('-').map(Number);
  const start=new Date(Date.UTC(sy,sm-1,sd));
  let end=new Date();
  if(endDate&&/^\d{4}-\d{2}-\d{2}$/.test(endDate)){
    const [ey,em,ed]=endDate.split('-').map(Number);
    end=new Date(Date.UTC(ey,em-1,ed));
  }
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime()))return '—';
  if(end.getTime()<start.getTime())return 'Scheduled';
  let months=(end.getUTCFullYear()-start.getUTCFullYear())*12+(end.getUTCMonth()-start.getUTCMonth());
  if(end.getUTCDate()<start.getUTCDate())months=Math.max(0,months-1);
  const yrs=Math.floor(months/12);
  const rem=months%12;
  if(yrs>0&&rem>0)return `${yrs}y ${rem}m`;
  if(yrs>0)return `${yrs}y`;
  if(rem>0)return `${rem}m`;
  const days=Math.max(1,Math.floor((end.getTime()-start.getTime())/86400000));
  return `${days}d`;
}
