import {Banknote,CalendarDays,CalendarPlus,CalendarRange,Clock3,ListChecks,Play,Plus,RotateCcw,Search,SlidersHorizontal,Sparkles,Trash2} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../api';
import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';
import {ExportMenu} from '../components/ExportMenu';
import {Dialog,ErrorState,Kpis,Loading,Pager,Panel,Pill,statusTone,Tabs,useData} from '../components/ui';
import {WhoIsAwayCalendar} from '../components/WhoIsAwayCalendar';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {shortDate} from '../lib/time';
import {LeaveAccrualPanel} from './LeaveAccrualPanel';
import {LeaveBalances} from './LeaveBalances';
import {CompOffPanel,EncashmentPanel} from './LeaveExtras';
import {OptionalHolidays} from './OptionalHolidays';

type Employee={id:string;display_name:string;employee_number:string};
type Calendar={weeklyOffDays:number[]|null;holidays:{id:string;holiday_date:string;name:string}[]};
type Request={id:string;display_name:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;leave_type:string|null};
export type LeaveType={
  id:string;code:string;name:string;paid:number;tracks_balance:number;
  annual_entitlement:number|null;accrual:string;carry_forward_max:number|null;status:string;
  prorate_mid_period?:number;min_service_days?:number;expiry_months?:number|null;
  encashable?:number;encashment_max?:number|null;
};

const weekdays=[
  {i:0,short:'Sun',full:'Sunday'},
  {i:1,short:'Mon',full:'Monday'},
  {i:2,short:'Tue',full:'Tuesday'},
  {i:3,short:'Wed',full:'Wednesday'},
  {i:4,short:'Thu',full:'Thursday'},
  {i:5,short:'Fri',full:'Friday'},
  {i:6,short:'Sat',full:'Saturday'}
];

type MainTab='requests'|'away'|'types'|'balances'|'accrual'|'calendar';
export const useLeaveTypes=()=>useData(()=>api<LeaveType[]>('/leave/types'),[]);

function normalizeTab(raw?:string):{main:MainTab;sub?:'leave'|'compoff'|'encashment';calSub?:'calendar'|'holidays'}{
  if(raw==='compoff')return {main:'requests',sub:'compoff'};
  if(raw==='encashment')return {main:'requests',sub:'encashment'};
  if(raw==='holidays')return {main:'calendar',calSub:'holidays'};
  if(raw==='away'||raw==='types'||raw==='balances'||raw==='accrual'||raw==='calendar')return {main:raw};
  return {main:'requests',sub:'leave'};
}

