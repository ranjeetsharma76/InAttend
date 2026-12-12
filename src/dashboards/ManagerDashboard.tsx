import {CalendarDays,Clock3,ListChecks,Users} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {AllClear,Attention,DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,QuickActions,Refreshed,statusTone,Tabs,useData,type AttentionItem} from '../components/ui';
import {go} from '../lib/router';
import {TeamRegularizations} from '../features/Regularization';
import {TeamOvertime} from '../features/AttendancePolicy';
import type {Roster} from '../features/Rosters';
import {ageDays,dayWindow,fromYmd,hm,monthName,monthWindow,pad,qs,shortDate,time,tz,ymd} from '../lib/time';

type Member={id:string;display_name:string;employee_number:string;siteUnavailable:boolean;timeZone?:string;onApprovedLeave:boolean;punchCount:number;workedMinutes:number;exceptions:string[];firstInAt:string|null;lastPunchAt:string|null;currentlyIn:boolean};
type Overview={teamSize:number;withPunch:number;currentlyIn:number;onApprovedLeave:number;noPunchNoLeave:number;pendingLeave:number;oldestPendingLeaveAt:string|null;pendingHolidays:number;members:Member[]};
type TeamDays={team:{id:string;display_name:string;employee_number:string}[];days:{employee_id:string;date:string;punchCount:number;exceptions:string[];currentlyIn:boolean;workedMinutes:number}[];leave:{employee_id:string;start_date:string;end_date:string;status:string}[]};
export type TeamRequest={id:string;display_name:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;leave_type?:string|null};

const memberStatus=(m:Member)=>m.siteUnavailable?<Pill tone="warn">Site unavailable</Pill>:m.onApprovedLeave?<Pill tone="info">On leave</Pill>:m.currentlyIn?<Pill tone="ok">In</Pill>:m.punchCount?<Pill tone="neutral">Out</Pill>:<Pill tone="warn">No punch yet</Pill>;

