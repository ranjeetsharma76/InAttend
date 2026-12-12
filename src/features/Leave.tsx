import {CalendarPlus,Play,Plus,RotateCcw} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Dialog,ErrorState,Loading,Pager,Panel,Pill,statusTone,Tabs,useData,usePaged} from '../components/ui';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {shortDate} from '../lib/time';
import {LeaveBalances} from './LeaveBalances';
import {OptionalHolidays} from './OptionalHolidays';

type Employee={id:string;display_name:string;employee_number:string};
type Calendar={weeklyOffDays:number[]|null;holidays:{id:string;holiday_date:string;name:string}[]};
type Request={id:string;display_name:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;leave_type:string|null};
export type LeaveType={id:string;code:string;name:string;paid:number;tracks_balance:number;annual_entitlement:number|null;accrual:string;carry_forward_max:number|null;status:string};
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const tabs=['requests','types','balances','accrual','calendar','holidays'] as const;type LeaveTab=typeof tabs[number];
const labels:Record<LeaveTab,string>={requests:'Requests',types:'Leave types',balances:'Balances',accrual:'Accrual & year-end',calendar:'Calendar',holidays:'Optional holidays'};
export const useLeaveTypes=()=>useData(()=>api<LeaveType[]>('/leave/types'),[]);

export function Leave({employees,initialTab='requests'}:{employees:Employee[];initialTab?:string}){
 const {workspace}=useApp(),tab=(tabs as readonly string[]).includes(initialTab)?initialTab as LeaveTab:'requests';
 return <><Tabs label="Leave sections" value={tab} onChange={v=>go(workspace,'leave',v==='requests'?undefined:{section:v},true)} items={tabs.map(id=>({id,label:labels[id]}))}/>
  {tab==='requests'&&<Requests employees={employees}/>}{tab==='types'&&<Types/>}{tab==='balances'&&<LeaveBalances employees={employees}/>}{tab==='accrual'&&<Accrual/>}{tab==='calendar'&&<CalendarSettings/>}{tab==='holidays'&&<OptionalHolidays mode="admin"/>}</>;
}

