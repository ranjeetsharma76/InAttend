import {ArrowRightLeft,Clock3,Plus,RotateCcw,Search,UserMinus,UserPlus} from 'lucide-react';
import {useState,type FormEvent,type ReactNode} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,PageHeader,Pager,Panel,Pill,Tabs,useData,useGridSearch,usePaged} from '../components/ui';
import {AccountSetup} from '../features/AccountSetup';
import {AttendanceSummary} from '../features/AttendanceSummary';
import {RosterAdmin} from '../features/Rosters';
import {AttendancePolicies} from '../features/AttendancePolicy';
import {PayrollDrafts} from '../features/PayrollDrafts';
import {DeviceAccess} from '../features/DeviceAccess';
import {DeviceMappings} from '../features/DeviceMappings';
import {MatrixPreview} from '../features/MatrixPreview';
import {Leave} from '../features/Leave';
import {ShiftPreview} from '../features/ShiftPreview';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {dateTime,ymd} from '../lib/time';

export type Employee={id:string;employee_number:string;display_name:string;email:string;status:string;hire_date:string|null;site_name:string|null;department_name:string|null;designation_name:string|null};
type Punch={id:string;occurred_at:string;direction:string;source:string;display_name:string;employee_number:string};
type Device={id:string;code:string;name:string;vendor:string;created_at:string;last_event_at:string|null;last_heartbeat_at:string|null;attention_events:number;has_credential:number};
type DeviceEvent={id:string;device_name:string;device_code:string;external_id:string|null;received_at:string;last_seen_at:string;occurred_at:string|null;direction:string|null;device_employee_code:string|null;status:string;reason:string|null;duplicate_count:number;conflict_count:number;display_name:string|null};
type Site={id:string;code:string;name:string;time_zone:string;status:string;headcount:number};
type Master={id:string;kind:string;code:string;name:string;parent_id:string|null;status:string};
export const useEmployees=()=>useData(()=>api<Employee[]>('/employees'),[]);
const useOrg=()=>{const sites=useData(()=>api<Site[]>('/org/sites'),[]),masters=useData(()=>api<Master[]>('/org/masters'),[]);return {sites,masters}};

function FormDialog({open,onClose,title,sub,submit,busyLabel,label,children,error,wide}:{open:boolean;onClose:()=>void;title:string;sub:string;submit:(f:HTMLFormElement)=>Promise<void>;label:string;busyLabel:string;children:ReactNode;error:string;wide?:boolean}){
 const [busy,setBusy]=useState(false);
 async function onSubmit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);try{await submit(e.currentTarget)}finally{setBusy(false)}}
 return <Dialog open={open} onClose={onClose} title={title} sub={sub} wide={wide}><form id={title} onSubmit={onSubmit}>{children}{error&&<div className="alert error" role="alert">{error}</div>}</form><div className="dlg-foot" style={{padding:'4px 0 16px'}}><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" form={title} disabled={busy}>{busy?busyLabel:label}</button></div></Dialog>;
}
const SearchBox=({value,onChange,placeholder}:{value:string;onChange:(v:string)=>void;placeholder:string})=><div className="search"><Search size={14}/><input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}/></div>;
const body=(f:HTMLFormElement)=>JSON.stringify(Object.fromEntries([...new FormData(f)].filter(([,v])=>v!=='')));

