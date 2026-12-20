import {LeaveBalances} from './LeaveBalances';
import {ArrowRight,Building2,CalendarDays,CalendarRange,Clock3,FileCheck2,Fingerprint,Layers,ListChecks,RotateCcw,Search,ShieldCheck,Users} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {api,apiText} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,statusTone,Tabs,useData} from '../components/ui';
import {WhoIsAwayCalendar} from '../components/WhoIsAwayCalendar';
import {isModuleEnabled,type Identity} from '../lib/workspaces';
import {go} from '../lib/router';
import {shortDate} from '../lib/time';
import {AttendanceOutcomes} from './AttendanceOutcomes';
import {AttendanceSummary} from './AttendanceSummary';
import {BulkRegularizationModal} from './BulkRegularizationModal';
import {TeamRosterPlanner} from './ShiftManagement';
import {SiteCalculationPreview,SiteDevices,SiteManualHandoff,SitePayroll,SiteSavedCalculations} from './SiteOperations';

type Employee={id:string;display_name:string;employee_number:string;site_name:string|null;department_name:string|null;designation_name?:string|null;status:string};
type Site={id:string;name:string;code:string;time_zone:string};
type Leave={id:string;display_name:string;start_date:string;end_date:string;leave_type:string|null;leave_days:number;status:string;reason:string};
type Balance={employee_id:string;leave_type_id:string;display_name:string;employee_number:string;days:number;pending:number};
type LeaveType={id:string;name:string};

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