export function DecisionDialog({request,onClose,onDone}:{request:TeamRequest|null;onClose:()=>void;onDone:(m:string)=>void}){
 const [reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 // Decision context: requester's balance for the type and overlapping team leave (spec: sufficient decision context).
 const ctx=useData(()=>request?api<{leaveType:string|null;balance:number|null;overlaps:{display_name:string;start_date:string;end_date:string;status:string}[]}>(`/team/leave/${request.id}/context`):Promise.resolve(null),[request?.id]);
 async function decide(decision:'Approved'|'Rejected'){if(!request)return;setBusy(true);setError('');try{await api(`/team/leave/${request.id}/decision`,{method:'POST',body:JSON.stringify({decision,reason})});setReason('');onDone(`Request ${decision.toLowerCase()}.`);onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <Dialog open={!!request} onClose={()=>{setReason('');setError('');onClose()}} title="Review leave request" sub="A decision reason is required and recorded in the audit trail." footer={<><button className="button" onClick={onClose}>Cancel</button><button className="button danger" disabled={busy||!reason.trim()} onClick={()=>void decide('Rejected')}>Reject</button><button className="button primary" disabled={busy||!reason.trim()} onClick={()=>void decide('Approved')}>Approve</button></>}>
  {request&&<><dl className="kv" style={{marginBottom:14}}><dt>Employee</dt><dd>{request.display_name}</dd><dt>Period</dt><dd>{shortDate(request.start_date)} – {shortDate(request.end_date)}</dd><dt>Leave type</dt><dd>{request.leave_type||'Untyped'}</dd><dt>Leave days</dt><dd>{request.leave_days}</dd>{ctx.data?.balance!==null&&ctx.data?.balance!==undefined&&<><dt>Current balance</dt><dd className={ctx.data.balance<request.leave_days?'tone-bad':''}>{ctx.data.balance}</dd></>}<dt>Reason</dt><dd style={{whiteSpace:'normal'}}>{request.reason}</dd></dl>
  {ctx.data&&ctx.data.overlaps.length>0&&<div className="alert warn"><b>Overlapping team leave:</b> {ctx.data.overlaps.map(o=>`${o.display_name} (${shortDate(o.start_date)}–${shortDate(o.end_date)}, ${o.status.toLowerCase()})`).join('; ')}</div>}
  <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required/></label>{error&&<div className="alert error" role="alert">{error}</div>}</>}
 </Dialog>;
}

export function ManagerDashboard({tab,onTab,leaveOn=true}:{tab:'attendance'|'leave';onTab:(t:'attendance'|'leave')=>void;leaveOn?:boolean}){
 const now=new Date(),[ym,setYm]=useState({y:now.getFullYear(),m:now.getMonth()}),[review,setReview]=useState<TeamRequest|null>(null),[msg,setMsg]=useState('');
 const today=dayWindow(),month=monthWindow(ym.y,ym.m);
 const [rosterDate,setRosterDate]=useState(today.date);
 const o=useData(()=>api<Overview>('/team/site-overview'),[today.date]);
 const coverage=useData(()=>api<{date:string;members:{id:string;display_name:string;roster:Roster|null}[]}>(`/team/rosters?${qs({date:rosterDate})}`),[rosterDate]);
 const heat=useData(()=>api<TeamDays>(`/team/site-days?${qs({from:month.fromDate,to:month.toDate})}`),[month.fromDate]);
 const reqs=useData(()=>leaveOn?api<TeamRequest[]>('/team/leave'):Promise.resolve([] as TeamRequest[]),[leaveOn]);
 const pending=(reqs.data||[]).filter(r=>r.status==='Pending');
 const in7=ymd(new Date(now.getFullYear(),now.getMonth(),now.getDate()+7)),in30=ymd(new Date(now.getFullYear(),now.getMonth(),now.getDate()+30));
 const upcoming=(reqs.data||[]).filter(r=>r.status==='Approved'&&r.end_date>=today.date&&r.start_date<=in30).sort((a,b)=>a.start_date.localeCompare(b.start_date));
 const attention:AttentionItem[]=[
  ...(o.data?.pendingLeave?[{id:'pl',text:<><b>{o.data.pendingLeave}</b> leave request{o.data.pendingLeave>1?'s':''} awaiting your decision · oldest {ageDays(o.data.oldestPendingLeaveAt)} day(s)</>,action:'Review',onAction:()=>pending[0]?setReview(pending[0]):go('manager','approvals'),severity:ageDays(o.data.oldestPendingLeaveAt)>2?'bad' as const:'warn' as const}]:[]),
  ...(o.data?.pendingHolidays?[{id:'ph',text:<><b>{o.data.pendingHolidays}</b> optional holiday request{o.data.pendingHolidays>1?'s':''} awaiting decision</>,action:'Open approvals',onAction:()=>go('manager','approvals')}]:[]),
  ...(o.data?.members||[]).filter(m=>m.exceptions.some(x=>x!=='Missing OUT punch')).map(m=>({id:'x'+m.id,text:<>{m.display_name}: {m.exceptions.join(', ')} today</>}))
 ];
 const reload=()=>{void o.reload();void heat.reload();void reqs.reload();void coverage.reload()};

 const heatmap=useMemo(()=>{const map=new Map<string,{cls:string;label:string;title:string}>();const d=heat.data;if(!d)return map;
  for(const l of d.leave){const s=fromYmd(l.start_date),e=fromYmd(l.end_date);for(const x=new Date(s);x<=e;x.setDate(x.getDate()+1))map.set(`${l.employee_id}|${ymd(x)}`,l.status==='Approved'?{cls:'d-l',label:'L',title:'Approved leave'}:{cls:'d-lp',label:'L?',title:'Leave pending'})}
  for(const x of d.days){const today_=x.date===today.date&&x.currentlyIn;map.set(`${x.employee_id}|${x.date}`,today_?{cls:'d-in',label:'IN',title:'Currently in'}:x.exceptions.length?{cls:'d-x',label:'MP',title:x.exceptions.join(', ')}:{cls:'d-p',label:'P',title:`${x.punchCount} punches · ${hm(x.workedMinutes)}`})}
  return map},[heat.data,today.date]);

 return <>
  <div className="greet"><h1>Team overview</h1><span>Direct reports · {o.data?.teamSize??'…'} people <Refreshed at={o.refreshedAt} onRefresh={reload}/></span></div>
  {leaveOn&&<Tabs label="Dashboard view" value={tab} onChange={onTab} items={[{id:'attendance',label:'Attendance',icon:Clock3},{id:'leave',label:'Leave',icon:CalendarDays}]}/>}
  {msg&&<div className="alert" role="status">{msg}</div>}
  {o.error?<Panel><ErrorState error={o.error} retry={o.reload}/></Panel>:tab==='attendance'||!leaveOn?<div className="stack">
   <Kpis label="Team today" items={[
    {label:'Team headcount',value:o.data?.teamSize??'…',sub:'Active direct reports'},
    {label:'Punched today',value:o.data?.withPunch??'…',tone:'ok',sub:'At least one punch'},
    {label:'Currently in',value:o.data?.currentlyIn??'…',tone:'accent',sub:'Last punch is IN'},
    {label:'On leave',value:o.data?.onApprovedLeave??'…',tone:'info',sub:'Approved for today',onClick:()=>onTab('leave')},
    {label:'No punch yet',value:o.data?.noPunchNoLeave??'…',tone:o.data?.noPunchNoLeave?'warn':undefined,sub:'Not absent: no shift assigned',title:'Absent vs not-yet-arrived needs an assigned shift; this only shows no punch and no approved leave.'},
    {label:'Pending approvals',value:o.data?(o.data.pendingLeave+o.data.pendingHolidays):'…',tone:o.data&&(o.data.pendingLeave+o.data.pendingHolidays)?'warn':undefined,sub:'Leave + optional holidays',onClick:()=>go('manager','approvals')}]}/>
   <Attention items={attention} title="Action centre"/>
   <TeamRegularizations/>
   <TeamOvertime/>
   {!attention.length&&!o.loading&&<AllClear text="No pending approvals or team exceptions."/>}
   <div className="grid g-main">
    <Panel title="Team status today" sub="Each employee's site-local day and time">{o.loading?<Loading/>:<DataGrid label="Team status today" rows={o.data?.members||[]} rowKey={m=>m.id} empty="No direct reports are assigned to you." columns={[{id:'employee',label:'Employee',render:m=><><strong>{m.display_name}</strong><small className="mono">{m.employee_number}</small></>},{id:'status',label:'Status',render:m=>memberStatus(m)},{id:'first',label:'First in',render:m=>m.firstInAt&&m.timeZone?new Intl.DateTimeFormat('en-IN',{timeZone:m.timeZone,hour:'2-digit',minute:'2-digit'}).format(new Date(m.firstInAt)):'—'},{id:'latest',label:'Latest',render:m=>m.lastPunchAt&&m.timeZone?new Intl.DateTimeFormat('en-IN',{timeZone:m.timeZone,hour:'2-digit',minute:'2-digit'}).format(new Date(m.lastPunchAt)):'—'},{id:'recorded',label:'Recorded',render:m=>hm(m.workedMinutes)}]}/>}</Panel>
    <div className="stack"><QuickActions items={[{label:'Approvals',icon:ListChecks,onClick:()=>go('manager','approvals')},{label:'Team punches',icon:Clock3,onClick:()=>go('manager','team-attendance')},{label:'My workspace',icon:Users,onClick:()=>go('my')}]}/>
     <Panel title="Assigned shifts" sub="Direct reports · outcomes are provisional" actions={<input type="date" aria-label="Roster date" value={rosterDate} onChange={e=>{if(e.target.value)setRosterDate(e.target.value)}}/>}>{coverage.loading?<Loading/>:coverage.error?<ErrorState error={coverage.error} retry={coverage.reload}/>:<DataGrid label="Assigned team shifts" rows={coverage.data?.members||[]} rowKey={m=>m.id} empty="No direct reports are assigned to you." columns={[{id:'name',label:'Employee',render:m=>m.display_name},{id:'outcome',label:'Roster outcome',render:m=>m.roster?<Pill tone={m.roster.outcome==='Present'?'ok':m.roster.outcome==='Absent'?'bad':'warn'}>{m.roster.outcome}</Pill>:<span className="muted">Not assigned</span>}]}/>}</Panel></div>
   </div>
   <Heatmap data={heat} cells={heatmap} ym={ym} setYm={setYm}/>
  </div>
  :<div className="stack">
   <Kpis label="Team leave" items={[
    {label:'On leave today',value:o.data?.onApprovedLeave??'…',tone:'info'},
    {label:'Pending leave approvals',value:reqs.loading?'…':pending.length,tone:pending.length?'warn':undefined,sub:o.data?.oldestPendingLeaveAt?`Oldest ${ageDays(o.data.oldestPendingLeaveAt)} day(s)`:'None waiting'},
    {label:'Upcoming · 7 days',value:reqs.loading?'…':upcoming.filter(r=>r.start_date<=in7).length,sub:'Approved requests starting'},
    {label:'Upcoming · 30 days',value:reqs.loading?'…':upcoming.length,sub:'Approved requests'},
    {label:'Team balances',value:null,sub:'Not exposed to managers yet'}]}/>
   <Attention items={attention} title="Action centre"/>
   <div className="grid g-main">
    <Panel title="Pending leave approvals" sub="Decide directly from here">{reqs.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Employee</th><th>Type</th><th>Period</th><th>Days</th><th>Reason</th><th/></tr></thead><tbody>{pending.map(r=><tr key={r.id}><td><strong>{r.display_name}</strong></td><td>{r.leave_type||'—'}</td><td className="mono">{shortDate(r.start_date)} – {shortDate(r.end_date)}</td><td className="mono">{r.leave_days}</td><td style={{whiteSpace:'normal',maxWidth:240}}>{r.reason}</td><td><button className="button sm primary" onClick={()=>setReview(r)}>Review</button></td></tr>)}{!pending.length&&<tr><td colSpan={5} className="empty">No pending leave requests.</td></tr>}</tbody></table></div>}</Panel>
    <Panel title="Upcoming team leave" sub="Next 30 days">{reqs.loading?<Loading/>:<ul className="plain-list">{upcoming.map(r=><li key={r.id}><span>{r.display_name}</span><b className="mono tone-info">{shortDate(r.start_date)}–{shortDate(r.end_date)}</b></li>)}{!upcoming.length&&<li className="muted">No approved leave in the next 30 days.</li>}</ul>}</Panel>
   </div>
   <Heatmap data={heat} cells={heatmap} ym={ym} setYm={setYm} title="Team leave calendar"/>
   <Panel title="Request history">{reqs.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Employee</th><th>Period</th><th>Days</th><th>Status</th></tr></thead><tbody>{(reqs.data||[]).filter(r=>r.status!=='Pending').slice(0,10).map(r=><tr key={r.id}><td>{r.display_name}</td><td className="mono">{shortDate(r.start_date)} – {shortDate(r.end_date)}</td><td className="mono">{r.leave_days}</td><td><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</td></tr>)}{!(reqs.data||[]).some(r=>r.status!=='Pending')&&<tr><td colSpan={4} className="empty">No decided requests yet.</td></tr>}</tbody></table></div>}</Panel>
  </div>}
  <DecisionDialog request={review} onClose={()=>setReview(null)} onDone={m=>{setMsg(m);reload()}}/>
 </>;
}

function Heatmap({data,cells,ym,setYm,title='Team attendance heatmap'}:{data:{data:TeamDays|null;loading:boolean;error:string;reload:()=>void};cells:Map<string,{cls:string;label:string;title:string}>;ym:{y:number;m:number};setYm:(f:(p:{y:number;m:number})=>{y:number;m:number})=>void;title?:string}){
 const days=new Date(ym.y,ym.m+1,0).getDate(),team=data.data?.team||[];
 return <Panel title={title} sub="Full month · each employee's site-local evidence and leave" actions={<div className="cal-nav"><button aria-label="Previous month" onClick={()=>setYm(p=>p.m?{y:p.y,m:p.m-1}:{y:p.y-1,m:11})}>‹</button><span style={{minWidth:120,textAlign:'center'}}>{monthName(ym.y,ym.m)}</span><button aria-label="Next month" onClick={()=>setYm(p=>p.m===11?{y:p.y+1,m:0}:{y:p.y,m:p.m+1})}>›</button></div>}>
  {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:!team.length?<div className="panel-body muted">No direct reports.</div>:<div className="heat"><table><thead><tr><th>Employee</th>{Array.from({length:days},(_,i)=><th key={i} className="mono">{i+1}</th>)}</tr></thead><tbody>{team.map(e=><tr key={e.id}><td><b>{e.display_name}</b></td>{Array.from({length:days},(_,i)=>{const date=`${ym.y}-${pad(ym.m+1)}-${pad(i+1)}`,c=cells.get(`${e.id}|${date}`);const we=[0,6].includes(new Date(ym.y,ym.m,i+1).getDay());return <td key={i}><span className={`c ${c?.cls||''}`} style={!c&&we?{background:'var(--neutral-soft)'}:!c?{background:'var(--surface-2)'}:undefined} title={`${e.display_name} · ${date}${c?' · '+c.title:''}`}>{c?.label||''}</span></td>})}</tr>)}</tbody></table>
  <div className="legend"><span><i className="d-p"/>Punch recorded</span><span><i className="d-x"/>Incomplete</span><span><i className="d-in"/>Currently in</span><span><i className="d-l"/>Approved leave</span><span><i className="d-lp"/>Leave pending</span></div></div>}
 </Panel>;
}
