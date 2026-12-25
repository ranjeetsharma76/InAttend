import {lazy,Suspense,useCallback,useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './fonts.css';
import {api,setActiveCompany,storedCompany} from './api';
import {Ctx,type ModuleFlags} from './lib/context';
import {ErrorBoundary} from './components/ErrorBoundary';
import {Layout,type Notice} from './components/Layout';
import type {CompanyBranding} from './components/brand/CompanyBrandMark';
import {notifyToast,ToastViewport} from './components/Toast';
import {PageLoader} from './components/ui';
import {Auth} from './features/Auth';
import {clearOfflineQueueForUser,getAllOfflinePunchCount,setOfflineQueueUser} from './lib/offlineQueue';
import {clearKioskQueues,kioskQueueCount} from './lib/kioskQueue';
import {builtInDefaults,usePreferences,type GlobalPrefs} from './lib/prefs';
import {go,useRoute} from './lib/router';
import {startDesktopPresence} from './lib/desktopPresence';
import {defaultWorkspace,isModuleEnabled,workspacesFor,type Identity} from './lib/workspaces';
import './styles.css';

startDesktopPresence();

// Google Maps Platform Demo Key Tier 1 quota defense
if(typeof window!=='undefined'){
  (window as unknown as {gm_authFailure?:()=>void}).gm_authFailure=()=>{
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };
  const origConsoleError=console.error;
  console.error=(...args:unknown[])=>{
    origConsoleError.apply(console,args);
    const msg=args.map(a=>String(a)).join(' ');
    if(msg.includes('OverQuotaMapError')||msg.includes('QuotaExceededError')){
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  };
}

// Lazy-loaded workspaces & feature bundles for fast initial load and small entry chunk
const OrgChartView=lazy(()=>import('./components/OrgChart').then(m=>({default:m.OrgChartView})));
const OperationsDashboard=lazy(()=>import('./dashboards/AdminDashboards').then(m=>({default:m.OperationsDashboard})));
const SystemDashboard=lazy(()=>import('./dashboards/AdminDashboards').then(m=>({default:m.SystemDashboard})));
const DatabaseBackupsPage=lazy(()=>import('./pages/DatabaseBackupsPage'));
const ManagerDashboard=lazy(()=>import('./dashboards/ManagerDashboard').then(m=>({default:m.ManagerDashboard})));
const MyDashboard=lazy(()=>import('./dashboards/MyDashboard').then(m=>({default:m.MyDashboard})));
const AccountPage=lazy(()=>import('./features/SelfService').then(m=>({default:m.AccountPage})));
const ApprovalsPage=lazy(()=>import('./features/SelfService').then(m=>({default:m.ApprovalsPage})));
const MyAttendancePage=lazy(()=>import('./features/SelfService').then(m=>({default:m.MyAttendancePage})));
const MyLeavePage=lazy(()=>import('./features/SelfService').then(m=>({default:m.MyLeavePage})));
const TeamPunchesPage=lazy(()=>import('./features/SelfService').then(m=>({default:m.TeamPunchesPage})));
const TeamLeavePage=lazy(()=>import('./features/TeamLeavePage').then(m=>({default:m.TeamLeavePage})));
const ManagerRosterPage=lazy(()=>import('./features/ShiftManagement').then(m=>({default:m.ManagerRosterPage})));
const ShiftsWorkspacePage=lazy(()=>import('./features/ShiftManagement').then(m=>({default:m.ShiftsWorkspacePage})));
const AccessPage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.AccessPage})));
const AdminRolesPage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.AdminRolesPage})));
const AttendancePage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.AttendancePage})));
const DevicesPage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.DevicesPage})));
const LeaveAdminPage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.LeaveAdminPage})));
const OrganizationPage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.OrganizationPage})));
const PeoplePage=lazy(()=>import('./pages/AdminPages').then(m=>({default:m.PeoplePage})));
const ApplicationModulesPage=lazy(()=>import('./pages/CompanySettings').then(m=>({default:m.ApplicationModulesPage})));
const PayrollWorkspacePage=lazy(()=>import('./pages/PayrollWorkspace').then(m=>({default:m.PayrollWorkspacePage})));
const MyPayslipsPage=lazy(()=>import('./features/MyPayslips').then(m=>({default:m.MyPayslipsPage})));
const SecurityAuditPage=lazy(()=>import('./features/SecurityAudit').then(m=>({default:m.SecurityAuditPage})));
const SiteWorkspace=lazy(()=>import('./features/SiteWorkspace').then(m=>({default:m.SiteWorkspace})));
const AnalyticsDashboardPage=lazy(()=>import('./features/AnalyticsDashboard').then(m=>({default:m.AnalyticsDashboardPage})));
const AlertsManagerPage=lazy(()=>import('./features/AlertsManager').then(m=>({default:m.AlertsManagerPage})));
const SiteKioskPage=lazy(()=>import('./features/SiteKiosk').then(m=>({default:m.SiteKioskPage})));
const QrKioskScreen=lazy(()=>import('./features/attendance/QrKioskScreen').then(m=>({default:m.QrKioskScreen})));
const PersonalMfaPanel=lazy(()=>import('./features/SecurityGovernance').then(m=>({default:m.PersonalMfaPanel})));
const ExtendedTeamHeatmap=lazy(()=>import('./features/ExtendedTeamHeatmap').then(m=>({default:m.ExtendedTeamHeatmap})));
const MyDocumentsPage=lazy(()=>import('./features/DocumentsLetters').then(m=>({default:m.MyDocumentsPage})));
const ExpensesLoansPage=lazy(()=>import('./features/ExpensesLoans').then(m=>({default:m.ExpensesLoansPage})));
const AnnouncementsPage=lazy(()=>import('./features/Announcements').then(m=>({default:m.AnnouncementsPage})));
const HelpdeskPage=lazy(()=>import('./features/HelpdeskPage').then(m=>({default:m.HelpdeskPage})));
const AssetsManagerPage=lazy(()=>import('./features/AssetsManager').then(m=>({default:m.AssetsManagerPage})));
const WorkflowsManagerPage=lazy(()=>import('./features/WorkflowsManager').then(m=>({default:m.WorkflowsManagerPage})));
const OrgDefaultsPage=lazy(()=>import('./features/SystemAdminPages').then(m=>({default:m.OrgDefaultsPage})));
const SecurityAccessPage=lazy(()=>import('./features/SystemAdminPages').then(m=>({default:m.SecurityAccessPage})));
const OffboardingManagerPage=lazy(()=>import('./features/OffboardingManager').then(m=>({default:m.OffboardingManagerPage})));
const PoliciesPreboardingPage=lazy(()=>import('./features/PoliciesPreboarding').then(m=>({default:m.PoliciesPreboardingPage})));
const HelpGuidePage=lazy(()=>import('./pages/HelpGuidePage').then(m=>({default:m.HelpGuidePage})));
const BulkImportPage=lazy(()=>import('./features/BulkImportPage').then(m=>({default:m.BulkImportPage})));
const IntegrationsPage=lazy(()=>import('./features/admin/integrations/IntegrationsPage').then(m=>({default:m.IntegrationsPage})));
const CustomFieldsSettingsPanel=lazy(()=>import('./features/admin/customFields/CustomFieldsSettingsPanel').then(m=>({default:m.CustomFieldsSettingsPanel})));
const ContractorsPage=lazy(()=>import('./features/ContractorsPage').then(m=>({default:m.ContractorsPage})));

