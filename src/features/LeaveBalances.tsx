import {Building2,CalendarDays,Download,Layers,RotateCcw,Search,SlidersHorizontal,Users} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';
import {ExportMenu} from '../components/ExportMenu';
import {Dialog,ErrorState,Kpis,Loading,Panel,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {ymd} from '../lib/time';
import {useLeaveTypes} from './Leave';

type Employee={id:string;display_name:string;employee_number:string;site_name?:string|null;department_name?:string|null;status?:string};
type Row={employee_id:string;leave_type_id:string;days:number;pending:number;display_name:string;employee_number:string};

// Balances by employee and leave type, from the ledger. Adjustments need a reason and are audited.
export function LeaveBalances(){
  const {can}=useApp();
  const t=useLeaveTypes();
  const [open,setOpen]=useState<{employeeId?:string;typeId?:string}|null>(null);
  const [draftEmp,setDraftEmp]=useState('');
  const [draftType,setDraftType]=useState('');
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const [q,setQ]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [onlyPending,setOnlyPending]=useState(false);
  const [page,setPage]=useState(1);
  useEffect(()=>setPage(1),[q,siteFilter,deptFilter,onlyPending]);
  const query=new URLSearchParams({page:String(page),pageSize:'25',...(q.trim()?{search:q.trim()}:{}),...(siteFilter?{siteId:siteFilter}:{}),...(deptFilter?{departmentId:deptFilter}:{}),...(onlyPending?{pending:'true'}:{})}).toString();
  const b=useData(()=>api<{items:Employee[];balances:Row[];total:number;page:number;totalPages:number;hasMore:boolean;summary:{lowBalances:number;pendingDays:number}}>(`/leave/balances/paged?${query}`),[query]);
  const facets=useData(()=>api<{sites:{id:string;name:string}[];departments:{id:string;name:string}[]}>('/directory/facets?status=Active'),[]);
  const employees=b.data?.items||[];
  async function exportCsv(){const csv=await apiText(`/leave/balances/paged?${query}&export=true`);const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='leave-balances.csv';a.click();URL.revokeObjectURL(url)}


  const tracked=(t.data||[]).filter(x=>Number(x.tracks_balance));
  const cell=(e:string,ty:string)=>(b.data?.balances||[]).find(r=>r.employee_id===e&&r.leave_type_id===ty);
  const siteOptions=facets.data?.sites||[],deptOptions=facets.data?.departments||[];
  const list=employees;
  const totalPendingDays=b.data?.summary.pendingDays||0,lowBalanceCount=b.data?.summary.lowBalances||0;

  function openAdjust(empId?:string,typeId?:string){
    setErr('');
    setDraftEmp(empId||'');
    setDraftType(typeId||'');
    setOpen({employeeId:empId,typeId});
  }

  async function save(ev:FormEvent<HTMLFormElement>){
    ev.preventDefault();
    const f=new FormData(ev.currentTarget);
    setErr('');setBusy(true);
    try{
      await api('/leave/balances/adjust',{
        method:'POST',
        body:JSON.stringify({
          employeeId:f.get('employeeId'),
          leaveTypeId:f.get('leaveTypeId'),
          days:Number(f.get('days')),
          reason:f.get('reason'),
          entryType:f.get('entryType'),
          effectiveDate:f.get('effectiveDate')||undefined
        })
      });
      setOpen(null);
      setMsg('Leave balance updated and recorded in the immutable ledger.');
      await b.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  function buildBalanceDataset(){
    const headers=['Employee Code','Employee Name','Site','Department',...tracked.flatMap(x=>[`${x.name} (Days)`,`${x.name} (Pending)`])];
    const rows=list.map(e=>[
      e.employee_number,e.display_name,e.site_name||'',e.department_name||'',
      ...tracked.flatMap(ty=>{const c=cell(e.id,ty.id);return [c?c.days:0,c?c.pending:0];})
    ]);
    return {
      title:'Employee Leave Balances',
      subtitle:`As of ${ymd(new Date())}${siteFilter?` · Site: ${siteFilter}`:''}${deptFilter?` · Dept: ${deptFilter}`:''}`,
      filename:`leave-balances-${ymd(new Date())}`,
      headers,
      rows
    };
  }

  const currentDraftCell=draftEmp&&draftType?cell(draftEmp,draftType):null;

  return <div className="stack">
    {msg&&<div className="alert" role="status">{msg}</div>}
    <Kpis label="Leave balance summary" items={[
      {label:'Employees tracked',value:b.data?.total??'—',sub:`${tracked.length} tracked leave type(s) · matching filters`,tone:'info',icon:Users},
      {label:'Pending leave days',value:totalPendingDays,sub:'Not yet deducted from ledger',tone:totalPendingDays?'warn':'ok',icon:CalendarDays,onClick:()=>setOnlyPending(v=>!v)},
      {label:'Low balance alerts',value:lowBalanceCount,sub:'Ledgers at ≤ 2.0 days',tone:lowBalanceCount?'bad':'neutral',icon:SlidersHorizontal},
      {label:'Filtered rows',value:b.data?.total??'—',sub:'Matching employees',tone:'accent',icon:Download}
    ]}/>

    <Panel
      title="Employee leave balances"
      sub="Balances computed from the append-only ledger; pending requests are shown separately until approved. Click any balance value to adjust."
      actions={<span className="inline-actions">
        <ExportMenu
          title="Employee Leave Balances"
          filename={`leave-balances-${ymd(new Date())}`}
          rowCount={b.data?.total??0}
          disabled={!b.data?.total||tracked.length===0}
          csvSubtitle="All matching balances (.csv)"
          pdfSubtitle="Current page (.pdf)"
          onCustomCsv={exportCsv}
          getDataset={buildBalanceDataset}
        />
        {can('leave.admin')&&tracked.length>0&&<button type="button" className="button primary sm" onClick={()=>openAdjust()}><SlidersHorizontal size={14}/>Adjust balance</button>}
      </span>}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search employee, code, site, department…" aria-label="Search employee"/></div>
        {siteOptions.length>1&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter by site"><option value="">All sites</option>{siteOptions.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {deptOptions.length>0&&<label className="roster-filter-select"><Layers size={13}/><select value={deptFilter} onChange={e=>setDeptFilter(e.target.value)} aria-label="Filter by department"><option value="">All departments</option>{deptOptions.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        <label className="chk-inline" style={{margin:0,fontSize:12}}><input type="checkbox" checked={onlyPending} onChange={e=>setOnlyPending(e.target.checked)}/>Has pending requests</label>
        {(q||siteFilter||deptFilter||onlyPending)&&<button type="button" className="button sm" onClick={()=>{setQ('');setSiteFilter('');setDeptFilter('');setOnlyPending(false)}}><RotateCcw size={12}/>Reset</button>}
        <span className="count">{b.data?.total??0} employee(s)</span>
      </div>

      {b.loading||t.loading?<Loading/>:b.error?<ErrorState error={b.error} retry={b.reload}/>:!tracked.length?
        <div className="panel-body muted">No tracked leave types. Add one under Leave Policies to start tracking balances.</div>:
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                {(siteOptions.length>0||deptOptions.length>0)&&<th>Site &amp; Dept</th>}
                {tracked.map(x=><th key={x.id} title={x.name}>{x.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {list.map(e=><tr key={e.id}>
                <td><strong>{e.display_name}</strong><small className="mono">{e.employee_number}</small></td>
                {(siteOptions.length>0||deptOptions.length>0)&&<td><span>{e.site_name||'—'}</span>{e.department_name&&<small>{e.department_name}</small>}</td>}
                {tracked.map(x=>{
                  const c=cell(e.id,x.id);
                  const low=c&&Number(c.days)<=2;
                  return <td key={x.id} className="mono">
                    {can('leave.admin')?<button type="button" className={`link mono ${low?'tone-warn':''}`} onClick={()=>openAdjust(e.id,x.id)} title="Click to adjust balance">{c?c.days:'—'}</button>:<span className={low?'tone-warn':''}>{c?c.days:'—'}</span>}
                    {c&&c.pending>0&&<small>{c.pending} pending</small>}
                  </td>;
                })}
              </tr>)}
              {list.length===0&&<tr><td colSpan={tracked.length+2} className="empty">No employees match these filters.</td></tr>}
            </tbody>
          </table>
        </div>}
      {b.data&&<div className="pager"><span>Page {b.data.page} of {Math.max(1,b.data.totalPages)} · {b.data.total} employees</span><span className="nav"><button type="button" className="button sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</button><button type="button" className="button sm" disabled={!b.data.hasMore} onClick={()=>setPage(p=>p+1)}>Next</button></span></div>}
    </Panel>

    <Dialog
      open={!!open}
      wide
      onClose={()=>{setOpen(null);setErr('')}}
      title="Adjust leave balance"
      sub="Use a positive number to credit days or a negative number to deduct. Every ledger entry is immutable and audited."
      footer={<>
        <button type="button" className="button" onClick={()=>setOpen(null)}>Cancel</button>
        <button className="button primary" form="adjust-balance-form" disabled={busy}>{busy?'Saving…':'Record ledger entry'}</button>
      </>}
    >
      {open&&<form id="adjust-balance-form" onSubmit={save}>
        {currentDraftCell&&<div className="day-summary-strip">
          <div><span>Current ledger balance</span><strong className="mono">{currentDraftCell.days} days</strong></div>
          <div><span>Pending requests</span><strong className="mono">{currentDraftCell.pending} days</strong></div>
          <div><span>Available</span><strong className="mono">{Math.max(0,Number(currentDraftCell.days)-Number(currentDraftCell.pending))} days</strong></div>
          <div><span>Audit log</span><strong>Mandatory</strong></div>
        </div>}
        <div className="form-section">
          <h4>Target employee &amp; leave type</h4>
          <div className="sub-grid-2">
            <div>Employee<EmployeeOptionSelect name="employeeId" value={draftEmp} onChange={setDraftEmp}/></div>
            <label>Leave type
              <select name="leaveTypeId" required value={draftType} onChange={e=>setDraftType(e.target.value)}>
                <option value="" disabled>Select leave type</option>
                {tracked.filter(x=>x.status==='Active').map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div className="form-section">
          <h4>Ledger entry details</h4>
          <div className="sub-grid-3">
            <label>Days (+/-)<input name="days" type="number" step="0.5" required placeholder="e.g. 2 or -1.5"/></label>
            <label>Entry type
              <select name="entryType" defaultValue="adjustment">
                <option value="opening">Opening balance</option>
                <option value="credit">Credit</option>
                <option value="adjustment">Adjustment</option>
              </select>
            </label>
            <label>Effective date<input name="effectiveDate" type="date" defaultValue={ymd(new Date())}/></label>
          </div>
          <label>Reason (audited)<input name="reason" required maxLength={500} placeholder="e.g. Carry-forward reconciliation or manual credit"/></label>
        </div>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>}
    </Dialog>
  </div>;
}
