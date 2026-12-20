import {AlertTriangle,CheckCircle2,Laptop,ShieldCheck} from 'lucide-react';
import {DobInput} from '../../../components/DobInput';
import {Loading} from '../../../components/ui';
import {useApp} from '../../../lib/context';
import {go} from '../../../lib/router';
import {ymd} from '../../../lib/time';
import type {ExternalSourceMeta} from '../../admin/customFields/types';
import type {Employee360Access,ExitCheck,Master,ModalAction,Profile,Site} from '../../employee360/types';

function AssignmentFields({
  sites,
  masters,
  withType,
  defaults,
}:{
  sites:Site[];
  masters:Master[];
  withType?:boolean;
  defaults?:{site?:string;dept?:string;desig?:string;cc?:string};
}){
  const {features}=useApp(),adv=features.setupMode==='advanced',used=(k:string)=>adv||masters.some(m=>m.kind===k&&m.status==='Active');
  const opts=(kind:string)=>masters.filter(m=>m.kind===kind&&m.status==='Active');
  const sel=(name:string,label:string,kind:string,def?:string)=>(
    <label>{label}<select name={name} defaultValue={def||''}><option value="">Not set</option>{opts(kind).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
  );
  return <div className="sub-grid-2">
    <label>Site<select name="siteId" required defaultValue={defaults?.site||sites.find(s=>s.status==='Active')?.id||''}>{sites.filter(s=>s.status==='Active').map(s=><option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}</select></label>
    {sel('departmentId','Department','department',defaults?.dept)}
    {sel('designationId','Designation','designation',defaults?.desig)}
    {used('cost_centre')&&sel('costCentreId','Cost centre','cost_centre',defaults?.cc)}
    {withType&&used('employment_type')&&sel('employmentTypeId','Employment type','employment_type')}
  </div>;
}

export function ActionFormsPanel({
  action,
  profile,
  externalSource,
  sites,
  masters,
  access,
  editDob,
  onChangeEditDob,
  exitCheckData,
  exitCheckLoading,
  err,
  onSubmit,
  onCloseModal,
}:{
  action:Exclude<ModalAction,''>;
  profile:Profile;
  externalSource?:ExternalSourceMeta|null;
  sites:Site[];
  masters:Master[];
  access:Employee360Access;
  editDob:string;
  onChangeEditDob:(v:string)=>void;
  exitCheckData:ExitCheck|null;
  exitCheckLoading:boolean;
  err:string;
  onSubmit:(form:HTMLFormElement)=>void;
  onCloseModal:()=>void;
}){
  const isExtMastered=Boolean(externalSource?.isExternallyMastered);
  const today=ymd(new Date());
  const d=profile;
  const current=d.assignments.find(a=>a.effective_from<=today&&(!a.effective_to||a.effective_to>=today))||d.assignments[0];

  return <div className="panel" style={{padding:18}}>
    <form id="emp360-action-form" className="emp360-edit-form" onSubmit={e=>{e.preventDefault();onSubmit(e.currentTarget)}}>
      {action==='edit'&&access.canEditDetails&&<>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
          <h3 style={{margin:0,fontSize:14}}>Edit employee profile</h3>
          <span className="muted" style={{fontSize:12}}>Updates apply immediately across rosters, attendance, and payroll.</span>
        </div>
        {isExtMastered&&(
          <div className="alert" style={{margin:0}}>
            <strong>Mastered by {externalSource?.source}:</strong> Core identity fields are read-only; Phone, Work mode, and Biometric code remain editable locally.
          </div>
        )}
        <div className="sub-grid-3">
          <label>Employee code<input name="employeeNumber" required disabled={isExtMastered} maxLength={64} defaultValue={d.employee.employee_number}/></label>
          <label>First name<input name="firstName" required disabled={isExtMastered} maxLength={80} defaultValue={d.employee.first_name||d.employee.display_name.split(/\s+/)[0]||''}/></label>
          <label>Last name<input name="lastName" disabled={isExtMastered} maxLength={80} defaultValue={d.employee.last_name??d.employee.display_name.split(/\s+/).slice(1).join(' ')}/></label>
        </div>
        <div className="sub-grid-2">
          <label>Work email<input name="email" type="email" required disabled={isExtMastered} maxLength={190} defaultValue={d.employee.email}/></label>
          <label>Phone number<input name="phone" maxLength={40} placeholder="+91 98765 43210" defaultValue={d.employee.phone||''}/></label>
        </div>
        <div className="sub-grid-2">
          <label>Default work mode
            <select name="workModeDefault" defaultValue={d.employee.work_mode_default||'Site'}>
              <option value="Site">On-site (Site)</option>
              <option value="Office">Office</option>
              <option value="Hybrid">Hybrid</option>
              <option value="WFH">Work from home (WFH)</option>
            </select>
          </label>
          <DobInput value={editDob} onChange={onChangeEditDob} disabled={isExtMastered}/>
        </div>
        <div className="sub-grid-2">
          <label>Biometric code (reader ID)<input name="biometricCode" maxLength={64} placeholder="e.g. 1042" defaultValue={d.employee.biometric_code||''}/></label>
          <div/>
        </div>
      </>}

      {action==='transfer'&&access.canTransfer&&<>
        <h3 style={{margin:0,fontSize:14}}>Record effective-dated transfer</h3>
        <p className="muted" style={{fontSize:12,margin:0}}>Closes the current assignment the day before the effective date and preserves historical attendance and payroll attribution.</p>
        <label>Effective from<input type="date" name="effectiveFrom" required min={current?.effective_from}/></label>
        <AssignmentFields sites={sites} masters={masters} defaults={{site:current?.site_id,dept:current?.department_id||'',desig:current?.designation_id||'',cc:current?.cost_centre_id||''}}/>
      </>}

      {action==='separate'&&access.canSeparate&&<>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}>
          <h3 style={{margin:0,fontSize:14}}>Employee separation &amp; offboarding check</h3>
          <button type="button" className="button sm" onClick={()=>{onCloseModal();go('hr','offboarding',{employeeId:d.employee.id})}}>
            {exitCheckData?.openOffboardingCase?`Open Offboarding Case (${exitCheckData.openOffboardingCase.status}) →`:'Open Offboarding & Exit Clearance →'}
          </button>
        </div>
        {exitCheckLoading?<Loading rows={2}/>:exitCheckData&&<ul className="check-list" style={{margin:0}}>
          <li>
            {exitCheckData.directReports.length===0?<CheckCircle2 size={15} className="tone-ok"/>:<AlertTriangle size={15} className="tone-bad"/>}
            <div style={{flex:1}}>
              <b>{exitCheckData.directReports.length===0?'No active direct reports':`Blocker: ${exitCheckData.directReports.length} direct report(s) must be reassigned first`}</b>
              {exitCheckData.directReports.length>0&&<small>{exitCheckData.directReports.map(r=>r.display_name).join(', ')}</small>}
            </div>
            {exitCheckData.directReports.length>0&&<button type="button" className="button sm" onClick={()=>{onCloseModal();go('hr','access')}}>Bulk Reassign</button>}
          </li>
          <li>
            {(exitCheckData.pendingAssetsCount||0)===0&&(exitCheckData.activeLoansCount||0)===0?<CheckCircle2 size={15} className="tone-ok"/>:<AlertTriangle size={15} className="tone-warn"/>}
            <div style={{flex:1}}>
              <b>IT assets &amp; loan holds</b>
              <small>{exitCheckData.pendingAssetsCount||0} assigned IT asset(s) · {exitCheckData.activeLoansCount||0} active/paused loan(s)</small>
            </div>
            {((exitCheckData.pendingAssetsCount||0)>0||(exitCheckData.activeLoansCount||0)>0)&&<button type="button" className="button sm" onClick={()=>{onCloseModal();go('hr','offboarding',{employeeId:d.employee.id})}}><Laptop size={12}/>Clearance</button>}
          </li>
          <li>
            {exitCheckData.pendingLeaveCount===0&&exitCheckData.futureShiftsCount===0?<CheckCircle2 size={15} className="tone-ok"/>:<AlertTriangle size={15} className="tone-warn"/>}
            <div>
              <b>Leave &amp; roster impact</b>
              <small>{exitCheckData.pendingLeaveCount} pending leave request(s) · {exitCheckData.futureShiftsCount} future scheduled shift(s)</small>
            </div>
          </li>
          <li>
            <ShieldCheck size={15} className="tone-info"/>
            <div>
              <b>Access revocation (Security)</b>
              <small>{exitCheckData.linkedUsername?`Linked login "${exitCheckData.linkedUsername}" will immediately lose self-service and manager access for this company.`:'No sign-in account linked.'}</small>
            </div>
          </li>
        </ul>}
        <div className="sub-grid-2">
          <label>Last working day<input type="date" name="lastWorkingDate" required max={today} defaultValue={today}/></label>
          <label>Separation reason<input name="reason" required maxLength={500} placeholder="e.g. Resignation, End of contract"/></label>
        </div>
      </>}

      {action==='rehire'&&access.canRehire&&<>
        <h3 style={{margin:0,fontSize:14}}>Rehire employee</h3>
        <p className="muted" style={{fontSize:12,margin:0}}>Opens a new employment span under the same employee identity while retaining prior employment history.</p>
        <label>New hire date<input type="date" name="hireDate" required defaultValue={today}/></label>
        <AssignmentFields sites={sites} masters={masters} withType/>
      </>}

      {err&&<div className="alert error" role="alert" style={{marginBottom:0}}>{err}</div>}
    </form>
  </div>;
}
