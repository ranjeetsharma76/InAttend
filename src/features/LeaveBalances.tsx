import {SlidersHorizontal} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Dialog,ErrorState,Loading,Panel,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {ymd} from '../lib/time';
import {useLeaveTypes} from './Leave';

type Employee={id:string;display_name:string;employee_number:string};
type Row={employee_id:string;leave_type_id:string;days:number;pending:number;display_name:string;employee_number:string};

// Balances by employee and leave type, from the ledger. Adjustments need a reason and are audited.
export function LeaveBalances({employees}:{employees:Employee[]}){
 const {can}=useApp(),b=useData(()=>api<Row[]>('/leave/balances'),[]),t=useLeaveTypes(),[open,setOpen]=useState<{employeeId?:string;typeId?:string}|null>(null),[err,setErr]=useState(''),[msg,setMsg]=useState(''),[q,setQ]=useState('');
 const tracked=(t.data||[]).filter(x=>Number(x.tracks_balance));
 const cell=(e:string,ty:string)=>(b.data||[]).find(r=>r.employee_id===e&&r.leave_type_id===ty);
 const list=employees.filter(e=>`${e.display_name} ${e.employee_number}`.toLowerCase().includes(q.toLowerCase()));
 async function save(ev:FormEvent<HTMLFormElement>){ev.preventDefault();const f=new FormData(ev.currentTarget);setErr('');try{await api('/leave/balances/adjust',{method:'POST',body:JSON.stringify({employeeId:f.get('employeeId'),leaveTypeId:f.get('leaveTypeId'),days:Number(f.get('days')),reason:f.get('reason'),entryType:f.get('entryType'),effectiveDate:f.get('effectiveDate')||undefined})});setOpen(null);setMsg('Balance updated.');await b.reload()}catch(x){setErr((x as Error).message)}}
 return <>{msg&&<div className="alert" role="status">{msg}</div>}
  <Panel title="Leave balances" sub="Balance from the ledger; pending requests are shown separately and are not yet deducted." actions={can('leave.admin')&&tracked.length>0&&<button className="button primary" onClick={()=>setOpen({})}><SlidersHorizontal size={14}/>Adjust balance</button>}>
   <div className="toolbar"><div className="search"><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search employee…" aria-label="Search employee"/></div></div>
   {b.loading||t.loading?<Loading/>:b.error?<ErrorState error={b.error} retry={b.reload}/>:!tracked.length?<div className="panel-body muted">No tracked leave types. Add one under Leave types to start tracking balances.</div>:<div className="table-scroll"><table><thead><tr><th>Employee</th>{tracked.map(x=><th key={x.id} title={x.name}>{x.name}</th>)}</tr></thead><tbody>{list.map(e=><tr key={e.id}><td><strong>{e.display_name}</strong><small className="mono">{e.employee_number}</small></td>{tracked.map(x=>{const c=cell(e.id,x.id);return <td key={x.id} className="mono">{can('leave.admin')?<button className="link mono" onClick={()=>setOpen({employeeId:e.id,typeId:x.id})} title="Adjust">{c?c.days:'—'}</button>:c?c.days:'—'}{c&&c.pending>0&&<small>{c.pending} pending</small>}</td>})}</tr>)}</tbody></table></div>}
  </Panel>
  <Dialog open={!!open} onClose={()=>{setOpen(null);setErr('')}} title="Adjust leave balance" sub="Use a negative number to deduct. Every change is recorded in the ledger with your name and reason.">
   {open&&<form id="adjust" onSubmit={save}><div className="grid g-2"><label>Employee<select name="employeeId" required defaultValue={open.employeeId||''}><option value="" disabled>Select employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.display_name}</option>)}</select></label><label>Leave type<select name="leaveTypeId" required defaultValue={open.typeId||''}><option value="" disabled>Select type</option>{tracked.filter(x=>x.status==='Active').map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <label>Days<input name="days" type="number" step="0.5" required/></label><label>Entry<select name="entryType" defaultValue="adjustment"><option value="opening">Opening balance</option><option value="credit">Credit</option><option value="adjustment">Adjustment</option></select></label><label>Effective date<input name="effectiveDate" type="date" defaultValue={ymd(new Date())}/></label></div><label>Reason<input name="reason" required maxLength={500}/></label>{err&&<div className="alert error" role="alert">{err}</div>}</form>}
   <div className="dlg-foot" style={{padding:'4px 0 16px'}}><button className="button" onClick={()=>setOpen(null)}>Cancel</button><button className="button primary" form="adjust">Save</button></div>
  </Dialog></>;
}
