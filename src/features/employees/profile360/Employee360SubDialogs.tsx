import {notifyToast} from '../../../components/Toast';
import {SingleRevisionDialog} from '../../CompensationRevisions';
import {ProvisionAccountDialog} from '../../employee360/ProvisionAccountDialog';
import type {Employee360Access,Profile,Profile360} from '../../employee360/types';
import {AssignSalaryDialog,type EmpSalaryRow,type PfPolicy,type SalaryTemplate} from '../../SalaryStructures';

export function buildAssignSalaryRow(
  d:Profile,
  ext:Profile360|null,
  current:Profile['assignments'][number]|undefined
):EmpSalaryRow{
  const s=ext?.compensation?.structure;
  return {
    employeeId:d.employee.id,
    employeeNumber:d.employee.employee_number,
    displayName:d.employee.display_name,
    email:d.employee.email,
    hireDate:d.employments[0]?.start_date||null,
    siteName:current?.site_name||'Unassigned',
    departmentName:current?.department_name||'—',
    designationName:current?.designation_name||'—',
    structure:s?{
      id:s.id,
      templateId:s.templateId||null,
      templateName:'',
      effectiveFrom:s.effectiveFrom,
      annualCtc:s.annualCtc,
      monthlyGross:s.monthlyGross,
      currency:s.currency||'INR',
      payBasis:s.payBasis||'monthly',
      pfEnabled:s.pfEnabled,
      pfCapped:s.pfCapped??true,
      pfBasis:s.pfBasis||'inherit',
      esiEnabled:s.esiEnabled,
      ptEnabled:s.ptEnabled,
      taxRegime:s.taxRegime||'new',
      monthlyTdsOverride:s.monthlyTdsOverride??null,
      otMultiplier:s.otMultiplier||1.5,
      components:[],
      bankName:s.bankName||'',
      bankAccountNo:'',
      bankAccountMasked:s.bankAccountMasked||'',
      bankIfsc:s.bankIfsc||'',
      panNumber:s.panNumber||'',
      uanNumber:s.uanNumber||'',
      pfNumber:'',
      esiNumber:'',
      revisionReason:s.revisionReason||'',
    }:null,
  };
}

export function Employee360SubDialogs({
  profile,
  rich,
  currentAssignment,
  access,
  payrollMode,
  salaryMeta,
  assignSalaryOpen,
  reviseSalaryOpen,
  provisionOpen,
  onCloseAssign,
  onCloseRevise,
  onCloseProvision,
  onAfterSalarySaved,
  onAfterProvisioned,
}:{
  profile:Profile|null;
  rich:Profile360|null;
  currentAssignment:Profile['assignments'][number]|undefined;
  access:Employee360Access;
  payrollMode:string;
  salaryMeta:{templates:SalaryTemplate[];pfPolicy:PfPolicy}|null;
  assignSalaryOpen:boolean;
  reviseSalaryOpen:boolean;
  provisionOpen:boolean;
  onCloseAssign:()=>void;
  onCloseRevise:()=>void;
  onCloseProvision:()=>void;
  onAfterSalarySaved:(msg:string)=>Promise<void>;
  onAfterProvisioned:(username:string)=>Promise<void>;
}){
  if(!profile)return null;
  const assignRow=access.canEditSalary&&assignSalaryOpen?buildAssignSalaryRow(profile,rich,currentAssignment):null;

  return <>
    {assignSalaryOpen&&assignRow&&access.canEditSalary&&<AssignSalaryDialog
      employee={assignRow}
      templates={salaryMeta?.templates||[]}
      statutoryFull={payrollMode==='full'}
      pfPolicy={salaryMeta?.pfPolicy||{calculationBasis:'statutory_ceiling',wageCeiling:15000}}
      panelClassName="emp360-teal"
      onClose={onCloseAssign}
      onSaved={async text=>{await onAfterSalarySaved(text)}}
    />}

    {reviseSalaryOpen&&access.canEditSalary&&<SingleRevisionDialog
      initialEmployeeId={profile.employee.id}
      lockEmployee
      panelClassName="emp360-teal"
      onClose={onCloseRevise}
      onSaved={async text=>{notifyToast(text,'ok');await onAfterSalarySaved(text)}}
    />}

    {access.canProvisionAccount&&<ProvisionAccountDialog
      open={provisionOpen}
      panelClassName="emp360-teal"
      employee={{
        id:profile.employee.id,
        employeeNumber:profile.employee.employee_number,
        displayName:profile.employee.display_name,
        email:profile.employee.email,
      }}
      managerName={profile.manager?.display_name||null}
      onClose={onCloseProvision}
      onProvisioned={async username=>{await onAfterProvisioned(username)}}
    />}
  </>;
}
