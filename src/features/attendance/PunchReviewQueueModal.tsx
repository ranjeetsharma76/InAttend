import {AlertTriangle,Camera,Check,ShieldAlert,X} from 'lucide-react';
import {useState} from 'react';
import {api} from '../../api';
import {notifyToast} from '../../components/Toast';
import {DataGrid,Dialog,ErrorState,Loading,Pill,useData} from '../../components/ui';
import {dateTime,fullDate} from '../../lib/time';

export type ReviewQueuePunch={
  id:string;
  employee_id:string;
  employee_number:string;
  display_name:string;
  occurred_at:string;
  attendance_date:string;
  direction:string;
  capture_method?:string;
  is_mock_location:boolean;
  gps_accuracy_m:number|null;
  outside_geofence_m:number|null;
  review_status:'REVIEW_PENDING'|'APPROVED'|'REJECTED';
  reviewFlags:string[];
  review_note:string|null;
  row_version:number;
  has_selfie:boolean;
};

const flagLabel=(f:string)=>{
  if(f==='DEVICE_MISMATCH')return 'Device mismatch';
  if(f==='MOCK_LOCATION')return 'Mock GPS';
  if(f==='LOW_GPS_ACCURACY')return 'Low accuracy';
  if(f==='OUTSIDE_GEOFENCE')return 'Outside geofence';
  if(f==='MISSING_PAIR_PUNCH')return 'Unpaired punch';
  return f;
};

