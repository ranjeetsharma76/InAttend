import {Camera,Check,ShieldAlert,X} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../../api';
import {notifyToast} from '../../components/Toast';
import {Pill} from '../../components/ui';
import {qs} from '../../lib/time';
import type {ReviewQueuePunch} from './PunchReviewQueueModal';

export function PunchReviewDrawerSection({
  employeeId,
  date,
  onReviewed,
}:{
  employeeId:string;
  date:string;
  onReviewed?:()=>void;
}){
  const [items,setItems]=useState<ReviewQueuePunch[]>([]);
  const [loading,setLoading]=useState(false);
  const [noteById,setNoteById]=useState<Record<string,string>>({});
  const [selfieUrls,setSelfieUrls]=useState<Record<string,string>>({});
  const [busyId,setBusyId]=useState('');
  const [err,setErr]=useState('');

  async function load(){
    setLoading(true);
    setErr('');
    try{
      const rows=await api<ReviewQueuePunch[]>(`/attendance/review-queue?${qs({status:'ALL',employeeId,from:date,to:date})}`);
      setItems(rows||[]);
    }catch{
      setItems([]);
    }finally{
      setLoading(false);
    }
  }

  useEffect(()=>{
    void load();
  },[employeeId,date]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadSelfie(id:string){
    try{
      const res=await api<{signedUrl:string}>(`/attendance/punches/${id}/selfie-url`);
      setSelfieUrls(prev=>({...prev,[id]:res.signedUrl}));
    }catch(e){
      setErr((e as Error).message);
    }
  }

  async function review(p:ReviewQueuePunch,decision:'APPROVED'|'REJECTED'){
    const reason=(noteById[p.id]||'').trim()||(decision==='APPROVED'?'Verified in attendance heatmap':'Rejected anomaly punch');
    setBusyId(p.id);setErr('');
    try{
      await api(`/attendance/punches/${p.id}/review`,{
        method:'POST',
        body:JSON.stringify({decision,reason,rowVersion:p.row_version}),
      });
      notifyToast(`Punch ${decision==='APPROVED'?'approved':'rejected'}.`,'ok');
      await load();
      onReviewed?.();
    }catch(e){
      setErr((e as Error).message);
    }finally{
      setBusyId('');
    }
  }

  if(loading)return <div className="muted" style={{fontSize:11}}>Checking flagged punches…</div>;
  if(!items.length)return null;

  return <div style={{borderTop:'1px solid var(--line)',paddingTop:10,display:'grid',gap:8}}>
    <div style={{display:'flex',alignItems:'center',gap:6,fontSize:12,fontWeight:700,color:'var(--text)'}}>
      <ShieldAlert size={13} color="#d97706"/>
      <span>Flagged Punch Signals ({items.length})</span>
    </div>
    {err&&<div className="alert error" role="alert" style={{margin:0,fontSize:11}}>{err}</div>}
    {items.map(p=>(
      <div key={p.id} style={{border:'1px solid var(--line)',borderRadius:8,padding:9,background:'var(--surface-2)',display:'grid',gap:6,fontSize:11}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:6}}>
          <strong className="mono">{p.direction} · {new Date(p.occurred_at).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hour12:true})}</strong>
          <Pill tone={p.review_status==='APPROVED'?'ok':p.review_status==='REJECTED'?'bad':'warn'}>{p.review_status}</Pill>
        </div>
        <div style={{display:'flex',flexWrap:'wrap',gap:4}}>
          {p.reviewFlags.map(f=><span key={f} className="code" style={{fontSize:10}}>{f}</span>)}
        </div>
        {p.has_selfie&&(
          selfieUrls[p.id]
            ?<img src={selfieUrls[p.id]} alt="Signed punch selfie" style={{width:'100%',maxHeight:130,objectFit:'cover',borderRadius:6,border:'1px solid var(--line)'}}/>
            :<button type="button" className="button sm" onClick={()=>void loadSelfie(p.id)} style={{justifyContent:'center'}}><Camera size={12}/>Load signed selfie</button>
        )}
        {p.review_status==='REVIEW_PENDING'&&(
          <>
            <input
              value={noteById[p.id]||''}
              onChange={e=>setNoteById(prev=>({...prev,[p.id]:e.target.value}))}
              placeholder="Review note…"
              maxLength={240}
              style={{fontSize:11,padding:'5px 8px'}}
            />
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:6}}>
              <button type="button" className="button sm primary" disabled={busyId===p.id} onClick={()=>void review(p,'APPROVED')} style={{justifyContent:'center'}}><Check size={12}/>Approve</button>
              <button type="button" className="button sm danger" disabled={busyId===p.id} onClick={()=>void review(p,'REJECTED')} style={{justifyContent:'center'}}><X size={12}/>Reject</button>
            </div>
          </>
        )}
      </div>
    ))}
  </div>;
}