type NotificationSummary={notices:Notice[];badges:Record<string,number>};

function App(){
 const [identity,setIdentity]=useState<Identity|null>(null);
 const [status,setStatus]=useState<{setupRequired:boolean;setupRecoveryRequired?:boolean;setupEnabled:boolean;dbProvider?:string;setupProviderReady?:boolean;previewData?:boolean;previewLoginEnabled?:boolean;activeCompany?:{id:string;name:string;branding?:CompanyBranding}|null}|null>(null);
 const [error,setError]=useState('');
 const [authNotice,setAuthNotice]=useState('');
 const [loading,setLoading]=useState(true);
 const [notices,setNotices]=useState<Notice[]>([]);
 const [badges,setBadges]=useState<Record<string,number>>({});
 const [mapsQuotaReached,setMapsQuotaReached]=useState(false);

 useEffect(()=>{
  const onQuota=()=>setMapsQuotaReached(true);
  window.addEventListener('gmp-quota-exceeded',onQuota);
  return()=>window.removeEventListener('gmp-quota-exceeded',onQuota);
 },[]);

 const loadIdentity=useCallback(async(afterLogin=false)=>{
  setLoading(true);
  setError('');
  setActiveCompany(storedCompany());
  try{
   const s=await api<{setupRequired:boolean;setupRecoveryRequired?:boolean;setupEnabled:boolean;dbProvider?:string;setupProviderReady?:boolean;previewData?:boolean;previewLoginEnabled?:boolean;activeCompany?:{id:string;name:string;branding?:CompanyBranding}|null}>('/status');
   setStatus(s);
   if(!s.setupRequired&&!s.setupRecoveryRequired){
    const readMe=async()=>{const me=await api<Identity>('/session/bootstrap');return me&&me.user&&me.company?me:null};
    try{
     const me=await readMe();
     if(me)setActiveCompany(me.company.id);
     setOfflineQueueUser(me?.user.id||'',me?.company.id||'');
     setIdentity(me);
     if(me)setAuthNotice('');
    }catch(e){
     if(storedCompany()&&String((e as Error).message).includes('company')){
      setActiveCompany('');
      try{
       const me=await readMe();
       if(me)setActiveCompany(me.company.id);
       setOfflineQueueUser(me?.user.id||'',me?.company.id||'');
       setIdentity(me);
       if(me)setAuthNotice('');
     }catch(e2){
       setIdentity(null);
       if(afterLogin){
        const msg=String((e2 as Error).message||'');
        setAuthNotice(/sign in required|session expired/i.test(msg)
         ?'Sign-in succeeded, but your browser blocked the session cookie. Allow cookies or open the app in a new tab.'
         :(msg||'Unable to verify your session after sign-in.'));
       }
      }
     }else{
      setIdentity(null);
      if(afterLogin){
       const msg=String((e as Error).message||'');
       setAuthNotice(/sign in required|session expired/i.test(msg)
        ?'Sign-in succeeded, but your browser blocked the session cookie. Allow cookies or open the app in a new tab.'
        :(msg||'Unable to verify your session after sign-in.'));
      }
     }
    }
   }else setIdentity(null);
  }catch(err){
   setError((err as Error).message);
  }finally{
   setLoading(false);
  }
 },[]);

 useEffect(()=>{void loadIdentity()},[loadIdentity]);

 // Bind offline punches to both the signed-in user and the selected company.
 useEffect(()=>{
  setOfflineQueueUser(identity?.user?.id||'',identity?.company?.id||'');
 },[identity?.user?.id,identity?.company?.id]);

 // Gracefully handle 401 session expiry from any background or interactive API call
 useEffect(()=>{
  const onExpired=()=>{
   setIdentity(cur=>{
    if(!cur)return null;
    setNotices([]);
    setBadges({});
    setOfflineQueueUser('','');
    setActiveCompany('');
    setAuthNotice('Your session expired. Please sign in again.');
    notifyToast('Your session expired. Please sign in again.','warn');
    return null;
   });
  };
  window.addEventListener('inattend:session-expired',onExpired);
  return()=>window.removeEventListener('inattend:session-expired',onExpired);
 },[]);

 const {prefs,effective,orgDefaults,setOrgDefaults,ready,update,replaceGlobal}=usePreferences(!!identity,identity?.company?.id||'');
 const route=useRoute();
 const workspaces=useMemo(()=>identity?workspacesFor(identity):[],[identity]);
 const workspace=workspaces.find(w=>w.id===route.workspace);

 // Resolve the landing workspace: valid deep link, else saved preference, else My Workspace, else first authorized.
 useEffect(()=>{
  if(!identity||!ready||!workspaces.length)return;
  if(!workspace||!workspace.nav.some(n=>n.page===route.page))go(workspace?.id||defaultWorkspace(workspaces,effective.workspace),'home',undefined,true);
 },[identity,ready,workspaces,workspace,route.page,effective.workspace]);

 // Restore the user's last company once preferences load (only if they still hold a role there).
 useEffect(()=>{
  if(!identity||!ready)return;
  const want=prefs.global?.companyId;
  if(want&&want!==identity.company.id&&!storedCompany()&&identity.companies.some(c=>c.id===want))void switchCompany(want);
 },[identity,ready]); // eslint-disable-line react-hooks/exhaustive-deps

 // Keep only choices that differ from the organization default, so later org-default changes still apply.
 const savePrefs=(draft:GlobalPrefs)=>{
  const base={...builtInDefaults,...orgDefaults} as Record<string,unknown>;
  const own=Object.fromEntries(Object.entries(draft).filter(([k,v])=>['workspace','companyId'].includes(k)||base[k]!==v));
  replaceGlobal({...own,workspace:draft.workspace,companyId:prefs.global?.companyId});
 };

 // Consolidated single-request notification & sidebar badge polling (pauses automatically when browser tab is hidden)
 useEffect(()=>{
  if(!workspaces.length||identity?.user?.mfaEnforcementRequired)return;
  let live=true;
  const run=()=>{
   if(typeof document!=='undefined'&&document.hidden)return;
   api<NotificationSummary>('/notifications/summary').then(res=>{
    if(!live||!res)return;
    setNotices(Array.isArray(res.notices)?res.notices:[]);
    setBadges(res.badges||{});
   }).catch(()=>{});
  };
  run();
  const interval=setInterval(run,60000);
  const onVis=()=>{if(!document.hidden)run()};
  document.addEventListener('visibilitychange',onVis);
  window.addEventListener('inattend:approvals-changed',run);
  return()=>{
   live=false;
   clearInterval(interval);
   document.removeEventListener('visibilitychange',onVis);
   window.removeEventListener('inattend:approvals-changed',run);
  };
 },[workspaces,identity?.company?.id,identity?.features,identity?.user?.mfaEnforcementRequired]);

 async function logout(){
  const uid=identity?.user?.id;
  let queued=0;
  try{queued=getAllOfflinePunchCount(uid||'')+kioskQueueCount(sessionStorage,uid||'')}catch{
   if(!window.confirm('The offline punch queue could not be checked. Signing out may discard unsynced punches. Sign out anyway?'))return;
  }
  if(queued&&!window.confirm(`This device has ${queued} unsynced punch${queued===1?'':'es'} across your companies. Signing out will delete them. Cancel and sync them first, or select OK to discard them and sign out.`))return;
  try{await api('/logout',{method:'POST'})}catch{}finally{
   clearOfflineQueueForUser(uid);
   try{clearKioskQueues(sessionStorage,uid||'')}catch{}
   try{
    for(let i=sessionStorage.length-1;i>=0;i--){
     const k=sessionStorage.key(i);
     if(k&&(k.startsWith('inattend.attention.dismissed.')||k.startsWith('inattend.attention.shown.')))sessionStorage.removeItem(k);
    }
   }catch{}
   setIdentity(null);
   setNotices([]);
   setBadges({});
   setAuthNotice('');
   setActiveCompany('');
   history.replaceState(null,'','#/')
  }
 }

 // Switching company reloads identity, permissions and preferences; cached page data is discarded by remounting.
 async function switchCompany(id:string){
  if(identity?.company?.id===id)return;
  setOfflineQueueUser(identity?.user?.id||'','');
  setActiveCompany(id);
  update('global',{companyId:id});
  await loadIdentity();
  notifyToast('Switched legal entity.','info');
  go(route.workspace||'my','home',undefined,true);
 }

 if(loading)return <><div className="center" role="status">Connecting to InAttend…</div><ToastViewport/></>;
 if(error)return <><div className="center"><div className="alert error" role="alert">API unavailable: {error}</div><button className="button" onClick={()=>void loadIdentity()}>Retry</button></div><ToastViewport/></>;
 if(!identity)return <><Auth setupRequired={!!status?.setupRequired} setupRecoveryRequired={!!status?.setupRecoveryRequired} setupEnabled={!!status?.setupEnabled} dbProvider={status?.dbProvider} setupProviderReady={status?.setupProviderReady} previewData={!!status?.previewLoginEnabled} activeCompany={status?.activeCompany} notice={authNotice} onLogin={()=>{try{for(let i=sessionStorage.length-1;i>=0;i--){const k=sessionStorage.key(i);if(k&&(k.startsWith('inattend.attention.dismissed.')||k.startsWith('inattend.attention.shown.')))sessionStorage.removeItem(k)}}catch{}void loadIdentity(true)}}/><ToastViewport/></>;
 if(identity.user.mfaEnforcementRequired){
  return <><div className="center" style={{padding:24}}>
   <div style={{width:'min(560px, 100%)',display:'flex',flexDirection:'column',gap:14}}>
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}}>
     <div>
      <div className="welcome-eyebrow" style={{marginBottom:4}}>Two-Factor Authentication Required</div>
      <h2 style={{margin:0}}>Set up your authenticator to continue</h2>
      <p className="muted" style={{margin:'4px 0 0',fontSize:13}}>Signed in as <strong>{identity.user.displayName}</strong> ({identity.company.name}).</p>
     </div>
     <button type="button" className="button sm" onClick={()=>void logout()}>Sign out</button>
    </div>
    <Suspense fallback={<PageLoader/>}><PersonalMfaPanel enforcedMode onChanged={()=>void loadIdentity()}/></Suspense>
   </div>
  </div><ToastViewport/></>;
 }
 if(!workspaces.length)return <><div className="center"><div className="alert error">No workspace is available for this account. Ask an administrator to link your employee record.</div><button className="button" onClick={()=>void logout()}>Sign out</button></div><ToastViewport/></>;
 if(!workspace||!ready)return <><div className="center" role="status">Loading workspace…</div><ToastViewport/></>;

 const leaveOn=isModuleEnabled(identity.features,'leave');
 const p=route.page,params=route.params,key=`${workspace.id}/${p}/${[...params].filter(([k])=>k!=='tab').map(x=>x.join('=')).join('&')}`;
 const ctx={
  can:(perm:string)=>identity.user.permissions.includes(perm),
  moduleOn:(m:keyof ModuleFlags)=>isModuleEnabled(identity.features,m),
  roles:identity.user.roles,
  userId:identity.user.id,
  companyId:identity.company.id,
  companyName:identity.company.name,
  companyBranding:identity.company.branding,
  pageSize:effective.pageSize||25,
  workspace:workspace.id,
  features:identity.features,
  reloadIdentity:()=>void loadIdentity()
 };
 const page=p==='account'?<AccountPage user={identity.user} onLogout={()=>void logout()}/>
  :p==='help'?<HelpGuidePage params={params}/>
  :workspace.id==='my'?(p==='attendance'?<MyAttendancePage/>:p==='leave'?<MyLeavePage params={params}/>:p==='payslips'?<MyPayslipsPage/>:p==='expenses'?<ExpensesLoansPage mode="self"/>:p==='documents'?<MyDocumentsPage params={params}/>:p==='announcements'?<AnnouncementsPage/>:p==='helpdesk'?<HelpdeskPage/>:p==='orgchart'?<OrgChartView/>:<MyDashboard user={identity.user.displayName} leaveOn={leaveOn}/>)
  :workspace.id==='manager'?(p==='heatmap'?<ExtendedTeamHeatmap defaultScope="extended"/>:p==='team-leave'?<TeamLeavePage params={params}/>:p==='roster'?<ManagerRosterPage/>:p==='team-expenses'?<ExpensesLoansPage mode="manager"/>:p==='approvals'?<ApprovalsPage/>:p==='team-attendance'?<TeamPunchesPage/>:p==='orgchart'?<OrgChartView/>:<ManagerDashboard leaveOn={leaveOn}/>)
  :workspace.id==='site'?<SiteWorkspace key={JSON.stringify([identity.user.permissions,identity.user.sitePermissions])} page={p} identity={identity} params={params}/>
  :workspace.id==='hr'?(p==='offboarding'?<OffboardingManagerPage params={params}/>:p==='policies'?<PoliciesPreboardingPage/>:p==='assets'?<AssetsManagerPage params={params}/>:p==='contractors'?<ContractorsPage/>:p==='custom-fields'?<CustomFieldsSettingsPanel/>:p==='imports'?<BulkImportPage/>:p==='integrations'?<IntegrationsPage/>:p==='heatmap'?<ExtendedTeamHeatmap defaultScope="org_rollup" showOrgRollup/>:p==='analytics'?<AnalyticsDashboardPage/>:p==='announcements'?<AnnouncementsPage adminMode/>:p==='helpdesk'?<HelpdeskPage adminMode/>:p==='expenses'?<ExpensesLoansPage mode="admin"/>:p==='people'?<PeoplePage params={params}/>:p==='organization'?<OrganizationPage params={params}/>:p==='defaults'?<OrgDefaultsPage orgDefaults={orgDefaults} onOrgSaved={setOrgDefaults}/>:p==='orgchart'?<OrgChartView/>:p==='access'?<AccessPage/>:p==='shifts'?<ShiftsWorkspacePage params={params}/>:p==='payroll'?<PayrollWorkspacePage params={params}/>:p==='leave'?<LeaveAdminPage params={params}/>:<OperationsDashboard ws="hr"/>)
  :workspace.id==='ops'?(p==='contractors'?<ContractorsPage/>:p==='imports'?<BulkImportPage/>:p==='heatmap'?<ExtendedTeamHeatmap defaultScope="org_rollup" showOrgRollup/>:p==='analytics'?<AnalyticsDashboardPage/>:p==='attendance'?<AttendancePage params={params}/>:p==='shifts'?<ShiftsWorkspacePage params={params}/>:p==='qr-kiosk'?<QrKioskScreen/>:p==='payroll'?<PayrollWorkspacePage params={params}/>:p==='leave'?<LeaveAdminPage params={params}/>:<OperationsDashboard ws="ops"/>)
  :(p==='devices'?<DevicesPage params={params}/>:p==='kiosk'?<SiteKioskPage/>:p==='qr-kiosk'?<QrKioskScreen/>:p==='custom-fields'?<CustomFieldsSettingsPanel/>:p==='imports'?<BulkImportPage/>:p==='integrations'?<IntegrationsPage/>:p==='modules'?<ApplicationModulesPage/>:p==='database'?<DatabaseBackupsPage/>:p==='security'?<SecurityAccessPage params={params}/>:p==='admins'?<AdminRolesPage/>:p==='workflows'?<WorkflowsManagerPage/>:p==='alerts'?<AlertsManagerPage/>:p==='defaults'?<OrgDefaultsPage orgDefaults={orgDefaults} onOrgSaved={setOrgDefaults}/>:p==='audit'?<SecurityAuditPage/>:<SystemDashboard/>);

 return <Ctx.Provider value={ctx}>
  {mapsQuotaReached&&<div className="gmp-quota-banner" role="status">
   <span>
    Google Maps Platform quota reached. If you are the app owner, visit{' '}
    <a
     href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
     target="_blank"
     rel="noopener noreferrer"
    >
     maps developer site
    </a>{' '}
    for instructions to update your account.
   </span>
   <button type="button" className="link" onClick={()=>setMapsQuotaReached(false)}>Dismiss</button>
  </div>}
  <Layout identity={identity} workspaces={workspaces} workspace={workspace} page={p} prefs={effective} orgDefaults={orgDefaults} onPrefs={patch=>update('global',patch)} onSavePrefs={savePrefs} onOrgSaved={setOrgDefaults} onCompany={id=>void switchCompany(id)} notices={notices} badges={badges} onLogout={()=>void logout()}>
   <ErrorBoundary key={identity.company.id+key} onHome={()=>go(workspace.id,'home')}>
    <Suspense fallback={<PageLoader/>}>
     <div key={identity.company.id+key}>{page}</div>
    </Suspense>
   </ErrorBoundary>
  </Layout>
  <ToastViewport/>
 </Ctx.Provider>;
}

createRoot(document.getElementById('root')!).render(<App/>);
if('serviceWorker' in navigator){
  window.addEventListener('load',()=>{
    const isDev=Boolean((import.meta as ImportMeta&{env?:{DEV?:boolean}}).env?.DEV);
    if(isDev){
      navigator.serviceWorker.getRegistrations().then(regs=>Promise.all(regs.map(r=>r.unregister()))).catch(()=>{});
      if('caches' in window){
        caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('inattend-')).map(k=>caches.delete(k)))).catch(()=>{});
      }
    }else{
      navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
    }
  });
}
