import {Banknote,Check,Clock3,Plus,X} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {dateTime,ymd} from '../lib/time';
import type {LeaveType} from './Leave';

type CompOffItem={
  id:string;employee_id:string;display_name?:string;employee_number?:string;
  work_date:string;hours_worked:number;credit_days:number;reason:string;
  status:string;expires_at:string;decision_reason:string|null;submitted_at:string;
};

type EncashmentItem={
  id:string;employee_id:string;display_name?:string;employee_number?:string;
  leave_type_id:string;leave_type:string;leave_code:string;days:number;
  period:string|null;reason:string;status:string;decision_reason:string|null;submitted_at:string;
};

export function CompOffPanel({mode}:{mode:'self'|'manager'|'admin'}){
  const {can}=useApp();
  const path=mode==='self'?'/self/comp-off':mode==='manager'?'/team/comp-off':'/leave/comp-off';
  const [page,setPage]=useState(1);
  const rows=useData(async()=>mode==='manager'?api<{items:CompOffItem[];total:number;totalPages:number;hasMore:boolean}>(`${path}/paged?page=${page}&pageSize=25`):{items:await api<CompOffItem[]>(path),total:0,totalPages:1,hasMore:false},[path,page,mode]);
  const [open,setOpen]=useState(false);
  const [decide,setDecide]=useState<{item:CompOffItem;decision:'Approved'|'Rejected'}|null>(null);
  const [reason,setReason]=useState('');
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  async function submitSelf(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      await api('/self/comp-off',{method:'POST',body:JSON.stringify({
        workDate:String(fd.get('workDate')),
        hoursWorked:Number(fd.get('hoursWorked')),
        creditDays:Number(fd.get('creditDays')),
        reason:String(fd.get('reason')||'').trim()
      })});
      setOpen(false);
      setMsg('Compensatory off request submitted for approval.');
      await rows.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitDecision(){
    if(!decide||!reason.trim())return;
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/team/comp-off/${decide.item.id}/decision`,{method:'POST',body:JSON.stringify({decision:decide.decision,reason:reason.trim()})});
      setDecide(null);setReason('');
      setMsg(decide.decision==='Approved'?'Comp-off approved and credited to the employee’s CO leave ledger (90-day expiry).':'Comp-off request rejected.');
      await rows.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const canDecide=mode==='manager'||(mode==='admin'&&can('leave.admin'));

  return <div className="stack">
    {err&&!open&&!decide&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Panel
      title="Compensatory off"
      sub={mode==='self'?'Earn comp-off credits for holiday or weekly-off work. Mutually exclusive with paid overtime on the same shift/date; approved credits expire after 90 days.':'Approving credits the employee’s Compensatory Off (CO) leave balance automatically. Blocked if paid overtime exists for the same shift.'}
      actions={mode==='self'&&<button className="button primary sm" onClick={()=>{setErr('');setOpen(true)}}><Plus size={14}/>Request comp-off</button>}
    >
      {rows.loading?<Loading/>:rows.error?<ErrorState error={rows.error} retry={rows.reload}/>:(rows.data?.items||[]).length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Clock3 size={18}/></div>
          <h3>No comp-off requests</h3>
          <p>{mode==='self'?'Worked on a holiday or weekly off? Submit a comp-off request instead of paid overtime.':'No pending or historical comp-off requests in scope.'}</p>
        </div>:
        <DataGrid label="Comp-off requests" rows={rows.data?.items||[]} rowKey={x=>x.id} empty="No comp-off requests." columns={[
          ...(mode!=='self'?[{id:'emp',label:'Employee',render:(x:CompOffItem)=><><strong>{x.display_name}</strong><small className="mono">{x.employee_number}</small></>}]:[]),
          {id:'date',label:'Work date',render:x=><strong className="mono">{x.work_date}</strong>},
          {id:'hrs',label:'Hours / Credit',render:x=><span className="mono">{x.hours_worked}h → {x.credit_days} d</span>},
          {id:'exp',label:'Expires',render:x=><span className="mono">{x.expires_at}</span>},
          {id:'reason',label:'Reason',render:x=><span style={{whiteSpace:'normal',display:'block',maxWidth:240}}>{x.reason}</span>},
          {id:'status',label:'Status',render:x=><><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</>},
          {id:'sub',label:'Submitted',render:x=><span className="mono">{dateTime(x.submitted_at)}</span>},
          ...(canDecide?[{id:'act',label:'',render:(x:CompOffItem)=>x.status==='Pending'?<span className="inline-actions">
            <button className="button sm primary" onClick={()=>{setErr('');setReason('');setDecide({item:x,decision:'Approved'})}}><Check size={13}/>Approve</button>
            <button className="button sm danger" onClick={()=>{setErr('');setReason('');setDecide({item:x,decision:'Rejected'})}}><X size={13}/>Reject</button>
          </span>:'—'}]:[])
        ]}/>}
      {mode==='manager'&&rows.data&&<div className="inline-actions"><button className="button sm" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page} of {Math.max(1,rows.data.totalPages)} · {rows.data.total} requests</span><button className="button sm" disabled={!rows.data.hasMore} onClick={()=>setPage(page+1)}>Next</button></div>}
    </Panel>

    <Dialog open={open} onClose={()=>setOpen(false)} title="Request compensatory off" sub="Approved comp-off credits 0.5 or 1 day to your CO balance (valid 90 days). Cannot be claimed on a shift that already has overtime.">
      <form id="compoff-form" onSubmit={submitSelf}>
        <div className="sub-grid-3">
          <label>Date worked<input type="date" name="workDate" required max={ymd(new Date())} defaultValue={ymd(new Date())}/></label>
          <label>Hours worked<input type="number" name="hoursWorked" min={2} max={24} step={0.5} required defaultValue={8}/></label>
          <label>Credit requested<select name="creditDays" defaultValue="1"><option value="1">1.0 day (full day)</option><option value="0.5">0.5 day (half day)</option></select></label>
        </div>
        <label>Reason<textarea name="reason" required maxLength={500} placeholder="Worked on weekly off for release deployment"/></label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button className="button primary" form="compoff-form" disabled={busy}>{busy?'Submitting…':'Submit comp-off'}</button>
      </div>
    </Dialog>

    <Dialog open={!!decide} onClose={()=>setDecide(null)} title={`${decide?.decision==='Approved'?'Approve':'Reject'} comp-off`} sub={decide?`${decide.item.display_name||'Employee'} · ${decide.item.work_date} · ${decide.item.credit_days} day(s)`:''} footer={<>
      <button className="button" onClick={()=>setDecide(null)}>Cancel</button>
      <button className={`button ${decide?.decision==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void submitDecision()}>{busy?'Saving…':decide?.decision==='Approved'?'Approve & credit CO':'Reject'}</button>
    </>}>
      <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={500} placeholder="Verified attendance on holiday/off day"/></label>
      {err&&<div className="alert error" role="alert">{err}</div>}
    </Dialog>
  </div>;
}

export function EncashmentPanel({mode}:{mode:'self'|'admin'}){
  const {can}=useApp();
  const path=mode==='self'?'/self/encashment':'/leave/encashment';
  const rows=useData(()=>api<EncashmentItem[]>(path),[path]);
  const types=useData(()=>mode==='self'?api<LeaveType[]>('/leave/types'):Promise.resolve([] as LeaveType[]),[mode]);
  const encashableTypes=(types.data||[]).filter(t=>t.status==='Active'&&Number(t.tracks_balance)&&Number(t.encashable));

  const [open,setOpen]=useState(false);
  const [decide,setDecide]=useState<{item:EncashmentItem;decision:'Approved'|'Rejected'}|null>(null);
  const [reason,setReason]=useState('');
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const thisMonth=new Date().toISOString().slice(0,7);

  async function submitSelf(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      await api('/self/encashment',{method:'POST',body:JSON.stringify({
        leaveTypeId:String(fd.get('leaveTypeId')),
        days:Number(fd.get('days')),
        period:String(fd.get('period')||thisMonth),
        reason:String(fd.get('reason')||'').trim()
      })});
      setOpen(false);
      setMsg('Leave encashment request submitted for HR approval.');
      await rows.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitDecision(){
    if(!decide||!reason.trim())return;
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/leave/encashment/${decide.item.id}/decision`,{method:'POST',body:JSON.stringify({decision:decide.decision,reason:reason.trim()})});
      setDecide(null);setReason('');
      setMsg(decide.decision==='Approved'?'Encashment approved. Leave balance debited and days included in the target payroll period handoff.':'Encashment request rejected.');
      await rows.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  return <div className="stack">
    {err&&!open&&!decide&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Panel
      title="Leave encashment"
      sub={mode==='self'?'Request encashment of eligible tracked leave balances. Approved encashment days flow directly into the target payroll period handoff.':'Review employee leave encashment requests. Approval atomically debits the leave ledger and feeds approved days into Payroll & Closing.'}
      actions={mode==='self'&&<button className="button primary sm" disabled={!encashableTypes.length} onClick={()=>{setErr('');setOpen(true)}}><Plus size={14}/>Request encashment</button>}
    >
      {mode==='self'&&!types.loading&&!encashableTypes.length&&<div className="panel-body"><p className="muted" style={{margin:0}}>No active leave types are currently marked encashable by HR.</p></div>}
      {rows.loading?<Loading/>:rows.error?<ErrorState error={rows.error} retry={rows.reload}/>:(rows.data||[]).length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Banknote size={18}/></div>
          <h3>No encashment requests</h3>
          <p>{mode==='self'?'Submit an encashment request for eligible leave types such as Earned Leave.':'Employee encashment requests will appear here for HR review.'}</p>
        </div>:
        <DataGrid label="Leave encashment requests" rows={rows.data||[]} rowKey={x=>x.id} empty="No encashment requests." columns={[
          ...(mode==='admin'?[{id:'emp',label:'Employee',render:(x:EncashmentItem)=><><strong>{x.display_name}</strong><small className="mono">{x.employee_number}</small></>}]:[]),
          {id:'type',label:'Leave type',render:x=><><strong>{x.leave_type}</strong><small className="mono">{x.leave_code}</small></>},
          {id:'days',label:'Days',render:x=><strong className="mono">{x.days}</strong>},
          {id:'period',label:'Payroll period',render:x=><span className="mono">{x.period||'—'}</span>},
          {id:'reason',label:'Reason',render:x=><span style={{whiteSpace:'normal',display:'block',maxWidth:240}}>{x.reason}</span>},
          {id:'status',label:'Status',render:x=><><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</>},
          ...(mode==='admin'&&can('leave.admin')?[{id:'act',label:'',render:(x:EncashmentItem)=>x.status==='Pending'?<span className="inline-actions">
            <button className="button sm primary" onClick={()=>{setErr('');setReason('');setDecide({item:x,decision:'Approved'})}}><Check size={13}/>Approve</button>
            <button className="button sm danger" onClick={()=>{setErr('');setReason('');setDecide({item:x,decision:'Rejected'})}}><X size={13}/>Reject</button>
          </span>:'—'}]:[])
        ]}/>}
    </Panel>

    <Dialog open={open} onClose={()=>setOpen(false)} title="Request leave encashment" sub="Days are validated against your available balance after pending leave and encashment requests.">
      <form id="encash-form" onSubmit={submitSelf}>
        <label>Encashable leave type
          <select name="leaveTypeId" required>
            {encashableTypes.map(t=><option key={t.id} value={t.id}>{t.name} ({t.code}){t.encashment_max!==null?` · max ${t.encashment_max}d`:''}</option>)}
          </select>
        </label>
        <div className="sub-grid-2">
          <label>Days to encash (0.5 increments)<input type="number" name="days" min={0.5} max={366} step={0.5} required defaultValue={1}/></label>
          <label>Target payroll period<input type="month" name="period" required defaultValue={thisMonth}/></label>
        </div>
        <label>Reason<textarea name="reason" required maxLength={500} placeholder="Annual leave encashment request"/></label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button className="button primary" form="encash-form" disabled={busy}>{busy?'Submitting…':'Submit encashment'}</button>
      </div>
    </Dialog>

    <Dialog open={!!decide} onClose={()=>setDecide(null)} title={`${decide?.decision==='Approved'?'Approve':'Reject'} leave encashment`} sub={decide?`${decide.item.display_name} · ${decide.item.days} day(s) of ${decide.item.leave_type} · Payroll ${decide.item.period||'—'}`:''} footer={<>
      <button className="button" onClick={()=>setDecide(null)}>Cancel</button>
      <button className={`button ${decide?.decision==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void submitDecision()}>{busy?'Saving…':decide?.decision==='Approved'?'Approve & debit balance':'Reject'}</button>
    </>}>
      <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={500} placeholder="Verified balance and payroll handoff period"/></label>
      {err&&<div className="alert error" role="alert">{err}</div>}
    </Dialog>
  </div>;
}
