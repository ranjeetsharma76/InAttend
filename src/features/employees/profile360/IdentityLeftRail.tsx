import {
  ArrowRightLeft,
  Building2,
  Calendar,
  Check,
  Copy,
  Edit3,
  KeyRound,
  Mail,
  Phone,
  RotateCcw,
  TrendingUp,
  UserCheck,
  UserMinus,
  Wallet,
} from 'lucide-react';
import {useState} from 'react';
import {notifyToast} from '../../../components/Toast';
import {Pill} from '../../../components/ui';
import {formatEmployeeDob,formatTenure} from '../../employee360/rbac';
import type {ExternalSourceMeta} from '../../admin/customFields/types';
import type {Employee360Access,LiveStatus,ModalAction,Profile} from '../../employee360/types';

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

function presenceTone(state?:LiveStatus['state']):'ok'|'wfh'|'leave'|'out'|'warn'|'off'{
  if(state==='clocked_in')return 'ok';
  if(state==='wfh')return 'wfh';
  if(state==='on_leave')return 'leave';
  if(state==='clocked_out')return 'out';
  if(state==='off_day')return 'off';
  return 'warn';
}

export function IdentityLeftRail({
  profile,
  liveStatus,
  externalSource,
  hasStructure,
  hasAccount,
  access,
  activeAction,
  onAction,
  onReviseCtc,
  onAssignCtc,
  onProvisionLogin,
  onManageLogin,
  onOpenEmployee,
}:{
  profile:Profile;
  liveStatus?:LiveStatus;
  externalSource?:ExternalSourceMeta|null;
  hasStructure:boolean;
  hasAccount:boolean;
  access:Employee360Access;
  activeAction:ModalAction;
  onAction:(next:ModalAction)=>void;
  onReviseCtc:()=>void;
  onAssignCtc:()=>void;
  onProvisionLogin:()=>void;
  onManageLogin:()=>void;
  onOpenEmployee:(empId:string)=>void;
}){
  const [copiedKey,setCopiedKey]=useState<string>('');
  const emp=profile.employee;
  const current=profile.assignments.find(a=>!a.effective_to)||profile.assignments[0];
  const hireDate=profile.employments[0]?.start_date||null;
  const tenure=formatTenure(hireDate);
  const dobDisplay=formatEmployeeDob(emp.date_of_birth,emp.birthday_mmdd,{
    canViewDob:access.canViewDob,
    maskYear:access.maskDobYear,
  });

  async function copyVal(key:string,value:string,label:string){
    if(!value)return;
    try{
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      notifyToast(`${label} copied`,'ok');
      window.setTimeout(()=>setCopiedKey(cur=>cur===key?'':cur),1600);
    }catch{
      notifyToast(`Copy failed — ${value}`,'info');
    }
  }

  const stateTone=presenceTone(liveStatus?.state);
  const showActions=
    (emp.status==='Active'&&(access.canEditDetails||access.canTransfer||access.canEditSalary||access.canManageLogin||access.canSeparate))||
    (emp.status!=='Active'&&access.canRehire);

  return <aside className="e360-rail" aria-label="Employee identity and quick actions">
    <div className="e360-rail-top">
      <div className="e360-identity-head">
        <div className="e360-avatar-wrap">
          <span className="e360-avatar">{initials(emp.display_name)}</span>
          <span className={`e360-presence-dot is-${stateTone}`} aria-hidden="true" title={liveStatus?.label||'Attendance status'}/>
        </div>
        <div className="e360-identity-meta">
          <div className="e360-name-row">
            <h3>{emp.display_name}</h3>
            <Pill tone={emp.status==='Active'?'ok':'neutral'}>{emp.status}</Pill>
            {externalSource?.isExternallyMastered&&<Pill tone="info">Mastered by {externalSource.source}</Pill>}
          </div>
          <p className="e360-role-line">{current?.designation_name||current?.department_name||'Team Member'}</p>
          <p className="e360-site-line"><Building2 size={12}/><span>{[current?.department_name,current?.site_name].filter(Boolean).join(' · ')||'Unassigned'}</span></p>
        </div>
      </div>

      <div className={`e360-live-badge is-${stateTone}`}>
        <span className={`e360-live-dot is-${stateTone}`} aria-hidden="true"/>
        <div className="e360-live-text">
          <strong>{liveStatus?.label||'Loading status…'}</strong>
          <small>{liveStatus?.subLabel||'Checking today telemetry'}</small>
        </div>
      </div>

      <div className="e360-rail-badges">
        <span className="e360-meta-chip" title={hireDate?`Joined ${hireDate}`:'Hire date not set'}>
          <Calendar size={12}/>
          <span className="tabular-nums">Tenure <b>{tenure}</b></span>
        </span>
        <span className="e360-meta-chip" title="Birthday / DOB">
          <span className="tabular-nums">DOB <b>{dobDisplay}</b></span>
        </span>
      </div>

      <div className="e360-contact-list">
        <div className="e360-copy-row">
          <span className="e360-copy-lbl">Code</span>
          <button type="button" className="e360-copy-btn" onClick={()=>void copyVal('code',emp.employee_number,'Employee code')} title="Copy employee code">
            <span className="mono tabular-nums">{emp.employee_number}</span>
            {copiedKey==='code'?<Check size={12} className="tone-ok"/>:<Copy size={12}/>}
          </button>
        </div>

        <div className="e360-copy-row">
          <span className="e360-copy-lbl"><Mail size={12}/>Email</span>
          <button type="button" className="e360-copy-btn" onClick={()=>void copyVal('email',emp.email,'Email')} title={emp.email}>
            <span className="e360-trunc">{emp.email}</span>
            {copiedKey==='email'?<Check size={12} className="tone-ok"/>:<Copy size={12}/>}
          </button>
        </div>

        <div className="e360-copy-row">
          <span className="e360-copy-lbl"><Phone size={12}/>Phone</span>
          {emp.phone?(
            <button type="button" className="e360-copy-btn" onClick={()=>void copyVal('phone',emp.phone||'','Phone number')} title="Copy phone number">
              <span className="mono tabular-nums">{emp.phone}</span>
              {copiedKey==='phone'?<Check size={12} className="tone-ok"/>:<Copy size={12}/>}
            </button>
          ):<span className="muted" style={{fontSize:11.5}}>Not set</span>}
        </div>

        <div className="e360-copy-row">
          <span className="e360-copy-lbl"><UserCheck size={12}/>Reports to</span>
          {profile.manager?(
            access.canInspectManagerProfile?(
              <button type="button" className="e360-mgr-chip" onClick={()=>onOpenEmployee(profile.manager!.id)} title={`Open ${profile.manager.display_name}`}>
                <span className="e360-trunc">{profile.manager.display_name}</span>
              </button>
            ):<span className="e360-mgr-static">{profile.manager.display_name}</span>
          ):<span className="muted" style={{fontSize:11.5}}>Top / Unassigned</span>}
        </div>
      </div>
    </div>

    {showActions&&<div className="e360-rail-actions">
      <div className="e360-actions-title">Actions</div>
      <div className="e360-actions-stack">
        {emp.status==='Active'&&access.canEditDetails&&(
          <button type="button" className={`button sm${activeAction==='edit'?' primary':''}`} onClick={()=>onAction('edit')}>
            <Edit3 size={13}/>Edit Profile
          </button>
        )}
        {emp.status==='Active'&&access.canTransfer&&(
          <button
            type="button"
            className={`button sm${activeAction==='transfer'?' primary':''}`}
            disabled={Boolean(externalSource?.isExternallyMastered)}
            title={externalSource?.isExternallyMastered?`Org placement is mastered by ${externalSource.source}`:undefined}
            onClick={()=>onAction('transfer')}
          >
            <ArrowRightLeft size={13}/>Transfer
          </button>
        )}
        {emp.status==='Active'&&access.canEditSalary&&(
          hasStructure?(
            <button type="button" className="button sm primary" onClick={onReviseCtc}>
              <TrendingUp size={13}/>Revise CTC
            </button>
          ):(
            <button type="button" className="button sm primary" onClick={onAssignCtc}>
              <Wallet size={13}/>Assign CTC
            </button>
          )
        )}
        {emp.status==='Active'&&access.canProvisionAccount&&!hasAccount&&(
          <button type="button" className="button sm" onClick={onProvisionLogin}>
            <KeyRound size={13}/>Provision Login
          </button>
        )}
        {emp.status==='Active'&&access.canManageLogin&&hasAccount&&(
          <button type="button" className="button sm" onClick={onManageLogin}>
            <KeyRound size={13}/>Reset / Manage Login
          </button>
        )}
        {emp.status==='Active'&&access.canSeparate&&(
          <button type="button" className={`button sm danger${activeAction==='separate'?' is-active':''}`} onClick={()=>onAction('separate')}>
            <UserMinus size={13}/>Initiate Offboarding
          </button>
        )}
        {emp.status!=='Active'&&access.canRehire&&(
          <button type="button" className="button sm primary" onClick={()=>onAction('rehire')}>
            <RotateCcw size={13}/>Rehire Employee
          </button>
        )}
      </div>
    </div>}
  </aside>;
}
