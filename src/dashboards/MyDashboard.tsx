import {Activity,Building2,CalendarDays,CalendarPlus,Clock3,History,House,ListChecks,LogIn,LogOut,MapPin,PartyPopper,ShieldCheck,Sun} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {api} from '../api';
import {MonthCalendar,type DayCell} from '../components/MonthCalendar';
import {Attention,DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,QuickActions,Refreshed,statusTone,Tabs,useData,type AttentionItem} from '../components/ui';
import {ApplyLeave} from '../features/ApplyLeave';
import type {Roster} from '../features/Rosters';
import {go} from '../lib/router';
import {useApp} from '../lib/context';
import {fromYmd,greeting,hm,longDate,monthWindow,qs,shortDate,tz,ymd,zoneDate,zonedDay,zonedMonth} from '../lib/time';

type Punch={id:string;occurred_at:string;direction:string;source:string;work_mode?:string|null};
type Today={punchCount:number;workedMinutes:number;exceptions:string[];firstInAt:string|null;lastPunchAt:string|null;lastDirection:string|null;currentlyIn:boolean;punches:Punch[]};
type Day={date:string;punchCount:number;workedMinutes:number;exceptions:string[];currentlyIn:boolean};
type Calendar={weeklyOffDays:number[]|null;holidays:{holiday_date:string;name:string}[];optionalHolidays:{holiday_date:string;name:string}[];leave:{start_date:string;end_date:string;status:string}[]};
type Request={id:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;submitted_at:string;decided_at:string|null};
type Balance={tracked:boolean;days:number|null;types:{id:string;name:string;code:string;paid:boolean;tracksBalance:boolean;active:boolean;balance:number;pending:number;available:number}[]};
type Profile={employee:{display_name:string;employee_number:string};sites:{effective_from:string;effective_to:string|null;name:string;time_zone:string}[]};

function eachDate(from:string,to:string,fn:(d:string)=>void){const d=fromYmd(from),end=fromYmd(to);while(d<=end){fn(ymd(d));d.setDate(d.getDate()+1)}}

// Classify a calendar day from evidence, leave and the company calendar. Display only: no attendance policy outcome is inferred.
function buildCells(year:number,month:number,days:Day[],cal:Calendar|null,todayKey:string):Record<string,DayCell>{
 const cells:Record<string,DayCell>={},byDate=new Map(days.map(d=>[d.date,d]));
 const last=new Date(year,month+1,0).getDate();
 for(let i=1;i<=last;i++){const date=ymd(new Date(year,month,i)),dow=new Date(year,month,i).getDay(),ev=byDate.get(date);
  if(ev){const incomplete=ev.exceptions.length>0&&!(date===todayKey&&ev.currentlyIn&&ev.exceptions.length===1);cells[date]=date===todayKey&&ev.currentlyIn?{cls:'d-in',label:'IN',title:'Currently punched in'}:incomplete?{cls:'d-x',label:'MP',title:ev.exceptions.join(', ')}:{cls:'d-p',label:hm(ev.workedMinutes).replace(' ',''),title:`${ev.punchCount} punches · ${hm(ev.workedMinutes)}`}}
  else if(cal?.weeklyOffDays?.includes(dow))cells[date]={cls:'d-wo',label:'WO',title:'Weekly off'}}
 for(const h of [...(cal?.holidays||[]),...(cal?.optionalHolidays||[])])if(!byDate.has(h.holiday_date))cells[h.holiday_date]={cls:'d-h',label:'H',title:h.name};
 for(const l of cal?.leave||[])eachDate(l.start_date,l.end_date,d=>{if(cells[d]?.cls==='d-wo'||cells[d]?.cls==='d-h')return;if(!byDate.has(d))cells[d]=l.status==='Approved'?{cls:'d-l',label:'L',title:'Approved leave'}:{cls:'d-lp',label:'L?',title:'Leave pending approval'}});
 return cells;
}

