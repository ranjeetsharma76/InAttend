import {Check,X} from 'lucide-react';
import {useState} from 'react';
import {api} from '../api';
import {Dialog} from '../components/ui';
import {shortDate} from '../lib/time';
import {go} from '../lib/router';

export type ApprovalItem={id:string;display_name:string;category:string;submitted_at:string;target_date?:string|null;scope:string};
const categories:Record<string,{label:string;short:string;path:string}>={
 leave:{label:'Leave',short:'Lv',path:'leave'},
 regularizations:{label:'Regularization',short:'Reg',path:'regularizations'},
 workModes:{label:'WFH / On-Duty',short:'WFH',path:'work-modes'},
 holidays:{label:'Optional holiday',short:'Hol',path:'holidays'},
 compOff:{label:'Comp-off',short:'CO',path:'comp-off'},
 overtime:{label:'Overtime',short:'OT',path:'overtime'},
 swaps:{label:'Shift swap',short:'Swap',path:'swaps'},
 expenses:{label:'Expense',short:'Exp',path:'expenses'},
 loans:{label:'Loan',short:'Loan',path:'loans'},
};
const CHIP_ORDER=Object.keys(categories);

function shortDayMonth(iso?:string|null):string{
 if(!iso)return '—';
 const text=shortDate(iso.slice(0,10));
 return text.replace(/\s+\d{4}$/,'');
}

export function ManagerApprovalPreview({items,onDone,total,counts}:{items:ApprovalItem[];onDone:()=>void;total:number;counts:Record<string,number>}){
 const [choice,setChoice]=useState<{item:ApprovalItem;approve:boolean}|null>(null),[reason,setReason]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [filter,setFilter]=useState('all');
 async function decide(){
  if(!choice||!reason.trim())return;const {item,approve}=choice,config=categories[item.category];if(!config)return;
  const decision=approve?(item.category==='loans'?'Manager Approved':'Approved'):'Rejected';
  const payload=['expenses','loans'].includes(item.category)?{decision,note:reason.trim()}:{decision,reason:reason.trim()};
  setBusy(true);setError('');try{await api(`/team/${config.path}/${item.id}/decision`,{method:'POST',body:JSON.stringify(payload)});setChoice(null);setReason('');window.dispatchEvent(new Event('inattend:approvals-changed'));onDone()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 const filtered=items.filter(item=>filter==='all'||item.category===filter);
 const shown=filtered.slice(0,5);
 const remaining=Math.max(0,total-shown.length);
 const activeOpts=CHIP_ORDER.filter(key=>(counts[key]||0)>0);
 return <>
  <div className="mgr-filter-row">
   <select className="mgr-filter-select" aria-label="Filter pending approvals" value={filter} onChange={e=>setFilter(e.target.value)}>
    <option value="all">All ({total})</option>
    {activeOpts.map(key=>(
     <option key={key} value={key}>{categories[key].short} ({counts[key]})</option>
    ))}
   </select>
  </div>
  <ul className="mgr-appr-list">{shown.map(item=>{
   const cat=categories[item.category]||{label:item.category,short:item.category.slice(0,3),path:''};
   const dateStr=shortDayMonth(item.target_date||item.submitted_at);
   const tip=`${item.display_name} · ${cat.label} · ${item.scope} · Submitted ${shortDate(item.submitted_at.slice(0,10))}`;
   return (
    <li key={`${item.category}:${item.id}`} className="mgr-appr-row" title={tip}>
     <span className="mgr-appr-left">
      <strong className="mgr-appr-name">{item.display_name}</strong>
      <span className="mgr-type-pill">{cat.short}</span>
      <span className="mgr-appr-date mono">{dateStr}</span>
     </span>
     <span className="mgr-appr-actions">
      <button type="button" className="btn-icon-approve" aria-label={`Approve ${item.display_name} ${cat.label}`} title={`Approve ${item.display_name} (${cat.label})`} onClick={()=>{setReason('');setError('');setChoice({item,approve:true})}}>
       <Check size={13} strokeWidth={2.4}/>
      </button>
      <button type="button" className="btn-icon-reject" aria-label={`Reject ${item.display_name} ${cat.label}`} title={`Reject ${item.display_name} (${cat.label})`} onClick={()=>{setReason('');setError('');setChoice({item,approve:false})}}>
       <X size={13} strokeWidth={2.4}/>
      </button>
     </span>
    </li>
   );
  })}</ul>
  {filter!=='all'&&!shown.length&&<p className="muted mgr-empty-note">None in loaded preview. Open inbox →</p>}
  {remaining>0&&<button type="button" className="link mgr-more-link" onClick={()=>go('manager','approvals')}>+{remaining} more in inbox →</button>}
  <Dialog open={!!choice} onClose={()=>setChoice(null)} title={`${choice?.approve?'Approve':'Reject'} ${categories[choice?.item.category||'']?.label||'request'}`} sub={choice?.item.display_name} footer={<><button className="button" onClick={()=>setChoice(null)}>Cancel</button><button className={`button ${choice?.approve?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void decide()}>{busy?'Saving…':choice?.approve?'Approve':'Reject'}</button></>}>
   <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={300} required/></label>{error&&<div className="alert error" role="alert">{error}</div>}
  </Dialog>
 </>;
}
