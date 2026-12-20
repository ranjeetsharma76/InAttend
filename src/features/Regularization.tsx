import {Briefcase,Check,Clock3,FileEdit,MapPin,ShieldCheck,Users,X} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api,apiText} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {notifyToast} from '../components/Toast';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {dateTime,shortDate,tz,ymd} from '../lib/time';
import {BulkRegularizationModal} from './BulkRegularizationModal';

export type RegularizationCategory='forgot_punch'|'biometric_issue'|'shift_mismatch'|'early_leave'|'strike_bandh'|'company_event'|'weather_outage'|'client_visit'|'plant_remote_visit'|'training'|'official_travel'|'custom';

export const REGULARIZATION_CATEGORIES:{value:RegularizationCategory;label:string;needsLocation?:boolean;defaultFullDay?:boolean}[]=[
  {value:'forgot_punch',label:'Forgot to punch'},
  {value:'biometric_issue',label:'Biometric / Device offline'},
  {value:'shift_mismatch',label:'Shift Mismatch / Alternate Shift'},
  {value:'early_leave',label:'Early Leave / Departure'},
  {value:'strike_bandh',label:'Strike / Bandh / Transit Shutdown',needsLocation:true,defaultFullDay:true},
  {value:'company_event',label:'Company Event / Town Hall / All-Hands',needsLocation:true},
  {value:'weather_outage',label:'Weather / Power / Network Outage',needsLocation:true},
  {value:'client_visit',label:'Client / Customer visit',needsLocation:true,defaultFullDay:true},
  {value:'plant_remote_visit',label:'Plant / Remote office visit',needsLocation:true,defaultFullDay:true},
  {value:'training',label:'Training / Workshop / Conference',needsLocation:true,defaultFullDay:true},
  {value:'official_travel',label:'Official / Field travel',needsLocation:true,defaultFullDay:true},
  {value:'custom',label:'Custom reason'}
];

export function categoryLabel(cat?:string|null){
  return REGULARIZATION_CATEGORIES.find(c=>c.value===cat)?.label||'Forgot to punch';
}

type Request={
  id:string;display_name?:string;employee_number?:string;
  occurred_at:string;direction:string;
  request_mode?:'single'|'full_day'|'partial_hours';pair_out_at?:string|null;
  category?:string|null;location_note?:string|null;
  reason:string;status:string;decision_reason:string|null;
  auto_approved?:number;rule_matched?:string|null;policy_id?:string|null;
};

type PolicyEval={
  hasPolicy:boolean;
  allowed:boolean;
  autoApprove:boolean;
  policyName:string|null;
  ruleMatched:string;
  decisionReason?:string;
  reason?:string;
  usage?:{totalAutoUsed:number;missedAutoUsed:number;monthlyLimit:number|null};
};

type SelfPolicyResponse={
  policy:{id:string;name:string;monthly_auto_approve_limit:number;missed_punch_window_days:number;shift_mismatch_tolerance_minutes:number;strike_window_days:number}|null;
  usage:{totalAutoUsed:number;missedAutoUsed:number};
};

function fmtTimeShort(iso:string){
  try{return new Date(iso).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}catch{return iso.slice(11,16)}
}

