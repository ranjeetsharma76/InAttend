import {AlertTriangle,ArrowDown,ArrowRightLeft,ArrowUp,BookOpen,Building2,CalendarRange,CheckCircle2,Clock3,Cpu,Edit3,Eye,FileCheck2,Fingerprint,GitBranch,GlobeLock,KeyRound,Laptop,Layers,ListChecks,LogOut,Plus,RotateCcw,Search,Server,ShieldCheck,Sliders,Smartphone,Upload,UserMinus,UserPlus,Users,Wallet} from 'lucide-react';
import {useEffect,useState,type FormEvent,type ReactNode} from 'react';
import {api,apiText} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';
import {notifyToast} from '../components/Toast';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Pager,Panel,Pill,Tabs,useData,useGridSearch,usePaged} from '../components/ui';
import {AccountSetup} from '../features/AccountSetup';
import {ActiveSessionsPanel,AdminResetPasswordDialog} from '../features/ActiveSessionsPanel';
import {AttendanceOutcomes} from '../features/AttendanceOutcomes';
import {AttendancePolicies} from '../features/AttendancePolicy';
import {AttendanceSummary} from '../features/AttendanceSummary';
import {BulkRegularizationModal} from '../features/BulkRegularizationModal';
import {DeviceAccess} from '../features/DeviceAccess';
import {DeviceMappings} from '../features/DeviceMappings';
import {EmployeeCsvImport} from '../features/EmployeeCsvImport';
import {Employee360Dialog,type Employee360Tab,type ModalAction} from '../features/Employee360Dialog';
import {EmployeeOnboardingWizard} from '../components/EmployeeOnboardingWizard';
import {CONNECTION_METHOD_INFO,HardwareProtocolCenter,recommendedMethodForBrand,type ConnectionMethod} from '../features/HardwareIntegrations';
import {Leave} from '../features/Leave';
import {MatrixPreview} from '../features/MatrixPreview';
import {RegularizationPolicyPanel} from '../features/RegularizationPolicyPanel';
import {ShiftPreview} from '../features/ShiftPreview';
import {SecurityPolicyPanel} from '../features/SecurityGovernance';
import {UpcomingJoinersTab} from '../features/UpcomingJoinersTab';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {dateTime,ymd} from '../lib/time';
export {OrganizationPage} from './OrganizationPage';

export type Employee={id:string;employee_number:string;display_name:string;email:string;status:string;hire_date:string|null;site_id?:string|null;site_name:string|null;department_id?:string|null;department_name:string|null;designation_id?:string|null;designation_name:string|null;username?:string|null;manager_name?:string|null};
type PagedResponse<T>={items:T[];total:number;page:number;pageSize:number;pages:number};
type Punch={id:string;occurred_at:string;direction:string;source:string;work_mode?:string|null;display_name:string;employee_number:string};
type Device={id:string;code:string;name:string;vendor:string;connection_method?:string;serial_number?:string|null;model_name?:string|null;tz_offset?:string;connection_config_json?:string|null;site_id:string|null;created_at:string;last_event_at:string|null;last_heartbeat_at:string|null;attention_events:number;has_credential:number};
type DeviceEvent={id:string;device_name:string;device_code:string;external_id:string|null;received_at:string;last_seen_at:string;occurred_at:string|null;direction:string|null;device_employee_code:string|null;status:string;reason:string|null;duplicate_count:number;conflict_count:number;display_name:string|null};
type Site={id:string;code:string;name:string;time_zone:string;status:string;headcount:number};
type Master={id:string;kind:string;code:string;name:string;parent_id:string|null;status:string};
const useOrg=()=>{const sites=useData(()=>api<Site[]>('/org/sites'),[]),masters=useData(()=>api<Master[]>('/org/masters'),[]);return {sites,masters}};
const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

function downloadCsvFile(text:string,filename:string){
  const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function FormDialog({open,onClose,title,sub,submit,busyLabel,label,children,error,wide}:{open:boolean;onClose:()=>void;title:string;sub:string;submit:(f:HTMLFormElement)=>Promise<void>;label:string;busyLabel:string;children:ReactNode;error:string;wide?:boolean}){
  const [busy,setBusy]=useState(false);
  async function onSubmit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);try{await submit(e.currentTarget)}finally{setBusy(false)}}
  return <Dialog open={open} onClose={onClose} title={title} sub={sub} wide={wide} footer={<><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" form={title} disabled={busy}>{busy?busyLabel:label}</button></>}><form id={title} onSubmit={onSubmit}>{children}{error&&<div className="alert error" role="alert">{error}</div>}</form></Dialog>;
}
const SearchBox=({value,onChange,placeholder}:{value:string;onChange:(v:string)=>void;placeholder:string})=><div className="search"><Search size={14}/><input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}/></div>;
const body=(f:HTMLFormElement)=>JSON.stringify(Object.fromEntries([...new FormData(f)].filter(([,v])=>v!=='')));

