import {CalendarCog,CalendarDays,Clock3,Database,Fingerprint,HardDrive,KeyRound,ListChecks,ServerCog,ShieldAlert,UserPlus,Users} from 'lucide-react';
import {Fragment} from 'react';
import {api} from '../api';
import {AllClear,Attention,ErrorState,Kpis,Loading,Panel,Pill,QuickActions,Refreshed,Tabs,useData,type AttentionItem} from '../components/ui';
import {go} from '../lib/router';
import {useApp} from '../lib/context';
import {ageDays,dateTime,dayWindow,qs,shortDate} from '../lib/time';

export type Operations={people:{active:number;byStatus:Record<string,number>;withAccount:number;withoutReportingManager:number};
 attendance:{punches:number;employeesWithPunch:number;currentlyIn:number;evidenceExceptions:number;bySource:Record<string,number>;lastPunchAt:string|null;shiftPolicyConfigured:boolean};
 devices:{registered:number;withCredential:number;withMappings:number;eventsInWindow:number;lastEventReceivedAt:string|null;online:null;offline:null;heldEvents:number;rejectedEvents:number;duplicateEvents:number;conflictingEvents:number}|null;
 leave:{pendingRequests:number;oldestPendingAt:string|null;pendingHolidayRequests:number;onLeaveToday:number;calendarConfigured:boolean;upcomingHolidays:{holiday_date:string;name:string}[];trackedBalances:number;leaveTypes:number;accruingTypes:number;lastAccrualPeriod:string|null};features:{leave:boolean;payrollMode:string;setupMode:string};
 payroll:{enabled:boolean};closing:{available:boolean}};
export const loadOperations=()=>{const d=dayWindow();return api<Operations>(`/dashboard/operations?${qs({from:d.from,to:d.to,date:d.date})}`)};
const pct=(a:number,b:number)=>b?`${Math.round(a/b*100)}%`:'—';

