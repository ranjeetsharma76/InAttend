import {Pill,statusTone} from '../../../components/ui';
import {shortDate} from '../../../lib/time';
import type {Profile360} from '../../employee360/types';

export function LeaveQuotaCards({leave}:{leave:Profile360['leave']}){
  return <div className="stack" style={{gap:12}}>
    <div className="form-section">
      <h4>Leave quota &amp; balances</h4>
      {leave.balances.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No active leave types configured.</p>:
        <div className="e360-leave-grid">
          {leave.balances.map(b=>{
            const totalPool=Math.max(b.annualEntitlement??b.balance,b.balance+b.pending,1);
            const used=b.annualEntitlement!==null?Math.max(0,b.annualEntitlement-b.balance):0;
            const availPct=b.tracksBalance?Math.min(100,Math.round((b.available/totalPool)*100)):100;
            const pendPct=b.tracksBalance?Math.min(100-availPct,Math.round((b.pending/totalPool)*100)):0;
            const usedPct=b.tracksBalance?Math.max(0,100-availPct-pendPct):0;

            return <div key={b.id} className="e360-leave-card">
              <div className="e360-leave-top">
                <div>
                  <strong>{b.name}</strong>
                  <span className="code">{b.code}</span>
                </div>
                <Pill tone={b.paid?'ok':'neutral'}>{b.paid?'Paid':'Unpaid'}</Pill>
              </div>

              {b.tracksBalance?<>
                <div className="e360-leave-nums">
                  <strong className="mono tabular-nums">{b.available} d <span>available</span></strong>
                  <small className="mono tabular-nums">
                    {used>0?`${used}d used · `:''}{b.pending>0?`${b.pending}d pending · `:''}Bal {b.balance}d
                  </small>
                </div>
                <div className="e360-leave-bar" title={`Available ${b.available}d · Pending ${b.pending}d · Used ${used}d`}>
                  <span className="seg-avail" style={{width:`${availPct}%`}}/>
                  <span className="seg-pend" style={{width:`${pendPct}%`}}/>
                  <span className="seg-used" style={{width:`${usedPct}%`}}/>
                </div>
              </>:<p className="muted" style={{margin:'6px 0 0',fontSize:11.5}}>Untracked leave type · unlimited / case-by-case</p>}
            </div>;
          })}
        </div>}
    </div>

    <div className="form-section" style={{marginBottom:0}}>
      <h4>Leave request history ({leave.recentRequests.length})</h4>
      {leave.recentRequests.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No leave requests submitted yet.</p>:
        <div className="table-scroll">
          <table>
            <thead><tr><th>Period</th><th>Type</th><th>Days</th><th>Status</th><th>Reason</th></tr></thead>
            <tbody>
              {leave.recentRequests.map(r=><tr key={r.id}>
                <td className="mono tabular-nums">{shortDate(r.start_date)} – {shortDate(r.end_date)}</td>
                <td>{r.leave_type||'General'}</td>
                <td className="mono tabular-nums"><strong>{r.leave_days}</strong></td>
                <td><Pill tone={statusTone(r.status)}>{r.status}</Pill></td>
                <td style={{whiteSpace:'normal',maxWidth:240}}>{r.reason}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </div>
  </div>;
}
