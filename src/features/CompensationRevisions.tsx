import {AlertTriangle,ArrowRight,Calculator,CheckCircle2,Download,FileText,Layers,Plus,RefreshCw,RotateCcw,Send,Sparkles,TrendingUp,Users,XCircle} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,Tabs,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {fmtMoney} from '../lib/money';
import {downloadRevisionLetterPdf,type RevisionLetterPayload} from '../lib/payslipPdf';
import {shortDate} from '../lib/time';

export type CompRevisionRow={
  id:string;
  employee_id:string;
  employee_number:string;
  display_name:string;
  email:string;
  cycle_name:string|null;
  template_id:string|null;
  template_name:string|null;
  current_annual_ctc:number;
  current_monthly_gross:number;
  proposed_annual_ctc:number;
  proposed_monthly_gross:number;
  increment_pct:number;
  increment_amount:number;
  effective_from:string;
  revision_reason:string;
  internal_notes:string|null;
  status:string;
  approval_chain:string;
  current_stage:string;
  budget_cap_pct:number|null;
  submitted_by_name:string|null;
  manager_approved_by_name:string|null;
  hr_approved_by_name:string|null;
  finance_approved_by_name:string|null;
  published_by_name:string|null;
  published_at:string|null;
  letter_doc_id:string|null;
  decision_comment:string|null;
  created_at:string;
};

type ArrearsQueueRow={
  id:string;
  employee_id:string;
  employee_number:string;
  display_name:string;
  revision_id:string;
  source_period:string;
  earnings_delta:number;
  pf_delta:number;
  tds_delta:number;
  net_delta:number;
  status:string;
  effective_from:string;
  revision_reason:string;
  created_at:string;
};

type RevisionsPayload={
  payrollMode:string;
  revisions:CompRevisionRow[];
  arrearsQueue:ArrearsQueueRow[];
};

export type EmpOption={
  employeeId:string;
  employeeNumber:string;
  displayName:string;
  departmentName:string;
  designationName:string;
  structure:{id:string;templateId:string|null;templateName:string;annualCtc:number;monthlyGross:number;currency:string}|null;
};

type PreviewPayload={
  employee:{id:string;employee_number:string;display_name:string};
  templateName:string;
  currentAnnualCtc:number;
  currentMonthlyGross:number;
  proposedAnnualCtc:number;
  proposedMonthlyGross:number;
  incrementPct:number;
  incrementAmount:number;
  currentEstimatedNetPay:number;
  proposedEstimatedNetPay:number;
  componentDiff:{code:string;name:string;category:string;currentMonthly:number;proposedMonthly:number;deltaMonthly:number}[];
  retroArrears:{sourcePeriod:string;earningsDelta:number;pfDelta:number;tdsDelta:number;netDelta:number}[];
  retroTotalEarnings:number;
  retroTotalNet:number;
};

const REASONS=['Annual Merit','Promotion','Market Correction','Confirmation','Role Change'] as const;
const CHAINS=[
  {id:'manager_hr_finance',label:'Manager → HR → Finance/Leadership'},
  {id:'hr_finance',label:'HR → Finance/Leadership'},
  {id:'hr_only',label:'Single-Step HR Approval'},
] as const;

function revTone(status:string):'ok'|'info'|'warn'|'bad'|'violet'|'neutral'{
  if(status==='Published')return 'ok';
  if(status==='Approved')return 'info';
  if(status==='Pending Approval'||status==='Manager Approved'||status==='HR Approved')return 'warn';
  if(status==='Returned')return 'violet';
  if(status==='Rejected')return 'bad';
  return 'neutral';
}

function fullDateWithYear(iso:string|null|undefined):string{
  if(!iso||!/^\d{4}-\d{2}-\d{2}/.test(iso))return iso||'—';
  const [y,m,d]=iso.slice(0,10).split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(y,m-1,d)));
}