export function OperationsDashboard({tab,onTab,ws}:{tab:'attendance'|'leave';onTab:(t:'attendance'|'leave')=>void;ws:'hr'|'ops'}){
 const {can}=useApp(),o=useData(loadOperations,[]),d=o.data,dv=d?.devices;
 // Links go to whichever workspace owns the page, and only when the user has that permission.
 const to={people:()=>go('hr','people'),access:(p?:Record<string,string>)=>go('hr','access',p),attendance:()=>go('ops','attendance'),devices:()=>go('ops','devices'),leave:(p?:Record<string,string>)=>go(ws,'leave',p)};
 const ok={people:can('people.read')&&can('people.write'),access:can('access.employees'),attendance:can('attendance.read'),devices:can('devices.manage'),leave:can('leave.read')};
 const setup:AttentionItem[]=d?[
  ...(!d.leave.calendarConfigured?[{id:'cal',severity:'bad' as const,text:'Weekly offs are not configured, so leave requests are blocked',action:'Configure',onAction:ok.leave?()=>to.leave({section:'calendar'}):undefined}]:[]),
  ...(d.people.active-d.people.withAccount>0?[{id:'acc',text:<><b>{d.people.active-d.people.withAccount}</b> active employee(s) have no sign-in account (they can still punch on mapped devices)</>,action:'Accounts',onAction:ok.access?()=>to.access():undefined}]:[]),
  ...(d.people.withoutReportingManager>0?[{id:'mgr',text:<><b>{d.people.withoutReportingManager}</b> active employee(s) have no reporting manager; their leave requests cannot be submitted</>,action:'Assign',onAction:ok.access?()=>to.access():undefined}]:[]),
  ...(dv&&dv.heldEvents>0?[{id:'held',severity:'bad' as const,text:<><b>{dv.heldEvents}</b> device punch(es) held: device user code not mapped to an employee</>,action:'Resolve',onAction:()=>go('ops','devices',{section:'events'})}]:[]),
  ...(dv&&dv.rejectedEvents>0?[{id:'rej',text:<><b>{dv.rejectedEvents}</b> device event(s) rejected today</>,action:'Review',onAction:()=>go('ops','devices',{section:'events'})}]:[]),
  ...(d.features.leave&&d.leave.accruingTypes>0&&(!d.leave.lastAccrualPeriod||d.leave.lastAccrualPeriod<new Date().toISOString().slice(0,7))?[{id:'acc',text:<>Leave accrual has not been run for {new Date().toISOString().slice(0,7)}{d.leave.lastAccrualPeriod?` (last: ${d.leave.lastAccrualPeriod})`:''}</>,action:'Run accrual',onAction:ok.leave?()=>to.leave({section:'accrual'}):undefined}]:[]),
  ...(dv&&dv.registered-dv.withCredential>0?[{id:'cred',text:<><b>{dv.registered-dv.withCredential}</b> device(s) have no ingestion credential</>,action:'Devices',onAction:()=>to.devices()}]:[]),
  ...(d.leave.pendingRequests?[{id:'lv',text:<><b>{d.leave.pendingRequests}</b> administrator-submitted leave request(s) pending · oldest {ageDays(d.leave.oldestPendingAt)} day(s)</>,action:'Review',onAction:ok.leave?()=>to.leave():undefined}]:[]),
  ...(d.attendance.evidenceExceptions?[{id:'ex',text:<><b>{d.attendance.evidenceExceptions}</b> employee(s) with unpaired punches today</>,action:'Evidence',onAction:ok.attendance?()=>to.attendance():undefined}]:[])
 ]:[];
 return <>
  <div className="greet"><h1>{ws==='hr'?'HR overview':'Attendance operations centre'}</h1><span>Organization-wide · today <Refreshed at={o.refreshedAt} onRefresh={o.reload}/></span></div>
  {d?.features.leave!==false&&<Tabs label="Dashboard view" value={tab} onChange={onTab} items={[{id:'attendance',label:'Attendance',icon:Clock3},{id:'leave',label:'Leave',icon:CalendarDays}]}/>}
  {o.error?<Panel><ErrorState error={o.error} retry={o.reload}/></Panel>:o.loading||!d?<Panel><Loading rows={5}/></Panel>:tab==='attendance'||!d.features.leave?<div className="stack">
   <Kpis label="Workforce today" items={[
    {label:'Active employees',value:d.people.active,sub:`${d.people.withAccount} with sign-in`,onClick:ok.people?to.people:undefined},
    {label:'Punched today',value:d.attendance.employeesWithPunch,tone:'ok',sub:`${pct(d.attendance.employeesWithPunch,d.people.active)} of active`,onClick:ok.attendance?to.attendance:undefined},
    {label:'Currently in',value:d.attendance.currentlyIn,tone:'accent',sub:'Last punch is IN'},
    {label:'On leave',value:d.leave.onLeaveToday,tone:'info',sub:'Approved for today',onClick:()=>onTab('leave')},
    {label:'Evidence exceptions',value:d.attendance.evidenceExceptions,tone:d.attendance.evidenceExceptions?'warn':undefined,sub:'Unpaired punches',onClick:ok.attendance?to.attendance:undefined},
    {label:'Present / Late / Absent',value:null,sub:'Needs shift & policy engine'}]}/>
   <Attention items={setup} title="Setup & exceptions"/>{!setup.length&&<AllClear/>}
   <div className="grid g-3">
    <Panel title="Punch intake" sub="Today, by source"><div className="panel-body"><dl className="kv"><dt>Punches today</dt><dd>{d.attendance.punches}</dd>{Object.entries(d.attendance.bySource).map(([k,v])=><Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}<dt>Latest punch</dt><dd>{dateTime(d.attendance.lastPunchAt)}</dd></dl></div></Panel>
    {dv?<Panel title="Device ingestion" sub="Gateway API · hardware not monitored" actions={<button className="link" onClick={to.devices}>Devices</button>}><div className="panel-body"><dl className="kv"><dt>Registered</dt><dd>{dv.registered}</dd><dt>With credential</dt><dd>{dv.withCredential}</dd><dt>With mappings</dt><dd>{dv.withMappings}</dd><dt>Events today</dt><dd>{dv.eventsInWindow}</dd><dt>Last event received</dt><dd>{dateTime(dv.lastEventReceivedAt)}</dd><dt>Held (unmapped)</dt><dd className={dv.heldEvents?'tone-bad':''}>{dv.heldEvents}</dd><dt>Rejected today</dt><dd>{dv.rejectedEvents}</dd><dt>Duplicate retries today</dt><dd>{dv.duplicateEvents}</dd><dt>Online / offline</dt><dd className="muted">Not tracked (no heartbeat)</dd></dl></div></Panel>:<Panel title="Headcount coverage" sub="Accounts and reporting"><div className="panel-body"><dl className="kv"><dt>Active employees</dt><dd>{d.people.active}</dd><dt>With sign-in</dt><dd>{d.people.withAccount}</dd><dt>Without reporting manager</dt><dd>{d.people.withoutReportingManager}</dd>{Object.entries(d.people.byStatus).filter(([k])=>k!=='Active').map(([k,v])=><Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl></div></Panel>}
    <Panel title="Closing & payroll readiness"><div className="panel-body"><dl className="kv"><dt>Shift policy engine</dt><dd><Pill tone="warn">Not available</Pill></dd><dt>Period closing</dt><dd><Pill tone="warn">Not available</Pill></dd><dt>Payroll mode</dt><dd><Pill tone="neutral">{d.features.payrollMode==='attendance_only'?'Attendance only':d.features.payrollMode}</Pill></dd></dl><p className="muted" style={{fontSize:11.5,marginBottom:0}}>Payroll exports stay disabled until periods can be sealed.</p></div></Panel>
   </div>
   <QuickActions items={[...(can('people.write')?[{label:'Add employee',icon:UserPlus,onClick:()=>go('hr','people',{action:'add'})}]:[]),...(can('attendance.write')?[{label:'Record punch',icon:Clock3,onClick:()=>go('ops','attendance',{action:'add'})}]:[]),...(ok.leave?[{label:'Leave requests',icon:ListChecks,onClick:()=>to.leave()}]:[]),...(ok.devices?[{label:'Register device',icon:Fingerprint,onClick:()=>go('ops','devices',{action:'add'})}]:[]),...(ok.access?[{label:'Accounts & managers',icon:KeyRound,onClick:()=>to.access()}]:[]),...(can('org.read')&&ws==='hr'?[{label:'Organization',icon:Users,onClick:()=>go('hr','organization')}]:[]),...(can('company.configure')&&ws==='hr'?[{label:'Company settings',icon:KeyRound,onClick:()=>go('hr','company')}]:[])]}/>
  </div>
  :<div className="stack">
   <Kpis label="Leave administration" items={[
    {label:'On leave today',value:d.leave.onLeaveToday,tone:'info'},
    {label:'Pending requests',value:d.leave.pendingRequests,tone:d.leave.pendingRequests?'warn':undefined,sub:d.leave.oldestPendingAt?`Oldest ${ageDays(d.leave.oldestPendingAt)} day(s)`:'None waiting',onClick:ok.leave?()=>to.leave():undefined},
    {label:'Holiday requests',value:d.leave.pendingHolidayRequests,sub:'Pending optional holidays',onClick:ok.leave?()=>to.leave({section:'holidays'}):undefined},
    {label:'Tracked balances',value:d.leave.trackedBalances,sub:`of ${d.people.active} active`,onClick:ok.leave?()=>to.leave({section:'balances'}):undefined},
    {label:'Leave types',value:d.leave.leaveTypes,sub:`${d.leave.accruingTypes} accruing`,onClick:ok.leave?()=>to.leave({section:'types'}):undefined},
    {label:'Last accrual',value:d.leave.lastAccrualPeriod||(d.leave.accruingTypes?'Never':'—'),tone:d.leave.accruingTypes&&!d.leave.lastAccrualPeriod?'warn':undefined,sub:'Month credited',onClick:ok.leave?()=>to.leave({section:'accrual'}):undefined}]}/>
   <Attention items={setup.filter(s=>['cal','lv','mgr','acc'].includes(s.id))} title="Leave exceptions"/>
   <div className="grid g-2">
    <Panel title="Holiday calendar" actions={<button className="link" onClick={()=>to.leave({section:'calendar'})}><CalendarCog size={13}/>Configure</button>}><ul className="plain-list"><li><span>Weekly offs configured</span>{d.leave.calendarConfigured?<Pill tone="ok">Yes</Pill>:<Pill tone="bad">No</Pill>}</li>{d.leave.upcomingHolidays.map(h=><li key={h.holiday_date}><span>{h.name}</span><b className="mono tone-violet">{shortDate(h.holiday_date)}</b></li>)}{!d.leave.upcomingHolidays.length&&<li className="muted">No upcoming holidays configured.</li>}</ul></Panel>
    <Panel title="Leave capabilities" sub="What the current build supports"><ul className="plain-list"><li><span>Requests, approvals, optional holidays</span><Pill tone="ok">Available</Pill></li><li><span>Leave types, ledger balances, adjustments</span><Pill tone="ok">Available</Pill></li><li><span>Monthly / yearly accrual, year-end carry-forward</span><Pill tone="ok">Available</Pill></li><li><span>Withdrawal and cancellation with reversal</span><Pill tone="ok">Available</Pill></li><li><span>Half days, encashment, accrual proration, maker-checker adjustments</span><Pill tone="warn">Not yet</Pill></li></ul></Panel>
   </div>
  </div>}
 </>;
}

type Health={checkedAt:string;application:{name:string;version:string;startedAt:string;uptimeSeconds:number;node:string;environment:string};database:{provider:string;reachable:boolean;error:string|null;latencyMs:number;schemaVersion:number|null;migrations:{version:number;name:string;applied_at:string}[]};security:{activeSessions:number;administrators:number;auditEvents24h:number;setupKeyPresent:boolean;mfa:string;sso:string};backup:{configured:boolean;lastVerifiedRestore:string|null};jobs:{scheduler:string};gateway:{monitoring:string}};
const up=(s:number)=>s<3600?`${Math.floor(s/60)}m`:s<86400?`${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m`:`${Math.floor(s/86400)}d ${Math.floor(s%86400/3600)}h`;
export const loadHealth=()=>api<Health>('/system/health');

export function SystemDashboard(){
 const h=useData(loadHealth,[]),d=h.data;
 const alerts:AttentionItem[]=d?[
  ...(!d.database.reachable?[{id:'db',severity:'bad' as const,text:'Database is not reachable'}]:[]),
  ...(d.security.setupKeyPresent?[{id:'key',severity:'bad' as const,text:'INATTEND_SETUP_KEY is still set after setup. Remove it from the API environment and restart.'}]:[]),
  ...(!d.backup.configured?[{id:'bk',text:'No backup schedule or verified restore is configured'}]:[]),
  ...(d.security.mfa!=='enabled'?[{id:'mfa',text:'Multi-factor authentication is not implemented'}]:[])
 ]:[];
 return <>
  <div className="greet"><h1>System administration</h1><span>Application reliability and security <Refreshed at={h.refreshedAt} onRefresh={h.reload}/></span></div>
   {h.error?<Panel><ErrorState error={h.error} retry={h.reload}/></Panel>:h.loading||!d?<Panel><Loading rows={5}/></Panel>:<div className="stack">
   <Kpis label="Service health" items={[
    {label:'Application',value:'Running',tone:'ok',sub:`v${d.application.version} · up ${up(d.application.uptimeSeconds)}`},
    {label:'Database',value:d.database.reachable?'Reachable':'Down',tone:d.database.reachable?'ok':'bad',sub:`${d.database.provider} · ${d.database.latencyMs} ms`},
    {label:'Schema version',value:d.database.schemaVersion??'—',sub:`${d.database.migrations.length} migrations applied`},
    {label:'Active sessions',value:d.security.activeSessions,sub:`${d.security.administrators} administrator account(s)`},
    {label:'Audit events · 24h',value:d.security.auditEvents24h,tone:'accent'},
    {label:'Last verified restore',value:d.backup.lastVerifiedRestore,sub:'Backups not configured'}]}/>
   <Attention items={alerts} title="Security & operations alerts"/>
   <div className="health">
    <Panel><h3><span><ServerCog size={14}/> Application</span><Pill tone="ok">Up</Pill></h3><dl className="kv"><dt>Version</dt><dd>{d.application.version}</dd><dt>Runtime</dt><dd>{d.application.node}</dd><dt>Environment</dt><dd>{d.application.environment}</dd><dt>Started</dt><dd>{dateTime(d.application.startedAt)}</dd></dl></Panel>
    <Panel><h3><span><Database size={14}/> Database</span><Pill tone={d.database.reachable?'ok':'bad'}>{d.database.reachable?'Connected':'Error'}</Pill></h3><dl className="kv"><dt>Provider</dt><dd>{d.database.provider}</dd><dt>Latency</dt><dd>{d.database.latencyMs} ms</dd><dt>Schema</dt><dd>v{d.database.schemaVersion}</dd><dt>Last migration</dt><dd>{d.database.migrations.at(-1)?.name||'—'}</dd></dl></Panel>
    <Panel><h3><span><ShieldAlert size={14}/> Identity & security</span><Pill tone={d.security.setupKeyPresent?'bad':'ok'}>{d.security.setupKeyPresent?'Action needed':'OK'}</Pill></h3><dl className="kv"><dt>Authentication</dt><dd>Local password</dd><dt>MFA</dt><dd>Not implemented</dd><dt>SSO</dt><dd>Not implemented</dd><dt>Setup key present</dt><dd>{d.security.setupKeyPresent?'Yes':'No'}</dd></dl></Panel>
    <Panel><h3><span><HardDrive size={14}/> Backup & jobs</span><Pill tone="warn">Not configured</Pill></h3><dl className="kv"><dt>Backup schedule</dt><dd>None</dd><dt>Verified restore</dt><dd>Never</dd><dt>Job scheduler</dt><dd>Not implemented</dd><dt>Gateway monitoring</dt><dd>Not implemented</dd></dl></Panel>
   </div>
   <Panel title="Applied migrations"><div className="table-scroll"><table><thead><tr><th>Version</th><th>Name</th><th>Applied</th></tr></thead><tbody>{d.database.migrations.map(m=><tr key={m.version}><td className="mono">{m.version}</td><td>{m.name}</td><td className="mono">{dateTime(m.applied_at)}</td></tr>)}</tbody></table></div></Panel>
   <QuickActions items={[{label:'Administrator roles',icon:ShieldAlert,onClick:()=>go('system','admins')}]}/>
  </div>}
 </>;
}
