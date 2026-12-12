import {CalendarPlus} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,PageHeader,Panel,Pill,statusTone,Tabs,useData} from '../components/ui';
import {DecisionDialog,type TeamRequest} from '../dashboards/ManagerDashboard';
import {go} from '../lib/router';
import {dateTime,hm,monthName,pad,shortDate} from '../lib/time';
import {ApplyLeave} from './ApplyLeave';
import {MyLeaveLedger} from './MyLeaveLedger';
import {OptionalHolidays} from './OptionalHolidays';
import {MyRegularization} from './Regularization';
import {MyOvertime} from './AttendancePolicy';

type Request={id:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;submitted_at?:string;leave_type?:string|null};
type Punch={id:string;occurred_at:string;direction:string;source:string;work_mode?:string|null;display_name?:string};

const PunchTable=({rows,team}:{rows:Punch[];team?:boolean})=><DataGrid label={team?'Team punches':'My punches'} rows={rows} rowKey={p=>p.id} empty="No punches recorded." columns={[...(team?[{id:'employee',label:'Employee',render:(p:Punch)=><strong>{p.display_name}</strong>}]:[]),{id:'time',label:'Time (browser time)',render:(p:Punch)=>dateTime(p.occurred_at)},{id:'direction',label:'Direction',render:(p:Punch)=><Pill tone={p.direction==='IN'?'ok':'info'}>{p.direction}</Pill>},{id:'mode',label:'Work mode',render:(p:Punch)=>p.work_mode||'—'},{id:'source',label:'Source',render:(p:Punch)=>p.source}]}/>;

export function MyAttendancePage(){
 const p=useData(()=>api<Punch[]>('/self/punches'),[]),[regularize,setRegularize]=useState(false),[month,setMonth]=useState(()=>{const d=new Date();return {y:d.getFullYear(),m:d.getMonth()}}),last=new Date(month.y,month.m+1,0).getDate(),from=`${month.y}-${pad(month.m+1)}-01`,to=`${month.y}-${pad(month.m+1)}-${pad(last)}`;
 const heat=useData(()=>api<{days:{date:string;workedMinutes:number;punchCount:number;exceptions:string[]}[];unassigned:{date:string}[]}>(`/self/site-days?${new URLSearchParams({from,to})}`),[from,to]);
 return <><PageHeader title="My attendance" tag="Punch logs" sub="Your original punch evidence. Punch in and out from the dashboard." actions={<button className="button" onClick={()=>go('my')}>Back to dashboard</button>}/>
  <Panel title="Attendance heatmap" sub="Recorded evidence grouped by the site assigned on each date." actions={<div className="cal-nav"><button aria-label="Previous month" onClick={()=>setMonth(p=>p.m?{y:p.y,m:p.m-1}:{y:p.y-1,m:11})}>‹</button><span>{monthName(month.y,month.m)}</span><button aria-label="Next month" onClick={()=>setMonth(p=>p.m===11?{y:p.y+1,m:0}:{y:p.y,m:p.m+1})}>›</button></div>}>{heat.loading?<Loading/>:heat.error?<ErrorState error={heat.error} retry={heat.reload}/>:<div className="heat"><table aria-label={`Attendance heatmap ${monthName(month.y,month.m)}`}><thead><tr>{Array.from({length:last},(_,i)=><th key={i}>{i+1}</th>)}</tr></thead><tbody><tr>{Array.from({length:last},(_,i)=>{const date=`${month.y}-${pad(month.m+1)}-${pad(i+1)}`,item=heat.data?.days.find(x=>x.date===date);return <td key={date}><span className={`c ${item?(item.exceptions.length?'d-x':'d-p'):''}`} title={item?`${date} · ${hm(item.workedMinutes)} · ${item.exceptions.join(', ')||'paired'}`:`${date} · no punch evidence`}>{item?'•':'–'}</span></td>})}</tr></tbody></table><div className="legend"><span><i className="d-p"/>Paired punches</span><span><i className="d-x"/>Incomplete punches</span><span>– No evidence</span></div>{!!heat.data?.unassigned.length&&<div className="note">Some dates have no unambiguous site assignment.</div>}</div>}</Panel>
  <Panel title="Punch history" sub="Latest 100 punches">{p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:<PunchTable rows={p.data||[]}/>}</Panel>
  <Panel className="block" title="Missed punches" sub="Requests are reviewed by your reporting manager." actions={<button className="button primary" onClick={()=>setRegularize(true)}>Request missed punch</button>}><div className="panel-body muted">View your request history or submit a correction for review.</div></Panel><MyOvertime from={from} to={to}/><MyRegularization open={regularize} onClose={()=>setRegularize(false)} onChanged={()=>void p.reload()}/></>;
}