function Requests({employees}:{employees:Employee[]}){
 const {can,pageSize}=useApp(),r=useData(()=>api<Request[]>('/leave/requests'),[]),types=useLeaveTypes(),cal=useData(()=>api<Calendar>('/leave/calendar'),[]);
 const [status,setStatus]=useState('Pending'),[open,setOpen]=useState<{kind:'decide'|'cancel'|'new';req?:Request}|null>(null),[reason,setReason]=useState(''),[err,setErr]=useState(''),[msg,setMsg]=useState('');
 const rows=(r.data||[]).filter(x=>status==='All'||x.status===status),pg=usePaged(rows,pageSize),active=(types.data||[]).filter(t=>t.status==='Active');
 async function act(fn:()=>Promise<unknown>,done:string){setErr('');try{await fn();setOpen(null);setReason('');setMsg(done);await r.reload()}catch(e){setErr((e as Error).message)}}
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const body=Object.fromEntries([...new FormData(e.currentTarget)].filter(([,v])=>v!==''));void act(()=>api('/leave/requests',{method:'POST',body:JSON.stringify(body)}),'Leave request submitted. Another administrator must decide it.')}
 return <>
  {msg&&<div className="alert" role="status">{msg}</div>}
  <Panel title="Requests and decisions" sub="Employee requests are decided by their manager. Requests submitted here by an administrator must be decided by a different administrator." actions={can('leave.admin')&&<button className="button primary" disabled={cal.data?.weeklyOffDays===null} onClick={()=>setOpen({kind:'new'})}><CalendarPlus size={14}/>Request on behalf</button>}>
   <div className="toolbar"><select value={status} onChange={e=>setStatus(e.target.value)} style={{width:'auto'}} aria-label="Status">{['Pending','Approved','Rejected','Cancelled','Withdrawn','All'].map(s=><option key={s}>{s}</option>)}</select><span className="count">{rows.length} request(s)</span>{cal.data?.weeklyOffDays===null&&<span className="pill bad">Weekly offs not configured</span>}</div>
   {r.loading?<Loading/>:r.error?<ErrorState error={r.error} retry={r.reload}/>:<div className="table-scroll"><table><thead><tr><th>Employee</th><th>Type</th><th>Period</th><th>Days</th><th>Reason</th><th>Status</th><th/></tr></thead><tbody>{pg.list.map(x=><tr key={x.id}><td><strong>{x.display_name}</strong></td><td>{x.leave_type||<span className="muted">Untyped</span>}</td><td className="mono">{shortDate(x.start_date)} – {shortDate(x.end_date)}</td><td className="mono">{x.leave_days}</td><td style={{whiteSpace:'normal',maxWidth:260}}>{x.reason}</td><td><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</td><td>{can('leave.admin')&&x.status==='Pending'&&<button className="button sm primary" onClick={()=>setOpen({kind:'decide',req:x})}>Decide</button>}{can('leave.admin')&&x.status==='Approved'&&<button className="button sm danger" onClick={()=>setOpen({kind:'cancel',req:x})}>Cancel</button>}</td></tr>)}{!rows.length&&<tr><td colSpan={7} className="empty">No {status==='All'?'':status.toLowerCase()} requests.</td></tr>}</tbody></table></div>}
   <Pager p={pg}/>
  </Panel>
  <Dialog open={open?.kind==='decide'||open?.kind==='cancel'} onClose={()=>{setOpen(null);setErr('')}} title={open?.kind==='cancel'?'Cancel approved leave':'Decide leave request'} sub={open?.req?`${open.req.display_name} · ${open.req.leave_type||'Untyped'} · ${shortDate(open.req.start_date)} – ${shortDate(open.req.end_date)} · ${open.req.leave_days} day(s)`:''} footer={open?.kind==='cancel'?<><button className="button" onClick={()=>setOpen(null)}>Close</button><button className="button danger" disabled={!reason.trim()} onClick={()=>void act(()=>api(`/leave/requests/${open!.req!.id}/cancel`,{method:'POST',body:JSON.stringify({reason})}),'Leave cancelled and any deducted days returned.')}>Cancel leave</button></>:<><button className="button" onClick={()=>setOpen(null)}>Close</button><button className="button danger" disabled={!reason.trim()} onClick={()=>void act(()=>api(`/leave/requests/${open!.req!.id}/decision`,{method:'POST',body:JSON.stringify({decision:'Rejected',reason})}),'Request rejected.')}>Reject</button><button className="button primary" disabled={!reason.trim()} onClick={()=>void act(()=>api(`/leave/requests/${open!.req!.id}/decision`,{method:'POST',body:JSON.stringify({decision:'Approved',reason})}),'Request approved.')}>Approve</button></>}>
   {open?.req&&<p className="muted" style={{fontSize:12,marginTop:0}}>{open.req.reason}</p>}
   <label>{open?.kind==='cancel'?'Cancellation reason':'Decision reason'}<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>
   {open?.kind==='cancel'&&<p className="muted" style={{fontSize:12}}>Days deducted at approval are credited back to the same leave type. The original request and decision stay in history.</p>}
   {err&&<div className="alert error" role="alert">{err}</div>}
  </Dialog>
  <Dialog open={open?.kind==='new'} onClose={()=>{setOpen(null);setErr('')}} title="Request leave on behalf of an employee" sub="Weekly offs and holidays are excluded. A different administrator decides.">
   <form id="admin-leave" onSubmit={submit}><label>Employee<select name="employeeId" required defaultValue=""><option value="" disabled>Select employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.display_name} · {e.employee_number}</option>)}</select></label>
    {active.length>0&&<label>Leave type<select name="leaveTypeId" required defaultValue=""><option value="" disabled>Select leave type</option>{active.map(t=><option key={t.id} value={t.id}>{t.name}{Number(t.paid)?'':' (unpaid)'}</option>)}</select></label>}
    <div className="grid g-2"><label>From<input type="date" name="from" required/></label><label>To<input type="date" name="to" required/></label></div><label>Reason<input name="reason" maxLength={500} required/></label>{err&&<div className="alert error" role="alert">{err}</div>}</form>
   <div className="dlg-foot" style={{padding:'4px 0 16px'}}><button className="button" onClick={()=>setOpen(null)}>Cancel</button><button className="button primary" form="admin-leave">Submit request</button></div>
  </Dialog>
 </>;
}

