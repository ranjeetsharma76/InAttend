import {useCallback,useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import {api,setActiveCompany,storedCompany} from './api';
import {Ctx} from './lib/context';
import {Layout,type Notice} from './components/Layout';
import {loadHealth,loadOperations,OperationsDashboard,SystemDashboard} from './dashboards/AdminDashboards';
import {ManagerDashboard,type TeamRequest} from './dashboards/ManagerDashboard';
import {MyDashboard} from './dashboards/MyDashboard';
import {Auth} from './features/Auth';
import {AccountPage,ApprovalsPage,MyAttendancePage,MyLeavePage,TeamPunchesPage} from './features/SelfService';
import {AccessPage,AdminRolesPage,AttendancePage,DevicesPage,LeaveAdminPage,OrganizationPage,PeoplePage} from './pages/AdminPages';
import {CompanySettingsPage} from './pages/CompanySettings';
import {SiteWorkspace} from './features/SiteWorkspace';
import {builtInDefaults,usePreferences,type GlobalPrefs,type WorkspacePrefs} from './lib/prefs';
import {go,useRoute} from './lib/router';
import {defaultWorkspace,workspacesFor,type Identity,type Workspace} from './lib/workspaces';
import './styles.css';

// Notifications reuse the same authorized endpoints as the dashboards; failures are ignored (best effort).
async function loadNotices(list:Workspace[],leaveOn:boolean):Promise<Notice[]>{
 const out:Notice[]=[],has=(id:string)=>list.some(w=>w.id===id);
 const jobs:Promise<void>[]=[];
 if(has('my')&&leaveOn)jobs.push(api<{id:string;status:string;start_date:string;decided_at:string|null}[]>('/self/leave').then(r=>{const recent=r.filter(x=>x.status!=='Pending'&&x.decided_at&&Date.now()-Date.parse(x.decided_at)<3*86400000);for(const x of recent)out.push({id:'my'+x.id,text:`Your leave from ${x.start_date} was ${x.status.toLowerCase()}`,workspace:'my',page:'leave'})}).catch(()=>{}));
 if(has('manager')&&leaveOn)jobs.push(api<TeamRequest[]>('/team/leave').then(r=>{const n=r.filter(x=>x.status==='Pending').length;if(n)out.push({id:'mgr',text:`${n} leave request${n>1?'s':''} awaiting your approval`,workspace:'manager',page:'approvals'})}).catch(()=>{}));
 const adminWs=has('hr')?'hr':has('ops')?'ops':null;
 if(adminWs)jobs.push(loadOperations().then(o=>{if(!o.leave.calendarConfigured)out.push({id:'cal',text:'Weekly offs are not configured',workspace:adminWs,page:'leave',params:{section:'calendar'}});if(o.devices&&o.devices.heldEvents)out.push({id:'held',text:`${o.devices.heldEvents} device punch(es) held for mapping`,workspace:'ops',page:'devices',params:{section:'events'},severity:'bad'});if(o.leave.pendingRequests)out.push({id:'adm',text:`${o.leave.pendingRequests} administrator leave request(s) pending`,workspace:adminWs,page:'leave'})}).catch(()=>{}));
 if(list.some(w=>w.id==='system'&&w.nav.some(n=>n.page==='home')))jobs.push(loadHealth().then(h=>{if(h.security.setupKeyPresent)out.push({id:'key',text:'Setup key is still configured on the API',workspace:'system',page:'home',severity:'bad'});if(!h.database.reachable)out.push({id:'db',text:'Database is not reachable',workspace:'system',page:'home',severity:'bad'})}).catch(()=>{}));
 await Promise.all(jobs);return out;
}

function App(){
 const [identity,setIdentity]=useState<Identity|null>(null),[status,setStatus]=useState<{setupRequired:boolean;setupEnabled:boolean}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[notices,setNotices]=useState<Notice[]>([]);
 const loadIdentity=useCallback(async()=>{setLoading(true);setError('');setActiveCompany(storedCompany());try{const s=await api<{setupRequired:boolean;setupEnabled:boolean}>('/status');setStatus(s);if(!s.setupRequired){try{setIdentity(await api<Identity>('/me'))}catch(e){if(storedCompany()&&String((e as Error).message).includes('company')){setActiveCompany('');try{setIdentity(await api<Identity>('/me'))}catch{setIdentity(null)}}else setIdentity(null)}}}catch(err){setError((err as Error).message)}finally{setLoading(false)}},[]);
 useEffect(()=>{void loadIdentity()},[loadIdentity]);
 const {prefs,effective,orgDefaults,setOrgDefaults,ready,update,replaceGlobal}=usePreferences(!!identity,identity?.company.id||'');
 const route=useRoute();
 const workspaces=useMemo(()=>identity?workspacesFor(identity):[],[identity]);
 const workspace=workspaces.find(w=>w.id===route.workspace);
 // Resolve the landing workspace: valid deep link, else saved preference, else My Workspace, else first authorized.
 useEffect(()=>{if(!identity||!ready||!workspaces.length)return;if(!workspace||!workspace.nav.some(n=>n.page===route.page))go(workspace?.id||defaultWorkspace(workspaces,effective.workspace),'home',undefined,true)},[identity,ready,workspaces,workspace,route.page,effective.workspace]);
 // Restore the user's last company once preferences load (only if they still hold a role there).
 useEffect(()=>{if(!identity||!ready)return;const want=prefs.global?.companyId;if(want&&want!==identity.company.id&&!storedCompany()&&identity.companies.some(c=>c.id===want))void switchCompany(want)},[identity,ready]); // eslint-disable-line react-hooks/exhaustive-deps
 // Keep only choices that differ from the organization default, so later org-default changes still apply.
 const savePrefs=(draft:GlobalPrefs)=>{const base={...builtInDefaults,...orgDefaults} as Record<string,unknown>;const own=Object.fromEntries(Object.entries(draft).filter(([k,v])=>['workspace','companyId'].includes(k)||base[k]!==v));replaceGlobal({...own,workspace:draft.workspace,companyId:prefs.global?.companyId})};
 useEffect(()=>{if(!workspaces.length)return;let live=true;const run=()=>loadNotices(workspaces,identity?.features?.leave!==false).then(n=>{if(live)setNotices(n)});void run();const i=setInterval(run,60000);return()=>{live=false;clearInterval(i)}},[workspaces,route.workspace,route.page]);
 async function logout(){try{await api('/logout',{method:'POST'})}catch{}finally{setIdentity(null);setNotices([]);setActiveCompany('');history.replaceState(null,'','#/')}}
 // Switching company reloads identity, permissions and preferences; cached page data is discarded by remounting.
 async function switchCompany(id:string){setActiveCompany(id);update('global',{companyId:id});await loadIdentity();go(route.workspace||'my','home',undefined,true)}
 if(loading)return <div className="center" role="status">Connecting to InAttend…</div>;
 if(error)return <div className="center"><div className="alert error" role="alert">API unavailable: {error}</div><button className="button" onClick={()=>void loadIdentity()}>Retry</button></div>;
 if(!identity)return <Auth setupRequired={!!status?.setupRequired} setupEnabled={!!status?.setupEnabled} onLogin={()=>void loadIdentity()}/>;
 if(!workspaces.length)return <div className="center"><div className="alert error">No workspace is available for this account. Ask an administrator to link your employee record.</div><button className="button" onClick={()=>void logout()}>Sign out</button></div>;
 if(!workspace||!ready)return <div className="center" role="status">Loading workspace…</div>;
 const leaveOn=identity.features?.leave!==false;
 const scope=`workspace:${workspace.id}`,wp=(prefs[scope]||{}) as WorkspacePrefs;
 const urlTab=route.params.get('tab'),tab=(leaveOn?(urlTab==='leave'||urlTab==='attendance'?urlTab:wp.tab||'attendance'):'attendance') as 'attendance'|'leave';
 const onTab=(t:'attendance'|'leave')=>{update(scope,{tab:t});go(workspace.id,'home',{tab:t},true)};
 const p=route.page,params=route.params,key=`${workspace.id}/${p}/${[...params].filter(([k])=>k!=='tab').map(x=>x.join('=')).join('&')}`;
 const ctx={can:(p:string)=>identity.user.permissions.includes(p),roles:identity.user.roles,pageSize:effective.pageSize||25,workspace:workspace.id,features:identity.features,reloadIdentity:()=>void loadIdentity()};
 const page=workspace.id==='my'?(p==='attendance'?<MyAttendancePage/>:p==='leave'?<MyLeavePage params={params}/>:p==='account'?<AccountPage onLogout={()=>void logout()}/>:<MyDashboard tab={tab} onTab={onTab} user={identity.user.displayName} leaveOn={leaveOn}/>)
  :workspace.id==='manager'?(p==='approvals'?<ApprovalsPage/>:p==='team-attendance'?<TeamPunchesPage/>:<ManagerDashboard tab={tab} onTab={onTab} leaveOn={leaveOn}/>)
  :workspace.id==='site'?<SiteWorkspace key={JSON.stringify([identity.user.permissions,identity.user.sitePermissions])} page={p} identity={identity}/>
  :workspace.id==='hr'?(p==='people'?<PeoplePage params={params}/>:p==='organization'?<OrganizationPage params={params}/>:p==='access'?<AccessPage/>:p==='company'?<CompanySettingsPage/>:p==='leave'?<LeaveAdminPage params={params}/>:<OperationsDashboard ws="hr" tab={tab} onTab={onTab}/>)
  :workspace.id==='ops'?(p==='attendance'?<AttendancePage params={params}/>:p==='leave'?<LeaveAdminPage params={params}/>:p==='devices'?<DevicesPage params={params}/>:<OperationsDashboard ws="ops" tab={tab} onTab={onTab}/>)
  :(p==='admins'?<AdminRolesPage/>:<SystemDashboard/>);
 return <Ctx.Provider value={ctx}><Layout identity={identity} workspaces={workspaces} workspace={workspace} page={p} prefs={effective} orgDefaults={orgDefaults} onPrefs={patch=>update('global',patch)} onSavePrefs={savePrefs} onOrgSaved={setOrgDefaults} onCompany={id=>void switchCompany(id)} notices={notices} onLogout={()=>void logout()}><div key={identity.company.id+key}>{page}</div></Layout></Ctx.Provider>;
}
createRoot(document.getElementById('root')!).render(<App/>);
