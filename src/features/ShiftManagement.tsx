import {ArrowLeftRight,Building2,CalendarDays,CalendarRange,Check,CheckCircle2,ChevronLeft,ChevronRight,Clock,Copy,Download,FileSpreadsheet,History,Layers,Play,Plus,Repeat,RotateCcw,Search,Send,ShieldAlert,Trash2,Users,X} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {AttendancePolicies} from './AttendancePolicy';
import {AutoShiftDetectionPanel,OvertimePolicyPanel} from './AutoShiftOvertimePanel';
import {BulkShiftChangeModal} from './attendance/BulkShiftChangeModal';
import {RosterAdmin} from './Rosters';
import {useApp} from '../lib/context';
import {dateTime,ymd} from '../lib/time';

type ShiftMaster={
  id:string;code:string;version:number;name:string;start_time:string;end_time:string;
  break_minutes:number;grace_minutes:number;half_day_minutes:number;min_present_minutes:number;
  overnight:number;capture_before_minutes:number;capture_after_minutes:number;min_rest_hours:number;
  shift_allowance?:number;allowance_label?:string|null;
  site_id:string|null;site_name:string|null;status:string;created_at:string;
};
type GridEmployee={
  id:string;employee_number:string;display_name:string;
  site_id:string|null;site_name:string|null;
  department_id:string|null;department_name:string|null;
};
type FilterOption={id:string;name:string};
type GridRoster={
  id:string;employee_id:string;shift_date:string;shift_start:string;shift_end:string;
  grace_minutes:number;shift_master_id:string|null;shift_version:number|null;status:string;
  shift_code:string|null;shift_name:string|null;start_time:string|null;end_time:string|null;overnight:number|null;
};
type GridLeave={employee_id:string;start_date:string;end_date:string;status:string};
type GridHoliday={holiday_date:string;name:string};
type TeamGridData={
  from:string;to:string;
  employees:GridEmployee[];
  sites?:FilterOption[];
  departments?:FilterOption[];
  rosters:GridRoster[];leaves:GridLeave[];holidays:GridHoliday[];
};
type Site={id:string;name:string;code:string;status:string};
type Revision={id:string;created_at:string;actor_name:string|null;reason:string};
type SwapItem={
  id:string;requester_name:string;colleague_name:string;
  requester_date:string;requester_start:string;requester_end:string;
  colleague_date:string;colleague_start:string;colleague_end:string;
  reason:string;status:string;decision_reason:string|null;created_at:string;
  role?:'requester'|'colleague';
};

function mondayOf(d:Date){
  const copy=new Date(d.getFullYear(),d.getMonth(),d.getDate());
  const day=copy.getDay();
  const diff=day===0?-6:1-day;
  copy.setDate(copy.getDate()+diff);
  return copy;
}
function addDays(d:Date,n:number){const c=new Date(d);c.setDate(c.getDate()+n);return c;}
function shortUtcTime(iso:string){
  try{return new Date(iso).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hour12:false})}catch{return iso.slice(11,16)}
}

export function ShiftsWorkspacePage({params}:{params:URLSearchParams}){
  const {can,moduleOn}=useApp();
  const overtimeOn=moduleOn('overtime');
  const paramSection=params.get('section');
  const [tab,setTab]=useState<'masters'|'planner'|'rotations'|'autodetect'|'overtime'|'swaps'|'legacy'>(()=>
    paramSection==='overtime'&&!overtimeOn?'planner':((paramSection as 'masters'|'planner'|'rotations'|'autodetect'|'overtime'|'swaps'|'legacy')||'planner')
  );
  useEffect(()=>{
    if(paramSection==='masters'||paramSection==='planner'||paramSection==='rotations'||paramSection==='autodetect'||(paramSection==='overtime'&&overtimeOn)||paramSection==='swaps'||paramSection==='legacy'){
      setTab(paramSection);
    }
  },[paramSection,overtimeOn]);

  const activeTab=tab==='overtime'&&!overtimeOn?'planner':tab;

  return <>
    <PageHeader
      title="Shifts & Rosters"
      tag="Scheduling"
      sub="Manage versioned shift masters, plan weekly/monthly rosters with rest and leave checks, auto-detect shifts from raw punches, and enforce overtime caps & shift swaps."
    />
    <Tabs label="Shift & roster sections" value={activeTab} onChange={setTab} items={[
      {id:'planner',label:'Roster Planner (Week & Month)',icon:CalendarRange},
      {id:'rotations',label:'Auto Rotation',icon:Repeat},
      {id:'autodetect',label:'Auto-Shift Detection',icon:Layers},
      ...(overtimeOn?[{id:'overtime' as const,label:'Overtime & Caps',icon:Clock}]:[]),
      {id:'masters',label:'Shift Masters',icon:Plus},
      {id:'swaps',label:'Shift Swaps',icon:ArrowLeftRight},
      ...(can('attendance.write')?[{id:'legacy' as const,label:'OT & Attendance Policies',icon:History}]:[])
    ]}/>
    {activeTab==='planner'&&<TeamRosterPlanner scope="company"/>}
    {activeTab==='rotations'&&<ShiftRotationsPanel scope="company" canManageRules={can('attendance.write')}/>}
    {activeTab==='autodetect'&&<AutoShiftDetectionPanel canManage={can('attendance.write')}/>}
    {activeTab==='overtime'&&overtimeOn&&<div className="stack">
      <OvertimePolicyPanel canManage={can('attendance.write')||can('company.configure')}/>
      <OvertimeApprovalsPanel scope="company" canDecide={can('attendance.write')||can('payroll.prepare')||can('payroll.close')}/>
    </div>}
    {activeTab==='masters'&&<ShiftMastersPanel canManage={can('attendance.write')}/>}
    {activeTab==='swaps'&&<TeamSwapsQueue/>}
    {activeTab==='legacy'&&can('attendance.write')&&<div className="stack">
      <RosterAdmin/>
      <AttendancePolicies/>
    </div>}
  </>;
}

export function ManagerRosterPage(){
  const {moduleOn}=useApp();
  const overtimeOn=moduleOn('overtime');
  const [tab,setTab]=useState<'planner'|'rotations'|'overtime'|'masters'|'swaps'>('planner');
  const activeTab=tab==='overtime'&&!overtimeOn?'planner':tab;
  return <>
    <PageHeader
      title="Team Roster"
      tag="Manager"
      sub="Plan weekly or monthly team schedules, apply auto shift rotations, approve team overtime and shift swaps with automatic rest and leave conflict checks."
    />
    <Tabs label="Manager roster sections" value={activeTab} onChange={setTab} items={[
      {id:'planner',label:'Roster Planner (Week & Month)',icon:CalendarRange},
      {id:'rotations',label:'Auto Rotation',icon:Repeat},
      ...(overtimeOn?[{id:'overtime' as const,label:'Overtime Approvals',icon:Clock}]:[]),
      {id:'swaps',label:'Team Shift Swaps',icon:ArrowLeftRight},
      {id:'masters',label:'Active Shift Masters (read-only)',icon:History}
    ]}/>
    {activeTab==='planner'&&<TeamRosterPlanner scope="team"/>}
    {activeTab==='rotations'&&<ShiftRotationsPanel scope="team" canManageRules={false}/>}
    {activeTab==='overtime'&&overtimeOn&&<OvertimeApprovalsPanel scope="team" canDecide={true}/>}
    {activeTab==='swaps'&&<TeamSwapsQueue/>}
    {activeTab==='masters'&&<ShiftMastersPanel canManage={false}/>}
  </>;
}