export function PeoplePage({params}:{params:URLSearchParams}){
  const {can,moduleOn,features,pageSize}=useApp(),{sites,masters}=useOrg();
  const canAssignSalary=moduleOn('payroll')&&['basic','full'].includes(features.payrollMode)&&(can('payroll.prepare')||can('payroll.close'));
  const [q,setQ]=useGridSearch('people');
  const [status,setStatus]=useState('Active');
  const [siteFilter,setSiteFilter]=useState(()=>params.get('siteId')||'');
  const [deptFilter,setDeptFilter]=useState(()=>params.get('departmentId')||'');
  const [desigFilter,setDesigFilter]=useState(()=>params.get('designationId')||'');
  const [sort,setSort]=useState<'name'|'number'|'department'|'site'|'hire'|'status'>('name');
  const [dir,setDir]=useState<'asc'|'desc'>('asc');
  const [page,setPage]=useState(0);
  const [size,setSize]=useState(pageSize);
  const [add,setAdd]=useState(params.get('action')==='add');
  const [csvOpen,setCsvOpen]=useState(params.get('action')==='import');
  const [dirTab,setDirTab]=useState<'directory'|'upcoming'>(()=>params.get('tab')==='upcoming'?'upcoming':'directory');
  const [readinessTargetId,setReadinessTargetId]=useState<string|null>(null);
  const [exportErr,setExportErr]=useState('');
  const [openEmp,setOpenEmp]=useState<{id:string;action:ModalAction;tab?:Employee360Tab}|null>(null);

  const paramQ=params.get('q')||'';
  const paramSite=params.get('siteId')||'';
  const paramDept=params.get('departmentId')||'';
  const paramDesig=params.get('designationId')||'';
  const paramAction=params.get('action')||'';
  const paramTab=params.get('tab')==='upcoming'?'upcoming':'directory';

  useEffect(()=>setSize(pageSize),[pageSize]);
  useEffect(()=>setPage(0),[q,status,siteFilter,deptFilter,desigFilter,sort,dir]);
  useEffect(()=>{
    if(paramQ){setQ(paramQ);setDirTab('directory');setStatus('All');}
  },[paramQ,setQ]);
  useEffect(()=>{if(paramSite)setSiteFilter(paramSite)},[paramSite]);
  useEffect(()=>{if(paramDept)setDeptFilter(paramDept)},[paramDept]);
  useEffect(()=>{if(paramDesig)setDesigFilter(paramDesig)},[paramDesig]);
  useEffect(()=>{
    if(paramAction==='add')setAdd(true);
    if(paramAction==='import')setCsvOpen(true);
  },[paramAction]);
  useEffect(()=>{setDirTab(paramTab)},[paramTab]);

  function clearActionParam(){
    if(!paramAction)return;
    const next=new URLSearchParams(params);
    next.delete('action');
    const obj=Object.fromEntries(next.entries());
    go('hr','people',Object.keys(obj).length?obj:undefined,true);
  }

  const qs=new URLSearchParams({page:String(page+1),pageSize:String(size),status,sort,dir,q:q.trim()});
  if(siteFilter)qs.set('siteId',siteFilter);
  if(deptFilter)qs.set('departmentId',deptFilter);
  if(desigFilter)qs.set('designationId',desigFilter);
  const query=`/employees/paged?${qs.toString()}`;
  const res=useData(()=>api<PagedResponse<Employee>>(query),[query]);
  const allSnap=useData(()=>api<{total:number;active:number;preboarding:number;separated:number}>('/directory/summary'),[]);

  const list=res.data?.items||[];
  const activeCount=allSnap.data?.active??0;
  const preboardingCount=allSnap.data?.preboarding??0;
  const sepCount=allSnap.data?.separated??0;
  const activeSites=(sites.data||[]).filter(s=>s.status==='Active');
  const activeDepts=(masters.data||[]).filter(m=>m.kind==='department'&&m.status==='Active');
  const activeDesigs=(masters.data||[]).filter(m=>m.kind==='designation'&&m.status==='Active');

  function toggleSort(col:'name'|'number'|'department'|'site'|'hire'|'status'){
    if(sort===col)setDir(d=>d==='asc'?'desc':'asc');
    else {setSort(col);setDir('asc');}
  }
  const sortIcon=(col:string)=>sort===col?(dir==='asc'?<ArrowUp size={11}/>:<ArrowDown size={11}/>):null;

  async function exportCsv(){
    setExportErr('');
    try{
      downloadCsvFile(await apiText('/exports/employees.csv'),'inattend-employees.csv');
      notifyToast('Exported full employee directory to CSV.','ok');
    }catch(x){setExportErr((x as Error).message)}
  }

  async function buildPeoplePdfDataset(){
    const exportQs=new URLSearchParams({page:'1',pageSize:'2000',status,sort,dir,q:q.trim()});
    if(siteFilter)exportQs.set('siteId',siteFilter);
    if(deptFilter)exportQs.set('departmentId',deptFilter);
    if(desigFilter)exportQs.set('designationId',desigFilter);
    const full=await api<PagedResponse<Employee>>(`/employees/paged?${exportQs.toString()}`);
    const items=full.items||list;
    const filters=[status!=='All'?`Status: ${status}`:'',q.trim()?`Search: "${q.trim()}"`:''].filter(Boolean).join(' · ');
    return {
      title:'Employee Directory',
      subtitle:filters||'All employee records',
      filename:`employees-${status.toLowerCase()}`,
      headers:['Employee Code','Name','Email','Site','Department','Designation','Hire Date','Status'],
      rows:items.map(emp=>[
        emp.employee_number,
        emp.display_name,
        emp.email||'',
        emp.site_name||'',
        emp.department_name||'',
        emp.designation_name||'',
        emp.hire_date||'',
        emp.status
      ])
    };
  }

  const hasFilters=Boolean(siteFilter||deptFilter||desigFilter||q.trim());

  return <>
    <PageHeader
      title="Employee directory"
      tag="People master"
      sub="Search, filter, sort, import via CSV, and run full lifecycle actions (edit, transfer, offboarding separation, and rehire)."
      actions={<>
        {moduleOn('orgchart')&&<button className="button" onClick={()=>go('hr','orgchart')}><GitBranch size={14}/>Org Chart</button>}
        <ExportMenu
          title="Employee Directory"
          filename={`employees-${status.toLowerCase()}`}
          rowCount={res.data?.total??list.length}
          csvSubtitle="Full company directory (.csv)"
          pdfSubtitle={`Filtered report (${res.data?.total??list.length} rows)`}
          onCustomCsv={exportCsv}
          getDataset={buildPeoplePdfDataset}
        />
        {can('people.write')&&<button className="button" onClick={()=>setCsvOpen(true)}><Upload size={14}/>Import CSV</button>}
        {can('people.write')&&<button className="button primary" onClick={()=>setAdd(true)}><UserPlus size={15}/>Add employee</button>}
      </>}
    />

    <Tabs
      label="Employee directory views"
      value={dirTab}
      onChange={setDirTab}
      items={[
        {id:'directory',label:`All Employees (${allSnap.data?.total??'…'})`,icon:Users},
        {id:'upcoming',label:`Upcoming Joiners${preboardingCount?` (${preboardingCount})`:''}`,icon:CalendarRange},
      ]}
    />

    {dirTab==='upcoming'?<UpcomingJoinersTab
      onAddEmployee={()=>setAdd(true)}
      onOpen360={id=>setOpenEmp({id,action:'',tab:'overview'})}
      onDirectoryChanged={()=>{void res.reload();void allSnap.reload()}}
      initialSelectedId={readinessTargetId}
      onClearInitialSelected={()=>setReadinessTargetId(null)}
    />:<>
    <Kpis label="Workforce summary" items={[
      {label:'Active headcount',value:activeCount,sub:'Current workforce',tone:'ok',icon:Users,onClick:()=>setStatus('Active')},
      {label:'Preboarding',value:preboardingCount,sub:'Awaiting Day 1 / DOJ',tone:preboardingCount?'info':'neutral',icon:CalendarRange,onClick:()=>setDirTab('upcoming')},
      {label:'Active sites',value:activeSites.length,sub:'Manage in Organization Setup',tone:'accent',icon:Building2,onClick:()=>go('hr','organization',{section:'sites'})},
      {label:'Departments',value:activeDepts.length,sub:'Manage in Organization Setup',tone:'violet',icon:Layers,onClick:()=>go('hr','organization',{section:'department'})},
      {label:'Separated',value:sepCount,sub:'Full history preserved',tone:'neutral',icon:UserMinus,onClick:()=>setStatus('Separated')}
    ]}/>

    {exportErr&&<div className="alert error" role="alert">{exportErr}</div>}

    <Panel title="Employee directory" sub="Use row shortcuts for direct Edit, Transfer, Exit, or Rehire — or open Employee 360° for full history.">
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search name, code, email, site, department, designation…"/>
        <select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} style={{width:'auto'}} aria-label="Filter by site">
          <option value="">All sites</option>
          {activeSites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={deptFilter} onChange={e=>setDeptFilter(e.target.value)} style={{width:'auto'}} aria-label="Filter by department">
          <option value="">All departments</option>
          {activeDepts.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        {activeDesigs.length>0&&<select value={desigFilter} onChange={e=>setDesigFilter(e.target.value)} style={{width:'auto'}} aria-label="Filter by designation">
          <option value="">All designations</option>
          {activeDesigs.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </select>}
        <div className="seg-filter" role="group" aria-label="Status filter">
          {['Active','Preboarding','Separated','All'].map(s=><button key={s} type="button" className={status===s?'active':''} onClick={()=>setStatus(s)}>{s}</button>)}
        </div>
        {hasFilters&&<button type="button" className="button sm" onClick={()=>{setSiteFilter('');setDeptFilter('');setDesigFilter('');setQ('')}}><RotateCcw size={12}/>Reset</button>}
        <span className="count">{res.data?.total??0} employee(s)</span>
      </div>

      {res.loading?<Loading/>:res.error?<ErrorState error={res.error} retry={res.reload}/>:list.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Users size={18}/></div>
          <h3>{hasFilters||status!=='All'?'No employees match these filters':'No employees yet'}</h3>
          <p>{hasFilters||status!=='All'?'Clear your search or filters to view all employees.':'Add your first employee or upload a CSV spreadsheet to get started.'}</p>
          {can('people.write')&&!hasFilters&&<span className="inline-actions"><button className="button" onClick={()=>setCsvOpen(true)}><Upload size={14}/>Import CSV</button><button className="button primary" onClick={()=>setAdd(true)}><UserPlus size={14}/>Add employee</button></span>}
        </div>:
        <div className="table-scroll" role="region" aria-label="Employee directory" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('name')}>Employee{sortIcon('name')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('number')}>Code{sortIcon('number')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('department')}>Department &amp; Role{sortIcon('department')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('site')}>Site{sortIcon('site')}</button></th>
                <th>Access &amp; Manager</th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('hire')}>Joined{sortIcon('hire')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('status')}>Status{sortIcon('status')}</button></th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map(x=><tr key={x.id}>
                <td><div className="emp-cell"><span className="avatar-sm">{initials(x.display_name)}</span><div><strong>{x.display_name}</strong><small>{x.email}</small></div></div></td>
                <td><span className="code">{x.employee_number}</span></td>
                <td><strong>{x.department_name||'—'}</strong>{x.designation_name&&<small>{x.designation_name}</small>}</td>
                <td>{x.site_name||'—'}</td>
                <td>
                  {x.username?<span className="code">{x.username}</span>:<span className="muted">No login</span>}
                  <small>{x.manager_name?`Mgr: ${x.manager_name}`:'No manager'}</small>
                </td>
                <td className="mono">{x.hire_date||'—'}</td>
                <td><Pill tone={x.status==='Active'?'ok':x.status==='Preboarding'?'info':'neutral'}>{x.status}</Pill></td>
                <td>
                  <span className="inline-actions">
                    {x.status==='Preboarding'&&<button type="button" className="button sm primary" title="Open Day-1 Readiness & Documents Drawer" onClick={()=>{setReadinessTargetId(x.id);setDirTab('upcoming')}}><FileCheck2 size={12}/>Readiness</button>}
                    <button type="button" className="button sm" title="Open full Employee 360 profile" onClick={()=>setOpenEmp({id:x.id,action:'',tab:'overview'})}><Eye size={12}/>360°</button>
                    {canAssignSalary&&x.status==='Active'&&<button type="button" className="button sm" title="View or assign CTC salary structure" onClick={()=>setOpenEmp({id:x.id,action:'',tab:'compensation'})}><Wallet size={12}/>Salary</button>}
                    {can('people.write')&&x.status==='Active'&&<>
                      <button type="button" className="button sm" title="Edit employee details" onClick={()=>setOpenEmp({id:x.id,action:'edit',tab:'overview'})}><Edit3 size={12}/>Edit</button>
                      <button type="button" className="button sm" title="Effective-dated site or department transfer" onClick={()=>setOpenEmp({id:x.id,action:'transfer',tab:'overview'})}><ArrowRightLeft size={12}/>Transfer</button>
                      <button type="button" className="button sm danger" title="Record employee separation / exit" onClick={()=>setOpenEmp({id:x.id,action:'separate',tab:'overview'})}><UserMinus size={12}/>Exit</button>
                    </>}
                    {can('people.write')&&x.status==='Separated'&&<button type="button" className="button sm primary" title="Rehire employee with new employment span" onClick={()=>setOpenEmp({id:x.id,action:'rehire',tab:'overview'})}><RotateCcw size={12}/>Rehire</button>}
                  </span>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      <Pager p={{page,pages:res.data?.pages||1,size,total:res.data?.total||0,setPage,setSize}}/>
    </Panel>
    </>}

    <EmployeeOnboardingWizard
      open={add}
      onClose={()=>{setAdd(false);clearActionParam();}}
      onCompleted={()=>{void res.reload();void allSnap.reload()}}
      onOpen360={id=>setOpenEmp({id,action:''})}
      onOpenReadiness={id=>{setReadinessTargetId(id);setDirTab('upcoming')}}
      sites={sites.data||[]}
      masters={masters.data||[]}
    />

    <EmployeeCsvImport
      open={csvOpen}
      onClose={()=>{setCsvOpen(false);clearActionParam();}}
      onImported={()=>{void res.reload();void allSnap.reload()}}
      sampleSite={activeSites[0]?.code}
      sampleDept={activeDepts[0]?.name}
    />

    <Employee360Dialog
      id={openEmp?.id||null}
      initialAction={openEmp?.action||''}
      initialTab={openEmp?.tab||'overview'}
      onClose={()=>setOpenEmp(null)}
      onChanged={()=>{void res.reload();void allSnap.reload()}}
      sites={sites.data||[]}
      masters={masters.data||[]}
    />
  </>;
}

export function AccessPage(){
  const {moduleOn}=useApp();
  return <>
    <PageHeader
      title="Accounts & reporting"
      tag="Access & Org Chart"
      sub="Provision employee logins, toggle manager privileges, manage per-user 2FA policies, and assign reporting managers in one directory."
      actions={moduleOn('orgchart')&&<button className="button" onClick={()=>go('hr','orgchart')}><GitBranch size={14}/>View Org Chart</button>}
    />
    <AccountSetup/>
  </>;
}

type Assignment={id:string;username:string;display_name:string;role:string;roles:string[];employee_id:string|null;mfa_policy?:'inherit'|'required'|'exempt'|null;mfa_enabled?:boolean|number;roleGrants:{role:string;siteId:string|null}[]};
const adminRoles:[string,string,string][]=[
  ['hr_admin','HR Admin','People, organization, accounts, leave, payroll close'],
  ['attendance_admin','Attendance Admin','Attendance, shifts, rosters, leave, payroll prep'],
  ['system_admin','System Admin','Health, biometric devices, site kiosks, modules, security, admin roles (no HR PII)']
];

export function AdminRolesPage(){
  const {roles:currentRoles,can}=useApp();
  const a=useData(()=>api<Assignment[]>('/access/assignments'),[]);
  const sites=useData(()=>can('org.read')?api<Site[]>('/org/sites'):Promise.resolve([] as Site[]),[can('org.read')]);
  const [busy,setBusy]=useState('');
  const [err,setErr]=useState('');
  const [add,setAdd]=useState(false);
  const [addErr,setAddErr]=useState('');
  const [siteGrantOpen,setSiteGrantOpen]=useState(false);
  const [matrixOpen,setMatrixOpen]=useState(false);
  const [scopeMessage,setScopeMessage]=useState('');
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState<'all'|'admins'|'scoped'|'standard'>('all');
  const [adminTab,setAdminTab]=useState<'roles'|'sessions'|'security'>('roles');
  const [resetTarget,setResetTarget]=useState<{userId:string;displayName:string;username:string}|null>(null);
  const [mfaResetTarget,setMfaResetTarget]=useState<{userId:string;displayName:string;username:string}|null>(null);
  const [mfaResetReason,setMfaResetReason]=useState('');

  async function revokeUserSessions(u:Assignment){
    setBusy(`revoke:${u.id}`);setErr('');setScopeMessage('');
    try{
      const out=await api<{revoked:number}>(`/access/users/${u.id}/revoke-sessions`,{method:'POST',body:JSON.stringify({reason:'Revoked by System Administrator'})});
      setScopeMessage(`Revoked ${out.revoked} active session(s) for ${u.display_name}.`);
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  async function setUserMfaPolicy(u:Assignment,policy:'inherit'|'required'|'exempt'){
    setBusy(`mfa:${u.id}`);setErr('');setScopeMessage('');
    try{
      await api(`/security/users/${u.id}/mfa-policy`,{method:'PUT',body:JSON.stringify({policy})});
      setScopeMessage(`Updated 2FA policy for ${u.display_name} to ${policy==='required'?'Required':policy==='exempt'?'Exempt':'Company default'}.`);
      await a.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  async function submitAdminMfaReset(e:FormEvent){
    e.preventDefault();
    if(!mfaResetTarget)return;
    setBusy(`mfa-reset:${mfaResetTarget.userId}`);setErr('');setScopeMessage('');
    try{
      await api(`/security/users/${mfaResetTarget.userId}/mfa-reset`,{method:'POST',body:JSON.stringify({reason:mfaResetReason.trim()})});
      setScopeMessage(`2FA cleared for ${mfaResetTarget.displayName}.`);
      setMfaResetTarget(null);setMfaResetReason('');
      await a.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  async function toggle(u:Assignment,role:string){
    setBusy(u.id+role);setErr('');setScopeMessage('');
    try{
      const removing=u.roles.includes(role);
      await api(removing?'/access/assignments/revoke':'/access/assignments',{method:'POST',body:JSON.stringify({userId:u.id,role})});
      await a.reload();
      setScopeMessage(`${removing?'Revoked':'Granted'} ${adminRoles.find(([id])=>id===role)?.[1]||role} for ${u.display_name}.`);
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }
  async function grantSite(f:HTMLFormElement){
    setErr('');setScopeMessage('');const d=new FormData(f);
    try{
      await api('/access/assignments',{method:'POST',body:JSON.stringify({userId:d.get('userId'),role:d.get('role'),siteId:d.get('siteId')})});
      f.reset();setSiteGrantOpen(false);await a.reload();
      setScopeMessage('Site-restricted administrator role granted.');
    }catch(x){setErr((x as Error).message)}
  }

  const users=a.data||[];
  const siteList=sites.data||[];
  const siteNameOf=(id:string|null)=>id?siteList.find(s=>s.id===id)?.name||'Scoped site':'';
  const canGrantSite=can('org.read')&&currentRoles.some(r=>r==='hr_admin'||r==='attendance_admin');

  const hrCount=users.filter(u=>u.roles.includes('hr_admin')).length;
  const attCount=users.filter(u=>u.roles.includes('attendance_admin')).length;
  const sysCount=users.filter(u=>u.roles.includes('system_admin')).length;
  const scopedCount=users.filter(u=>u.roleGrants?.some(g=>!!g.siteId)).length;

  const filtered=users.filter(u=>{
    const isAdmin=u.roles.some(r=>r==='hr_admin'||r==='attendance_admin'||r==='system_admin');
    const hasScoped=u.roleGrants?.some(g=>!!g.siteId);
    if(filter==='admins'&&!isAdmin)return false;
    if(filter==='scoped'&&!hasScoped)return false;
    if(filter==='standard'&&isAdmin)return false;
    if(search.trim()&&!`${u.display_name} ${u.username} ${u.roles.join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()))return false;
    return true;
  });

  return <>
    <PageHeader
      title="Administrator roles"
      tag="Least privilege"
      sub="Assign company-wide or site-restricted HR, Attendance, and System Administrator roles. You can only grant roles you currently hold."
      actions={<>
        <button className="button" onClick={()=>setMatrixOpen(true)}><ShieldCheck size={14}/>Role Matrix</button>
        {can('system.read')&&<button className="button" onClick={()=>go('system','audit')}><ListChecks size={14}/>Audit Trail</button>}
        {canGrantSite&&<button className="button" onClick={()=>{setErr('');setSiteGrantOpen(true)}}><Building2 size={14}/>Grant site-scoped role</button>}
        <button className="button primary" onClick={()=>{setAddErr('');setAdd(true)}}><UserPlus size={15}/>New administrator</button>
      </>}
    />
    {err&&!siteGrantOpen&&<div className="alert error" role="alert">{err}</div>}
    {scopeMessage&&<div className="alert" role="status">{scopeMessage}</div>}

    <Tabs label="Administrator security sections" value={adminTab} onChange={setAdminTab} items={[
      {id:'roles',label:`Role Assignments (${users.length})`,icon:ShieldCheck},
      {id:'sessions',label:'Active Sign-in Sessions',icon:Laptop},
      {id:'security',label:'2FA Policy & IP Allowlist',icon:GlobeLock}
    ]}/>

    {adminTab==='security'&&<SecurityPolicyPanel/>}

    {adminTab==='sessions'&&<ActiveSessionsPanel
      title="Company-wide active sessions"
      sub="Inspect every active administrator, manager, and employee login across the company and terminate sessions immediately."
    />}

    {adminTab==='roles'&&<>
      <Kpis label="Administrator coverage" items={[
        {label:'HR Administrators',value:hrCount,sub:'People, org & payroll close',tone:'info',icon:Users,onClick:()=>setFilter('admins')},
        {label:'Attendance Admins',value:attCount,sub:'Shifts, devices & prep',tone:'accent',icon:Clock3,onClick:()=>setFilter('admins')},
        {label:'System Administrators',value:sysCount,sub:'Health, audit & security',tone:'violet',icon:ShieldCheck,onClick:()=>setFilter('admins')},
        {label:'Site-scoped grants',value:scopedCount,sub:'Restricted to single site',tone:scopedCount?'ok':'neutral',icon:Building2,onClick:()=>setFilter('scoped')}
      ]}/>

      <Panel
        title="Role assignments"
        sub="Check or uncheck a role to grant or revoke company-wide access. Use Reset password or Sign out to handle compromised or locked-out accounts."
        actions={<span className="inline-actions">
          <div className="seg-filter" role="group" aria-label="Filter accounts">
            <button type="button" className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>All ({users.length})</button>
            <button type="button" className={filter==='admins'?'active':''} onClick={()=>setFilter('admins')}>Admins</button>
            <button type="button" className={filter==='scoped'?'active':''} onClick={()=>setFilter('scoped')}>Site-scoped</button>
            <button type="button" className={filter==='standard'?'active':''} onClick={()=>setFilter('standard')}>Standard</button>
          </div>
          <ExportMenu
            title="Administrator Role Assignments"
            subtitle={`Filter: ${filter}`}
            filename={`admin-roles-${filter}`}
            rowCount={filtered.length}
            disabled={!filtered.length}
            getDataset={()=>({
              title:'Administrator Role Assignments',
              subtitle:`Filter: ${filter}`,
              filename:`admin-roles-${filter}`,
              headers:['Name','Username','HR Admin','Attendance Admin','System Admin','Other Access','2FA Status','2FA Policy'],
              rows:filtered.map(u=>[
                u.display_name,
                u.username,
                u.roles.includes('hr_admin')?'Yes':'No',
                u.roles.includes('attendance_admin')?'Yes':'No',
                u.roles.includes('system_admin')?'Yes':'No',
                [u.roles.includes('manager')?'Manager':'',u.employee_id?'Employee':''].filter(Boolean).join(', ')||'—',
                u.mfa_enabled?'Enabled':'Off',
                u.mfa_policy||'inherit'
              ])
            })}
          />
        </span>}
      >
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Search account name, username, or role…"/>
          <span className="count">{filtered.length} account(s)</span>
        </div>
        {a.loading?<Loading/>:a.error?<ErrorState error={a.error} retry={a.reload}/>:
          <div className="table-scroll">
            <table>
              <thead><tr><th>Account</th>{adminRoles.map(([,l,h])=><th key={l} title={h}>{l}</th>)}<th>Other access</th><th>2FA Policy</th><th>Security</th></tr></thead>
              <tbody>
                {filtered.map(u=><tr key={u.id}>
                  <td><div className="emp-cell"><span className="avatar-sm">{initials(u.display_name)}</span><div><strong>{u.display_name}</strong><small className="mono">{u.username}</small></div></div></td>
                  {adminRoles.map(([id])=>{
                    const scopedGrant=u.roleGrants?.find(g=>g.role===id&&g.siteId);
                    return <td key={id}>
                      <label className="role-chk">
                        <input type="checkbox" checked={u.roles.includes(id)} disabled={busy===u.id+id||!currentRoles.includes(id)} onChange={()=>void toggle(u,id)} aria-label={`${id} for ${u.display_name}`}/>
                        {scopedGrant&&<Pill tone="info">{siteNameOf(scopedGrant.siteId)||'Site'}</Pill>}
                      </label>
                    </td>;
                  })}
                  <td><span className="inline-actions">{u.roles.includes('manager')&&<Pill tone="violet">Manager</Pill>}{u.employee_id&&<Pill tone="neutral">Employee</Pill>}</span></td>
                  <td><span className="inline-actions" style={{flexWrap:'nowrap',gap:6}}>
                    <Pill tone={u.mfa_enabled?'ok':'neutral'}><Smartphone size={11}/>{u.mfa_enabled?'On':'Off'}</Pill>
                    <select
                      aria-label={`2FA policy for ${u.display_name}`}
                      value={u.mfa_policy||'inherit'}
                      disabled={busy===`mfa:${u.id}`}
                      style={{width:'auto',padding:'4px 8px',fontSize:12,minHeight:28}}
                      onChange={ev=>void setUserMfaPolicy(u,ev.target.value as 'inherit'|'required'|'exempt')}
                    >
                      <option value="inherit">Company default</option>
                      <option value="required">Require 2FA</option>
                      <option value="exempt">Exempt</option>
                    </select>
                  </span></td>
                  <td><span className="inline-actions">
                    <button type="button" className="button sm" onClick={()=>{setErr('');setResetTarget({userId:u.id,displayName:u.display_name,username:u.username})}}><KeyRound size={12}/>Reset password</button>
                    {Boolean(u.mfa_enabled)&&<button type="button" className="button sm danger" title="Clear lost authenticator (2FA recovery reset)" onClick={()=>{setErr('');setMfaResetReason('');setMfaResetTarget({userId:u.id,displayName:u.display_name,username:u.username})}}><RotateCcw size={12}/>Reset 2FA</button>}
                    <button type="button" className="button sm ghost" title="Revoke all active sessions" disabled={busy===`revoke:${u.id}`} onClick={()=>void revokeUserSessions(u)}><LogOut size={12}/>Sign out</button>
                  </span></td>
                </tr>)}
                {filtered.length===0&&<tr><td colSpan={7} className="empty">No accounts match this filter.</td></tr>}
              </tbody>
            </table>
          </div>}
        <div className="note">Every role grant, 2FA override/reset, password reset, and session revocation is recorded immediately in the immutable Security Audit Trail.</div>
      </Panel>
    </>}

    <AdminResetPasswordDialog
      target={resetTarget}
      onClose={()=>setResetTarget(null)}
      onDone={m=>setScopeMessage(m)}
    />

    <Dialog open={!!mfaResetTarget} onClose={()=>{setMfaResetTarget(null);setErr('')}} title={`Reset 2FA · ${mfaResetTarget?.displayName||''}`} sub="Clears this user’s enrolled authenticator and recovery codes so they can recover access and re-enroll.">
      <form id="admin-mfa-reset-form" onSubmit={submitAdminMfaReset}>
        <label>Audit reason (required)
          <input value={mfaResetReason} onChange={e=>setMfaResetReason(e.target.value)} required minLength={3} maxLength={400} placeholder="e.g. Lost phone / hardware replacement"/>
        </label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setMfaResetTarget(null)}>Cancel</button>
        <button className="button danger" form="admin-mfa-reset-form" disabled={busy.startsWith('mfa-reset:')||mfaResetReason.trim().length<3}>{busy.startsWith('mfa-reset:')?'Resetting…':'Confirm 2FA Reset'}</button>
      </div>
    </Dialog>

    <FormDialog open={siteGrantOpen} onClose={()=>{setSiteGrantOpen(false);setErr('')}} wide title="Grant site-restricted admin role" sub="Restricts an administrator to a single operating site inside Site Workspace. Revoke any existing company-wide role first." label="Grant site role" busyLabel="Granting…" error={err} submit={grantSite}>
      <div className="form-section">
        <h4>Target user account</h4>
        <label>Account
          <select name="userId" required defaultValue="">
            <option value="">Select account</option>
            {users.map(u=><option key={u.id} value={u.id}>{u.display_name} · {u.username}</option>)}
          </select>
        </label>
      </div>
      <div className="form-section">
        <h4>Role &amp; operating site boundary</h4>
        <div className="sub-grid-2">
          <label>Role
            <select name="role" required defaultValue="">
              <option value="">Select role</option>
              {adminRoles.filter(([id])=>id!=='system_admin'&&currentRoles.includes(id)).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label>Operating site
            <select name="siteId" required defaultValue="">
              <option value="">Select active site</option>
              {siteList.filter(s=>s.status==='Active').map(s=><option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}
            </select>
          </label>
        </div>
        <p className="muted" style={{fontSize:12,margin:0}}>System Administrator is always company-wide and cannot be site-scoped. Site-restricted administrators cannot view or modify employees or devices at other sites.</p>
      </div>
    </FormDialog>

    <FormDialog open={add} onClose={()=>{setAdd(false);setAddErr('')}} wide title="Provision new administrator" sub="Creates a dedicated sign-in account with the selected administrator roles." label="Create administrator" busyLabel="Creating…" error={addErr} submit={async f=>{setAddErr('');const d=new FormData(f);try{await api('/admin-users',{method:'POST',body:JSON.stringify({username:d.get('username'),displayName:d.get('displayName'),password:d.get('password'),roles:d.getAll('roles')})});f.reset();setAdd(false);await a.reload();setScopeMessage('New administrator account provisioned.')}catch(x){setAddErr((x as Error).message)}}}>
      <div className="form-section">
        <h4>Administrator identity</h4>
        <div className="sub-grid-2">
          <label>Display name<input name="displayName" required maxLength={150} placeholder="e.g. Kavita Nair"/></label>
          <label>Username<input name="username" required minLength={3} maxLength={100} placeholder="e.g. kavita.nair"/></label>
        </div>
        <label>Initial password<input name="password" type="password" required minLength={12} autoComplete="new-password" placeholder="Min 12 chars with uppercase, lowercase, number & symbol"/></label>
      </div>
      <div className="form-section">
        <h4>Assigned administrator roles</h4>
        {adminRoles.map(([id,l,h])=><label key={id} className="chk-inline">
          <input type="checkbox" name="roles" value={id} disabled={!currentRoles.includes(id)}/>
          <span><strong>{l}</strong> — <span className="muted">{h}</span></span>
        </label>)}
      </div>
    </FormDialog>

    <Dialog open={matrixOpen} onClose={()=>setMatrixOpen(false)} wide title="Administrator role & separation-of-duties matrix" sub="Every API route enforces named capabilities server-side. System Admin is deliberately isolated from employee HR and payroll records." footer={<button type="button" className="button primary" onClick={()=>setMatrixOpen(false)}>Done</button>}>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Domain / Capability</th><th>HR Admin</th><th>Attendance Admin</th><th>System Admin</th></tr></thead>
          <tbody>
            <tr><td><strong>People &amp; Organization</strong><small>Employees, legal entities, sites, org masters</small></td><td><Pill tone="ok">Full</Pill></td><td><Pill tone="info">Read only</Pill></td><td><Pill tone="neutral">No access</Pill></td></tr>
            <tr><td><strong>Employee Accounts &amp; Reporting</strong><small>Provision logins, manager access, reporting lines</small></td><td><Pill tone="ok">Full</Pill></td><td><Pill tone="neutral">No access</Pill></td><td><Pill tone="neutral">No access</Pill></td></tr>
            <tr><td><strong>Shifts, Rosters &amp; Punches</strong><small>Shift masters, attendance outcomes, manual punches</small></td><td><Pill tone="info">Read only</Pill></td><td><Pill tone="ok">Full</Pill></td><td><Pill tone="neutral">No access</Pill></td></tr>
            <tr><td><strong>Biometric Devices &amp; Queue</strong><small>Register terminals, gateway tokens, user mappings</small></td><td><Pill tone="neutral">No access</Pill></td><td><Pill tone="ok">Full</Pill></td><td><Pill tone="neutral">No access</Pill></td></tr>
            <tr><td><strong>Leave &amp; Holidays</strong><small>Policies, calendars, balances, accruals, approvals</small></td><td><Pill tone="ok">Full</Pill></td><td><Pill tone="ok">Full</Pill></td><td><Pill tone="neutral">No access</Pill></td></tr>
            <tr><td><strong>Payroll Handoff (Two-Person Control)</strong><small>Prepare calculation vs. independent seal &amp; lock</small></td><td><Pill tone="warn">Close / Seal</Pill></td><td><Pill tone="info">Prepare / Calc</Pill></td><td><Pill tone="neutral">No access</Pill></td></tr>
            <tr><td><strong>System Health, Roles &amp; Audit Trail</strong><small>Migrations, admin role governance, immutable audit log</small></td><td><Pill tone="neutral">No access</Pill></td><td><Pill tone="neutral">No access</Pill></td><td><Pill tone="ok">Full</Pill></td></tr>
          </tbody>
        </table>
      </div>
    </Dialog>
  </>;
}

export function AttendancePage({params}:{params:URLSearchParams}){
  const {can,moduleOn,pageSize,workspace}=useApp();
  const [tab,setTab]=useState<'outcomes'|'ledger'|'policies'|'reg_policies'|'inspector'>(()=>{
    const s=params.get('section');
    if(s==='ledger'||s==='policies'||s==='reg_policies'||s==='inspector'||s==='outcomes')return s;
    return 'outcomes';
  });
  const [q,setQ]=useGridSearch('punches');
  const [direction,setDirection]=useState('All');
  const [source,setSource]=useState('All');
  const [page,setPage]=useState(0);
  const [size,setSize]=useState(pageSize);
  const [add,setAdd]=useState(params.get('action')==='add');
  const [bulkRegOpen,setBulkRegOpen]=useState(false);
  const [outcomesRefresh,setOutcomesRefresh]=useState(0);
  const [err,setErr]=useState('');
  const [exportErr,setExportErr]=useState('');

  const paramSection=params.get('section');
  const paramAction=params.get('action');

  useEffect(()=>setSize(pageSize),[pageSize]);
  useEffect(()=>setPage(0),[q,direction,source]);
  useEffect(()=>{
    if(paramSection==='ledger'||paramSection==='policies'||paramSection==='reg_policies'||paramSection==='inspector'||paramSection==='outcomes')setTab(paramSection);
  },[paramSection]);
  useEffect(()=>{if(paramAction==='add')setAdd(true)},[paramAction]);

  const query=`/punches/paged?page=${page+1}&pageSize=${size}&direction=${direction}&source=${source}&q=${encodeURIComponent(q.trim())}`;
  const p=useData(()=>api<PagedResponse<Punch>>(query),[query]);

  async function exportCsv(){
    setExportErr('');
    try{
      downloadCsvFile(await apiText('/exports/punches.csv'),'inattend-punches.csv');
      notifyToast('Exported raw punch evidence ledger to CSV.','ok');
    }catch(x){setExportErr((x as Error).message)}
  }

  async function buildPunchPdfDataset(){
    const full=await api<PagedResponse<Punch>>(`/punches/paged?page=1&pageSize=1000&direction=${direction}&source=${source}&q=${encodeURIComponent(q.trim())}`);
    const items=full.items||p.data?.items||[];
    return {
      title:'Raw Punch Evidence Ledger',
      subtitle:`Direction: ${direction} · Source: ${source}${q.trim()?` · Search: "${q.trim()}"`:''}`,
      filename:'raw-punch-ledger',
      headers:['Employee','Employee Code','Time','Direction','Source','Work Mode'],
      rows:items.map(x=>[x.display_name,x.employee_number,dateTime(x.occurred_at),x.direction,x.source,x.work_mode||'—'])
    };
  }

  return <>
    <PageHeader
      title="Attendance operations"
      tag="Daily logs & rules"
      sub="Review calculated daily attendance outcomes across shifts and leave, inspect raw punches, and configure overtime caps."
      actions={<>
        {moduleOn('shifts')&&<button className="button" onClick={()=>go(workspace,'shifts')}><CalendarRange size={14}/>Shifts &amp; Rosters</button>}
        {can('payroll.read')&&moduleOn('payroll')&&<button className="button" onClick={()=>go(workspace,'payroll')}><FileCheck2 size={14}/>Payroll &amp; Closing</button>}
        {can('attendance.write')&&<button type="button" className="button" onClick={()=>setBulkRegOpen(true)}><Users size={14}/>Bulk regularize</button>}
        {can('attendance.write')&&<button className="button primary" onClick={()=>setAdd(true)}><Clock3 size={15}/>Record punch</button>}
      </>}
    />

    <Tabs label="Attendance sections" value={tab} onChange={v=>{setTab(v);go(workspace,'attendance',v==='outcomes'?undefined:{section:v},true);}} items={[
      {id:'outcomes',label:'Daily Attendance Outcomes',icon:ListChecks},
      {id:'ledger',label:'Raw Punch Ledger',icon:Clock3},
      ...(can('attendance.write')?[
        {id:'policies' as const,label:'Overtime Rules',icon:ShieldCheck},
        {id:'reg_policies' as const,label:'Regularization Policies',icon:Sliders}
      ]:[]),
      {id:'inspector',label:'Day Diagnostics',icon:Search}
    ]}/>

    {exportErr&&<div className="alert error" role="alert">{exportErr}</div>}

    {tab==='outcomes'&&<AttendanceOutcomes refreshKey={outcomesRefresh}/>}

    {tab==='ledger'&&<Panel
      title="Raw punch evidence"
      sub="Immutable punch feed from web, biometric readers, manual entries, and approved regularizations."
      actions={<ExportMenu
        title="Raw Punch Evidence Ledger"
        filename="raw-punch-ledger"
        rowCount={p.data?.total??0}
        csvSubtitle="Full company punches (.csv)"
        pdfSubtitle={`Filtered punches (${Math.min(p.data?.total??0,1000)} rows)`}
        onCustomCsv={exportCsv}
        getDataset={buildPunchPdfDataset}
      />}
    >
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} placeholder="Search employee name, code, or source…"/>
        <select value={direction} onChange={x=>setDirection(x.target.value)} style={{width:'auto'}} aria-label="Direction filter">
          <option value="All">All directions</option><option value="IN">IN</option><option value="OUT">OUT</option>
        </select>
        <select value={source} onChange={x=>setSource(x.target.value)} style={{width:'auto'}} aria-label="Source filter">
          <option value="All">All sources</option><option value="Web">Web</option><option value="Device">Device</option><option value="Manual">Manual</option><option value="Regularization">Regularization</option>
        </select>
        <span className="count">{p.data?.total??0} punch(es)</span>
      </div>
      {p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:
        <DataGrid label="Punch evidence" exportable={false} rows={p.data?.items||[]} rowKey={x=>x.id} empty="No punch evidence matches the selected filters." columns={[
          {id:'employee',label:'Employee',sortBy:x=>x.display_name,render:x=><div className="emp-cell"><span className="avatar-sm">{initials(x.display_name)}</span><div><strong>{x.display_name}</strong><small className="mono">{x.employee_number}</small></div></div>},
          {id:'time',label:'Time',sortBy:x=>x.occurred_at,render:x=><span className="mono">{dateTime(x.occurred_at)}</span>},
          {id:'direction',label:'Direction',sortBy:x=>x.direction,render:x=><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill>},
          {id:'source',label:'Source',sortBy:x=>x.source,render:x=>x.source},
          {id:'mode',label:'Work mode',render:x=>x.work_mode?<Pill tone="info">{x.work_mode}</Pill>:'—'}
        ]}/>}
      <Pager p={{page,pages:p.data?.pages||1,size,total:p.data?.total||0,setPage,setSize}}/>
    </Panel>}

    {tab==='policies'&&can('attendance.write')&&<AttendancePolicies/>}

    {tab==='reg_policies'&&can('attendance.write')&&<RegularizationPolicyPanel/>}

    {tab==='inspector'&&<div className="grid g-2">
      <AttendanceSummary/>
      <ShiftPreview/>
    </div>}

    <FormDialog open={add} onClose={()=>{setAdd(false);setErr('');if(paramAction)go(workspace,'attendance',tab==='outcomes'?undefined:{section:tab},true);}} title="Record manual punch" sub="Manual punches are recorded in the immutable ledger with your administrator audit trail." label="Record punch" busyLabel="Saving…" error={err} submit={async f=>{setErr('');const d=new FormData(f);try{const local=String(d.get('occurredAt'));const date=new Date(local);if(!local||Number.isNaN(date.getTime()))throw new Error('Enter a valid punch time.');await api('/punches',{method:'POST',body:JSON.stringify({employeeId:d.get('employeeId'),direction:d.get('direction'),occurredAt:date.toISOString()})});f.reset();setAdd(false);if(paramAction)go(workspace,'attendance',tab==='outcomes'?undefined:{section:tab},true);await p.reload()}catch(x){setErr((x as Error).message)}}}>
      <div>Employee<EmployeeOptionSelect name="employeeId"/></div>
      <div className="sub-grid-2"><label>Punch date &amp; time<input type="datetime-local" name="occurredAt" required/></label><label>Direction<select name="direction"><option value="IN">Clock IN</option><option value="OUT">Clock OUT</option></select></label></div>
    </FormDialog>
    <BulkRegularizationModal open={bulkRegOpen} onClose={()=>setBulkRegOpen(false)} onApplied={async()=>{setOutcomesRefresh(n=>n+1);await p.reload()}}/>
  </>;
}

export function LeaveAdminPage({params}:{params:URLSearchParams}){

  return <>
    <PageHeader title="Leave administration" tag="Leave & Holidays" sub="Approve requests, manage leave policies, adjust balances, run accruals, and maintain the holiday calendar."/>
    <Leave employees={[]} initialTab={params.get('section')||'requests'} requestOnOpen={params.get('action')==='request'}/>
  </>;
}

function heartbeatState(at:string|null):{label:string;tone:'ok'|'warn'|'neutral'}{
  if(!at)return {label:'No check-in',tone:'neutral'};
  const ageMin=(Date.now()-Date.parse(at))/60000;
  if(ageMin<=30)return {label:'Online',tone:'ok'};
  return {label:'Stale (>30m)',tone:'warn'};
}

function heartbeatAge(at:string|null){
  if(!at)return 'Never checked in';
  const mins=Math.max(0,Math.round((Date.now()-Date.parse(at))/60000));
  if(mins<1)return 'Just now';
  if(mins<60)return `${mins} min ago`;
  const hrs=Math.floor(mins/60);
  if(hrs<24)return `${hrs}h ${mins%60}m ago`;
  return `${Math.floor(hrs/24)}d ago`;
}

const VENDOR_PRESETS=['eSSL','ZKTeco','Matrix COSEC','Hikvision','Suprema BioStar','Realtime Biometrics','Custom'];

type DeviceDirectory={sites:{id:string;code:string;name:string;time_zone:string}[];employees:{id:string;employee_number:string;display_name:string;status:string;site_id:string|null}[]};

export function DevicesPage({params}:{params:URLSearchParams}){
  const {workspace}=useApp();
  const dir=useData(()=>api<DeviceDirectory>('/devices/directory'),[]);
  const d=useData(()=>api<Device[]>('/devices'),[]);
  const dirSites=dir.data?.sites||[];
  const dirEmployees=dir.data?.employees||[];
  const [add,setAdd]=useState(params.get('action')==='add');
  const [vendorPreset,setVendorPreset]=useState('eSSL');
  const [connMethod,setConnMethod]=useState<ConnectionMethod>('adms_push');
  const [editingConn,setEditingConn]=useState<Device|null>(null);
  const [editMethod,setEditMethod]=useState<ConnectionMethod>('rest_api');
  const [binding,setBinding]=useState<Device|null>(null);
  const [inspecting,setInspecting]=useState<Device|null>(null);
  const [inspectRevs,setInspectRevs]=useState<{id:string;reason:string;revoked_at:string}[]>([]);
  const [selectedDeviceId,setSelectedDeviceId]=useState('');
  const [err,setErr]=useState('');
  const paramAction=params.get('action');
  useEffect(()=>{if(paramAction==='add')setAdd(true)},[paramAction]);
  const rawSec=params.get('section');
  const section=(rawSec==='events'||rawSec==='credentials'||rawSec==='protocol')?rawSec:'overview';
  const devices=d.data||[];
  const heldTotal=devices.reduce((n,x)=>n+Number(x.attention_events),0);
  const issuedCount=devices.filter(x=>Number(x.has_credential)>0).length;
  const siteBoundCount=devices.filter(x=>!!x.site_id).length;
  const activeHeartbeats=devices.filter(x=>x.last_heartbeat_at&&(Date.now()-Date.parse(x.last_heartbeat_at))<=30*60000).length;

  useEffect(()=>{
    if(!inspecting){setInspectRevs([]);return;}
    let active=true;
    api<{id:string;reason:string;revoked_at:string}[]>(`/devices/${inspecting.id}/credential/revocations`)
      .then(list=>{if(active)setInspectRevs(list||[])})
      .catch(()=>{if(active)setInspectRevs([])});
    return ()=>{active=false};
  },[inspecting]);

  const setupSteps=[
    {num:1,title:'Register reader',meta:devices.length?`${devices.length} registered`:'Add terminal',done:devices.length>0,go:'overview'},
    {num:2,title:'Bind to site',meta:`${siteBoundCount}/${devices.length} bound`,done:devices.length>0&&siteBoundCount===devices.length,go:'overview'},
    {num:3,title:'Issue token',meta:`${issuedCount}/${devices.length} issued`,done:devices.length>0&&issuedCount===devices.length,go:'credentials'},
    {num:4,title:'Map user codes',meta:'Link device IDs',done:issuedCount>0,go:'credentials'},
    {num:5,title:'Verify push queue',meta:heldTotal?`${heldTotal} held`:'Queue clear',done:heldTotal===0&&devices.length>0,warn:heldTotal>0,go:'events'}
  ];

  function openDeviceCredentials(devId:string){
    setSelectedDeviceId(devId);
    setInspecting(null);
    go('system','devices',{section:'credentials'},true);
  }

  return <>
    <PageHeader
      title="Biometric devices & hardware gateways"
      tag="eSSL · ZKTeco · Matrix COSEC · Hikvision"
      sub="Connect attendance machines via Direct ADMS Cloud Push, MS-SQL Sync, Vendor SDK, or REST/ISAPI API. Manage device tokens, user ID mappings, and lossless event queues."
      actions={<>
        <button type="button" className="button" onClick={()=>go(workspace,'help',{topic:'hardware'})}><BookOpen size={14}/>Setup guide</button>
        <button type="button" className="button primary" onClick={()=>{setVendorPreset('eSSL');setConnMethod('adms_push');setErr('');setAdd(true)}}><Plus size={15}/>Register device</button>
      </>}
    />

    <Kpis items={[
      {label:'Registered devices',value:devices.length,sub:`${siteBoundCount} bound to sites`,tone:'info',icon:Cpu},
      {label:'Tokens issued',value:issuedCount,sub:'Active gateway credentials',tone:'accent',icon:KeyRound},
      {label:'Online heartbeats',value:activeHeartbeats,sub:'Checked in within 30m',tone:activeHeartbeats?'ok':'neutral',icon:Fingerprint},
      {label:'Held events',value:heldTotal,sub:'Unmapped or protected',tone:heldTotal?'bad':'ok',icon:ListChecks,onClick:()=>go('system','devices',{section:'events'},true)}
    ]}/>

    <Tabs label="Device sections" value={section} onChange={v=>go('system','devices',v==='overview'?undefined:{section:v},true)} items={[
      {id:'overview',label:'Devices & Setup',icon:Fingerprint},
      {id:'credentials',label:'Tokens & User Mapping',icon:KeyRound},
      {id:'events',label:`Event Queue (${heldTotal})`,icon:ListChecks},
      {id:'protocol',label:'Protocol & Diagnostics',icon:Server}
    ]}/>

    {section==='overview'&&<div className="stack">
      <div className="stepper" aria-label="Device setup workflow">
        {setupSteps.map(s=><button key={s.num} type="button" className={`step-btn ${s.warn?'is-warn':s.done?'is-done':''}`} onClick={()=>go('system','devices',s.go==='overview'?undefined:{section:s.go},true)}>
          <span className="step-num">{s.num}</span>
          <span className="step-meta"><b>{s.title}</b><small>{s.meta}</small></span>
        </button>)}
      </div>

      <Panel title="Device inventory" sub="Bind each reader to a site so punches align with the site’s time zone and roster. Click Diagnostics to inspect health and credentials.">
        {d.error?<ErrorState error={d.error} retry={d.reload}/>:!d.loading&&devices.length===0?
          <div className="empty-state">
            <div className="empty-state-icon"><Cpu size={18}/></div>
            <h3>No biometric devices registered</h3>
            <p>Register your first eSSL, ZKTeco, Matrix COSEC, or Hikvision terminal, assign it to a site, and issue a gateway token.</p>
            <button className="button primary" onClick={()=>setAdd(true)}><Plus size={14}/>Register first device</button>
          </div>:
          <DataGrid loading={d.loading} label="Device inventory" rows={devices} rowKey={x=>x.id} empty="No devices registered." columns={[
            {id:'code',label:'Code & SN',render:x=><><span className="code">{x.code}</span>{x.serial_number&&<small className="mono">SN: {x.serial_number}</small>}</>},
            {id:'name',label:'Device & brand',render:x=><><strong>{x.name}</strong><small>{x.vendor}{x.model_name?` · ${x.model_name}`:''}</small></>},
            {id:'method',label:'Connection',render:x=>{const m=(x.connection_method||'rest_api') as ConnectionMethod;const info=CONNECTION_METHOD_INFO[m]||CONNECTION_METHOD_INFO.rest_api;return <><strong>{info.short}</strong><small className="mono">{x.tz_offset||'+05:30'}</small></>}},
            {id:'site',label:'Site',render:x=>x.site_id?dirSites.find(s=>s.id===x.site_id)?.name||'Assigned':<button className="button sm" onClick={()=>{setErr('');setBinding(x)}}>Assign site</button>},
            {id:'credential',label:'Token',render:x=>Number(x.has_credential)?<Pill tone="ok">Issued</Pill>:<Pill tone="warn">Pending</Pill>},
            {id:'heartbeat',label:'Gateway status',render:x=>{const hb=heartbeatState(x.last_heartbeat_at);return <><Pill tone={hb.tone}>{hb.label}</Pill><small className="mono">{x.last_heartbeat_at?dateTime(x.last_heartbeat_at):'Never'}</small></>;}},
            {id:'last',label:'Last punch',render:x=><span className="mono">{x.last_event_at?dateTime(x.last_event_at):'—'}</span>},
            {id:'attention',label:'Queue',render:x=>Number(x.attention_events)?<button className="link" onClick={()=>go('system','devices',{section:'events'})}>{x.attention_events} to resolve</button>:<span className="tone-ok">Clear</span>},
            {id:'actions',label:'Actions',render:x=><span className="inline-actions">
              <button type="button" className="button sm" onClick={()=>setInspecting(x)}><Eye size={12}/>Diagnostics</button>
              <button type="button" className="button sm ghost" onClick={()=>openDeviceCredentials(x.id)}><KeyRound size={12}/>Token</button>
            </span>}
          ]}/>}
      </Panel>
    </div>}

    {section==='credentials'&&<div className="grid g-2">
      <DeviceAccess devices={devices} initialDeviceId={selectedDeviceId} onChanged={()=>void d.reload()}/>
      <DeviceMappings devices={devices} employees={dirEmployees.filter(x=>x.status==='Active')} initialDeviceId={selectedDeviceId}/>
    </div>}

    {section==='events'&&<DeviceEventLog employees={dirEmployees} onChanged={()=>void d.reload()}/>}

    {section==='protocol'&&<div className="stack">
      <HardwareProtocolCenter/>
      <MatrixPreview/>
    </div>}

    <FormDialog
      open={add}
      onClose={()=>{setAdd(false);setErr('');if(paramAction)go('system','devices',section==='overview'?undefined:{section},true);}}
      wide
      title="Register biometric device"
      sub="Register an eSSL, ZKTeco, Matrix COSEC, Hikvision, or custom terminal with its connection method, serial number, and site binding."
      label="Register device"
      busyLabel="Saving…"
      error={err}
      submit={async f=>{
        setErr('');
        const fd=new FormData(f);
        const vendorChoice=String(fd.get('vendorPreset')||'eSSL');
        const vendor=vendorChoice==='Custom'?String(fd.get('vendorCustom')||'').trim():vendorChoice;
        if(!vendor){setErr('Enter a custom vendor name.');return;}
        const method=String(fd.get('connectionMethod')||'rest_api') as ConnectionMethod;
        const mssqlTable=String(fd.get('mssqlTable')||'').trim();
        const mssqlServer=String(fd.get('mssqlServer')||'').trim();
        const payload:Record<string,unknown>={
          code:String(fd.get('code')||'').trim(),
          name:String(fd.get('name')||'').trim(),
          vendor,
          connectionMethod:method,
          serialNumber:String(fd.get('serialNumber')||'').trim()||undefined,
          modelName:String(fd.get('modelName')||'').trim()||undefined,
          tzOffset:String(fd.get('tzOffset')||'+05:30').trim()||'+05:30',
        };
        if(method==='mssql_sync'&&(mssqlTable||mssqlServer)){
          payload.connectionConfig={...(mssqlServer?{mssqlServer}:{}),...(mssqlTable?{mssqlTable}:{})};
        }
        const siteId=String(fd.get('siteId')||'');
        if(siteId)payload.siteId=siteId;
        try{
          await api('/devices',{method:'POST',body:JSON.stringify(payload)});
          f.reset();setAdd(false);if(paramAction)go('system','devices',section==='overview'?undefined:{section},true);await d.reload();
          notifyToast('Biometric device registered. Issue a gateway token to start receiving punches.','ok');
        }catch(x){setErr((x as Error).message)}
      }}
    >
      <div className="form-section">
        <h4>Terminal identity &amp; brand</h4>
        <div className="sub-grid-2">
          <label>Device code<input name="code" required maxLength={64} placeholder="e.g. BLR-GATE-01"/></label>
          <label>Hardware brand
            <select name="vendorPreset" value={vendorPreset} onChange={ev=>{const v=ev.target.value;setVendorPreset(v);setConnMethod(recommendedMethodForBrand(v));}}>
              {VENDOR_PRESETS.map(v=><option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        </div>
        {vendorPreset==='Custom'&&<label>Custom vendor / model<input name="vendorCustom" required maxLength={100} placeholder="e.g. Honeywell Access Controller"/></label>}
        <div className="sub-grid-2">
          <label>Display name<input name="name" required maxLength={150} placeholder="Bengaluru Main Gate Reader"/></label>
          <label>Model name (optional)<input name="modelName" maxLength={100} placeholder="e.g. eSSL X990 / uFace800 / DS-K1T341"/></label>
        </div>
      </div>
      <div className="form-section">
        <h4>Primary connection method</h4>
        <div className="sub-grid-2">
          <label>Connection protocol
            <select name="connectionMethod" value={connMethod} onChange={ev=>setConnMethod(ev.target.value as ConnectionMethod)}>
              {(Object.keys(CONNECTION_METHOD_INFO) as ConnectionMethod[]).map(k=><option key={k} value={k}>{CONNECTION_METHOD_INFO[k].label}</option>)}
            </select>
          </label>
          <label>Hardware serial number (SN)
            <input name="serialNumber" maxLength={100} placeholder={connMethod==='adms_push'?'Required for ADMS push (e.g. CEX722190042)':'Optional device serial / MID'}/>
          </label>
        </div>
        <p className="muted" style={{fontSize:12,margin:'0 0 8px'}}>{CONNECTION_METHOD_INFO[connMethod].summary} Endpoint: <code className="mono">{CONNECTION_METHOD_INFO[connMethod].endpoint}</code></p>
        <div className="sub-grid-2">
          <label>Device local UTC offset<input name="tzOffset" defaultValue="+05:30" pattern="[+-]\d{2}:\d{2}" maxLength={12} placeholder="+05:30"/></label>
          {connMethod==='mssql_sync'&&<label>SQL Server table / view (optional)<input name="mssqlTable" maxLength={120} placeholder="dbo.DeviceLogs_4_2026"/></label>}
        </div>
        {connMethod==='mssql_sync'&&<label>Local SQL Server host label (non-secret reference)<input name="mssqlServer" maxLength={120} placeholder="e.g. WIN-HR-SQL01\\SQLEXPRESS"/></label>}
      </div>
      <div className="form-section">
        <h4>Site &amp; time-zone binding</h4>
        <label>Assigned site
          <select name="siteId" defaultValue={dirSites[0]?.id||''}>
            <option value="">Company-wide (unscoped)</option>
            {dirSites.map(s=><option key={s.id} value={s.id}>{s.name} · {s.code} ({s.time_zone})</option>)}
          </select>
        </label>
        <p className="muted" style={{fontSize:12,margin:0}}>Binding a reader to a site ensures incoming punches evaluate against that site’s time zone, shift windows, and site-scoped administrators.</p>
      </div>
    </FormDialog>

    <FormDialog
      open={!!binding}
      onClose={()=>{setBinding(null);setErr('')}}
      title="Assign device to site"
      sub="Permanent site binding revokes any existing gateway token. Issue a new token immediately after binding."
      label="Assign site"
      busyLabel="Assigning…"
      error={err}
      submit={async f=>{
        if(!binding)return;
        setErr('');
        try{
          await api(`/devices/${binding.id}/site`,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(f)))});
          setBinding(null);await d.reload();
        }catch(x){setErr((x as Error).message)}
      }}
    >
      <div className="form-section">
        <h4>Selected terminal</h4>
        <p style={{margin:0}}><strong>{binding?.name}</strong> · <span className="code">{binding?.code}</span></p>
      </div>
      <div className="form-section">
        <h4>Target site &amp; audit reason</h4>
        <label>Site
          <select name="siteId" required defaultValue="">
            <option value="">Select active site</option>
            {dirSites.map(s=><option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}
          </select>
        </label>
        <label>Reason<textarea name="reason" required maxLength={500} placeholder="Moved terminal to Bengaluru plant gate"/></label>
      </div>
    </FormDialog>

    <Dialog
      open={!!inspecting}
      onClose={()=>setInspecting(null)}
      wide
      title={inspecting?`Device Diagnostics · ${inspecting.name}`:'Device Diagnostics'}
      sub={inspecting?`${inspecting.code} · ${inspecting.vendor}${inspecting.model_name?` (${inspecting.model_name})`:''}`:''}
      footer={inspecting&&<>
        <button type="button" className="button" onClick={()=>setInspecting(null)}>Close</button>
        <button type="button" className="button" onClick={()=>{const dev=inspecting;setInspecting(null);setEditMethod(((dev.connection_method||'rest_api') as ConnectionMethod));setErr('');setEditingConn(dev)}}><Edit3 size={13}/>Edit Connection</button>
        {!inspecting.site_id&&<button type="button" className="button" onClick={()=>{const dev=inspecting;setInspecting(null);setErr('');setBinding(dev)}}>Assign Site</button>}
        <button type="button" className="button" onClick={()=>{setInspecting(null);go('system','devices',{section:'events'},true)}}>View Event Queue</button>
        <button type="button" className="button primary" onClick={()=>openDeviceCredentials(inspecting.id)}><KeyRound size={14}/>Manage Token &amp; Mappings</button>
      </>}
    >
      {inspecting&&<div className="stack">
        <div className="payroll-totals-strip">
          <div><small>Gateway heartbeat</small><strong className={heartbeatState(inspecting.last_heartbeat_at).tone==='ok'?'tone-ok':heartbeatState(inspecting.last_heartbeat_at).tone==='warn'?'tone-warn':''}>{heartbeatState(inspecting.last_heartbeat_at).label}</strong></div>
          <div><small>Last check-in</small><strong className="mono">{heartbeatAge(inspecting.last_heartbeat_at)}</strong></div>
          <div><small>Credential</small><strong className={Number(inspecting.has_credential)?'tone-ok':'tone-warn'}>{Number(inspecting.has_credential)?'Active':'Not issued'}</strong></div>
          <div><small>Queue attention</small><strong className={Number(inspecting.attention_events)?'tone-bad':'tone-ok'}>{inspecting.attention_events} held</strong></div>
        </div>
        <div className="form-section">
          <h4>Terminal &amp; connection profile</h4>
          <dl className="kv" style={{margin:0}}>
            <dt>Device code</dt><dd className="mono">{inspecting.code}</dd>
            <dt>Brand / Model</dt><dd>{inspecting.vendor}{inspecting.model_name?` · ${inspecting.model_name}`:''}</dd>
            <dt>Connection method</dt><dd>{(CONNECTION_METHOD_INFO[(inspecting.connection_method||'rest_api') as ConnectionMethod]||CONNECTION_METHOD_INFO.rest_api).label}</dd>
            <dt>Serial number (SN)</dt><dd className="mono">{inspecting.serial_number||'Not set (falls back to device code)'}</dd>
            <dt>Local UTC offset</dt><dd className="mono">{inspecting.tz_offset||'+05:30'}</dd>
            <dt>Bound site</dt><dd>{inspecting.site_id?dirSites.find(s=>s.id===inspecting.site_id)?.name||'Assigned':'Company-wide (unassigned)'}</dd>
            <dt>Last punch received</dt><dd className="mono">{inspecting.last_event_at?dateTime(inspecting.last_event_at):'No punches yet'}</dd>
            <dt>Registered at</dt><dd className="mono">{dateTime(inspecting.created_at)}</dd>
          </dl>
        </div>
        <div className="form-section" style={{marginBottom:0}}>
          <h4>Credential revocation history ({inspectRevs.length})</h4>
          {inspectRevs.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No credentials have been revoked on this terminal.</p>:
            <ul className="timeline" style={{margin:0}}>
              {inspectRevs.slice(0,5).map(r=><li key={r.id}><b>Token revoked</b><small>{dateTime(r.revoked_at)} · {r.reason}</small></li>)}
            </ul>}
        </div>
      </div>}
    </Dialog>

    <FormDialog
      open={!!editingConn}
      onClose={()=>{setEditingConn(null);setErr('')}}
      title="Edit device connection"
      sub={editingConn?`Update protocol, serial number, or timezone offset for ${editingConn.name} (${editingConn.code}).`:''}
      label="Save connection"
      busyLabel="Saving…"
      error={err}
      submit={async f=>{
        if(!editingConn)return;
        setErr('');
        const fd=new FormData(f);
        const method=String(fd.get('connectionMethod')||'rest_api') as ConnectionMethod;
        const mssqlTable=String(fd.get('mssqlTable')||'').trim();
        const payload:Record<string,unknown>={
          vendor:String(fd.get('vendor')||editingConn.vendor).trim(),
          connectionMethod:method,
          serialNumber:String(fd.get('serialNumber')||'').trim()||null,
          modelName:String(fd.get('modelName')||'').trim()||null,
          tzOffset:String(fd.get('tzOffset')||'+05:30').trim()||'+05:30',
        };
        if(method==='mssql_sync'&&mssqlTable)payload.connectionConfig={mssqlTable};
        try{
          await api(`/devices/${editingConn.id}/connection`,{method:'PATCH',body:JSON.stringify(payload)});
          setEditingConn(null);await d.reload();
          notifyToast('Device connection profile updated.','ok');
        }catch(x){setErr((x as Error).message)}
      }}
    >
      {editingConn&&<div className="form-section" style={{marginBottom:0}}>
        <h4>Hardware protocol settings</h4>
        <div className="sub-grid-2">
          <label>Hardware brand
            <select name="vendor" defaultValue={VENDOR_PRESETS.includes(editingConn.vendor)?editingConn.vendor:'eSSL'}>
              {VENDOR_PRESETS.filter(v=>v!=='Custom').map(v=><option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label>Connection method
            <select name="connectionMethod" value={editMethod} onChange={ev=>setEditMethod(ev.target.value as ConnectionMethod)}>
              {(Object.keys(CONNECTION_METHOD_INFO) as ConnectionMethod[]).map(k=><option key={k} value={k}>{CONNECTION_METHOD_INFO[k].label}</option>)}
            </select>
          </label>
        </div>
        <div className="sub-grid-2">
          <label>Serial number (SN)<input name="serialNumber" defaultValue={editingConn.serial_number||''} maxLength={100}/></label>
          <label>Model name<input name="modelName" defaultValue={editingConn.model_name||''} maxLength={100}/></label>
        </div>
        <div className="sub-grid-2">
          <label>Local UTC offset<input name="tzOffset" defaultValue={editingConn.tz_offset||'+05:30'} pattern="[+-]\d{2}:\d{2}" maxLength={12}/></label>
          {editMethod==='mssql_sync'&&<label>SQL Server table / view<input name="mssqlTable" defaultValue={(()=>{try{return JSON.parse(editingConn.connection_config_json||'{}')?.mssqlTable||''}catch{return ''}})()} maxLength={120} placeholder="dbo.DeviceLogs_4_2026"/></label>}
        </div>
      </div>}
    </FormDialog>
  </>;
}

const eventTone=(s:string)=>s==='accepted'?'ok':(s==='unmapped'||s==='sealed_hold')?'bad':s==='rejected'?'warn':'neutral';
function DeviceEventLog({employees,onChanged}:{employees:DeviceDirectory['employees'];onChanged:()=>void}){
  const {pageSize}=useApp(),[status,setStatus]=useState('attention');
  const l=useData(()=>api<DeviceEvent[]>(`/devices/events${status==='all'?'':`?status=${status}`}`),[status]);
  const allSnap=useData(()=>api<DeviceEvent[]>('/devices/events'),[status]);
  const pg=usePaged(l.data||[],pageSize),[err,setErr]=useState(''),[msg,setMsg]=useState(''),[dismiss,setDismiss]=useState<DeviceEvent|null>(null),[reason,setReason]=useState('');
  const [review,setReview]=useState<DeviceEvent|null>(null),[reviewEmployee,setReviewEmployee]=useState('');

  const allEvents=allSnap.data||[];
  const cnt=(st:string)=>st==='all'?allEvents.length:st==='attention'?allEvents.filter(x=>['unmapped','sealed_hold','rejected'].includes(x.status)).length:allEvents.filter(x=>x.status===st).length;

  async function act(fn:()=>Promise<unknown>,done:string){setErr('');setMsg('');try{await fn();setMsg(done);setDismiss(null);setReview(null);setReviewEmployee('');setReason('');await Promise.all([l.reload(),allSnap.reload()]);onChanged()}catch(x){setErr((x as Error).message)}}
  async function processMapped(){setErr('');setMsg('');try{const result=await api<{processed:number}>('/devices/events/reprocess-mapped',{method:'POST'});setMsg(`${result.processed} mapped event(s) processed with original punch timestamps preserved.`);await Promise.all([l.reload(),allSnap.reload()]);onChanged()}catch(x){setErr((x as Error).message)}}

  const tabs:[string,string][]=[['attention','Needs attention'],['unmapped','Unmapped'],['sealed_hold','Protected period'],['rejected','Rejected'],['accepted','Accepted'],['dismissed','Dismissed'],['all','All']];

  return <>{err&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
    <Panel
      title="Biometric event queue"
      sub="Every reader event is stored immutably. Retries are deduplicated automatically."
      actions={<span className="inline-actions">
        <ExportMenu
          title="Biometric Device Event Queue"
          subtitle={`Queue filter: ${status}`}
          filename={`device-events-${status}`}
          rowCount={(l.data||[]).length}
          disabled={!(l.data||[]).length}
          getDataset={()=>({
            title:'Biometric Device Event Queue',
            subtitle:`Queue filter: ${status}`,
            filename:`device-events-${status}`,
            headers:['Received','Device','Device Code','Event ID','Punch Time','Direction','Employee / Code','Status','Reason','Duplicates','Conflicts'],
            rows:(l.data||[]).map(x=>[
              dateTime(x.received_at),
              x.device_name,
              x.device_code,
              x.external_id||'',
              x.occurred_at?dateTime(x.occurred_at):'',
              x.direction||'',
              x.display_name||x.device_employee_code||'',
              x.status,
              x.reason||'',
              x.duplicate_count||0,
              x.conflict_count||0
            ])
          })}
        />
        <button className="button primary sm" onClick={()=>void processMapped()}>Process mapped events</button>
      </span>}
    >
      <div className="queue-tabs" role="group" aria-label="Event queue status filter">
        {tabs.map(([id,lbl])=><button key={id} type="button" className="queue-tab" aria-pressed={status===id} onClick={()=>setStatus(id)}>{lbl}<span>{cnt(id)}</span></button>)}
      </div>
      {l.loading?<Loading/>:l.error?<ErrorState error={l.error} retry={l.reload}/>:
        <div className="table-scroll"><table><thead><tr><th>Received</th><th>Device</th><th>Event ID</th><th>Punch time</th><th>Dir.</th><th>User / Employee</th><th>Status</th><th>Retries</th><th/></tr></thead><tbody>
          {pg.list.map(x=><tr key={x.id} className={x.status==='unmapped'||x.status==='sealed_hold'||x.conflict_count>0?'row-exception':''}>
            <td className="mono">{dateTime(x.received_at)}</td>
            <td>{x.device_name}<small className="mono">{x.device_code}</small></td>
            <td className="mono">{x.external_id||'—'}</td>
            <td className="mono">{x.occurred_at?dateTime(x.occurred_at):'—'}</td>
            <td>{x.direction||'—'}</td>
            <td>{x.display_name?<strong>{x.display_name}</strong>:x.device_employee_code?<span className="code">{x.device_employee_code}</span>:'—'}</td>
            <td><Pill tone={eventTone(x.status) as 'ok'}>{x.status==='unmapped'?'Unmapped':x.status==='sealed_hold'?'Protected period':x.status}</Pill>{x.reason&&<small style={{whiteSpace:'normal',maxWidth:260}}>{x.reason}</small>}</td>
            <td className="mono">{x.duplicate_count?`${x.duplicate_count} dup`:''}{x.conflict_count?<span className="tone-bad"> {x.conflict_count} conflict</span>:(!x.duplicate_count?'—':'')}</td>
            <td style={{whiteSpace:'nowrap'}}><span className="inline-actions">
              {(x.status==='unmapped'||x.status==='sealed_hold')&&<button className="button sm primary" onClick={()=>void act(()=>api(`/devices/events/${x.id}/reprocess`,{method:'POST'}),'Event processed. Original punch timestamp preserved.')}>Process</button>}
              {x.status==='rejected'&&x.reason?.startsWith('Device user mapping changed after the event')&&<button className="button sm" onClick={()=>{setErr('');setReview(x)}}>Review mapping</button>}
              {['unmapped','rejected'].includes(x.status)&&<button className="button sm" onClick={()=>setDismiss(x)}>Dismiss</button>}
            </span></td>
          </tr>)}
          {!l.data?.length&&<tr><td colSpan={9} className="empty">{status==='attention'?'Queue is clear — no device events require attention.':'No events in this queue.'}</td></tr>}
        </tbody></table></div>}
      <Pager p={pg}/>
    </Panel>
    <Dialog open={!!dismiss} onClose={()=>setDismiss(null)} title="Dismiss device event" sub="Stays in the audit log as dismissed without creating a punch." footer={<><button className="button" onClick={()=>setDismiss(null)}>Cancel</button><button className="button danger" disabled={!reason.trim()} onClick={()=>dismiss&&void act(()=>api(`/devices/events/${dismiss.id}/dismiss`,{method:'POST',body:JSON.stringify({reason})}),'Event dismissed.')}>Dismiss</button></>}><label>Reason<input value={reason} onChange={x=>setReason(x.target.value)} maxLength={500}/></label></Dialog>
    <Dialog open={!!review} onClose={()=>{setReview(null);setReviewEmployee('');setReason('');setErr('')}} title="Review mapping conflict" sub="Another administrator must verify the employee. Confirming records a punch at the original timestamp." footer={<><button className="button" onClick={()=>setReview(null)}>Cancel</button><button className="button primary" disabled={!reviewEmployee||!reason.trim()} onClick={()=>review&&void act(()=>api(`/devices/events/${review.id}/mapping-review`,{method:'POST',body:JSON.stringify({employeeId:reviewEmployee,reason})}),'Mapping review recorded and punch created.')}>Record reviewed punch</button></>}><p>{review?.device_name} · {review?.external_id} · {review?.occurred_at?dateTime(review.occurred_at):'—'}</p><label>Employee<select required value={reviewEmployee} onChange={e=>setReviewEmployee(e.target.value)}><option value="">Select employee</option>{employees.filter(e=>e.status==='Active').map(e=><option key={e.id} value={e.id}>{e.display_name} · {e.employee_number}</option>)}</select></label><label>Review reason<textarea required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>{err&&<div className="alert error" role="alert">{err}</div>}</Dialog>
  </>;
}
