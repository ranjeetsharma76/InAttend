import type {FormEvent} from 'react';
import {Dialog} from '../../../components/ui';
import type {DlqItem} from './types';

type Props={inspect:DlqItem|null;dismiss:DlqItem|null;reason:string;busy:boolean;onCloseInspect:()=>void;onCloseDismiss:()=>void;onReason:(value:string)=>void;onDismiss:(event:FormEvent)=>void};
export function DlqDialogs({inspect,dismiss,reason,busy,onCloseInspect,onCloseDismiss,onReason,onDismiss}:Props){
 let payload='';if(inspect){try{payload=JSON.stringify(JSON.parse(inspect.raw_row_json||'{}'),null,2)}catch{payload=inspect.raw_row_json||''}}
 return <>
  <Dialog open={!!inspect} onClose={onCloseInspect} title="Quarantined Row Payload">{inspect&&<div className="space-y-2 text-xs"><div className="mono text-slate-600">Row #{inspect.row_number} · {inspect.error_code}</div><pre className="bg-slate-950 text-slate-100 rounded p-3 overflow-x-auto text-xs mono max-h-80">{payload}</pre></div>}</Dialog>
  <Dialog open={!!dismiss} onClose={onCloseDismiss} title="Dismiss Quarantined Row"><form onSubmit={onDismiss} className="space-y-3"><p className="text-xs text-slate-600">Provide an audit justification to close row #{dismiss?.row_number} without re-importing.</p><label className="field"><span>Dismissal Reason</span><input required minLength={3} value={reason} onChange={e=>onReason(e.target.value)} placeholder="Superseded by subsequent HRIS delta file" /></label><div className="flex justify-end gap-2"><button type="button" className="button" onClick={onCloseDismiss}>Cancel</button><button type="submit" className="button primary" disabled={busy}>Confirm Dismiss</button></div></form></Dialog>
 </>;
}
