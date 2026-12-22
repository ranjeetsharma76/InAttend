import {WeeklyOffConflictReview} from '../features/onboarding/WeeklyOffConflictReview';
import {OutcomeReviewWorkspace} from '../features/digest/OutcomeReviewWorkspace';
import {Blocks,Building2,CalendarDays,CalendarRange,ClipboardCheck,Clock3,Database,Download,FileSpreadsheet,Fingerprint,GitPullRequest,HardDrive,KeyRound,Laptop,ListChecks,Lock,ServerCog,ShieldAlert,ShieldCheck,TabletSmartphone,Trash2,UserMinus,UserPlus,Users} from 'lucide-react';
import {Fragment,useState,type FormEvent} from 'react';
import {api,storedCompany} from '../api';
import {CompanySetupChecklist} from '../components/CompanySetupChecklist';
import {ExportMenu} from '../components/ExportMenu';
import {notifyToast} from '../components/Toast';
import {AllClear,Attention,Dialog,ErrorState,Kpis,Loading,Panel,Pill,QuickActions,Refreshed,useData,type AttentionItem} from '../components/ui';
import {go} from '../lib/router';
import {useApp} from '../lib/context';
import {ageDays,dateTime,dayWindow,qs,shortDate} from '../lib/time';
import {triggerBlobDownload} from '../lib/zipBuilder';

export type Operations={people:{active:number;byStatus:Record<string,number>;withAccount:number;withoutReportingManager:number};
 attendance:{punches:number;employeesWithPunch:number;currentlyIn:number;evidenceExceptions:number;bySource:Record<string,number>;lastPunchAt:string|null;shiftPolicyConfigured:boolean};
 devices:{registered:number;withCredential:number;withMappings:number;eventsInWindow:number;lastEventReceivedAt:string|null;online:number|null;offline:number|null;kiosksOnline?:number;kiosksOffline?:number;heldEvents:number;rejectedEvents:number;duplicateEvents:number;conflictingEvents:number}|null;
 leave:{pendingRequests:number;oldestPendingAt:string|null;pendingHolidayRequests:number;onLeaveToday:number;calendarConfigured:boolean;upcomingHolidays:{holiday_date:string;name:string}[];trackedBalances:number;leaveTypes:number;accruingTypes:number;lastAccrualPeriod:string|null};
 lifecycle?:{activeOffboardings:number;mandatoryPolicies:number;pendingPolicySignoffs:number;pendingPolicyEmployees:number;onboardingInProgress:number}|null;
 features:{leave:boolean;payrollMode:string;setupMode:string};
 payroll:{enabled:boolean};closing:{available:boolean}};
export const loadOperations=()=>{const d=dayWindow();return api<Operations>(`/dashboard/operations?${qs({from:d.from,to:d.to,date:d.date})}`)};
const pct=(a:number,b:number)=>b?`${Math.round(a/b*100)}%`:'—';