export function MyLeavePage({params}:{params:URLSearchParams}){
 const r=useData(()=>api<Request[]>('/self/leave'),[]),[apply,setApply]=useState(false),[msg,setMsg]=useState(''),[err,setErr]=useState(''),[confirm,setConfirm]=useState<Request|null>(null),today=new Date().toISOString().slice(0,10);
 async function cancel(x:Request){setConfirm(null);setErr('');setMsg('');try{await api(`/self/leave/${x.id}/cancel`,{method:'POST'});setMsg(x.status==='Pending'?'Request withdrawn.':'Leave cancelled and days returned to your balance.');await r.reload()}catch(e){setErr((e as Error).message)}}
 const section=(['requests','holidays','ledger'].includes(params.get('section')||'')?params.get('section'):'requests') as 'requests'|'holidays'|'ledger';
 return <><PageHeader title="My leave" tag="Leave" sub="Requests, optional holidays and balance activity." actions={<button className="button primary" onClick={()=>setApply(true)}><CalendarPlus size={15}/>Apply leave</button>}/>
  {msg&&<div className="alert" role="status">{msg}</div>}{err&&<div className="alert error" role="alert">{err}</div>}
  <Tabs label="Leave sections" value={section} onChange={v=>go('my','leave',v==='requests'?undefined:{section:v},true)} items={[{id:'requests',label:'My requests'},{id:'holidays',label:'Optional holidays'},{id:'ledger',label:'Balance ledger'}]}/>
  {section==='requests'&&<Panel title="My requests">{r.loading?<Loading/>:r.error?<ErrorState error={r.error} retry={r.reload}/>:<div className="table-scroll" role="region" aria-label="My leave requests" tabIndex={0}><table><thead><tr><th>Type</th><th>Period</th><th>Days</th><th>Reason</th><th>Status</th><th>Submitted</th><th/></tr></thead><tbody>{(r.data||[]).map(x=><tr key={x.id}><td>{x.leave_type||'—'}</td><td className="mono">{shortDate(x.start_date)} – {shortDate(x.end_date)}</td><td className="mono">{x.leave_days}</td><td style={{whiteSpace:'normal',maxWidth:320}}>{x.reason}</td><td><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</td><td className="mono">{dateTime(x.submitted_at)}</td><td>{x.status==='Pending'&&<button className="button sm" onClick={()=>setConfirm(x)}>Withdraw</button>}{x.status==='Approved'&&x.start_date>today&&<button className="button sm danger" onClick={()=>setConfirm(x)}>Cancel</button>}</td></tr>)}{!r.data?.length&&<tr><td colSpan={7} className="empty">No requests.</td></tr>}</tbody></table></div>}</Panel>}
  {section==='holidays'&&<OptionalHolidays mode="self"/>}
  {section==='ledger'&&<MyLeaveLedger/>}
  <ApplyLeave open={apply} onClose={()=>setApply(false)} onDone={()=>{setMsg('Request submitted.');void r.reload()}}/>
  <Dialog open={!!confirm} onClose={()=>setConfirm(null)} title={confirm?.status==='Pending'?'Withdraw leave request?':'Cancel approved leave?'} sub={confirm?`${confirm.leave_type||'Leave'} · ${shortDate(confirm.start_date)} – ${shortDate(confirm.end_date)} · ${confirm.leave_days} day(s)`:''} footer={<><button className="button" onClick={()=>setConfirm(null)}>Keep it</button><button className="button danger" onClick={()=>confirm&&void cancel(confirm)}>{confirm?.status==='Pending'?'Withdraw':'Cancel leave'}</button></>}><p className="muted" style={{marginTop:0}}>{confirm?.status==='Pending'?'Your manager will no longer see this request.':'Days deducted for this leave are returned to the same leave type. The request stays in your history.'}</p></Dialog></>;
}

export function AccountPage({onLogout}:{onLogout:()=>void}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function password(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError('');try{await api('/password/change',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))});onLogout()}catch(err){setError((err as Error).message);setBusy(false)}}
 return <><PageHeader title="My account" sub="Sign-in security for your InAttend account."/>
  <section className="panel form-panel compact-form"><div className="panel-head"><div><h2>Change password</h2><p>Changing it signs you out of all sessions.</p></div></div><form onSubmit={password}><label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required/></label><label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={12} required/></label><p>Use 12 or more characters with uppercase, lowercase, a number and a special character.</p>{error&&<div className="alert error" role="alert">{error}</div>}<button className="button primary" disabled={busy}>Change password</button></form></section></>;
}

export function ApprovalsPage(){
 const r=useData(()=>api<TeamRequest[]>('/team/leave'),[]),[review,setReview]=useState<TeamRequest|null>(null),[msg,setMsg]=useState('');
 const pending=(r.data||[]).filter(x=>x.status==='Pending');
 return <><PageHeader title="Approvals" tag={`${pending.length} pending`} sub="Leave and optional-holiday requests from your direct reports."/>
  {msg&&<div className="alert" role="status">{msg}</div>}
  <Panel title="Leave requests" sub="Requests follow the current reporting line">{r.loading?<Loading/>:r.error?<ErrorState error={r.error} retry={r.reload}/>:<div className="table-scroll" role="region" aria-label="Team leave requests" tabIndex={0}><table><thead><tr><th>Employee</th><th>Period</th><th>Days</th><th>Reason</th><th>Status</th><th/></tr></thead><tbody>{(r.data||[]).map(x=><tr key={x.id}><td><strong>{x.display_name}</strong></td><td className="mono">{shortDate(x.start_date)} – {shortDate(x.end_date)}</td><td className="mono">{x.leave_days}</td><td style={{whiteSpace:'normal',maxWidth:260}}>{x.reason}</td><td><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</td><td>{x.status==='Pending'&&<button className="button sm primary" onClick={()=>setReview(x)}>Review</button>}</td></tr>)}{!r.data?.length&&<tr><td colSpan={6} className="empty">No requests.</td></tr>}</tbody></table></div>}</Panel>
  <OptionalHolidays mode="manager"/>
  <DecisionDialog request={review} onClose={()=>setReview(null)} onDone={m=>{setMsg(m);void r.reload()}}/></>;
}

export function TeamPunchesPage(){
 const p=useData(()=>api<Punch[]>('/team/punches'),[]);
 return <><PageHeader title="Team punches" tag="Raw evidence" sub="Latest 100 punches from your direct reports."/>
  <Panel>{p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:<PunchTable rows={p.data||[]} team/>}</Panel></>;
}