// Assignment selectors shared by add, transfer and rehire.
function AssignmentFields({sites,masters,withType,defaults}:{sites:Site[];masters:Master[];withType?:boolean;defaults?:{site?:string}}){
 // Simple setup mode hides cost centre and employment type unless the company already uses them.
 const {features}=useApp(),adv=features.setupMode==='advanced',used=(k:string)=>adv||masters.some(m=>m.kind===k&&m.status==='Active');
 const opts=(kind:string)=>masters.filter(m=>m.kind===kind&&m.status==='Active');
 const sel=(name:string,label:string,kind:string)=><label>{label}<select name={name} defaultValue=""><option value="">Not set</option>{opts(kind).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>;
 return <div className="grid g-2"><label>Site<select name="siteId" required defaultValue={defaults?.site||sites.find(s=>s.status==='Active')?.id||''}>{sites.filter(s=>s.status==='Active').map(s=><option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}</select></label>{sel('departmentId','Department','department')}{sel('designationId','Designation','designation')}{used('cost_centre')&&sel('costCentreId','Cost centre','cost_centre')}{withType&&used('employment_type')&&sel('employmentTypeId','Employment type','employment_type')}</div>;
}

export function PeoplePage({params}:{params:URLSearchParams}){
 const {can,pageSize}=useApp(),e=useEmployees(),{sites,masters}=useOrg(),[q,setQ]=useGridSearch('people'),[status,setStatus]=useState('Active'),[add,setAdd]=useState(params.get('action')==='add'),[err,setErr]=useState(''),[open,setOpen]=useState<string|null>(null);
 const rows=(e.data||[]).filter(x=>(status==='All'||x.status===status)&&`${x.display_name} ${x.employee_number} ${x.email} ${x.site_name||''} ${x.department_name||''} ${x.designation_name||''}`.toLowerCase().includes(q.trim().toLowerCase()));
 const pg=usePaged(rows,pageSize);
 return <>
  <PageHeader title="People" tag="Employee master" sub="Operational employee records with effective-dated employment and assignments. Sign-in accounts and device enrollment are managed separately." actions={can('people.write')&&<button className="button primary" onClick={()=>setAdd(true)}><UserPlus size={15}/>Add employee</button>}/>
  <Panel>
   <div className="toolbar" style={{paddingTop:'var(--pad)'}}><SearchBox value={q} onChange={setQ} placeholder="Search name, number, email, site, department…"/><select value={status} onChange={x=>setStatus(x.target.value)} style={{width:'auto'}} aria-label="Status filter"><option>Active</option><option>Separated</option><option>All</option></select><span className="count">{rows.length} of {e.data?.length??0}</span></div>
   {e.loading?<Loading/>:e.error?<ErrorState error={e.error} retry={e.reload}/>:<div className="table-scroll" role="region" aria-label="Employee directory" tabIndex={0}><table><thead><tr><th>Employee number</th><th>Employee</th><th>Designation</th><th>Department</th><th>Site</th><th>Hire date</th><th>Status</th></tr></thead><tbody>{pg.list.map(x=><tr key={x.id} className="clickable" onClick={()=>setOpen(x.id)} tabIndex={0} onKeyDown={k=>{if(k.key==='Enter')setOpen(x.id)}}><td><span className="code">{x.employee_number}</span></td><td><strong>{x.display_name}</strong><small>{x.email}</small></td><td>{x.designation_name||'—'}</td><td>{x.department_name||'—'}</td><td>{x.site_name||'—'}</td><td className="mono">{x.hire_date||'—'}</td><td><Pill tone={x.status==='Active'?'ok':'neutral'}>{x.status}</Pill></td></tr>)}{!rows.length&&<tr><td colSpan={7} className="empty">{e.data?.length?'No employee matches the filters.':'No employees yet. Add the first employee to get started.'}</td></tr>}</tbody></table></div>}
   <Pager p={pg}/>
  </Panel>
  <FormDialog wide open={add} onClose={()=>{setAdd(false);setErr('')}} title="Add employee" sub="Creates the person, the employment span and the first assignment. A sign-in account is optional." label="Add employee" busyLabel="Saving…" error={err} submit={async f=>{setErr('');try{await api('/employees',{method:'POST',body:body(f)});f.reset();setAdd(false);await e.reload()}catch(x){setErr((x as Error).message)}}}>
   <div className="grid g-3"><label>Employee number<input name="employeeNumber" required maxLength={64}/></label><label>Full name<input name="displayName" required maxLength={150}/></label><label>Hire date<input name="hireDate" type="date" required defaultValue={ymd(new Date())}/></label></div><label>Work email<input name="email" type="email" required maxLength={190}/></label>
   {sites.data&&masters.data&&<AssignmentFields sites={sites.data} masters={masters.data} withType/>}
  </FormDialog>
  <Employee360 id={open} onClose={()=>setOpen(null)} onChanged={()=>void e.reload()} sites={sites.data||[]} masters={masters.data||[]}/>
 </>;
}

type Profile={employee:{id:string;employee_number:string;display_name:string;email:string;status:string;birthday_mmdd:string|null};employments:{id:string;start_date:string;end_date:string|null;end_reason:string|null;employment_type:string|null}[];assignments:{id:string;employment_id:string;effective_from:string;effective_to:string|null;site_id:string;site_name:string;department_name:string|null;designation_name:string|null;cost_centre_name:string|null}[];account:string|null;manager:{id:string;display_name:string}|null;directReports:number};
// Employee 360 (spec section 05): overview and employment history, with lifecycle actions.
function Employee360({id,onClose,onChanged,sites,masters}:{id:string|null;onClose:()=>void;onChanged:()=>void;sites:Site[];masters:Master[]}){
 const {can}=useApp(),p=useData(()=>id?api<Profile>(`/employees/${id}`):Promise.resolve(null),[id]),[tab,setTab]=useState<'overview'|'history'>('overview'),[action,setAction]=useState<''|'transfer'|'separate'|'rehire'>(''),[err,setErr]=useState('');
 const d=p.data,today=ymd(new Date()),current=d?.assignments.find(a=>a.effective_from<=today&&(!a.effective_to||a.effective_to>=today))||d?.assignments[0];
 async function act(path:string,f:HTMLFormElement){setErr('');try{await api(`/employees/${id}/${path}`,{method:'POST',body:body(f)});setAction('');await p.reload();onChanged()}catch(x){setErr((x as Error).message)}}
 return <Dialog wide open={!!id} onClose={()=>{setAction('');setTab('overview');onClose()}} title={d?d.employee.display_name:'Employee'} sub={d?`${d.employee.employee_number} · ${d.employee.email}`:''} footer={d&&can('people.write')&&<>{d.employee.status==='Active'?<><button className="button" onClick={()=>setAction('transfer')}><ArrowRightLeft size={14}/>Transfer</button><button className="button danger" onClick={()=>setAction('separate')}><UserMinus size={14}/>Separate</button></>:<button className="button primary" onClick={()=>setAction('rehire')}><RotateCcw size={14}/>Rehire</button>}</>}>
  {p.loading?<Loading/>:p.error?<ErrorState error={p.error}/>:d&&<>
   <Tabs label="Employee sections" value={tab} onChange={setTab} items={[{id:'overview',label:'Overview'},{id:'history',label:`Employment history (${d.assignments.length})`}]}/>
   {tab==='overview'?<div className="grid g-2"><dl className="kv"><dt>Status</dt><dd><Pill tone={d.employee.status==='Active'?'ok':'neutral'}>{d.employee.status}</Pill></dd><dt>Current employment since</dt><dd>{d.employments[0]?.start_date||'—'}</dd><dt>Employment type</dt><dd>{d.employments[0]?.employment_type||'—'}</dd><dt>Sign-in account</dt><dd>{d.account||'None'}</dd><dt>Reporting manager</dt><dd>{d.manager?.display_name||'Not assigned'}</dd><dt>Direct reports</dt><dd>{d.directReports}</dd></dl>
    <dl className="kv"><dt>Site</dt><dd>{current?.site_name||'—'}</dd><dt>Department</dt><dd>{current?.department_name||'—'}</dd><dt>Designation</dt><dd>{current?.designation_name||'—'}</dd><dt>Cost centre</dt><dd>{current?.cost_centre_name||'—'}</dd><dt>Assignment from</dt><dd>{current?.effective_from||'—'}</dd><dt>Shift / policies</dt><dd>Not available yet</dd></dl></div>
   :<ul className="timeline">{d.assignments.map(a=>{const em=d.employments.find(x=>x.id===a.employment_id);return <li key={a.id} className={a.effective_to&&a.effective_to<today?'past':''}><b>{a.site_name}{a.department_name&&` · ${a.department_name}`}{a.designation_name&&` · ${a.designation_name}`}</b><small className="mono">{a.effective_from} → {a.effective_to||'present'}</small>{em?.end_date&&a.effective_to===em.end_date&&<small>Employment ended {em.end_date}{em.end_reason&&`: ${em.end_reason}`}</small>}</li>})}</ul>}
   {tab==='overview'&&can('people.write')&&<form className="milestone-form" key={d.employee.id} onSubmit={e=>{e.preventDefault();const birthday=String(new FormData(e.currentTarget).get('birthday')||'').trim();setErr('');void api(`/employees/${id}/birthday`,{method:'PUT',body:JSON.stringify({birthday:birthday||null})}).then(()=>p.reload()).catch(x=>setErr((x as Error).message))}}><label>Birthday for team milestones (MM-DD)<input name="birthday" placeholder="MM-DD" pattern="[0-9]{2}-[0-9]{2}" defaultValue={d.employee.birthday_mmdd||''}/></label><button className="button">Save birthday</button><small className="muted">Optional; leave blank to remove.</small>{err&&<div className="alert error" role="alert">{err}</div>}</form>}
   {action&&<div className="panel" style={{marginTop:14,padding:14}}>
    <form onSubmit={x=>{x.preventDefault();void act(action,x.currentTarget)}}>
     {action==='transfer'&&<><h3 style={{margin:'0 0 10px',fontSize:13}}>Transfer · effective-dated</h3><label>Effective from<input type="date" name="effectiveFrom" required min={current?.effective_from}/></label><AssignmentFields sites={sites} masters={masters} defaults={{site:current?.site_id}}/></>}
     {action==='separate'&&<><h3 style={{margin:'0 0 10px',fontSize:13}}>Separate employee</h3><p className="muted" style={{fontSize:12}}>Ends attendance eligibility and self-service access after the last working day. Punches, leave and history are kept.</p><div className="grid g-2"><label>Last working day<input type="date" name="lastWorkingDate" required max={today} defaultValue={today}/></label><label>Reason<input name="reason" required maxLength={500}/></label></div></>}
     {action==='rehire'&&<><h3 style={{margin:'0 0 10px',fontSize:13}}>Rehire · new employment span</h3><label>Hire date<input type="date" name="hireDate" required/></label><AssignmentFields sites={sites} masters={masters} withType/></>}
     {err&&<div className="alert error" role="alert">{err}</div>}
     <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}><button type="button" className="button" onClick={()=>{setAction('');setErr('')}}>Cancel</button><button className={`button ${action==='separate'?'danger':'primary'}`}>{action==='transfer'?'Save transfer':action==='separate'?'Confirm separation':'Rehire'}</button></div>
    </form></div>}
  </>}
 </Dialog>;
}

const kinds:{id:string;label:string}[]=[{id:'sites',label:'Sites'},{id:'department',label:'Departments'},{id:'designation',label:'Designations'},{id:'cost_centre',label:'Cost centres'},{id:'employment_type',label:'Employment types'},{id:'team',label:'Teams'},{id:'companies',label:'Companies'}];
export function OrganizationPage({params}:{params:URLSearchParams}){
 const {can,features}=useApp(),{sites,masters}=useOrg(),companies=useData(()=>api<{id:string;name:string;created_at:string}[]>('/org/companies'),[]),[add,setAdd]=useState(false),[err,setErr]=useState(''),[msg,setMsg]=useState('');
 // Simple setup shows the essential masters; Advanced (or existing data) reveals the rest.
 const shown=kinds.filter(k=>features.setupMode==='advanced'||!['cost_centre','team','employment_type'].includes(k.id)||(masters.data||[]).some(m=>m.kind===k.id));
 const tab=shown.some(k=>k.id===params.get('section'))?params.get('section')!:'sites',label=kinds.find(k=>k.id===tab)!.label;
 const zones=(()=>{try{return (Intl as unknown as {supportedValuesOf:(k:string)=>string[]}).supportedValuesOf('timeZone')}catch{return ['Asia/Kolkata','UTC']}})();
 async function patch(path:string,data:object){setErr('');try{await api(path,{method:'PATCH',body:JSON.stringify(data)});await Promise.all([sites.reload(),masters.reload()])}catch(x){setErr((x as Error).message)}}
 const list=(masters.data||[]).filter(m=>m.kind===tab);
 return <>
  <PageHeader title="Organization" tag="Masters" sub="Companies, sites and configurable organization dimensions. Simple setups use one company and one site; add more as you grow without changing products." actions={can('org.write')&&<button className="button primary" onClick={()=>setAdd(true)}><Plus size={15}/>Add {tab==='companies'?'company':tab==='sites'?'site':label.slice(0,-1).toLowerCase()}</button>}/>
  <Tabs label="Organization masters" value={tab} onChange={v=>go('hr','organization',{section:v},true)} items={shown.map(k=>({id:k.id,label:k.id==='sites'?`Sites (${sites.data?.length??'…'})`:k.id==='companies'?`Companies (${companies.data?.length??'…'})`:`${k.label} (${(masters.data||[]).filter(m=>m.kind===k.id).length})`}))}/>
  {err&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
  <Panel>
   {tab==='sites'?(sites.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Code</th><th>Site</th><th>Time zone</th><th>Headcount</th><th>Status</th><th/></tr></thead><tbody>{(sites.data||[]).map(s=><tr key={s.id}><td><span className="code">{s.code}</span></td><td><strong>{s.name}</strong></td><td className="mono">{s.time_zone}</td><td className="mono">{s.headcount}</td><td><Pill tone={s.status==='Active'?'ok':'neutral'}>{s.status}</Pill></td><td>{can('org.write')&&<button className="button sm" onClick={()=>void patch(`/org/sites/${s.id}`,{status:s.status==='Active'?'Inactive':'Active'})}>{s.status==='Active'?'Deactivate':'Activate'}</button>}</td></tr>)}</tbody></table></div>)
   :tab==='companies'?(companies.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Company</th><th>Created</th><th/></tr></thead><tbody>{(companies.data||[]).map(c=><tr key={c.id}><td><strong>{c.name}</strong></td><td className="mono">{dateTime(c.created_at)}</td><td className="muted">Switch from the company selector in the header</td></tr>)}</tbody></table><div className="note">Lists the legal entities you hold a role in. Creating a company gives you the same administrator roles there.</div></div>)
   :(masters.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Code</th><th>Name</th>{tab!=='employment_type'&&<th>Parent</th>}<th>Status</th><th/></tr></thead><tbody>{list.map(m=><tr key={m.id}><td><span className="code">{m.code}</span></td><td><strong>{m.name}</strong></td>{tab!=='employment_type'&&<td>{list.find(x=>x.id===m.parent_id)?.name||'—'}</td>}<td><Pill tone={m.status==='Active'?'ok':'neutral'}>{m.status}</Pill></td><td>{can('org.write')&&<button className="button sm" onClick={()=>void patch(`/org/masters/${m.id}`,{status:m.status==='Active'?'Inactive':'Active'})}>{m.status==='Active'?'Deactivate':'Activate'}</button>}</td></tr>)}{!list.length&&<tr><td colSpan={5} className="empty">No {label.toLowerCase()} yet. They are optional in simple setups.</td></tr>}</tbody></table></div>)}
  </Panel>
  <FormDialog open={add} onClose={()=>{setAdd(false);setErr('')}} title={`Add ${tab==='companies'?'company':tab==='sites'?'site':label.slice(0,-1).toLowerCase()}`} sub={tab==='companies'?'Creates a separate legal entity with its own main site and isolated records.':'Codes are stored in upper case and must be unique.'} label="Save" busyLabel="Saving…" error={err} submit={async f=>{setErr('');try{const data=Object.fromEntries([...new FormData(f)].filter(([,v])=>v!==''));if(tab==='companies'){await api('/org/companies',{method:'POST',body:JSON.stringify(data)});setMsg('Company created. Switch to it from the header.');await companies.reload()}else if(tab==='sites')await api('/org/sites',{method:'POST',body:JSON.stringify(data)});else await api('/org/masters',{method:'POST',body:JSON.stringify({...data,kind:tab})});f.reset();setAdd(false);await Promise.all([sites.reload(),masters.reload()])}catch(x){setErr((x as Error).message)}}}>
   {tab==='companies'?<><label>Legal entity name<input name="name" required maxLength={160}/></label><div className="grid g-2"><label>Main site name<input name="siteName" defaultValue="Main site" maxLength={150}/></label><label>Time zone<select name="timeZone" defaultValue="Asia/Kolkata">{zones.map(z=><option key={z}>{z}</option>)}</select></label></div></>
   :tab==='sites'?<><div className="grid g-2"><label>Code<input name="code" required maxLength={32}/></label><label>Name<input name="name" required maxLength={150}/></label></div><label>Time zone<select name="timeZone" defaultValue="Asia/Kolkata">{zones.map(z=><option key={z}>{z}</option>)}</select></label></>
   :<><div className="grid g-2"><label>Code<input name="code" required maxLength={32}/></label><label>Name<input name="name" required maxLength={150}/></label></div>{tab!=='employment_type'&&<label>Parent (optional)<select name="parentId" defaultValue=""><option value="">None</option>{list.filter(m=>m.status==='Active').map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}</>}
  </FormDialog>
 </>;
}

export function AccessPage(){const e=useEmployees();return <><PageHeader title="Accounts & reporting" tag="Access" sub="Employee sign-in accounts, manager access and reporting lines. Administrator roles are managed by System Administration."/>{e.loading?<Panel><Loading/></Panel>:<AccountSetup employees={(e.data||[]).filter(x=>x.status==='Active')}/>}</>}

type Assignment={id:string;username:string;display_name:string;role:string;roles:string[];employee_id:string|null};
const adminRoles:[string,string,string][]=[['hr_admin','HR Administrator','People, organization, accounts, leave'],['attendance_admin','Attendance Administrator','Punches, devices, leave processing'],['system_admin','System Administrator','Health, security, administrator roles — no HR data']];
export function AdminRolesPage(){
 const {roles:currentRoles}=useApp();
 const a=useData(()=>api<Assignment[]>('/access/assignments'),[]),[busy,setBusy]=useState(''),[err,setErr]=useState(''),[add,setAdd]=useState(false),[addErr,setAddErr]=useState('');
 async function toggle(u:Assignment,role:string){setBusy(u.id+role);setErr('');try{await api(u.roles.includes(role)?'/access/assignments/revoke':'/access/assignments',{method:'POST',body:JSON.stringify({userId:u.id,role})});await a.reload()}catch(x){setErr((x as Error).message)}finally{setBusy('')}}
 return <><PageHeader title="Administrator roles" tag="Least privilege" sub="Roles apply to the selected company. You can grant or revoke only administrator roles you hold." actions={<button className="button primary" onClick={()=>setAdd(true)}><UserPlus size={15}/>New administrator</button>}/>
  {err&&<div className="alert error" role="alert">{err}</div>}
  <Panel>{a.loading?<Loading/>:a.error?<ErrorState error={a.error} retry={a.reload}/>:<div className="table-scroll"><table><thead><tr><th>Account</th>{adminRoles.map(([,l,h])=><th key={l} title={h}>{l}</th>)}<th>Other</th></tr></thead><tbody>{(a.data||[]).map(u=><tr key={u.id}><td><strong>{u.display_name}</strong><small className="mono">{u.username}</small></td>{adminRoles.map(([id])=><td key={id}><input type="checkbox" checked={u.roles.includes(id)} disabled={busy===u.id+id||!currentRoles.includes(id)} onChange={()=>void toggle(u,id)} aria-label={`${id} for ${u.display_name}`} title={!currentRoles.includes(id)?'You do not hold this role.':undefined}/></td>)}<td>{u.roles.includes('manager')&&<Pill tone="info">Manager</Pill>} {u.employee_id&&<Pill tone="neutral">Employee</Pill>}</td></tr>)}</tbody></table></div>}<div className="note">{adminRoles.map(([,l,h])=><div key={l}><b>{l}:</b> {h}</div>)}</div></Panel>
  <FormDialog open={add} onClose={()=>{setAdd(false);setAddErr('')}} title="New administrator" sub="Creates a sign-in account with the selected administrator roles." label="Create" busyLabel="Creating…" error={addErr} submit={async f=>{setAddErr('');const d=new FormData(f);try{await api('/admin-users',{method:'POST',body:JSON.stringify({username:d.get('username'),displayName:d.get('displayName'),password:d.get('password'),roles:d.getAll('roles')})});f.reset();setAdd(false);await a.reload()}catch(x){setAddErr((x as Error).message)}}}>
   <div className="grid g-2"><label>Display name<input name="displayName" required maxLength={150}/></label><label>Username<input name="username" required minLength={3} maxLength={100}/></label></div><label>Initial password<input name="password" type="password" required minLength={12} autoComplete="new-password"/></label><p className="muted">Password change is available after sign-in for linked employees. A forced first-sign-in change and password reset are not yet available.</p>
   <fieldset><legend style={{fontSize:11.5,fontWeight:600,padding:'0 4px'}}>Roles</legend>{adminRoles.map(([id,l,h])=><label key={id} style={{display:'flex',gap:8,alignItems:'center',fontWeight:500}}><input type="checkbox" name="roles" value={id} disabled={!currentRoles.includes(id)}/>{l} <span className="muted">· {h}{!currentRoles.includes(id)&&' · not available to grant'}</span></label>)}</fieldset>
  </FormDialog></>;
}

export function AttendancePage({params}:{params:URLSearchParams}){
 const {can,pageSize}=useApp(),e=useEmployees(),p=useData(()=>api<Punch[]>('/punches'),[]),[q,setQ]=useGridSearch('punches'),[add,setAdd]=useState(params.get('action')==='add'),[err,setErr]=useState('');
 const rows=(p.data||[]).filter(x=>`${x.display_name} ${x.employee_number} ${x.source} ${x.direction}`.toLowerCase().includes(q.trim().toLowerCase())),pg=usePaged(rows,pageSize);
 return <>
  <PageHeader title="Attendance evidence" tag="Raw punch ledger" sub="Original punches are retained as recorded. Roster outcomes remain provisional." actions={can('attendance.write')&&<button className="button primary" onClick={()=>setAdd(true)}><Clock3 size={15}/>Record punch</button>}/>
  <Panel title="Recent punch evidence" sub="Most recent 100 records">
   <div className="toolbar"><SearchBox value={q} onChange={setQ} placeholder="Search employee, source or direction…"/></div>
   {p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:<DataGrid label="Punch evidence" rows={pg.list} rowKey={x=>x.id} empty="No punch evidence recorded." columns={[{id:'employee',label:'Employee',render:x=><><strong>{x.display_name}</strong><small className="mono">{x.employee_number}</small></>},{id:'time',label:'Time',render:x=><span className="mono">{dateTime(x.occurred_at)}</span>},{id:'direction',label:'Direction',render:x=><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill>},{id:'source',label:'Source',render:x=>x.source}]}/>}
   <Pager p={pg}/>
  </Panel>
  <div className="grid g-2 block"><AttendanceSummary employees={(e.data||[]).filter(x=>x.status==='Active')}/><ShiftPreview employees={e.data||[]}/></div>
  {can('attendance.write')&&<RosterAdmin employees={(e.data||[]).filter(x=>x.status==='Active')}/>}
  {can('attendance.write')&&<AttendancePolicies/>}
  {can('payroll.read')&&<PayrollDrafts/>}
  <FormDialog open={add} onClose={()=>{setAdd(false);setErr('')}} title="Record manual punch" sub="Manual evidence is retained as entered and audited." label="Record punch" busyLabel="Saving…" error={err} submit={async f=>{setErr('');const d=new FormData(f);try{const local=String(d.get('occurredAt'));const date=new Date(local);if(!local||Number.isNaN(date.getTime()))throw new Error('Enter a valid punch time.');await api('/punches',{method:'POST',body:JSON.stringify({employeeId:d.get('employeeId'),direction:d.get('direction'),occurredAt:date.toISOString()})});f.reset();setAdd(false);await p.reload()}catch(x){setErr((x as Error).message)}}}>
   <label>Employee<select name="employeeId" required defaultValue=""><option value="" disabled>Select employee</option>{(e.data||[]).filter(x=>x.status==='Active').map(x=><option key={x.id} value={x.id}>{x.display_name} · {x.employee_number}</option>)}</select></label>
   <div className="grid g-2"><label>Time<input type="datetime-local" name="occurredAt" required/></label><label>Direction<select name="direction"><option value="IN">In</option><option value="OUT">Out</option></select></label></div>
  </FormDialog>
 </>;
}

export function LeaveAdminPage({params}:{params:URLSearchParams}){
 const e=useEmployees();
 return <><PageHeader title="Leave administration" tag="Leave" sub="Requests, weekly offs and holidays, optional holidays, balances and approver access."/>{e.loading?<Panel><Loading/></Panel>:<Leave employees={(e.data||[]).filter(x=>x.status==='Active')} initialTab={params.get('section')||'requests'}/>}</>;
}

export function DevicesPage({params}:{params:URLSearchParams}){
 const e=useEmployees(),d=useData(()=>api<Device[]>('/devices'),[]),[add,setAdd]=useState(params.get('action')==='add'),[err,setErr]=useState('');
 const section=params.get('section')==='events'?'events':'inventory';
 return <>
  <PageHeader title="Device management" tag="Gateway API" sub="Register devices, manage credentials and mappings, and resolve held events. Gateway check-ins do not confirm physical reader connectivity." actions={<button className="button primary" onClick={()=>setAdd(true)}><Plus size={15}/>Register device</button>}/>
  <Tabs label="Device sections" value={section} onChange={v=>go('ops','devices',v==='events'?{section:'events'}:undefined,true)} items={[{id:'inventory',label:'Devices & mapping'},{id:'events',label:`Event log${d.data?` (${d.data.reduce((n,x)=>n+Number(x.attention_events),0)} to resolve)`:''}`}]}/>
  {section==='inventory'?<>
   <Panel title="Device inventory">{d.loading?<Loading/>:d.error?<ErrorState error={d.error} retry={d.reload}/>:<DataGrid label="Device inventory" rows={d.data||[]} rowKey={x=>x.id} empty="No devices registered." columns={[{id:'code',label:'Code',render:x=><span className="code">{x.code}</span>},{id:'name',label:'Device',render:x=><strong>{x.name}</strong>},{id:'vendor',label:'Vendor',render:x=>x.vendor},{id:'credential',label:'Credential',render:x=>Number(x.has_credential)?<Pill tone="ok">Issued</Pill>:<Pill tone="warn">None</Pill>},{id:'last',label:'Last event received',render:x=>x.last_event_at?dateTime(x.last_event_at):'—'},{id:'heartbeat',label:'Last gateway check-in',render:x=>x.last_heartbeat_at?dateTime(x.last_heartbeat_at):'Not received'},{id:'attention',label:'To resolve',render:x=>Number(x.attention_events)?<button className="link" onClick={()=>go('ops','devices',{section:'events'})}>{x.attention_events} event(s)</button>:'—'}]}/>}</Panel>
   <div className="grid g-2 block"><DeviceAccess devices={d.data||[]}/><DeviceMappings devices={d.data||[]} employees={(e.data||[]).filter(x=>x.status==='Active')}/></div><MatrixPreview/>
  </>:<DeviceEventLog onChanged={()=>void d.reload()}/>}
  <FormDialog open={add} onClose={()=>{setAdd(false);setErr('')}} title="Register device" sub="Saves inventory details. Issue a credential afterwards for gateway ingestion." label="Register device" busyLabel="Saving…" error={err} submit={async f=>{setErr('');try{await api('/devices',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(f)))});f.reset();setAdd(false);await d.reload()}catch(x){setErr((x as Error).message)}}}>
   <div className="grid g-2"><label>Device code<input name="code" required maxLength={64}/></label><label>Vendor<input name="vendor" required maxLength={100}/></label></div><label>Device name<input name="name" required maxLength={150}/></label>
  </FormDialog>
 </>;
}

