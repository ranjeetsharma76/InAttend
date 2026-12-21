import {useState,type FormEvent} from 'react';
import {Dialog} from '../../../components/ui';
import {api} from '../../../api';

type Target={id:string;rowVersion:number;archivedAt:string|null};
export function ArchiveDialog({target,base,onClose,onSaved}:{target:Target|null;base:string;onClose:()=>void;onSaved:()=>void}){
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const restore=Boolean(target?.archivedAt);
 async function submit(event:FormEvent){
  event.preventDefault();if(!target)return;setBusy(true);setError('');
  try{await api(`${base}/${target.id}/${restore?'restore':'archive'}`,{method:'POST',body:JSON.stringify({rowVersion:target.rowVersion,reason})});setReason('');onSaved()}
  catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 return <Dialog open={!!target} onClose={onClose} title={restore?'Restore record':'Archive record'}>
  <form onSubmit={submit} className="space-y-3">
   <p>{restore?'The record will return to its previous enabled state.':'Archiving disables the record while retaining its history.'}</p>
   {!restore&&base.endsWith('code-mappings')&&<p>Archiving a company mapping can make an organization-wide default effective.</p>}
   <label className="field"><span>Reason</span><textarea required maxLength={400} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   {error&&<div className="alert error" role="alert">{error}</div>}
   <div className="flex justify-end gap-2"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" type="submit" disabled={busy}>{busy?'Saving…':restore?'Restore':'Archive'}</button></div>
  </form>
 </Dialog>;
}