function Types(){
 const {can}=useApp(),t=useLeaveTypes(),[add,setAdd]=useState(false),[edit,setEdit]=useState<LeaveType|null>(null),[err,setErr]=useState(''),[tracks,setTracks]=useState(true),[accrual,setAccrual]=useState('none');
 const num=(v:FormDataEntryValue|null)=>v===null||v===''?null:Number(v);
 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);setErr('');try{
  if(edit)await api(`/leave/types/${edit.id}`,{method:'PATCH',body:JSON.stringify({name:f.get('name'),annualEntitlement:num(f.get('annualEntitlement')),accrual:f.get('accrual')||'none',carryForwardMax:num(f.get('carryForwardMax'))})});
  else await api('/leave/types',{method:'POST',body:JSON.stringify({code:f.get('code'),name:f.get('name'),paid:f.get('paid')==='on',tracksBalance:tracks,annualEntitlement:num(f.get('annualEntitlement')),accrual:f.get('accrual')||'none',carryForwardMax:num(f.get('carryForwardMax'))})});
  setAdd(false);setEdit(null);await t.reload()}catch(x){setErr((x as Error).message)}}
 async function toggle(x:LeaveType){setErr('');try{await api(`/leave/types/${x.id}`,{method:'PATCH',body:JSON.stringify({status:x.status==='Active'?'Inactive':'Active'})});await t.reload()}catch(e){setErr((e as Error).message)}}
 const form=add||!!edit,cur=edit;
 return <>{err&&!form&&<div className="alert error" role="alert">{err}</div>}
  <Panel title="Leave types" sub="Paid or unpaid, tracked or untracked. Tracked types need a balance before leave is requested." actions={can('leave.admin')&&<button className="button primary" onClick={()=>{setTracks(true);setAccrual('none');setAdd(true)}}><Plus size={14}/>Add leave type</button>}>
   {t.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Code</th><th>Name</th><th>Paid</th><th>Balance</th><th>Annual entitlement</th><th>Accrual</th><th>Carry forward limit</th><th>Status</th><th/></tr></thead><tbody>{(t.data||[]).map(x=><tr key={x.id}><td><span className="code">{x.code}</span></td><td><strong>{x.name}</strong>{x.code==='GEN'&&<small>Migrated single pool</small>}</td><td>{Number(x.paid)?'Paid':'Unpaid'}</td><td>{Number(x.tracks_balance)?'Tracked':'Not tracked'}</td><td className="mono">{x.annual_entitlement??'—'}</td><td>{x.accrual==='none'?'—':x.accrual==='monthly'?'Monthly':'Yearly (January)'}</td><td className="mono">{x.carry_forward_max===null?(Number(x.tracks_balance)?'No limit':'—'):x.carry_forward_max}</td><td><Pill tone={x.status==='Active'?'ok':'neutral'}>{x.status}</Pill></td><td>{can('leave.admin')&&<><button className="button sm" onClick={()=>{setAccrual(x.accrual);setEdit(x)}}>Edit</button> <button className="button sm" onClick={()=>void toggle(x)}>{x.status==='Active'?'Deactivate':'Activate'}</button></>}</td></tr>)}{!t.data?.length&&<tr><td colSpan={9} className="empty">No leave types yet. Without types, requests are recorded without balances (simple mode).</td></tr>}</tbody></table></div>}
  </Panel>
  <Dialog open={form} onClose={()=>{setAdd(false);setEdit(null);setErr('')}} title={cur?`Edit ${cur.name}`:'Add leave type'} sub={cur?'Paid and balance tracking cannot change after creation, so history stays consistent.':'Examples: Earned leave (tracked, monthly accrual), Sick leave (tracked, yearly), Loss of pay (unpaid, untracked).'}>
   <form id="leave-type" onSubmit={save}>
    {!cur&&<div className="grid g-2"><label>Code<input name="code" required maxLength={16}/></label><label>Name<input name="name" required maxLength={100}/></label></div>}
    {cur&&<label>Name<input name="name" defaultValue={cur.name} required maxLength={100}/></label>}
    {!cur&&<div style={{display:'flex',gap:18,margin:'0 0 12px'}}><label style={{display:'flex',gap:8,alignItems:'center',margin:0}}><input type="checkbox" name="paid" defaultChecked/>Paid leave</label><label style={{display:'flex',gap:8,alignItems:'center',margin:0}}><input type="checkbox" checked={tracks} onChange={e=>{setTracks(e.target.checked);if(!e.target.checked)setAccrual('none')}}/>Track a balance</label></div>}
    {(cur?Number(cur.tracks_balance):tracks)?<div className="grid g-3"><label>Annual entitlement (days)<input name="annualEntitlement" type="number" step="0.5" min="0" max="366" defaultValue={cur?.annual_entitlement??''}/></label><label>Accrual<select name="accrual" value={accrual} onChange={e=>setAccrual(e.target.value)}><option value="none">Manual credits only</option><option value="monthly">Monthly (1/12 each month)</option><option value="yearly">Yearly (full amount in January)</option></select></label><label>Carry forward limit<input name="carryForwardMax" type="number" step="0.5" min="0" max="366" placeholder="No limit" defaultValue={cur?.carry_forward_max??''}/></label></div>:<p className="muted" style={{fontSize:12}}>Untracked types record leave without a balance (for example Loss of pay).</p>}
    {err&&<div className="alert error" role="alert">{err}</div>}
   </form>
   <div className="dlg-foot" style={{padding:'4px 0 16px'}}><button className="button" onClick={()=>{setAdd(false);setEdit(null)}}>Cancel</button><button className="button primary" form="leave-type">Save</button></div>
  </Dialog></>;
}

