import {AlertCircle,CheckCircle2,Eye,EyeOff,ShieldCheck,TrendingUp,Wallet} from 'lucide-react';
import {Pill} from '../../../components/ui';
import {fmtMoney} from '../../../lib/money';
import {EmployeeCustomFieldsCard} from '../../admin/customFields/EmployeeCustomFieldsCard';
import type {Employee360Access,Employee360Tab,Master,ModalAction,Profile,Profile360,Site} from '../../employee360/types';
import {AttendancePulseStrip} from './AttendancePulseStrip';
import {OrgChainCard} from './OrgChainCard';
import {SectionQuickEditCard} from './SectionQuickEditCard';

export function OverviewSnapshotTab({
  profile,
  rich,
  sites,
  masters,
  access,
  revealComp,
  onToggleReveal,
  onSelectTab,
  onAction,
  onProvisionLogin,
  onReviseCtc,
  onAssignCtc,
  onOpenEmployee,
  onReloadAll,
}:{
  profile:Profile;
  rich:Profile360|null;
  sites:Site[];
  masters:Master[];
  access:Employee360Access;
  revealComp:boolean;
  onToggleReveal:()=>void;
  onSelectTab:(tab:Employee360Tab)=>void;
  onAction:(act:ModalAction)=>void;
  onProvisionLogin:()=>void;
  onReviseCtc:()=>void;
  onAssignCtc:()=>void;
  onOpenEmployee:(empId:string)=>void;
  onReloadAll:()=>Promise<void>;
}){
  const readiness=rich?.readiness;
  const comp=rich?.compensation;
  const sal=comp?.structure;

  function handleReadinessTarget(target:string){
    if(target==='action:edit'&&access.canEditDetails){onAction('edit');return;}
    if(target==='action:provision'&&access.canProvisionAccount){onProvisionLogin();return;}
    if(target==='tab:attendance'){onSelectTab('attendance');return;}
    if(target==='tab:documents'&&access.showDocumentsTab){onSelectTab('documents');return;}
    if(target==='tab:compensation'&&access.showCompensationTab){onSelectTab('compensation');return;}
  }

  function isTargetInteractive(target:string):boolean{
    if(target==='action:edit')return access.canEditDetails;
    if(target==='action:provision')return access.canProvisionAccount;
    if(target==='tab:attendance')return true;
    if(target==='tab:documents')return access.showDocumentsTab;
    if(target==='tab:compensation')return access.showCompensationTab;
    return false;
  }

  return <div className="e360-overview-stack">
    {readiness&&<section className="e360-card" aria-label="Readiness and profile health">
      <div className="e360-card-head">
        <div>
          <h4><ShieldCheck size={13}/>Readiness &amp; profile health</h4>
          <p className="muted">
            {readiness.completedCount} of {readiness.totalCount} operational checkpoints verified
          </p>
        </div>
        <span className="e360-score-pill mono tabular-nums">{readiness.scorePct}% ready</span>
      </div>

      <div className="e360-health-bar" role="progressbar" aria-valuenow={readiness.scorePct} aria-valuemin={0} aria-valuemax={100}>
        <div className="e360-health-fill" style={{width:`${readiness.scorePct}%`}}/>
      </div>

      <div className="e360-health-items">
        {readiness.items.map(item=>{
          const canJump=!item.done&&isTargetInteractive(item.target);
          return canJump?(
            <button key={item.key} type="button" className="e360-health-chip is-missing is-link" onClick={()=>handleReadinessTarget(item.target)} title={`Fix ${item.label}`}>
              <AlertCircle size={12}/>
              <span>{item.label}</span>
              <small>Fix →</small>
            </button>
          ):(
            <span key={item.key} className={`e360-health-chip ${item.done?'is-ok':'is-missing'}`}>
              {item.done?<CheckCircle2 size={12}/>:<AlertCircle size={12}/>}
              <span>{item.label}</span>
            </span>
          );
        })}
      </div>
    </section>}

    <AttendancePulseStrip
      liveStatus={rich?.liveStatus}
      pulse14={rich?.attendance?.pulse14}
      onTimePct={rich?.attendance?.onTimePct}
      avgDailyHours={rich?.attendance?.avgDailyHours}
      onOpenAttendance={()=>onSelectTab('attendance')}
    />

    <SectionQuickEditCard
      profile={profile}
      externalSource={rich?.externalSource||null}
      access={access}
      sites={sites}
      masters={masters}
      onUpdated={onReloadAll}
    />

    <EmployeeCustomFieldsCard
      employeeId={profile.employee.id}
      rowVersion={profile.employee.row_version}
      customFields={rich?.customFields||[]}
      isManagerWorkspace={access.isManagerWorkspace}
      canEdit={access.canEditDetails}
      onUpdated={onReloadAll}
    />

    <OrgChainCard
      profile={profile}
      directReportsList={rich?.directReportsList||[]}
      relationships={rich?.relationships||[]}
      access={access}
      onOpenEmployee={onOpenEmployee}
    />

    {access.showCompensationTab&&comp&&<section className="e360-card" aria-label="Pay and compliance summary">
      <div className="e360-card-head">
        <div>
          <h4><Wallet size={13}/>Pay &amp; compliance summary</h4>
          <p className="muted">Masked by default for privacy · HR &amp; Payroll view</p>
        </div>
        <span className="inline-actions">
          {sal&&<button type="button" className="button sm" onClick={onToggleReveal}>
            {revealComp?<><EyeOff size={12}/>Mask</>:<><Eye size={12}/>Reveal</>}
          </button>}
          {access.canEditSalary&&profile.employee.status==='Active'&&(
            sal?(
              <button type="button" className="button sm primary" onClick={onReviseCtc}>
                <TrendingUp size={12}/>Revise CTC
              </button>
            ):(
              <button type="button" className="button sm primary" onClick={onAssignCtc}>
                <Wallet size={12}/>Assign CTC
              </button>
            )
          )}
        </span>
      </div>

      {sal?(
        <div className="e360-pay-summary">
          <div className="e360-pay-metrics">
            <div>
              <small>Annual CTC</small>
              <strong className="mono tabular-nums">{revealComp?fmtMoney(sal.annualCtc,sal.currency):'₹ ••••••'}</strong>
            </div>
            <div>
              <small>Monthly Gross</small>
              <strong className="mono tabular-nums tone-ok">{revealComp?fmtMoney(sal.monthlyGross,sal.currency):'₹ ••••••'}</strong>
            </div>
            <div>
              <small>Tax Regime</small>
              <strong><Pill tone="info">{sal.taxRegime==='old'?'Old Regime':'New Regime'}</Pill></strong>
            </div>
            <div>
              <small>Bank Payout</small>
              <strong className="tabular-nums">{sal.bankIfsc&&sal.bankAccountMasked?`${sal.bankName||'Bank'} · ${sal.bankAccountMasked}`:'Bank pending'}</strong>
            </div>
          </div>
          <div className="e360-statutory-row">
            <Pill tone={sal.pfEnabled?'ok':'neutral'}>PF {sal.pfEnabled?'Active':'Off'}</Pill>
            <Pill tone={sal.esiEnabled?'ok':'neutral'}>ESI {sal.esiEnabled?'Active':'Off'}</Pill>
            <Pill tone={sal.ptEnabled?'ok':'neutral'}>PT {sal.ptEnabled?'Active':'Off'}</Pill>
            <button type="button" className="button sm ghost" style={{marginLeft:'auto'}} onClick={()=>onSelectTab('compensation')}>
              Full breakdown &amp; payslips →
            </button>
          </div>
        </div>
      ):(
        <div className="e360-pay-empty">
          <p className="muted" style={{margin:0,fontSize:12}}>No salary package assigned yet. Assign an Annual CTC to activate payroll &amp; statutory compliance.</p>
          {access.canEditSalary&&profile.employee.status==='Active'&&(
            <button type="button" className="button sm primary" onClick={onAssignCtc}><Wallet size={12}/>Assign Salary Structure</button>
          )}
        </div>
      )}
    </section>}
  </div>;
}