export function OperationsDashboard({ws}:{ws:'hr'|'ops'}){
 const {can,moduleOn}=useApp(),o=useData(loadOperations,[]),d=o.data,dv=d?.devices,lc=d?.lifecycle;
 const to={people:()=>go('hr','people'),policies:()=>go('hr','policies'),offboarding:()=>go('hr','offboarding'),assets:()=>go('hr','assets'),access:(p?:Record<string,string>)=>go('hr','access',p),attendance:()=>go('ops','attendance'),shifts:()=>go('ops','shifts'),payroll:()=>go(ws,'payroll'),devices:(p?:Record<string,string>)=>go('system','devices',p),kiosk:()=>go('system','kiosk'),leave:(p?:Record<string,string>)=>go(ws,'leave',p)};
 const ok={ops:can('attendance.write')||can('payroll.prepare'),people:can('people.read')&&can('people.write'),policies:can('people.read')||can('org.read'),offboarding:can('people.read')||can('payroll.read'),assets:can('people.read')&&moduleOn('assets'),access:can('access.employees'),attendance:can('attendance.read')&&(can('attendance.write')||can('payroll.prepare')),shifts:can('attendance.read')&&(can('attendance.write')||can('payroll.prepare')),payroll:can('payroll.read')&&(moduleOn('period_close')||moduleOn('payroll')),devices:can('devices.manage')&&moduleOn('devices'),kiosk:(can('kiosk.manage')||can('devices.manage'))&&moduleOn('devices'),leave:can('leave.read')&&moduleOn('leave')};
 const setup:AttentionItem[]=d?[
  ...(!d.leave.calendarConfigured&&d.features.leave?[{id:'cal',severity:'bad' as const,text:'Weekly offs are not configured, so leave requests are blocked',action:'Configure',onAction:ok.leave?()=>to.leave({section:'calendar'}):undefined}]:[]),
  ...(dv&&(dv.offline||0)>0?[{id:'dev-off',severity:'bad' as const,text:<><b>{dv.offline}</b> biometric terminal(s) offline (no recent heartbeat)</>,action:'Devices',onAction:ok.devices?()=>to.devices():undefined}]:[]),
  ...(dv&&(dv.kiosksOffline||0)>0?[{id:'kiosk-off',severity:'warn' as const,text:<><b>{dv.kiosksOffline}</b> site kiosk terminal(s) offline</>,action:'Site Kiosk',onAction:ok.kiosk?to.kiosk:undefined}]:[]),
  ...(ws==='hr'&&lc&&lc.pendingPolicySignoffs>0?[{id:'pol',text:<><b>{lc.pendingPolicySignoffs}</b> pending mandatory policy sign-off(s) across <b>{lc.pendingPolicyEmployees}</b> employee(s)</>,action:'Policies',onAction:ok.policies?to.policies:undefined}]:[]),
  ...(ws==='hr'&&lc&&lc.activeOffboardings>0?[{id:'off',text:<><b>{lc.activeOffboardings}</b> active employee offboarding clearance case(s) in progress</>,action:'Offboarding',onAction:ok.offboarding?to.offboarding:undefined}]:[]),
  ...(d.people.active-d.people.withAccount>0?[{id:'acc',text:<><b>{d.people.active-d.people.withAccount}</b> active employee(s) have no sign-in account (they can still punch on mapped devices)</>,action:'Accounts',onAction:ok.access?()=>to.access():undefined}]:[]),
  ...(d.people.withoutReportingManager>0?[{id:'mgr',text:<><b>{d.people.withoutReportingManager}</b> active employee(s) have no reporting manager; their leave requests cannot be submitted</>,action:'Assign',onAction:ok.access?()=>to.access():undefined}]:[]),
  ...(dv&&dv.heldEvents>0?[{id:'held',severity:'bad' as const,text:<><b>{dv.heldEvents}</b> device punch(es) held: device user code not mapped to an employee</>,action:'Resolve',onAction:ok.devices?()=>to.devices({section:'events'}):undefined}]:[]),
  ...(dv&&dv.rejectedEvents>0?[{id:'rej',text:<><b>{dv.rejectedEvents}</b> device event(s) rejected today</>,action:'Review',onAction:ok.devices?()=>to.devices({section:'events'}):undefined}]:[]),
  ...(d.features.leave&&d.leave.accruingTypes>0&&(!d.leave.lastAccrualPeriod||d.leave.lastAccrualPeriod<new Date().toISOString().slice(0,7))?[{id:'accrual',text:<>Leave accrual has not been run for {new Date().toISOString().slice(0,7)}{d.leave.lastAccrualPeriod?` (last: ${d.leave.lastAccrualPeriod})`:''}</>,action:'Run accrual',onAction:ok.leave?()=>to.leave({section:'accrual'}):undefined}]:[]),
  ...(dv&&dv.registered-dv.withCredential>0?[{id:'cred',text:<><b>{dv.registered-dv.withCredential}</b> device(s) have no ingestion credential</>,action:'Devices',onAction:ok.devices?()=>to.devices():undefined}]:[]),
  ...(d.features.leave&&d.leave.pendingRequests?[{id:'lv',text:<><b>{d.leave.pendingRequests}</b> leave request(s) pending · oldest {ageDays(d.leave.oldestPendingAt)} day(s)</>,action:'Leave Mgmt',onAction:ok.leave?()=>to.leave():undefined}]:[]),
  ...(d.attendance.evidenceExceptions?[{id:'ex',text:<><b>{d.attendance.evidenceExceptions}</b> employee(s) with unpaired punches today</>,action:'Evidence',onAction:ok.attendance?()=>to.attendance():undefined}]:[])
 ]:[];

 const pendingLeaveTotal=(d?.leave.pendingRequests||0)+(d?.leave.pendingHolidayRequests||0);

 return <>
  <section className="welcome-card" aria-label="Workspace overview">
   <div><div className="welcome-label">{ws==='hr'?'HR Administration':'Attendance Operations'}</div><h1>{ws==='hr'?'HR overview':'Attendance operations centre'}</h1><p>Organization-wide workforce presence, leave health, exceptions and closing readiness · today</p></div>
   <Refreshed at={o.refreshedAt} onRefresh={o.reload}/>
  </section>
  {ws==='ops'&&can('attendance.write')&&<><OutcomeReviewWorkspace/><WeeklyOffConflictReview/></>}
  {o.error?<Panel><ErrorState error={o.error} retry={o.reload}/></Panel>:o.loading||!d?<Panel><Loading rows={5}/></Panel>:<div className="stack">
   <Kpis label="Workforce today" items={[
    {label:'Active employees',value:d.people.active,tone:'neutral',sub:`${d.people.withAccount} with sign-in`,icon:Users,onClick:ok.people?to.people:undefined},
    {label:'Punched today',value:d.attendance.employeesWithPunch,tone:'ok',sub:`${pct(d.attendance.employeesWithPunch,d.people.active)} of active`,icon:Clock3,onClick:ok.attendance?to.attendance:undefined},
    {label:'Currently in',value:d.attendance.currentlyIn,tone:'accent',sub:`${d.attendance.punches} total swipes`,icon:Clock3,onClick:ok.attendance?to.attendance:undefined},
    ...(d.features.leave?[
     {label:'On leave today',value:d.leave.onLeaveToday,tone:'info' as const,sub:`${d.leave.trackedBalances} tracked balances`,icon:CalendarDays,onClick:ok.leave?()=>to.leave({section:'away'}):undefined},
     {label:'Pending leave',value:pendingLeaveTotal,tone:pendingLeaveTotal?'warn' as const:'ok' as const,sub:d.leave.pendingHolidayRequests?`${d.leave.pendingRequests} leave · ${d.leave.pendingHolidayRequests} hol`:d.leave.oldestPendingAt?`Oldest ${ageDays(d.leave.oldestPendingAt)}d`:'All clear',icon:ListChecks,onClick:ok.leave?()=>to.leave():undefined}
    ]:[
     {label:'Active accounts',value:d.people.withAccount,tone:'info' as const,sub:`${d.people.withoutReportingManager} without manager`,icon:KeyRound,onClick:ok.access?()=>to.access():undefined},
     {label:'Devices online',value:dv?(dv.online??dv.withCredential):0,tone:dv&&(dv.offline||0)>0?'warn' as const:'violet' as const,sub:dv?`${dv.offline||0} offline · ${dv.eventsInWindow} events`:'System Admin hardware',icon:Fingerprint,onClick:ok.devices?()=>to.devices():undefined}
    ]),
    {label:'Evidence exceptions',value:d.attendance.evidenceExceptions,tone:d.attendance.evidenceExceptions?'bad':'neutral',sub:'Unpaired punches today',onClick:ok.attendance?to.attendance:undefined}
   ]}/>
   <Attention items={setup} title="Setup & exceptions"/>{!setup.length&&<AllClear/>}
   <div className="grid g-3">
    <Panel title="Punch intake" sub="Today, by source" actions={ok.attendance?<button className="link" onClick={to.attendance}>Attendance →</button>:undefined}><div className="panel-body"><dl className="kv"><dt>Punches today</dt><dd>{d.attendance.punches}</dd>{Object.entries(d.attendance.bySource).map(([k,v])=><Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}<dt>Latest punch</dt><dd>{dateTime(d.attendance.lastPunchAt)}</dd></dl></div></Panel>
    {dv&&ok.devices?<Panel title="Device & kiosk health" sub="Managed in System Administration" actions={<button className="link" onClick={()=>to.devices()}>Devices →</button>}><div className="panel-body"><dl className="kv"><dt>Registered devices</dt><dd>{dv.registered} ({dv.online??0} online · <span className={(dv.offline||0)?'tone-bad':''}>{dv.offline??0} offline</span>)</dd><dt>Site kiosks</dt><dd>{dv.kiosksOnline??0} online · <span className={(dv.kiosksOffline||0)?'tone-warn':''}>{dv.kiosksOffline??0} offline</span></dd><dt>With mappings</dt><dd>{dv.withMappings}</dd><dt>Events today</dt><dd>{dv.eventsInWindow}</dd><dt>Last event received</dt><dd>{dateTime(dv.lastEventReceivedAt)}</dd><dt>Held (unmapped)</dt><dd className={dv.heldEvents?'tone-bad':''}>{dv.heldEvents}</dd><dt>Rejected today</dt><dd>{dv.rejectedEvents}</dd></dl></div></Panel>:<Panel title="Headcount & lifecycle" sub="Accounts, onboarding & exits" actions={ok.policies?<button className="link" onClick={to.policies}>Policies →</button>:undefined}><div className="panel-body"><dl className="kv"><dt>Active employees</dt><dd>{d.people.active}</dd><dt>With sign-in</dt><dd>{d.people.withAccount}</dd><dt>Without reporting manager</dt><dd>{d.people.withoutReportingManager}</dd>{lc&&<><dt>Pending policy sign-offs</dt><dd className={lc.pendingPolicySignoffs?'tone-warn':''}>{lc.pendingPolicySignoffs}</dd><dt>Active offboardings</dt><dd>{lc.activeOffboardings}</dd><dt>Onboarding in progress</dt><dd>{lc.onboardingInProgress}</dd></>}{Object.entries(d.people.byStatus).filter(([k])=>k!=='Active').map(([k,v])=><Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl></div></Panel>}
    <Panel title="Leave & payroll readiness" sub="Policies, holidays & closing" actions={ok.payroll?<button className="link" onClick={to.payroll}>Payroll &amp; Closing →</button>:undefined}><div className="panel-body"><dl className="kv"><dt>Payroll mode</dt><dd><Pill tone="info">{d.features.payrollMode==='attendance_only'?'Attendance handoff':d.features.payrollMode}</Pill></dd>{d.features.leave&&<><dt>Leave types</dt><dd>{d.leave.leaveTypes} ({d.leave.accruingTypes} accruing)</dd><dt>Last accrual</dt><dd className="mono">{d.leave.lastAccrualPeriod||'Not run'}</dd><dt>Next holiday</dt><dd>{d.leave.upcomingHolidays[0]?`${d.leave.upcomingHolidays[0].name} (${shortDate(d.leave.upcomingHolidays[0].holiday_date)})`:'None scheduled'}</dd></>}</dl></div></Panel>
   </div>
   <QuickActions items={[...(can('people.write')?[{label:'Add employee',icon:UserPlus,onClick:()=>go('hr','people',{action:'add'})}]:[]),...(ws==='hr'&&ok.policies?[{label:'Policies & onboarding',icon:ClipboardCheck,onClick:to.policies}]:[]),...(ws==='hr'&&ok.offboarding?[{label:'Offboarding & exits',icon:UserMinus,onClick:to.offboarding}]:[]),...(ws==='hr'&&ok.assets?[{label:'IT & physical assets',icon:Laptop,onClick:to.assets}]:[]),...(ok.shifts&&moduleOn('shifts')?[{label:'Shifts & rosters',icon:CalendarRange,onClick:to.shifts}]:[]),...(ok.payroll?[{label:'Payroll & closing',icon:FileSpreadsheet,onClick:to.payroll}]:[]),...(can('attendance.write')?[{label:'Record punch',icon:Clock3,onClick:()=>go('ops','attendance',{action:'add'})}]:[]),...(ok.leave&&d.features.leave?[{label:'Leave management',icon:CalendarDays,onClick:()=>to.leave()}]:[]),...(ok.devices?[{label:'Biometric devices',icon:Fingerprint,onClick:()=>go('system','devices',{action:'add'})}]:[]),...(ok.access?[{label:'Accounts & managers',icon:KeyRound,onClick:()=>to.access()}]:[]),...(can('org.read')&&ws==='hr'?[{label:'Organization',icon:Building2,onClick:()=>go('hr','organization')}]:[])]}/>
   {ws==='hr'&&<CompanySetupChecklist compact/>}
   <Panel title={ws==='hr'?'HR workspaces':'Operations consoles'} sub="Direct entry into daily modules" className="workspace-hub"><div className="workspace-cards">
    {ok.people&&<button className="workspace-attendance" onClick={to.people}><span className="workspace-card-title"><span className="workspace-icon"><Users size={19}/></span><strong>Employee Directory</strong></span><span className="workspace-description">Profiles, onboarding, transfers and separations</span><span className="workspace-link">Open →</span></button>}
    {ws==='hr'&&ok.policies?<button className="workspace-leave" onClick={to.policies}><span className="workspace-card-title"><span className="workspace-icon"><ClipboardCheck size={19}/></span><strong>Policies &amp; Pre-Boarding</strong></span><span className="workspace-description">Company handbooks, digital sign-offs and Day-1 checklists</span><span className="workspace-link">Open →</span></button>:ok.leave&&d.features.leave&&<button className="workspace-leave" onClick={()=>to.leave()}><span className="workspace-card-title"><span className="workspace-icon"><CalendarDays size={19}/></span><strong>Leave Management</strong></span><span className="workspace-description">Leave policies, accruals, Who’s Away and balances</span><span className="workspace-link">Open →</span></button>}
    {ws==='hr'&&ok.offboarding?<button className="workspace-ops" onClick={to.offboarding}><span className="workspace-card-title"><span className="workspace-icon"><UserMinus size={19}/></span><strong>Offboarding &amp; F&amp;F</strong></span><span className="workspace-description">Asset returns, access revocation, loan closure and settlements</span><span className="workspace-link">Open →</span></button>:ok.payroll&&<button className="workspace-ops" onClick={to.payroll}><span className="workspace-card-title"><span className="workspace-icon"><FileSpreadsheet size={19}/></span><strong>Payroll &amp; Closing</strong></span><span className="workspace-description">Monthly runs, reconciliation, payslips and exports</span><span className="workspace-link">Open →</span></button>}
    {ws==='hr'&&ok.assets?<button className="workspace-admin" onClick={to.assets}><span className="workspace-card-title"><span className="workspace-icon"><Laptop size={19}/></span><strong>IT &amp; Physical Assets</strong></span><span className="workspace-description">Laptops, SIMs, ID cards and exit clearance holds</span><span className="workspace-link">Open →</span></button>:ws==='ops'&&ok.shifts&&moduleOn('shifts')&&<button className="workspace-admin" onClick={to.shifts}><span className="workspace-card-title"><span className="workspace-icon"><CalendarRange size={19}/></span><strong>Shifts &amp; Rosters</strong></span><span className="workspace-description">Shift masters, schedules and roster publication</span><span className="workspace-link">Open →</span></button>}
   </div></Panel>
  </div>}
 </>;
}

type DatabaseDetails={provider:string;databaseName:string|null;server:string|null;port:number|null;encrypt:boolean|null;trustServerCertificate:boolean|null;trustedTenantRouting:boolean;rlsPolicies:number|null;recoveryModel?:string|null;identities:{singleLogin:boolean;bootstrapLogin:string|null;runtimeLogin:string|null;companyLogins:{companyId:string;login:string}[]}|null;lifecycle:{state:string;locked:boolean;completedAt:string|null};mssqlBackup:{accessible:boolean;lastFullBackupAt:string|null;lastLogBackupAt:string|null;lastBackupSizeMb:number|null;backupCommand:string;verifyCommand:string|null}|null};
type Health={checkedAt:string;application:{name:string;version:string;startedAt:string;uptimeSeconds:number;node:string;environment:string};database:{provider:string;supportedProviders?:string[];reachable:boolean;error:string|null;latencyMs:number;walMode?:boolean|null;schemaVersion:number|null;migrations:{version:number;name:string;applied_at:string}[]};databaseDetails?:DatabaseDetails|null;security:{activeSessions:number;expiredSessions?:number;administrators:number;auditEvents24h:number;setupKeyPresent:boolean;mfa:string;mfaEnforced?:boolean;enrolledMfaUsers?:number;ipAllowlistRules?:number;sso:string};hardware?:{devicesRegistered:number;devicesOnline:number;devicesOffline:number;kiosksOnline:number;kiosksOffline:number;heldEvents:number}|null;backup:{configured:boolean;supported?:boolean;cadence?:string;retentionDays?:number;notifyEmail?:string|null;lastBackupAt?:string|null;lastVerifiedRestore:string|null;lastChecksum?:string|null};jobs:{scheduler:string};gateway:{monitoring:string}};
const up=(s:number)=>s<3600?`${Math.floor(s/60)}m`:s<86400?`${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m`:`${Math.floor(s/86400)}d ${Math.floor(s%86400/3600)}h`;
export const loadHealth=()=>api<Health>('/system/health');

export function SystemDashboard(){
 const {can,moduleOn}=useApp();
 const h=useData(loadHealth,[]),d=h.data,hw=d?.hardware;
 const [pruning,setPruning]=useState(false);
 const [backingUp,setBackingUp]=useState(false);
 const [verifying,setVerifying]=useState(false);
 const [exportingJson,setExportingJson]=useState(false);
 const [schedOpen,setSchedOpen]=useState(false);
 const [schedCadence,setSchedCadence]=useState<'off'|'daily'|'weekly'>('daily');
 const [schedRetention,setSchedRetention]=useState(30);
 const [schedEmail,setSchedEmail]=useState('');
 const [savingSched,setSavingSched]=useState(false);

 async function pruneSessions(){
  setPruning(true);
  try{
   const res=await api<{pruned:number}>('/system/maintenance/prune-sessions',{method:'POST'});
   notifyToast(res.pruned?`Purged ${res.pruned} expired session(s).`:'No expired sessions to purge.',res.pruned?'ok':'info');
   await h.reload();
  }catch(err){
   notifyToast((err as Error)?.message||'Failed to purge expired sessions.','bad');
  }finally{
   setPruning(false);
  }
 }

 async function downloadDbBackup(){
  setBackingUp(true);
  try{
   const companyHeader=storedCompany();
   const res=await fetch('/api/system/maintenance/backup',{method:'GET',credentials:'same-origin',headers:companyHeader?{'X-Company-Id':companyHeader}:{}});
   if(!res.ok){
    const txt=await res.text();
    let msg='Database backup failed.';
    try{const j=JSON.parse(txt);if(j?.error)msg=j.error;}catch{/* ignore */}
    throw new Error(msg);
   }
   const blob=await res.blob();
   const disp=res.headers.get('Content-Disposition')||'';
   const m=disp.match(/filename="?([^"]+)"?/i);
   const filename=m?.[1]||`inattend-backup-${new Date().toISOString().slice(0,10)}.sqlite`;
   triggerBlobDownload(blob,filename);
   notifyToast(`Downloaded database snapshot (${filename}).`,'ok');
   await h.reload();
  }catch(err){
   notifyToast((err as Error)?.message||'Failed to download database backup.','bad');
  }finally{
   setBackingUp(false);
  }
 }

 async function verifyRestore(){
  setVerifying(true);
  try{
   const res=await api<{ok:boolean;checksum:string;verifiedAt:string}>('/system/maintenance/verify-restore',{method:'POST'});
   notifyToast(res.ok?`Restore integrity verified (SHA-256 ${res.checksum.slice(0,12)}…).`:'Integrity check reported issues.',res.ok?'ok':'bad');
   await h.reload();
  }catch(err){
   notifyToast((err as Error)?.message||'Failed to verify backup integrity.','bad');
  }finally{
   setVerifying(false);
  }
 }

 async function downloadCompanyJson(){
  setExportingJson(true);
  try{
   const companyHeader=storedCompany();
   const res=await fetch('/api/system/maintenance/export-json',{method:'GET',credentials:'same-origin',headers:companyHeader?{'X-Company-Id':companyHeader}:{}});
   if(!res.ok){
    const txt=await res.text();
    let msg='Company JSON export failed.';
    try{const j=JSON.parse(txt);if(j?.error)msg=j.error;}catch{/* ignore */}
    throw new Error(msg);
   }
   const blob=await res.blob();
   const disp=res.headers.get('Content-Disposition')||'';
   const m=disp.match(/filename="?([^"]+)"?/i);
   const filename=m?.[1]||`inattend-company-export-${new Date().toISOString().slice(0,10)}.json`;
   triggerBlobDownload(blob,filename);
   const sha=res.headers.get('X-Backup-SHA256')||'';
   notifyToast(`Exported sanitized company JSON (${sha?`SHA-256 ${sha.slice(0,10)}…`:filename}).`,'ok');
  }catch(err){
   notifyToast((err as Error)?.message||'Failed to export company JSON archive.','bad');
  }finally{
   setExportingJson(false);
  }
 }

 function openScheduleDialog(){
  setSchedCadence(d?.backup?.configured?((d?.backup?.cadence as 'daily'|'weekly')||'daily'):'off');
  setSchedRetention(d?.backup?.retentionDays||30);
  setSchedEmail(d?.backup?.notifyEmail||'');
  setSchedOpen(true);
 }

 async function saveSchedule(e:FormEvent){
  e.preventDefault();
  setSavingSched(true);
  try{
   const enabled=schedCadence!=='off';
   const cadence=schedCadence==='off'?'daily':schedCadence;
   await api('/system/maintenance/backup-schedule',{
    method:'PUT',
    body:JSON.stringify({enabled,cadence,retentionDays:Number(schedRetention),notifyEmail:schedEmail.trim()})
   });
   notifyToast(enabled?`Backup schedule saved (${cadence}, retain ${schedRetention} days).`:'Automated backup schedule paused.', 'ok');
   setSchedOpen(false);
   await h.reload();
  }catch(err){
   notifyToast((err as Error)?.message||'Failed to save backup schedule.','bad');
  }finally{
   setSavingSched(false);
  }
 }

 const devicesOn=moduleOn('devices');
 const alerts:AttentionItem[]=d?[
  ...(!d.database.reachable?[{id:'db',severity:'bad' as const,text:'Database is not reachable'}]:[]),
  ...(d.security.setupKeyPresent?[{id:'key',severity:'bad' as const,text:'INATTEND_SETUP_KEY is still set after setup. Remove it from the API environment and restart.'}]:[]),
  ...(devicesOn&&hw&&hw.heldEvents>0&&can('devices.manage')?[{id:'held',severity:'bad' as const,text:<><b>{hw.heldEvents}</b> biometric punch(es) held for user mapping</>,action:'Event Queue',onAction:()=>go('system','devices',{section:'events'})}]:[]),
  ...(devicesOn&&hw&&hw.devicesOffline>0&&can('devices.manage')?[{id:'dev-off',severity:'bad' as const,text:<><b>{hw.devicesOffline}</b> biometric terminal(s) offline</>,action:'Devices',onAction:()=>go('system','devices')}]:[]),
  ...(devicesOn&&hw&&hw.kiosksOffline>0&&(can('kiosk.manage')||can('devices.manage'))?[{id:'kiosk-off',severity:'warn' as const,text:<><b>{hw.kiosksOffline}</b> site kiosk terminal(s) offline</>,action:'Site Kiosk',onAction:()=>go('system','kiosk')}]:[]),
  ...(d.database.provider!=='mssql'&&!d.backup.configured&&!d.backup.supported?[{id:'bk',text:'No backup schedule or verified restore is configured'}]:[]),
  ...(d.security.mfa!=='enabled'?[{id:'mfa',text:'Enable TOTP 2FA policy for administrators under Security & Access',action:'Configure',onAction:()=>go('system','security')}]:[])
 ]:[];
 return <>
  <section className="welcome-card" aria-label="System administration">
   <div><div className="welcome-label">System Administration</div><h1>Platform health, hardware &amp; security</h1><p>Application runtime, biometric terminals, site kiosks, database migrations, active sessions and access governance</p></div>
   <Refreshed at={h.refreshedAt} onRefresh={h.reload}/>
  </section>
   {h.error?<Panel><ErrorState error={h.error} retry={h.reload}/></Panel>:h.loading||!d?<Panel><Loading rows={5}/></Panel>:<div className="stack">
   <Kpis label="Service health" items={[
    {label:'Application',value:'Running',tone:'ok',sub:`v${d.application.version} · up ${up(d.application.uptimeSeconds)}`},
    {label:'Database',value:d.database.reachable?'Reachable':'Down',tone:d.database.reachable?'accent':'bad',sub:`${d.database.provider}${d.database.walMode?' (WAL)':''} · ${d.database.latencyMs} ms`},
    {label:'Schema version',value:d.database.schemaVersion??'—',tone:'violet',sub:`${d.database.migrations.length} migrations applied`},
    ...(devicesOn&&hw&&can('devices.manage')?[{label:'Biometric devices',value:hw.devicesRegistered,tone:hw.devicesOffline||hw.heldEvents?'warn' as const:'ok' as const,sub:`${hw.devicesOnline} online · ${hw.heldEvents} held`,icon:Fingerprint,onClick:()=>go('system','devices')}]:[]),
    {label:'Active sessions',value:d.security.activeSessions,tone:'info',sub:`${d.security.expiredSessions??0} expired · ${d.security.administrators} admin(s)`},
    {label:'Audit events · 24h',value:d.security.auditEvents24h,tone:'warn',sub:'Open audit trail',onClick:()=>go('system','audit')},
    {label:'2FA enrolled',value:d.security.enrolledMfaUsers??0,tone:d.security.mfa==='enabled'?'ok':'neutral',sub:d.security.mfaEnforced?'Required for admins':'TOTP available'}]}/>
   <Attention items={alerts} title="Security & operations alerts"/>
   <div className="health">
    <Panel><h3><span><ServerCog size={14}/> Application</span><Pill tone="ok">Up</Pill></h3><dl className="kv"><dt>Version</dt><dd>{d.application.version}</dd><dt>Runtime</dt><dd>{d.application.node}</dd><dt>Environment</dt><dd>{d.application.environment}</dd><dt>Started</dt><dd>{dateTime(d.application.startedAt)}</dd></dl></Panel>
    <Panel><h3><span><Database size={14}/> Database</span><Pill tone={d.database.reachable?'ok':'bad'}>{d.database.reachable?'Connected':'Error'}</Pill></h3><dl className="kv"><dt>Active provider</dt><dd className="mono">{d.database.provider}{d.database.walMode?' · WAL':''}</dd><dt>Supported engines</dt><dd className="mono">{(d.database.supportedProviders||['sqlite','postgres','mssql','mysql']).join(', ')}</dd><dt>Latency</dt><dd className="mono">{d.database.latencyMs} ms</dd><dt>Schema</dt><dd className="mono">v{d.database.schemaVersion}</dd></dl></Panel>
    <Panel>
     <h3><span><ShieldAlert size={14}/> Identity &amp; security</span><Pill tone={d.security.setupKeyPresent?'bad':'ok'}>{d.security.setupKeyPresent?'Action needed':'OK'}</Pill></h3>
     <dl className="kv">
      <dt>Authentication</dt><dd>Password + TOTP 2FA</dd>
      <dt>Admin 2FA policy</dt><dd>{d.security.mfaEnforced?'Required':'Optional'}</dd>
      <dt>IP allowlist</dt><dd>{d.security.ipAllowlistRules?`${d.security.ipAllowlistRules} active rule(s)`:'Open (unrestricted)'}</dd>
      <dt>Expired sessions</dt><dd className="mono">{d.security.expiredSessions??0}</dd>
     </dl>
     {can('access.admins')&&<div style={{marginTop:10,display:'flex',justifyContent:'flex-end'}}>
      <button type="button" className="button sm" disabled={pruning} onClick={()=>void pruneSessions()}><Trash2 size={13}/>{pruning?'Purging…':'Purge expired sessions'}</button>
     </div>}
    </Panel>
    <Panel>
     <h3><span><HardDrive size={14}/> Operations &amp; gateway</span><Pill tone={hw&&(hw.devicesOffline||hw.heldEvents)?'warn':'info'}>{hw&&(hw.devicesOffline||hw.heldEvents)?'Attention':'Active'}</Pill></h3>
     <dl className="kv">
      <dt>Biometric terminals</dt><dd>{hw?`${hw.devicesRegistered} (${hw.devicesOnline} online · ${hw.devicesOffline} offline)`:'Heartbeat tracking'}</dd>
      <dt>Site kiosks</dt><dd>{hw?`${hw.kiosksOnline} online · ${hw.kiosksOffline} offline`:'—'}</dd>
      <dt>Backup schedule</dt><dd>{d.database.provider==='mssql'?'Check SQL Server Agent':d.backup.configured?`${d.backup.cadence||'daily'} · ${d.backup.retentionDays||30}d retention`:'Not scheduled'}</dd>
      <dt>Recovery checks</dt><dd>{d.database.provider==='mssql'?'See external restore records':d.backup.lastVerifiedRestore?dateTime(d.backup.lastVerifiedRestore):'Not verified yet'}</dd>
     </dl>
     {can('access.admins')&&<div style={{marginTop:10,display:'flex',justifyContent:'flex-end',gap:6,flexWrap:'wrap'}}>
      {d.database.provider!=='mssql'&&<>
      <button type="button" className="button sm" onClick={openScheduleDialog}><CalendarDays size={13}/>Schedule</button>
      <button type="button" className="button sm" disabled={verifying} onClick={()=>void verifyRestore()}><ShieldCheck size={13}/>{verifying?'Verifying…':'Verify integrity'}</button>
      </>}
      <button type="button" className="button sm" disabled={exportingJson} onClick={()=>void downloadCompanyJson()}><FileSpreadsheet size={13}/>{exportingJson?'Exporting…':'Export JSON'}</button>
      {d.backup.supported&&<button type="button" className="button sm primary" disabled={backingUp} onClick={()=>void downloadDbBackup()}><Download size={13}/>{backingUp?'Creating…':'SQLite Backup'}</button>}
     </div>}
    </Panel>
   </div>
   <Dialog open={schedOpen} onClose={()=>setSchedOpen(false)} title="Configure Backup Schedule" sub="Set automated backup cadence, retention window, and administrator alert email.">
    <form onSubmit={saveSchedule} className="stack">
     <label>Backup Cadence
      <select value={schedCadence} onChange={e=>setSchedCadence(e.target.value as 'off'|'daily'|'weekly')}>
       <option value="off">Off (manual only)</option>
       <option value="daily">Daily snapshot</option>
       <option value="weekly">Weekly snapshot</option>
      </select>
     </label>
     <label>Retention Window (days)
      <input type="number" min={7} max={365} value={schedRetention} onChange={e=>setSchedRetention(Number(e.target.value))}/>
     </label>
     <label>Notification Email (optional)
      <input type="email" value={schedEmail} onChange={e=>setSchedEmail(e.target.value)} placeholder="ops@company.com"/>
     </label>
     <div style={{display:'flex',justifyContent:'flex-end',gap:8}}>
      <button type="button" className="button" onClick={()=>setSchedOpen(false)}>Cancel</button>
      <button type="submit" className="button primary" disabled={savingSched}>{savingSched?'Saving…':'Save Schedule'}</button>
     </div>
    </form>
   </Dialog>
   <Panel
    title="Applied migrations"
    actions={<ExportMenu
     title="Database Schema Migrations"
     filename="schema-migrations"
     rowCount={d.database.migrations.length}
     disabled={!d.database.migrations.length}
     getDataset={()=>({
      title:'Database Schema Migrations',
      subtitle:`Provider: ${d.database.provider} · Schema v${d.database.schemaVersion??'—'}`,
      filename:'schema-migrations',
      headers:['Version','Migration Name','Applied At'],
      rows:d.database.migrations.map(m=>[m.version,m.name,dateTime(m.applied_at)])
     })}
    />}
   >
    <div className="table-scroll"><table><thead><tr><th>Version</th><th>Name</th><th>Applied</th></tr></thead><tbody>{d.database.migrations.map(m=><tr key={m.version}><td className="mono">{m.version}</td><td>{m.name}</td><td className="mono">{dateTime(m.applied_at)}</td></tr>)}</tbody></table></div>
   </Panel>
   <Panel title="System workspaces" sub="Hardware terminals, security, configuration and operational consoles" className="workspace-hub"><div className="workspace-cards">
    {devicesOn&&can('devices.manage')&&<button className="workspace-attendance" onClick={()=>go('system','devices')}><span className="workspace-card-title"><span className="workspace-icon"><Fingerprint size={19}/></span><strong>Biometric Devices</strong></span><span className="workspace-description">eSSL, ZKTeco, Matrix COSEC, Hikvision gateways, user mapping &amp; event queue</span><span className="workspace-link">Open →</span></button>}
    {devicesOn&&(can('kiosk.manage')||can('devices.manage'))&&<button className="workspace-leave" onClick={()=>go('system','kiosk')}><span className="workspace-card-title"><span className="workspace-icon"><TabletSmartphone size={19}/></span><strong>Site Kiosk &amp; Field Check-In</strong></span><span className="workspace-description">Shared tablet PIN check-in, selfie verification and GPS field trail</span><span className="workspace-link">Open →</span></button>}
    {can('company.configure')&&<button className="workspace-attendance" onClick={()=>go('system','modules')}><span className="workspace-card-title"><span className="workspace-icon"><Blocks size={19}/></span><strong>Application Modules</strong></span><span className="workspace-description">Enable or disable optional modules, payroll mode, and setup complexity</span><span className="workspace-link">Open →</span></button>}
    <button className="workspace-admin" onClick={()=>go('system','security')}><span className="workspace-card-title"><span className="workspace-icon"><Lock size={19}/></span><strong>Security &amp; Access</strong></span><span className="workspace-description">2FA (TOTP) policy, IP allowlists and active sessions</span><span className="workspace-link">Open →</span></button>
    <button className="workspace-leave" onClick={()=>go('system','workflows')}><span className="workspace-card-title"><span className="workspace-icon"><GitPullRequest size={19}/></span><strong>Workflows &amp; SLAs</strong></span><span className="workspace-description">Multi-level L1 → L2 approval thresholds and 48h auto-escalation</span><span className="workspace-link">Open →</span></button>
    <button className="workspace-ops" onClick={()=>go('system','audit')}><span className="workspace-card-title"><span className="workspace-icon"><ListChecks size={19}/></span><strong>Security Audit Trail</strong></span><span className="workspace-description">Search, filter, and export immutable company audit logs</span><span className="workspace-link">Open →</span></button>
   </div></Panel>
  </div>}
 </>;
}
