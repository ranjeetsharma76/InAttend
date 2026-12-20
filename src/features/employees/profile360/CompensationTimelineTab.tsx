import {Eye,EyeOff,FileText,Plus,SlidersHorizontal,TrendingUp,Wallet} from 'lucide-react';
import {useState} from 'react';
import {Loading,Pill,statusTone} from '../../../components/ui';
import {fmtMoney,periodLabel} from '../../../lib/money';
import {go} from '../../../lib/router';
import {fullDate} from '../../../lib/time';
import type {CompRevisionRow} from '../../CompensationRevisions';
import type {Employee360Access,Profile,Profile360} from '../../employee360/types';
import {CtcTimelineCard} from './CtcTimelineCard';
import {PayslipPreviewModal,type PayslipPreviewTarget} from './PayslipPreviewModal';

export function CompensationTimelineTab({
  profile,
  compensation,
  revisions,
  revisionsLoading,
  access,
  workspace,
  revealComp,
  onToggleReveal,
  onReviseCtc,
  onAssignCtc,
  onCloseModal,
}:{
  profile:Profile;
  compensation:NonNullable<Profile360['compensation']>;
  revisions:CompRevisionRow[];
  revisionsLoading:boolean;
  access:Employee360Access;
  workspace:string;
  revealComp:boolean;
  onToggleReveal:()=>void;
  onReviseCtc:()=>void;
  onAssignCtc:()=>void;
  onCloseModal:()=>void;
}){
  if(!access.showCompensationTab)return null;

  const [previewTarget,setPreviewTarget]=useState<PayslipPreviewTarget|null>(null);
  const sal=compensation.structure;
  const timeline=compensation.timeline||[];

  return <div className="e360-overview-stack">
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}>
      <span className="muted" style={{fontSize:12}}>HR &amp; Payroll compensation view · Figures are masked by default.</span>
      <span className="inline-actions">
        {sal&&<button type="button" className="button sm" onClick={onToggleReveal}>
          {revealComp?<><EyeOff size={13}/>Mask figures</>:<><Eye size={13}/>Unhide figures</>}
        </button>}
        {access.canEditSalary&&profile.employee.status==='Active'&&(
          sal?<>
            <button type="button" className="button sm primary" onClick={onReviseCtc}><TrendingUp size={13}/>Revise CTC</button>
            <button type="button" className="button sm" onClick={onAssignCtc}><SlidersHorizontal size={12}/>Bank &amp; Tax</button>
          </>:<button type="button" className="button sm primary" onClick={onAssignCtc}><Plus size={13}/>Assign Salary Structure</button>
        )}
      </span>
    </div>

    {sal?<>
      <CtcTimelineCard timeline={timeline} revealComp={revealComp} onToggleReveal={onToggleReveal}/>

      <section className="e360-card">
        <div className="e360-card-head">
          <div>
            <h4>Current statutory &amp; payout profile</h4>
            <p className="muted">Effective {fullDate(sal.effectiveFrom)} · {sal.taxRegime==='old'?'Old Tax Regime':'New Tax Regime'}</p>
          </div>
          <span className="inline-actions">
            <Pill tone={sal.pfEnabled?'ok':'neutral'}>PF {sal.pfEnabled?'On':'Off'}</Pill>
            <Pill tone={sal.esiEnabled?'ok':'neutral'}>ESI {sal.esiEnabled?'On':'Off'}</Pill>
            <Pill tone={sal.ptEnabled?'ok':'neutral'}>PT {sal.ptEnabled?'On':'Off'}</Pill>
          </span>
        </div>
        <div className="e360-pay-metrics">
          <div><small>Annual CTC</small><strong className="mono tabular-nums">{revealComp?fmtMoney(sal.annualCtc,sal.currency):'₹ ••••••'}</strong></div>
          <div><small>Monthly Gross</small><strong className="mono tabular-nums tone-ok">{revealComp?fmtMoney(sal.monthlyGross,sal.currency):'₹ ••••••'}</strong></div>
          <div><small>Bank Account</small><strong className="tabular-nums">{sal.bankName||'—'}{sal.bankAccountMasked?` · ${sal.bankAccountMasked}`:''}</strong></div>
          <div><small>IFSC / PAN</small><strong className="mono">{[sal.bankIfsc,sal.panNumber].filter(Boolean).join(' · ')||'—'}</strong></div>
        </div>
      </section>
    </>:<div className="empty-state" style={{padding:'24px 16px'}}>
      <div className="empty-state-icon"><Wallet size={18}/></div>
      <h3>No salary structure assigned yet</h3>
      <p>Assign an Annual CTC package, PF basis, tax regime, and payout bank profile to activate payroll runs.</p>
      {access.canEditSalary&&profile.employee.status==='Active'&&<button type="button" className="button primary" onClick={onAssignCtc}><Plus size={14}/>Assign Salary Structure</button>}
    </div>}

    <section className="e360-card">
      <div className="e360-card-head">
        <h4>Compensation revision requests ({revisions.length})</h4>
        <button type="button" className="button sm" onClick={()=>{onCloseModal();go(workspace==='ops'?'ops':'hr','payroll',{section:'revisions'})}}>Open Revision Workflow →</button>
      </div>
      {revisionsLoading?<Loading rows={2}/>:!revisions.length
        ?<p className="muted" style={{margin:0,fontSize:12}}>No increment or revision requests yet. Use Revise CTC to initiate one with approval &amp; PDF letter.</p>
        :<div className="table-scroll">
          <table>
            <thead><tr><th>Effective</th><th>Reason</th><th>Proposed CTC</th><th>Hike</th><th>Status</th></tr></thead>
            <tbody>
              {revisions.slice(0,5).map(r=><tr key={r.id}>
                <td className="mono tabular-nums">{fullDate(r.effective_from)}</td>
                <td>{r.revision_reason}</td>
                <td className="mono tabular-nums">{revealComp?fmtMoney(r.proposed_annual_ctc):'₹ ••••••'}</td>
                <td className="mono tabular-nums"><Pill tone={r.increment_pct>0?'ok':r.increment_pct<0?'bad':'neutral'}>{r.increment_pct>0?'+':''}{r.increment_pct}%</Pill></td>
                <td><Pill tone={statusTone(r.status)}>{r.status}</Pill></td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </section>

    <section className="e360-card">
      <div className="e360-card-head">
        <div>
          <h4><FileText size={13}/>Recent payslips ({compensation.payslips.length})</h4>
          <p className="muted">Click any published payslip row to preview the A4 pay statement or print PDF.</p>
        </div>
      </div>
      {compensation.payslips.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No payslips generated yet.</p>:
        <div className="table-scroll">
          <table>
            <thead><tr><th>Month</th><th>Payable days</th><th>Gross</th><th>Deductions</th><th>Net pay</th><th>Status</th><th/></tr></thead>
            <tbody>
              {compensation.payslips.map(ps=>{
                const canPreview=ps.status==='Published'&&Boolean(ps.payroll_run_id);
                return <tr
                  key={ps.id}
                  className={canPreview?'e360-clickable-row':''}
                  onClick={canPreview?()=>setPreviewTarget(ps):undefined}
                  tabIndex={canPreview?0:undefined}
                  onKeyDown={canPreview?e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setPreviewTarget(ps)}}:undefined}
                >
                  <td className="mono tabular-nums"><strong>{periodLabel(ps.period)}</strong></td>
                  <td className="mono tabular-nums">{ps.payable_days} / {ps.calendar_days}{ps.lop_days>0?` (${ps.lop_days} LOP)`:''}</td>
                  <td className="mono tabular-nums">{revealComp?fmtMoney(ps.total_earnings,ps.currency):'₹ ••••••'}</td>
                  <td className="mono tabular-nums">{revealComp?fmtMoney(ps.total_deductions,ps.currency):'₹ ••••••'}</td>
                  <td className="mono tabular-nums"><strong className="tone-ok">{revealComp?fmtMoney(ps.net_pay,ps.currency):'₹ ••••••'}</strong></td>
                  <td><Pill tone={ps.status==='Published'?'ok':'info'}>{ps.status}</Pill></td>
                  <td style={{textAlign:'right'}}>
                    {canPreview&&(
                      <button type="button" className="button sm ghost" onClick={e=>{e.stopPropagation();setPreviewTarget(ps)}}>
                        Preview A4 →
                      </button>
                    )}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
    </section>

    <PayslipPreviewModal target={previewTarget} onClose={()=>setPreviewTarget(null)}/>
  </div>;
}