export function SiteWorkspace({page,identity,params}:{page:string;identity:Identity;params?:URLSearchParams}){
  const has=(p:string)=>identity.user.permissions.includes(p)||(identity.user.sitePermissions?.[p]?.length||0)>0;
  const shiftsOn=isModuleEnabled(identity.features,'shifts');
  const leaveOn=isModuleEnabled(identity.features,'leave');
  const payrollOn=isModuleEnabled(identity.features,'payroll');
  const devicesOn=isModuleEnabled(identity.features,'devices');
  const peopleSummary=useData(()=>has('people.read')&&(page==='home'||page==='people')?api<{active:number;separated:number}>('/directory/summary'):Promise.resolve(null),[identity.company.id,page]);
  const sites=useData(()=>has('org.read')?api<Site[]>('/org/sites'):Promise.resolve([] as Site[]),[identity.company.id]);
  const leave=useData(()=>page==='leave'&&leaveOn&&has('leave.read')?api<Leave[]>('/leave/requests'):Promise.resolve([] as Leave[]),[identity.company.id,page,leaveOn]);

  const paramQ=params?.get('q')||'';
  const [search,setSearch]=useState(()=>paramQ);
  const [siteFilter,setSiteFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [statusFilter,setStatusFilter]=useState<'Active'|'Separated'|'All'>(()=>paramQ?'All':'Active');
  useEffect(()=>{
    if(paramQ){setSearch(paramQ);setStatusFilter('All');}
  },[paramQ]);
  const [peoplePage,setPeoplePage]=useState(1);
  useEffect(()=>setPeoplePage(1),[search,siteFilter,deptFilter,statusFilter]);
  const directoryQuery=new URLSearchParams({status:statusFilter,page:String(peoplePage),pageSize:'25',...(search.trim()?{search:search.trim()}:{}),...(siteFilter?{siteId:siteFilter}:{}),...(deptFilter?{departmentId:deptFilter}:{})}).toString();
  const people=useData(()=>has('people.read')&&page==='people'?api<{items:Employee[];total:number;page:number;totalPages:number;hasMore:boolean}>(`/directory?${directoryQuery}`):Promise.resolve(null),[identity.company.id,page,directoryQuery]);
  const facets=useData(()=>has('people.read')&&page==='people'?api<{sites:{id:string;name:string}[];departments:{id:string;name:string}[]}>('/directory/facets'):Promise.resolve(null),[identity.company.id,page]);
  async function exportPeople(){const csv=await apiText(`/directory/export.csv?${directoryQuery}`);const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='site-employees.csv';a.click();URL.revokeObjectURL(url)}

  const [attTab,setAttTab]=useState<'outcomes'|'rosters'|'inspector'>('outcomes');
  const [payTab,setPayTab]=useState<'signoff'|'preview'|'handoff'>('signoff');
  const [leaveTab,setLeaveTab]=useState<'requests'|'away'|'balances'>('requests');
  const [leaveStatus,setLeaveStatus]=useState<'Pending'|'Approved'|'Rejected'|'All'>('Pending');
  const [balSearch,setBalSearch]=useState('');
  const [selected,setSelected]=useState<Leave|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [bulkRegOpen,setBulkRegOpen]=useState(false);
  const [outcomesRefresh,setOutcomesRefresh]=useState(0);

  async function decide(action:'Approved'|'Rejected'|'Cancel'){
    if(!selected)return;setBusy(true);setError('');
    try{
      const path=action==='Cancel'?`/leave/requests/${selected.id}/cancel`:`/leave/requests/${selected.id}/decision`;
      await api(path,{method:'POST',body:JSON.stringify(action==='Cancel'?{reason}:{decision:action,reason})});
      setSelected(null);setReason('');await leave.reload();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  const siteNames=facets.data?.sites||[],deptNames=facets.data?.departments||[];
  const employees=people.data?.items||[];
  const activeEmps=peopleSummary.data?.active??0;
  const separatedEmps=peopleSummary.data?.separated??0;

  function buildPeopleDataset(){
    return {
      title:'Site Employee Directory',
      subtitle:`Status: ${statusFilter}${siteFilter?` · Site: ${siteFilter}`:''}${deptFilter?` · Dept: ${deptFilter}`:''}`,
      filename:'site-employees',
      headers:['Employee Code','Full Name','Site','Department','Designation','Status'],
      rows:employees.map(e=>[e.employee_number,e.display_name,e.site_name||'',e.department_name||'',e.designation_name||'',e.status]),
    };
  }

  if(page==='home')return <>
    <div className="welcome-card">
      <div className="welcome-copy">
        <div className="welcome-eyebrow">Site Workspace</div>
        <h1>Site operations</h1>
        <p>Focused operational workspace for your authorized work locations — people, daily attendance outcomes, weekly rosters, payroll sign-offs, and leave.</p>
      </div>
    </div>

    <Kpis items={[
      {label:'Authorized sites',value:sites.data?.length??'—',sub:'Server-enforced scope',tone:'info',icon:Building2},
      {label:'Active employees',value:peopleSummary.error?'Unavailable':peopleSummary.data?.active??'—',sub:'Employees at authorized sites',tone:'ok',icon:Users,onClick:has('people.read')?()=>go('site','people'):undefined},
      {label:shiftsOn?'Attendance & rosters':'Site attendance',value:'Ready',sub:shiftsOn?'Outcomes, week & month rosters':'Outcomes & daily inspector',tone:'accent',icon:Clock3,onClick:has('attendance.read')?()=>go('site','attendance'):undefined},
      ...(payrollOn&&has('payroll.read')?[{label:'Payroll sign-off',value:'Active',sub:'Site-level verification',tone:'violet' as const,icon:FileCheck2,onClick:()=>go('site','payroll')}]:[]),
      ...(leaveOn&&has('leave.read')?[{label:'Site leave',value:'Live',sub:'Requests & Who’s Away',tone:'ok' as const,icon:CalendarDays,onClick:()=>go('site','leave')}]:[])
    ]}/>

    <Panel title="Your authorized sites" sub="All people, attendance, leave, and payroll records are automatically isolated to these locations.">
      {sites.loading?<Loading/>:sites.error?<ErrorState error={sites.error} retry={sites.reload}/>:
        <ul className="plain-list">{(sites.data||[]).map(s=><li key={s.id}><span style={{display:'flex',alignItems:'center',gap:8}}><Building2 size={15}/><strong>{s.name}</strong><span className="code">{s.code}</span></span><span className="mono muted">{s.time_zone}</span></li>)}{!sites.data?.length&&<li className="muted">Site details are not available for this role.</li>}</ul>}
    </Panel>

    <div className="block">
      <div className="workspace-section-head">
        <h2>Site modules</h2>
        <span className="muted">Scoped to your authorized work locations</span>
      </div>
      <div className="workspace-cards">
        {has('people.read')&&<button type="button" className="workspace-card" onClick={()=>go('site','people')}>
          <span className="workspace-card-icon tone-info"><Users size={18}/></span>
          <div className="workspace-card-body"><strong>Site people</strong><small>Directory with department filters &amp; CSV export</small></div>
          <ArrowRight size={15} className="workspace-card-arrow"/>
        </button>}
        {has('attendance.read')&&<button type="button" className="workspace-card" onClick={()=>go('site','attendance')}>
          <span className="workspace-card-icon tone-ok"><Clock3 size={18}/></span>
          <div className="workspace-card-body"><strong>{shiftsOn?'Attendance & rosters':'Site attendance'}</strong><small>{shiftsOn?'Outcomes drill-down & weekly/monthly roster planner':'Outcomes drill-down & daily inspector'}</small></div>
          <ArrowRight size={15} className="workspace-card-arrow"/>
        </button>}
        {devicesOn&&identity.user.permissions.includes('devices.manage')&&<button type="button" className="workspace-card" onClick={()=>go('system','devices')}>
          <span className="workspace-card-icon tone-violet"><Fingerprint size={18}/></span>
          <div className="workspace-card-body"><strong>Biometric devices</strong><small>Managed in System Administration · readers &amp; event queue</small></div>
          <ArrowRight size={15} className="workspace-card-arrow"/>
        </button>}
        {payrollOn&&has('payroll.read')&&<button type="button" className="workspace-card" onClick={()=>go('site','payroll')}>
          <span className="workspace-card-icon tone-warn"><FileCheck2 size={18}/></span>
          <div className="workspace-card-body"><strong>Payroll &amp; sign-off</strong><small>Review &amp; certify site calculations</small></div>
          <ArrowRight size={15} className="workspace-card-arrow"/>
        </button>}
        {leaveOn&&has('leave.read')&&<button type="button" className="workspace-card" onClick={()=>go('site','leave')}>
          <span className="workspace-card-icon tone-ok"><CalendarDays size={18}/></span>
          <div className="workspace-card-body"><strong>Site leave &amp; Who’s Away</strong><small>Requests, balances &amp; monthly away calendar</small></div>
          <ArrowRight size={15} className="workspace-card-arrow"/>
        </button>}
      </div>
    </div>
  </>;

  if(page==='people')return <>
    <PageHeader
      title="Site people"
      tag="Site workspace"
      sub="Employees currently assigned to your authorized site(s), filterable by site, department, and status."
      actions={<ExportMenu
        title="Site Employee Directory"
        filename="site-employees"
        rowCount={people.data?.total??0}
        disabled={!people.data?.total}
        csvSubtitle="All matching employees (.csv)"
        pdfSubtitle="Current page (.pdf)"
        onCustomCsv={exportPeople}
        getDataset={buildPeopleDataset}
      />}
    />
    <Kpis items={[
      {label:'Active at site(s)',value:activeEmps,sub:'Current headcount',tone:'ok',icon:Users,onClick:()=>setStatusFilter('Active')},
      {label:'Authorized sites',value:siteNames.length||sites.data?.length||0,sub:'Scoped locations',tone:'info',icon:Building2},
      {label:'Departments',value:deptNames.length,sub:'Active teams',tone:'violet',icon:Layers},
      {label:'Separated',value:separatedEmps,sub:'Historical records',tone:'neutral',icon:Users,onClick:()=>setStatusFilter('Separated')}
    ]}/>
    <Panel title="Site employee directory" sub="Read-only site directory view; HR Administration manages transfers and separations.">
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search name, code, site, department…" aria-label="Search site employees"/></div>
        {siteNames.length>1&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter by site"><option value="">All sites</option>{siteNames.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {deptNames.length>0&&<label className="roster-filter-select"><Layers size={13}/><select value={deptFilter} onChange={e=>setDeptFilter(e.target.value)} aria-label="Filter by department"><option value="">All departments</option>{deptNames.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        <div className="seg-filter" role="group" aria-label="Status filter">
          {(['Active','Separated','All'] as const).map(s=><button key={s} type="button" className={statusFilter===s?'active':''} onClick={()=>setStatusFilter(s)}>{s}</button>)}
        </div>
        {(search||siteFilter||deptFilter||statusFilter!=='Active')&&<button type="button" className="button sm" onClick={()=>{setSearch('');setSiteFilter('');setDeptFilter('');setStatusFilter('Active')}}><RotateCcw size={12}/>Reset</button>}
        <span className="count">{people.data?.total??0} employee(s)</span>
      </div>
      {people.loading?<Loading/>:people.error?<ErrorState error={people.error} retry={people.reload}/>:
        <DataGrid exportable={false} label="Site employee directory" rows={employees} rowKey={e=>e.id} empty="No employees match these filters." columns={[
          {id:'employee',label:'Employee',render:e=><div className="emp-cell"><span className="avatar-sm">{initials(e.display_name)}</span><div><strong>{e.display_name}</strong><small className="mono">{e.employee_number}</small></div></div>},
          {id:'site',label:'Site',render:e=>e.site_name||'—'},
          {id:'department',label:'Department & Role',render:e=><><strong>{e.department_name||'—'}</strong>{e.designation_name&&<small>{e.designation_name}</small>}</>},
          {id:'status',label:'Status',render:e=><Pill tone={e.status==='Active'?'ok':'neutral'}>{e.status}</Pill>}
        ]}/>}
      {people.data&&<div className="pager"><span>Page {people.data.page} of {Math.max(1,people.data.totalPages)} · {people.data.total} employees</span><span className="nav"><button type="button" className="button sm" disabled={peoplePage<=1} onClick={()=>setPeoplePage(p=>p-1)}>Previous</button><button type="button" className="button sm" disabled={!people.data.hasMore} onClick={()=>setPeoplePage(p=>p+1)}>Next</button></span></div>}
    </Panel>
  </>;

  if(page==='attendance')return <>
    <PageHeader
      title={shiftsOn?'Site attendance & rosters':'Site attendance'}
      tag="Site workspace"
      sub={shiftsOn?'Evaluate daily attendance outcomes with punch drill-down, plan weekly or monthly shifts, and inspect site-local attendance.':'Evaluate daily attendance outcomes with punch drill-down and inspect site-local attendance.'}
      actions={has('attendance.write')?<button type="button" className="button primary" onClick={()=>setBulkRegOpen(true)}><Users size={14}/>Bulk regularize</button>:undefined}
    />
    <Tabs label="Site attendance sections" value={attTab} onChange={setAttTab} items={[
      {id:'outcomes',label:'Daily Outcomes',icon:ListChecks},
      ...(shiftsOn&&(has('attendance.write')||has('attendance.read'))?[{id:'rosters' as const,label:'Roster Planner (Week & Month)',icon:CalendarRange}]:[]),
      {id:'inspector',label:'Daily Inspector',icon:Clock3}
    ]}/>
    {
      attTab==='outcomes'?<AttendanceOutcomes refreshKey={outcomesRefresh}/>:
      attTab==='rosters'&&shiftsOn?<TeamRosterPlanner scope="site"/>:
      <AttendanceSummary/>}
    <BulkRegularizationModal open={bulkRegOpen} onClose={()=>setBulkRegOpen(false)} onApplied={()=>{setOutcomesRefresh(n=>n+1)}}/>
  </>;

  if(page==='devices')return <SiteDevices sites={sites.data||[]}/>;

  if(page==='payroll')return <>
    <PageHeader title="Site payroll & sign-off" tag="Site workspace" sub="Review your site’s saved calculations and sign off eligible records before company seal."/>
    <div className="info-strip" style={{marginBottom:14}}>
      <ShieldCheck size={15}/>
      <span><strong>Site sign-off:</strong> Changing attendance or reopening a period marks previous sign-offs stale and requires re-signing.</span>
    </div>
    <Tabs label="Site payroll sections" value={payTab} onChange={setPayTab} items={[
      {id:'signoff',label:'Saved Calculations & Sign-Off',icon:FileCheck2},
      {id:'preview',label:'Site Preview & Sealed',icon:Clock3},
      {id:'handoff',label:'Manual Handoff',icon:ShieldCheck}
    ]}/>
    {payTab==='signoff'&&<SiteSavedCalculations canClose={has('payroll.close')} permittedSites={identity.user.permissions.includes('payroll.close')?null:identity.user.sitePermissions?.['payroll.close']||[]}/>}
    {payTab==='preview'&&<div className="stack"><SiteCalculationPreview/><SitePayroll canPrepare={has('payroll.prepare')} canClose={has('payroll.close')}/></div>}
    {payTab==='handoff'&&<SiteManualHandoff/>}
  </>;

  const allLeaves=leave.data||[];
  const pendingLeaves=allLeaves.filter(l=>l.status==='Pending').length;
  const approvedLeaves=allLeaves.filter(l=>l.status==='Approved').length;
  const filteredLeaves=allLeaves.filter(l=>leaveStatus==='All'||l.status===leaveStatus);

  return <>
    <PageHeader title="Site leave operations" tag="Site workspace" sub="Manage leave requests, view the site-wide Who’s Away calendar, and inspect employee leave balances."/>
    <Kpis items={[
      {label:'Pending requests',value:pendingLeaves,sub:'Awaiting site/HR review',tone:pendingLeaves?'warn':'ok',icon:CalendarDays,onClick:()=>{setLeaveTab('requests');setLeaveStatus('Pending')}},
      {label:'Approved requests',value:approvedLeaves,sub:'Active & historical',tone:'info',icon:ListChecks,onClick:()=>{setLeaveTab('requests');setLeaveStatus('Approved')}},
      {label:'Tracked balances',value:'View',sub:'Employee-type ledgers',tone:'accent',icon:Users,onClick:()=>setLeaveTab('balances')},
      {label:'Who’s Away view',value:'Live',sub:'Leaves, WFH & holidays',tone:'violet',icon:CalendarRange,onClick:()=>setLeaveTab('away')}
    ]}/>

    <Tabs label="Site leave sections" value={leaveTab} onChange={setLeaveTab} items={[
      {id:'requests',label:`Leave Requests (${pendingLeaves})`,icon:ListChecks},
      {id:'away',label:'Who’s Away Calendar',icon:CalendarRange},
      {id:'balances',label:'Site Balances',icon:CalendarDays}
    ]}/>

    {leaveTab==='requests'&&<Panel
      title="Site leave requests"
      sub="Showing requests for employees within your authorized sites."
      actions={<div className="seg-filter" role="group" aria-label="Filter site leave requests">
        {(['Pending','Approved','Rejected','All'] as const).map(s=><button key={s} type="button" className={leaveStatus===s?'active':''} onClick={()=>setLeaveStatus(s)}>{s}</button>)}
      </div>}
    >
      {leave.loading?<Loading/>:leave.error?<ErrorState error={leave.error} retry={leave.reload}/>:
        <DataGrid label="Site leave requests" rows={filteredLeaves} rowKey={r=>r.id} empty={`No ${leaveStatus==='All'?'':leaveStatus.toLowerCase()+' '}leave requests.`} columns={[
          {id:'employee',label:'Employee',render:r=><strong>{r.display_name}</strong>},
          {id:'period',label:'Period',render:r=><span className="mono">{shortDate(r.start_date)} – {shortDate(r.end_date)}</span>},
          {id:'type',label:'Leave type',render:r=>r.leave_type||'—'},
          {id:'days',label:'Days',render:r=><span className="mono"><strong>{r.leave_days}</strong></span>},
          {id:'status',label:'Status',render:r=><Pill tone={statusTone(r.status)}>{r.status}</Pill>},
          {id:'action',label:'Action',render:r=>has('leave.admin')&&['Pending','Approved'].includes(r.status)?<button className="button sm primary" onClick={()=>setSelected(r)}>{r.status==='Pending'?'Review':'Cancel leave'}</button>:'—'}
        ]}/>}
    </Panel>}

    {leaveTab==='away'&&<WhoIsAwayCalendar scope="site" title="Site Who’s Away" sub="Monthly leave, WFH, On-Duty, and holiday calendar scoped to your authorized site(s)."/>}

    {leaveTab==='balances'&&<LeaveBalances/>}

    <Dialog open={!!selected} onClose={()=>{setSelected(null);setReason('');setError('')}} title={selected?.status==='Approved'?'Cancel approved leave':'Review leave request'} sub={selected?`${selected.display_name} · ${shortDate(selected.start_date)} – ${shortDate(selected.end_date)} · ${selected.leave_days} day(s)`:''} footer={<>
      <button type="button" className="button" onClick={()=>setSelected(null)}>Close</button>
      {selected?.status==='Approved'?
        <button type="button" className="button danger" disabled={busy||!reason.trim()} onClick={()=>void decide('Cancel')}>Cancel leave</button>:
        <>
          <button type="button" className="button danger" disabled={busy||!reason.trim()} onClick={()=>void decide('Rejected')}>Reject</button>
          <button type="button" className="button primary" disabled={busy||!reason.trim()} onClick={()=>void decide('Approved')}>Approve</button>
        </>}
    </>}>
      <div className="form-section">
        <h4>Employee request</h4>
        <p style={{margin:0,fontSize:13}}>{selected?.reason}</p>
      </div>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Audited decision</h4>
        <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required placeholder="Enter justification recorded in the audit log"/></label>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </>;
}