export function CompensationRevisionsSection({initialEmployeeId}:{initialEmployeeId?:string}){
  const {can,companyBranding}=useApp();
  const canEdit=can('payroll.prepare')||can('payroll.close')||can('people.write');
  const canPublish=can('payroll.close')||can('payroll.prepare');

  const data=useData(()=>api<RevisionsPayload>('/compensation/revisions'),[]);
  const empData=useData(()=>api<{employees:EmpOption[]}>('/salary/employees'),[]);
  const tplData=useData(()=>api<{id:string;name:string;status:string}[]>('/salary/templates'),[]);

  const [tab,setTab]=useState<'revisions'|'arrears'>('revisions');
  const [statusFilter,setStatusFilter]=useState<string>('All');
  const [editing,setEditing]=useState<CompRevisionRow|null>(null);
  const [createOpen,setCreateOpen]=useState(Boolean(initialEmployeeId));
  const [bulkOpen,setBulkOpen]=useState(false);
  const [decideTarget,setDecideTarget]=useState<CompRevisionRow|null>(null);
  const [decideAction,setDecideAction]=useState<'Approve'|'Return'|'Reject'>('Approve');
  const [decideComment,setDecideComment]=useState('');
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  const revisions=data.data?.revisions||[];
  const arrearsQueue=data.data?.arrearsQueue||[];
  const employees=empData.data?.employees||[];
  const templates=(tplData.data||[]).filter(t=>t.status==='Active');

  const filteredRevs=useMemo(()=>revisions.filter(r=>statusFilter==='All'||r.status===statusFilter),[revisions,statusFilter]);
  const pendingCount=revisions.filter(r=>['Pending Approval','Manager Approved','HR Approved'].includes(r.status)).length;
  const approvedCount=revisions.filter(r=>r.status==='Approved').length;
  const publishedCount=revisions.filter(r=>r.status==='Published').length;
  const queuedArrearsAmt=arrearsQueue.filter(a=>a.status==='Queued').reduce((s,a)=>s+a.earnings_delta,0);

  async function submitRevision(id:string){
    setBusy(true);setErr('');setMsg('');
    try{
      await api(`/compensation/revisions/${id}/submit`,{method:'POST'});
      setMsg('Compensation revision submitted into the approval workflow.');
      await data.reload();
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function decideRevision(e:FormEvent){
    e.preventDefault();
    if(!decideTarget)return;
    setBusy(true);setErr('');setMsg('');
    try{
      const res=await api<{status:string;currentStage:string}>(`/compensation/revisions/${decideTarget.id}/decide`,{
        method:'POST',
        body:JSON.stringify({action:decideAction,comment:decideComment}),
      });
      setDecideTarget(null);setDecideComment('');
      setMsg(`Revision moved to "${res.status}"${res.currentStage&&res.currentStage!==res.status?` (next stage: ${res.currentStage})`:''}.`);
      await data.reload();
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function publishRevision(rev:CompRevisionRow){
    setBusy(true);setErr('');setMsg('');
    try{
      const res=await api<{queuedArrearsCount:number;queuedArrearsTotal:number}>(`/compensation/revisions/${rev.id}/publish`,{method:'POST'});
      const arrNote=res.queuedArrearsCount>0
        ?` ${res.queuedArrearsCount} retroactive arrear month(s) (${fmtMoney(res.queuedArrearsTotal)}) queued. Sync attendance in the next open pay run before approval.`
        :'';
      setMsg(`Published revision for ${rev.display_name}. New structure is Active and Salary Revision Letter saved to Documents & Letters.${arrNote}`);
      await Promise.all([data.reload(),empData.reload()]);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function downloadLetter(rev:CompRevisionRow){
    setErr('');
    try{
      const letter=await api<RevisionLetterPayload>(`/compensation/revisions/${rev.id}/letter`);
      await downloadRevisionLetterPdf(letter,companyBranding?.logoDataUrl);
    }catch(ex){setErr((ex as Error).message)}
  }

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Pending approval',value:pendingCount,sub:'Manager → HR → Finance',tone:pendingCount?'warn':'ok',icon:Send,onClick:()=>setStatusFilter('Pending Approval')},
      {label:'Ready to publish',value:approvedCount,sub:'Approved & awaiting activation',tone:approvedCount?'info':'neutral',icon:CheckCircle2,onClick:()=>setStatusFilter('Approved')},
      {label:'Published revisions',value:publishedCount,sub:'Active with PDF letters',tone:'ok',icon:TrendingUp,onClick:()=>setStatusFilter('Published')},
      {label:'Queued retro arrears',value:fmtMoney(queuedArrearsAmt),sub:`${arrearsQueue.filter(a=>a.status==='Queued').length} period(s) for next pay run`,tone:queuedArrearsAmt>0?'violet':'neutral',icon:Calculator,onClick:()=>setTab('arrears')},
    ]}/>

    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
      <Tabs
        label="Compensation revision sections"
        value={tab}
        onChange={v=>setTab(v as typeof tab)}
        items={[
          {id:'revisions',label:`Revision Workflow (${revisions.length})`,icon:TrendingUp},
          {id:'arrears',label:`Retroactive Arrears Queue (${arrearsQueue.filter(a=>a.status==='Queued').length})`,icon:Calculator},
        ]}
      />
      <div className="inline-actions">
        <button type="button" className="button sm" onClick={()=>void data.reload()}><RefreshCw size={13}/>Refresh</button>
        {canEdit&&<button type="button" className="button sm" onClick={()=>setBulkOpen(true)}><Layers size={14}/>Bulk Increment Cycle</button>}
        {canEdit&&<button type="button" className="button sm primary" onClick={()=>setCreateOpen(true)}><Plus size={14}/>New Salary Revision</button>}
      </div>
    </div>

    {tab==='revisions'&&<Panel
      title="Compensation increments & salary revisions"
      sub="Draft → Pending Approval (Manager → HR → Finance) → Approved → Published. Publishing supersedes the prior structure, queues retro arrears for closed months, and issues a PDF Revision Letter."
      actions={<div className="seg-filter" role="group" aria-label="Filter revisions by status">
        {(['All','Draft','Pending Approval','Manager Approved','HR Approved','Approved','Published','Returned'] as const).map(s=>
          <button key={s} type="button" className={statusFilter===s?'active':''} onClick={()=>setStatusFilter(s)}>{s==='Pending Approval'?'Pending':s}</button>
        )}
      </div>}
    >
      {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:filteredRevs.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><TrendingUp size={20}/></div>
          <h3>No compensation revisions yet</h3>
          <p>Initiate an individual salary increment or run a bulk appraisal cycle with live CTC breakdown previews and multi-level approval guardrails.</p>
          {canEdit&&<div className="inline-actions" style={{justifyContent:'center'}}>
            <button type="button" className="button primary" onClick={()=>setCreateOpen(true)}><Plus size={14}/>New Salary Revision</button>
            <button type="button" className="button" onClick={()=>setBulkOpen(true)}><Layers size={14}/>Bulk Increment Cycle</button>
          </div>}
        </div>:
        <DataGrid
          label="Compensation revisions"
          rows={filteredRevs}
          rowKey={r=>r.id}
          exportTitle="Compensation Revisions Register"
          exportFilename="compensation-revisions"
          empty="No revisions match this filter."
          columns={[
            {id:'emp',label:'Employee',sortBy:r=>r.display_name,exportValue:r=>`${r.display_name} (${r.employee_number})`,render:r=><><strong>{r.display_name}</strong><small className="mono">{r.employee_number}{r.cycle_name?` · ${r.cycle_name}`:''}</small></>},
            {id:'eff',label:'Effective Date',sortBy:r=>r.effective_from,render:r=><span className="mono">{fullDateWithYear(r.effective_from)}</span>},
            {id:'reason',label:'Reason',sortBy:r=>r.revision_reason,render:r=><><span>{r.revision_reason}</span>{r.decision_comment&&<small className="muted">{r.decision_comment}</small>}</>},
            {id:'ctc',label:'Current → Proposed CTC',sortBy:r=>r.proposed_annual_ctc,exportValue:r=>`${r.current_annual_ctc} -> ${r.proposed_annual_ctc}`,render:r=><div className="mono">
              <span className="muted" style={{fontSize:12}}>{r.current_annual_ctc?fmtMoney(r.current_annual_ctc):'New'}</span>
              {' → '}
              <strong>{fmtMoney(r.proposed_annual_ctc)}</strong>
              <small style={{display:'block'}}>Gross: {fmtMoney(r.proposed_monthly_gross)}/mo</small>
            </div>},
            {id:'hike',label:'% Hike',sortBy:r=>r.increment_pct,render:r=>{
              const overCap=r.budget_cap_pct!==null&&r.increment_pct>r.budget_cap_pct;
              return <div style={{display:'flex',flexDirection:'column',gap:3,alignItems:'flex-start'}}>
                <Pill tone={r.increment_pct>0?'ok':r.increment_pct<0?'bad':'neutral'}>{r.increment_pct>0?'+':''}{r.increment_pct}%</Pill>
                {overCap&&<small className="tone-warn" style={{fontSize:11}}>Cap {r.budget_cap_pct}%</small>}
              </div>;
            }},
            {id:'status',label:'Workflow Stage',sortBy:r=>r.status,render:r=><>
              <Pill tone={revTone(r.status)}>{r.status}</Pill>
              {['Pending Approval','Manager Approved','HR Approved'].includes(r.status)&&<small className="muted">Next: {r.current_stage}</small>}
            </>},
            {id:'act',label:'Actions',render:r=><span className="inline-actions">
              {['Draft','Returned'].includes(r.status)&&canEdit&&<button type="button" className="button sm" disabled={busy} onClick={()=>setEditing(r)}>Edit</button>}
              {['Draft','Returned'].includes(r.status)&&canEdit&&<button type="button" className="button sm primary" disabled={busy} onClick={()=>void submitRevision(r.id)}><Send size={12}/>Submit</button>}
              {['Pending Approval','Manager Approved','HR Approved'].includes(r.status)&&<button type="button" className="button sm primary" disabled={busy} onClick={()=>{setDecideTarget(r);setDecideAction('Approve');setDecideComment('');setErr('')}}>Review ({r.current_stage})</button>}
              {r.status==='Approved'&&canPublish&&<button type="button" className="button sm primary" disabled={busy} onClick={()=>void publishRevision(r)}><Sparkles size={12}/>Publish</button>}
              {r.status==='Published'&&<button type="button" className="button sm" onClick={()=>void downloadLetter(r)}><Download size={12}/>Letter PDF</button>}
            </span>},
          ]}
        />}
    </Panel>}

    {tab==='arrears'&&<Panel
      title="Retroactive salary arrears queue"
      sub="Closed payslips are never mutated. When a published revision has an effective date earlier than closed pay runs, arrears (earnings + statutory PF/TDS delta) queue here and auto-apply to the next open Monthly Pay Run."
    >
      <DataGrid
        label="Retroactive salary arrears"
        rows={arrearsQueue}
        rowKey={a=>a.id}
        exportTitle="Retroactive Salary Arrears Queue"
        exportFilename="retroactive-salary-arrears"
        empty="No retroactive salary arrears queued. Arrears are automatically generated whenever a back-dated revision is published."
        columns={[
          {id:'emp',label:'Employee',render:a=><><strong>{a.display_name}</strong><small className="mono">{a.employee_number}</small></>},
          {id:'period',label:'Elapsed Month',render:a=><strong className="mono">{a.source_period}</strong>},
          {id:'eff',label:'Revision Eff.',render:a=><span className="mono">{shortDate(a.effective_from)} · {a.revision_reason}</span>},
          {id:'earn',label:'Earnings Delta',render:a=><strong className="mono tone-ok">{fmtMoney(a.earnings_delta)}</strong>},
          {id:'pf',label:'PF Delta',render:a=><span className="mono">{fmtMoney(a.pf_delta)}</span>},
          {id:'tds',label:'TDS Delta',render:a=><span className="mono">{fmtMoney(a.tds_delta)}</span>},
          {id:'net',label:'Est. Net Arrear',render:a=><strong className="mono">{fmtMoney(a.net_delta)}</strong>},
          {id:'st',label:'Status',render:a=><Pill tone={a.status==='Applied'?'ok':'warn'}>{a.status}</Pill>},
        ]}
      />
    </Panel>}

    {(createOpen||editing)&&<SingleRevisionDialog
      editing={editing}
      lockEmployee={!!editing}
      employees={employees}
      templates={templates}
      initialEmployeeId={editing?.employee_id||initialEmployeeId}
      onClose={()=>{setCreateOpen(false);setEditing(null)}}
      onSaved={async text=>{setCreateOpen(false);setEditing(null);setMsg(text);await data.reload()}}
    />}

    {bulkOpen&&<BulkCycleDialog
      employees={employees}
      onClose={()=>setBulkOpen(false)}
      onSaved={async text=>{setBulkOpen(false);setMsg(text);await data.reload()}}
    />}

    <Dialog
      open={Boolean(decideTarget)}
      onClose={()=>{setDecideTarget(null);setDecideComment('')}}
      title={decideTarget?`Review Revision · ${decideTarget.display_name}`:'Review Revision'}
      sub={decideTarget?`Stage: ${decideTarget.current_stage} · ${fmtMoney(decideTarget.current_annual_ctc)} → ${fmtMoney(decideTarget.proposed_annual_ctc)} (+${decideTarget.increment_pct}%) · Eff. ${fullDateWithYear(decideTarget.effective_from)}`:''}
      footer={decideTarget&&<>
        <button type="button" className="button" onClick={()=>setDecideTarget(null)}>Cancel</button>
        <button type="submit" form="rev-decide-form" className={`button ${decideAction==='Reject'?'danger':'primary'}`} disabled={busy||(decideAction!=='Approve'&&decideComment.trim().length<2)}>
          {busy?'Saving…':decideAction==='Approve'?`Approve (${decideTarget.current_stage})`:decideAction==='Return'?'Return to Draft':'Reject Revision'}
        </button>
      </>}
    >
      {decideTarget&&<form id="rev-decide-form" onSubmit={decideRevision} className="stack">
        {decideTarget.budget_cap_pct!==null&&decideTarget.increment_pct>decideTarget.budget_cap_pct&&<div className="alert warn">
          <AlertTriangle size={14}/> Hike ({decideTarget.increment_pct}%) exceeds the configured cycle budget guardrail ({decideTarget.budget_cap_pct}%). Confirm leadership justification before approving.
        </div>}
        <div className="seg-filter" role="group" aria-label="Decision action">
          <button type="button" className={decideAction==='Approve'?'active':''} onClick={()=>setDecideAction('Approve')}><CheckCircle2 size={13}/>Approve Stage</button>
          <button type="button" className={decideAction==='Return'?'active':''} onClick={()=>setDecideAction('Return')}><RotateCcw size={13}/>Return for Edit</button>
          <button type="button" className={decideAction==='Reject'?'active':''} onClick={()=>setDecideAction('Reject')}><XCircle size={13}/>Reject</button>
        </div>
        <label style={{marginBottom:0}}>
          {decideAction==='Approve'?'Approval note (optional)':'Comment (required for Return / Reject)'}
          <textarea
            value={decideComment}
            onChange={e=>setDecideComment(e.target.value)}
            required={decideAction!=='Approve'}
            minLength={decideAction!=='Approve'?2:0}
            maxLength={500}
            rows={3}
            placeholder={decideAction==='Approve'?'Approved within merit guidelines':'Explain why this revision is being returned or rejected…'}
          />
        </label>
      </form>}
    </Dialog>
  </div>;
}

export function SingleRevisionDialog({
  editing,
  employees:propEmployees,
  templates:propTemplates,
  initialEmployeeId,
  lockEmployee=false,
  panelClassName,
  onClose,
  onSaved,
}:{
  editing?:CompRevisionRow|null;
  employees?:EmpOption[];
  templates?:{id:string;name:string}[];
  initialEmployeeId?:string;
  lockEmployee?:boolean;
  panelClassName?:string;
  onClose:()=>void;
  onSaved:(msg:string)=>Promise<void>|void;
}){
  const needsEmpFetch=!propEmployees;
  const needsTplFetch=!propTemplates;
  const fetchedEmps=useData(()=>needsEmpFetch?api<{employees:EmpOption[]}>('/salary/employees'):Promise.resolve(null),[needsEmpFetch]);
  const fetchedTpls=useData(()=>needsTplFetch?api<{id:string;name:string;status:string}[]>('/salary/templates'):Promise.resolve(null),[needsTplFetch]);

  const employees=useMemo(()=>propEmployees||fetchedEmps.data?.employees||[],[propEmployees,fetchedEmps.data]);
  const templates=useMemo(()=>propTemplates||(fetchedTpls.data||[]).filter(t=>t.status==='Active'),[propTemplates,fetchedTpls.data]);

  const [employeeId,setEmployeeId]=useState(()=>initialEmployeeId||propEmployees?.find(e=>e.structure)?.employeeId||propEmployees?.[0]?.employeeId||'');
  const [mode,setMode]=useState<'pct'|'ctc'>(editing?'ctc':'pct');
  const [incrementPct,setIncrementPct]=useState('10');
  const [proposedCtc,setProposedCtc]=useState(editing?String(editing.proposed_annual_ctc):'');
  const [templateId,setTemplateId]=useState(editing?.template_id||'');
  const [effectiveFrom,setEffectiveFrom]=useState(()=>editing?.effective_from||new Date().toISOString().slice(0,8)+'01');
  const [reason,setReason]=useState<string>(editing?.revision_reason||REASONS[0]);
  const [approvalChain,setApprovalChain]=useState<string>(editing?.approval_chain||'manager_hr_finance');
  const [budgetCapPct,setBudgetCapPct]=useState(editing?String(editing.budget_cap_pct??''):'15');
  const [notes,setNotes]=useState(editing?.internal_notes||'');
  const [preview,setPreview]=useState<PreviewPayload|null>(null);
  const [previewLoading,setPreviewLoading]=useState(false);
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    if(!employeeId&&employees.length){
      setEmployeeId(initialEmployeeId||employees.find(e=>e.structure)?.employeeId||employees[0].employeeId);
    }
  },[employeeId,employees,initialEmployeeId]);

  const selectedEmp=employees.find(e=>e.employeeId===employeeId)||null;

  useEffect(()=>{
    if(selectedEmp?.structure&&!proposedCtc){
      setProposedCtc(String(Math.round(selectedEmp.structure.annualCtc*1.1)));
    }
  },[selectedEmp?.employeeId,selectedEmp?.structure,proposedCtc]);

  useEffect(()=>{
    setPreview(null);
    setPreviewLoading(false);
    if(!employeeId||!effectiveFrom||(mode==='pct'&&!incrementPct.trim()))return;
    let current=true;
    const pctNum=mode==='pct'?Number(incrementPct):undefined;
    const ctcNum=mode==='ctc'?Number(proposedCtc):undefined;
    if(mode==='pct'&&(!Number.isFinite(pctNum)||!selectedEmp?.structure)){setPreview(null);return;}
    if(mode==='ctc'&&(!Number.isFinite(ctcNum)||(ctcNum||0)<12000)){setPreview(null);return;}

    const timer=setTimeout(()=>{
      setPreviewLoading(true);
      api<PreviewPayload>('/compensation/revisions/preview',{
        method:'POST',
        body:JSON.stringify({
          employeeId,
          templateId:templateId||undefined,
          incrementPct:mode==='pct'?pctNum:undefined,
          proposedAnnualCtc:mode==='ctc'?ctcNum:undefined,
          effectiveFrom,
        }),
      }).then(res=>{if(current){setPreview(res);setErr('')}}).catch(e=>{if(current)setErr((e as Error).message)}).finally(()=>{if(current)setPreviewLoading(false)});
    },260);
    return ()=>{current=false;clearTimeout(timer)};
  },[employeeId,mode,incrementPct,proposedCtc,templateId,effectiveFrom,selectedEmp?.structure]);

  async function save(submitImmediately:boolean){
    setBusy(true);setErr('');
    try{
      await api(editing?'/compensation/revisions/'+editing.id:'/compensation/revisions',{
        method:editing?'PATCH':'POST',
        body:JSON.stringify({
          employeeId,
          templateId:templateId||(editing?null:undefined),
          incrementPct:mode==='pct'?Number(incrementPct):undefined,
          proposedAnnualCtc:mode==='ctc'?Number(proposedCtc):undefined,
          effectiveFrom,
          revisionReason:reason,
          approvalChain,
          budgetCapPct:budgetCapPct?Number(budgetCapPct):null,
          internalNotes:notes||undefined,
          submitImmediately,
        }),
      });
      await onSaved(editing?'Revision updated. Submit it for a new review.':submitImmediately?'Salary revision created and submitted for approval.':'Salary revision saved as Draft.');
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  const capNum=budgetCapPct?Number(budgetCapPct):null;
  const overBudget=preview&&capNum!==null&&preview.incrementPct>capNum;

  return <Dialog
    open
    wide
    panelClassName={panelClassName}
    onClose={onClose}
    title={editing?`Edit salary revision · ${editing.display_name}`:selectedEmp?`Initiate Salary Increment & Revision · ${selectedEmp.displayName}`:'Initiate Salary Increment & Revision'}
    sub="Enter either % Increment or New Annual CTC to auto-calculate component breakdown and preview Current vs. Proposed impact."
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button type="button" className="button" disabled={busy||!preview} onClick={()=>void save(false)}>{editing?'Save changes':'Save as Draft'}</button>
      {!editing&&<button type="button" className="button primary" disabled={busy||!preview} onClick={()=>void save(true)}><Send size={13}/>{busy?'Submitting…':'Submit for Approval'}</button>}
    </>}
  >
    <div className="stack">
      {editing?.decision_comment&&<p className="note">Reviewer feedback · {editing.decision_comment}</p>}
      <div className="grid g-2" style={{alignItems:'start'}}>
        <label>Employee
          <select value={employeeId} disabled={Boolean(lockEmployee&&initialEmployeeId)} onChange={e=>{
            setEmployeeId(e.target.value);
            const emp=employees.find(x=>x.employeeId===e.target.value);
            if(emp?.structure){setProposedCtc(String(Math.round(emp.structure.annualCtc*1.1)));}
          }}>
            {!employees.length&&<option value={employeeId}>Loading employees…</option>}
            {employees.map(e=><option key={e.employeeId} value={e.employeeId}>
              {e.displayName} ({e.employeeNumber}) {e.structure?`· ${fmtMoney(e.structure.annualCtc)}`:'· No active CTC'}
            </option>)}
          </select>
        </label>
        <label>Revision Reason
          <select value={reason} onChange={e=>setReason(e.target.value)}>
            {REASONS.map(r=><option key={r} value={r}>{r}</option>)}
          </select>
        </label>
      </div>

      <div className="grid g-3" style={{alignItems:'start'}}>
        <div>
          <span style={{display:'block',fontSize:11.5,fontWeight:600,color:'var(--text-2)',marginBottom:5}}>Input Mode</span>
          <div className="seg-filter" role="group">
            <button type="button" className={mode==='pct'?'active':''} onClick={()=>setMode('pct')}>% Increment</button>
            <button type="button" className={mode==='ctc'?'active':''} onClick={()=>{setMode('ctc');if(!proposedCtc&&selectedEmp?.structure)setProposedCtc(String(Math.round(selectedEmp.structure.annualCtc*1.1)))}}>New Annual CTC</button>
          </div>
        </div>
        {mode==='pct'?<label>% Increment
          <input type="number" step="0.5" min="-50" max="300" value={incrementPct} onChange={e=>setIncrementPct(e.target.value)} required/>
        </label>:<label>Proposed Annual CTC (INR)
          <input type="number" step="1000" min="12000" max="500000000" value={proposedCtc} onChange={e=>setProposedCtc(e.target.value)} required/>
        </label>}
        <label>Effective Date
          <input type="date" value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)} required/>
        </label>
      </div>

      <div className="grid g-3">
        <label>Salary Template (optional)
          <select value={templateId} onChange={e=>setTemplateId(e.target.value)}>
            <option value="">Keep assigned template</option>
            {templates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>Approval Workflow
          <select value={approvalChain} onChange={e=>setApprovalChain(e.target.value)}>
            {CHAINS.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label>Budget Guardrail Cap (%)
          <input type="number" step="0.5" min="0" max="200" value={budgetCapPct} onChange={e=>setBudgetCapPct(e.target.value)} placeholder="e.g. 15"/>
        </label>
      </div>

      <label>Internal Notes (HR / Approver only — never shown to employee)
        <input value={notes} onChange={e=>setNotes(e.target.value)} maxLength={600} placeholder="e.g. Exceeded Q4 KPIs; promoted to Senior Lead"/>
      </label>

      {overBudget&&<div className="alert warn">
        <AlertTriangle size={14}/> Proposed hike (+{preview.incrementPct}%) exceeds the {capNum}% budget cap guardrail. Leadership approval is flagged.
      </div>}

      {previewLoading&&<div className="muted" style={{fontSize:12}}>Calculating live CTC breakdown…</div>}

      {preview&&<div className="panel" style={{padding:14,background:'var(--surface-2)'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:10,marginBottom:10}}>
          <div>
            <strong style={{fontSize:13.5}}>Current vs. Proposed Diff Preview</strong>
            <div className="muted" style={{fontSize:12}}>{preview.templateName} · Effective {fullDateWithYear(effectiveFrom)}</div>
          </div>
          <div style={{display:'flex',gap:14,alignItems:'center'}} className="mono">
            <span>{fmtMoney(preview.currentAnnualCtc)} <ArrowRight size={12} style={{verticalAlign:'middle'}}/> <strong>{fmtMoney(preview.proposedAnnualCtc)}</strong></span>
            <Pill tone={preview.incrementPct>=0?'ok':'bad'}>{preview.incrementPct>=0?'+':''}{preview.incrementPct}% ({fmtMoney(preview.incrementAmount)}/yr)</Pill>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Component</th><th className="num">Current / mo</th><th className="num">Proposed / mo</th><th className="num">Delta / mo</th></tr></thead>
            <tbody>
              {preview.componentDiff.map(c=><tr key={c.code}>
                <td>{c.name}{c.category==='employer_contribution'&&<small className="muted"> (Employer CTC)</small>}</td>
                <td className="num mono muted">{fmtMoney(c.currentMonthly)}</td>
                <td className="num mono"><strong>{fmtMoney(c.proposedMonthly)}</strong></td>
                <td className={`num mono ${c.deltaMonthly>0?'tone-ok':c.deltaMonthly<0?'tone-bad':'muted'}`}>{c.deltaMonthly>0?'+':''}{fmtMoney(c.deltaMonthly)}</td>
              </tr>)}
            </tbody>
            <tfoot>
              <tr>
                <th>Monthly Gross Salary</th>
                <th className="num mono">{fmtMoney(preview.currentMonthlyGross)}</th>
                <th className="num mono">{fmtMoney(preview.proposedMonthlyGross)}</th>
                <th className="num mono tone-ok">+{fmtMoney(preview.proposedMonthlyGross-preview.currentMonthlyGross)}</th>
              </tr>
              <tr>
                <th>Est. Monthly Take-Home</th>
                <th className="num mono">{fmtMoney(preview.currentEstimatedNetPay)}</th>
                <th className="num mono">{fmtMoney(preview.proposedEstimatedNetPay)}</th>
                <th className="num mono tone-info">+{fmtMoney(preview.proposedEstimatedNetPay-preview.currentEstimatedNetPay)}</th>
              </tr>
            </tfoot>
          </table>
        </div>
        {preview.retroArrears.length>0&&<div className="info-strip" style={{marginTop:10}}>
          <FileText size={14}/>
          <span><strong>Retroactive Arrears Detected ({preview.retroArrears.length} closed month{preview.retroArrears.length>1?'s':''}):</strong> {fmtMoney(preview.retroTotalEarnings)} gross arrears (est. {fmtMoney(preview.retroTotalNet)} net) will automatically queue into the next open Monthly Pay Run on Publish. Closed payslips remain immutable.</span>
        </div>}
      </div>}

      {err&&<div className="alert error" role="alert" style={{marginBottom:0}}>{err}</div>}
    </div>
  </Dialog>;
}

function BulkCycleDialog({
  employees,
  onClose,
  onSaved,
}:{
  employees:EmpOption[];
  onClose:()=>void;
  onSaved:(msg:string)=>Promise<void>;
}){
  const eligible=useMemo(()=>employees.filter(e=>e.structure),[employees]);
  const [cycleName,setCycleName]=useState(`Annual Appraisal FY ${new Date().getFullYear()}-${String(new Date().getFullYear()+1).slice(-2)}`);
  const [effectiveFrom,setEffectiveFrom]=useState(()=>new Date().toISOString().slice(0,8)+'01');
  const [reason,setReason]=useState<string>('Annual Merit');
  const [defaultPct,setDefaultPct]=useState('10');
  const [budgetCapPct,setBudgetCapPct]=useState('12');
  const [selected,setSelected]=useState<Record<string,boolean>>(()=>Object.fromEntries(eligible.slice(0,10).map(e=>[e.employeeId,true])));
  const [customPct,setCustomPct]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  const chosenList=eligible.filter(e=>selected[e.employeeId]);
  const totalCurrent=chosenList.reduce((s,e)=>s+(e.structure?.annualCtc||0),0);
  const totalDelta=chosenList.reduce((s,e)=>{
    const pct=Number(customPct[e.employeeId]??defaultPct)||0;
    return s+Math.round(((e.structure?.annualCtc||0)*pct)/100);
  },0);
  const weightedPct=totalCurrent>0?Math.round((totalDelta/totalCurrent)*1000)/10:0;
  const cap=Number(budgetCapPct)||0;

  async function runBulk(submitImmediately:boolean){
    if(!chosenList.length){setErr('Select at least one employee.');return;}
    setBusy(true);setErr('');
    try{
      const res=await api<{count:number;totalAnnualDelta:number}>('/compensation/revisions/bulk',{
        method:'POST',
        body:JSON.stringify({
          cycleName,
          effectiveFrom,
          revisionReason:reason,
          approvalChain:'manager_hr_finance',
          budgetCapPct:cap||null,
          submitImmediately,
          items:chosenList.map(e=>({
            employeeId:e.employeeId,
            incrementPct:Number(customPct[e.employeeId]??defaultPct)||0,
          })),
        }),
      });
      await onSaved(`Bulk cycle "${cycleName}" created ${res.count} revision(s) (+${fmtMoney(res.totalAnnualDelta)}/yr total impact).`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  return <Dialog
    open
    wide
    onClose={onClose}
    title="Bulk Increment Cycle"
    sub="Apply an appraisal increment across multiple employees with budget guardrail tracking."
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button type="button" className="button" disabled={busy||!chosenList.length} onClick={()=>void runBulk(false)}>Save Batch as Draft</button>
      <button type="button" className="button primary" disabled={busy||!chosenList.length} onClick={()=>void runBulk(true)}><Send size={13}/>{busy?'Creating…':'Submit Cycle for Approval'}</button>
    </>}
  >
    <div className="stack">
      <div className="grid g-3">
        <label>Cycle Name<input value={cycleName} onChange={e=>setCycleName(e.target.value)} required/></label>
        <label>Effective Date<input type="date" value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)} required/></label>
        <label>Reason
          <select value={reason} onChange={e=>setReason(e.target.value)}>
            {REASONS.map(r=><option key={r} value={r}>{r}</option>)}
          </select>
        </label>
      </div>
      <div className="grid g-2">
        <label>Default % Increment<input type="number" step="0.5" value={defaultPct} onChange={e=>setDefaultPct(e.target.value)}/></label>
        <label>Cycle Budget Cap (%)<input type="number" step="0.5" value={budgetCapPct} onChange={e=>setBudgetCapPct(e.target.value)}/></label>
      </div>

      <div className={`alert ${cap>0&&weightedPct>cap?'warn':''}`} style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <span><Users size={14} style={{verticalAlign:'middle',marginRight:6}}/><strong>{chosenList.length}</strong> employee(s) selected · Weighted avg hike: <strong className="mono">{weightedPct}%</strong>{cap>0?` (Budget cap: ${cap}%)`:''}</span>
        <strong className="mono">+{fmtMoney(totalDelta)} / yr</strong>
      </div>

      <div className="table-scroll" style={{maxHeight:260}}>
        <table>
          <thead><tr><th><input type="checkbox" checked={chosenList.length===eligible.length&&eligible.length>0} onChange={e=>setSelected(Object.fromEntries(eligible.map(x=>[x.employeeId,e.target.checked])))}/></th><th>Employee</th><th className="num">Current CTC</th><th className="num">% Hike</th><th className="num">Proposed CTC</th></tr></thead>
          <tbody>
            {eligible.map(e=>{
              const pct=Number(customPct[e.employeeId]??defaultPct)||0;
              const nextCtc=Math.round((e.structure?.annualCtc||0)*(1+pct/100));
              return <tr key={e.employeeId}>
                <td><input type="checkbox" checked={Boolean(selected[e.employeeId])} onChange={ev=>setSelected(p=>({...p,[e.employeeId]:ev.target.checked}))}/></td>
                <td><strong>{e.displayName}</strong><small className="mono" style={{display:'block'}}>{e.employeeNumber} · {e.departmentName}</small></td>
                <td className="num mono muted">{fmtMoney(e.structure?.annualCtc||0)}</td>
                <td className="num" style={{width:96}}><input type="number" step="0.5" value={customPct[e.employeeId]??defaultPct} onChange={ev=>setCustomPct(p=>({...p,[e.employeeId]:ev.target.value}))} style={{width:78,textAlign:'right'}}/></td>
                <td className="num mono"><strong>{fmtMoney(nextCtc)}</strong></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>

      {err&&<div className="alert error" role="alert" style={{marginBottom:0}}>{err}</div>}
    </div>
  </Dialog>;
}
