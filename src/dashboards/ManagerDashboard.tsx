import {CalendarCheck,CalendarDays,CalendarRange,Clock3,ListChecks,Users} from 'lucide-react';
import {useState} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,Refreshed,useData} from '../components/ui';
import {go} from '../lib/router';
import {useApp} from '../lib/context';
import type {Roster} from '../features/Rosters';
import {ExtendedTeamHeatmap} from '../features/ExtendedTeamHeatmap';
import {BulkRegularizationModal} from '../features/BulkRegularizationModal';
import {ManagerApprovalPreview,type ApprovalItem} from './ManagerApprovalPreview';
import {TeamWorkspaceStrip} from './manager/TeamWorkspaceStrip';
import {RequestOnBehalf} from './manager/RequestOnBehalf';
import {dayWindow,hm,qs,shortDate} from '../lib/time';

type Member={id:string;display_name:string;employee_number:string;site?:string;siteUnavailable:boolean;timeZone?:string;onApprovedLeave:boolean;punchCount:number;workedMinutes:number;exceptions:string[];firstInAt:string|null;lastPunchAt:string|null;currentlyIn:boolean};
type Overview={teamSize:number;withPunch:number;currentlyIn:number;onApprovedLeave:number;noPunchNoLeave:number;pendingLeave:number;oldestPendingLeaveAt:string|null;pendingHolidays:number;members:Member[]};
export type TeamRequest={id:string;display_name:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;leave_type?:string|null};

const memberStatus=(m:Member)=>m.siteUnavailable?<Pill tone="warn">Site unavailable</Pill>:m.onApprovedLeave?<Pill tone="info">On leave</Pill>:m.currentlyIn?<Pill tone="ok">In</Pill>:m.punchCount?<Pill tone="neutral">Out</Pill>:<Pill tone="warn">No punch yet</Pill>;