export function Leave({employees,initialTab='requests',requestOnOpen=false}:{employees:Employee[];initialTab?:string;requestOnOpen?:boolean}){
  const {workspace,can}=useApp();
  const norm=normalizeTab(initialTab);
  const [reqSub,setReqSub]=useState<'leave'|'compoff'|'encashment'>(norm.sub||'leave');
  useEffect(()=>{
    if(norm.sub)setReqSub(norm.sub);
  },[norm.sub]);

  const reqs=useData(()=>api<Request[]>('/leave/requests'),[]);
  const types=useLeaveTypes();
  const cal=useData(()=>api<Calendar>('/leave/calendar'),[]);
  const co=useData(()=>api<{id:string;status:string}[]>('/leave/comp-off'),[]);
  const enc=useData(()=>api<{id:string;status:string}[]>('/leave/encashment'),[]);

  const todayIso=new Date().toISOString().slice(0,10);
  const in30Iso=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  const onLeaveToday=new Set((reqs.data||[]).filter(x=>x.status==='Approved'&&x.start_date<=todayIso&&x.end_date>=todayIso).map(x=>x.display_name)).size;
  const upcoming30Days=(reqs.data||[]).filter(x=>x.status==='Approved'&&x.end_date>=todayIso&&x.start_date<=in30Iso).reduce((s,x)=>s+x.leave_days,0);
  const pendingLeave=(reqs.data||[]).filter(x=>x.status==='Pending').length;
  const activePolicies=(types.data||[]).filter(t=>t.status==='Active').length;
  const accruingPolicies=(types.data||[]).filter(t=>t.status==='Active'&&t.accrual!=='none').length;
  const pendingExtras=(co.data||[]).filter(x=>x.status==='Pending').length+(enc.data||[]).filter(x=>x.status==='Pending').length;
  const holidayCount=cal.data?.holidays?.length||0;
  const nextHoliday=(cal.data?.holidays||[]).filter(h=>h.holiday_date>=todayIso).sort((a,b)=>a.holiday_date.localeCompare(b.holiday_date))[0];

  return <>
    <Kpis items={[
      {label:'On leave today',value:onLeaveToday,sub:'Approved absence today',tone:'info',icon:CalendarRange,onClick:()=>go(workspace,'leave',{section:'away'},true)},
      {label:'Pending leave',value:pendingLeave,sub:'Awaiting HR / manager',tone:pendingLeave?'warn':'ok',icon:CalendarDays,onClick:()=>{setReqSub('leave');go(workspace,'leave',undefined,true)}},
      {label:'Booked (30d)',value:`${upcoming30Days}d`,sub:'Approved leave next 30d',tone:'ok',icon:CalendarRange,onClick:()=>go(workspace,'leave',{section:'away'},true)},
      {label:'Active policies',value:activePolicies,sub:`${accruingPolicies} auto-accruing`,tone:'accent',icon:SlidersHorizontal,onClick:()=>go(workspace,'leave',{section:'types'},true)},
      {label:'Comp-off & Encash',value:pendingExtras,sub:'Pending review',tone:pendingExtras?'violet':'neutral',icon:Banknote,onClick:()=>{setReqSub('compoff');go(workspace,'leave',{section:'compoff'},true)}},
      {label:'Company holidays',value:holidayCount,sub:cal.data?.weeklyOffDays===null?'Weekly offs not set':nextHoliday?`Next: ${nextHoliday.name} (${shortDate(nextHoliday.holiday_date)})`:'Weekly offs active',tone:cal.data?.weeklyOffDays===null?'bad':'ok',icon:CalendarPlus,onClick:()=>go(workspace,'leave',{section:'calendar'},true)}
    ]}/>

    <Tabs label="Leave administration sections" value={norm.main} onChange={v=>go(workspace,'leave',v==='requests'?undefined:{section:v},true)} items={[
      {id:'requests',label:`Requests (${pendingLeave+pendingExtras})`,icon:ListChecks},
      {id:'away',label:'Who’s Away',icon:CalendarRange},
      {id:'types',label:'Leave Policies',icon:SlidersHorizontal},
      {id:'balances',label:'Employee Balances',icon:CalendarDays},
      {id:'accrual',label:'Accrual & Year-End',icon:RotateCcw},
      {id:'calendar',label:'Holidays & Weekly Offs',icon:CalendarPlus}
    ]}/>

    {norm.main==='requests'&&<div className="stack">
      <div className="sub-pills" role="tablist" aria-label="Request categories">
        <button type="button" role="tab" aria-selected={reqSub==='leave'} className={`sub-pill ${reqSub==='leave'?'active':''}`} onClick={()=>setReqSub('leave')}>
          <CalendarDays size={14}/>Leave Requests <span>{pendingLeave}</span>
        </button>
        <button type="button" role="tab" aria-selected={reqSub==='compoff'} className={`sub-pill ${reqSub==='compoff'?'active':''}`} onClick={()=>setReqSub('compoff')}>
          <Clock3 size={14}/>Comp-Off <span>{(co.data||[]).filter(x=>x.status==='Pending').length}</span>
        </button>
        <button type="button" role="tab" aria-selected={reqSub==='encashment'} className={`sub-pill ${reqSub==='encashment'?'active':''}`} onClick={()=>setReqSub('encashment')}>
          <Banknote size={14}/>Encashment <span>{(enc.data||[]).filter(x=>x.status==='Pending').length}</span>
        </button>
      </div>
      {reqSub==='leave'&&<Requests employees={employees} requestOnOpen={requestOnOpen} onChanged={()=>void reqs.reload()}/>}
      {reqSub==='compoff'&&<CompOffPanel mode="admin"/>}
      {reqSub==='encashment'&&<EncashmentPanel mode="admin"/>}
    </div>}

    {norm.main==='away'&&<WhoIsAwayCalendar scope="company" title="Organization Who’s Away" sub="Monthly leave, WFH, On-Duty, and holiday calendar across the company."/>}
    {norm.main==='types'&&<Types onChanged={()=>void types.reload()}/>}
    {norm.main==='balances'&&<LeaveBalances/>}
    {norm.main==='accrual'&&<div className="stack">
      <LeaveAccrualPanel canAdmin={can('leave.admin')}/>
      <Accrual/>
    </div>}
    {norm.main==='calendar'&&<div className="stack">
      <CalendarSettings onChanged={()=>void cal.reload()}/>
      <OptionalHolidays mode="admin"/>
    </div>}
  </>;
}

type PagedRequests={items:Request[];total:number;page:number;pageSize:number;pages:number};