// Every event a device sent with a valid credential. Held events keep their original time and can be processed after mapping.
const eventTone=(s:string)=>s==='accepted'?'ok':(s==='unmapped'||s==='sealed_hold')?'bad':s==='rejected'?'warn':'neutral';
function DeviceEventLog({onChanged}:{onChanged:()=>void}){
 const {pageSize}=useApp(),[status,setStatus]=useState('attention'),l=useData(()=>api<DeviceEvent[]>(`/devices/events${status==='all'?'':`?status=${status}`}`),[status]),pg=usePaged(l.data||[],pageSize),[err,setErr]=useState(''),[msg,setMsg]=useState(''),[dismiss,setDismiss]=useState<DeviceEvent|null>(null),[reason,setReason]=useState('');
 async function act(fn:()=>Promise<unknown>,done:string){setErr('');setMsg('');try{await fn();setMsg(done);setDismiss(null);setReason('');await l.reload();onChanged()}catch(x){setErr((x as Error).message)}}
 async function processMapped(){setErr('');setMsg('');try{const result=await api<{processed:number}>('/devices/events/reprocess-mapped',{method:'POST'});setMsg(`${result.processed} mapped event(s) processed. Repeat for additional batches.`);await l.reload();onChanged()}catch(x){setErr((x as Error).message)}}
 return <>{err&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
  <Panel title="Device event log" sub="Accepted, held, rejected and dismissed events. Retries are counted on the original event, not stored again.">
   <div className="toolbar"><select value={status} onChange={x=>setStatus(x.target.value)} style={{width:'auto'}} aria-label="Status"><option value="attention">Needs attention</option><option value="unmapped">Held (unmapped)</option><option value="sealed_hold">Held (protected period)</option><option value="rejected">Rejected</option><option value="accepted">Accepted</option><option value="dismissed">Dismissed</option><option value="all">All (latest 300)</option></select><span className="count">{l.data?.length??0} event(s)</span><button className="button" onClick={()=>void processMapped()}>Process mapped events</button></div>
   {l.loading?<Loading/>:l.error?<ErrorState error={l.error} retry={l.reload}/>:<div className="table-scroll"><table><thead><tr><th>Received</th><th>Device</th><th>Event ID</th><th>Punch time</th><th>Dir.</th><th>Device user / employee</th><th>Status</th><th>Retries</th><th/></tr></thead><tbody>{pg.list.map(x=><tr key={x.id} className={x.status==='unmapped'||x.status==='sealed_hold'||x.conflict_count>0?'row-exception':''}><td className="mono">{dateTime(x.received_at)}</td><td>{x.device_name}<small className="mono">{x.device_code}</small></td><td className="mono">{x.external_id||'—'}</td><td className="mono">{x.occurred_at?dateTime(x.occurred_at):'—'}</td><td>{x.direction||'—'}</td><td>{x.display_name?<strong>{x.display_name}</strong>:x.device_employee_code?<span className="code">{x.device_employee_code}</span>:'—'}</td><td><Pill tone={eventTone(x.status) as 'ok'}>{x.status==='unmapped'?'Held':x.status==='sealed_hold'?'Protected period':x.status}</Pill>{x.reason&&<small style={{whiteSpace:'normal',maxWidth:260}}>{x.reason}</small>}</td><td className="mono">{x.duplicate_count?`${x.duplicate_count} dup`:''}{x.conflict_count?<span className="tone-bad"> {x.conflict_count} conflict</span>:''}</td><td style={{whiteSpace:'nowrap'}}>{(x.status==='unmapped'||x.status==='sealed_hold')&&<button className="button sm primary" onClick={()=>void act(()=>api(`/devices/events/${x.id}/reprocess`,{method:'POST'}),'Event processed. A punch was created with its original time.')}>Process</button>} {['unmapped','rejected'].includes(x.status)&&<button className="button sm" onClick={()=>setDismiss(x)}>Dismiss</button>}</td></tr>)}{!l.data?.length&&<tr><td colSpan={9} className="empty">{status==='attention'?'Nothing to resolve.':'No events.'}</td></tr>}</tbody></table></div>}
   <Pager p={pg}/>
   <div className="note">Map device user codes first. Batch processing handles up to 100 held events with active mappings; events with identifier conflicts require individual review.</div>
  </Panel>
  <Dialog open={!!dismiss} onClose={()=>setDismiss(null)} title="Dismiss device event" sub="The event stays in the log as dismissed. No punch is created." footer={<><button className="button" onClick={()=>setDismiss(null)}>Cancel</button><button className="button danger" disabled={!reason.trim()} onClick={()=>dismiss&&void act(()=>api(`/devices/events/${dismiss.id}/dismiss`,{method:'POST',body:JSON.stringify({reason})}),'Event dismissed.')}>Dismiss</button></>}><label>Reason<input value={reason} onChange={x=>setReason(x.target.value)} maxLength={500}/></label></Dialog>
 </>;
}