export function DecisionDialog({request,onClose,onDone}:{request:TeamRequest|null;onClose:()=>void;onDone:(m:string)=>void}){
 const [reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const ctx=useData(()=>request?api<{leaveType:string|null;balance:number|null;overlaps:{display_name:string;start_date:string;end_date:string;status:string}[]}>(`/team/leave/${request.id}/context`):Promise.resolve(null),[request?.id]);
 async function decide(decision:'Approved'|'Rejected'){if(!request)return;setBusy(true);setError('');try{await api(`/team/leave/${request.id}/decision`,{method:'POST',body:JSON.stringify({decision,reason})});setReason('');onDone(`Request ${decision.toLowerCase()}.`);onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <Dialog open={!!request} onClose={()=>{setReason('');setError('');onClose()}} title="Review leave request" sub="A decision reason is required and recorded in the audit trail." footer={<><button className="button" onClick={onClose}>Cancel</button><button className="button danger" disabled={busy||!reason.trim()} onClick={()=>void decide('Rejected')}>Reject</button><button className="button primary" disabled={busy||!reason.trim()} onClick={()=>void decide('Approved')}>Approve</button></>}>
  {request&&<><dl className="kv" style={{marginBottom:14}}><dt>Employee</dt><dd>{request.display_name}</dd><dt>Period</dt><dd>{shortDate(request.start_date)} – {shortDate(request.end_date)}</dd><dt>Leave type</dt><dd>{request.leave_type||'Untyped'}</dd><dt>Leave days</dt><dd>{request.leave_days}</dd>{ctx.data?.balance!==null&&ctx.data?.balance!==undefined&&<><dt>Current balance</dt><dd className={ctx.data.balance<request.leave_days?'tone-bad':''}>{ctx.data.balance}</dd></>}<dt>Reason</dt><dd style={{whiteSpace:'normal'}}>{request.reason}</dd></dl>
  {ctx.data&&ctx.data.overlaps.length>0&&<div className="alert warn"><b>Overlapping team leave:</b> {ctx.data.overlaps.map(o=>`${o.display_name} (${shortDate(o.start_date)}–${shortDate(o.end_date)}, ${o.status.toLowerCase()})`).join('; ')}</div>}
  <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required/></label>{error&&<div className="alert error" role="alert">{error}</div>}</>}
 </Dialog>;
}

function stackedDateParts(startIso:string,endIso?:string):{top:string;bot:string}{
 const s=shortDate(startIso).replace(/\s+\d{4}$/,'').trim().split(/\s+/);
 const sd=s[0]||'—',sm=s[1]||'';
 if(!endIso||endIso===startIso)return {top:sd,bot:sm};
 const e=shortDate(endIso).replace(/\s+\d{4}$/,'').trim().split(/\s+/);
 const ed=e[0]||sd,em=e[1]||sm;
 if(em===sm)return {top:`${sd}–${ed}`,bot:sm};
 return {top:`${sd} ${sm}`,bot:`–${ed} ${em}`};
}

export function ManagerDashboard({leaveOn=true}:{leaveOn?:boolean}){
 const {moduleOn,companyName,can}=useApp();
 const [review,setReview]=useState<TeamRequest|null>(null),[msg,setMsg]=useState(''),[bulkOpen,setBulkOpen]=useState(false),[requestOpen,setRequestOpen]=useState(false);
 const today=dayWindow();
 const rosterDate=today.date;
 const o=useData(()=>api<Overview>('/team/site-overview'),[today.date]);
 const coverage=useData(()=>api<{date:string;members:{id:string;display_name:string;roster:Roster|null}[]}>(`/team/rosters?${qs({date:rosterDate})}`),[rosterDate]);
 const reqs=useData(()=>leaveOn?api<{items:{id:string;display_name:string;start_date:string;end_date:string;scope:string;leave_code:string|null}[];nextHoliday:{name:string;holiday_date:string;category:string;siteName:string|null}|null;holidays?:{name:string;holiday_date:string;category:string;siteName:string|null}[]}>('/team/upcoming-leave'):Promise.resolve({items:[],nextHoliday:null,holidays:[]}),[leaveOn]);
 const approvals=useData(()=>api<{managerApprovals:{direct:Record<string,number>;allAssigned:Record<string,number>;directTotal:number;totalPending:number;items:ApprovalItem[]}|null}>('/notifications/summary?includeApprovalItems=true'),[]);
 const upcoming=reqs.data?.items||[];
 const holidaysList=(reqs.data?.holidays&&reqs.data.holidays.length?reqs.data.holidays:reqs.data?.nextHoliday?[reqs.data.nextHoliday]:[]).slice(0,upcoming.length<=1?2:1);
 const summary=approvals.data?.managerApprovals;
 const totalPending=summary?.totalPending??0;
 const labels:Record<string,string>={leave:'leave',regularizations:'attendance regularization',workModes:'WFH / On-Duty',holidays:'optional holiday',overtime:'overtime',compOff:'comp-off',swaps:'shift swap',expenses:'expense',loans:'loan'};
 const breakdown=summary?Object.entries(labels).filter(([key])=>summary.allAssigned[key]>0).map(([key,label])=>`${summary.allAssigned[key]} ${label}`).join(' · '):'';
 const scheduled=coverage.data?.members.filter(m=>m.roster)||[];
 const siteCounts=new Map<string,number>();for(const row of scheduled){const site=o.data?.members.find(m=>m.id===row.id)?.site||'Site unavailable';siteCounts.set(site,(siteCounts.get(site)||0)+1)}
 const reload=()=>{void o.reload();void reqs.reload();void approvals.reload();void coverage.reload()};

 return <>
  <section className="welcome-card" aria-label="Team overview">
   <div className="welcome-hero-lead">
    <div>
     <div className="welcome-label">{companyName?`${companyName} · Manager Workspace`:'Manager Workspace'}</div>
     <h1>Team overview</h1>
     <p>Direct reports · {o.data?.teamSize??'…'} active team member{o.data?.teamSize===1?'':'s'} across assigned sites</p>
    </div>
   </div>
   <div className="welcome-hero-actions">
    <Refreshed at={o.refreshedAt} onRefresh={reload}/>
    <div className="inline-actions mgr-hero-btns">
     <button type="button" className="button sm" onClick={()=>setBulkOpen(true)}>Bulk regularize</button>
     {moduleOn('shifts')&&<button type="button" className="button sm" onClick={()=>go('manager','approvals',{tab:'swaps'})}>Review shift swaps</button>}
     <button type="button" className="button sm" onClick={()=>setRequestOpen(true)}>Request on behalf</button>
    </div>
   </div>
  </section>
  {msg&&<div className="alert" role="status">{msg}</div>}
  {o.error?<Panel><ErrorState error={o.error} retry={o.reload}/></Panel>:<div className="stack">
   <div className="manager-kpi-layout"><Kpis label="Team today" items={[
    {label:'Team headcount',value:o.data?.teamSize??'…',tone:'neutral',sub:'Active direct reports',icon:Users},
    {label:'Punched today',value:o.data?.withPunch??'…',tone:'ok',sub:'Recorded swipe today',icon:Clock3,onClick:()=>go('manager','team-attendance')},
    {label:'Currently in',value:o.data?.currentlyIn??'…',tone:'accent',sub:'Open IN punch right now',icon:Clock3,onClick:()=>go('manager','team-attendance')},
    ...(leaveOn?[{label:'On leave today',value:o.data?.onApprovedLeave??'…',tone:'info' as const,sub:'Direct reports',icon:CalendarDays,onClick:()=>go('manager','team-leave')}]:[{label:'Rostered shifts',value:scheduled.length,tone:'info' as const,sub:`Assigned for ${shortDate(rosterDate)}`,icon:CalendarRange,onClick:()=>go('manager','roster')}]),
    {label:'No punch yet',value:o.data?.noPunchNoLeave??'…',tone:o.data?.noPunchNoLeave?'warn':'neutral',sub:'No swipe & no leave'},
    {label:'Pending approvals',value:summary?totalPending:'…',tone:totalPending?'warn':'ok',sub:`All assigned · ${summary?.directTotal??'…'} direct`,title:breakdown||'No pending approvals',icon:ListChecks,onClick:()=>go('manager','approvals')}
   ]}/></div>
   {approvals.error&&<ErrorState error={approvals.error} retry={approvals.reload}/>}
   <div className="manager-dashboard-row">
    <Panel title="Team status today" sub="Direct reports · site-local day and time" className="mgr-team-panel" actions={<button type="button" className="link" onClick={()=>go('manager','team-attendance')}>Full attendance →</button>}>
     {o.loading?<Loading/>:<DataGrid label="Team status today" compact exportable={false} rows={[...(o.data?.members||[])].sort((a,b)=>a.employee_number.localeCompare(b.employee_number,undefined,{numeric:true}))} rowKey={m=>m.id} empty="No direct reports are assigned to you." columns={[
      {id:'employee',label:'Employee',render:m=><><strong>{m.display_name}</strong><small className="mono">{m.employee_number}</small></>},
      {id:'status',label:'Status',render:m=>memberStatus(m)},
      {id:'shift',label:'Shift & site',render:m=>{const r=coverage.data?.members.find(x=>x.id===m.id)?.roster;const fmt=(value:string)=>m.timeZone?new Intl.DateTimeFormat('en-IN',{timeZone:m.timeZone,hour:'2-digit',minute:'2-digit'}).format(new Date(value)):'—';return <>{r?<strong>{r.shiftName?`${r.shiftName} · `:''}{fmt(r.start)} – {fmt(r.end)}</strong>:<strong>Not assigned</strong>}<small>{m.site||'Site unavailable'}</small></>}},
      {id:'recorded',label:'Recorded',render:m=>hm(m.workedMinutes)},
      {id:'action',label:'Action',render:()=> <button type="button" className="link" onClick={()=>go('manager','team-attendance')}>Review →</button>}
     ]}/>}
    </Panel>

    <Panel title="Pending approvals" className="mgr-compact-panel" actions={<span className="inline-actions"><Pill tone="accent">{totalPending}</Pill><button type="button" className="link" onClick={()=>go('manager','approvals')}>All →</button></span>}>
     <div className="mgr-compact-body">
      {approvals.loading?<Loading/>:approvals.error?<ErrorState error={approvals.error} retry={approvals.reload}/>:totalPending?<ManagerApprovalPreview items={summary?.items||[]} total={totalPending} counts={summary?.allAssigned||{}} onDone={reload}/>:<span className="muted mgr-empty-note">No pending approvals.</span>}
     </div>
    </Panel>

    {leaveOn&&<Panel title="Upcoming leave & holidays" className="mgr-compact-panel upcoming-card" actions={<button type="button" className="link" onClick={()=>go('manager','team-leave')}>All →</button>}>
     <div className="mgr-compact-body">
      {reqs.loading?<Loading/>:reqs.error?<ErrorState error={reqs.error} retry={reqs.reload}/>:<ul className="upcoming-timeline mgr-upcoming-timeline" aria-label="Upcoming team leave and holidays">
       {upcoming.slice(0,3).map(r=>{
        const dp=stackedDateParts(r.start_date,r.end_date);
        const desc=`${r.display_name} · ${r.scope}${r.leave_code?` ${r.leave_code}`:''}`;
        return <li key={r.id}>
         <div className="up-date is-compact"><strong>{dp.top}</strong><span>{dp.bot}</span></div>
         <div className="up-chip is-team-leave" title={desc}><span>{desc}</span></div>
        </li>;
       })}
       {holidaysList.map(h=>{
        const dp=stackedDateParts(h.holiday_date);
        const kindLabel=h.category==='company'?'Company holiday':h.category==='restricted'?'Restricted':'Optional';
        const chipCls=h.category==='company'?'is-company-holiday':'is-optional-holiday';
        const desc=`${h.name} · ${kindLabel}`;
        return <li key={`${h.holiday_date}-${h.name}`}>
         <div className="up-date is-compact"><strong>{dp.top}</strong><span>{dp.bot}</span></div>
         <div className={`up-chip ${chipCls}`} title={desc}><CalendarCheck size={13} aria-hidden="true"/><span>{desc}</span></div>
        </li>;
       })}
       {!upcoming.length&&!holidaysList.length&&<li className="muted mgr-empty-note" style={{gridColumn:'1 / -1'}}>No upcoming leave or holidays.</li>}
      </ul>}
     </div>
    </Panel>}
   </div>
   <ExtendedTeamHeatmap embedded defaultScope="extended"/>
   <TeamWorkspaceStrip
    teamCount={o.data?.teamSize??0}
    upcomingLeaveCount={upcoming.length}
    scheduledCount={scheduled.length}
    siteCount={siteCounts.size}
    totalPending={totalPending}
    leaveOn={leaveOn}
    shiftsOn={moduleOn('shifts')}
   />
  </div>}
  <BulkRegularizationModal open={bulkOpen} onClose={()=>setBulkOpen(false)} onApplied={reload} defaultDate={today.date}/>
  <RequestOnBehalf open={requestOpen} defaultDate={today.date} leaveOn={leaveOn} onDutyOn={moduleOn('on_duty')} onClose={()=>setRequestOpen(false)} onDone={()=>{setMsg('Request submitted for independent approval.');reload()}}/>

  <DecisionDialog request={review} onClose={()=>setReview(null)} onDone={m=>{setMsg(m);reload()}}/>
 </>;
}