function Requests({employees,onChanged,requestOnOpen=false}:{employees:Employee[];onChanged:()=>void;requestOnOpen?:boolean}){
  const {can,pageSize}=useApp(),types=useLeaveTypes(),cal=useData(()=>api<Calendar>('/leave/calendar'),[]);
  const [status,setStatus]=useState('Pending'),[search,setSearch]=useState(''),[page,setPage]=useState(0),[size,setSize]=useState(pageSize),[open,setOpen]=useState<{kind:'decide'|'cancel'|'new';req?:Request}|null>(()=>requestOnOpen&&can('leave.admin')?{kind:'new'}:null),[reason,setReason]=useState(''),[err,setErr]=useState(''),[msg,setMsg]=useState('');
  useEffect(()=>{setSize(pageSize)},[pageSize]);
  const queryStr=(()=>{
    const p=new URLSearchParams({paged:'1',page:String(page+1),pageSize:String(size)});
    if(status&&status!=='All')p.set('status',status);
    if(search.trim())p.set('q',search.trim());
    return p.toString();
  })();
  const r=useData(()=>api<PagedRequests>(`/leave/requests?${queryStr}`),[queryStr]);
  const rows=r.data?.items||[];
  const total=r.data?.total??rows.length;
  const pages=Math.max(1,r.data?.pages??1);
  const pg={page:Math.min(page,pages-1),pages,size,total,setPage,setSize};
  const active=(types.data||[]).filter(t=>t.status==='Active');
  async function act(fn:()=>Promise<unknown>,done:string){setErr('');try{await fn();setOpen(null);setReason('');setMsg(done);await r.reload();onChanged()}catch(e){setErr((e as Error).message)}}
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const body=Object.fromEntries([...new FormData(e.currentTarget)].filter(([,v])=>v!==''));void act(()=>api('/leave/requests',{method:'POST',body:JSON.stringify(body)}),'Leave request submitted. A second administrator must decide it.')}
  function buildLeaveDataset(){
    return {
      title:'Organization Leave Requests',
      subtitle:`Status: ${status}${search.trim()?` · Search: "${search.trim()}"`:''} · Page ${pg.page+1}/${pg.pages} (${total} total)`,
      filename:`leave-requests-${status.toLowerCase()}`,
      headers:['Employee','Leave Type','Start Date','End Date','Days','Status','Reason','Decision Reason'],
      rows:rows.map(x=>[x.display_name,x.leave_type||'General',x.start_date,x.end_date,x.leave_days,x.status,x.reason,x.decision_reason||''])
    };
  }

  return <>
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Panel
      className="org-leave-requests"
      title="Organization leave requests"
      sub="Employee requests go to their manager; HR can request on behalf of an employee (decided by another admin) or cancel approved leave."
      actions={<span className="inline-actions org-leave-toolbar">
        <div className="input-icon"><Search size={13}/><input value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}} placeholder="Filter employee or type…" aria-label="Search organization leave requests"/></div>
        <div className="seg-filter" role="group" aria-label="Filter status">
          {['Pending','Approved','Rejected','All'].map(s=><button key={s} type="button" className={status===s?'active':''} onClick={()=>{setStatus(s);setPage(0)}}>{s}</button>)}
        </div>
        <ExportMenu
          title="Organization Leave Requests"
          filename={`leave-requests-${status.toLowerCase()}`}
          rowCount={rows.length}
          disabled={rows.length===0}
          getDataset={buildLeaveDataset}
        />
        {can('leave.admin')&&<button className="button primary sm" disabled={cal.data?.weeklyOffDays===null} onClick={()=>setOpen({kind:'new'})}><CalendarPlus size={14}/>Request on behalf</button>}
      </span>}
    >
      {cal.data?.weeklyOffDays===null&&<div className="panel-body"><div className="alert warn">Configure weekly offs under Holidays &amp; Weekly Offs before creating leave requests.</div></div>}
      {r.loading?<Loading/>:r.error?<ErrorState error={r.error} retry={r.reload}/>:rows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarDays size={18}/></div>
          <h3>No {status==='All'?'':status.toLowerCase()+' '}leave requests</h3>
          <p>{status==='Pending'?'There are no pending leave requests waiting for HR review.':'Switch the status filter to All to inspect historical requests.'}</p>
        </div>:
        <div className="table-scroll">
          <table>
            <thead><tr><th>Employee</th><th>Leave type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th/></tr></thead>
            <tbody>
              {rows.map(x=><tr key={x.id}>
                <td><strong>{x.display_name}</strong></td>
                <td>{x.leave_type||<span className="muted">General</span>}</td>
                <td className="mono">{shortDate(x.start_date)} – {shortDate(x.end_date)}</td>
                <td className="mono"><strong>{x.leave_days}</strong></td>
                <td style={{whiteSpace:'normal',maxWidth:260}}>{x.reason}</td>
                <td><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</td>
                <td>
                  {can('leave.admin')&&x.status==='Pending'&&<button className="button sm primary" onClick={()=>setOpen({kind:'decide',req:x})}>Decide</button>}
                  {can('leave.admin')&&x.status==='Approved'&&<button className="button sm danger" onClick={()=>setOpen({kind:'cancel',req:x})}>Cancel</button>}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      <Pager p={pg}/>
    </Panel>

    <Dialog open={open?.kind==='decide'||open?.kind==='cancel'} onClose={()=>{setOpen(null);setErr('')}} title={open?.kind==='cancel'?'Cancel approved leave':'Decide leave request'} sub={open?.req?`${open.req.display_name} · ${open.req.leave_type||'Leave'} · ${shortDate(open.req.start_date)} – ${shortDate(open.req.end_date)} · ${open.req.leave_days} day(s)`:''} footer={open?.kind==='cancel'?<><button className="button" onClick={()=>setOpen(null)}>Close</button><button className="button danger" disabled={!reason.trim()} onClick={()=>void act(()=>api(`/leave/requests/${open!.req!.id}/cancel`,{method:'POST',body:JSON.stringify({reason})}),'Leave cancelled and deducted days returned.')}>Cancel leave</button></>:<><button className="button" onClick={()=>setOpen(null)}>Close</button><button className="button danger" disabled={!reason.trim()} onClick={()=>void act(()=>api(`/leave/requests/${open!.req!.id}/decision`,{method:'POST',body:JSON.stringify({decision:'Rejected',reason})}),'Leave request rejected.')}>Reject</button><button className="button primary" disabled={!reason.trim()} onClick={()=>void act(()=>api(`/leave/requests/${open!.req!.id}/decision`,{method:'POST',body:JSON.stringify({decision:'Approved',reason})}),'Leave request approved.')}>Approve</button></>}>
      {open?.req&&<p className="muted" style={{fontSize:12.5,marginTop:0}}><strong>Request note:</strong> {open.req.reason}</p>}
      <label>{open?.kind==='cancel'?'Cancellation reason':'Decision reason'}<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>
      {open?.kind==='cancel'&&<p className="muted" style={{fontSize:12}}>Days deducted at approval are returned to the same leave type immediately.</p>}
      {err&&<div className="alert error" role="alert">{err}</div>}
    </Dialog>

    <Dialog open={open?.kind==='new'} onClose={()=>{setOpen(null);setErr('')}} title="Request leave on behalf of employee" sub="Weekly offs and holidays are excluded. Another administrator must decide.">
      <form id="admin-leave" onSubmit={submit}>
        <div>Employee<EmployeeOptionSelect name="employeeId"/></div>
        {active.length>0&&<label>Leave type<select name="leaveTypeId" required defaultValue=""><option value="" disabled>Select leave type</option>{active.map(t=><option key={t.id} value={t.id}>{t.name}{Number(t.paid)?'':' (unpaid)'}</option>)}</select></label>}
        <div className="sub-grid-2"><label>From<input type="date" name="from" required/></label><label>To<input type="date" name="to" required/></label></div>
        <label>Reason<input name="reason" maxLength={500} required/></label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}><button className="button" onClick={()=>setOpen(null)}>Cancel</button><button className="button primary" form="admin-leave">Submit request</button></div>
    </Dialog>
  </>;
}

function Types({onChanged}:{onChanged:()=>void}){
  const {can}=useApp(),t=useLeaveTypes(),[add,setAdd]=useState(false),[edit,setEdit]=useState<LeaveType|null>(null),[delTarget,setDelTarget]=useState<LeaveType|null>(null),[delBusy,setDelBusy]=useState(false),[err,setErr]=useState(''),[tracks,setTracks]=useState(true),[accrual,setAccrual]=useState('none'),[encashable,setEncashable]=useState(false),[quotaDraft,setQuotaDraft]=useState('');
  const num=(v:FormDataEntryValue|null)=>v===null||v===''?null:Number(v);
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const f=new FormData(e.currentTarget);setErr('');
    const policyPayload={
      name:f.get('name'),
      annualEntitlement:num(f.get('annualEntitlement')),
      accrual:f.get('accrual')||'none',
      carryForwardMax:num(f.get('carryForwardMax')),
      prorateMidPeriod:f.has('prorateMidPeriod'),
      minServiceDays:Number(f.get('minServiceDays')||0),
      expiryMonths:num(f.get('expiryMonths')),
      encashable,
      encashmentMax:encashable?num(f.get('encashmentMax')):null
    };
    try{
      if(edit)await api(`/leave/types/${edit.id}`,{method:'PATCH',body:JSON.stringify(policyPayload)});
      else await api('/leave/types',{method:'POST',body:JSON.stringify({code:f.get('code'),paid:f.get('paid')==='on',tracksBalance:tracks,...policyPayload})});
      setAdd(false);setEdit(null);await t.reload();onChanged();
    }catch(x){setErr((x as Error).message)}
  }
  async function toggle(x:LeaveType){setErr('');try{await api(`/leave/types/${x.id}`,{method:'PATCH',body:JSON.stringify({status:x.status==='Active'?'Inactive':'Active'})});await t.reload();onChanged()}catch(e){setErr((e as Error).message)}}
  async function confirmDelete(){
    if(!delTarget)return;
    setDelBusy(true);setErr('');
    try{await api(`/leave/types/${delTarget.id}`,{method:'DELETE'});setDelTarget(null);await t.reload();onChanged()}
    catch(e){setErr((e as Error).message)}finally{setDelBusy(false)}
  }
  const form=add||!!edit,cur=edit;

  return <>{err&&!form&&!delTarget&&<div className="alert error" role="alert">{err}</div>}
    <Panel title="Leave policies" sub="Configure annual quotas, monthly/yearly accrual, proration for new joiners, carry-forward caps, and encashment." actions={can('leave.admin')&&<button className="button primary sm" onClick={()=>{setTracks(true);setAccrual('monthly');setEncashable(false);setQuotaDraft('12');setAdd(true)}}><Plus size={14}/>New leave type</button>}>
      {t.loading?<Loading/>:
        <div className="policy-cards">
          {(t.data||[]).map(x=><article key={x.id} className="policy-card">
            <div className="policy-card-head">
              <div>
                <div style={{display:'flex',alignItems:'center',gap:8}}>
                  <span className="code">{x.code}</span>
                  <strong>{x.name}</strong>
                </div>
                <small className="muted">{Number(x.paid)?'Paid leave':'Unpaid (Loss of Pay)'} · {Number(x.tracks_balance)?'Tracked balance':'Untracked'}</small>
              </div>
              <Pill tone={x.status==='Active'?'ok':'neutral'}>{x.status}</Pill>
            </div>
            {Number(x.tracks_balance)?<dl className="policy-kv">
              <div><dt>Annual quota</dt><dd className="mono">{x.annual_entitlement??'—'} days</dd></div>
              <div><dt>Accrual</dt><dd>{x.accrual==='none'?'Manual':x.accrual==='monthly'?'Monthly (1/12)':'Yearly (Jan)'}</dd></div>
              <div><dt>Carry forward</dt><dd className="mono">{x.carry_forward_max===null?'Unlimited':`Max ${x.carry_forward_max}d`}</dd></div>
              <div><dt>Encashment</dt><dd>{Number(x.encashable)?(x.encashment_max!==null?`Up to ${x.encashment_max}d`:'Allowed'):'No'}</dd></div>
            </dl>:<p className="muted" style={{fontSize:12.5,margin:'8px 0'}}>Untracked leave type — deducts directly from payable days during payroll closing.</p>}
            {Number(x.tracks_balance)&&<div className="policy-tags">
              <span>{Number(x.prorate_mid_period??1)?'Prorated for joiners':'Full month credit'}</span>
              <span>·</span>
              <span>{Number(x.min_service_days||0)?`Eligible after ${x.min_service_days}d`:'Day 1 eligible'}</span>
              {x.expiry_months?<><span>·</span><span>Expires in {x.expiry_months}m</span></>:null}
            </div>}
            {can('leave.admin')&&<div className="policy-card-foot">
              <button className="button sm" onClick={()=>{setAccrual(x.accrual);setEncashable(!!Number(x.encashable));setQuotaDraft(x.annual_entitlement!==null?String(x.annual_entitlement):'');setEdit(x)}}>Edit rules</button>
              <button className="button sm" onClick={()=>void toggle(x)}>{x.status==='Active'?'Deactivate':'Activate'}</button>
              <button className="button sm danger" title={`Delete ${x.name}`} onClick={()=>{setErr('');setDelTarget(x)}}><Trash2 size={12}/>Delete</button>
            </div>}
          </article>)}
          {!t.data?.length&&<div className="empty-state"><h3>No leave policies yet</h3><p>Add your first leave type such as Casual Leave or Earned Leave.</p></div>}
        </div>}
    </Panel>

    <Dialog wide open={form} onClose={()=>{setAdd(false);setEdit(null);setErr('')}} title={cur?`Edit leave policy · ${cur.name}`:'Create leave policy'} sub={cur?'Paid and balance-tracking flags stay locked so historical ledger entries remain consistent.':'Define quota, accrual frequency, proration, carry-forward limits, and encashment eligibility.'} footer={<>
      <button type="button" className="button" onClick={()=>{setAdd(false);setEdit(null);setErr('')}}>Cancel</button>
      <button className="button primary" form="leave-type">{cur?'Save policy changes':'Create leave policy'}</button>
    </>}>
      {(cur?Number(cur.tracks_balance):tracks)&&<div className="day-summary-strip">
        <div><span>Annual quota</span><strong className="mono">{quotaDraft?`${quotaDraft} days`:'Not set'}</strong></div>
        <div><span>Credit cadence</span><strong>{accrual==='monthly'?(quotaDraft?`${(Number(quotaDraft)/12).toFixed(2)} d / month`:'Monthly (1/12)'):accrual==='yearly'?'Full yearly (Jan)':'Manual credits'}</strong></div>
        <div><span>Encashment</span><strong>{encashable?'Eligible':'Disabled'}</strong></div>
        <div><span>Ledger tracking</span><strong>Append-only</strong></div>
      </div>}
      <form id="leave-type" key={cur?.id||'new'} onSubmit={save}>
        <div className="form-section">
          <h4>Identity &amp; classification</h4>
          {!cur?<div className="sub-grid-2">
            <label>Short code<input name="code" required maxLength={16} placeholder="e.g. EL"/></label>
            <label>Leave policy name<input name="name" required maxLength={100} placeholder="Earned Leave"/></label>
          </div>:<label>Leave policy name<input name="name" defaultValue={cur.name} required maxLength={100}/></label>}
          {!cur&&<div style={{display:'flex',gap:20,flexWrap:'wrap'}}>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" name="paid" defaultChecked/>Paid leave (included in payable days)</label>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" checked={tracks} onChange={e=>{setTracks(e.target.checked);if(!e.target.checked){setAccrual('none');setEncashable(false);}}}/>Track employee balances in ledger</label>
          </div>}
        </div>
        {(cur?Number(cur.tracks_balance):tracks)?<>
          <div className="form-section">
            <h4>Entitlement &amp; accrual cadence</h4>
            <div className="sub-grid-3">
              <label>Annual quota (days)<input name="annualEntitlement" type="number" step="0.5" min="0" max="366" value={quotaDraft} onChange={e=>setQuotaDraft(e.target.value)}/></label>
              <label>Accrual frequency<select name="accrual" value={accrual} onChange={e=>setAccrual(e.target.value)}><option value="none">Manual credits only</option><option value="monthly">Monthly (1/12 each month)</option><option value="yearly">Yearly (full in January)</option></select></label>
              <label>Carry-forward cap (days)<input name="carryForwardMax" type="number" step="0.5" min="0" max="366" placeholder="No limit" defaultValue={cur?.carry_forward_max??''}/></label>
            </div>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" name="prorateMidPeriod" defaultChecked={cur?Number(cur.prorate_mid_period??1)===1:true}/>Prorate entitlement for mid-month joiners &amp; leavers</label>
          </div>
          <div className="form-section">
            <h4>Eligibility, expiry &amp; encashment</h4>
            <div className="sub-grid-3">
              <label>Min service eligibility (days)<input name="minServiceDays" type="number" min="0" max="1825" defaultValue={cur?.min_service_days??0}/></label>
              <label>Credit expiry (months)<input name="expiryMonths" type="number" min="1" max="60" placeholder="No expiry" defaultValue={cur?.expiry_months??''}/></label>
              <label>Max encashment (days)<input name="encashmentMax" type="number" step="0.5" min="0" max="366" disabled={!encashable} placeholder={encashable?'No limit':'Enable encashment'} defaultValue={cur?.encashment_max??''}/></label>
            </div>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" checked={encashable} onChange={e=>setEncashable(e.target.checked)}/>Eligible for leave encashment during payroll closing</label>
          </div>
        </>:<p className="muted" style={{fontSize:12.5}}>Untracked leave records time off without a running balance (for example Loss of Pay).</p>}
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={!!delTarget} onClose={()=>{setDelTarget(null);setErr('')}} title="Delete leave policy" sub={delTarget?`Permanently remove "${delTarget.name}" (${delTarget.code})? Policies linked to leave requests or balances cannot be deleted and should be deactivated instead.`:''} footer={<>
      <button type="button" className="button" onClick={()=>{setDelTarget(null);setErr('')}}>Cancel</button>
      <button type="button" className="button danger" disabled={delBusy} onClick={()=>void confirmDelete()}><Trash2 size={13}/>{delBusy?'Deleting…':'Delete permanently'}</button>
    </>}>
      {err&&<div className="alert error" role="alert">{err}</div>}
      {!err&&<p className="muted" style={{margin:0,fontSize:13}}>This removes the unused leave policy and records an audit entry.</p>}
    </Dialog>
  </>;
}

