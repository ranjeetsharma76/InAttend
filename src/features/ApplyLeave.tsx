import {CalendarDays} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../api';
import {Dialog,useData} from '../components/ui';

export type MyType={
  id:string;code:string;name:string;paid:boolean;tracksBalance:boolean;active:boolean;
  balance:number;pending:number;available:number;annualEntitlement?:number|null;
};
export type MyBalance={tracked:boolean;days:number|null;types:MyType[]};

function calendarSpan(from:string,to:string){
  if(!from||!to||to<from)return 0;
  const a=new Date(from+'T00:00:00'),b=new Date(to+'T00:00:00');
  return Math.round((b.getTime()-a.getTime())/86400000)+1;
}

export function ApplyLeave({open,onClose,onDone,defaultFrom,defaultTypeId}:{
  open:boolean;onClose:()=>void;onDone:()=>void;defaultFrom?:string;defaultTypeId?:string;
}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [type,setType]=useState(defaultTypeId||'');
  const [from,setFrom]=useState(defaultFrom||'');
  const [to,setTo]=useState(defaultFrom||'');
  const b=useData(()=>open?api<MyBalance>('/self/leave-balance'):Promise.resolve(null),[open]);
  const types=(b.data?.types||[]).filter(t=>t.active);
  const sel=types.find(t=>t.id===type);

  useEffect(()=>{
    if(!open)return;
    setError('');
    if(defaultTypeId)setType(defaultTypeId);
    else if(types.length&&!type)setType(types[0].id);
    if(defaultFrom){setFrom(defaultFrom);setTo(defaultFrom);}
  },[open,defaultTypeId,defaultFrom,types.length]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setError('');
    try{
      const fd=Object.fromEntries([...new FormData(e.currentTarget)].filter(([,v])=>v!==''));
      await api('/self/leave',{method:'POST',body:JSON.stringify(fd)});
      setType('');setFrom('');setTo('');
      onDone();onClose();
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  const span=calendarSpan(from,to);

  return <Dialog open={open} onClose={()=>{setError('');onClose()}} title="Apply for leave" sub="Weekly offs and company holidays are excluded automatically. Your manager will review the request.">
    <form id="apply-leave" onSubmit={submit}>
      {types.length>0&&<label>Leave type
        <select name="leaveTypeId" required value={type} onChange={e=>setType(e.target.value)}>
          <option value="" disabled>Select leave type</option>
          {types.map(t=><option key={t.id} value={t.id}>{t.name} ({t.code}){t.tracksBalance?` — ${t.available} day(s) available`:''}{t.paid?'':' · Unpaid'}</option>)}
        </select>
      </label>}
      {sel?.tracksBalance&&<div className="info-strip" role="status">
        <CalendarDays size={15}/>
        <span><strong>{sel.available}</strong> available{sel.annualEntitlement?` of ${sel.annualEntitlement}`:''} · Balance <strong>{sel.balance}</strong>{sel.pending>0?` · ${sel.pending} pending`:''}</span>
      </div>}
      <div className="sub-grid-2">
        <label>From date<input name="from" type="date" required value={from} onChange={e=>{setFrom(e.target.value);if(!to||e.target.value>to)setTo(e.target.value)}}/></label>
        <label>To date<input name="to" type="date" required min={from||undefined} value={to} onChange={e=>setTo(e.target.value)}/></label>
      </div>
      {span>0&&<p className="muted" style={{fontSize:12,margin:'-4px 0 12px'}}>Selected span: <strong>{span} calendar day(s)</strong> (non-working days excluded on submission)</p>}
      <label>Reason<textarea name="reason" maxLength={500} required placeholder="Brief note for your reporting manager…"/></label>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </form>
    <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
      <button className="button" type="button" onClick={onClose}>Cancel</button>
      <button className="button primary" form="apply-leave" disabled={busy}>{busy?'Submitting…':'Submit request'}</button>
    </div>
  </Dialog>;
}
