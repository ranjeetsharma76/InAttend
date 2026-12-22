import {Check,Clock3,Pencil,Plus,ShieldCheck,X} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {hm} from '../lib/time';
import {EditPolicyModal,PolicySettingsFields,punchModeLabel,type AttendancePolicyRow,type PunchMode} from './attendance/PolicySettingsFields';
import type {Roster} from './Rosters';

type Policy=AttendancePolicyRow;
type OT={id:string;shift_date:string;display_name?:string;requested_minutes:number;pay_multiplier:number|string|null;reason:string;status:string;decision_reason:string|null};
type Reviews={exceptions:string[];reviews:{id:string;disposition:string;reason:string;created_at:string;current:boolean}[]};

export function ExceptionReview({roster,onClose}:{roster:Roster|null;onClose:()=>void}){
  const data=useData(()=>roster?api<Reviews>(`/attendance/rosters/${roster.id}/reviews`):Promise.resolve(null),[roster?.id]);
  const [reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function save(disposition:string){
    if(!roster)return;setBusy(true);setError('');
    try{await api(`/attendance/rosters/${roster.id}/reviews`,{method:'POST',body:JSON.stringify({disposition,reason})});setReason('');await data.reload()}
    catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }
  return <Dialog open={!!roster} onClose={onClose} title="Review attendance exception" sub={roster?`Shift ${roster.date} · Reviews preserve original punch evidence.`:''} footer={<>
    <button className="button" onClick={onClose}>Close</button>
    <button className="button" disabled={busy||!reason.trim()||!data.data?.exceptions.length} onClick={()=>void save('Correction required')}>Correction required</button>
    <button className="button primary" disabled={busy||!reason.trim()||!data.data?.exceptions.length} onClick={()=>void save('Reviewed')}>Mark reviewed</button>
  </>}>
    {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:<>
      <div className="info-strip" style={{marginBottom:12}}><strong>Detected issues:</strong> {data.data?.exceptions.join(', ')||'No punch exceptions.'}</div>
      <label>Review reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="Explain your verification or required action"/></label>
      {!!data.data?.reviews.length&&<ul className="timeline" style={{marginTop:10}}>{data.data.reviews.map(r=><li key={r.id}><b>{r.disposition}</b><small>{r.reason} · {r.current?'Current evidence':'Evidence changed'}</small></li>)}</ul>}
    </>}
    {error&&<div className="alert error" role="alert">{error}</div>}
  </Dialog>;
}

export function AttendancePolicies(){
  const earliestStart=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const list=useData(()=>api<Policy[]>('/attendance/policies'),[]);
  const [open,setOpen]=useState(false),[editing,setEditing]=useState<Policy|null>(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [punchMode,setPunchMode]=useState<PunchMode>('FIRST_LAST');
  const [autoBreakMinutes,setAutoBreakMinutes]=useState(0);
  const [breakThresholdMinutes,setBreakThresholdMinutes]=useState(360);
  const [geofenceMaxAccuracyM,setGeofenceMaxAccuracyM]=useState(100);

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const f=e.currentTarget,d=new FormData(f);
    setError('');setMessage('');setBusy(true);
    try{
      await api('/attendance/policies',{method:'POST',body:JSON.stringify({
        effectiveFrom:d.get('effectiveFrom'),
        maxOvertimeMinutes:Number(d.get('minutes')),
        punchMode,
        autoBreakMinutes,
        breakThresholdMinutes,
        geofenceMaxAccuracyM,
        reason:d.get('reason'),
      })});
      f.reset();setOpen(false);setMessage('Effective-dated attendance policy added.');await list.reload();
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  return <>
    {message&&<div className="alert" role="status">{message}</div>}
    {error&&!open&&<div className="alert error" role="alert">{error}</div>}
    <Panel
      title="Daily attendance & overtime policies"
      sub="Configure floor punch modes, auto-break thresholds, GPS accuracy limits, and overtime caps. Policies are effective-dated."
      actions={<button className="button primary sm" onClick={()=>{setError('');setOpen(true)}}><Plus size={14}/>Add policy version</button>}
    >
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:(list.data||[]).length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><ShieldCheck size={18}/></div>
          <h3>No attendance policy configured</h3>
          <p>Set an effective-dated punch mode, break deduction rule, and daily overtime limit.</p>
          <button className="button primary sm" onClick={()=>setOpen(true)}><Plus size={14}/>Add policy version</button>
        </div>:
        <DataGrid label="Attendance policies" rows={list.data||[]} rowKey={p=>p.id} empty="No policy configured." columns={[
          {id:'date',label:'Effective from',render:p=><strong className="mono">{p.effective_from}</strong>},
          {id:'mode',label:'Punch mode',render:p=><Pill tone="info">{punchModeLabel(p.punch_mode)}</Pill>},
          {id:'brk',label:'Auto break',render:p=><span className="mono tabular-nums">{Number(p.auto_break_minutes||0)}m &ge; {Number(p.break_threshold_minutes||360)}m</span>},
          {id:'gps',label:'Max GPS acc',render:p=><span className="mono tabular-nums">{Number(p.geofence_max_accuracy_m||100)}m</span>},
          {id:'limit',label:'Max daily OT',render:p=><span className="mono">{hm(p.max_overtime_minutes)} ({p.max_overtime_minutes}m)</span>},
          {id:'reason',label:'Policy note',render:p=>p.reason},
          {id:'act',label:'',render:p=><button type="button" className="button sm" onClick={()=>setEditing(p)}><Pencil size={12}/>Edit</button>}
        ]}/>}
    </Panel>

    <Dialog open={open} onClose={()=>setOpen(false)} title="Add attendance & overtime policy" sub="Applies from the chosen effective date forward. Prior policy versions stay linked to historical periods.">
      <form id="ot-policy-form" onSubmit={submit}>
        <div className="sub-grid-2">
          <label>Effective from<input type="date" name="effectiveFrom" min={earliestStart} defaultValue={earliestStart} required/><small>Choose a date at least two calendar days ahead in UTC.</small></label>
          <label>Daily overtime limit (minutes)<input type="number" name="minutes" min="0" max="720" defaultValue={120} required/></label>
        </div>
        <PolicySettingsFields
          punchMode={punchMode}
          autoBreakMinutes={autoBreakMinutes}
          breakThresholdMinutes={breakThresholdMinutes}
          geofenceMaxAccuracyM={geofenceMaxAccuracyM}
          onChange={p=>{
            if(p.punchMode!==undefined)setPunchMode(p.punchMode);
            if(p.autoBreakMinutes!==undefined)setAutoBreakMinutes(p.autoBreakMinutes);
            if(p.breakThresholdMinutes!==undefined)setBreakThresholdMinutes(p.breakThresholdMinutes);
            if(p.geofenceMaxAccuracyM!==undefined)setGeofenceMaxAccuracyM(p.geofenceMaxAccuracyM);
          }}
        />
        <label style={{marginTop:10}}>Reason / policy reference<input name="reason" maxLength={500} required placeholder="e.g. Standard 2-hour OT cap & 30m lunch deduction for Q4 operations"/></label>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button className="button primary" form="ot-policy-form" disabled={busy}>{busy?'Saving…':'Save policy'}</button>
      </div>
    </Dialog>

    <EditPolicyModal policy={editing} onClose={()=>setEditing(null)} onSaved={async()=>{setMessage('Attendance policy updated.');await list.reload()}}/>
  </>;
}

export function MyOvertime({from,to}:{from:string;to:string}){
  const roster=useData(()=>api<Roster[]>(`/self/rosters?${new URLSearchParams({from,to})}`),[from,to]);
  const list=useData(()=>api<OT[]>('/self/overtime'),[]);
  const [open,setOpen]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const completedRosters=(roster.data||[]).filter(r=>Number.isFinite(Date.parse(r.captureEnd))&&Date.parse(r.captureEnd)<=Date.now()&&r.workedMinutes>0&&!r.exceptions.length);

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const f=e.currentTarget,d=new FormData(f);
    setError('');setMessage('');setBusy(true);
    try{
      await api('/self/overtime',{method:'POST',body:JSON.stringify({rosterId:d.get('roster'),minutes:Number(d.get('minutes')),reason:d.get('reason')})});
      f.reset();setOpen(false);setMessage('Overtime request submitted to your reporting manager.');await list.reload();
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  return <>
    {message&&<div className="alert" role="status">{message}</div>}
    {error&&!open&&<div className="alert error" role="alert">{error}</div>}
    <Panel
      title="Overtime requests"
      sub="Claim extra recorded minutes worked beyond a completed assigned shift. Mutually exclusive with Comp-Off on the same date."
      actions={<button className="button primary sm" disabled={!completedRosters.length} onClick={()=>{setError('');setOpen(true)}}><Plus size={13}/>Request overtime</button>}
    >
      {roster.error&&<ErrorState error={roster.error} retry={roster.reload}/>}
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:(list.data||[]).length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Clock3 size={18}/></div>
          <h3>No overtime requests</h3>
          <p>{completedRosters.length?'Submit extra minutes worked beyond a completed shift for manager approval.':'Completed shifts with paired punches in the selected month will appear here.'}</p>
        </div>:
        <DataGrid label="My overtime requests" rows={list.data||[]} rowKey={r=>r.id} empty="No overtime requests." columns={[
          {id:'date',label:'Shift date',render:r=><strong className="mono">{r.shift_date}</strong>},
          {id:'minutes',label:'Duration',render:r=><span className="mono">{hm(r.requested_minutes)} ({r.requested_minutes}m)</span>},
          {id:'rate',label:'Rate',render:r=>r.pay_multiplier==null?'Legacy rate':`${Number(r.pay_multiplier).toFixed(2)}×`},
          {id:'reason',label:'Reason',render:r=><span style={{whiteSpace:'normal',display:'block',maxWidth:280}}>{r.reason}</span>},
          {id:'status',label:'Status',render:r=><><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</>}
        ]}/>}
    </Panel>

    <Dialog open={open} onClose={()=>setOpen(false)} title="Request overtime" sub="Select a completed shift and enter the extra minutes worked beyond shift end.">
      <form id="my-ot-form" onSubmit={submit}>
        <label>Assigned shift
          <select name="roster" required defaultValue="">
            <option value="" disabled>Select shift</option>
            {completedRosters.map(r=><option key={r.id} value={r.id}>{r.date} · {hm(r.workedMinutes)} recorded</option>)}
          </select>
        </label>
        <label>Overtime minutes<input name="minutes" type="number" min="1" max="720" step="1" defaultValue={60} required/></label>
        <label>Reason<textarea name="reason" required maxLength={500} placeholder="e.g. Production release support after shift"/></label>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button className="button primary" form="my-ot-form" disabled={busy}>{busy?'Submitting…':'Submit overtime'}</button>
      </div>
    </Dialog>
  </>;
}

export function TeamOvertime({onDecided}:{onDecided?:()=>void}){
  const [filter,setFilter]=useState<'Pending'|'Approved'|'Rejected'|'All'>('Pending');
  const [page,setPage]=useState(1);
  const list=useData(()=>api<{items:OT[];total:number;totalPages:number;hasMore:boolean}>(`/team/overtime/paged?page=${page}&pageSize=25&status=${filter}`),[page,filter]);
  const [selected,setSelected]=useState<{ot:OT;decision:'Approved'|'Rejected'}|null>(null);
  const [reason,setReason]=useState(''),[error,setError]=useState(''),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false);

  async function decide(){
    if(!selected||!reason.trim())return;
    setBusy(true);setError('');setMsg('');
    try{
      await api(`/team/overtime/${selected.ot.id}/decision`,{method:'POST',body:JSON.stringify({decision:selected.decision,reason:reason.trim()})});
      setMsg(selected.decision==='Approved'?'Overtime approved and included in payroll handoff.':'Overtime request rejected.');
      setSelected(null);setReason('');
      await list.reload();
      onDecided?.();
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  const rows=list.data?.items||[];

  return <>
    {msg&&<div className="alert" role="status">{msg}</div>}
    {error&&!selected&&<div className="alert error" role="alert">{error}</div>}
    <Panel
      title="Overtime approvals"
      sub="Review extra hours requested by direct reports beyond their assigned shift."
      actions={<div className="seg-filter" role="group" aria-label="Filter overtime status">
        {(['Pending','Approved','Rejected','All'] as const).map(s=><button key={s} type="button" className={filter===s?'active':''} onClick={()=>{setPage(1);setFilter(s)}}>{s}</button>)}
      </div>}
    >
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:rows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Clock3 size={18}/></div>
          <h3>No {filter==='All'?'':filter.toLowerCase()+' '}overtime requests</h3>
          <p>{filter==='Pending'?'No pending overtime claims from your direct reports.':'No matching overtime requests.'}</p>
        </div>:
        <DataGrid label="Team overtime requests" rows={rows} rowKey={r=>r.id} empty="No overtime requests." columns={[
          {id:'employee',label:'Employee',render:r=><strong>{r.display_name}</strong>},
          {id:'date',label:'Shift date',render:r=><span className="mono">{r.shift_date}</span>},
          {id:'minutes',label:'Duration',render:r=><strong className="mono">{hm(r.requested_minutes)}</strong>},
          {id:'rate',label:'Rate',render:r=>r.pay_multiplier==null?'Legacy rate':`${Number(r.pay_multiplier).toFixed(2)}×`},
          {id:'reason',label:'Reason',render:r=><span style={{whiteSpace:'normal',display:'block',maxWidth:280}}>{r.reason}</span>},
          {id:'status',label:'Status',render:r=><><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</>},
          {id:'review',label:'',render:r=>r.status==='Pending'?<span className="inline-actions">
            <button className="button sm primary" onClick={()=>{setError('');setReason('');setSelected({ot:r,decision:'Approved'})}}><Check size={13}/>Approve</button>
            <button className="button sm danger" onClick={()=>{setError('');setReason('');setSelected({ot:r,decision:'Rejected'})}}><X size={13}/>Reject</button>
          </span>:'—'}
        ]}/>}
      {list.data&&<div className="inline-actions"><button className="button sm" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page} of {Math.max(1,list.data.totalPages)} · {list.data.total} requests</span><button className="button sm" disabled={!list.data.hasMore} onClick={()=>setPage(page+1)}>Next</button></div>}
    </Panel>

    <Dialog open={!!selected} onClose={()=>{setSelected(null);setError('');setReason('')}} title={`${selected?.decision==='Approved'?'Approve':'Reject'} overtime`} sub={selected?`${selected.ot.display_name} · ${selected.ot.shift_date} · ${hm(selected.ot.requested_minutes)} · ${selected.ot.pay_multiplier==null?'Legacy rate':`${Number(selected.ot.pay_multiplier).toFixed(2)}×`}`:''} footer={<>
      <button className="button" onClick={()=>setSelected(null)}>Cancel</button>
      <button className={`button ${selected?.decision==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void decide()}>{busy?'Saving…':selected?.decision==='Approved'?'Approve overtime':'Reject'}</button>
    </>}>
      <p className="muted" style={{marginTop:0}}><strong>Employee note:</strong> {selected?.ot.reason}</p>
      <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="Verified shift logs and project need"/></label>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </>;
}