type AccrualStatus={id:string;name:string;code:string;accrual:string;annual_entitlement:number;last_period:string|null;entries:number};
type YearEndRow={employee:string;type:string;balance:number;carryForward:number;lapse:number;processed:boolean};
function Accrual(){
  const {can}=useApp(),s=useData(()=>api<AccrualStatus[]>('/leave/accrual/status'),[]),now=new Date(),thisMonth=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  const [month,setMonth]=useState(thisMonth),[year,setYear]=useState(now.getFullYear()-1),[out,setOut]=useState(''),[err,setErr]=useState(''),[preview,setPreview]=useState<YearEndRow[]|null>(null),[busy,setBusy]=useState(false);
  async function run(){setBusy(true);setErr('');setOut('');try{const r=await api<{credited:number;skipped:number;byType:{type:string;amount?:number;credited:number;skipped:number;note?:string}[]}>('/leave/accrual/run',{method:'POST',body:JSON.stringify({month})});setOut(`${month}: credited ${r.credited}, already done ${r.skipped}. `+r.byType.map(b=>`${b.type}: ${b.note||`${b.credited} credited`}`).join(' · '));await s.reload()}catch(e){setErr((e as Error).message)}finally{setBusy(false)}}
  async function prev(){setErr('');try{setPreview((await api<{rows:YearEndRow[]}>(`/leave/year-end/preview?year=${year}`)).rows)}catch(e){setErr((e as Error).message)}}
  async function process(){setBusy(true);setErr('');try{setPreview((await api<{rows:YearEndRow[]}>('/leave/year-end',{method:'POST',body:JSON.stringify({year})})).rows);setOut(`Year-end ${year} processed.`)}catch(e){setErr((e as Error).message)}finally{setBusy(false)}}

  return <>{err&&<div className="alert error" role="alert">{err}</div>}{out&&<div className="alert" role="status">{out}</div>}
    <div className="grid g-2">
      <Panel title="Run monthly / yearly accrual" sub="Automatically prorates mid-month joiners/leavers and checks minimum service days. Safe to re-run." actions={can('leave.admin')&&<div className="inline-actions"><input type="month" value={month} max={thisMonth} onChange={e=>setMonth(e.target.value)} style={{width:146}} aria-label="Accrual month"/><button className="button primary sm" disabled={busy||!month} onClick={()=>void run()}><Play size={13}/>Run accrual</button></div>}>
        {s.loading?<Loading/>:<div className="table-scroll"><table><thead><tr><th>Leave type</th><th>Cadence</th><th>Annual quota</th><th>Last run</th></tr></thead><tbody>{(s.data||[]).map(x=><tr key={x.id}><td><strong>{x.name}</strong><small className="mono">{x.code}</small></td><td>{x.accrual==='monthly'?'Monthly':'Yearly'}</td><td className="mono">{x.annual_entitlement}d</td><td className="mono">{x.last_period?<>{x.last_period}{x.last_period<thisMonth&&x.accrual==='monthly'&&<> <Pill tone="warn">Due</Pill></>}</>:<Pill tone="warn">Never</Pill>}</td></tr>)}{!s.data?.length&&<tr><td colSpan={4} className="empty">No accruing leave types yet. Set accrual in Leave Policies.</td></tr>}</tbody></table></div>}
      </Panel>

      <Panel title="Year-end carry forward & lapse" sub="Preview balances exceeding carry-forward caps on 31 December before processing." actions={<div className="inline-actions"><input type="number" value={year} min={2000} max={now.getFullYear()-1} onChange={e=>setYear(Number(e.target.value))} style={{width:86}} aria-label="Year"/><button className="button sm" onClick={()=>void prev()}>Preview</button>{can('leave.admin')&&<button className="button primary sm" disabled={busy||!preview} onClick={()=>void process()}><RotateCcw size={13}/>Process</button>}</div>}>
        {preview===null?<div className="panel-body muted">Click <strong>Preview</strong> to see which balances will carry forward and which excess days will lapse for {year}.</div>:<div className="table-scroll"><table><thead><tr><th>Employee</th><th>Type</th><th>31 Dec</th><th>Carry fwd</th><th>Lapse</th><th>Status</th></tr></thead><tbody>{preview.map((r,i)=><tr key={i}><td><strong>{r.employee}</strong></td><td>{r.type}</td><td className="mono">{r.balance}</td><td className="mono">{r.carryForward}</td><td className="mono tone-bad">{r.lapse}</td><td>{r.processed?<Pill tone="ok">Done</Pill>:<Pill tone="warn">Pending</Pill>}</td></tr>)}{!preview.length&&<tr><td colSpan={6} className="empty">Nothing lapses for {year}.</td></tr>}</tbody></table></div>}
      </Panel>
    </div></>;
}