export function MyDashboard({tab,onTab,user,leaveOn=true}:{tab:'attendance'|'leave';onTab:(t:'attendance'|'leave')=>void;user:string;leaveOn?:boolean}){
 const app=useApp();
 const [mode,setMode]=useState('Site');
 const now=new Date(),[ym,setYm]=useState({y:now.getFullYear(),m:now.getMonth()}),[busy,setBusy]=useState(false),[msg,setMsg]=useState(''),[err,setErr]=useState(''),[apply,setApply]=useState<{open:boolean;from?:string}>({open:false}),[day,setDay]=useState<string|null>(null),[tick,setTick]=useState(Date.now());
 const profile=useData(()=>api<Profile>('/self'),[]);
 const site=profile.data?.sites?.find(s=>{const d=zoneDate(now,s.time_zone);return s.effective_from<=d&&(!s.effective_to||s.effective_to>=d)}),zone=site?.time_zone||tz;
 useEffect(()=>{const [y,m]=zoneDate(new Date(),zone).split('-').map(Number);setYm({y,m:m-1})},[zone]);
 const today=zonedDay(zoneDate(now,zone),zone),month=zonedMonth(ym.y,ym.m,zone);
 const time=(iso?:string|null)=>iso?new Intl.DateTimeFormat('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit'}).format(new Date(iso)):'—';
 const dateTime=(iso?:string|null)=>iso?new Intl.DateTimeFormat('en-IN',{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(new Date(iso)):'—';
 const t=useData(()=>api<Today>(`/self/today?${qs({from:today.from,to:today.to})}`),[today.from]);
 const days=useData(()=>api<{days:Day[];unassigned:{date:string}[]}>(`/self/site-days?${qs({from:month.fromDate,to:month.toDate})}`),[month.fromDate,month.toDate]);
 const rosters=useData(()=>api<Roster[]>(`/self/rosters?${qs({from:month.fromDate,to:month.toDate})}`),[month.fromDate,month.toDate]);
 // When Leave is turned off for the company, leave data is not requested at all.
 const cal=useData(()=>leaveOn?api<Calendar>(`/self/calendar?${qs({from:month.fromDate,to:month.toDate})}`):Promise.resolve(null),[month.fromDate,leaveOn]);
 const reqs=useData(()=>leaveOn?api<Request[]>('/self/leave'):Promise.resolve([] as Request[]),[leaveOn]);
 const bal=useData(()=>leaveOn?api<Balance>('/self/leave-balance'):Promise.resolve(null),[leaveOn]);
 const hol=useData(()=>api<{holiday_date:string;name:string}[]>(`/self/upcoming-holidays?${qs({from:today.date})}`),[today.date]);
 const milestones=useData(()=>api<{events:{employeeId:string;name:string;type:'birthday'|'anniversary';date:string;years?:number}[]}>(`/self/team-milestones?${qs({from:today.date})}`),[today.date]);
 useEffect(()=>{const i=setInterval(()=>setTick(Date.now()),1000);return()=>clearInterval(i)},[]);
 const cells=useMemo(()=>buildCells(ym.y,ym.m,days.data?.days||[],cal.data,today.date),[ym,days.data,cal.data,today.date]);
 const todayCell=cells[today.date];
 async function punch(direction:'IN'|'OUT'){setBusy(true);setErr('');setMsg('');try{await api('/self/punches',{method:'POST',body:JSON.stringify({direction,workMode:mode})});setMsg(direction==='IN'?'Punch in recorded.':'Punch out recorded.');await Promise.all([t.reload(),days.reload(),rosters.reload()])}catch(e){setErr((e as Error).message)}finally{setBusy(false)}}
 const refreshAll=()=>{void t.reload();void days.reload();void rosters.reload();void cal.reload();void reqs.reload();void bal.reload();void hol.reload();void milestones.reload()};

 const pending=(reqs.data||[]).filter(r=>r.status==='Pending'),approvedUpcoming=(reqs.data||[]).filter(r=>r.status==='Approved'&&r.end_date>=today.date).sort((a,b)=>a.start_date.localeCompare(b.start_date));
 const incompleteDays=(days.data?.days||[]).filter(d=>d.date<today.date&&d.exceptions.length).sort((a,b)=>b.date.localeCompare(a.date));
 const recentDecisions=(reqs.data||[]).filter(r=>r.status==='Rejected'&&r.decided_at&&Date.now()-Date.parse(r.decided_at)<7*86400000);
 const attention:AttentionItem[]=[
  ...incompleteDays.slice(0,3).map(d=>({id:'x'+d.date,text:<>Incomplete punches on <b>{shortDate(d.date)}</b> · {d.exceptions.join(', ')}</>,action:'View day',onAction:()=>setDay(d.date)})),
  ...recentDecisions.map(r=>({id:'r'+r.id,severity:'bad' as const,text:<>Leave {shortDate(r.start_date)}–{shortDate(r.end_date)} was rejected{r.decision_reason?`: ${r.decision_reason}`:''}</>,action:'My leave',onAction:()=>go('my','leave')})),
  ...(tab==='leave'?pending.map(r=>({id:'p'+r.id,text:<>Leave {shortDate(r.start_date)}–{shortDate(r.end_date)} awaiting manager decision</>,action:'Track',onAction:()=>go('my','leave')})):[])
 ];
 const evidenceDays=(days.data?.days||[]).length,workedMonth=(days.data?.days||[]).reduce((s,d)=>s+d.workedMinutes,0);
 const leaveDaysMonth=Object.values(cells).filter(c=>c.cls==='d-l').length,holidaysMonth=Object.values(cells).filter(c=>c.cls==='d-h').length;
 const st=t.data,openMs=st?.currentlyIn&&st.lastPunchAt?tick-Date.parse(st.lastPunchAt):0,workedMs=(st?.workedMinutes||0)*60000+openMs;
 const special=todayCell?.cls==='d-wo'?'Weekly off today':todayCell?.cls==='d-h'?`Holiday · ${todayCell.title}`:todayCell?.cls==='d-l'?'On approved leave today':null;
 const rosterCount=(name:string)=>rosters.data?.filter(r=>r.outcome===name).length??0;

 const punchCard=<section className="punch" aria-label="Today's attendance">
  <div className="punch-detail"><div className="punch-top"><time className="punch-clock" dateTime={new Date(tick).toISOString()}>{new Intl.DateTimeFormat('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:true}).format(tick)}</time><span className={`punch-status${st?.currentlyIn?' is-in':''}`}>{t.loading&&!st?'Loading':t.error&&!st?'Unavailable':st?.currentlyIn?'Punched in':'Not punched in'}</span>{special&&<span className="punch-special">{special}</span>}</div>
   <div className="punch-bottom"><fieldset className="work-mode"><legend className="sr-only">Work mode</legend>{([{value:'Site',icon:MapPin},{value:'WFH',icon:House},{value:'Office',icon:Building2}]).map(({value,icon:Icon})=><label key={value}><input type="radio" name="workMode" value={value} checked={mode===value} onChange={()=>setMode(value)}/><span><Icon size={12} aria-hidden="true"/>{value}</span></label>)}</fieldset>
   <div className="punch-metrics"><div><span>First in</span><strong>{time(st?.firstInAt)}</strong></div><div><span>Last punch</span><strong>{time(st?.lastPunchAt)}</strong></div><div><span>Worked</span><strong>{st?hm(Math.floor(workedMs/60000)):'—'}</strong></div></div></div></div>
  {st?.currentlyIn?<button className="punch-circle punch-out" disabled={busy} onClick={()=>void punch('OUT')}><LogOut size={19}/><span>Punch Out</span></button>:<button className="punch-circle punch-in" disabled={busy||t.loading} onClick={()=>void punch('IN')}><LogIn size={19}/><span>Punch In</span></button>}
 </section>;

 const quick=[{label:'Punch logs',icon:History,onClick:()=>go('my','attendance')},{label:'Apply leave',icon:CalendarPlus,onClick:()=>setApply({open:true})},{label:'My requests',icon:ListChecks,onClick:()=>go('my','leave')},{label:'Optional holidays',icon:PartyPopper,onClick:()=>go('my','leave',{section:'holidays'})}];
 const upcomingEvents=[...approvedUpcoming.map(r=>({id:`leave-${r.id}`,date:r.start_date,kind:'leave' as const,label:`Approved leave · ${r.leave_days} day${r.leave_days===1?'':'s'}`})),...(hol.data||[]).map(h=>({id:`holiday-${h.holiday_date}`,date:h.holiday_date,kind:'holiday' as const,label:h.name})),...(milestones.data?.events||[]).map(m=>({id:`${m.type}-${m.employeeId}-${m.date}`,date:m.date,kind:m.type,label:m.type==='birthday'?`${m.name} · Birthday`:`${m.name} · ${m.years} year work anniversary`}))].sort((a,b)=>({leave:0,birthday:1,anniversary:2,holiday:3}[a.kind]-{leave:0,birthday:1,anniversary:2,holiday:3}[b.kind])||a.date.localeCompare(b.date));
 const upcoming=<Panel title="Upcoming" className="upcoming-card">{hol.loading||reqs.loading||milestones.loading?<Loading/>:<>{(hol.error||reqs.error||milestones.error)&&<div className="note">Some upcoming events could not be loaded.</div>}<ul className="plain-list" tabIndex={0} aria-label="Upcoming events">{upcomingEvents.map(e=><li key={e.id}><span className="upcoming-event">{e.kind==='birthday'||e.kind==='anniversary'?<PartyPopper size={14} className="event-celebration" aria-hidden="true"/>:<CalendarDays size={14} className="event-calendar" aria-hidden="true"/>}<span>{e.label}</span></span><b className="tone-info">{e.date===today.date?'Today':shortDate(e.date)}</b></li>)}{!upcomingEvents.length&&<li className="muted">No upcoming events.</li>}</ul></>}</Panel>;

 return <>
  <section className="welcome-card" aria-label="Welcome"><div><div className="welcome-label">My Workspace</div><h1>{greeting()}, {profile.data?.employee.display_name||user}</h1><p>{profile.data?.employee.employee_number?`Employee · ${profile.data.employee.employee_number}`:'Your attendance and leave workspace'}</p></div><Refreshed at={t.refreshedAt} onRefresh={refreshAll}/></section>
  {leaveOn&&<Tabs label="Dashboard view" value={tab} onChange={onTab} items={[{id:'attendance',label:'Attendance',icon:Clock3},{id:'leave',label:'Leave',icon:CalendarDays}]}/>}
  {err&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
  {tab==='attendance'||!leaveOn?<div className="stack">
   {t.error&&<ErrorState error={t.error} retry={t.reload}/>}
   <Kpis label="This month" items={[
    {label:'Days with punches',value:days.loading?'…':evidenceDays,tone:'ok',sub:monthWindow(ym.y,ym.m).fromDate.slice(0,7),onClick:()=>go('my','attendance')},
    {label:'Incomplete days',value:days.loading?'…':incompleteDays.length,tone:incompleteDays.length?'warn':undefined,sub:'Missing or unpaired punches',onClick:incompleteDays.length?()=>setDay(incompleteDays[0].date):undefined},
    {label:'Hours recorded',value:days.loading?'…':hm(workedMonth),sub:'Paired IN/OUT evidence'},
    ...(leaveOn?[{label:'Leave days',value:leaveDaysMonth,tone:'info' as const,sub:'Approved, this month',onClick:()=>onTab('leave')}]:[]),
    {label:'Holidays',value:holidaysMonth,tone:'violet',sub:'Company + approved optional'},
    {label:'Present / Late',value:rosters.data?.length?`${rosterCount('Present')} / ${rosterCount('Late')}`:null,sub:'Assigned shifts · provisional'}]}/>
   <Attention items={attention}/>
   <div className="grid g-main my-attendance-grid">
    <Panel className="dashboard-calendar" title="My monthly calendar" sub="Punches grouped using the site assigned on each date.">{days.error?<ErrorState error={days.error} retry={days.reload}/>:<><MonthCalendar year={ym.y} month={ym.m} cells={cells} onDay={setDay} onPrev={()=>setYm(p=>p.m?{y:p.y,m:p.m-1}:{y:p.y-1,m:11})} onNext={()=>setYm(p=>p.m===11?{y:p.y+1,m:0}:{y:p.y,m:p.m+1})}/>{!!days.data?.unassigned.length&&<div className="note">{days.data.unassigned.length} date(s) have no unambiguous site assignment.</div>}</>}</Panel>
    <div className="stack dashboard-side">
     {punchCard}
     <div className="dashboard-pair">{leaveOn&&<Panel title="Leave balances">{bal.loading?<Loading/>:bal.error?<ErrorState error={bal.error} retry={bal.reload}/>:<div className="balance-bars">{(bal.data?.types||[]).filter(t=>t.tracksBalance&&t.active).map(t=><div key={t.id}><div><span>{t.name}</span><strong aria-label={`${t.available} available`} title="Available days">{t.available}</strong></div><progress max={Math.max(t.balance,1)} value={Math.max(0,Math.min(t.available,Math.max(t.balance,1)))}/><small>{t.balance} balance · {t.pending} pending</small></div>)}{!(bal.data?.types||[]).some(t=>t.tracksBalance&&t.active)&&<span className="muted">No tracked leave balances configured.</span>}</div>}</Panel>}{upcoming}</div>
     <div className="dashboard-quick"><QuickActions items={quick}/></div>
    </div>
   </div>
   <Panel title="InAttend workspaces" sub="Your attendance and workforce tools" className="workspace-hub"><div className="workspace-cards"><button className="workspace-attendance" onClick={()=>go('my','attendance')}><span className="workspace-card-title"><span className="workspace-icon"><Clock3 size={19}/></span><strong>Attendance</strong></span><span className="workspace-description">My punch logs and attendance history</span><span className="workspace-link">Open →</span></button>{leaveOn&&<button className="workspace-leave" onClick={()=>go('my','leave')}><span className="workspace-card-title"><span className="workspace-icon"><CalendarDays size={19}/></span><strong>Leave</strong></span><span className="workspace-description">Balances, requests and optional holidays</span><span className="workspace-link">Open →</span></button>}{app.can('attendance.read')&&<button className="workspace-ops" onClick={()=>go('ops','attendance')}><span className="workspace-card-title"><span className="workspace-icon"><Activity size={19}/></span><strong>Attendance administration</strong></span><span className="workspace-description">Evidence, shift previews and rosters</span><span className="workspace-link">Open →</span></button>}{app.can('access.admins')&&<button className="workspace-admin" onClick={()=>go('system','admins')}><span className="workspace-card-title"><span className="workspace-icon"><ShieldCheck size={19}/></span><strong>Administration</strong></span><span className="workspace-description">Administrator roles and access</span><span className="workspace-link">Open →</span></button>}</div></Panel>
  </div>
  :<div className="stack">
   <Kpis label="Leave summary" items={[
    {label:'Available balance',value:bal.loading?'…':bal.data?.tracked?Math.round((bal.data.types.filter(t=>t.tracksBalance).reduce((s,t)=>s+t.available,0))*100)/100:null,tone:'accent',sub:bal.data?.tracked?'All tracked types, after pending':'Balance not tracked for you',onClick:()=>go('my','leave',{section:'ledger'})},
    {label:'Pending requests',value:reqs.loading?'…':pending.length,tone:pending.length?'warn':undefined,sub:`${pending.reduce((s,r)=>s+r.leave_days,0)} days awaiting decision`,onClick:()=>go('my','leave')},
    {label:'Upcoming approved',value:reqs.loading?'…':approvedUpcoming.reduce((s,r)=>s+r.leave_days,0),tone:'info',sub:approvedUpcoming[0]?`Next ${shortDate(approvedUpcoming[0].start_date)}`:'None scheduled'},
    {label:`Used in ${now.getFullYear()}`,value:reqs.loading?'…':(reqs.data||[]).filter(r=>r.status==='Approved'&&r.start_date.startsWith(String(now.getFullYear()))&&r.start_date<=today.date).reduce((s,r)=>s+r.leave_days,0),sub:'Approved leave days taken'},
    {label:'Leave types',value:bal.loading?'…':(bal.data?.types||[]).filter(t=>t.active).length,sub:'Available to you'}]}/>
   <Attention items={attention}/>
   <div className="grid g-main">
    <Panel title="Recent leave requests" actions={<button className="button primary sm" onClick={()=>setApply({open:true})}><CalendarPlus size={14}/>Apply leave</button>}>{reqs.loading?<Loading/>:reqs.error?<ErrorState error={reqs.error} retry={reqs.reload}/>:<div className="table-scroll"><table><thead><tr><th>Type</th><th>Period</th><th>Days</th><th>Reason</th><th>Status</th><th>Submitted</th></tr></thead><tbody>{(reqs.data||[]).slice(0,8).map(r=><tr key={r.id}><td>{(r as Request&{leave_type?:string}).leave_type||'—'}</td><td className="mono">{shortDate(r.start_date)} – {shortDate(r.end_date)}</td><td className="mono">{r.leave_days}</td><td style={{whiteSpace:'normal',maxWidth:260}}>{r.reason}</td><td><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</td><td className="mono">{dateTime(r.submitted_at)}</td></tr>)}{!reqs.data?.length&&<tr><td colSpan={6} className="empty">No leave requests yet.</td></tr>}</tbody></table></div>}</Panel>
    <div className="stack">
     <Panel title="Balances by leave type" sub="Available = balance − pending requests" actions={<button className="link" onClick={()=>go('my','leave',{section:'ledger'})}>Ledger</button>}>{bal.loading?<Loading/>:<div className="panel-body" style={{display:'grid',gap:10}}>{(bal.data?.types||[]).filter(t=>t.tracksBalance).map(t=><button key={t.id} className="pal" style={{gridTemplateColumns:'64px 1fr'}} onClick={()=>go('my','leave',{section:'ledger'})} title="Open ledger"><div className="ring" style={{['--p' as string]:Math.min(100,Math.max(0,t.balance>0?(t.available/t.balance)*100:0)),gridRow:'1/3'}}><span>{t.available}</span></div><b>{t.name}</b><small style={{fontFamily:'var(--font)'}}>{t.balance} balance · {t.pending} pending{t.paid?'':' · unpaid'}</small></button>)}{!(bal.data?.types||[]).some(t=>t.tracksBalance)&&<div className="muted">No tracked balance has been set up for you. Requests are still recorded and approved{(bal.data?.types||[]).length?`; available types: ${bal.data!.types.map(t=>t.name).join(', ')}`:''}.</div>}</div>}</Panel>
     {upcoming}
     <QuickActions items={[{label:'Apply leave',icon:CalendarPlus,onClick:()=>setApply({open:true})},{label:'Optional holidays',icon:Sun,onClick:()=>go('my','leave',{section:'holidays'})},{label:'Leave ledger',icon:History,onClick:()=>go('my','leave',{section:'ledger'})}]}/>
    </div>
   </div>
  </div>}
  <ApplyLeave open={apply.open} defaultFrom={apply.from} onClose={()=>setApply({open:false})} onDone={()=>{setMsg('Leave request submitted.');void reqs.reload();void cal.reload()}}/>
  <DayDialog date={day} zone={zone} cell={day?cells[day]:undefined} onClose={()=>setDay(null)} onApply={d=>{setDay(null);setApply({open:true,from:d})}}/>
 </>;
}

function DayDialog({date,zone,cell,onClose,onApply}:{date:string|null;zone:string;cell?:DayCell;onClose:()=>void;onApply:(d:string)=>void}){
 const d=useData(async()=>{if(!date)return null;const result=await api<{days:(Today&{timeZone:string})[];unassigned:{date:string}[]}>(`/self/site-days?${qs({from:date,to:date})}`);if(result.unassigned.length)throw new Error('No unambiguous site assignment for this date.');return result.days[0]||{punchCount:0,workedMinutes:0,exceptions:[],punches:[],timeZone:zone}},[date,zone]);
 return <Dialog open={!!date} onClose={onClose} title={date?longDate(fromYmd(date)):''} sub={cell?.title||'No punches or calendar entries'} footer={<><button className="button" onClick={onClose}>Close</button>{date&&date>=zoneDate(new Date(),zone)&&<button className="button primary" onClick={()=>onApply(date)}><CalendarPlus size={14}/>Apply leave</button>}</>}>
  {d.loading?<Loading/>:d.error?<ErrorState error={d.error} retry={d.reload}/>:d.data&&<><dl className="kv" style={{marginBottom:12}}><dt>Punches</dt><dd>{d.data.punchCount}</dd><dt>Recorded duration</dt><dd>{hm(d.data.workedMinutes)}</dd><dt>Evidence exceptions</dt><dd>{d.data.exceptions.join(', ')||'None'}</dd></dl>
  <DataGrid label="Punches on selected date" rows={d.data.punches} rowKey={p=>p.id} empty="No punches on this date." columns={[{id:'time',label:`Time (${d.data.timeZone})`,render:p=>new Intl.DateTimeFormat('en-IN',{timeZone:d.data!.timeZone,hour:'2-digit',minute:'2-digit'}).format(new Date(p.occurred_at))},{id:'direction',label:'Direction',render:p=><Pill tone={p.direction==='IN'?'ok':'info'}>{p.direction}</Pill>},{id:'source',label:'Source',render:p=>p.source}]}/>
  <p className="muted" style={{fontSize:11.5}}>To request a missed punch, use Request missed punch on the dashboard. Your reporting manager must review it.</p></>}
 </Dialog>;
}