function ShiftMastersPanel({canManage}:{canManage:boolean}){
  const masters=useData(()=>api<ShiftMaster[]>('/shifts/masters'),[]);
  const sites=useData(()=>canManage?api<Site[]>('/org/sites'):Promise.resolve([] as Site[]),[canManage]);
  const [open,setOpen]=useState(false);
  const [preset,setPreset]=useState<ShiftMaster|null>(null);
  const [delTarget,setDelTarget]=useState<ShiftMaster|null>(null);
  const [showAll,setShowAll]=useState(false);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  const list=(masters.data||[]).filter(m=>showAll||m.status==='Active');

  async function saveMaster(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      await api('/shifts/masters',{method:'POST',body:JSON.stringify({
        code:String(fd.get('code')||'').trim().toUpperCase(),
        name:String(fd.get('name')||'').trim(),
        startTime:String(fd.get('startTime')||'09:00'),
        endTime:String(fd.get('endTime')||'18:00'),
        breakMinutes:Number(fd.get('breakMinutes')||0),
        graceMinutes:Number(fd.get('graceMinutes')||0),
        halfDayMinutes:Number(fd.get('halfDayMinutes')||240),
        minPresentMinutes:Number(fd.get('minPresentMinutes')||420),
        overnight:fd.has('overnight'),
        captureBeforeMinutes:Number(fd.get('captureBeforeMinutes')||60),
        captureAfterMinutes:Number(fd.get('captureAfterMinutes')||90),
        minRestHours:Number(fd.get('minRestHours')||11),
        shiftAllowance:Number(fd.get('shiftAllowance')||0),
        allowanceLabel:String(fd.get('allowanceLabel')||'').trim()||null,
        siteId:String(fd.get('siteId')||'')||null
      })});
      setOpen(false);setPreset(null);
      setMsg('Shift master saved. Prior active versions with the same code are marked Superseded while historical rosters remain linked.');
      await masters.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function toggleStatus(m:ShiftMaster){
    setErr('');setMsg('');
    try{
      await api(`/shifts/masters/${m.id}`,{method:'PATCH',body:JSON.stringify({status:m.status==='Active'?'Inactive':'Active'})});
      await masters.reload();
    }catch(x){setErr((x as Error).message)}
  }

  async function confirmDeleteMaster(){
    if(!delTarget)return;
    setBusy(true);setErr('');setMsg('');
    try{
      await api(`/shifts/masters/${delTarget.id}`,{method:'DELETE'});
      setMsg(`Deleted shift master "${delTarget.name}" (${delTarget.code} v${delTarget.version}).`);
      setDelTarget(null);
      await masters.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const [draftStart,setDraftStart]=useState('09:00');
  const [draftEnd,setDraftEnd]=useState('18:00');
  const [draftBreak,setDraftBreak]=useState(30);
  const [draftOvernight,setDraftOvernight]=useState(false);

  function openMasterDialog(m:ShiftMaster|null){
    setPreset(m);
    setDraftStart(m?.start_time||'09:00');
    setDraftEnd(m?.end_time||'18:00');
    setDraftBreak(m?.break_minutes??30);
    setDraftOvernight(!!m?.overnight);
    setErr('');
    setOpen(true);
  }

  const calcMins=(s:string,e:string,ov:boolean)=>{
    const [sh,sm]=s.split(':').map(Number);
    const [eh,em]=e.split(':').map(Number);
    if(!Number.isFinite(sh)||!Number.isFinite(eh))return 0;
    let diff=(eh*60+em)-(sh*60+sm);
    if(ov||diff<=0)diff+=1440;
    return diff;
  };
  const grossMins=calcMins(draftStart,draftEnd,draftOvernight);
  const netMins=Math.max(0,grossMins-draftBreak);
  const fmtHrs=(m:number)=>`${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`;

  return <>
    {err&&!open&&!delTarget&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Panel
      title="Reusable shift masters"
      sub={canManage?'Create or publish new versions of shift timings, breaks, grace periods, and thresholds. Historical rosters stay pinned to their assigned version.':'Active company and site shift masters available for team scheduling. Contact HR or Attendance Admin to change timings.'}
      actions={<span className="inline-actions">
        <label className="chk-inline" style={{margin:0,fontSize:12}}><input type="checkbox" checked={showAll} onChange={e=>setShowAll(e.target.checked)}/>Show superseded/inactive</label>
        {canManage&&<button className="button primary sm" onClick={()=>openMasterDialog(null)}><Plus size={14}/>New shift master</button>}
      </span>}
    >
      {masters.loading?<Loading/>:masters.error?<ErrorState error={masters.error} retry={masters.reload}/>:
        <DataGrid label="Shift masters" rows={list} rowKey={m=>m.id} empty="No shift masters defined yet." columns={[
          {id:'code',label:'Code / Ver',render:m=><><strong><span className="code">{m.code}</span></strong><small className="mono">v{m.version}</small></>},
          {id:'name',label:'Shift name',render:m=><strong>{m.name}</strong>},
          {id:'timing',label:'Timing',render:m=><span className="mono">{m.start_time} – {m.end_time}{m.overnight?' (+1d)':''}</span>},
          {id:'break',label:'Break / Grace',render:m=><span className="mono">{m.break_minutes}m · +{m.grace_minutes}m</span>},
          {id:'thresh',label:'Half / Present',render:m=><span className="mono">{m.half_day_minutes}m / {m.min_present_minutes}m</span>},
          {id:'rest',label:'Min rest',render:m=><span className="mono">{m.min_rest_hours}h</span>},
          {id:'allowance',label:'Shift allowance',render:m=>Number(m.shift_allowance||0)>0?<><Pill tone="info">₹{Number(m.shift_allowance)}/shift</Pill>{m.allowance_label&&<small style={{display:'block'}}>{m.allowance_label}</small>}</>:<span className="muted">—</span>},
          {id:'site',label:'Scope',render:m=>m.site_name||'All sites'},
          {id:'status',label:'Status',render:m=><Pill tone={m.status==='Active'?'ok':m.status==='Superseded'?'info':'neutral'}>{m.status}</Pill>},
          ...(canManage?[{id:'act',label:'',render:(m:ShiftMaster)=><span className="inline-actions">
            {m.status==='Active'&&<button className="button sm" onClick={()=>openMasterDialog(m)}>New version</button>}
            {m.status!=='Superseded'&&<button className="button sm" onClick={()=>void toggleStatus(m)}>{m.status==='Active'?'Deactivate':'Activate'}</button>}
            <button className="button sm danger" title={`Delete ${m.name}`} onClick={()=>{setErr('');setDelTarget(m)}}><Trash2 size={12}/>Delete</button>
          </span>}]:[])
        ]}/>}
    </Panel>

    <Dialog wide open={open} onClose={()=>{setOpen(false);setPreset(null)}} title={preset?`Publish new version of ${preset.code}`:'Create shift master'} sub="Publishing a shift with an existing code increments the version while preserving historical roster links." footer={<>
      <button type="button" className="button" onClick={()=>{setOpen(false);setPreset(null)}}>Cancel</button>
      <button className="button primary" form="shift-master-form" disabled={busy}>{busy?'Saving…':preset?'Publish new version':'Create shift master'}</button>
    </>}>
      <div className="day-summary-strip">
        <div><span>Gross shift span</span><strong className="mono">{fmtHrs(grossMins)}</strong></div>
        <div><span>Net paid hours</span><strong className="mono">{fmtHrs(netMins)}</strong></div>
        <div><span>Unpaid break</span><strong className="mono">{draftBreak} min</strong></div>
        <div><span>Day boundary</span><strong>{draftOvernight?'Overnight (+1 day)':'Same day'}</strong></div>
      </div>

      <form id="shift-master-form" key={preset?.id||'new'} onSubmit={saveMaster}>
        <div className="form-section">
          <h4>Shift identity &amp; site scope</h4>
          <div className="sub-grid-3">
            <label>Shift code<input name="code" required maxLength={32} defaultValue={preset?.code||''} readOnly={!!preset} placeholder="e.g. GEN-DAY"/></label>
            <label>Display name<input name="name" required maxLength={150} defaultValue={preset?.name||''} placeholder="General Day Shift"/></label>
            <label>Site scope<select name="siteId" defaultValue={preset?.site_id||''}><option value="">All sites (company-wide)</option>{(sites.data||[]).filter(s=>s.status==='Active').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          </div>
        </div>

        <div className="form-section">
          <h4>Working hours &amp; overnight rule</h4>
          <div className="sub-grid-2">
            <label>Start time (HH:MM)<input type="time" name="startTime" required value={draftStart} onChange={e=>setDraftStart(e.target.value)}/></label>
            <label>End time (HH:MM)<input type="time" name="endTime" required value={draftEnd} onChange={e=>setDraftEnd(e.target.value)}/></label>
          </div>
          <label className="chk-inline"><input type="checkbox" name="overnight" checked={draftOvernight} onChange={e=>setDraftOvernight(e.target.checked)}/>Overnight shift (ends on the next calendar day in the site time zone)</label>
        </div>

        <div className="form-section">
          <h4>Breaks, grace &amp; rest compliance</h4>
          <div className="sub-grid-3">
            <label>Unpaid break (min)<input type="number" name="breakMinutes" min={0} max={240} value={draftBreak} onChange={e=>setDraftBreak(Number(e.target.value)||0)}/></label>
            <label>Late arrival grace (min)<input type="number" name="graceMinutes" min={0} max={180} defaultValue={preset?.grace_minutes??10}/></label>
            <label>Min rest between shifts (h)<input type="number" name="minRestHours" min={0} max={24} defaultValue={preset?.min_rest_hours??11}/></label>
          </div>
        </div>

        <div className="form-section">
          <h4>Attendance thresholds &amp; punch capture window</h4>
          <div className="sub-grid-2">
            <label>Half-day threshold (min)<input type="number" name="halfDayMinutes" min={60} max={720} defaultValue={preset?.half_day_minutes??240}/></label>
            <label>Full-day present min (min)<input type="number" name="minPresentMinutes" min={120} max={1440} defaultValue={preset?.min_present_minutes??420}/></label>
          </div>
          <div className="sub-grid-2">
            <label>Capture punch before start (min)<input type="number" name="captureBeforeMinutes" min={0} max={360} defaultValue={preset?.capture_before_minutes??60}/></label>
            <label>Capture punch after end (min)<input type="number" name="captureAfterMinutes" min={0} max={360} defaultValue={preset?.capture_after_minutes??90}/></label>
          </div>
        </div>

        <div className="form-section">
          <h4>Shift / night allowance (Payroll automation)</h4>
          <div className="sub-grid-2">
            <label>Allowance per worked shift (₹)<input type="number" step="0.01" min={0} max={50000} name="shiftAllowance" defaultValue={preset?.shift_allowance??0} placeholder="e.g. 250"/></label>
            <label>Payslip earning label (optional)<input name="allowanceLabel" maxLength={80} defaultValue={preset?.allowance_label||''} placeholder="e.g. Night Shift Allowance"/></label>
          </div>
          <p className="muted" style={{fontSize:12,margin:'4px 0 0'}}>Automatically computed in Monthly Pay Runs for each published roster shift with a verified IN punch.</p>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={!!delTarget} onClose={()=>{setDelTarget(null);setErr('')}} title="Delete shift master" sub={delTarget?`Permanently remove "${delTarget.name}" (${delTarget.code} v${delTarget.version})? Shift masters referenced by rosters cannot be deleted and should be deactivated instead.`:''} footer={<>
      <button type="button" className="button" onClick={()=>{setDelTarget(null);setErr('')}}>Cancel</button>
      <button type="button" className="button danger" disabled={busy} onClick={()=>void confirmDeleteMaster()}><Trash2 size={13}/>{busy?'Deleting…':'Delete permanently'}</button>
    </>}>
      {err&&<div className="alert error" role="alert">{err}</div>}
      {!err&&<p className="muted" style={{margin:0,fontSize:13}}>This permanently deletes the unused shift master and records an audit entry.</p>}
    </Dialog>
  </>;
}

export function TeamRosterPlanner({scope}:{scope:'team'|'company'|'site'}){
  const {can,moduleOn,roles}=useApp();
  const canBulkShiftChange=moduleOn('shifts')&&(can('attendance.write')||roles.includes('manager'));
  const [viewMode,setViewMode]=useState<'week'|'month'>('week');
  const [weekStart,setWeekStart]=useState(()=>mondayOf(new Date()));
  const [monthCursor,setMonthCursor]=useState(()=>{const n=new Date();return {y:n.getFullYear(),m:n.getMonth()}});
  const monthDaysCount=useMemo(()=>new Date(monthCursor.y,monthCursor.m+1,0).getDate(),[monthCursor]);
  const currentMonthKey=`${monthCursor.y}-${String(monthCursor.m+1).padStart(2,'0')}`;
  const monthLabel=useMemo(()=>new Date(monthCursor.y,monthCursor.m,1).toLocaleDateString('en-IN',{month:'long',year:'numeric'}),[monthCursor]);

  const from=viewMode==='week'?ymd(weekStart):`${currentMonthKey}-01`;
  const to=viewMode==='week'?ymd(addDays(weekStart,6)):`${currentMonthKey}-${String(monthDaysCount).padStart(2,'0')}`;
  const days=useMemo(()=>{
    if(viewMode==='week'){
      return Array.from({length:7},(_,i)=>{
        const d=addDays(weekStart,i);
        return {date:ymd(d),dow:d.getDay(),dayNum:d.getDate(),shortDow:d.toLocaleDateString('en-IN',{weekday:'short'}),label:d.toLocaleDateString('en-IN',{weekday:'short',day:'2-digit',month:'short'})};
      });
    }
    return Array.from({length:monthDaysCount},(_,i)=>{
      const d=new Date(monthCursor.y,monthCursor.m,i+1);
      return {date:ymd(d),dow:d.getDay(),dayNum:i+1,shortDow:d.toLocaleDateString('en-IN',{weekday:'short'}),label:d.toLocaleDateString('en-IN',{weekday:'short',day:'2-digit'})};
    });
  },[viewMode,weekStart,monthCursor,monthDaysCount]);

  const grid=useData(()=>api<TeamGridData>(`/rosters/team-grid?from=${from}&to=${to}&scope=${scope}`),[from,to,scope]);
  const masters=useData(()=>api<ShiftMaster[]>('/shifts/masters'),[]);
  const activeMasters=(masters.data||[]).filter(m=>m.status==='Active');

  const [siteFilter,setSiteFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [searchTerm,setSearchTerm]=useState('');

  const [assignCtx,setAssignCtx]=useState<{employeeId:string;employeeName:string;date:string}|null>(null);
  const [assignDays,setAssignDays]=useState(1);
  const [bulkOpen,setBulkOpen]=useState(false);
  const [bulkShiftOpen,setBulkShiftOpen]=useState(false);
  const [copyOpen,setCopyOpen]=useState(false);
  const [exportOpen,setExportOpen]=useState(false);
  const [exportFrom,setExportFrom]=useState('');
  const [exportTo,setExportTo]=useState('');
  const [exportBusy,setExportBusy]=useState<'csv'|'xls'|null>(null);
  const [historyRoster,setHistoryRoster]=useState<GridRoster|null>(null);
  const revisions=useData(()=>historyRoster?api<Revision[]>(`/rosters/${historyRoster.id}/revisions`):Promise.resolve([] as Revision[]),[historyRoster?.id]);

  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  const allEmployees=grid.data?.employees||[];
  const siteOptions=useMemo(()=>{
    if(grid.data?.sites?.length)return grid.data.sites;
    const m=new Map<string,string>();
    for(const e of allEmployees)if(e.site_id&&e.site_name)m.set(e.site_id,e.site_name);
    return [...m.entries()].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name));
  },[grid.data?.sites,allEmployees]);

  const deptOptions=useMemo(()=>{
    if(grid.data?.departments?.length)return grid.data.departments;
    const m=new Map<string,string>();
    for(const e of allEmployees)if(e.department_id&&e.department_name)m.set(e.department_id,e.department_name);
    return [...m.entries()].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name));
  },[grid.data?.departments,allEmployees]);

  const hasUnassignedDept=useMemo(()=>allEmployees.some(e=>!e.department_id),[allEmployees]);

  const filteredEmployees=useMemo(()=>{
    const q=searchTerm.trim().toLowerCase();
    return allEmployees.filter(e=>{
      if(siteFilter&&e.site_id!==siteFilter)return false;
      if(deptFilter==='unassigned'&&e.department_id!==null)return false;
      if(deptFilter&&deptFilter!=='unassigned'&&e.department_id!==deptFilter)return false;
      if(q&&!`${e.display_name} ${e.employee_number} ${e.site_name||''} ${e.department_name||''}`.toLowerCase().includes(q))return false;
      return true;
    });
  },[allEmployees,siteFilter,deptFilter,searchTerm]);

  const filteredIds=useMemo(()=>new Set(filteredEmployees.map(e=>e.id)),[filteredEmployees]);
  const hasFilters=Boolean(siteFilter||deptFilter||searchTerm.trim());

  const rosters=grid.data?.rosters||[];
  const filteredRosters=rosters.filter(r=>filteredIds.has(r.employee_id));
  const draftCount=filteredRosters.filter(r=>r.status==='Draft').length;
  const publishedCount=filteredRosters.filter(r=>r.status==='Published').length;
  const leavePeopleCount=new Set((grid.data?.leaves||[]).filter(l=>filteredIds.has(l.employee_id)).map(l=>l.employee_id)).size;
  const holidayMap=useMemo(()=>new Map((grid.data?.holidays||[]).map(h=>[h.holiday_date,h.name])),[grid.data]);
  const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

  async function assignShift(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!assignCtx)return;
    setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    const repeatDays=Math.max(1,Math.min(7,Number(fd.get('repeatDays')||1)));
    const baseDate=new Date(assignCtx.date+'T00:00:00');
    const dates=Array.from({length:repeatDays},(_,i)=>ymd(addDays(baseDate,i)));
    try{
      const r=await api<{created:number}>('/rosters/from-master',{method:'POST',body:JSON.stringify({
        employeeId:assignCtx.employeeId,
        shiftMasterId:String(fd.get('shiftMasterId')),
        dates,
        status:String(fd.get('status')||'Draft')
      })});
      setAssignCtx(null);
      setMsg(`Assigned ${r.created} shift(s) and validated against leave, overlap, minimum rest, and closing locks.`);
      await grid.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function publishDrafts(){
    setErr('');setMsg('');setBusy(true);
    try{
      const r=await api<{published:number}>('/rosters/publish',{method:'POST',body:JSON.stringify({from,to,employeeIds:filteredEmployees.map(e=>e.id)})});
      setMsg(`Published ${r.published} draft shift(s) for ${from} to ${to}.`);
      await grid.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function copySchedule(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      const ids=filteredEmployees.map(e=>e.id);
      if(!ids.length)throw new Error('No employees match the current filter to copy.');
      if(viewMode==='month'){
        const targetMonth=String(fd.get('targetMonth'));
        const r=await api<{copied:number;skipped:number}>('/rosters/copy-month',{method:'POST',body:JSON.stringify({
          sourceMonth:currentMonthKey,targetMonth,status:String(fd.get('status')||'Draft'),employeeIds:ids
        })});
        setCopyOpen(false);
        setMsg(`Copied ${r.copied} monthly shift(s) from ${currentMonthKey} to ${targetMonth}${r.skipped?` (${r.skipped} skipped due to existing shifts, leave, rest rules, or locks)`:''}.`);
      }else{
        const targetWeekStart=String(fd.get('targetWeekStart'));
        const r=await api<{copied:number;skipped:number}>('/rosters/copy-week',{method:'POST',body:JSON.stringify({
          sourceWeekStart:from,targetWeekStart,status:String(fd.get('status')||'Draft'),employeeIds:ids
        })});
        setCopyOpen(false);
        setMsg(`Copied ${r.copied} shift(s) to week of ${targetWeekStart}${r.skipped?` (${r.skipped} skipped due to existing shifts, leave, rest rules, or locks)`:''}.`);
      }
      await grid.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function bulkFillPeriod(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    const shiftMasterId=String(fd.get('shiftMasterId')||'');
    const rotateMasterId=String(fd.get('rotateMasterId')||'');
    const status=String(fd.get('status')||'Draft');
    const pattern=String(fd.get('daySpan')||'mon_fri');
    const allowedDays=days.filter(d=>{
      if(holidayMap.has(d.date))return false;
      if(pattern==='mon_fri'||pattern==='5')return d.dow>=1&&d.dow<=5;
      if(pattern==='mon_sat'||pattern==='6')return d.dow>=1&&d.dow<=6;
      return true;
    });
    let totalCreated=0,skippedEmps=0;
    try{
      for(const emp of filteredEmployees){
        const empDays=allowedDays.filter(d=>{
          const hasRoster=rosters.some(r=>r.employee_id===emp.id&&r.shift_date===d.date);
          const onLeave=(grid.data?.leaves||[]).some(l=>l.employee_id===emp.id&&l.start_date<=d.date&&l.end_date>=d.date);
          return !hasRoster&&!onLeave;
        });
        if(!empDays.length){skippedEmps++;continue}
        if(viewMode==='month'&&rotateMasterId&&rotateMasterId!==shiftMasterId){
          // Weekly rotation across the month (odd weeks -> Shift A, even weeks -> Shift B)
          const bucketA:string[]=[],bucketB:string[]=[];
          for(const d of empDays){
            const weekIdx=Math.floor((d.dayNum-1)/7);
            if(weekIdx%2===0)bucketA.push(d.date);else bucketB.push(d.date);
          }
          try{
            if(bucketA.length){const rA=await api<{created:number}>('/rosters/from-master',{method:'POST',body:JSON.stringify({employeeId:emp.id,shiftMasterId,dates:bucketA,status})});totalCreated+=rA.created;}
            if(bucketB.length){const rB=await api<{created:number}>('/rosters/from-master',{method:'POST',body:JSON.stringify({employeeId:emp.id,shiftMasterId:rotateMasterId,dates:bucketB,status})});totalCreated+=rB.created;}
          }catch{skippedEmps++}
        }else{
          try{
            const r=await api<{created:number}>('/rosters/from-master',{method:'POST',body:JSON.stringify({employeeId:emp.id,shiftMasterId,dates:empDays.map(d=>d.date),status})});
            totalCreated+=r.created;
          }catch{skippedEmps++}
        }
      }
      setBulkOpen(false);
      setMsg(`Bulk filled ${totalCreated} shift(s) across ${filteredEmployees.length} team member(s) for ${viewMode==='month'?monthLabel:`week of ${from}`}${skippedEmps?` (${skippedEmps} already scheduled or skipped due to rest/leave rules)`:''}.`);
      await grid.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const nextMonthValue=useMemo(()=>{
    const ny=monthCursor.m===11?monthCursor.y+1:monthCursor.y;
    const nm=monthCursor.m===11?1:monthCursor.m+2;
    return `${ny}-${String(nm).padStart(2,'0')}`;
  },[monthCursor]);

  const shiftPeriod=(delta:number)=>{
    if(viewMode==='week')setWeekStart(d=>addDays(d,delta*7));
    else setMonthCursor(c=>{
      const d=new Date(c.y,c.m+delta,1);
      return {y:d.getFullYear(),m:d.getMonth()};
    });
  };
  const jumpCurrent=()=>{
    if(viewMode==='week')setWeekStart(mondayOf(new Date()));
    else{const n=new Date();setMonthCursor({y:n.getFullYear(),m:n.getMonth()})}
  };

  async function downloadRosterExport(format:'csv'|'xls',rangeFrom=from,rangeTo=to){
    setErr('');setMsg('');setExportBusy(format);
    try{
      const qs=new URLSearchParams({from:rangeFrom,to:rangeTo,scope});
      if(siteFilter)qs.set('siteId',siteFilter);
      if(deptFilter)qs.set('departmentId',deptFilter);
      if(searchTerm.trim())qs.set('q',searchTerm.trim());
      const content=await apiText(`/rosters/export.${format}?${qs.toString()}`);
      const mime=format==='xls'?'application/vnd.ms-excel;charset=utf-8':'text/csv;charset=utf-8';
      const blob=new Blob([content],{type:mime});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url;
      a.download=`inattend-roster-${rangeFrom}-to-${rangeTo}.${format}`;
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      setExportOpen(false);
      setMsg(`Exported filtered roster (${rangeFrom} to ${rangeTo}) as ${format==='xls'?'Excel (.xls)':'CSV'}.`);
    }catch(x){setErr((x as Error).message)}finally{setExportBusy(null)}
  }

  return <>
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Kpis label="Roster summary" items={[
      {label:'People in view',value:filteredEmployees.length,sub:hasFilters?`Filtered from ${allEmployees.length}`:`${siteOptions.length} site(s) · ${deptOptions.length} dept(s)`,tone:'info',icon:Users},
      {label:'Published shifts',value:publishedCount,sub:viewMode==='month'?monthLabel:`Week of ${from}`,tone:'ok',icon:CheckCircle2},
      {label:'Draft shifts',value:draftCount,sub:draftCount?'Ready to publish':'All published',tone:draftCount?'warn':'neutral',icon:Send},
      {label:'On approved leave',value:leavePeopleCount,sub:'Protected from scheduling',tone:'violet',icon:CalendarDays}
    ]}/>
    <Panel
      title={viewMode==='month'?`Monthly Roster · ${monthLabel}`:`Weekly Roster · ${from} to ${to}`}
      sub="Switch between Weekly and Monthly views. Draft shifts stay hidden from employees until published; leave conflicts, overlaps, rest-hour gaps, and closing locks are enforced automatically."
      actions={<span className="inline-actions">
        <div className="seg-filter" role="group" aria-label="Roster view mode">
          <button type="button" className={viewMode==='week'?'active':''} onClick={()=>setViewMode('week')}>Week</button>
          <button type="button" className={viewMode==='month'?'active':''} onClick={()=>setViewMode('month')}>Month</button>
        </div>
        <button className="button sm" onClick={()=>shiftPeriod(-1)} aria-label={viewMode==='month'?'Previous month':'Previous week'}><ChevronLeft size={14}/></button>
        <button className="button sm" onClick={jumpCurrent}>{viewMode==='month'?'This month':'This week'}</button>
        <button className="button sm" onClick={()=>shiftPeriod(1)} aria-label={viewMode==='month'?'Next month':'Next week'}><ChevronRight size={14}/></button>
        <button className="button sm" disabled={!filteredEmployees.length||!activeMasters.length} onClick={()=>{setErr('');setBulkOpen(true)}}><Plus size={13}/>{viewMode==='month'?'Fill month':'Bulk fill'}</button>
        {canBulkShiftChange&&<button type="button" className="button sm" disabled={!activeMasters.length} onClick={()=>{setErr('');setBulkShiftOpen(true)}}><CalendarRange size={13}/>Bulk Shift Change</button>}
        <button className="button sm" onClick={()=>{setErr('');setCopyOpen(true)}}><Copy size={13}/>{viewMode==='month'?'Copy month':'Copy week'}</button>
        <button className="button sm primary" disabled={busy||!draftCount} onClick={()=>void publishDrafts()}><Send size={13}/>Publish drafts ({draftCount})</button>
      </span>}
    >
      <div className="toolbar roster-filters" role="region" aria-label="Filter team roster">
        <div className="search">
          <Search size={14} aria-hidden="true"/>
          <input
            type="search"
            value={searchTerm}
            onChange={e=>setSearchTerm(e.target.value)}
            placeholder="Search employee name or code…"
            aria-label="Search team roster"
          />
        </div>
        <label className="roster-filter-select">
          <Building2 size={13} aria-hidden="true"/>
          <span className="sr-only">Filter by site</span>
          <select aria-label="Filter by site" value={siteFilter} onChange={e=>setSiteFilter(e.target.value)}>
            <option value="">All sites ({siteOptions.length})</option>
            {siteOptions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="roster-filter-select">
          <Layers size={13} aria-hidden="true"/>
          <span className="sr-only">Filter by department</span>
          <select aria-label="Filter by department" value={deptFilter} onChange={e=>setDeptFilter(e.target.value)}>
            <option value="">All departments ({deptOptions.length})</option>
            {deptOptions.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
            {hasUnassignedDept&&<option value="unassigned">Unassigned department</option>}
          </select>
        </label>
        {hasFilters&&<button type="button" className="button sm" onClick={()=>{setSiteFilter('');setDeptFilter('');setSearchTerm('')}}><RotateCcw size={12}/>Reset</button>}
        <span className="roster-filter-count mono">{filteredEmployees.length} of {allEmployees.length} {allEmployees.length===1?'person':'people'}</span>
        <span className="inline-actions" style={{marginLeft:'auto'}}>
          <ExportMenu
            title={scope==='team'?'Team Shift Roster':'Company Shift Roster'}
            subtitle={`${from} to ${to} · ${filteredEmployees.length} employees`}
            filename={`shift-roster-${from}-to-${to}`}
            rowCount={filteredEmployees.length}
            disabled={!!exportBusy||!filteredEmployees.length}
            csvSubtitle={`Current view (${from} to ${to})`}
            pdfSubtitle={`Formatted roster (${filteredEmployees.length} rows)`}
            onCustomCsv={()=>downloadRosterExport('csv')}
            getDataset={()=>({
              title:scope==='team'?'Team Shift Roster':'Company Shift Roster',
              subtitle:`Period: ${from} to ${to} · ${filteredEmployees.length} employee(s)`,
              filename:`shift-roster-${from}-to-${to}`,
              headers:['Code','Employee','Site',...(viewMode==='week'?days.map(d=>d.label):['Assigned Shifts','Draft Shifts'])],
              rows:filteredEmployees.map(emp=>{
                if(viewMode==='week'){
                  return [
                    emp.employee_number,
                    emp.display_name,
                    emp.site_name||'',
                    ...days.map(d=>{
                      const dayRosters=rosters.filter(r=>r.employee_id===emp.id&&r.shift_date===d.date);
                      const leave=(grid.data?.leaves||[]).find(l=>l.employee_id===emp.id&&l.start_date<=d.date&&l.end_date>=d.date);
                      if(dayRosters.length)return dayRosters.map(r=>r.shift_code||r.shift_name||'Shift').join(', ');
                      if(leave)return 'Leave';
                      if(holidayMap.has(d.date))return 'Holiday';
                      return '-';
                    })
                  ];
                }
                const empRosters=rosters.filter(r=>r.employee_id===emp.id);
                return [
                  emp.employee_number,
                  emp.display_name,
                  emp.site_name||'',
                  empRosters.filter(r=>r.status==='Published').length,
                  empRosters.filter(r=>r.status==='Draft').length
                ];
              })
            })}
          />
          <button type="button" className="button sm" disabled={!!exportBusy||!filteredEmployees.length} onClick={()=>void downloadRosterExport('xls')} title={`Export current filtered view (${from} to ${to}) as Excel (.xls)`}>
            <FileSpreadsheet size={12}/>{exportBusy==='xls'?'Exporting…':'Excel'}
          </button>
          <button type="button" className="button sm" disabled={!!exportBusy} onClick={()=>{setErr('');setExportFrom(from);setExportTo(to);setExportOpen(true)}}>
            <CalendarRange size={12}/>Custom Range Export
          </button>
        </span>
      </div>
      {grid.loading?<Loading/>:grid.error?<ErrorState error={grid.error} retry={grid.reload}/>:allEmployees.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarRange size={18}/></div>
          <h3>No employees in scope</h3>
          <p>{scope==='team'?'You have no active direct reports assigned yet.':'Add active employees in People to begin roster planning.'}</p>
        </div>:filteredEmployees.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Search size={18}/></div>
          <h3>No team members match these filters</h3>
          <p>Try choosing a different site or department, or reset the active filters to view all {allEmployees.length} team member(s).</p>
          <button type="button" className="button sm" onClick={()=>{setSiteFilter('');setDeptFilter('');setSearchTerm('')}}>Reset filters</button>
        </div>:
        viewMode==='week'?
        <div className="roster-grid-wrap">
          <table className="roster-table">
            <thead>
              <tr>
                <th>Employee</th>
                {days.map(d=><th key={d.date}><div>{d.label}</div>{holidayMap.has(d.date)&&<small className="tone-violet">{holidayMap.get(d.date)}</small>}</th>)}
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.map(emp=><tr key={emp.id}>
                <td>
                  <div className="emp-cell">
                    <span className="avatar-sm">{initials(emp.display_name)}</span>
                    <div>
                      <strong>{emp.display_name}</strong>
                      <small className="mono">{emp.employee_number} · {emp.site_name||'No site'}</small>
                      {emp.department_name&&<small className="roster-emp-dept">{emp.department_name}</small>}
                    </div>
                  </div>
                </td>
                {days.map(d=>{
                  const dayRosters=rosters.filter(r=>r.employee_id===emp.id&&r.shift_date===d.date);
                  const leave=(grid.data?.leaves||[]).find(l=>l.employee_id===emp.id&&l.start_date<=d.date&&l.end_date>=d.date);
                  const holiday=holidayMap.get(d.date);
                  return <td key={d.date}>
                    <div className="roster-cell">
                      {leave&&<div className="roster-marker leave">Approved leave</div>}
                      {holiday&&!leave&&<div className="roster-marker holiday">Holiday</div>}
                      {dayRosters.map(r=><button key={r.id} type="button" className={`shift-card ${r.status==='Draft'?'is-draft':'is-published'}`} onClick={()=>setHistoryRoster(r)} title="Click to inspect shift details and change history">
                        <b>{r.shift_name||r.shift_code||'Dated shift'}</b>
                        <small>{r.start_time&&r.end_time?`${r.start_time}–${r.end_time}${r.overnight?' +1d':''}`:`${shortUtcTime(r.shift_start)}–${shortUtcTime(r.shift_end)}`}</small>
                        <span className="st">{r.status}{r.shift_version?` · v${r.shift_version}`:''}</span>
                      </button>)}
                      {!leave&&dayRosters.length===0&&<button type="button" className="roster-add" onClick={()=>{setErr('');setAssignDays(1);setAssignCtx({employeeId:emp.id,employeeName:emp.display_name,date:d.date})}}>+ Assign</button>}
                    </div>
                  </td>;
                })}
              </tr>)}
            </tbody>
          </table>
        </div>:
        <div className="away-grid-wrap">
          <table className="away-grid">
            <thead>
              <tr>
                <th className="away-emp-col">Employee</th>
                {days.map(d=>{
                  const isWknd=d.dow===0||d.dow===6;
                  const isHol=holidayMap.has(d.date);
                  return <th key={d.date} className={`away-day-head${isHol?' is-hol':isWknd?' is-off':''}`} title={isHol?holidayMap.get(d.date):d.date}>
                    <div>{d.dayNum}</div>
                    <small>{d.shortDow.slice(0,2)}</small>
                  </th>;
                })}
                <th className="away-summary-col" title="Total shifts (Published / Draft)">Shifts</th>
              </tr>
            </thead>
            <tbody>
              {filteredEmployees.map(emp=>{
                const empRosters=rosters.filter(r=>r.employee_id===emp.id);
                const pubCount=empRosters.filter(r=>r.status==='Published').length;
                const draftCount=empRosters.filter(r=>r.status==='Draft').length;
                return <tr key={emp.id}>
                  <td className="away-emp-col">
                    <div className="emp-cell">
                      <span className="avatar-sm">{initials(emp.display_name)}</span>
                      <div>
                        <strong>{emp.display_name}</strong>
                        <small className="mono">{emp.employee_number} · {emp.site_name||'No site'}</small>
                      </div>
                    </div>
                  </td>
                  {days.map(d=>{
                    const dayRosters=empRosters.filter(r=>r.shift_date===d.date);
                    const leave=(grid.data?.leaves||[]).find(l=>l.employee_id===emp.id&&l.start_date<=d.date&&l.end_date>=d.date);
                    const holiday=holidayMap.get(d.date);
                    const isWknd=d.dow===0||d.dow===6;
                    const first=dayRosters[0];
                    return <td key={d.date} className={`away-cell${holiday?' is-hol':isWknd?' is-off':''}`} style={{padding:3,textAlign:'center',minWidth:42}}>
                      {leave?<span className="pill violet" style={{padding:'2px 5px',fontSize:9.5}} title="Approved leave">L</span>
                        :first?<button type="button" onClick={()=>setHistoryRoster(first)} title={`${first.shift_name||first.shift_code||'Shift'} (${first.status}) · ${first.start_time||shortUtcTime(first.shift_start)}–${first.end_time||shortUtcTime(first.shift_end)}`} style={{border:first.status==='Draft'?'1px dashed var(--warn)':'1px solid var(--accent)',background:first.status==='Draft'?'var(--warn-soft)':'var(--accent-soft)',color:first.status==='Draft'?'var(--warn)':'var(--accent-strong)',borderRadius:5,padding:'3px 4px',fontSize:9.5,fontWeight:700,width:'100%',cursor:'pointer',whiteSpace:'nowrap'}}>
                          {(first.shift_code||first.shift_name||'SH').slice(0,5)}
                        </button>
                        :holiday?<span style={{fontSize:9.5,fontWeight:700,color:'var(--violet)'}} title={holiday}>H</span>
                        :<button type="button" onClick={()=>{setErr('');setAssignDays(1);setAssignCtx({employeeId:emp.id,employeeName:emp.display_name,date:d.date})}} title={`Assign shift on ${d.date}`} style={{border:0,background:'transparent',color:'var(--faint)',width:'100%',minHeight:24,cursor:'pointer',fontSize:11}}>+</button>}
                    </td>;
                  })}
                  <td className="away-summary-col">
                    {empRosters.length>0?<>
                      <strong className="mono">{empRosters.length}</strong>
                      <small className="mono">{pubCount}P · {draftCount}D</small>
                    </>:<span className="muted mono">0</span>}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
      <div className="note">Dashed amber cards/chips are <strong>Draft</strong>; solid teal cards/chips are <strong>Published</strong>. Click any shift to view revision history or click <strong>+</strong> to assign.</div>
    </Panel>

    <Dialog open={!!assignCtx} onClose={()=>setAssignCtx(null)} title={`Assign shift · ${assignCtx?.employeeName||''}`} sub={`Starting ${assignCtx?.date||''}. Validated for leave, overlap, minimum rest, and closing locks.`} footer={<>
      <button type="button" className="button" onClick={()=>setAssignCtx(null)}>Cancel</button>
      <button className="button primary" form="assign-shift-form" disabled={busy||!activeMasters.length}>{busy?'Assigning…':'Assign shift'}</button>
    </>}>
      <form id="assign-shift-form" onSubmit={assignShift}>
        <div className="form-section">
          <h4>Shift template &amp; publish state</h4>
          <label>Active shift master
            <select name="shiftMasterId" required defaultValue={activeMasters[0]?.id||''}>
              {activeMasters.length===0&&<option value="">No active shift masters</option>}
              {activeMasters.map(m=><option key={m.id} value={m.id}>{m.code} v{m.version} · {m.name} ({m.start_time}–{m.end_time}{m.overnight?' +1d':''})</option>)}
            </select>
          </label>
          <label>Initial state
            <select name="status" defaultValue="Draft">
              <option value="Draft">Draft (review before publishing)</option>
              <option value="Published">Published immediately</option>
            </select>
          </label>
        </div>
        <div className="form-section">
          <h4>Duration &amp; quick presets</h4>
          <div className="inline-actions" style={{marginBottom:6}}>
            {([[1,'1 day'],[3,'3 days'],[5,'5 days (Mon–Fri)'],[6,'6 days']] as const).map(([n,lbl])=>
              <button key={n} type="button" className={`button sm ${assignDays===n?'primary':''}`} onClick={()=>setAssignDays(n)}>{lbl}</button>
            )}
          </div>
          <label>Consecutive days (1–7)
            <input type="number" name="repeatDays" min={1} max={7} value={assignDays} onChange={e=>setAssignDays(Math.max(1,Math.min(7,Number(e.target.value)||1)))}/>
          </label>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={bulkOpen} onClose={()=>setBulkOpen(false)} title={viewMode==='month'?`Fill monthly roster · ${monthLabel}`:'Bulk fill open shifts'} sub={`Assign a shift master to open slots across ${filteredEmployees.length} filtered team member(s) for ${viewMode==='month'?monthLabel:`week of ${from}`}. Existing shifts, holidays, and approved leave are skipped automatically.`} footer={<>
      <button type="button" className="button" onClick={()=>setBulkOpen(false)}>Cancel</button>
      <button className="button primary" form="bulk-fill-form" disabled={busy||!activeMasters.length}>{busy?'Filling…':'Fill open slots'}</button>
    </>}>
      <form id="bulk-fill-form" onSubmit={bulkFillPeriod}>
        <div className="form-section">
          <h4>Shift template &amp; schedule pattern</h4>
          <label>Primary shift master{viewMode==='month'?' (Week 1, 3, 5)':''}
            <select name="shiftMasterId" required defaultValue={activeMasters[0]?.id||''}>
              {activeMasters.map(m=><option key={m.id} value={m.id}>{m.code} v{m.version} · {m.name} ({m.start_time}–{m.end_time})</option>)}
            </select>
          </label>
          {viewMode==='month'&&activeMasters.length>1&&<label>Optional alternating shift (Week 2, 4 — leave blank for fixed shift)
            <select name="rotateMasterId" defaultValue="">
              <option value="">No rotation — same shift all month</option>
              {activeMasters.map(m=><option key={m.id} value={m.id}>{m.code} v{m.version} · {m.name} ({m.start_time}–{m.end_time})</option>)}
            </select>
          </label>}
          <div className="sub-grid-2">
            <label>Working days pattern
              <select name="daySpan" defaultValue="mon_fri">
                <option value="mon_fri">Mon – Fri (5 days/week)</option>
                <option value="mon_sat">Mon – Sat (6 days/week)</option>
                <option value="all">All calendar days (7 days/week)</option>
              </select>
            </label>
            <label>Initial state
              <select name="status" defaultValue="Draft">
                <option value="Draft">Draft (review first)</option>
                <option value="Published">Published immediately</option>
              </select>
            </label>
          </div>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={copyOpen} onClose={()=>setCopyOpen(false)} title={viewMode==='month'?'Copy monthly schedule':'Copy week schedule'} sub={viewMode==='month'?`Copy shifts from ${monthLabel} into another month. Conflicts, holidays, and approved leave are safely skipped.`:`Copy shifts from the week of ${from} into a target week. Conflicts and leave days are safely skipped.`} footer={<>
      <button type="button" className="button" onClick={()=>setCopyOpen(false)}>Cancel</button>
      <button className="button primary" form="copy-week-form" disabled={busy}>{busy?'Copying…':'Copy shifts'}</button>
    </>}>
      <form id="copy-week-form" onSubmit={copySchedule}>
        <div className="form-section">
          <h4>{viewMode==='month'?'Target month & publish state':'Target week & publish state'}</h4>
          {viewMode==='month'
            ?<label>Target month<input type="month" name="targetMonth" required defaultValue={nextMonthValue}/></label>
            :<label>Target week start (Monday)<input type="date" name="targetWeekStart" required defaultValue={ymd(addDays(weekStart,7))}/></label>}
          <label>Status for copied shifts<select name="status" defaultValue="Draft"><option value="Draft">Draft</option><option value="Published">Published</option></select></label>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={exportOpen} onClose={()=>setExportOpen(false)} title="Export Shift Roster (Filtered Date Range)" sub="Export scheduled shifts, approved leave, holidays, and daily coverage for any date range up to 62 days with your current Site, Department, and Search filters applied." footer={<>
      <button type="button" className="button" onClick={()=>setExportOpen(false)}>Cancel</button>
      <button type="button" className="button" disabled={!!exportBusy||!exportFrom||!exportTo} onClick={()=>void downloadRosterExport('csv',exportFrom,exportTo)}><Download size={13}/>{exportBusy==='csv'?'Exporting…':'Download CSV'}</button>
      <button type="button" className="button primary" disabled={!!exportBusy||!exportFrom||!exportTo} onClick={()=>void downloadRosterExport('xls',exportFrom,exportTo)}><FileSpreadsheet size={13}/>{exportBusy==='xls'?'Exporting…':'Download Excel (.xls)'}</button>
    </>}>
      <div className="form-section">
        <h4>Date range (max 62 days)</h4>
        <div className="sub-grid-2">
          <label>From date<input type="date" value={exportFrom} onChange={e=>setExportFrom(e.target.value)} required/></label>
          <label>To date<input type="date" value={exportTo} onChange={e=>setExportTo(e.target.value)} required/></label>
        </div>
        <div className="inline-actions" style={{marginTop:6}}>
          <button type="button" className="button sm" onClick={()=>{setExportFrom(from);setExportTo(to)}}>Current view ({from} – {to})</button>
          <button type="button" className="button sm" onClick={()=>{const s=`${currentMonthKey}-01`,e=`${currentMonthKey}-${String(monthDaysCount).padStart(2,'0')}`;setExportFrom(s);setExportTo(e)}}>Full month ({monthLabel})</button>
        </div>
      </div>
      <div className="info-strip" style={{marginTop:10}}>
        <span>Active filters: <strong>{siteFilter?siteOptions.find(s=>s.id===siteFilter)?.name||'Selected site':'All sites'}</strong> · <strong>{deptFilter==='unassigned'?'Unassigned dept':deptFilter?deptOptions.find(d=>d.id===deptFilter)?.name||'Selected dept':'All departments'}</strong>{searchTerm.trim()?<> · Search: <strong>"{searchTerm.trim()}"</strong></>:null}</span>
      </div>
      {err&&<div className="alert error" role="alert" style={{marginTop:10}}>{err}</div>}
    </Dialog>

    <Dialog open={!!historyRoster} onClose={()=>setHistoryRoster(null)} title={historyRoster?`${historyRoster.shift_name||'Dated shift'} · ${historyRoster.shift_date}`:'Shift details'} sub={historyRoster?`Status: ${historyRoster.status}${historyRoster.shift_version?` · Master v${historyRoster.shift_version}`:''}`:''}>
      {historyRoster&&<>
        <dl className="kv" style={{marginBottom:14}}>
          <dt>Shift start (UTC)</dt><dd className="mono">{dateTime(historyRoster.shift_start)}</dd>
          <dt>Shift end (UTC)</dt><dd className="mono">{dateTime(historyRoster.shift_end)}</dd>
          <dt>Grace period</dt><dd className="mono">{historyRoster.grace_minutes} min</dd>
          <dt>Master code</dt><dd className="mono">{historyRoster.shift_code||'Manual dated shift'}</dd>
        </dl>
        <h4 style={{margin:'0 0 8px',fontSize:12}}>Change history</h4>
        {revisions.loading?<Loading rows={2}/>:(revisions.data||[]).length===0?<p className="muted" style={{margin:0}}>No revisions recorded since assignment.</p>:
          <ul className="timeline">{(revisions.data||[]).map(rev=><li key={rev.id}><b>{rev.actor_name||'Administrator'}</b><small>{dateTime(rev.created_at)} · {rev.reason}</small></li>)}</ul>}
      </>}
    </Dialog>

    <BulkShiftChangeModal
      open={bulkShiftOpen}
      masters={activeMasters}
      sites={siteOptions}
      departments={deptOptions}
      onClose={()=>setBulkShiftOpen(false)}
      onCommitted={async()=>{await grid.reload()}}
    />
  </>;
}

export function TeamSwapsQueue(){
  const [page,setPage]=useState(1);
  const swaps=useData(()=>api<{items:SwapItem[];total:number;totalPages:number;hasMore:boolean}>(`/team/swaps/paged?page=${page}&pageSize=25`),[page]);
  const [decision,setDecision]=useState<{swap:SwapItem;status:'Approved'|'Rejected'}|null>(null);
  const [reason,setReason]=useState('');
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  async function submitDecision(){
    if(!decision||!reason.trim())return;
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/team/swaps/${decision.swap.id}/decision`,{method:'POST',body:JSON.stringify({decision:decision.status,reason:reason.trim()})});
      setDecision(null);setReason('');
      setMsg(decision.status==='Approved'?'Shift swap approved and both rosters updated atomically.':'Shift swap rejected.');
      await swaps.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const swapTone=(s:string)=>s==='Approved'?'ok':(s==='Rejected'||s==='Declined')?'bad':s==='PendingManager'?'warn':'info';

  return <>
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Panel title="Shift swap approvals" sub="Colleague consent is required before approval. The shifts shown are the current rosters; approved swaps update them together.">
      {swaps.loading?<Loading/>:swaps.error?<ErrorState error={swaps.error} retry={swaps.reload}/>:
        <DataGrid label="Shift swaps" rows={swaps.data?.items||[]} rowKey={s=>s.id} empty="No shift swap requests." columns={[
          {id:'req',label:'Requester current shift',render:s=><><strong>{s.requester_name}</strong><small className="mono">{s.requester_date} · {shortUtcTime(s.requester_start)}–{shortUtcTime(s.requester_end)}</small></>},
          {id:'col',label:'Colleague current shift',render:s=><><strong>{s.colleague_name}</strong><small className="mono">{s.colleague_date} · {shortUtcTime(s.colleague_start)}–{shortUtcTime(s.colleague_end)}</small></>},
          {id:'reason',label:'Reason',render:s=>s.reason},
          {id:'status',label:'Status',render:s=><Pill tone={swapTone(s.status)}>{s.status==='PendingColleague'?'Awaiting colleague':s.status==='PendingManager'?'Awaiting manager':s.status}</Pill>},
          {id:'act',label:'',render:s=>s.status==='PendingManager'?<span className="inline-actions">
            <button className="button sm primary" onClick={()=>{setErr('');setReason('');setDecision({swap:s,status:'Approved'})}}><Check size={13}/>Approve</button>
            <button className="button sm danger" onClick={()=>{setErr('');setReason('');setDecision({swap:s,status:'Rejected'})}}><X size={13}/>Reject</button>
          </span>:<span className="muted">{s.decision_reason||'—'}</span>}
        ]}/>}
      {swaps.data&&<div className="inline-actions"><button className="button sm" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page} of {Math.max(1,swaps.data.totalPages)} · {swaps.data.total} requests</span><button className="button sm" disabled={!swaps.data.hasMore} onClick={()=>setPage(page+1)}>Next</button></div>}
    </Panel>

    <Dialog open={!!decision} onClose={()=>setDecision(null)} title={`${decision?.status==='Approved'?'Approve':'Reject'} shift swap`} sub={decision?`${decision.swap.requester_name} (${decision.swap.requester_date}) ⇄ ${decision.swap.colleague_name} (${decision.swap.colleague_date})`:''} footer={<>
      <button className="button" onClick={()=>setDecision(null)}>Cancel</button>
      <button className={`button ${decision?.status==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void submitDecision()}>{busy?'Saving…':decision?.status==='Approved'?'Approve & swap both':'Reject swap'}</button>
    </>}>
      <label>Decision reason (required)<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={500} placeholder="Approved for team coverage"/></label>
      {err&&<div className="alert error" role="alert">{err}</div>}
    </Dialog>
  </>;
}

type SelfRosterRow={id:string;shift_date:string;shift_start:string;shift_end:string;capture_start:string;swap_eligible:boolean;status:string;shift_code:string|null;shift_name:string|null;start_time:string|null;end_time:string|null};
type ColleagueRosterRow={id:string;employee_id:string;display_name:string;shift_date:string;shift_start:string;shift_end:string;capture_start:string;swap_eligible:boolean;shift_code:string|null;shift_name:string|null};
type SelfRosterResponse={mine:SelfRosterRow[];colleagues:ColleagueRosterRow[]};

export function MyRosterAndSwaps(){
  const data=useData(()=>api<SelfRosterResponse>('/self/published-rosters'),[]);
  const swaps=useData(()=>api<SwapItem[]>('/self/swaps'),[]);
  const [open,setOpen]=useState(false);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const eligibleMine=(data.data?.mine||[]).filter(r=>r.swap_eligible&&Date.parse(r.capture_start)>Date.now());
  const eligibleColleagues=(data.data?.colleagues||[]).filter(r=>r.swap_eligible&&Date.parse(r.capture_start)>Date.now());

  async function requestSwap(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      await api('/self/swaps',{method:'POST',body:JSON.stringify({
        requesterRosterId:String(fd.get('myRosterId')),
        colleagueRosterId:String(fd.get('colleagueRosterId')),
        reason:String(fd.get('reason')||'').trim()
      })});
      setOpen(false);
      setMsg('Shift swap requested. Your colleague must consent before your manager can approve.');
      await swaps.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function respond(id:string,decision:'Accept'|'Decline'){
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/self/swaps/${id}/colleague`,{method:'POST',body:JSON.stringify({decision})});
      setMsg(decision==='Accept'?'Consent recorded. The swap is now awaiting manager approval.':'Swap request declined.');
      await swaps.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const swapTone=(s:string)=>s==='Approved'?'ok':(s==='Rejected'||s==='Declined')?'bad':s==='PendingManager'?'info':'warn';

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Panel
      title="My published roster (next 30 days)"
      sub="Only published shifts appear here. Request a shift swap with a colleague on a future published shift."
      actions={<button className="button primary sm" disabled={!(eligibleMine.length&&eligibleColleagues.length)} onClick={()=>{setErr('');setOpen(true)}}><ArrowLeftRight size={14}/>Request shift swap</button>}
    >
      {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:
        <DataGrid label="Published shifts" rows={data.data?.mine||[]} rowKey={r=>r.id} empty="No published shifts scheduled in the next 30 days." columns={[
          {id:'date',label:'Shift date',render:r=><strong className="mono">{r.shift_date}</strong>},
          {id:'shift',label:'Shift',render:r=><>{r.shift_name||'Dated shift'}{r.shift_code?<small className="mono">{r.shift_code}</small>:null}</>},
          {id:'window',label:'Timing',render:r=><span className="mono">{r.start_time&&r.end_time?`${r.start_time} – ${r.end_time}`:`${shortUtcTime(r.shift_start)} – ${shortUtcTime(r.shift_end)}`}</span>},
          {id:'status',label:'State',render:r=><Pill tone="ok">{r.status}</Pill>}
        ]}/>}
    </Panel>

    <Panel title="Shift swap requests" sub="Accept or decline requests and track manager approval. Shifts shown are the current rosters, including any approved changes.">
      {swaps.loading?<Loading/>:swaps.error?<ErrorState error={swaps.error} retry={swaps.reload}/>:
        <DataGrid label="My shift swaps" rows={swaps.data||[]} rowKey={s=>s.id} empty="No shift swap requests yet." columns={[
          {id:'mine',label:'Requester current shift',render:s=><><strong>{s.requester_name}</strong><small className="mono">{s.requester_date} · {shortUtcTime(s.requester_start)}–{shortUtcTime(s.requester_end)}</small></>},
          {id:'other',label:'Colleague current shift',render:s=><><strong>{s.colleague_name}</strong><small className="mono">{s.colleague_date} · {shortUtcTime(s.colleague_start)}–{shortUtcTime(s.colleague_end)}</small></>},
          {id:'reason',label:'Reason',render:s=>s.reason},
          {id:'status',label:'Status',render:s=><Pill tone={swapTone(s.status)}>{s.status==='PendingColleague'?'Awaiting colleague consent':s.status==='PendingManager'?'Awaiting manager':s.status}</Pill>},
          {id:'action',label:'',render:s=>s.status==='PendingColleague'&&s.role==='colleague'?<span className="inline-actions">
            <button className="button sm primary" disabled={busy} onClick={()=>void respond(s.id,'Accept')}><Check size={13}/>Consent</button>
            <button className="button sm danger" disabled={busy} onClick={()=>void respond(s.id,'Decline')}><X size={13}/>Decline</button>
          </span>:<span className="muted">{s.decision_reason||'—'}</span>}
        ]}/>}
    </Panel>

    <Dialog open={open} onClose={()=>setOpen(false)} title="Request shift swap" sub="Both your colleague’s consent and your manager’s approval are required before shifts are swapped.">
      <form id="self-swap-form" onSubmit={requestSwap}>
        <label>Your published shift
          <select name="myRosterId" required>
            {eligibleMine.map(r=><option key={r.id} value={r.id}>{r.shift_date} · {r.shift_name||'Shift'} ({r.start_time||shortUtcTime(r.shift_start)}–{r.end_time||shortUtcTime(r.shift_end)})</option>)}
          </select>
        </label>
        <label>Colleague’s published shift
          <select name="colleagueRosterId" required>
            {eligibleColleagues.map(c=><option key={c.id} value={c.id}>{c.display_name} · {c.shift_date} · {c.shift_name||'Shift'} ({shortUtcTime(c.shift_start)}–{shortUtcTime(c.shift_end)})</option>)}
          </select>
        </label>
        <label>Reason<textarea name="reason" required maxLength={400} placeholder="Personal appointment — swapping shifts for coverage"/></label>
        {err&&<div className="alert error" role="alert"><ShieldAlert size={14}/> {err}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button className="button primary" form="self-swap-form" disabled={busy}>{busy?'Submitting…':'Send swap request'}</button>
      </div>
    </Dialog>
  </div>;
}

type RotationRule={
  id:string;name:string;cadence_days:number;status:string;created_at:string;created_by_name:string|null;
  shiftSequence:Array<{id:string;code:string;name:string;start_time:string;end_time:string;status:string}>;
};

function ShiftRotationsPanel({scope,canManageRules}:{scope:'team'|'company';canManageRules:boolean}){
  const rules=useData(()=>api<RotationRule[]>('/shifts/rotations'),[]);
  const masters=useData(()=>api<ShiftMaster[]>('/shifts/masters'),[]);
  const todayStr=ymd(new Date());
  const nextMonthEnd=ymd(addDays(new Date(),29));
  const teamGrid=useData(()=>api<TeamGridData>(`/rosters/team-grid?from=${todayStr}&to=${ymd(addDays(new Date(),6))}&scope=${scope}`),[scope]);
  const activeMasters=(masters.data||[]).filter(m=>m.status==='Active');
  const employees=teamGrid.data?.employees||[];

  const [createOpen,setCreateOpen]=useState(false);
  const [seqIds,setSeqIds]=useState<string[]>([]);
  const [applyRule,setApplyRule]=useState<RotationRule|null>(null);
  const [selectedEmps,setSelectedEmps]=useState<string[]>([]);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  function openCreate(){
    setErr('');
    setSeqIds(activeMasters.length>=2?[activeMasters[0].id,activeMasters[1].id]:activeMasters.map(m=>m.id));
    setCreateOpen(true);
  }

  function openApply(rule:RotationRule){
    setErr('');
    setApplyRule(rule);
    setSelectedEmps(employees.map(e=>e.id));
  }

  async function createRule(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      if(seqIds.length<2)throw new Error('Add at least 2 active shifts to the rotation sequence.');
      await api('/shifts/rotations',{method:'POST',body:JSON.stringify({
        name:String(fd.get('name')||'').trim(),
        cadenceDays:Number(fd.get('cadenceDays')||7),
        shiftMasterIds:seqIds,
      })});
      setCreateOpen(false);
      setMsg('Auto shift rotation rule created.');
      await rules.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function toggleRule(r:RotationRule){
    setErr('');setMsg('');
    try{
      await api(`/shifts/rotations/${r.id}`,{method:'PATCH',body:JSON.stringify({status:r.status==='Active'?'Inactive':'Active'})});
      await rules.reload();
    }catch(x){setErr((x as Error).message)}
  }

  async function runApply(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!applyRule)return;
    setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      if(!selectedEmps.length)throw new Error('Select at least one employee.');
      const res=await api<{assigned:number;skipped:number;conflicts:{date:string;reason:string}[]}>('/rosters/apply-rotation',{
        method:'POST',
        body:JSON.stringify({
          ruleId:applyRule.id,
          employeeIds:selectedEmps,
          from:String(fd.get('from')||todayStr),
          to:String(fd.get('to')||nextMonthEnd),
          workDaysPattern:String(fd.get('workDaysPattern')||'mon_fri'),
          staggerEmployees:fd.has('staggerEmployees'),
          status:String(fd.get('status')||'Draft'),
        }),
      });
      setApplyRule(null);
      setMsg(`Applied "${applyRule.name}": assigned ${res.assigned} shift(s)${res.skipped?`, skipped ${res.skipped} slot(s) due to existing shifts, approved leave, rest-gap (<10h), or closing locks`:''}.`);
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const ruleList=rules.data||[];
  const activeCount=ruleList.filter(r=>r.status==='Active').length;

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Kpis items={[
      {label:'Active rotation rules',value:activeCount,sub:`${ruleList.length} total configured`,tone:'info',icon:Repeat},
      {label:'Active shift masters',value:activeMasters.length,sub:'Available for sequencing',tone:'ok',icon:CalendarDays},
      {label:'Employees in scope',value:employees.length,sub:scope==='team'?'Direct team members':'Company active staff',tone:'accent',icon:Users},
      {label:'Safety guardrails',value:'10h+ Rest',sub:'Auto-skips leave & locks',tone:'violet',icon:ShieldAlert},
    ]}/>

    <Panel
      title="Automated shift rotation rules"
      sub="Define repeating shift sequences (e.g., Morning → Evening → Night every 7 days) and apply them across teams while automatically honoring holidays, approved leaves, and minimum rest gaps."
      actions={canManageRules&&<button className="button sm primary" disabled={activeMasters.length<2} onClick={openCreate}><Plus size={14}/>New rotation rule</button>}
    >
      {activeMasters.length<2&&canManageRules&&<div className="note" style={{marginBottom:12}}>Create at least 2 active Shift Masters before configuring an auto-rotation rule.</div>}
      {rules.loading?<Loading/>:rules.error?<ErrorState error={rules.error} retry={rules.reload}/>:
        <DataGrid label="Shift rotation rules" rows={ruleList} rowKey={r=>r.id} empty="No auto shift rotation rules configured yet." columns={[
          {id:'name',label:'Rule name',render:r=><><strong>{r.name}</strong><small className="muted">By {r.created_by_name||'Admin'}</small></>},
          {id:'seq',label:'Shift sequence',render:r=><span style={{display:'flex',flexWrap:'wrap',gap:6,alignItems:'center'}}>
            {r.shiftSequence.map((s,idx)=><span key={`${s.id}-${idx}`} style={{display:'inline-flex',alignItems:'center',gap:4}}>
              <Pill tone="info">{s.code}</Pill>
              {idx<r.shiftSequence.length-1&&<span className="muted">→</span>}
            </span>)}
          </span>},
          {id:'cadence',label:'Rotation cadence',render:r=><span className="mono">Every {r.cadence_days} day(s)</span>},
          {id:'status',label:'Status',render:r=><Pill tone={r.status==='Active'?'ok':'neutral'}>{r.status}</Pill>},
          {id:'act',label:'Actions',render:r=><span className="inline-actions">
            {r.status==='Active'&&<button className="button sm primary" disabled={!employees.length} onClick={()=>openApply(r)}><Play size={12}/>Apply to roster</button>}
            {canManageRules&&<button className="button sm" onClick={()=>void toggleRule(r)}>{r.status==='Active'?'Deactivate':'Activate'}</button>}
          </span>},
        ]}/>}
    </Panel>

    <Dialog open={createOpen} onClose={()=>setCreateOpen(false)} title="Create auto shift rotation rule" sub="Choose the shift sequence and how many days each cycle lasts before advancing to the next shift." footer={<>
      <button type="button" className="button" onClick={()=>setCreateOpen(false)}>Cancel</button>
      <button className="button primary" form="create-rotation-form" disabled={busy||seqIds.length<2}>{busy?'Saving…':'Create rule'}</button>
    </>}>
      <form id="create-rotation-form" onSubmit={createRule}>
        <div className="form-section">
          <div className="sub-grid-2">
            <label>Rule name<input name="name" required maxLength={120} placeholder="Weekly 3-Shift Plant Rotation"/></label>
            <label>Rotate every (days)<input type="number" name="cadenceDays" min={1} max={31} defaultValue={7} required/></label>
          </div>
        </div>
        <div className="form-section">
          <h4>Shift cycle sequence (min 2)</h4>
          <div className="stack" style={{gap:8}}>
            {seqIds.map((sid,idx)=><div key={idx} style={{display:'flex',gap:8,alignItems:'center'}}>
              <span className="mono muted" style={{width:56,fontSize:12}}>Cycle {idx+1}</span>
              <select value={sid} onChange={e=>setSeqIds(prev=>prev.map((v,i)=>i===idx?e.target.value:v))} style={{flex:1}}>
                {activeMasters.map(m=><option key={m.id} value={m.id}>{m.code} · {m.name} ({m.start_time}–{m.end_time})</option>)}
              </select>
              {seqIds.length>2&&<button type="button" className="button sm" onClick={()=>setSeqIds(prev=>prev.filter((_,i)=>i!==idx))} aria-label="Remove step"><X size={13}/></button>}
            </div>)}
            {seqIds.length<8&&activeMasters.length>0&&<button type="button" className="button sm" style={{alignSelf:'flex-start'}} onClick={()=>setSeqIds(prev=>[...prev,activeMasters[prev.length%activeMasters.length].id])}><Plus size={13}/>Add shift cycle</button>}
          </div>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog wide open={!!applyRule} onClose={()=>setApplyRule(null)} title={applyRule?`Apply rotation · ${applyRule.name}`:'Apply shift rotation'} sub="Generates draft or published shifts across the chosen date range. Holidays, approved leaves, overlaps, and rest-gap violations are skipped automatically." footer={<>
      <button type="button" className="button" onClick={()=>setApplyRule(null)}>Cancel</button>
      <button className="button primary" form="apply-rotation-form" disabled={busy||!selectedEmps.length}>{busy?'Generating…':`Generate for ${selectedEmps.length} employee(s)`}</button>
    </>}>
      <form id="apply-rotation-form" onSubmit={runApply}>
        <div className="form-section">
          <h4>Date range &amp; pattern</h4>
          <div className="sub-grid-2">
            <label>From date<input type="date" name="from" required defaultValue={todayStr}/></label>
            <label>To date (max 62 days)<input type="date" name="to" required defaultValue={nextMonthEnd}/></label>
          </div>
          <div className="sub-grid-2">
            <label>Working days
              <select name="workDaysPattern" defaultValue="mon_fri">
                <option value="mon_fri">Mon – Fri (5 days/week)</option>
                <option value="mon_sat">Mon – Sat (6 days/week)</option>
                <option value="all">All calendar days (7 days/week)</option>
              </select>
            </label>
            <label>Initial roster status
              <select name="status" defaultValue="Draft">
                <option value="Draft">Draft (review before publish)</option>
                <option value="Published">Published immediately</option>
              </select>
            </label>
          </div>
          <label className="chk-inline"><input type="checkbox" name="staggerEmployees"/>Stagger starting cycle per employee (distributes team evenly across all shifts)</label>
        </div>
        <div className="form-section">
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <h4 style={{margin:0}}>Target employees ({selectedEmps.length}/{employees.length})</h4>
            <span className="inline-actions">
              <button type="button" className="button sm" onClick={()=>setSelectedEmps(employees.map(e=>e.id))}>Select all</button>
              <button type="button" className="button sm" onClick={()=>setSelectedEmps([])}>Clear</button>
            </span>
          </div>
          <div style={{maxHeight:180,overflowY:'auto',border:'1px solid var(--line)',borderRadius:8,padding:8,display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(200px,1fr))',gap:6}}>
            {employees.map(emp=>{
              const checked=selectedEmps.includes(emp.id);
              return <label key={emp.id} className="chk-inline" style={{margin:0,fontSize:12}}>
                <input type="checkbox" checked={checked} onChange={e=>setSelectedEmps(prev=>e.target.checked?[...prev,emp.id]:prev.filter(id=>id!==emp.id))}/>
                <span>{emp.display_name} <small className="mono muted">({emp.employee_number})</small></span>
              </label>;
            })}
          </div>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>
  </div>;
}

type OvertimeRow={
  id:string;employee_id:string;employee_number:string;display_name:string;work_date:string;
  recorded_ot_minutes:number;approved_ot_minutes:number;multiplier:number;status:'Pending'|'Approved'|'Rejected';
  reason:string|null;reviewer_name:string|null;review_note:string|null;reviewed_at:string|null;created_at:string;
};

function OvertimeApprovalsPanel({scope,canDecide}:{scope:'team'|'company';canDecide:boolean}){
  const [statusFilter,setStatusFilter]=useState('');
  const list=useData(()=>api<OvertimeRow[]>(`/overtime/approvals?scope=${scope}${statusFilter?`&status=${statusFilter}`:''}`),[scope,statusFilter]);
  const todayStr=ymd(new Date());
  const teamGrid=useData(()=>api<TeamGridData>(`/rosters/team-grid?from=${todayStr}&to=${todayStr}&scope=${scope}`),[scope]);
  const employees=teamGrid.data?.employees||[];

  const [newOpen,setNewOpen]=useState(false);
  const [decideRow,setDecideRow]=useState<{row:OvertimeRow;decision:'Approved'|'Rejected'}|null>(null);
  const [approvedMins,setApprovedMins]=useState('');
  const [mult,setMult]=useState('1.5');
  const [reviewNote,setReviewNote]=useState('');
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  const rows=list.data||[];
  const pendingCount=rows.filter(r=>r.status==='Pending').length;
  const approvedMinsTotal=rows.filter(r=>r.status==='Approved').reduce((a,b)=>a+b.approved_ot_minutes,0);
  const recordedMinsTotal=rows.reduce((a,b)=>a+b.recorded_ot_minutes,0);
  const rejectedCount=rows.filter(r=>r.status==='Rejected').length;
  const fmtOt=(m:number)=>`${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`;

  async function submitOt(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    const fd=new FormData(e.currentTarget);
    try{
      await api('/overtime/approvals',{method:'POST',body:JSON.stringify({
        employeeId:String(fd.get('employeeId')||'')||undefined,
        workDate:String(fd.get('workDate')),
        recordedOtMinutes:Number(fd.get('recordedOtMinutes')||60),
        multiplier:fd.get('multiplier')?Number(fd.get('multiplier')):undefined,
        reason:String(fd.get('reason')||'').trim(),
      })});
      setNewOpen(false);
      setMsg('Overtime request logged and queued for approval.');
      await list.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitDecision(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!decideRow)return;
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/overtime/approvals/${decideRow.row.id}/decision`,{method:'POST',body:JSON.stringify({
        decision:decideRow.decision,
        approvedOtMinutes:decideRow.decision==='Approved'?Number(approvedMins||decideRow.row.recorded_ot_minutes):0,
        multiplier:Number(mult||decideRow.row.multiplier),
        reviewNote:reviewNote.trim(),
      })});
      setDecideRow(null);
      setMsg(decideRow.decision==='Approved'?'Overtime approved and synced with Monthly Pay Runs.':'Overtime request rejected.');
      await list.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const otTone=(s:string)=>s==='Approved'?'ok':s==='Rejected'?'bad':'warn';

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Kpis items={[
      {label:'Pending OT approvals',value:pendingCount,sub:'Awaiting review',tone:pendingCount?'warn':'neutral',icon:Clock},
      {label:'Approved overtime',value:fmtOt(approvedMinsTotal),sub:'Synced into payroll runs',tone:'ok',icon:CheckCircle2},
      {label:'Recorded overtime',value:fmtOt(recordedMinsTotal),sub:`${rows.length} entry(ies) in view`,tone:'info',icon:History},
      {label:'Rejected requests',value:rejectedCount,sub:'Excluded from payout',tone:rejectedCount?'bad':'neutral',icon:X},
    ]}/>

    <Panel
      title="Overtime approval queue"
      sub="Review extra hours worked beyond shift thresholds. Approved overtime minutes flow automatically into monthly pay run calculations."
      actions={<span className="inline-actions">
        <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} aria-label="Filter overtime by status" style={{fontSize:12,padding:'5px 8px',borderRadius:8,border:'1px solid var(--line)'}}>
          <option value="">All statuses</option>
          <option value="Pending">Pending</option>
          <option value="Approved">Approved</option>
          <option value="Rejected">Rejected</option>
        </select>
        <button className="button sm primary" onClick={()=>{setErr('');setNewOpen(true)}}><Plus size={14}/>Log overtime</button>
      </span>}
    >
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:
        <DataGrid label="Overtime approvals" rows={rows} rowKey={r=>r.id} empty="No overtime requests recorded." columns={[
          {id:'emp',label:'Employee',render:r=><><strong>{r.display_name}</strong><small className="mono">{r.employee_number}</small></>},
          {id:'date',label:'Work date',render:r=><strong className="mono">{r.work_date}</strong>},
          {id:'rec',label:'Recorded / Approved',render:r=><span className="mono">{fmtOt(r.recorded_ot_minutes)} / <strong>{r.status==='Approved'?fmtOt(r.approved_ot_minutes):'—'}</strong></span>},
          {id:'mult',label:'Rate',render:r=><span className="mono">{r.multiplier.toFixed(1)}×</span>},
          {id:'reason',label:'Reason',render:r=>r.reason||'—'},
          {id:'status',label:'Status',render:r=><Pill tone={otTone(r.status)}>{r.status}</Pill>},
          {id:'act',label:'Actions',render:r=>r.status==='Pending'&&canDecide?<span className="inline-actions">
            <button className="button sm primary" onClick={()=>{setErr('');setApprovedMins(String(r.recorded_ot_minutes));setMult(String(r.multiplier));setReviewNote('Verified extra hours for project delivery');setDecideRow({row:r,decision:'Approved'})}}><Check size={13}/>Approve</button>
            <button className="button sm danger" onClick={()=>{setErr('');setApprovedMins('0');setMult(String(r.multiplier));setReviewNote('');setDecideRow({row:r,decision:'Rejected'})}}><X size={13}/>Reject</button>
          </span>:<span className="muted" style={{fontSize:12}}>{r.reviewer_name?`${r.reviewer_name}: ${r.review_note||''}`:'—'}</span>},
        ]}/>}
    </Panel>

    <Dialog open={newOpen} onClose={()=>setNewOpen(false)} title="Log overtime request" sub="Submit extra hours worked for approval. Approved minutes are paid automatically in the monthly pay run." footer={<>
      <button type="button" className="button" onClick={()=>setNewOpen(false)}>Cancel</button>
      <button className="button primary" form="log-ot-form" disabled={busy}>{busy?'Submitting…':'Submit overtime'}</button>
    </>}>
      <form id="log-ot-form" onSubmit={submitOt}>
        <div className="form-section">
          {employees.length>0&&<label>Employee
            <select name="employeeId" defaultValue={employees[0]?.id||''}>
              {employees.map(emp=><option key={emp.id} value={emp.id}>{emp.display_name} ({emp.employee_number})</option>)}
            </select>
          </label>}
          <div className="sub-grid-3">
            <label>Work date<input type="date" name="workDate" required defaultValue={todayStr}/></label>
            <label>Overtime (minutes)<input type="number" name="recordedOtMinutes" min={15} max={720} step={15} defaultValue={120} required/></label>
            <label>OT multiplier
              <select name="multiplier" defaultValue="">
                <option value="">Company policy default</option>
                <option value="1">1.0× (Straight)</option>
                <option value="1.5">1.5× (Standard OT)</option>
                <option value="2">2.0× (Holiday / Double OT)</option>
              </select>
            </label>
          </div>
          <label>Reason / work summary<textarea name="reason" required minLength={3} maxLength={400} placeholder="Release deployment and production support after shift end"/></label>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={!!decideRow} onClose={()=>setDecideRow(null)} title={decideRow?`${decideRow.decision==='Approved'?'Approve':'Reject'} overtime · ${decideRow.row.display_name}`:'Overtime decision'} sub={decideRow?`${decideRow.row.work_date} · Recorded ${fmtOt(decideRow.row.recorded_ot_minutes)}`:''} footer={<>
      <button type="button" className="button" onClick={()=>setDecideRow(null)}>Cancel</button>
      <button className={`button ${decideRow?.decision==='Approved'?'primary':'danger'}`} form="decide-ot-form" disabled={busy||reviewNote.trim().length<2}>{busy?'Saving…':decideRow?.decision==='Approved'?'Approve for payroll':'Reject overtime'}</button>
    </>}>
      <form id="decide-ot-form" onSubmit={submitDecision}>
        {decideRow?.decision==='Approved'&&<div className="sub-grid-2">
          <label>Approved OT minutes (max {decideRow.row.recorded_ot_minutes})
            <input type="number" min={15} max={decideRow.row.recorded_ot_minutes} value={approvedMins} onChange={e=>setApprovedMins(e.target.value)} required/>
          </label>
          <label>Pay multiplier
            <select value={mult} onChange={e=>setMult(e.target.value)}>
              <option value="1">1.0×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2.0×</option>
            </select>
          </label>
        </div>}
        <label>Review note (required)
          <textarea value={reviewNote} onChange={e=>setReviewNote(e.target.value)} required minLength={2} maxLength={400} placeholder="Verified against punch records and shift logs"/>
        </label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>
  </div>;
}
