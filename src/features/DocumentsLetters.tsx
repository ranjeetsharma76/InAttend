import {AlertCircle,CheckCircle2,Download,FileCheck2,FileSignature,FileText,Plus,Printer,RefreshCw,ShieldCheck,Trash2,Upload,UserMinus,XCircle} from 'lucide-react';
import {useEffect,useState,type DragEvent,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {CompanyBrandMark} from '../components/brand/CompanyBrandMark';
import {fmtMoney} from '../lib/money';
import {shortDate} from '../lib/time';
import {MyResignationPanel} from './OffboardingManager';
import {MyPoliciesAndOnboardingPanel} from './PoliciesPreboarding';

export type SlotKey='identity_kyc'|'offer_letter'|'profile_photo'|'bank_statutory'|'policy_acks'|'custom';

type EmpDoc={
  id:string;category:string;slot_key?:SlotKey|null;title:string;doc_number:string|null;file_name:string|null;mime_type:string|null;
  hasFile:boolean;status:string;review_note:string|null;reviewed_at:string|null;created_at:string;reviewed_by_name?:string|null;
};
type PolicySummary={mandatoryTotal:number;mandatorySigned:number};
type QueuedDoc={
  key:string;
  category:string;
  slotKey:SlotKey;
  title:string;
  docNumber:string;
  fileName:string|null;
  mimeType:string|null;
  fileData:string|null;
  sizeBytes?:number;
};
type LetterData={
  type:'offer'|'appraisal'|'experience'|'noc';
  issuedOn:string;
  referenceNo:string;
  company:{name:string;address:string;contactEmail:string;contactPhone:string;registrationNumber:string;currency:string};
  employee:{id:string;employeeNumber:string;displayName:string;email:string;phone:string;status:string;siteName:string;city:string;departmentName:string;designationName:string;hireDate:string;endDate:string|null};
  compensation:{effectiveFrom:string;annualCtc:number;monthlyGross:number;currency:string;components:{code:string;name:string;monthlyAmount:number}[]}|null;
};

const CATEGORIES=[
  'PAN Card',
  'Aadhaar / National ID',
  'Passport',
  'Offer Letter',
  'Appointment Letter',
  'Profile Photo',
  'Bank Proof',
  'Policy Acknowledgement',
  'Salary Revision Letter',
  'Education Certificate',
  'Relieving Letter',
  'Other',
] as const;

const CONFIDENTIAL_CATEGORIES=new Set([
  'PAN Card',
  'Aadhaar / National ID',
  'Passport',
  'Bank Proof',
  'Salary Revision Letter',
  'Offer Letter',
  'Appointment Letter',
]);

const DOCX_MIME='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ALLOWED_MIME=new Set(['application/pdf','image/jpeg','image/jpg','image/png','image/webp',DOCX_MIME]);

const REQUIRED_SLOTS:{
  key:Exclude<SlotKey,'custom'>;
  label:string;
  hint:string;
  defaultCategory:string;
  categories:Set<string>;
}[]=[
  {
    key:'identity_kyc',
    label:'Identity & KYC',
    hint:'PAN, Aadhaar / National ID, or Passport',
    defaultCategory:'PAN Card',
    categories:new Set(['PAN Card','Aadhaar / National ID','Passport']),
  },
  {
    key:'offer_letter',
    label:'Signed Offer / Appointment',
    hint:'Countersigned offer or appointment letter',
    defaultCategory:'Offer Letter',
    categories:new Set(['Offer Letter','Appointment Letter']),
  },
  {
    key:'profile_photo',
    label:'Profile Photo',
    hint:'Recent passport-size photo (JPG/PNG)',
    defaultCategory:'Profile Photo',
    categories:new Set(['Profile Photo']),
  },
  {
    key:'bank_statutory',
    label:'Bank & Statutory Proof',
    hint:'Cancelled cheque, passbook, or UAN/EPFO card',
    defaultCategory:'Bank Proof',
    categories:new Set(['Bank Proof']),
  },
  {
    key:'policy_acks',
    label:'Policy Acknowledgements',
    hint:'Mandatory company policies signed or uploaded',
    defaultCategory:'Policy Acknowledgement',
    categories:new Set(['Policy Acknowledgement']),
  },
];

const LETTER_TYPES:[LetterData['type'],string,string][]=[
  ['offer','Offer Letter','Formal employment offer with role, site and CTC summary'],
  ['appraisal','Appraisal / Revision Letter','Compensation revision & effective date summary'],
  ['experience','Experience / Relieving Letter','Employment tenure & designation confirmation'],
  ['noc','Address Proof / Employment NOC','Active employment verification & address certificate'],
];

function resolveSlotKey(doc:Pick<EmpDoc,'category'|'slot_key'>):SlotKey{
  if(doc.slot_key&&REQUIRED_SLOTS.some(s=>s.key===doc.slot_key))return doc.slot_key;
  for(const s of REQUIRED_SLOTS){
    if(s.categories.has(doc.category))return s.key;
  }
  return 'custom';
}

function guessCategory(fileName:string):string{
  const n=fileName.toLowerCase();
  if(/\bpan\b|pan[_-]/.test(n))return 'PAN Card';
  if(/aadhaa?r|uid|national/.test(n))return 'Aadhaar / National ID';
  if(/passport/.test(n))return 'Passport';
  if(/photo|avatar|headshot|selfie|pic/.test(n))return 'Profile Photo';
  if(/offer/.test(n))return 'Offer Letter';
  if(/appoint/.test(n))return 'Appointment Letter';
  if(/policy|handbook|nda|ack/.test(n))return 'Policy Acknowledgement';
  if(/revision|increment|appraisal/.test(n))return 'Salary Revision Letter';
  if(/degree|diploma|marksheet|cert|edu/.test(n))return 'Education Certificate';
  if(/bank|cheque|check|passbook|ifsc|uan/.test(n))return 'Bank Proof';
  if(/reliev|exp/.test(n))return 'Relieving Letter';
  return 'Other';
}

function cleanFileTitle(fileName:string):string{
  const base=fileName.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim();
  return (base||'Uploaded Document').slice(0,160);
}

function readFileAsDataUrl(file:File):Promise<{dataUrl:string;mimeType:string}>{
  return new Promise((resolve,reject)=>{
    if(file.size>2200000){reject(new Error(`${file.name}: exceeds 2.2 MB limit.`));return;}
    const lowerName=file.name.toLowerCase();
    const inferredMime=file.type?file.type.toLowerCase():(lowerName.endsWith('.docx')?DOCX_MIME:lowerName.endsWith('.pdf')?'application/pdf':'');
    if(inferredMime&&!ALLOWED_MIME.has(inferredMime)){
      reject(new Error(`${file.name}: only PDF, JPG, PNG, WebP, or DOCX files are allowed.`));
      return;
    }
    const reader=new FileReader();
    reader.onload=()=>{
      let dataUrl=String(reader.result||'');
      if(lowerName.endsWith('.docx')&&dataUrl.startsWith('data:application/octet-stream;base64,')){
        dataUrl=dataUrl.replace('data:application/octet-stream;base64,',`data:${DOCX_MIME};base64,`);
      }
      resolve({dataUrl,mimeType:inferredMime||'application/pdf'});
    };
    reader.onerror=()=>reject(new Error(`${file.name}: could not read file.`));
    reader.readAsDataURL(file);
  });
}

function triggerDownload(dataUrl:string,fileName:string){
  const a=document.createElement('a');
  a.href=dataUrl;
  a.download=fileName||'document';
  a.click();
}

function statusDisplayLabel(status:string){
  if(status==='Verified')return 'Verified';
  if(status==='Rejected')return 'Action Required';
  return 'Pending Review';
}

function statusDisplayTone(status:string):'ok'|'bad'|'warn'|'neutral'{
  if(status==='Verified')return 'ok';
  if(status==='Rejected'||status==='Action Required')return 'bad';
  if(status==='Pending'||status==='Pending Review')return 'warn';
  return 'neutral';
}

export function EmployeeDocumentsPanel({
  employeeId,
  selfMode=false,
  employeeName,
  compactDrawer=false,
  nonConfidentialOnly=false,
  onChanged,
}:{
  employeeId?:string;
  selfMode?:boolean;
  employeeName?:string;
  compactDrawer?:boolean;
  nonConfidentialOnly?:boolean;
  onChanged?:()=>void;
}){
  const {can,companyBranding}=useApp();
  const canVerify=!selfMode&&!nonConfidentialOnly&&can('people.write');
  const docs=useData<{employeeId:string;employeeStatus?:string;policySummary?:PolicySummary|null;documents:EmpDoc[]}>(async()=>{
    if(selfMode)return api<{employeeId:string;employeeStatus?:string;policySummary?:PolicySummary|null;documents:EmpDoc[]}>('/self/documents');
    if(!employeeId)return {employeeId:'',documents:[]};
    const scopeParam=nonConfidentialOnly?'&scope=manager':'';
    return api<{employeeId:string;policySummary?:PolicySummary|null;documents:EmpDoc[]}>(`/employees/${employeeId}/documents?includeMeta=1${scopeParam}`);
  },[employeeId,selfMode,nonConfidentialOnly]);

  const targetEmployeeId=selfMode?docs.data?.employeeId||employeeId||'':employeeId||'';
  const [uploadOpen,setUploadOpen]=useState(false);
  const [targetSlot,setTargetSlot]=useState<SlotKey|null>(null);
  const [queue,setQueue]=useState<QueuedDoc[]>([]);
  const [dragActive,setDragActive]=useState(false);
  const [dragSlotKey,setDragSlotKey]=useState<SlotKey|null>(null);
  const [uploadErr,setUploadErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [letter,setLetter]=useState<LetterData|null>(null);
  const [letterBusy,setLetterBusy]=useState(false);
  const [reviewDoc,setReviewDoc]=useState<EmpDoc|null>(null);
  const [reviewNote,setReviewNote]=useState('');

  async function addFiles(fileList:FileList|File[],forcedSlot?:SlotKey|null){
    const files=Array.from(fileList||[]);
    if(!files.length)return;
    setUploadErr('');
    const remaining=Math.max(0,10-queue.length);
    if(remaining===0){setUploadErr('You can upload up to 10 documents per batch.');return;}
    const chosen=files.slice(0,remaining);
    const errors:string[]=[];
    const added:QueuedDoc[]=[];
    const slotDef=forcedSlot?REQUIRED_SLOTS.find(s=>s.key===forcedSlot):null;
    for(const f of chosen){
      try{
        const {dataUrl,mimeType}=await readFileAsDataUrl(f);
        const category=slotDef?slotDef.defaultCategory:guessCategory(f.name);
        const slotKey:SlotKey=forcedSlot||resolveSlotKey({category,slot_key:null});
        added.push({
          key:`${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
          category,
          slotKey,
          title:cleanFileTitle(f.name),
          docNumber:'',
          fileName:f.name,
          mimeType,
          fileData:dataUrl,
          sizeBytes:f.size,
        });
      }catch(x){
        errors.push((x as Error).message);
      }
    }
    if(files.length>remaining)errors.push(`Only the first ${remaining} file(s) were added (max 10 per batch).`);
    if(added.length)setQueue(prev=>[...prev,...added]);
    if(errors.length)setUploadErr(errors.join(' '));
  }

  function openUploadForSlot(slot?:SlotKey|null){
    setErr('');
    setUploadErr('');
    setTargetSlot(slot||null);
    setUploadOpen(true);
  }

  function onDropSlot(e:DragEvent<HTMLDivElement>,slotKey:SlotKey){
    e.preventDefault();
    setDragSlotKey(null);
    if(e.dataTransfer?.files?.length){
      setTargetSlot(slotKey);
      setUploadOpen(true);
      void addFiles(e.dataTransfer.files,slotKey);
    }
  }

  function addManualRow(){
    if(queue.length>=10){setUploadErr('Maximum 10 documents per batch.');return;}
    setUploadErr('');
    const slotDef=targetSlot?REQUIRED_SLOTS.find(s=>s.key===targetSlot):null;
    setQueue(prev=>[...prev,{
      key:`manual-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
      category:slotDef?.defaultCategory||CATEGORIES[0],
      slotKey:targetSlot||'identity_kyc',
      title:'',
      docNumber:'',
      fileName:null,
      mimeType:null,
      fileData:null,
    }]);
  }

  function updateRow(key:string,patch:Partial<QueuedDoc>){
    setQueue(prev=>prev.map(item=>{
      if(item.key!==key)return item;
      const next={...item,...patch};
      if(patch.category&&!patch.slotKey){
        next.slotKey=resolveSlotKey({category:patch.category,slot_key:null});
      }
      return next;
    }));
  }

  function removeRow(key:string){
    setQueue(prev=>prev.filter(item=>item.key!==key));
  }

  function onDropFiles(e:DragEvent<HTMLDivElement>){
    e.preventDefault();
    setDragActive(false);
    if(e.dataTransfer?.files?.length)void addFiles(e.dataTransfer.files,targetSlot);
  }

  async function submitUpload(e:FormEvent){
    e.preventDefault();
    if(!queue.length){setUploadErr('Add at least one file or document entry to upload.');return;}
    for(const q of queue){
      if(q.title.trim().length<2){setUploadErr('Every document must have a title of at least 2 characters.');return;}
    }
    setUploadErr('');setErr('');setMsg('');setBusy(true);
    try{
      const items=queue.map(q=>({
        category:q.category,
        slotKey:q.slotKey,
        title:q.title.trim(),
        docNumber:q.docNumber.trim()||null,
        fileName:q.fileName,
        mimeType:q.mimeType,
        fileData:q.fileData,
      }));
      const url=selfMode?'/self/documents/batch':`/employees/${targetEmployeeId}/documents/batch`;
      const res=await api<{count:number}>(url,{method:'POST',body:JSON.stringify({items})});
      setUploadOpen(false);
      setTargetSlot(null);
      setQueue([]);
      setMsg(selfMode
        ?`Uploaded ${res.count} document(s) — status is Pending Review.`
        :`Uploaded and verified ${res.count} document(s).`);
      await docs.reload();
      onChanged?.();
    }catch(x){setUploadErr((x as Error).message)}finally{setBusy(false)}
  }

  async function downloadDoc(id:string){
    setErr('');
    try{
      const res=await api<{fileName:string;fileData:string}>(`/documents/${id}/download`);
      triggerDownload(res.fileData,res.fileName);
    }catch(x){setErr((x as Error).message)}
  }

  async function verifyDoc(status:'Verified'|'Rejected'){
    if(!reviewDoc)return;
    if(status==='Rejected'&&reviewNote.trim().length<3){
      setErr('Add a short note explaining what needs to be re-uploaded.');
      return;
    }
    setBusy(true);setErr('');
    try{
      await api(`/documents/${reviewDoc.id}/verify`,{method:'POST',body:JSON.stringify({status,reviewNote})});
      setReviewDoc(null);setReviewNote('');
      setMsg(status==='Verified'?'Document marked Verified.':'Re-upload requested — employee notified with Action Required status.');
      await docs.reload();
      onChanged?.();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function openLetter(type:LetterData['type']){
    if(!targetEmployeeId)return;
    setLetterBusy(true);setErr('');
    try{
      const res=await api<LetterData>(`/documents/letter/${targetEmployeeId}?type=${type}`);
      setLetter(res);
    }catch(x){setErr((x as Error).message)}finally{setLetterBusy(false)}
  }

  const rawList=docs.data?.documents||[];
  const list=nonConfidentialOnly?rawList.filter(d=>!CONFIDENTIAL_CATEGORIES.has(d.category)):rawList;
  const policySummary=docs.data?.policySummary||null;
  const visibleSlots=nonConfidentialOnly?REQUIRED_SLOTS.filter(s=>s.key==='profile_photo'||s.key==='policy_acks'):REQUIRED_SLOTS;

  // Compute live status per required slot
  const slotCards=visibleSlots.map(slot=>{
    const matched=list.filter(d=>resolveSlotKey(d)===slot.key);
    let status:'Verified'|'Pending Review'|'Action Required'|'Missing'='Missing';
    let note:string|null=null;
    let detail=`${matched.length} file(s)`;

    if(slot.key==='policy_acks'){
      const totalPol=policySummary?.mandatoryTotal||0;
      const signedPol=policySummary?.mandatorySigned||0;
      if(totalPol>0&&signedPol>=totalPol){
        status='Verified';
        detail=`${signedPol}/${totalPol} mandatory policies signed`;
      }else if(matched.some(d=>d.status==='Verified')){
        status='Verified';
        detail=`${matched.length} signed doc(s)`;
      }else if(matched.some(d=>d.status==='Rejected')){
        status='Action Required';
        note=matched.find(d=>d.status==='Rejected')?.review_note||null;
      }else if(matched.some(d=>d.status==='Pending')){
        status='Pending Review';
      }else if(totalPol>0){
        status='Missing';
        detail=`${signedPol}/${totalPol} signed`;
      }else{
        status='Verified';
        detail='No mandatory policies pending';
      }
    }else{
      if(matched.some(d=>d.status==='Verified'))status='Verified';
      else if(matched.some(d=>d.status==='Rejected')){
        status='Action Required';
        note=matched.find(d=>d.status==='Rejected')?.review_note||null;
      }else if(matched.some(d=>d.status==='Pending'))status='Pending Review';
      else status='Missing';
    }
    const pendingDoc=matched.find(d=>d.status==='Pending')||null;
    return {...slot,status,note,detail,matched,pendingDoc};
  });

  const verifiedSlots=slotCards.filter(s=>s.status==='Verified').length;

  return <div className="stack" style={{gap:14}}>
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    {nonConfidentialOnly&&<div className="info-strip" role="status">
      <ShieldCheck size={14}/>
      <span><strong>Manager Workspace Scope:</strong> Showing non-confidential records only. Identity KYC, bank proofs, and compensation letters are restricted to HR Workspace.</span>
    </div>}

    {/* Structured Required Document Slots */}
    <Panel
      title={nonConfidentialOnly?`Non-Confidential Document Checks (${verifiedSlots}/${slotCards.length} verified)`:`Required Onboarding Slots (${verifiedSlots}/${slotCards.length} verified)`}
      sub={selfMode?'Drag & drop files directly onto any slot below (PDF, JPG, PNG, DOCX up to 2.2 MB), or track HR verification status.':nonConfidentialOnly?'Policy acknowledgements and profile verification visible to reporting managers.':'Drop files onto any slot to upload & auto-verify on behalf of the employee, or review pending submissions.'}
      actions={!nonConfidentialOnly?<button type="button" className="button primary sm" onClick={()=>openUploadForSlot(null)}><Upload size={13}/>Upload Files</button>:undefined}
    >
      <div className="panel-body">
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',gap:10}}>
          {slotCards.map(slot=>{
            const isDragging=dragSlotKey===slot.key;
            const borderColor=isDragging?'var(--accent)':slot.status==='Action Required'?'var(--bad)':slot.status==='Verified'?'var(--ok)':'var(--line)';
            return <div
              key={slot.key}
              onDragOver={e=>{e.preventDefault();setDragSlotKey(slot.key)}}
              onDragLeave={()=>setDragSlotKey(null)}
              onDrop={e=>onDropSlot(e,slot.key)}
              style={{
                border:`1.5px ${isDragging?'dashed':'solid'} ${borderColor}`,
                background:isDragging?'var(--accent-soft)':'var(--surface)',
                borderRadius:10,
                padding:11,
                display:'flex',
                flexDirection:'column',
                justifyContent:'space-between',
                gap:8,
                transition:'border-color 140ms ease, background 140ms ease',
              }}
            >
              <div>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:6,marginBottom:4}}>
                  <strong style={{fontSize:12.5,lineHeight:1.25}}>{slot.label}</strong>
                  <Pill tone={statusDisplayTone(slot.status)}>{slot.status}</Pill>
                </div>
                <div className="muted" style={{fontSize:11,lineHeight:1.35}}>{slot.hint}</div>
                <div className="mono muted" style={{fontSize:11,marginTop:4}}>{slot.detail}</div>
                {slot.status==='Action Required'&&slot.note&&<div style={{marginTop:6,padding:'5px 7px',borderRadius:6,background:'var(--bad-soft)',color:'var(--bad)',fontSize:11,display:'flex',gap:5,alignItems:'flex-start'}}>
                  <AlertCircle size={12} style={{flexShrink:0,marginTop:1}}/>
                  <span>{slot.note}</span>
                </div>}
              </div>

              <div className="inline-actions" style={{justifyContent:'space-between'}}>
                {!nonConfidentialOnly&&<button type="button" className="button sm" onClick={()=>openUploadForSlot(slot.key)}>
                  {slot.status==='Action Required'?<><RefreshCw size={11}/>Re-upload</>:<><Upload size={11}/>{slot.matched.length?'Add file':'Drop / Upload'}</>}
                </button>}
                {canVerify&&slot.pendingDoc&&<button type="button" className="button sm primary" onClick={()=>{setErr('');setReviewDoc(slot.pendingDoc);setReviewNote('')}}>
                  <ShieldCheck size={11}/>Review
                </button>}
              </div>
            </div>;
          })}
        </div>
      </div>
    </Panel>

    {/* Full Document Vault Table */}
    <Panel
      title={`${nonConfidentialOnly?'Non-Confidential Documents':'Uploaded Documents & Custom Files'} (${list.length})`}
      sub={nonConfidentialOnly?'Only non-confidential files are accessible in Manager Workspace.':'Includes all structured slot uploads and any additional supporting documents (PDF, JPG, PNG, WebP, DOCX).'}
      actions={!nonConfidentialOnly?<button type="button" className="button sm" onClick={()=>openUploadForSlot('custom')}><Plus size={12}/>Add Custom Document</button>:undefined}
    >
      {docs.loading?<Loading rows={3}/>:docs.error?<ErrorState error={docs.error} retry={docs.reload}/>:
        <DataGrid
          label="Employee documents"
          rows={list}
          rowKey={d=>d.id}
          empty="No documents uploaded yet. Drag & drop files into any slot above."
          columns={[
            {id:'cat',label:'Category',render:d=><strong>{d.category}</strong>},
            {id:'title',label:'Document',render:d=><>
              <span>{d.title}</span>
              {d.file_name&&<small className="mono muted" style={{display:'block'}}>{d.file_name}</small>}
              {d.doc_number&&<small className="mono" style={{display:'block'}}>Ref: {d.doc_number}</small>}
              {d.review_note&&<small style={{display:'block',color:d.status==='Rejected'?'var(--bad)':'var(--muted)',marginTop:2}}>Note: {d.review_note}</small>}
            </>},
            {id:'status',label:'Status',render:d=><Pill tone={statusDisplayTone(d.status)}>{statusDisplayLabel(d.status)}</Pill>},
            {id:'date',label:'Uploaded',render:d=><span className="mono">{shortDate(d.created_at.slice(0,10))}</span>},
            {id:'act',label:'Actions',render:d=><div className="inline-actions">
              {d.hasFile&&<button type="button" className="button sm" onClick={()=>void downloadDoc(d.id)}><Download size={12}/>Download</button>}
              {canVerify&&<button type="button" className={`button sm ${d.status==='Pending'?'primary':''}`} onClick={()=>{setErr('');setReviewDoc(d);setReviewNote(d.review_note||'')}}>
                <ShieldCheck size={12}/>{d.status==='Pending'?'Verify / Review':'Update'}
              </button>}
              {selfMode&&d.status==='Rejected'&&<button type="button" className="button sm primary" onClick={()=>openUploadForSlot(resolveSlotKey(d))}>
                <RefreshCw size={12}/>Re-upload
              </button>}
            </div>}
          ]}
        />}
    </Panel>

    {!compactDrawer&&!nonConfidentialOnly&&<Panel
      title="Official HR Letters"
      sub="Generate standardized, print-ready HR letters populated directly from live employment and compensation records."
    >
      <div className="panel-body">
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12}}>
          {LETTER_TYPES.map(([type,label,desc])=>(
            <div key={type} style={{border:'1px solid var(--line)',borderRadius:10,padding:12,display:'flex',flexDirection:'column',justifyContent:'space-between',gap:10,background:'var(--surface)'}}>
              <div>
                <div style={{display:'flex',alignItems:'center',gap:7,marginBottom:4}}>
                  <FileText size={15} color="var(--accent, #0D9488)"/>
                  <strong style={{fontSize:13}}>{label}</strong>
                </div>
                <p className="muted" style={{margin:0,fontSize:12}}>{desc}</p>
              </div>
              <button type="button" className="button sm" disabled={letterBusy||!targetEmployeeId} onClick={()=>void openLetter(type)}>
                <Printer size={12}/>Preview &amp; Print
              </button>
            </div>
          ))}
        </div>
      </div>
    </Panel>}

    <Dialog wide open={uploadOpen} onClose={()=>{setUploadOpen(false);setTargetSlot(null);setUploadErr('')}} title="Upload Documents (Single or Batch)" sub={employeeName?`Document vault for ${employeeName} · PDF, JPG, PNG, WebP, or DOCX (max 2.2 MB each)`:'Select or drag multiple PDF, JPG, PNG, WebP, or DOCX files (max 2.2 MB each, up to 10 per batch).'} footer={<>
      <button type="button" className="button" onClick={()=>{setUploadOpen(false);setTargetSlot(null);setUploadErr('')}}>Cancel</button>
      <button className="button primary" form="emp-doc-upload" disabled={busy||queue.length===0}>
        <Upload size={13}/>{busy?'Uploading…':queue.length>1?`Upload ${queue.length} Documents`:'Save Document'}
      </button>
    </>}>
      <form id="emp-doc-upload" onSubmit={submitUpload}>
        {uploadErr&&<div className="alert error" role="alert">{uploadErr}</div>}

        <div
          onDragOver={e=>{e.preventDefault();setDragActive(true)}}
          onDragLeave={()=>setDragActive(false)}
          onDrop={onDropFiles}
          style={{
            border:`1.5px dashed ${dragActive?'var(--accent)':'var(--line-strong)'}`,
            background:dragActive?'var(--accent-soft)':'var(--surface-2)',
            borderRadius:10,
            padding:'18px 16px',
            textAlign:'center',
            marginBottom:14,
            transition:'border-color 160ms ease,background 160ms ease',
          }}
        >
          <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:8}}>
            <Upload size={20} style={{color:'var(--accent)'}}/>
            <div style={{fontSize:13,fontWeight:600}}>Drag &amp; drop multiple files here, or browse from your device</div>
            <div className="muted" style={{fontSize:11.5}}>PDF, JPG, PNG, WebP, or DOCX · Max 2.2 MB per file · Up to 10 files per batch ({queue.length}/10 queued)</div>
            <div className="inline-actions" style={{marginTop:4}}>
              <label className="button sm primary" style={{cursor:'pointer',margin:0}}>
                <Plus size={13}/>Choose Files
                <input
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,application/pdf,image/jpeg,image/png,image/webp,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  style={{display:'none'}}
                  onChange={e=>{
                    if(e.target.files?.length)void addFiles(e.target.files,targetSlot);
                    e.target.value='';
                  }}
                />
              </label>
              <button type="button" className="button sm" onClick={addManualRow}>+ Reference Only (No File)</button>
            </div>
          </div>
        </div>

        {queue.length>0&&<div style={{display:'grid',gap:10,maxHeight:320,overflowY:'auto',paddingRight:2}}>
          {queue.map((item,idx)=>(
            <div key={item.key} style={{border:'1px solid var(--line)',borderRadius:8,padding:10,background:'var(--surface)'}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8}}>
                <span style={{fontSize:12,fontWeight:600}}>
                  #{idx+1} · {item.fileName?<span className="mono">{item.fileName}</span>:<span className="muted">Reference entry (no attachment)</span>}
                  {item.sizeBytes?<span className="muted mono" style={{marginLeft:6}}>({Math.round(item.sizeBytes/1024)} KB)</span>:null}
                </span>
                <button type="button" className="button sm danger" onClick={()=>removeRow(item.key)} aria-label="Remove document"><Trash2 size={12}/></button>
              </div>
              <div className="sub-grid-3">
                <label style={{marginBottom:0}}>Category
                  <select value={item.category} onChange={e=>updateRow(item.key,{category:e.target.value})}>
                    {CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <label style={{marginBottom:0}}>Document title
                  <input value={item.title} onChange={e=>updateRow(item.key,{title:e.target.value})} required maxLength={160} placeholder="e.g. PAN Card Copy"/>
                </label>
                <label style={{marginBottom:0}}>ID / Ref # (optional)
                  <input value={item.docNumber} onChange={e=>updateRow(item.key,{docNumber:e.target.value})} maxLength={80} placeholder="e.g. ABCDE1234F"/>
                </label>
              </div>
            </div>
          ))}
        </div>}
      </form>
    </Dialog>

    <Dialog open={!!reviewDoc} onClose={()=>setReviewDoc(null)} title="Verify or Request Re-upload" sub={reviewDoc?`${reviewDoc.category} · ${reviewDoc.title}`:''} footer={<>
      <button type="button" className="button" onClick={()=>setReviewDoc(null)}>Cancel</button>
      <button type="button" className="button danger" disabled={busy} onClick={()=>void verifyDoc('Rejected')}><XCircle size={13}/>Request Re-upload</button>
      <button type="button" className="button primary" disabled={busy} onClick={()=>void verifyDoc('Verified')}><CheckCircle2 size={13}/>Mark Verified</button>
    </>}>
      <label>HR Review / Re-upload Note {reviewDoc?.status!=='Verified'?'(required when requesting re-upload)':''}
        <textarea value={reviewNote} onChange={e=>setReviewNote(e.target.value)} maxLength={300} placeholder="e.g. Verified against original KYC, or 'Photo is blurry — please upload a clearer scan'"/>
      </label>
    </Dialog>

    <Dialog wide open={!!letter} onClose={()=>setLetter(null)} title="Official HR Letter Preview" sub={letter?.referenceNo||''} footer={<>
      <button type="button" className="button" onClick={()=>setLetter(null)}>Close</button>
      <button type="button" className="button primary" onClick={()=>window.print()}><Printer size={14}/>Print / Save PDF</button>
    </>}>
      {letter&&<div style={{background:'#ffffff',border:'1px solid #e2e8f0',borderRadius:10,padding:28,color:'#0f172a',lineHeight:1.65}}>
        <div style={{display:'flex',justifyContent:'space-between',borderBottom:'2px solid #0D9488',paddingBottom:12,marginBottom:20}}>
          <div className="doc-letter-brand">
            {companyBranding?.logoDataUrl&&<CompanyBrandMark companyName={letter.company.name} logoDataUrl={companyBranding.logoDataUrl} variant="doc"/>}
            <div className="doc-letter-brand-copy">
            <h2 style={{margin:0,fontSize:20,fontWeight:700}}>{letter.company.name}</h2>
            {letter.company.address&&<div style={{fontSize:12,color:'#475569'}}>{letter.company.address}</div>}
            <div style={{fontSize:12,color:'#475569'}}>{[letter.company.contactEmail,letter.company.contactPhone].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
          <div style={{textAlign:'right',fontSize:12}}>
            <div className="mono"><strong>Ref:</strong> {letter.referenceNo}</div>
            <div className="mono"><strong>Date:</strong> {shortDate(letter.issuedOn)}</div>
          </div>
        </div>

        <h3 style={{textAlign:'center',textTransform:'uppercase',letterSpacing:'0.06em',fontSize:15,margin:'0 0 18px'}}>
          {letter.type==='offer'?'Letter of Employment Offer':letter.type==='appraisal'?'Compensation Revision & Appraisal Letter':letter.type==='experience'?'Experience & Service Certificate':'Employment & Address Verification Certificate'}
        </h3>

        <p style={{margin:'0 0 12px'}}>To,<br/><strong>{letter.employee.displayName}</strong> ({letter.employee.employeeNumber})<br/>{letter.employee.designationName} · {letter.employee.departmentName}<br/>{letter.employee.siteName}{letter.employee.city?`, ${letter.employee.city}`:''}</p>

        {letter.type==='offer'&&<p>We are pleased to confirm your employment with <strong>{letter.company.name}</strong> as <strong>{letter.employee.designationName}</strong> in the <strong>{letter.employee.departmentName}</strong> department, based at <strong>{letter.employee.siteName}</strong>, effective <strong>{shortDate(letter.employee.hireDate)}</strong>.</p>}
        {letter.type==='appraisal'&&<p>In recognition of your contributions as <strong>{letter.employee.designationName}</strong> ({letter.employee.departmentName}), we are pleased to confirm your current compensation structure effective <strong>{shortDate(letter.compensation?.effectiveFrom||letter.issuedOn)}</strong>.</p>}
        {letter.type==='experience'&&<p>This is to certify that <strong>{letter.employee.displayName}</strong> (Employee ID: <strong>{letter.employee.employeeNumber}</strong>) has been employed with <strong>{letter.company.name}</strong> from <strong>{shortDate(letter.employee.hireDate)}</strong> to <strong>{letter.employee.endDate?shortDate(letter.employee.endDate):'Present'}</strong> as <strong>{letter.employee.designationName}</strong> in the <strong>{letter.employee.departmentName}</strong> department.</p>}
        {letter.type==='noc'&&<p>This is to certify that <strong>{letter.employee.displayName}</strong> (Employee ID: <strong>{letter.employee.employeeNumber}</strong>) is a bona fide full-time employee of <strong>{letter.company.name}</strong> since <strong>{shortDate(letter.employee.hireDate)}</strong>, currently working as <strong>{letter.employee.designationName}</strong> at <strong>{letter.employee.siteName}</strong>. This certificate is issued for address proof / verification purposes upon employee request.</p>}

        {(letter.type==='offer'||letter.type==='appraisal')&&letter.compensation&&(
          <div style={{margin:'16px 0',border:'1px solid #cbd5e1',borderRadius:8,overflow:'hidden'}}>
            <div style={{background:'#f8fafc',padding:'8px 12px',fontWeight:600,fontSize:13,display:'flex',justifyContent:'space-between'}}>
              <span>Annual CTC: {fmtMoney(letter.compensation.annualCtc,letter.compensation.currency)}</span>
              <span>Monthly Gross: {fmtMoney(letter.compensation.monthlyGross,letter.compensation.currency)}</span>
            </div>
            {letter.compensation.components.length>0&&<table style={{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
              <thead><tr style={{background:'#f1f5f9'}}><th style={{textAlign:'left',padding:'6px 12px'}}>Pay Component</th><th style={{textAlign:'right',padding:'6px 12px'}}>Monthly</th><th style={{textAlign:'right',padding:'6px 12px'}}>Annual</th></tr></thead>
              <tbody>
                {letter.compensation.components.map(c=><tr key={c.code} style={{borderTop:'1px solid #e2e8f0'}}>
                  <td style={{padding:'6px 12px'}}>{c.name}</td>
                  <td className="mono" style={{textAlign:'right',padding:'6px 12px'}}>{fmtMoney(c.monthlyAmount,letter.compensation!.currency)}</td>
                  <td className="mono" style={{textAlign:'right',padding:'6px 12px'}}>{fmtMoney(c.monthlyAmount*12,letter.compensation!.currency)}</td>
                </tr>)}
              </tbody>
            </table>}
          </div>
        )}

        <div style={{marginTop:28,display:'flex',justifyContent:'space-between',alignItems:'flex-end',fontSize:13}}>
          <div>
            <div style={{fontWeight:600}}>For {letter.company.name}</div>
            <div style={{marginTop:26,borderTop:'1px solid #94a3b8',paddingTop:4,minWidth:180}}>Authorized Signatory · Human Resources</div>
          </div>
          <div style={{fontSize:11,color:'#64748b'}}>System-generated HR letter · {letter.referenceNo}</div>
        </div>
      </div>}
    </Dialog>
  </div>;
}

export function MyDocumentsPage({params}:{params?:URLSearchParams}){
  const rawTab=params?.get('tab');
  const initialTab:('documents'|'policies'|'exit')=rawTab==='policies'||rawTab==='exit'?rawTab:'documents';
  const [tab,setTab]=useState<'documents'|'policies'|'exit'>(initialTab);
  useEffect(()=>{
    if(rawTab==='policies'||rawTab==='exit'||rawTab==='documents')setTab(rawTab);
  },[rawTab]);

  const docs=useData(()=>api<{employeeId:string;employeeStatus?:string;documents:EmpDoc[]}>('/self/documents'),[]);
  const list=docs.data?.documents||[];
  const verified=list.filter(d=>d.status==='Verified').length;
  const pending=list.filter(d=>d.status==='Pending').length;
  const rejected=list.filter(d=>d.status==='Rejected').length;
  return <>
    <PageHeader
      title="Documents, Policies & Onboarding"
      tag={docs.data?.employeeStatus==='Preboarding'?'Preboarding':'Employee Vault'}
      sub="Upload required onboarding documents, track HR verification status, digitally sign company policies, and download official HR letters."
    />
    {docs.data?.employeeStatus==='Preboarding'&&<div className="info-strip" style={{marginBottom:12}}>
      <ShieldCheck size={15}/>
      <span><strong>Preboarding Mode:</strong> Upload your required documents below and sign mandatory company policies before your Date of Joining. Full attendance &amp; leave access activates automatically on Day 1.</span>
    </div>}
    <Tabs
      value={tab}
      onChange={setTab}
      label="Employee vault sections"
      items={[
        {id:'documents',label:`Documents & Letters (${list.length})`,icon:FileText},
        {id:'policies',label:'Policies & Onboarding',icon:FileSignature},
        {id:'exit',label:'Resignation & Exit',icon:UserMinus},
      ]}
    />
    {tab==='documents'&&<>
      <Kpis label="Document vault summary" items={[
        {label:'Total documents',value:list.length,tone:'info',sub:'Uploaded in vault',icon:FileText},
        {label:'Verified',value:verified,tone:'ok',sub:'Approved by HR',icon:CheckCircle2},
        {label:'Pending review',value:pending,tone:pending?'warn':'neutral',sub:'Awaiting HR sign-off',icon:ShieldCheck},
        {label:'Action required',value:rejected,tone:rejected?'bad':'neutral',sub:'Re-upload requested',icon:XCircle},
        {label:'HR letters ready',value:4,tone:'violet',sub:'Offer, Appraisal, Exp, NOC',icon:FileCheck2},
      ]}/>
      <EmployeeDocumentsPanel selfMode onChanged={()=>void docs.reload()}/>
    </>}
    {tab==='policies'&&<MyPoliciesAndOnboardingPanel/>}
    {tab==='exit'&&<MyResignationPanel/>}
  </>;
}
