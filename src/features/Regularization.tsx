import {useState} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {dateTime,tz} from '../lib/time';

type Request={id:string;display_name?:string;occurred_at:string;direction:string;reason:string;status:string;decision_reason:string|null};
export function MyRegularization({open,onClose,onChanged}:{open:boolean;onClose:()=>void;onChanged:()=>void}){
 const [when,setWhen]=useState(''),[direction,setDirection]=useState('IN'),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const list=useData(()=>api<Request[]>('/self/regularizations'),[open]);
 async function submit(){setError('');setBusy(true);try{await api('/self/regularizations',{method:'POST',body:JSON.stringify({occurredAt:new Date(when).toISOString(),direction,reason})});setWhen('');setReason('');await list.reload();onChanged()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <Dialog open={open} onClose={onClose} title="Request a missed punch" sub={`Enter the time in your browser time zone (${tz}). Your reporting manager must decide the request.`} footer={<><button className="button" onClick={onClose}>Close</button><button className="button primary" disabled={busy||!when||!reason.trim()} onClick={()=>void submit()}>Submit request</button></>}>
  <label>Punch date and time<input type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)} /></label><label>Direction<select value={direction} onChange={e=>setDirection(e.target.value)}><option>IN</option><option>OUT</option></select></label><label>Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>{error&&<div className="alert error" role="alert">{error}</div>}
  {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:<DataGrid label="My regularization requests" rows={list.data||[]} rowKey={r=>r.id} empty="No requests yet." columns={[{id:'time',label:'Punch time',render:r=>dateTime(r.occurred_at)},{id:'direction',label:'Direction',render:r=>r.direction},{id:'status',label:'Status',render:r=><><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</>}]}/>}
 </Dialog>;
}
export function TeamRegularizations(){
 const list=useData(()=>api<Request[]>('/team/regularizations'),[]),[selected,setSelected]=useState<Request|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function decide(decision:'Approved'|'Rejected'){if(!selected)return;setBusy(true);setError('');try{await api(`/team/regularizations/${selected.id}/decision`,{method:'POST',body:JSON.stringify({decision,reason})});setSelected(null);setReason('');await list.reload()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 const pending=(list.data||[]).filter(r=>r.status==='Pending');
 return <><Panel title="Missed-punch requests" sub="Approving adds an auditable punch; existing punches are retained.">{list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:<DataGrid label="Pending missed-punch requests" rows={pending} rowKey={r=>r.id} empty="No pending missed-punch requests." columns={[{id:'employee',label:'Employee',render:r=>r.display_name},{id:'time',label:'Proposed time',render:r=>dateTime(r.occurred_at)},{id:'direction',label:'Direction',render:r=>r.direction},{id:'reason',label:'Reason',render:r=>r.reason},{id:'review',label:'Action',render:r=><button className="button sm" onClick={()=>setSelected(r)}>Review</button>}]}/>}</Panel>
 <Dialog open={!!selected} onClose={()=>{setSelected(null);setError('');setReason('')}} title="Review missed punch" sub={selected?`${selected.display_name} · ${dateTime(selected.occurred_at)} · ${selected.direction}`:''} footer={<><button className="button" onClick={()=>setSelected(null)}>Cancel</button><button className="button danger" disabled={busy||!reason.trim()} onClick={()=>void decide('Rejected')}>Reject</button><button className="button primary" disabled={busy||!reason.trim()} onClick={()=>void decide('Approved')}>Approve</button></>}>
  <p>{selected?.reason}</p><label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>{error&&<div className="alert error" role="alert">{error}</div>}
 </Dialog></>;
}
