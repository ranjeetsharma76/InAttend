import {sealBlockers, rosterReview} from '../../shared/finance/sealChecks.js';
import {AlertTriangle,Plus,RefreshCw,ShieldCheck} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';

type Policy={id:string;effective_from:string;reason:string};
type Absence={id:string;employee_id:string;display_name:string;absence_date:string;reason:string;revoked_at:string|null};
type Calculation={period:string;policy:{effective_from:string};blockers:string[];records:{employeeId:string;employeeNumber:string;name:string;calendarDays:number;unpaidLeaveDays:number;confirmedAbsenceDays:number;confirmedPresentDays?:number;confirmedLateDays?:number;confirmedHalfDays?:number;payableDays:number;workedMinutes:number|null;approvedOvertimeMinutes:number;arrearsPayableDays:number;arrearsOvertimeMinutes:number;adjustedPayableDays:number;adjustedOvertimeMinutes:number;evidenceIssues:number}[]};

export function PayrollPolicy({period,snapshotId}:{period:string;snapshotId:string}){
  const {can}=useApp();
  const policies=useData(()=>api<Policy[]>('/payroll/policies'),[]);
  const from=period+'-01';
  const to=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),0)).toISOString().slice(0,10);
  const absences=useData(()=>api<Absence[]>(`/payroll/absences?from=${from}&to=${to}`),[from,to]);
  const calc=useData(()=>snapshotId?api<Calculation>(`/payroll/snapshots/${snapshotId}/calculation`):Promise.resolve(null),[snapshotId]);

  const [policyOpen,setPolicyOpen]=useState(false);
  const [absenceOpen,setAbsenceOpen]=useState(false);
  const [revokeItem,setRevokeItem]=useState<Absence|null>(null);
  const [revokeReason,setRevokeReason]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);

  async function activate(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');setMessage('');setBusy(true);
    try{
      const f=new FormData(e.currentTarget);
      await api('/payroll/policies',{method:'POST',body:JSON.stringify({effectiveFrom:f.get('effectiveFrom'),reason:f.get('reason')})});
      setPolicyOpen(false);
      await policies.reload();if(snapshotId)await calc.reload();
      setMessage('Payroll policy version activated.');
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  async function confirmAbsence(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');setMessage('');setBusy(true);
    try{
      const f=new FormData(e.currentTarget);
      await api('/payroll/absences',{method:'POST',body:JSON.stringify({employeeId:f.get('employeeId'),date:f.get('date'),reason:f.get('reason')})});
      setAbsenceOpen(false);
      await absences.reload();if(snapshotId)await calc.reload();
      setMessage('Unexplained absence confirmed for deduction.');
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  async function revoke(){
    if(!revokeItem||!revokeReason.trim())return;
    setError('');setMessage('');setBusy(true);
    try{
      await api(`/payroll/absences/${revokeItem.id}/revoke`,{method:'POST',body:JSON.stringify({reason:revokeReason.trim()})});
      setRevokeItem(null);setRevokeReason('');
      await absences.reload();if(snapshotId)await calc.reload();
      setMessage('Absence confirmation revoked.');
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  return <div className="stack">
    {error&&!policyOpen&&!absenceOpen&&!revokeItem&&<div className="alert error" role="alert">{error}</div>}
    {message&&<div className="alert" role="status">{message}</div>}

    <div className="grid g-2">
      <Panel
        title="2B. Payroll calculation policy"
        sub="Calendar-day payable formula must have an active policy effective on or before the payroll month."
        actions={can('payroll.close')&&<button className="button sm" onClick={()=>{setError('');setPolicyOpen(true)}}><Plus size={13}/>Add policy version</button>}
      >
        <div className="panel-body">
          {policies.loading?<Loading/>:policies.error?<ErrorState error={policies.error} retry={policies.reload}/>:(policies.data||[]).length===0?
            <div className="alert warn">No payroll policy version configured yet. Add one effective {from} before calculating.</div>:
            <ul className="plain-list">{(policies.data||[]).map(p=><li key={p.id}><span><ShieldCheck size={14} className="tone-ok" style={{verticalAlign:'middle',marginRight:6}}/><strong>Effective {p.effective_from}</strong></span><span className="muted">{p.reason}</span></li>)}</ul>}
        </div>
      </Panel>

      <Panel
        title={`2C. Confirmed absences (${period})`}
        sub="Only completed shifts with no punch, leave, or holiday can be confirmed as LOP absences."
        actions={can('payroll.close')&&<button className="button sm primary" onClick={()=>{setError('');setAbsenceOpen(true)}}><Plus size={13}/>Confirm absence</button>}
      >
        {absences.loading?<Loading/>:absences.error?<ErrorState error={absences.error} retry={absences.reload}/>:
          <DataGrid label="Confirmed absences" rows={absences.data||[]} rowKey={x=>x.id} empty="No confirmed absences for this month." columns={[
            {id:'employee',label:'Employee',render:x=><strong>{x.display_name}</strong>},
            {id:'date',label:'Date',render:x=><span className="mono">{x.absence_date}</span>},
            {id:'status',label:'Status',render:x=><Pill tone={x.revoked_at?'neutral':'warn'}>{x.revoked_at?'Revoked':'Confirmed'}</Pill>},
            {id:'action',label:'',render:x=>can('payroll.close')&&!x.revoked_at?<button className="button sm" onClick={()=>{setError('');setRevokeReason('');setRevokeItem(x)}}>Revoke</button>:'—'}
          ]}/>}
      </Panel>
    </div>

    {snapshotId&&<Panel
      title="2D. Live calculation check"
      sub="Preview how the selected snapshot calculates payable days and whether any blockers remain."
      actions={<button className="button sm" onClick={()=>void calc.reload()}><RefreshCw size={13}/>Re-run check</button>}
    >
      {calc.loading?<Loading/>:calc.error?<ErrorState error={calc.error} retry={calc.reload}/>:calc.data&&<>
        {calc.data.blockers.length>0&&<div className="panel-body" style={{paddingBottom:0}}>
          <div className="alert warn"><AlertTriangle size={15}/><div><strong>{sealBlockers(calc.data.blockers).length ? 'Resolve payroll issues before sealing' : 'Manual roster review required'}</strong><ul style={{margin:'4px 0 0',paddingLeft:18}}>{calc.data.blockers.map(b=><li key={b}>{b===rosterReview?'Verify the roster and confirm completeness at final sign-off.':b}</li>)}</ul></div></div>
        </div>}
        <DataGrid label="Calculated attendance preview" rows={calc.data.records} rowKey={x=>x.employeeId} empty="No employees in this period." columns={[
          {id:'employee',label:'Employee',render:x=><><strong>{x.name}</strong><small className="mono">{x.employeeNumber}</small></>},
          {id:'calendar',label:'Cal. days',render:x=><span className="mono">{x.calendarDays}</span>},
          {id:'unpaid',label:'Unpaid leave',render:x=><span className="mono">{x.unpaidLeaveDays}</span>},
          {id:'absence',label:'Absences',render:x=><span className="mono">{x.confirmedAbsenceDays}</span>},
          {id:'confirmed',label:'Confirmed P / Late / Half',render:x=><span className="mono">{x.confirmedPresentDays??'—'} / {x.confirmedLateDays??'—'} / {x.confirmedHalfDays??'—'}</span>},
          {id:'payable',label:'Payable',render:x=><strong className="mono">{x.adjustedPayableDays}</strong>},
          {id:'ot',label:'OT (min)',render:x=><span className="mono">{x.adjustedOvertimeMinutes}</span>},
          {id:'issues',label:'Issues',render:x=>x.evidenceIssues?<Pill tone="warn">{x.evidenceIssues}</Pill>:<Pill tone="ok">0</Pill>}
        ]}/>
      </>}
    </Panel>}

    <Dialog
      open={policyOpen}
      onClose={()=>setPolicyOpen(false)}
      title="Add payroll policy version"
      sub="Activates calendar-day payable calculation from the chosen effective date."
      footer={<>
        <button type="button" className="button" onClick={()=>setPolicyOpen(false)}>Cancel</button>
        <button className="button primary" form="pay-policy-form" disabled={busy}>{busy?'Saving…':'Save policy'}</button>
      </>}
    >
      <form id="pay-policy-form" onSubmit={activate}>
        <div className="form-section" style={{marginBottom:0}}>
          <h4>Policy version &amp; effective date</h4>
          <label>Effective from<input type="date" name="effectiveFrom" defaultValue={from} required/></label>
          <label>Reason<input name="reason" maxLength={500} required placeholder="e.g. Standard monthly payroll policy"/></label>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
    </Dialog>

    <Dialog
      open={absenceOpen}
      onClose={()=>setAbsenceOpen(false)}
      title="Confirm absence"
      sub="Deducts 1 day from payable days. Requires a completed shift with no punch, leave, or holiday."
      footer={<>
        <button type="button" className="button" onClick={()=>setAbsenceOpen(false)}>Cancel</button>
        <button className="button primary" form="confirm-abs-form" disabled={busy}>{busy?'Confirming…':'Confirm absence'}</button>
      </>}
    >
      <form id="confirm-abs-form" onSubmit={confirmAbsence}>
        <div className="form-section" style={{marginBottom:0}}>
          <h4>Employee &amp; shift date</h4>
          <div className="sub-grid-2">
            <div><span>Employee</span><EmployeeOptionSelect name="employeeId"/></div>
            <label>Shift date<input name="date" type="date" min={from} max={to} required/></label>
          </div>
          <label>Reason<input name="reason" maxLength={500} required placeholder="Uninformed absence verified with manager"/></label>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
    </Dialog>

    <Dialog open={!!revokeItem} onClose={()=>setRevokeItem(null)} title="Revoke confirmed absence" sub={revokeItem?`${revokeItem.display_name} · ${revokeItem.absence_date}`:''} footer={<><button type="button" className="button" onClick={()=>setRevokeItem(null)}>Cancel</button><button type="button" className="button primary" disabled={busy||!revokeReason.trim()} onClick={()=>void revoke()}>{busy?'Revoking…':'Revoke absence'}</button></>}>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Revocation justification</h4>
        <label>Reason for revocation<textarea value={revokeReason} onChange={e=>setRevokeReason(e.target.value)} required maxLength={500} placeholder="Late leave approved or punch verified"/></label>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </div>;
}
