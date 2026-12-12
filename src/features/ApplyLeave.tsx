import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Dialog,useData} from '../components/ui';
export type MyType={id:string;code:string;name:string;paid:boolean;tracksBalance:boolean;active:boolean;balance:number;pending:number;available:number};
export type MyBalance={tracked:boolean;days:number|null;types:MyType[]};
// Focused popup for an employee leave request. The server calculates leave days, checks the balance and routes to the manager.
export function ApplyLeave({open,onClose,onDone,defaultFrom}:{open:boolean;onClose:()=>void;onDone:()=>void;defaultFrom?:string}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[type,setType]=useState('');
 const b=useData(()=>open?api<MyBalance>('/self/leave-balance'):Promise.resolve(null),[open]);
 const types=(b.data?.types||[]).filter(t=>t.active),sel=types.find(t=>t.id===type);
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError('');try{await api('/self/leave',{method:'POST',body:JSON.stringify(Object.fromEntries([...new FormData(e.currentTarget)].filter(([,v])=>v!=='')))});setType('');onDone();onClose()}catch(err){setError((err as Error).message)}finally{setBusy(false)}}
 return <Dialog open={open} onClose={()=>{setError('');onClose()}} title="Apply leave" sub="Weekly offs and holidays are excluded automatically. Your reporting manager decides the request.">
  <form id="apply-leave" onSubmit={submit}>
   {types.length>0&&<label>Leave type<select name="leaveTypeId" required value={type} onChange={e=>setType(e.target.value)}><option value="" disabled>Select leave type</option>{types.map(t=><option key={t.id} value={t.id}>{t.name}{t.tracksBalance?` · ${t.available} available`:''}{t.paid?'':' · unpaid'}</option>)}</select></label>}
   {sel?.tracksBalance&&<p className="muted" style={{fontSize:12,marginTop:-6}}>Balance {sel.balance} · pending {sel.pending} · available {sel.available} day(s)</p>}
   <div className="grid g-2"><label>From<input name="from" type="date" required defaultValue={defaultFrom}/></label><label>To<input name="to" type="date" required defaultValue={defaultFrom}/></label></div><label>Reason<textarea name="reason" maxLength={500} required/></label>{error&&<div className="alert error" role="alert">{error}</div>}</form>
  <div className="dlg-foot" style={{padding:'4px 0 16px'}}><button className="button" type="button" onClick={onClose}>Cancel</button><button className="button primary" form="apply-leave" disabled={busy}>{busy?'Submitting…':'Submit request'}</button></div>
 </Dialog>;
}
