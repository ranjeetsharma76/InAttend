import {AlertTriangle,ArrowDown,ArrowUp,Briefcase,Building2,CheckCircle2,Edit3,Globe,Layers,MapPin,Plus,Search,Settings2,Trash2,Users} from 'lucide-react';
import {useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {OrgChartView} from '../components/OrgChart';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {CompanyLogoControl} from './CompanyLogoControl';

type Site={
  id:string;
  code:string;
  name:string;
  site_type:string|null;
  time_zone:string;
  address:string|null;
  city:string|null;
  state:string|null;
  country:string|null;
  postal_code:string|null;
  contact_phone:string|null;
  geofence_radius_m:number|null;
  latitude:number|null;
  longitude:number|null;
  require_geofence?:number;
  require_selfie?:number;
  status:string;
  headcount:number;
};
type Master={id:string;kind:string;code:string;name:string;parent_id:string|null;status:string;headcount?:number};
type Company={
  id:string;
  name:string;
  legal_code:string|null;
  registration_number:string|null;
  tax_id:string|null;
  country:string|null;
  currency:string|null;
  fy_start_month:number|null;
  address:string|null;
  contact_email:string|null;
  contact_phone:string|null;
  created_at:string;
};

const SITE_TYPES=['Head Office','Branch Office','Plant / Factory','Warehouse','Client Site','Remote Hub'];
const CURRENCIES=['INR','USD','AED','GBP','EUR','SGD','AUD','CAD'];
const FY_OPTIONS:[number,string][]=[
  [4,'April – March (India / UK / JP)'],
  [1,'January – December (Calendar year)'],
  [7,'July – June (AU / NZ)'],
  [10,'October – September (US Federal)']
];
const fyShort=(m:number|null)=>m===1?'Jan–Dec':m===7?'Jul–Jun':m===10?'Oct–Sep':'Apr–Mar';

const MASTER_TABS:{id:string;label:string;singular:string;desc:string}[]=[
  {id:'department',label:'Departments',singular:'department',desc:'Functional teams used for employee profiles, team roster filtering, and HR analytics.'},
  {id:'designation',label:'Designations',singular:'designation',desc:'Job titles and grades assigned across employee profiles and transfers.'},
  {id:'cost_centre',label:'Cost Centres',singular:'cost centre',desc:'Financial accounting units linked to employee assignments for payroll reporting.'},
  {id:'employment_type',label:'Employment Types',singular:'employment type',desc:'Worker categories such as Full-Time, Contractor, Intern, or Consultant.'},
  {id:'team',label:'Teams',singular:'team',desc:'Cross-functional sub-teams and project squads inside departments.'}
];


function formPayload(form:HTMLFormElement){
  const fd=new FormData(form);
  const out:Record<string,string>={};
  for(const [k,v] of fd.entries()){
    if(typeof v==='string')out[k]=v.trim();
  }
  return out;
}

export function OrganizationPage({params}:{params:URLSearchParams}){
  const {can,features,companyId:activeCompanyId,reloadIdentity}=useApp();
  const sites=useData(()=>api<Site[]>('/org/sites'),[]);
  const masters=useData(()=>api<Master[]>('/org/masters'),[]);
  const companies=useData(()=>api<Company[]>('/org/companies'),[]);
  const emps=useData(()=>api<{total:number;missingDepartment:number;missingDesignation:number}>('/directory/summary?status=Active'),[]);

  const [q,setQ]=useState('');
  const [statusFilter,setStatusFilter]=useState<'Active'|'Inactive'|'All'>('Active');
  const [sortBy,setSortBy]=useState<'code'|'name'|'headcount'|'status'>('name');
  const [sortDir,setSortDir]=useState<'asc'|'desc'>('asc');

  const [addKind,setAddKind]=useState<string|null>(null);
  const [editSite,setEditSite]=useState<Site|null>(null);
  const [editMaster,setEditMaster]=useState<Master|null>(null);
  const [editCo,setEditCo]=useState<Company|null>(null);
  const [deleteTarget,setDeleteTarget]=useState<{kind:'site'|'master';id:string;name:string;code:string;label:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');

  const visibleMasters=MASTER_TABS.filter(k=>
    features.setupMode==='advanced'||
    ['department','designation'].includes(k.id)||
    (masters.data||[]).some(m=>m.kind===k.id)
  );
  const allTabs=[
    {id:'overview',label:'Overview'},
    {id:'orgchart',label:'Org Chart'},
    {id:'sites',label:`Sites (${(sites.data||[]).filter(s=>s.status==='Active').length})`},
    ...visibleMasters.map(k=>({id:k.id,label:`${k.label} (${(masters.data||[]).filter(m=>m.kind===k.id&&m.status==='Active').length})`}))
  ];
  const rawSec=params.get('section')||'overview';
  const tab=allTabs.some(t=>t.id===rawSec)?rawSec:'overview';

  const zones=useMemo(()=>{
    try{return [...new Set(['Asia/Kolkata','UTC',...(Intl as unknown as {supportedValuesOf:(k:string)=>string[]}).supportedValuesOf('timeZone')])].sort()}
    catch{return ['Asia/Kolkata','UTC','America/New_York','Europe/London','Asia/Singapore']}
  },[]);

  const missingDept=emps.data?.missingDepartment??0;
  const missingDesig=emps.data?.missingDesignation??0;
  const activeSites=(sites.data||[]).filter(s=>s.status==='Active');
  const emptySites=activeSites.filter(s=>Number(s.headcount)===0).length;
  const activeDepts=(masters.data||[]).filter(m=>m.kind==='department'&&m.status==='Active');
  const activeDesigs=(masters.data||[]).filter(m=>m.kind==='designation'&&m.status==='Active');

  const filteredSites=useMemo(()=>{
    const term=q.trim().toLowerCase();
    const rows=(sites.data||[]).filter(s=>{
      if(statusFilter!=='All'&&s.status!==statusFilter)return false;
      if(term&&!`${s.code} ${s.name} ${s.site_type||''} ${s.city||''} ${s.state||''} ${s.time_zone}`.toLowerCase().includes(term))return false;
      return true;
    });
    const mul=sortDir==='asc'?1:-1;
    return [...rows].sort((a,b)=>{
      if(sortBy==='code')return a.code.localeCompare(b.code)*mul;
      if(sortBy==='headcount')return (Number(a.headcount)-Number(b.headcount))*mul;
      if(sortBy==='status')return a.status.localeCompare(b.status)*mul;
      return a.name.localeCompare(b.name)*mul;
    });
  },[sites.data,q,statusFilter,sortBy,sortDir]);

  const currentMasterMeta=MASTER_TABS.find(k=>k.id===tab);
  const allOfKind=useMemo(()=>(masters.data||[]).filter(m=>m.kind===tab),[masters.data,tab]);
  const filteredMasters=useMemo(()=>{
    const term=q.trim().toLowerCase();
    const rows=allOfKind.filter(m=>{
      if(statusFilter!=='All'&&m.status!==statusFilter)return false;
      if(term&&!`${m.code} ${m.name}`.toLowerCase().includes(term))return false;
      return true;
    });
    const mul=sortDir==='asc'?1:-1;
    return [...rows].sort((a,b)=>{
      if(sortBy==='code')return a.code.localeCompare(b.code)*mul;
      if(sortBy==='headcount')return (Number(a.headcount||0)-Number(b.headcount||0))*mul;
      if(sortBy==='status')return a.status.localeCompare(b.status)*mul;
      return a.name.localeCompare(b.name)*mul;
    });
  },[allOfKind,q,statusFilter,sortBy,sortDir]);

  function toggleSort(col:'code'|'name'|'headcount'|'status'){
    if(sortBy===col)setSortDir(d=>d==='asc'?'desc':'asc');
    else {setSortBy(col);setSortDir('asc');}
  }
  const sortIcon=(col:string)=>sortBy===col?(sortDir==='asc'?<ArrowUp size={11}/>:<ArrowDown size={11}/>):null;

  async function reloadAll(){await Promise.all([sites.reload(),masters.reload(),companies.reload(),emps.reload()])}

  async function togglePatch(path:string,data:object,label:string){
    setErr('');setMsg('');
    try{await api(path,{method:'PATCH',body:JSON.stringify(data)});setMsg(label);await reloadAll()}
    catch(x){setErr((x as Error).message)}
  }

  async function confirmDelete(){
    if(!deleteTarget)return;
    setBusy(true);setErr('');setMsg('');
    try{
      const url=deleteTarget.kind==='site'?`/org/sites/${deleteTarget.id}`:`/org/masters/${deleteTarget.id}`;
      await api(url,{method:'DELETE'});
      setMsg(`Deleted ${deleteTarget.label} "${deleteTarget.name}" (${deleteTarget.code}).`);
      setDeleteTarget(null);
      await reloadAll();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitCreate(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!addKind)return;
    setErr('');setMsg('');setBusy(true);
    const raw=formPayload(e.currentTarget);
    const data=Object.fromEntries(Object.entries(raw).filter(([,v])=>v!==''));
    try{
      if(addKind==='company'){
        await api('/org/companies',{method:'POST',body:JSON.stringify(data)});
        setMsg('New legal entity and primary site created. Switch to it from the top-right company selector.');
        reloadIdentity();
      }else if(addKind==='site'){
        const fd=new FormData(e.currentTarget);
        await api('/org/sites',{method:'POST',body:JSON.stringify({...data,requireGeofence:fd.has('requireGeofence'),requireSelfie:fd.has('requireSelfie')})});
        setMsg('Work location created.');
      }else{
        await api('/org/masters',{method:'POST',body:JSON.stringify({...data,kind:addKind})});
        setMsg('Organization master created.');
      }
      setAddKind(null);
      await reloadAll();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitEditSite(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!editSite)return;
    setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    const d=formPayload(e.currentTarget);
    try{
      await api(`/org/sites/${editSite.id}`,{method:'PATCH',body:JSON.stringify({
        name:d.name,
        siteType:d.siteType||null,
        timeZone:d.timeZone,
        address:d.address||null,
        city:d.city||null,
        state:d.state||null,
        country:d.country||null,
        postalCode:d.postalCode||null,
        contactPhone:d.contactPhone||null,
        geofenceRadiusM:d.geofenceRadiusM===''?null:Number(d.geofenceRadiusM),
        latitude:d.latitude===''?null:Number(d.latitude),
        longitude:d.longitude===''?null:Number(d.longitude),
        requireGeofence:fd.has('requireGeofence'),
        requireSelfie:fd.has('requireSelfie')
      })});
      setEditSite(null);
      setMsg('Work site profile updated. Time-zone changes take effect from today while preserving historical boundaries.');
      await reloadAll();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitEditMaster(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!editMaster)return;
    setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    const parentId=String(fd.get('parentId')||'');
    try{
      await api(`/org/masters/${editMaster.id}`,{method:'PATCH',body:JSON.stringify({
        code:String(fd.get('code')||'').trim().toUpperCase(),
        name:String(fd.get('name')||'').trim(),
        parentId:parentId||null
      })});
      setEditMaster(null);
      setMsg('Organization master updated.');
      await reloadAll();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitEditCo(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!editCo)return;
    setErr('');setMsg('');setBusy(true);
    const d=formPayload(e.currentTarget);
    try{
      await api(`/org/companies/${editCo.id}`,{method:'PATCH',body:JSON.stringify({
        name:d.name,
        legalCode:d.legalCode||null,
        registrationNumber:d.registrationNumber||null,
        taxId:d.taxId||null,
        country:d.country||null,
        currency:d.currency||null,
        fyStartMonth:d.fyStartMonth?Number(d.fyStartMonth):null,
        address:d.address||null,
        contactEmail:d.contactEmail||null,
        contactPhone:d.contactPhone||null
      })});
      setEditCo(null);
      setMsg('Legal entity profile updated.');
      await reloadAll();
      reloadIdentity();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const primaryAddAction=()=>{
    if(!can('org.write')||tab==='orgchart')return null;
    if(tab==='overview')return <button className="button primary" onClick={()=>{setErr('');setAddKind('company')}}><Plus size={15}/>Add legal entity</button>;
    if(tab==='sites')return <button className="button primary" onClick={()=>{setErr('');setAddKind('site')}}><Plus size={15}/>Add site</button>;
    return <button className="button primary" onClick={()=>{setErr('');setAddKind(tab)}}><Plus size={15}/>Add {currentMasterMeta?.singular||'item'}</button>;
  };

  return <>
    <PageHeader
      title="Organization setup"
      tag="Company & Structure"
      sub="Manage legal entity profiles, work sites with local time zones and geofences, departments, designations, cost centres, and employment types."
      actions={<>
        {can('company.configure')&&<button className="button" onClick={()=>go('system','modules')}><Settings2 size={14}/>Application Modules</button>}
        {primaryAddAction()}
      </>}
    />

    <Kpis label="Organization structure summary" items={[
      {label:'Active sites',value:activeSites.length,sub:`${(sites.data||[]).length} total configured`,tone:'info',icon:Building2,onClick:()=>go('hr','organization',{section:'sites'},true)},
      {label:'Departments',value:activeDepts.length,sub:'Active functional units',tone:'violet',icon:Layers,onClick:()=>go('hr','organization',{section:'department'},true)},
      {label:'Designations',value:activeDesigs.length,sub:'Configured job titles',tone:'accent',icon:Briefcase,onClick:()=>go('hr','organization',{section:'designation'},true)},
      {label:'Active workforce',value:emps.data?.total??'—',sub:!emps.data?'Workforce data unavailable':missingDept?`${missingDept} without department`:'All assigned to departments',tone:missingDept?'warn':'ok',icon:Users,onClick:()=>go('hr','people')}
    ]}/>

    <Tabs label="Organization sections" value={tab} onChange={v=>{setQ('');setStatusFilter('Active');go('hr','organization',{section:v},true)}} items={allTabs}/>

    {err&&!addKind&&!editSite&&!editMaster&&!editCo&&!deleteTarget&&<div className="alert error" role="alert">{err}</div>}
    {emps.error&&<div className="alert error" role="alert">Workforce summary could not be loaded: {emps.error}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    {tab==='orgchart'&&<OrgChartView embedded/>}

    {tab==='overview'&&<div className="grid g-2">
      <Panel
        title="Legal entities"
        sub="Each legal entity keeps isolated employees, attendance, leave, and payroll ledgers."
        actions={<ExportMenu
          title="Legal Entities"
          filename="legal-entities"
          rowCount={(companies.data||[]).length}
          disabled={!(companies.data||[]).length}
          getDataset={()=>({
            title:'Legal Entities',
            filename:'legal-entities',
            headers:['Name','Legal Code','Country','Currency','Fiscal Year','Registration No','Tax ID','Contact Email','Contact Phone'],
            rows:(companies.data||[]).map(c=>[
              c.name,c.legal_code||'',c.country||'',c.currency||'INR',fyShort(c.fy_start_month),
              c.registration_number||'',c.tax_id||'',c.contact_email||'',c.contact_phone||''
            ])
          })}
        />}
      >
        {companies.loading?<Loading/>:companies.error?<ErrorState error={companies.error} retry={companies.reload}/>:
          <div className="table-scroll">
            <table>
              <thead><tr><th>Legal entity</th><th>Jurisdiction &amp; FY</th><th>Registration / Tax</th><th>Actions</th></tr></thead>
              <tbody>
                {(companies.data||[]).map(c=>{
                  const isActive=c.id===activeCompanyId;
                  return <tr key={c.id}>
                    <td>
                      <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}>
                        <strong>{c.name}</strong>
                        {c.legal_code&&<span className="code">{c.legal_code}</span>}
                        {isActive&&<Pill tone="ok">Active</Pill>}
                      </div>
                      {(c.contact_email||c.contact_phone)&&<small>{[c.contact_email,c.contact_phone].filter(Boolean).join(' · ')}</small>}
                      {c.address&&<small>{c.address}</small>}
                    </td>
                    <td>
                      <strong>{[c.country||'—',c.currency||'INR'].join(' · ')}</strong>
                      <small className="mono">FY {fyShort(c.fy_start_month)}</small>
                    </td>
                    <td>
                      {c.registration_number||c.tax_id?<>
                        {c.registration_number&&<div className="mono" style={{fontSize:11.5}}>Reg: {c.registration_number}</div>}
                        {c.tax_id&&<small className="mono">Tax: {c.tax_id}</small>}
                      </>:<span className="muted">Not recorded</span>}
                    </td>
                    <td>
                      {can('org.write')&&(isActive?
                        <button type="button" className="button sm" onClick={()=>{setErr('');setEditCo(c)}}><Edit3 size={12}/>Edit profile</button>:
                        <span className="muted" style={{fontSize:11.5}} title="Switch to this entity from the top bar to edit its profile">Switch to edit</span>
                      )}
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>}
        <CompanyLogoControl/>
        <div className="note">Setup mode is currently <strong>{features.setupMode==='advanced'?'Advanced':'Simple'}</strong>. {can('company.configure')?<><button type="button" className="link" onClick={()=>go('system','modules')}>Switch to Advanced in System Administration → Application Modules</button> to enable Cost Centres, Employment Types, and Teams.</>:'Ask a System Administrator to switch to Advanced mode under System Administration → Application Modules to enable Cost Centres, Employment Types, and Teams.'}</div>
      </Panel>

      <Panel title="Structure readiness audit" sub="Checks across active workforce assignments and locations.">
        <div className="panel-body">
          <ul className="check-list">
            <li>
              <CheckCircle2 size={16} className={activeSites.length?'tone-ok':'tone-bad'}/>
              <div style={{flex:1}}>
                <b>{activeSites.length} active work site(s) with IANA time zones</b>
                <small>{emptySites?`${emptySites} site(s) currently have 0 assigned employees.`:'Every active site has active employees assigned.'}</small>
              </div>
              <button className="button sm" onClick={()=>go('hr','organization',{section:'sites'},true)}>Manage sites</button>
            </li>
            <li>
              {missingDept===0?<CheckCircle2 size={16} className="tone-ok"/>:<AlertTriangle size={16} className="tone-warn"/>}
              <div style={{flex:1}}>
                <b>Department coverage</b>
                <small>{missingDept===0?'All active employees belong to a department.':`${missingDept} active employee(s) have no department assigned yet.`}</small>
              </div>
              <button className="button sm" onClick={()=>go('hr','people')}>Open People</button>
            </li>
            <li>
              {missingDesig===0?<CheckCircle2 size={16} className="tone-ok"/>:<AlertTriangle size={16} className="tone-warn"/>}
              <div style={{flex:1}}>
                <b>Designation coverage</b>
                <small>{missingDesig===0?'All active employees have a job title assigned.':`${missingDesig} active employee(s) are missing a designation.`}</small>
              </div>
              <button className="button sm" onClick={()=>go('hr','organization',{section:'designation'},true)}>Designations</button>
            </li>
            <li>
              <Globe size={16} className="tone-info"/>
              <div style={{flex:1}}>
                <b>Application modules &amp; dimensions</b>
                <small>Leave is {features.leave?'enabled':'disabled'} · Payroll mode: {features.payrollMode}</small>
              </div>
              {can('company.configure')?<button className="button sm" onClick={()=>go('system','modules')}>Modules</button>:<Pill tone="neutral">System Admin</Pill>}
            </li>
          </ul>
        </div>
      </Panel>
    </div>}

    {tab==='sites'&&<Panel
      title="Work locations & time zones"
      sub="Attendance day boundaries, overnight shifts, and location controls follow each site’s profile."
      actions={<ExportMenu
        title="Work Sites"
        subtitle={`Status: ${statusFilter}`}
        filename={`work-sites-${statusFilter.toLowerCase()}`}
        rowCount={filteredSites.length}
        disabled={!filteredSites.length}
        getDataset={()=>({
          title:'Work Sites & Time Zones',
          subtitle:`Status: ${statusFilter}`,
          filename:`work-sites-${statusFilter.toLowerCase()}`,
          headers:['Code','Site Name','Type','Time Zone','City','State','Country','Geofence (m)','Active Headcount','Status'],
          rows:filteredSites.map(s=>[
            s.code,s.name,s.site_type||'',s.time_zone,s.city||'',s.state||'',s.country||'',
            s.geofence_radius_m??'',s.headcount,s.status
          ])
        })}
      />}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search site code, name, city, type, or time zone…" aria-label="Search sites"/></div>
        <div className="seg-filter" role="group" aria-label="Filter site status">
          {(['Active','Inactive','All'] as const).map(s=><button key={s} type="button" className={statusFilter===s?'active':''} onClick={()=>setStatusFilter(s)}>{s}</button>)}
        </div>
        <select value={sortBy} onChange={e=>setSortBy(e.target.value as 'code'|'name'|'headcount'|'status')} style={{width:'auto'}} aria-label="Sort sites">
          <option value="name">Sort: Name</option>
          <option value="code">Sort: Code</option>
          <option value="headcount">Sort: Headcount</option>
        </select>
        <span className="count">{filteredSites.length} site(s)</span>
      </div>

      {sites.loading?<Loading/>:sites.error?<ErrorState error={sites.error} retry={sites.reload}/>:filteredSites.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Building2 size={18}/></div>
          <h3>No sites match these filters</h3>
          <p>Try showing all statuses or add a new work location.</p>
        </div>:
        <div className="policy-cards">
          {filteredSites.map(s=>{
            const loc=[s.city,s.state,s.country].filter(Boolean).join(', ');
            return <article key={s.id} className="policy-card">
              <div className="policy-card-head">
                <div>
                  <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                    <span className="code">{s.code}</span>
                    <strong>{s.name}</strong>
                  </div>
                  <small className="mono muted">{s.time_zone}</small>
                </div>
                <div style={{display:'flex',gap:5,flexWrap:'wrap',justifyContent:'flex-end'}}>
                  {s.site_type&&<Pill tone="info">{s.site_type}</Pill>}
                  <Pill tone={s.status==='Active'?'ok':'neutral'}>{s.status}</Pill>
                </div>
              </div>
              {(loc||s.address)&&<div style={{display:'flex',alignItems:'flex-start',gap:6,fontSize:12,color:'var(--text-2)'}}>
                <MapPin size={13} style={{flex:'none',marginTop:2,color:'var(--muted)'}}/>
                <span>{[s.address,loc,s.postal_code].filter(Boolean).join(' · ')}</span>
              </div>}
              <dl className="policy-kv">
                <div><dt>Active headcount</dt><dd className="mono">{s.headcount} employee(s)</dd></div>
                <div><dt>Geofence</dt><dd className="mono">{s.geofence_radius_m?`${s.geofence_radius_m} m`:'Not set'}</dd></div>
                <div><dt>Contact desk</dt><dd>{s.contact_phone||'—'}</dd></div>
                <div><dt>Day boundary</dt><dd>Site-local TZ</dd></div>
              </dl>
              <div className="policy-card-foot">
                <button type="button" className="button sm" onClick={()=>go('hr','people',{siteId:s.id})}><Users size={12}/>People ({s.headcount})</button>
                {can('org.write')&&<>
                  <button type="button" className="button sm" onClick={()=>{setErr('');setEditSite(s)}}><Edit3 size={12}/>Edit</button>
                  <button type="button" className="button sm ghost" onClick={()=>void togglePatch(`/org/sites/${s.id}`,{status:s.status==='Active'?'Inactive':'Active'},`Site ${s.status==='Active'?'deactivated':'activated'}.`)}>{s.status==='Active'?'Deactivate':'Activate'}</button>
                  <button type="button" className="button sm danger" title={`Delete site ${s.name}`} onClick={()=>{setErr('');setDeleteTarget({kind:'site',id:s.id,name:s.name,code:s.code,label:'site'})}}><Trash2 size={12}/>Delete</button>
                </>}
              </div>
            </article>;
          })}
        </div>}
    </Panel>}

    {currentMasterMeta&&<Panel
      title={currentMasterMeta.label}
      sub={currentMasterMeta.desc}
      actions={<ExportMenu
        title={currentMasterMeta.label}
        subtitle={`Status: ${statusFilter}`}
        filename={currentMasterMeta.label.toLowerCase().replace(/\s+/g,'-')}
        rowCount={filteredMasters.length}
        disabled={!filteredMasters.length}
        getDataset={()=>({
          title:currentMasterMeta.label,
          subtitle:`Status: ${statusFilter}`,
          filename:currentMasterMeta.label.toLowerCase().replace(/\s+/g,'-'),
          headers:tab!=='employment_type'?['Code','Name','Parent','Active Headcount','Status']:['Code','Name','Active Headcount','Status'],
          rows:filteredMasters.map(m=>tab!=='employment_type'
            ?[m.code,m.name,allOfKind.find(x=>x.id===m.parent_id)?.name||'—',m.headcount??0,m.status]
            :[m.code,m.name,m.headcount??0,m.status]
          )
        })}
      />}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder={`Search ${currentMasterMeta.label.toLowerCase()} by code or name…`} aria-label={`Search ${currentMasterMeta.label}`}/></div>
        <div className="seg-filter" role="group" aria-label="Filter status">
          {(['Active','Inactive','All'] as const).map(s=><button key={s} type="button" className={statusFilter===s?'active':''} onClick={()=>setStatusFilter(s)}>{s}</button>)}
        </div>
        <span className="count">{filteredMasters.length} of {allOfKind.length}</span>
      </div>

      {masters.loading?<Loading/>:masters.error?<ErrorState error={masters.error} retry={masters.reload}/>:filteredMasters.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Layers size={18}/></div>
          <h3>No {currentMasterMeta.label.toLowerCase()} found</h3>
          <p>{allOfKind.length?'Clear your search or status filter to view all records.':`Add your first ${currentMasterMeta.singular} to organize employee assignments and filters.`}</p>
          {can('org.write')&&!allOfKind.length&&<button className="button primary" onClick={()=>{setErr('');setAddKind(tab)}}><Plus size={14}/>Add {currentMasterMeta.singular}</button>}
        </div>:
        <div className="table-scroll" role="region" aria-label={currentMasterMeta.label} tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('code')}>Code{sortIcon('code')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('name')}>Name{sortIcon('name')}</button></th>
                {tab!=='employment_type'&&<th>Parent</th>}
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('headcount')}>Active Headcount{sortIcon('headcount')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('status')}>Status{sortIcon('status')}</button></th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredMasters.map(m=><tr key={m.id}>
                <td><span className="code">{m.code}</span></td>
                <td><strong>{m.name}</strong></td>
                {tab!=='employment_type'&&<td>{allOfKind.find(x=>x.id===m.parent_id)?.name||'—'}</td>}
                <td className="mono">{m.headcount??0}</td>
                <td><Pill tone={m.status==='Active'?'ok':'neutral'}>{m.status}</Pill></td>
                <td><span className="inline-actions">
                  {(tab==='department'||tab==='designation')&&<button type="button" className="button sm" onClick={()=>go('hr','people',tab==='department'?{departmentId:m.id}:{designationId:m.id})}>People ({m.headcount??0})</button>}
                  {can('org.write')&&<>
                    <button type="button" className="button sm" onClick={()=>{setErr('');setEditMaster(m)}}><Edit3 size={12}/>Edit</button>
                    <button type="button" className="button sm ghost" onClick={()=>void togglePatch(`/org/masters/${m.id}`,{status:m.status==='Active'?'Inactive':'Active'},`${m.name} ${m.status==='Active'?'deactivated':'activated'}.`)}>{m.status==='Active'?'Deactivate':'Activate'}</button>
                    <button type="button" className="button sm danger" title={`Delete ${m.name}`} onClick={()=>{setErr('');setDeleteTarget({kind:'master',id:m.id,name:m.name,code:m.code,label:currentMasterMeta.singular})}}><Trash2 size={12}/>Delete</button>
                  </>}
                </span></td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </Panel>}

    {/* Create Dialog (Enterprise Legal Entity / Site / Master) */}
    <Dialog
      wide={addKind==='company'||addKind==='site'}
      open={!!addKind}
      onClose={()=>{setAddKind(null);setErr('')}}
      title={addKind==='company'?'Add legal entity':addKind==='site'?'Add work site':`Add ${MASTER_TABS.find(x=>x.id===addKind)?.singular||'master'}`}
      sub={
        addKind==='company'?'Register a standalone legal entity with its statutory profile, fiscal year, and primary head-office site.':
        addKind==='site'?'Configure a work location with its local IANA time zone, physical address, and optional attendance geofence.':
        'Codes are stored in uppercase and must be unique.'
      }
      footer={<>
        <button type="button" className="button" onClick={()=>{setAddKind(null);setErr('')}}>Cancel</button>
        <button className="button primary" form="org-create-form" disabled={busy}>{busy?'Saving…':addKind==='company'?'Create legal entity':addKind==='site'?'Create site':'Save'}</button>
      </>}
    >
      <form id="org-create-form" key={addKind||'closed'} onSubmit={submitCreate}>
        {addKind==='company'?<>
          <div className="form-section">
            <h4>Legal identity &amp; registration</h4>
            <div className="sub-grid-2">
              <label>Legal entity name<input name="name" required maxLength={160} placeholder="e.g. Acme Manufacturing Pvt Ltd"/></label>
              <label>Entity short code<input name="legalCode" maxLength={32} placeholder="e.g. ACME-IN"/></label>
            </div>
            <div className="sub-grid-2">
              <label>Registration / CIN<input name="registrationNumber" maxLength={80} placeholder="e.g. U28999KA2024PTC123456"/></label>
              <label>Tax ID / GSTIN / EIN<input name="taxId" maxLength={80} placeholder="e.g. 29AABCA1234F1Z5"/></label>
            </div>
          </div>

          <div className="form-section">
            <h4>Jurisdiction &amp; fiscal calendar</h4>
            <div className="sub-grid-3">
              <label>Country<input name="country" defaultValue="India" maxLength={80} placeholder="India"/></label>
              <label>Reporting currency
                <select name="currency" defaultValue="INR">
                  {CURRENCIES.map(c=><option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>Fiscal year start
                <select name="fyStartMonth" defaultValue="4">
                  {FY_OPTIONS.map(([v,l])=><option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            </div>
          </div>

          <div className="form-section">
            <h4>Registered address &amp; HR contact</h4>
            <label>Registered office address<textarea name="address" rows={2} maxLength={400} placeholder="Building, Street, City, State, Postal code"/></label>
            <div className="sub-grid-2">
              <label>Official HR / payroll email<input name="contactEmail" type="email" maxLength={190} placeholder="hr@company.com"/></label>
              <label>Contact phone<input name="contactPhone" maxLength={40} placeholder="+91 80 4000 0000"/></label>
            </div>
          </div>

          <div className="form-section">
            <h4>Primary site bootstrap</h4>
            <div className="sub-grid-2">
              <label>Primary site code<input name="siteCode" defaultValue="HQ" required maxLength={32} placeholder="e.g. BLR-HQ"/></label>
              <label>Primary site name<input name="siteName" defaultValue="Head Office" required maxLength={150}/></label>
            </div>
            <div className="sub-grid-2">
              <label>Site classification
                <select name="siteType" defaultValue="Head Office">
                  {SITE_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>Site time zone (IANA)
                <select name="timeZone" defaultValue="Asia/Kolkata">{zones.map(z=><option key={z}>{z}</option>)}</select>
              </label>
            </div>
          </div>
        </>:addKind==='site'?<>
          <div className="form-section">
            <h4>Site identity &amp; time zone</h4>
            <div className="sub-grid-2">
              <label>Site code<input name="code" required maxLength={32} placeholder="e.g. BLR-HQ"/></label>
              <label>Site name<input name="name" required maxLength={150} placeholder="Bengaluru Head Office"/></label>
            </div>
            <div className="sub-grid-2">
              <label>Site type
                <select name="siteType" defaultValue="Branch Office">
                  {SITE_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label>Local time zone (IANA)
                <select name="timeZone" defaultValue="Asia/Kolkata">{zones.map(z=><option key={z}>{z}</option>)}</select>
              </label>
            </div>
          </div>

          <div className="form-section">
            <h4>Physical address</h4>
            <label>Street address<textarea name="address" rows={2} maxLength={400} placeholder="Floor, Tower, Tech Park / Industrial Estate"/></label>
            <div className="sub-grid-2">
              <label>City<input name="city" maxLength={100} placeholder="Bengaluru"/></label>
              <label>State / Province<input name="state" maxLength={100} placeholder="Karnataka"/></label>
            </div>
            <div className="sub-grid-2">
              <label>Country<input name="country" defaultValue="India" maxLength={80}/></label>
              <label>Postal / PIN code<input name="postalCode" maxLength={24} placeholder="560001"/></label>
            </div>
          </div>

          <div className="form-section">
            <h4>Operations &amp; GPS geofence controls</h4>
            <div className="sub-grid-2">
              <label>Site desk / security phone<input name="contactPhone" maxLength={40} placeholder="+91 80 4123 4567"/></label>
              <label>Geofence radius (metres, optional)<input name="geofenceRadiusM" type="number" min={25} max={50000} placeholder="e.g. 250"/></label>
            </div>
            <div className="sub-grid-2">
              <label>Latitude (WGS84, optional)<input name="latitude" type="number" step="0.000001" min={-90} max={90} placeholder="e.g. 12.971599"/></label>
              <label>Longitude (WGS84, optional)<input name="longitude" type="number" step="0.000001" min={-180} max={180} placeholder="e.g. 77.594566"/></label>
            </div>
            <label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8}}><input type="checkbox" name="requireGeofence" style={{width:'auto'}}/> Strictly enforce GPS geofence for Site punches</label>
            <label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8}}><input type="checkbox" name="requireSelfie" style={{width:'auto'}}/> Require selfie photo verification on web &amp; kiosk punches</label>
          </div>
        </>:<>
          <div className="sub-grid-2">
            <label>Code<input name="code" required maxLength={32} placeholder="e.g. ENG"/></label>
            <label>Name<input name="name" required maxLength={150} placeholder="Engineering"/></label>
          </div>
          {addKind!=='employment_type'&&<label>Parent (optional)<select name="parentId" defaultValue=""><option value="">None (top-level)</option>{(masters.data||[]).filter(m=>m.kind===addKind&&m.status==='Active').map(m=><option key={m.id} value={m.id}>{m.name} ({m.code})</option>)}</select></label>}
        </>}
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    {/* Edit Site Dialog */}
    <Dialog wide open={!!editSite} onClose={()=>{setEditSite(null);setErr('')}} title={`Edit work site · ${editSite?.code||''}`} sub="Time-zone changes apply from today onward while keeping historical attendance boundaries intact." footer={<>
      <button type="button" className="button" onClick={()=>{setEditSite(null);setErr('')}}>Cancel</button>
      <button className="button primary" form="org-edit-site" disabled={busy}>{busy?'Saving…':'Save changes'}</button>
    </>}>
      {editSite&&<form id="org-edit-site" key={editSite.id} onSubmit={submitEditSite}>
        <div className="form-section">
          <h4>Site identity &amp; time zone</h4>
          <div className="sub-grid-2">
            <label>Site name<input name="name" required maxLength={150} defaultValue={editSite.name}/></label>
            <label>Site type
              <select name="siteType" defaultValue={editSite.site_type||'Branch Office'}>
                {SITE_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <label>Local time zone (IANA)<select name="timeZone" defaultValue={editSite.time_zone}>{!zones.includes(editSite.time_zone)&&<option value={editSite.time_zone}>{editSite.time_zone}</option>}{zones.map(z=><option key={z}>{z}</option>)}</select></label>
        </div>

        <div className="form-section">
          <h4>Physical address</h4>
          <label>Street address<textarea name="address" rows={2} maxLength={400} defaultValue={editSite.address||''}/></label>
          <div className="sub-grid-2">
            <label>City<input name="city" maxLength={100} defaultValue={editSite.city||''}/></label>
            <label>State / Province<input name="state" maxLength={100} defaultValue={editSite.state||''}/></label>
          </div>
          <div className="sub-grid-2">
            <label>Country<input name="country" maxLength={80} defaultValue={editSite.country||''}/></label>
            <label>Postal / PIN code<input name="postalCode" maxLength={24} defaultValue={editSite.postal_code||''}/></label>
          </div>
        </div>

        <div className="form-section">
          <h4>Operations &amp; GPS geofence controls</h4>
          <div className="sub-grid-2">
            <label>Site desk / security phone<input name="contactPhone" maxLength={40} defaultValue={editSite.contact_phone||''}/></label>
            <label>Geofence radius (metres, optional)<input name="geofenceRadiusM" type="number" min={25} max={50000} defaultValue={editSite.geofence_radius_m??''} placeholder="e.g. 250"/></label>
          </div>
          <div className="sub-grid-2">
            <label>Latitude (WGS84, optional)<input name="latitude" type="number" step="0.000001" min={-90} max={90} defaultValue={editSite.latitude??''} placeholder="e.g. 12.971599"/></label>
            <label>Longitude (WGS84, optional)<input name="longitude" type="number" step="0.000001" min={-180} max={180} defaultValue={editSite.longitude??''} placeholder="e.g. 77.594566"/></label>
          </div>
          <label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8}}><input type="checkbox" name="requireGeofence" defaultChecked={Boolean(editSite.require_geofence)} style={{width:'auto'}}/> Strictly enforce GPS geofence for Site punches</label>
          <label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8}}><input type="checkbox" name="requireSelfie" defaultChecked={Boolean(editSite.require_selfie)} style={{width:'auto'}}/> Require selfie photo verification on web &amp; kiosk punches</label>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>}
    </Dialog>

    {/* Edit Master Dialog */}
    <Dialog open={!!editMaster} onClose={()=>{setEditMaster(null);setErr('')}} title={`Edit ${editMaster?.name||''}`} sub="Changes apply across all linked employee profiles and filters immediately." footer={<>
      <button type="button" className="button" onClick={()=>{setEditMaster(null);setErr('')}}>Cancel</button>
      <button className="button primary" form="org-edit-master" disabled={busy}>{busy?'Saving…':'Save changes'}</button>
    </>}>
      {editMaster&&<form id="org-edit-master" key={editMaster.id} onSubmit={submitEditMaster}>
        <div className="sub-grid-2">
          <label>Code<input name="code" required maxLength={32} defaultValue={editMaster.code}/></label>
          <label>Name<input name="name" required maxLength={150} defaultValue={editMaster.name}/></label>
        </div>
        {editMaster.kind!=='employment_type'&&<label>Parent (optional)
          <select name="parentId" defaultValue={editMaster.parent_id||''}>
            <option value="">None (top-level)</option>
            {(masters.data||[]).filter(m=>m.kind===editMaster.kind&&m.id!==editMaster.id&&m.status==='Active').map(m=><option key={m.id} value={m.id}>{m.name} ({m.code})</option>)}
          </select>
        </label>}
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>}
    </Dialog>

    {/* Edit Legal Entity Profile Dialog */}
    <Dialog wide open={!!editCo} onClose={()=>{setEditCo(null);setErr('')}} title="Edit legal entity profile" sub="Updates statutory details, fiscal calendar, and contact metadata used across headers, reports, and payroll exports." footer={<>
      <button type="button" className="button" onClick={()=>{setEditCo(null);setErr('')}}>Cancel</button>
      <button className="button primary" form="org-edit-co" disabled={busy}>{busy?'Saving…':'Save profile'}</button>
    </>}>
      {editCo&&<form id="org-edit-co" key={editCo.id} onSubmit={submitEditCo}>
        <div className="form-section">
          <h4>Legal identity &amp; registration</h4>
          <div className="sub-grid-2">
            <label>Legal entity name<input name="name" required maxLength={160} defaultValue={editCo.name}/></label>
            <label>Entity short code<input name="legalCode" maxLength={32} defaultValue={editCo.legal_code||''} placeholder="e.g. ACME-IN"/></label>
          </div>
          <div className="sub-grid-2">
            <label>Registration / CIN<input name="registrationNumber" maxLength={80} defaultValue={editCo.registration_number||''}/></label>
            <label>Tax ID / GSTIN / EIN<input name="taxId" maxLength={80} defaultValue={editCo.tax_id||''}/></label>
          </div>
        </div>

        <div className="form-section">
          <h4>Jurisdiction &amp; fiscal calendar</h4>
          <div className="sub-grid-3">
            <label>Country<input name="country" maxLength={80} defaultValue={editCo.country||''} placeholder="India"/></label>
            <label>Reporting currency
              <select name="currency" defaultValue={editCo.currency||'INR'}>
                {CURRENCIES.map(c=><option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label>Fiscal year start
              <select name="fyStartMonth" defaultValue={String(editCo.fy_start_month||4)}>
                {FY_OPTIONS.map(([v,l])=><option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </div>
        </div>

        <div className="form-section">
          <h4>Registered address &amp; HR contact</h4>
          <label>Registered office address<textarea name="address" rows={2} maxLength={400} defaultValue={editCo.address||''}/></label>
          <div className="sub-grid-2">
            <label>Official HR / payroll email<input name="contactEmail" type="email" maxLength={190} defaultValue={editCo.contact_email||''}/></label>
            <label>Contact phone<input name="contactPhone" maxLength={40} defaultValue={editCo.contact_phone||''}/></label>
          </div>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>}
    </Dialog>

    {/* Delete Confirmation Dialog */}
    <Dialog
      open={!!deleteTarget}
      onClose={()=>{setDeleteTarget(null);setErr('')}}
      title={`Delete ${deleteTarget?.label||'item'}`}
      sub={deleteTarget?`Permanently remove "${deleteTarget.name}" (${deleteTarget.code})? Items linked to active or historical records cannot be deleted and should be deactivated instead.`:''}
      footer={<>
        <button type="button" className="button" onClick={()=>{setDeleteTarget(null);setErr('')}}>Cancel</button>
        <button type="button" className="button danger" disabled={busy} onClick={()=>void confirmDelete()}><Trash2 size={13}/>{busy?'Deleting…':'Delete permanently'}</button>
      </>}
    >
      {err&&<div className="alert error" role="alert">{err}</div>}
      {!err&&<p className="muted" style={{margin:0,fontSize:13}}>This action removes the record from organization setup and logs an audit entry.</p>}
    </Dialog>
  </>;
}