type AccrualStatus={id:string;name:string;code:string;accrual:string;annual_entitlement:number;last_period:string|null;entries:number};
type YearEndRow={employee:string;type:string;balance:number;carryForward:number;lapse:number;processed:boolean};
function Accrual(){
 const {can}=useApp(),s=useData(()=>api<AccrualStatus[]>('/leave/accrual/status'),[]),now=new Date(),thisMonth=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
 const [month,setMonth]=useState(thisMonth),[year,setYear]=useState(now.getFullYear()-1),[out,setOut]=useState(''),[err,setErr]=useState(''),[preview,setPreview]=useState<YearEndRow[]|null>(null),[busy,setBusy]=useState(false);
 async function run(){setBusy(true);setErr('');setOut('');try{const r=await api<{credited:number;skipped:number;byType:{type:string;amount?:number;credited:number;skipped:number;note?:string}[]}>('/leave/accrual/run',{method:'POST',body:JSON.stringify({month})});setOut(`${month}: credited ${r.credited}, already done ${r.skipped}. `+r.byType.map(b=>`${b.type}: ${b.note||`${b.credited} × ${b.amount} day(s)`}`).join(' · '));await s.reload()}catch(e){setErr((e as Error).message)}finally{setBusy(false)}}
 async function prev(){setErr('');try{setPreview((await api<{rows:YearEndRow[]}>(`/leave/year-end/preview?year=${year}`)).rows)}catch(e){setErr((e as Error).message)}}
 async function process(){setBusy(true);setErr('');try{setPreview((await api<{rows:YearEndRow[]}>('/leave/year-end',{method:'POST',body:JSON.stringify({year})})).rows);setOut(`Year-end ${year} processed.`)}catch(e){setErr((e as Error).message)}finally{setBusy(false)}}
 return <>{err&&<div className="alert error" role="alert">{err}</div>}{out&&<div className="alert" role="status">{out}</div>}
  <div className="grid g-2">
   <Panel title="Accrual" sub="Credits accruing leave types to everyone employed during the month. Safe to run again; already-credited employees are skipped." actions={can('leave.admin')&&<div style={{display:'flex',gap:6}}><input type="month" value={month} max={thisMonth} onChange={e=>setMonth(e.target.value)} style={{width:150}} aria-label="Accrual month"/><button className="button primary" disabled={busy||!month} onClick={()=>void run()}><Play size={14}/>Run</button></div>}>
    {s.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Leave type</th><th>Accrual</th><th>Entitlement</th><th>Last credited</th></tr></thead><tbody>{(s.data||[]).map(x=><tr key={x.id}><td><strong>{x.name}</strong></td><td>{x.accrual}</td><td className="mono">{x.annual_entitlement}</td><td className="mono">{x.last_period?<>{x.last_period}{x.last_period<thisMonth&&x.accrual==='monthly'&&<> <Pill tone="warn">Behind</Pill></>}</>:<Pill tone="warn">Never</Pill>}</td></tr>)}{!s.data?.length&&<tr><td colSpan={4} className="empty">No accruing leave types. Set monthly or yearly accrual on a tracked type.</td></tr>}</tbody></table></div>}
    <div className="note">Mid-month joiners currently receive the full monthly amount; proration is not implemented yet.</div>
   </Panel>
   <Panel title="Year-end carry forward" sub="On 31 December, balance above each type's carry-forward limit lapses. Types without a limit carry everything forward." actions={<div style={{display:'flex',gap:6}}><input type="number" value={year} min={2000} max={now.getFullYear()-1} onChange={e=>setYear(Number(e.target.value))} style={{width:90}} aria-label="Year"/><button className="button" onClick={()=>void prev()}>Preview</button>{can('leave.admin')&&<button className="button primary" disabled={busy||!preview} onClick={()=>void process()}><RotateCcw size={14}/>Process</button>}</div>}>
    {preview===null?<div className="panel-body muted">Preview the year to see balances that would lapse. Only completed years can be processed, and processing twice has no further effect.</div>:<div className="table-scroll"><table><thead><tr><th>Employee</th><th>Type</th><th>Balance 31 Dec</th><th>Carry forward</th><th>Lapse</th><th>Status</th></tr></thead><tbody>{preview.map((r,i)=><tr key={i}><td>{r.employee}</td><td>{r.type}</td><td className="mono">{r.balance}</td><td className="mono">{r.carryForward}</td><td className="mono tone-bad">{r.lapse}</td><td>{r.processed?<Pill tone="ok">Processed</Pill>:<Pill tone="warn">Pending</Pill>}</td></tr>)}{!preview.length&&<tr><td colSpan={6} className="empty">Nothing lapses for {year}.</td></tr>}</tbody></table></div>}
    <div className="note">Leave encashment is not implemented yet.</div>
   </Panel>
  </div></>;
}