function CalendarSettings({onChanged}:{onChanged:()=>void}){
  const {can}=useApp(),c=useData(()=>api<Calendar>('/leave/calendar'),[]),[days,setDays]=useState<number[]|null>(null),[err,setErr]=useState(''),[msg,setMsg]=useState(''),[addOpen,setAddOpen]=useState(false),[packYear,setPackYear]=useState(new Date().getFullYear());
  const selected=days??c.data?.weeklyOffDays??[];

  async function act(fn:()=>Promise<unknown>,done:string){setErr('');setMsg('');try{await fn();await c.reload();onChanged();setAddOpen(false);setMsg(done)}catch(e){setErr((e as Error).message)}}
  const toggleDay=(i:number)=>setDays(selected.includes(i)?selected.filter(x=>x!==i):[...selected,i]);

  async function importStandardPack(){
    const y=packYear;
    const holidays=[
      {date:`${y}-01-01`,name:"New Year's Day"},
      {date:`${y}-01-26`,name:'Republic Day'},
      {date:`${y}-05-01`,name:'Labour Day / Maharashtra Day'},
      {date:`${y}-08-15`,name:'Independence Day'},
      {date:`${y}-10-02`,name:'Gandhi Jayanti'},
      {date:`${y}-12-25`,name:'Christmas Day'}
    ];
    setErr('');setMsg('');
    try{
      const r=await api<{added:number;skipped:number}>('/leave/holidays/bulk',{method:'POST',body:JSON.stringify({holidays})});
      await c.reload();onChanged();setAddOpen(false);
      setMsg(`Imported ${r.added} holiday(s) for ${y}${r.skipped?` (${r.skipped} already existed)`:''}.`);
    }catch(e){setErr((e as Error).message)}
  }

  return <>{err&&!addOpen&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
    <div className="grid g-2">
      <Panel title="Weekly offs" sub="Selected days are automatically excluded from employee leave-day counts." actions={can('leave.admin')&&<button className="button primary sm" onClick={()=>void act(()=>api('/leave/calendar',{method:'PUT',body:JSON.stringify({weeklyOffDays:selected})}),'Weekly off schedule saved.')}>Save weekly offs</button>}>
        <div className="panel-body">
          <div className="weekday-picks" role="group" aria-label="Weekly off days">
            {weekdays.map(w=>{
              const on=selected.includes(w.i);
              return <button key={w.i} type="button" disabled={!can('leave.admin')} aria-pressed={on} className={`weekday-pill ${on?'is-off':''}`} onClick={()=>toggleDay(w.i)}>
                <b>{w.short}</b>
                <small>{on?'Off':'Work'}</small>
              </button>;
            })}
          </div>
          <p className="muted" style={{fontSize:12,margin:'12px 0 0'}}>Currently marked off: <strong>{selected.length?weekdays.filter(w=>selected.includes(w.i)).map(w=>w.full).join(', '):'None'}</strong></p>
        </div>
      </Panel>

      <Panel title="Mandatory company holidays" sub="Excluded from leave calculations and highlighted across calendars and roster planners." actions={can('leave.admin')&&<button className="button primary sm" onClick={()=>{setErr('');setAddOpen(true)}}><Plus size={14}/>Add holiday</button>}>
        {c.loading?<Loading/>:!(c.data?.holidays||[]).length?
          <div className="empty-state"><h3>No mandatory holidays</h3><p>Add national or company-wide fixed holidays for this year.</p></div>:
          <ul className="plain-list">{c.data!.holidays.map(h=><li key={h.id}>
            <span style={{flex:1}}><strong>{h.name}</strong></span>
            <span className="mono tone-violet">{shortDate(h.holiday_date)}</span>
            {can('leave.admin')&&<button type="button" className="icon-btn" style={{width:26,height:26}} title="Remove holiday" aria-label={`Remove ${h.name}`} onClick={()=>void act(()=>api(`/leave/holidays/${h.id}`,{method:'DELETE'}),`Removed ${h.name} from holiday calendar.`)}><Trash2 size={13}/></button>}
          </li>)}</ul>}
      </Panel>
    </div>

    <Dialog wide open={addOpen} onClose={()=>setAddOpen(false)} title="Add mandatory holiday" sub="Applies across the company and is automatically excluded from leave requests and rosters." footer={<>
      <button type="button" className="button" onClick={()=>setAddOpen(false)}>Cancel</button>
      <button className="button primary" form="add-hol-form">Add holiday</button>
    </>}>
      <form id="add-hol-form" onSubmit={e=>{e.preventDefault();const f=e.currentTarget;void act(async()=>{await api('/leave/holidays',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(f)))});f.reset()},'Mandatory holiday added.')}}>
        <div className="form-section">
          <h4>Add individual holiday</h4>
          <div className="sub-grid-2">
            <label>Holiday date<input type="date" name="date" required/></label>
            <label>Holiday name<input name="name" required maxLength={150} placeholder="e.g. Republic Day"/></label>
          </div>
        </div>
      </form>
      <div className="form-section">
        <h4>Quick-add national fixed holiday pack</h4>
        <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
          <input type="number" min={2020} max={2035} value={packYear} onChange={e=>setPackYear(Number(e.target.value)||new Date().getFullYear())} style={{width:96}} aria-label="Pack year"/>
          <button type="button" className="button sm" onClick={()=>void importStandardPack()}><Sparkles size={13}/>Import fixed India holidays for {packYear}</button>
          <span className="muted" style={{fontSize:11.5}}>Skips any dates already configured.</span>
        </div>
      </div>
      {err&&<div className="alert error" role="alert">{err}</div>}
    </Dialog>
  </>;
}