export function MyRegularization({open,onClose,onChanged,defaultDate}:{open:boolean;onClose:()=>void;onChanged:()=>void;defaultDate?:string}){
  const [requestMode,setRequestMode]=useState<'single'|'full_day'|'partial_hours'>('single');
  const [date,setDate]=useState('');
  const [inTime,setInTime]=useState('09:00');
  const [outTime,setOutTime]=useState('18:00');
  const [direction,setDirection]=useState<'IN'|'OUT'>('OUT');
  const [category,setCategory]=useState<RegularizationCategory>('forgot_punch');
  const [locationNote,setLocationNote]=useState('');
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [policyInfo,setPolicyInfo]=useState<SelfPolicyResponse|null>(null);
  const [policyEval,setPolicyEval]=useState<PolicyEval|null>(null);

  useEffect(()=>{
    if(!open)return;
    setError('');
    setDate(defaultDate||ymd(new Date()));
    setRequestMode('single');
    setDirection('OUT');
    setInTime('09:00');
    setOutTime('18:00');
    setCategory('forgot_punch');
    setLocationNote('');
    setReason('');
    setPolicyEval(null);
    let alive=true;
    api<SelfPolicyResponse>('/self/regularizations/policy')
      .then(res=>{if(alive)setPolicyInfo(res)})
      .catch(()=>{if(alive)setPolicyInfo(null)});
    return ()=>{alive=false};
  },[open,defaultDate]);

  useEffect(()=>{
    if(!open||!date)return;
    const isPaired=requestMode==='full_day'||requestMode==='partial_hours';
    const primaryTime=isPaired?inTime:(direction==='IN'?inTime:outTime);
    const startInstant=new Date(`${date}T${primaryTime}`);
    if(Number.isNaN(startInstant.getTime()))return;
    let outOccurredAt:string|undefined;
    if(isPaired){
      const endInstant=new Date(`${date}T${outTime}`);
      if(Number.isNaN(endInstant.getTime())||endInstant.getTime()<=startInstant.getTime()){
        setPolicyEval(null);
        return;
      }
      outOccurredAt=endInstant.toISOString();
    }
    let alive=true;
    const t=setTimeout(()=>{
      api<PolicyEval>('/self/regularizations/evaluate',{
        method:'POST',
        body:JSON.stringify({
          requestMode,
          occurredAt:startInstant.toISOString(),
          outOccurredAt,
          direction:isPaired?'IN':direction,
          category,
          locationNote:locationNote.trim()
        })
      }).then(res=>{if(alive)setPolicyEval(res)}).catch(()=>{if(alive)setPolicyEval(null)});
    },180);
    return ()=>{alive=false;clearTimeout(t)};
  },[open,date,inTime,outTime,direction,requestMode,category,locationNote]);

  function onCategoryChange(next:RegularizationCategory){
    setCategory(next);
    if(next==='early_leave'){
      setRequestMode('partial_hours');
      setInTime('15:00');
      setOutTime('18:00');
      return;
    }
    const meta=REGULARIZATION_CATEGORIES.find(c=>c.value===next);
    if(meta?.defaultFullDay)setRequestMode('full_day');
  }

  async function submit(){
    setError('');setBusy(true);
    try{
      if(!date)throw new Error('Select a date.');
      const isPaired=requestMode==='full_day'||requestMode==='partial_hours';
      const primaryTime=isPaired?inTime:(direction==='IN'?inTime:outTime);
      const startInstant=new Date(`${date}T${primaryTime}`);
      if(Number.isNaN(startInstant.getTime()))throw new Error('Enter a valid punch time.');
      let outOccurredAt:string|undefined;
      if(isPaired){
        const endInstant=new Date(`${date}T${outTime}`);
        if(Number.isNaN(endInstant.getTime()))throw new Error('Enter a valid OUT time.');
        if(endInstant.getTime()<=startInstant.getTime())throw new Error('OUT time must be after IN time.');
        outOccurredAt=endInstant.toISOString();
      }
      const res=await api<{id:string;status:string;autoApproved?:boolean;decisionReason?:string|null}>('/self/regularizations',{
        method:'POST',
        body:JSON.stringify({
          requestMode,
          occurredAt:startInstant.toISOString(),
          outOccurredAt,
          direction:isPaired?'IN':direction,
          category,
          locationNote:locationNote.trim(),
          reason:reason.trim()
        })
      });
      notifyToast(
        res.autoApproved
          ?'Regularization auto-approved by company policy and punch(es) recorded.'
          :'Regularization request submitted for manager approval.',
        res.autoApproved?'ok':'info'
      );
      onChanged();
      onClose();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  const catMeta=REGULARIZATION_CATEGORIES.find(c=>c.value===category);

  return <Dialog wide open={open} onClose={onClose} title="Regularize Attendance" sub={`Correct a missed punch, shift mismatch, partial-hours disruption, or full-day visit (${tz}).`} footer={<>
    <button className="button" onClick={onClose}>Cancel</button>
    <button className="button primary" disabled={busy||!date||!reason.trim()||(policyEval?.hasPolicy&&!policyEval.allowed)} onClick={()=>void submit()}>{busy?'Submitting…':policyEval?.autoApprove?'Submit & Auto-Approve':'Submit Regularization'}</button>
  </>}>
    <div className="sub-pills" style={{marginBottom:12}} role="tablist" aria-label="Regularization mode">
      <button type="button" role="tab" aria-selected={requestMode==='single'} className={`sub-pill ${requestMode==='single'?'active':''}`} onClick={()=>setRequestMode('single')}><Clock3 size={13}/>Single Missed Punch</button>
      <button type="button" role="tab" aria-selected={requestMode==='partial_hours'} className={`sub-pill ${requestMode==='partial_hours'?'active':''}`} onClick={()=>{setRequestMode('partial_hours');setInTime('15:00');setOutTime('18:00')}}><Clock3 size={13}/>Few Hours (Disruption / Early Leave)</button>
      <button type="button" role="tab" aria-selected={requestMode==='full_day'} className={`sub-pill ${requestMode==='full_day'?'active':''}`} onClick={()=>{setRequestMode('full_day');setInTime('09:00');setOutTime('18:00')}}><Briefcase size={13}/>Full Day (IN &amp; OUT)</button>
    </div>

    {policyInfo?.policy&&policyEval?.hasPolicy&&(
      <div
        className={!policyEval.allowed?'alert error':policyEval.autoApprove?'alert':'info-strip'}
        role="status"
        style={{marginBottom:12,display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,flexWrap:'wrap',fontSize:12.5}}
      >
        <span style={{display:'inline-flex',alignItems:'center',gap:6}}>
          <ShieldCheck size={14}/>
          <span>
            <strong>{policyEval.allowed?(policyEval.autoApprove?'Eligible for Instant Auto-Approval':'Manager Approval Required'):'Outside Policy Window'}:</strong>{' '}
            {policyEval.allowed?policyEval.decisionReason:policyEval.reason}
          </span>
        </span>
        {policyEval.usage?.monthlyLimit!=null&&(
          <span className="mono" style={{fontSize:11.5}}>
            Auto quota: {policyEval.usage.totalAutoUsed}/{policyEval.usage.monthlyLimit} used this month
          </span>
        )}
      </div>
    )}

    <div className="sub-grid-2">
      <label>Attendance date<input type="date" value={date} max={ymd(new Date())} onChange={e=>setDate(e.target.value)} required/></label>
      <label>Reason category
        <select value={category} onChange={e=>onCategoryChange(e.target.value as RegularizationCategory)}>
          {REGULARIZATION_CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
    </div>

    {requestMode==='single'?
      <div className="sub-grid-2">
        <label>Missing punch type
          <select value={direction} onChange={e=>setDirection(e.target.value as 'IN'|'OUT')}>
            <option value="IN">Clock IN (Arrival)</option>
            <option value="OUT">Clock OUT (Departure)</option>
          </select>
        </label>
        <label>Actual punch time
          <input type="time" value={direction==='IN'?inTime:outTime} onChange={e=>direction==='IN'?setInTime(e.target.value):setOutTime(e.target.value)} required/>
        </label>
      </div>:
      <div className="sub-grid-2">
        <label>{requestMode==='partial_hours'?'Window start (IN / Resume)':'Work start (Clock IN)'}<input type="time" value={inTime} onChange={e=>setInTime(e.target.value)} required/></label>
        <label>{requestMode==='partial_hours'?'Window end (OUT)':'Work end (Clock OUT)'}<input type="time" value={outTime} onChange={e=>setOutTime(e.target.value)} required/></label>
      </div>
    }

    {catMeta?.needsLocation&&<label>Visit / Incident location (optional)
      <input value={locationNote} onChange={e=>setLocationNote(e.target.value)} maxLength={200} placeholder="e.g. Pune Plant, Client HQ — Mumbai, Metro Transit Route"/>
    </label>}

    <label>Remarks / Details
      <textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder={requestMode==='full_day'?'e.g. Attended full-day customer commissioning at Pune plant':requestMode==='partial_hours'?'e.g. Left early due to city transport strike / storm disruption':'e.g. Forgot to punch out at main gate after evening meeting'}/>
    </label>
    <p className="muted" style={{fontSize:11.5,margin:'4px 0 0'}}>Use <strong>Regularize Attendance</strong> for past dates. For planned future remote work or visits, use <strong>WFH / On-Duty</strong>.</p>
    {error&&<div className="alert error" role="alert">{error}</div>}
  </Dialog>;
}

export function MyRegularizationList({onRequest,refreshKey}:{onRequest:(date?:string)=>void;refreshKey?:number}){
  const list=useData(()=>api<Request[]>('/self/regularizations'),[refreshKey]);
  return <Panel
    title="Attendance regularizations"
    sub="Submit single missed punches, shift-mismatch corrections, partial-hours disruptions, or full-day visits."
    actions={<button className="button primary sm" onClick={()=>onRequest()}><FileEdit size={13}/>Regularize Attendance</button>}
  >
    {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:(list.data||[]).length===0?
      <div className="empty-state">
        <div className="empty-state-icon"><Clock3 size={18}/></div>
        <h3>No attendance regularization requests</h3>
        <p>Missed a punch or worked on-site at a client, plant, or training session? Submit a request for your manager or policy engine to approve.</p>
        <button className="button primary sm" onClick={()=>onRequest()}><FileEdit size={13}/>Regularize Attendance</button>
      </div>:
      <DataGrid label="My attendance regularization requests" rows={list.data||[]} rowKey={r=>r.id} empty="No requests yet." columns={[
        {id:'time',label:'Date & Time',render:r=>(r.request_mode==='full_day'||r.request_mode==='partial_hours')&&r.pair_out_at
          ?<><strong className="mono">{shortDate(r.occurred_at.slice(0,10))}</strong><small className="mono">{fmtTimeShort(r.occurred_at)} – {fmtTimeShort(r.pair_out_at)}</small></>
          :<strong className="mono">{dateTime(r.occurred_at)}</strong>},
        {id:'type',label:'Type',render:r=>r.request_mode==='full_day'
          ?<Pill tone="violet">Full Day (IN+OUT)</Pill>
          :r.request_mode==='partial_hours'
            ?<Pill tone="info">Partial Hours</Pill>
            :<Pill tone={r.direction==='IN'?'ok':'info'}>Missed {r.direction}</Pill>},
        {id:'cat',label:'Category',render:r=><><span>{categoryLabel(r.category)}</span>{r.location_note&&<small><MapPin size={10} style={{display:'inline',marginRight:3}}/>{r.location_note}</small>}</>},
        {id:'reason',label:'Details',render:r=><span style={{whiteSpace:'normal',display:'block',maxWidth:260}}>{r.reason}</span>},
        {id:'status',label:'Status',render:r=><><span className="inline-actions"><Pill tone={statusTone(r.status)}>{r.status}</Pill>{Boolean(r.auto_approved)&&<Pill tone="ok">Auto-approved</Pill>}</span>{r.decision_reason&&<small>{r.decision_reason}</small>}</>}
      ]}/>}
  </Panel>;
}

export function TeamRegularizations({onDecided}:{onDecided?:()=>void}){
  const [filter,setFilter]=useState<'Pending'|'Approved'|'Rejected'|'All'>('Pending');
  const [page,setPage]=useState(1);
  const query=`/team/regularizations/paged?page=${page}&pageSize=25&status=${filter}`;
  const list=useData(()=>api<{items:Request[];total:number;page:number;totalPages:number;hasMore:boolean}>(query),[query]);
  async function exportCsv(){const csv=await apiText(query+'&export=true');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='regularizations-approvals.csv';a.click();URL.revokeObjectURL(url)}

  const [selected,setSelected]=useState<{req:Request;decision:'Approved'|'Rejected'}|null>(null);
  const [picked,setPicked]=useState<string[]>([]);
  const [bulk,setBulk]=useState<'Approved'|'Rejected'|null>(null);
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const [bulkApplyOpen,setBulkApplyOpen]=useState(false);

  async function decide(){
    if(!selected||!reason.trim())return;
    setBusy(true);setError('');setMsg('');
    try{
      await api(`/team/regularizations/${selected.req.id}/decision`,{method:'POST',body:JSON.stringify({decision:selected.decision,reason:reason.trim()})});
      setMsg(selected.decision==='Approved'?'Attendance regularization approved and verified punch record(s) added.':'Attendance regularization rejected.');
      setSelected(null);setReason('');
      await list.reload();
      onDecided?.();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  async function runBulk(){
    if(!bulk||!validPicked.length||!reason.trim())return;
    setBusy(true);setError('');setMsg('');
    try{
      const out=await api<{processed:number;skipped:{id:string;name?:string;error:string}[]}>('/team/regularizations/bulk-decision',{method:'POST',body:JSON.stringify({ids:validPicked,decision:bulk,reason:reason.trim()})});
      const skipNote=out.skipped.length?` · ${out.skipped.length} skipped (${out.skipped.map(s=>`${s.name||s.id.slice(0,6)}: ${s.error}`).join('; ')})`:'';
      setMsg(`${bulk} ${out.processed} attendance regularization request(s)${skipNote}`);
      setBulk(null);setReason('');setPicked([]);
      await list.reload();
      onDecided?.();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  const all=list.data?.items||[];
  const rows=all.filter(r=>filter==='All'||r.status===filter);
  const pendingIds=rows.filter(r=>r.status==='Pending').map(r=>r.id);
  const validPicked=picked.filter(id=>pendingIds.includes(id));
  const allChecked=pendingIds.length>0&&validPicked.length===pendingIds.length;

  return <>
    {msg&&<div className="alert" role="status">{msg}</div>}
    {error&&!selected&&!bulk&&<div className="alert error" role="alert">{error}</div>}
    <Panel
      title="Attendance regularization approvals"
      sub="Review single missed punches and full-day visit/training requests. Approving records verified attendance punch(es) automatically."
      actions={<span className="inline-actions">
        <button type="button" className="button sm primary" onClick={()=>setBulkApplyOpen(true)}><Users size={13}/>Bulk Regularize Team</button>
        <div className="seg-filter" role="group" aria-label="Filter regularization status">
          {(['Pending','Approved','Rejected','All'] as const).map(s=><button key={s} type="button" className={filter===s?'active':''} onClick={()=>{setFilter(s);setPage(1);setPicked([])}}>{s}</button>)}
        </div>
        <ExportMenu
          title="Attendance Regularization Approvals"
          subtitle={`Status: ${filter}`}
          filename={`regularization-approvals-${filter.toLowerCase()}`}
          rowCount={list.data?.total??0}
          disabled={!list.data?.total}
          onCustomCsv={exportCsv}
          csvSubtitle="All matching requests (.csv)"
          pdfSubtitle="Current page (.pdf)"
          getDataset={()=>({
            title:'Attendance Regularization Approvals',
            subtitle:`Status: ${filter}`,
            filename:`regularization-approvals-${filter.toLowerCase()}`,
            headers:['Employee','Date & Time','Type','Category','Location','Reason','Status','Decision Note'],
            rows:rows.map(r=>[
              r.display_name,
              (r.request_mode==='full_day'||r.request_mode==='partial_hours')&&r.pair_out_at
                ?`${r.occurred_at.slice(0,10)} (${fmtTimeShort(r.occurred_at)} - ${fmtTimeShort(r.pair_out_at)})`
                :dateTime(r.occurred_at),
              r.request_mode==='full_day'?'Full Day':r.request_mode==='partial_hours'?'Partial Hours':`Missed ${r.direction}`,
              categoryLabel(r.category),
              r.location_note||'',
              r.reason,
              r.status,
              r.decision_reason||''
            ])
          })}
        />
      </span>}
    >
      {validPicked.length>0&&<div className="bulk-bar" role="region" aria-label="Bulk regularization actions">
        <span><strong>{validPicked.length}</strong> request(s) selected</span>
        <span className="inline-actions">
          <button type="button" className="button sm primary" onClick={()=>{setError('');setReason('');setBulk('Approved')}}><Check size={13}/>Approve selected</button>
          <button type="button" className="button sm danger" onClick={()=>{setError('');setReason('');setBulk('Rejected')}}><X size={13}/>Reject selected</button>
          <button type="button" className="button sm" onClick={()=>setPicked([])}>Clear</button>
        </span>
      </div>}
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:rows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Clock3 size={18}/></div>
          <h3>No {filter==='All'?'':filter.toLowerCase()+' '}attendance regularization requests</h3>
          <p>{filter==='Pending'?'All attendance regularization requests from your reporting team have been handled.':'No matching requests found.'}</p>
        </div>:
        <div className="table-scroll" role="region" aria-label="Team attendance regularization requests" tabIndex={0}>
          <table>
            <thead><tr>
              <th style={{width:36}}>{pendingIds.length>0&&<input type="checkbox" checked={allChecked} onChange={()=>setPicked(allChecked?[]:pendingIds)} aria-label="Select all pending regularizations"/>}</th>
              <th>Employee</th><th>Date &amp; Time</th><th>Type</th><th>Category &amp; Details</th><th>Status</th><th/>
            </tr></thead>
            <tbody>
              {rows.map(r=><tr key={r.id}>
                <td>{r.status==='Pending'&&<input type="checkbox" checked={validPicked.includes(r.id)} onChange={()=>setPicked(c=>c.includes(r.id)?c.filter(x=>x!==r.id):[...c,r.id])} aria-label={`Select ${r.display_name}`}/>}</td>
                <td><strong>{r.display_name}</strong></td>
                <td className="mono">
                  {(r.request_mode==='full_day'||r.request_mode==='partial_hours')&&r.pair_out_at
                    ?<>{shortDate(r.occurred_at.slice(0,10))}<small>{fmtTimeShort(r.occurred_at)} – {fmtTimeShort(r.pair_out_at)}</small></>
                    :dateTime(r.occurred_at)}
                </td>
                <td>{r.request_mode==='full_day'?<Pill tone="violet">Full Day</Pill>:r.request_mode==='partial_hours'?<Pill tone="info">Partial Hours</Pill>:<Pill tone={r.direction==='IN'?'ok':'info'}>Missed {r.direction}</Pill>}</td>
                <td style={{whiteSpace:'normal',maxWidth:280}}>
                  <strong>{categoryLabel(r.category)}</strong>{r.location_note?` · ${r.location_note}`:''}
                  <small style={{whiteSpace:'normal'}}>{r.reason}</small>
                </td>
                <td><span className="inline-actions"><Pill tone={statusTone(r.status)}>{r.status}</Pill>{Boolean(r.auto_approved)&&<Pill tone="ok">Auto-approved</Pill>}</span>{r.decision_reason&&<small>{r.decision_reason}</small>}</td>
                <td>{r.status==='Pending'?<span className="inline-actions">
                  <button className="button sm primary" onClick={()=>{setError('');setReason('');setSelected({req:r,decision:'Approved'})}}><Check size={13}/>Approve</button>
                  <button className="button sm danger" onClick={()=>{setError('');setReason('');setSelected({req:r,decision:'Rejected'})}}><X size={13}/>Reject</button>
                </span>:'—'}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      {list.data&&<div className="pager"><span>Page {list.data.page} of {Math.max(1,list.data.totalPages)} · {list.data.total} requests</span><span className="nav"><button type="button" className="button sm" disabled={page<=1} onClick={()=>{setPicked([]);setPage(p=>p-1)}}>Previous</button><button type="button" className="button sm" disabled={!list.data.hasMore} onClick={()=>{setPicked([]);setPage(p=>p+1)}}>Next</button></span></div>}
    </Panel>

    <Dialog open={!!selected} onClose={()=>{setSelected(null);setError('');setReason('')}} title={`${selected?.decision==='Approved'?'Approve':'Reject'} attendance regularization`} sub={selected?`${selected.req.display_name} · ${categoryLabel(selected.req.category)} · ${selected.req.request_mode==='full_day'?'Full Day (IN+OUT)':`Missed ${selected.req.direction}`}`:''} footer={<>
      <button className="button" onClick={()=>setSelected(null)}>Cancel</button>
      <button className={`button ${selected?.decision==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void decide()}>{busy?'Saving…':selected?.decision==='Approved'?'Approve & record punch(es)':'Reject request'}</button>
    </>}>
      <p className="muted" style={{marginTop:0}}><strong>Employee details:</strong> {selected?.req.reason}{selected?.req.location_note?` (${selected.req.location_note})`:''}</p>
      <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder={selected?.decision==='Approved'?'Verified attendance / visit with team':'Insufficient details — please resubmit'}/></label>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>

    <Dialog open={!!bulk} onClose={()=>{setBulk(null);setError('');setReason('')}} title={`${bulk==='Approved'?'Approve':'Reject'} ${validPicked.length} regularization request(s)`} sub="Each approved request records verified punch(es) and writes an individual audit log entry." footer={<>
      <button className="button" onClick={()=>setBulk(null)}>Cancel</button>
      <button className={`button ${bulk==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void runBulk()}>{busy?'Processing…':`${bulk==='Approved'?'Approve':'Reject'} ${validPicked.length} request(s)`}</button>
    </>}>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Audited decision reason</h4>
        <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder={bulk==='Approved'?'Verified attendance with team leads':'Unable to verify — please attach details'}/></label>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>

    <BulkRegularizationModal
      open={bulkApplyOpen}
      onClose={()=>setBulkApplyOpen(false)}
      onApplied={async()=>{await list.reload();onDecided?.()}}
    />
  </>;
}

export type WorkModeRequest={id:string;employee_id?:string;display_name?:string;employee_number?:string;mode:'WFH'|'OnDuty';start_date:string;end_date:string;location_note:string|null;reason:string;status:string;submitted_at:string;decision_reason:string|null};

export function MyWorkModesList({onRequest,refreshKey}:{onRequest:()=>void;refreshKey?:number}){
  const list=useData(()=>api<WorkModeRequest[]>('/self/work-modes'),[refreshKey]);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const today=new Date().toISOString().slice(0,10);

  async function cancel(id:string){
    setErr('');setMsg('');
    try{await api(`/self/work-modes/${id}/cancel`,{method:'POST'});setMsg('Work mode request cancelled.');await list.reload()}
    catch(e){setErr((e as Error).message)}
  }

  return <>
    {msg&&<div className="alert" role="status">{msg}</div>}
    {err&&<div className="alert error" role="alert">{err}</div>}
    <Panel
      title="Planned WFH & On-Duty requests"
      sub="Pre-approved remote work or scheduled off-site client/field duty for today or upcoming dates."
      actions={<button className="button primary sm" onClick={onRequest}><FileEdit size={13}/>Request WFH / On-Duty</button>}
    >
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:(list.data||[]).length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Clock3 size={18}/></div>
          <h3>No WFH or On-Duty requests</h3>
          <p>Planning to work from home or visit a client site? Click any date on your calendar or request above.</p>
        </div>:
        <DataGrid label="My WFH and On-Duty requests" rows={list.data||[]} rowKey={r=>r.id} empty="No requests." columns={[
          {id:'mode',label:'Type',render:r=><Pill tone={r.mode==='WFH'?'violet':'info'}>{r.mode==='WFH'?'WFH':'On-Duty'}</Pill>},
          {id:'dates',label:'Dates',render:r=><span className="mono">{r.start_date}{r.end_date!==r.start_date?` – ${r.end_date}`:''}</span>},
          {id:'loc',label:'Location',render:r=>r.location_note||'—'},
          {id:'reason',label:'Reason',render:r=><span style={{whiteSpace:'normal',display:'block',maxWidth:280}}>{r.reason}</span>},
          {id:'status',label:'Status',render:r=><><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</>},
          {id:'act',label:'',render:r=>(r.status==='Pending'||(r.status==='Approved'&&r.start_date>=today))?<button className="button sm" onClick={()=>void cancel(r.id)}>Cancel</button>:'—'}
        ]}/>}
    </Panel>
  </>;
}

export function TeamWorkModes({onDecided}:{onDecided?:()=>void}){
  const [filter,setFilter]=useState<'Pending'|'Approved'|'Rejected'|'All'>('Pending');
  const [page,setPage]=useState(1);
  const query=`/team/work-modes/paged?page=${page}&pageSize=25&status=${filter}`;
  const list=useData(()=>api<{items:WorkModeRequest[];total:number;page:number;totalPages:number;hasMore:boolean}>(query),[query]);
  async function exportCsv(){const csv=await apiText(query+'&export=true');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='work-modes-approvals.csv';a.click();URL.revokeObjectURL(url)}

  const [selected,setSelected]=useState<{req:WorkModeRequest;decision:'Approved'|'Rejected'}|null>(null);
  const [picked,setPicked]=useState<string[]>([]);
  const [bulk,setBulk]=useState<'Approved'|'Rejected'|null>(null);
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  async function decide(){
    if(!selected||!reason.trim())return;
    setBusy(true);setError('');setMsg('');
    try{
      await api(`/team/work-modes/${selected.req.id}/decision`,{method:'POST',body:JSON.stringify({decision:selected.decision,reason:reason.trim()})});
      setMsg(`${selected.req.mode==='WFH'?'WFH':'On-Duty'} request ${selected.decision.toLowerCase()}.`);
      setSelected(null);setReason('');
      await list.reload();
      onDecided?.();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  async function runBulk(){
    if(!bulk||!validPicked.length||!reason.trim())return;
    setBusy(true);setError('');setMsg('');
    try{
      const out=await api<{processed:number;skipped:{id:string;name?:string;error:string}[]}>('/team/work-modes/bulk-decision',{method:'POST',body:JSON.stringify({ids:validPicked,decision:bulk,reason:reason.trim()})});
      const skipNote=out.skipped.length?` · ${out.skipped.length} skipped`:'';
      setMsg(`${bulk} ${out.processed} WFH / On-Duty request(s)${skipNote}`);
      setBulk(null);setReason('');setPicked([]);
      await list.reload();
      onDecided?.();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  const rows=list.data?.items||[];
  const pendingIds=rows.filter(r=>r.status==='Pending').map(r=>r.id);
  const validPicked=picked.filter(id=>pendingIds.includes(id));
  const allChecked=pendingIds.length>0&&validPicked.length===pendingIds.length;

  return <>
    {msg&&<div className="alert" role="status">{msg}</div>}
    {error&&!selected&&!bulk&&<div className="alert error" role="alert">{error}</div>}
    <Panel
      title="WFH & On-Duty approvals"
      sub="Review planned remote work and off-site client visit requests from your reporting team. Select multiple pending rows for bulk decisions."
      actions={<span className="inline-actions">
        <div className="seg-filter" role="group" aria-label="Filter WFH status">
          {(['Pending','Approved','Rejected','All'] as const).map(s=><button key={s} type="button" className={filter===s?'active':''} onClick={()=>{setFilter(s);setPage(1);setPicked([])}}>{s}</button>)}
        </div>
        <ExportMenu
          title="WFH & On-Duty Approvals"
          subtitle={`Status: ${filter}`}
          filename={`wfh-onduty-approvals-${filter.toLowerCase()}`}
          rowCount={list.data?.total??0}
          disabled={!list.data?.total}
          onCustomCsv={exportCsv}
          csvSubtitle="All matching requests (.csv)"
          pdfSubtitle="Current page (.pdf)"
          getDataset={()=>({
            title:'WFH & On-Duty Approvals',
            subtitle:`Status: ${filter}`,
            filename:`wfh-onduty-approvals-${filter.toLowerCase()}`,
            headers:['Employee','Code','Type','Start Date','End Date','Location','Reason','Status','Decision Note'],
            rows:rows.map(r=>[
              r.display_name,
              r.employee_number||'',
              r.mode==='WFH'?'WFH':'On-Duty',
              r.start_date,
              r.end_date,
              r.location_note||'',
              r.reason,
              r.status,
              r.decision_reason||''
            ])
          })}
        />
      </span>}
    >
      {validPicked.length>0&&<div className="bulk-bar" role="region" aria-label="Bulk work mode actions">
        <span><strong>{validPicked.length}</strong> WFH / On-Duty request(s) selected</span>
        <span className="inline-actions">
          <button type="button" className="button sm primary" onClick={()=>{setError('');setReason('');setBulk('Approved')}}><Check size={13}/>Approve selected</button>
          <button type="button" className="button sm danger" onClick={()=>{setError('');setReason('');setBulk('Rejected')}}><X size={13}/>Reject selected</button>
          <button type="button" className="button sm" onClick={()=>setPicked([])}>Clear</button>
        </span>
      </div>}
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:rows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Clock3 size={18}/></div>
          <h3>No {filter==='All'?'':filter.toLowerCase()+' '}WFH or On-Duty requests</h3>
          <p>{filter==='Pending'?'All remote work and on-duty requests from your team have been reviewed.':'No matching requests found.'}</p>
        </div>:
        <div className="table-scroll" role="region" aria-label="Team WFH and On-Duty requests" tabIndex={0}>
          <table>
            <thead><tr>
              <th style={{width:36}}>{pendingIds.length>0&&<input type="checkbox" checked={allChecked} onChange={()=>setPicked(allChecked?[]:pendingIds)} aria-label="Select all pending work mode requests"/>}</th>
              <th>Employee</th><th>Type</th><th>Period</th><th>Location</th><th>Reason</th><th>Status</th><th/>
            </tr></thead>
            <tbody>
              {rows.map(r=><tr key={r.id}>
                <td>{r.status==='Pending'&&<input type="checkbox" checked={validPicked.includes(r.id)} onChange={()=>setPicked(c=>c.includes(r.id)?c.filter(x=>x!==r.id):[...c,r.id])} aria-label={`Select ${r.display_name}`}/>}</td>
                <td><strong>{r.display_name}</strong>{r.employee_number&&<small className="mono">{r.employee_number}</small>}</td>
                <td><Pill tone={r.mode==='WFH'?'violet':'info'}>{r.mode==='WFH'?'WFH':'On-Duty'}</Pill></td>
                <td className="mono">{r.start_date}{r.end_date!==r.start_date?` – ${r.end_date}`:''}</td>
                <td>{r.location_note||'—'}</td>
                <td style={{whiteSpace:'normal',maxWidth:260}}>{r.reason}</td>
                <td><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</td>
                <td>{r.status==='Pending'?<span className="inline-actions">
                  <button className="button sm primary" onClick={()=>{setError('');setReason('');setSelected({req:r,decision:'Approved'})}}><Check size={13}/>Approve</button>
                  <button className="button sm danger" onClick={()=>{setError('');setReason('');setSelected({req:r,decision:'Rejected'})}}><X size={13}/>Reject</button>
                </span>:'—'}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      {list.data&&<div className="pager"><span>Page {list.data.page} of {Math.max(1,list.data.totalPages)} · {list.data.total} requests</span><span className="nav"><button type="button" className="button sm" disabled={page<=1} onClick={()=>{setPicked([]);setPage(p=>p-1)}}>Previous</button><button type="button" className="button sm" disabled={!list.data.hasMore} onClick={()=>{setPicked([]);setPage(p=>p+1)}}>Next</button></span></div>}
    </Panel>

    <Dialog open={!!selected} onClose={()=>{setSelected(null);setError('');setReason('')}} title={`${selected?.decision==='Approved'?'Approve':'Reject'} ${selected?.req.mode==='WFH'?'WFH':'On-Duty'} request`} sub={selected?`${selected.req.display_name} · ${selected.req.start_date}${selected.req.end_date!==selected.req.start_date?` – ${selected.req.end_date}`:''}`:''} footer={<>
      <button className="button" onClick={()=>setSelected(null)}>Cancel</button>
      <button className={`button ${selected?.decision==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void decide()}>{busy?'Saving…':selected?.decision==='Approved'?'Approve request':'Reject request'}</button>
    </>}>
      <p className="muted" style={{marginTop:0}}><strong>Employee note:</strong> {selected?.req.reason}</p>
      <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder={selected?.decision==='Approved'?'Approved — stay reachable on team channels':'On-site presence needed for sprint review'}/></label>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>

    <Dialog open={!!bulk} onClose={()=>{setBulk(null);setError('');setReason('')}} title={`${bulk==='Approved'?'Approve':'Reject'} ${validPicked.length} WFH / On-Duty request(s)`} sub="All selected requests will be updated in a single audited batch." footer={<>
      <button className="button" onClick={()=>setBulk(null)}>Cancel</button>
      <button className={`button ${bulk==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>void runBulk()}>{busy?'Processing…':`${bulk==='Approved'?'Approve':'Reject'} ${validPicked.length} request(s)`}</button>
    </>}>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Audited decision reason</h4>
        <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder={bulk==='Approved'?'Approved — stay reachable on team channels':'On-site presence required'}/></label>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </>;
}