function CalendarSettings(){
 const {can}=useApp(),c=useData(()=>api<Calendar>('/leave/calendar'),[]),[days,setDays]=useState<number[]|null>(null),[err,setErr]=useState(''),[msg,setMsg]=useState('');
 const selected=days??c.data?.weeklyOffDays??[];
 async function act(fn:()=>Promise<unknown>,done:string){setErr('');setMsg('');try{await fn();await c.reload();setMsg(done)}catch(e){setErr((e as Error).message)}}
 return <>{err&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
  <div className="two-columns"><section className="panel form-panel"><div className="panel-head"><div><h2>Weekly offs</h2><p>One company-wide schedule for now. Leave days exclude these.</p></div></div><form onSubmit={e=>{e.preventDefault();void act(()=>api('/leave/calendar',{method:'PUT',body:JSON.stringify({weeklyOffDays:selected})}),'Weekly offs saved.')}}><fieldset><legend>Select weekly off days</legend>{weekdays.map((day,i)=><label key={day}><input type="checkbox" disabled={!can('leave.admin')} checked={selected.includes(i)} onChange={e=>setDays(e.target.checked?[...selected,i]:selected.filter(x=>x!==i))}/> {day}</label>)}</fieldset>{can('leave.admin')&&<button className="button primary">Save weekly offs</button>}</form></section>
  <section className="panel form-panel"><div className="panel-head"><div><h2>Mandatory holidays</h2><p>Excluded from leave days.</p></div></div>{can('leave.admin')&&<form onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void act(async()=>{await api('/leave/holidays',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(f)))});f.reset()},'Holiday added.')}}><div className="grid g-2"><label>Date<input type="date" name="date" required/></label><label>Holiday name<input name="name" required maxLength={150}/></label></div><button className="button primary">Add holiday</button></form>}
   <ul className="plain-list">{c.data?.holidays.map(h=><li key={h.id}><span>{h.name}</span><b className="mono tone-violet">{h.holiday_date}</b></li>)}</ul></section></div></>;
}