export function PunchReviewQueueModal({
  open,
  onClose,
  onReviewed,
}:{
  open:boolean;
  onClose:()=>void;
  onReviewed:()=>void;
}){
  const [filter,setFilter]=useState<'REVIEW_PENDING'|'APPROVED'|'REJECTED'|'ALL'>('REVIEW_PENDING');
  const queue=useData(()=>open?api<ReviewQueuePunch[]>(`/attendance/review-queue?status=${filter}`):Promise.resolve([] as ReviewQueuePunch[]),[open,filter]);
  const [selected,setSelected]=useState<{punch:ReviewQueuePunch;decision:'APPROVED'|'REJECTED'}|null>(null);
  const [reason,setReason]=useState('');
  const [selfiePreview,setSelfiePreview]=useState<{url:string;label:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  async function viewSelfie(p:ReviewQueuePunch){
    setErr('');
    try{
      const res=await api<{signedUrl:string}>(`/attendance/punches/${p.id}/selfie-url`);
      setSelfiePreview({url:res.signedUrl,label:`${p.display_name} · ${fullDate(p.attendance_date)} (${p.direction})`});
    }catch(e){
      setErr((e as Error).message);
    }
  }

  async function submitDecision(){
    if(!selected||!reason.trim()||busy)return;
    setBusy(true);setErr('');
    try{
      await api(`/attendance/punches/${selected.punch.id}/review`,{
        method:'POST',
        body:JSON.stringify({
          decision:selected.decision,
          reason:reason.trim(),
          rowVersion:selected.punch.row_version,
        }),
      });
      notifyToast(`Punch ${selected.decision==='APPROVED'?'approved':'rejected'} for ${selected.punch.display_name}.`,'ok');
      setSelected(null);
      setReason('');
      await queue.reload();
      onReviewed();
    }catch(e){
      setErr((e as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <>
    <Dialog
      open={open}
      onClose={onClose}
      title="Flagged punch review queue"
      sub="Review soft-flagged punches (device mismatch, mock location, low GPS accuracy, outside geofence, or unpaired) using signed photo evidence."
      footer={<button type="button" className="button" onClick={onClose}>Close</button>}
    >
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,marginBottom:12,flexWrap:'wrap'}}>
        <div className="seg-filter" role="group" aria-label="Filter punch review status">
          {(['REVIEW_PENDING','APPROVED','REJECTED','ALL'] as const).map(s=>(
            <button key={s} type="button" className={filter===s?'active':''} onClick={()=>setFilter(s)}>
              {s==='REVIEW_PENDING'?'Pending':s==='ALL'?'All':s}
            </button>
          ))}
        </div>
        <span className="muted tabular-nums" style={{fontSize:12}}>{(queue.data||[]).length} item(s)</span>
      </div>

      {err&&<div className="alert error" role="alert" style={{marginBottom:10}}>{err}</div>}
      {queue.loading?<Loading/>:queue.error?<ErrorState error={queue.error} retry={queue.reload}/>:(
        <DataGrid
          label="Flagged punch review queue"
          rows={queue.data||[]}
          rowKey={p=>p.id}
          empty="No flagged punches in this queue."
          columns={[
            {id:'emp',label:'Employee',render:p=><><strong>{p.display_name}</strong><small className="mono">{p.employee_number}</small></>},
            {id:'time',label:'Punch',render:p=><span className="mono tabular-nums">{dateTime(p.occurred_at)} · {p.direction}</span>},
            {id:'flags',label:'Signals',render:p=><><span className="inline-actions" style={{flexWrap:'wrap'}}>{p.reviewFlags.map(f=><Pill key={f} tone="warn">{flagLabel(f)}</Pill>)}</span>{p.gps_accuracy_m!=null&&<small>GPS accuracy: {p.gps_accuracy_m} m</small>}</>},
            {id:'selfie',label:'Evidence',render:p=>p.has_selfie?<button type="button" className="button sm" onClick={()=>void viewSelfie(p)}><Camera size={12}/>Selfie</button>:<span className="muted">No photo</span>},
            {id:'act',label:'Review',render:p=>p.review_status==='REVIEW_PENDING'?<span className="inline-actions">
              <button type="button" className="button sm primary" onClick={()=>{setErr('');setReason('');setSelected({punch:p,decision:'APPROVED'})}}><Check size={12}/>Approve</button>
              <button type="button" className="button sm danger" onClick={()=>{setErr('');setReason('');setSelected({punch:p,decision:'REJECTED'})}}><X size={12}/>Reject</button>
            </span>:<><Pill tone={p.review_status==='APPROVED'?'ok':'bad'}>{p.review_status}</Pill>{p.review_note&&<small>{p.review_note}</small>}</>},
          ]}
        />
      )}
    </Dialog>

    <Dialog
      open={!!selected}
      onClose={()=>setSelected(null)}
      title={`${selected?.decision==='APPROVED'?'Approve':'Reject'} flagged punch`}
      sub={selected?`${selected.punch.display_name} · ${dateTime(selected.punch.occurred_at)} · v${selected.punch.row_version}`:''}
      footer={<>
        <button type="button" className="button" onClick={()=>setSelected(null)}>Cancel</button>
        <button type="button" className={`button ${selected?.decision==='APPROVED'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void submitDecision()}>
          {busy?'Saving…':selected?.decision==='APPROVED'?'Approve punch':'Reject punch'}
        </button>
      </>}
    >
      <div className="info-strip" style={{marginBottom:10,display:'flex',alignItems:'center',gap:8}}>
        <AlertTriangle size={14}/>
        <span>Flags: <strong>{selected?.punch.reviewFlags.map(flagLabel).join(', ')||'Anomaly'}</strong></span>
      </div>
      <label>Audit decision note (required)
        <textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="Verified gate photo and team lead confirmation"/>
      </label>
      {err&&<div className="alert error" role="alert" style={{marginTop:8}}><ShieldAlert size={13}/> {err}</div>}
    </Dialog>

    <Dialog open={!!selfiePreview} onClose={()=>setSelfiePreview(null)} title="Signed selfie evidence" sub={selfiePreview?.label} footer={<button type="button" className="button primary" onClick={()=>setSelfiePreview(null)}>Close</button>}>
      {selfiePreview&&<div style={{display:'grid',placeItems:'center',padding:'8px 0'}}>
        <img src={selfiePreview.url} alt={selfiePreview.label} style={{maxWidth:'100%',maxHeight:340,borderRadius:10,border:'1px solid var(--line)'}}/>
        <small className="muted" style={{marginTop:6}}>Private disk storage · short-lived 5-minute HMAC signed URL</small>
      </div>}
    </Dialog>
  </>;
}
