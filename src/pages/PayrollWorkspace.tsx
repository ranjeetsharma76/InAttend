import {sealBlockers} from '../../shared/finance/sealChecks.js';
import {neutralizeCsvCell} from '../../shared/imports/csvUtils.js';
import {AlertTriangle,ArrowLeft,ArrowRight,Building2,CheckCircle2,Download,FileCheck2,FileSpreadsheet,Info,Lock,Plus,RefreshCw,Search,Settings2,ShieldCheck} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Pager,Panel,Pill,Tabs,useData,useGridSearch,usePaged} from '../components/ui';
import {ManualPayroll} from '../features/ManualPayroll';
import {PayrollArrears} from '../features/PayrollArrears';
import {PayrollExportTemplates,TemplateExportBar} from '../features/PayrollExportTemplates';
import {SealedExportsPanel} from '../features/admin/integrations/SealedExportsPanel';
import {PayrollPolicy} from '../features/PayrollPolicy';
import {PayrollRunsSection} from '../features/PayrollRuns';
import {PayrollSiteSignoffs} from '../features/PayrollSiteSignoffs';
import {CompensationRevisionsSection} from '../features/CompensationRevisions';
import {SalaryStructuresSection} from '../features/SalaryStructures';
import {StatutoryFinanceSection} from '../features/StatutoryFinance';
import {ExtendedStatutoryPanel,PayrollVarianceAuditPanel} from '../features/StatutoryComplianceSuite';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {dateTime} from '../lib/time';

type PeriodOverview={
  id:string;period:string;state:string;createdAt:string;changedAt:string|null;
  snapshotCount:number;latestVersion:number|null;latestVersionId:string|null;sealedCount:number;
  siteSignoffRequired:boolean;sitesSigned:number;activeSites:number;
  assignedShifts:number;employeesWithShifts:number;
  pendingRegularizations:number;pendingLeave:number;unresolvedDeviceEvents:number;
  blockerCount:number;approvedEncashmentDays:number;approvedEncashmentCount:number;
};
type Readiness={period:string;checkedAt:string;assignedShifts:number;employeesWithShifts:number;pendingRegularizations:number;pendingLeave:number;unresolvedDeviceEvents:number};
type Coverage={matched:number;outsideCount:number;ambiguousWindows:number;uncertainSite:number;outside:{id:string;employeeId:string;occurredAt:string;siteDate:string}[];ambiguous:{id:string;employeeId:string;occurredAt:string;siteDate:string}[];uncertain:{id:string;employeeId:string;occurredAt:string}[];truncated:boolean};
type Snapshot={id:string;created_at:string;sha256:string};
type EvidenceReview={period:string;missingIn:number;exceptions:number;shifts:{id:string;employeeId:string;date:string;punchCount:number;workedMinutes:number;noIn:boolean;exceptions:string[]}[]};
type Acknowledgement={id:string;created_at:string;note:string;reviewer:string};
type Drift={snapshotId:string;checkedAt:string;added:number;removed:number;changed:number};
type ReconData={period:string;state:string;events:{from_state:string;to_state:string;reason_code:string;reason:string;created_at:string}[];versions:{id:string;version:number;sha256:string;created_at:string}[]};
type Sealed={id:string;version:number;sha256:string;sealed_at:string};
type EmpBreakdownRow={
  employeeId:string;employeeNumber:string;displayName:string;siteName:string;
  calendarDays:number;rosteredShifts:number;punchCount:number;
  unpaidLeaveDays:number;confirmedAbsenceDays:number;approvedOvertimeMinutes:number;
  arrearsPayableDays:number;arrearsOvertimeMinutes:number;encashmentDays:number;payableDays:number;
};
type BreakdownPayload={period:string;calendarDays:number;boundaryNote:string;employees:EmpBreakdownRow[]};

type StepKey='evidence'|'exceptions'|'calculate'|'sites'|'seal';
const stepOrder:StepKey[]=['evidence','exceptions','calculate','sites','seal'];
const stateTone=(s:string)=>s==='Sealed'?'ok':s==='Closing'?'info':s==='Reopened'?'warn':'neutral';

function csvSafe(value:unknown):string{return neutralizeCsvCell(value);}

function triggerDownload(content:string,filename:string,mime:string){
  const url=URL.createObjectURL(new Blob([content],{type:mime}));
  const a=document.createElement('a');
  a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function defaultPayrollMonth(existing:PeriodOverview[]):string{
  const now=new Date();
  const cur=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  if(!existing.some(p=>p.period===cur))return cur;
  const prev=new Date(now.getFullYear(),now.getMonth()-1,1);
  return `${prev.getFullYear()}-${String(prev.getMonth()+1).padStart(2,'0')}`;
}

function resolvePayrollSection(raw:string|null,salaryOn:boolean,periodCloseOn=true,templatesOn=true):'runs'|'structures'|'revisions'|'statutory'|'variance'|'compliance'|'closing'|'templates'{
  if(raw==='variance'&&salaryOn)return 'variance';
  if(raw==='compliance'&&salaryOn)return 'compliance';
  if(raw==='statutory'&&salaryOn)return 'statutory';
  if(raw==='revisions'&&salaryOn)return 'revisions';
  if(raw==='structures'&&salaryOn)return 'structures';
  if(raw==='templates'&&templatesOn)return 'templates';
  if(raw==='closing'&&periodCloseOn)return 'closing';
  if(salaryOn)return 'runs';
  if(periodCloseOn)return 'closing';
  return templatesOn?'templates':'runs';
}

export function PayrollWorkspacePage({params}:{params:URLSearchParams}){
  const {can,moduleOn,workspace,pageSize,features}=useApp();
  const salaryOn=moduleOn('payroll')&&['basic','full'].includes(features?.payrollMode);
  const periodCloseOn=moduleOn('period_close');
  const templatesOn=moduleOn('payroll_connector');
  const fullStatutory=salaryOn&&features?.payrollMode==='full';
  const paramSection=params.get('section');
  const paramDraft=params.get('draft')||'';
  const paramSub=params.get('sub')||undefined;
  const paramEmployeeId=params.get('employeeId')||undefined;
  const [section,setSection]=useState<'runs'|'structures'|'revisions'|'statutory'|'variance'|'compliance'|'closing'|'templates'>(()=>
    resolvePayrollSection(paramSection,salaryOn,periodCloseOn,templatesOn)
  );
  const overview=useData(()=>periodCloseOn?api<PeriodOverview[]>('/payroll/periods/overview'):Promise.resolve([] as PeriodOverview[]),[periodCloseOn]);
  const [selectedId,setSelectedId]=useState(()=>paramDraft);
  useEffect(()=>{
    if(paramSection!==null)setSection(resolvePayrollSection(paramSection,salaryOn,periodCloseOn,templatesOn));
  },[paramSection,salaryOn,periodCloseOn,templatesOn]);
  useEffect(()=>{
    if(paramDraft)setSelectedId(paramDraft);
  },[paramDraft]);
  const [step,setStep]=useState<StepKey>('evidence');
  const [q,setQ]=useGridSearch('payroll-periods');
  const [createOpen,setCreateOpen]=useState(false);
  const [createErr,setCreateErr]=useState('');
  const [busy,setBusy]=useState(false);

  const periods=overview.data||[];
  const filtered=useMemo(()=>periods.filter(p=>`${p.period} ${p.state}`.toLowerCase().includes(q.trim().toLowerCase())),[periods,q]);
  const pg=usePaged(filtered,pageSize);
  const activePeriod=periodCloseOn?(periods.find(p=>p.id===selectedId)||null):null;

  async function createDraft(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setCreateErr('');setBusy(true);
    try{
      const period=String(new FormData(e.currentTarget).get('period')||'');
      const created=await api<{id:string}>('/payroll/drafts',{method:'POST',body:JSON.stringify({period})});
      setCreateOpen(false);
      await overview.reload();
      if(created?.id){setSelectedId(created.id);setStep('evidence');}
    }catch(err){
      setCreateErr((err as Error).message);
    }finally{
      setBusy(false);
    }
  }

  if(activePeriod){
    return <PeriodDetailView
      period={activePeriod}
      step={step}
      onStep={setStep}
      onBack={()=>{
        setSelectedId('');
        if(paramDraft)go(workspace,'payroll',{section:resolvePayrollSection(paramSection,salaryOn,periodCloseOn,templatesOn)},true);
        void overview.reload();
      }}
      onRefreshOverview={()=>void overview.reload()}
    />;
  }

  const effectiveSection=resolvePayrollSection(section,salaryOn,periodCloseOn,templatesOn);
  const modeTag=!salaryOn?'Attendance Closing':features?.payrollMode==='full'?'Full Payroll + Attendance':'Basic Salary + Attendance';
  const closingCount=periods.filter(p=>p.state==='Closing').length;
  const sealedCount=periods.filter(p=>p.state==='Sealed').length;
  const openAttention=periods.filter(p=>p.state!=='Sealed').reduce((n,p)=>n+p.blockerCount+p.pendingRegularizations+p.pendingLeave+p.unresolvedDeviceEvents,0);

  return <>
    <PageHeader
      title={salaryOn?'Payroll & closing':'Attendance closing'}
      tag={modeTag}
      sub={salaryOn
        ?'Run monthly salary calculations, publish employee payslips, manage CTC structures, complete attendance closing, and export vendor-ready payroll files.'
        :'Walk month-by-month through attendance verification, exception resolution, payable-day review, site sign-offs, and external payroll template exports.'}
      actions={<>
        {can('company.configure')&&<button className="button" onClick={()=>go('system','modules')}><Settings2 size={14}/>Application modules</button>}
        {effectiveSection==='closing'&&periodCloseOn&&<button className="button" onClick={()=>void overview.reload()}><RefreshCw size={14}/>Refresh</button>}
        {effectiveSection==='closing'&&periodCloseOn&&can('payroll.prepare')&&<button className="button primary" onClick={()=>{setCreateErr('');setCreateOpen(true)}}><Plus size={15}/>New payroll month</button>}
      </>}
    />

    <div style={{marginBottom:16}}>
      <Tabs
        label="Payroll workspace sections"
        value={effectiveSection}
        onChange={v=>{setSection(v as typeof section);go(workspace,'payroll',{section:v},true);}}
        items={[
          ...(salaryOn?[
            {id:'runs',label:'Pay Runs & Payslips'},
            {id:'structures',label:'Salary Structures & CTC'},
            {id:'revisions',label:'Increments & Revisions'},
            {id:'statutory',label:fullStatutory?'Statutory, Bank & F&F':'Bank Advice & F&F'},
            {id:'variance',label:'Variance Audit'},
            {id:'compliance',label:'LWF · 24Q · Gratuity · Bonus'},
          ]:[]),
          ...(periodCloseOn?[{id:'closing',label:`Attendance Closing (${periods.length})`}]:[]),
          ...(templatesOn?[{id:'templates',label:'Export Templates'}]:[]),
        ]}
      />
    </div>

    {effectiveSection==='runs'&&salaryOn&&<PayrollRunsSection/>}
    {effectiveSection==='structures'&&salaryOn&&<SalaryStructuresSection/>}
    {effectiveSection==='revisions'&&salaryOn&&<CompensationRevisionsSection initialEmployeeId={paramEmployeeId}/>}
    {effectiveSection==='statutory'&&salaryOn&&<StatutoryFinanceSection initialSub={paramSub}/>}
    {effectiveSection==='variance'&&salaryOn&&<PayrollVarianceAuditPanel/>}
    {effectiveSection==='compliance'&&salaryOn&&<ExtendedStatutoryPanel/>}
    {effectiveSection==='templates'&&templatesOn&&<div className="space-y-5">
      {periodCloseOn&&<SealedExportsPanel periods={periods.map(p=>({id:p.id,period:p.period,state:p.state}))}/>}
      <PayrollExportTemplates periods={periods.map(p=>({id:p.id,period:p.period,state:p.state}))}/>
    </div>}

    {effectiveSection==='closing'&&periodCloseOn&&<>
    <Kpis items={[
      {label:'Payroll periods',value:periods.length,sub:'Draft, closing & sealed',tone:'info',icon:FileCheck2},
      {label:'In closing',value:closingCount,sub:'Under active review',tone:'accent',icon:RefreshCw},
      {label:'Sealed & locked',value:sealedCount,sub:'Ready for payroll export',tone:'ok',icon:Lock},
      {label:'Open blockers',value:openAttention,sub:'Pending leave / punches',tone:openAttention?'warn':'neutral',icon:AlertTriangle}
    ]}/>

    <div className="info-strip" role="note" style={{marginBottom:14}}>
      <Info size={15}/>
      <span>{salaryOn
        ?<><strong>Integrated pipeline:</strong> Payable days, LOP, approved overtime, arrears, and leave encashment finalized here feed directly into your Monthly Pay Runs &amp; Employee Payslips.</>
        :<><strong>Scope:</strong> Attendance closing mode is active. Finalize payable days, LOP, OT, arrears, and encashment for handoff.{can('company.configure')&&<> Want built-in CTC structures &amp; employee payslips? <button type="button" className="link" onClick={()=>go('system','modules')}>Switch to Full Payroll in System Administration</button>.</>}</>}</span>
    </div>

    <Panel title="Monthly payroll periods" sub="Click Open Checklist on any month to complete the guided 5-step closing workflow.">
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search month (YYYY-MM) or status…" aria-label="Search payroll periods"/></div>
        <span className="count">{filtered.length} period(s)</span>
      </div>
      {overview.loading?<Loading/>:overview.error?<ErrorState error={overview.error} retry={overview.reload}/>:filtered.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><FileCheck2 size={18}/></div>
          <h3>No payroll periods yet</h3>
          <p>Start a monthly payroll period to verify attendance, resolve pending requests, and generate a sealed handoff CSV.</p>
          {can('payroll.prepare')&&<button className="button primary" onClick={()=>setCreateOpen(true)}><Plus size={14}/>Start first payroll month</button>}
        </div>:
        <>
          <DataGrid
            label="Payroll periods"
            rows={pg.list}
            rowKey={p=>p.id}
            empty="No payroll periods."
            columns={[
              {id:'period',label:'Month',render:p=><strong className="mono">{p.period}</strong>},
              {id:'state',label:'Status',render:p=><Pill tone={stateTone(p.state)}>{p.state}</Pill>},
              {id:'sites',label:'Site sign-offs',render:p=>p.siteSignoffRequired?
                <span className="mono">{p.sitesSigned}/{p.activeSites} signed</span>:
                <span className="muted">Optional ({p.activeSites} sites)</span>},
              {id:'blockers',label:'Blockers',render:p=>{
                const tot=p.pendingRegularizations+p.pendingLeave+p.unresolvedDeviceEvents+p.blockerCount;
                return tot>0?
                  <span className="tone-warn"><strong>{tot} pending</strong><small>{p.pendingRegularizations} reg · {p.pendingLeave} leave · {p.unresolvedDeviceEvents} dev{p.blockerCount?` · ${p.blockerCount} calc`:''}</small></span>:
                  <Pill tone="ok">Clear</Pill>;
              }},
              {id:'version',label:'Calculation',render:p=>p.latestVersion?<span className="mono">v{p.latestVersion}</span>:<span className="muted">Not saved</span>},
              {id:'encash',label:'Encashment',render:p=>p.approvedEncashmentDays?<span className="mono">{p.approvedEncashmentDays} d</span>:<span className="muted">—</span>},
              {id:'open',label:'',render:p=><button className="button sm primary" onClick={()=>{setSelectedId(p.id);setStep(p.state==='Sealed'?'seal':p.state==='Closing'?'calculate':'evidence')}}>Open checklist</button>}
            ]}
          />
          <Pager p={pg}/>
        </>
      }
      {(can('attendance.write')||can('payroll.prepare'))&&can('attendance.read')&&<div className="note">Want to inspect individual day logs first? <button className="link" onClick={()=>go('ops','attendance')}>Open Attendance Operations</button></div>}
    </Panel>

    <Dialog open={createOpen} onClose={()=>setCreateOpen(false)} title="Start new payroll month" sub="Initialize a structured 5-step closing checklist for a calendar month.">
      <form id="create-payroll-period" onSubmit={createDraft}>
        <div className="form-section">
          <h4>Closing period</h4>
          <label>Payroll month (YYYY-MM)
            <input type="month" name="period" defaultValue={defaultPayrollMonth(periods)} required/>
          </label>
          <p className="muted" style={{fontSize:12,margin:0}}>Creating a draft does not lock attendance or leave. You can verify punches, resolve pending requests, review payable days, collect site sign-offs, and seal when ready.</p>
        </div>
        {createErr&&<div className="alert error" role="alert">{createErr}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setCreateOpen(false)}>Cancel</button>
        <button className="button primary" form="create-payroll-period" disabled={busy}>{busy?'Creating…':'Start payroll month'}</button>
      </div>
    </Dialog>
    </>}
  </>;
}

function PeriodDetailView({period,step,onStep,onBack,onRefreshOverview}:{
  period:PeriodOverview;step:StepKey;onStep:(s:StepKey)=>void;onBack:()=>void;onRefreshOverview:()=>void;
}){
  const {can,moduleOn,workspace,pageSize}=useApp();
  const readiness=useData(()=>api<Readiness>(`/payroll/drafts/${period.id}/readiness`),[period.id]);
  const coverage=useData(()=>api<Coverage>(`/payroll/drafts/${period.id}/coverage`),[period.id]);
  const snapshots=useData(()=>api<Snapshot[]>(`/payroll/drafts/${period.id}/snapshots`),[period.id]);
  const recon=useData(()=>api<ReconData>(`/payroll/drafts/${period.id}/reconciliation`),[period.id]);
  const sealed=useData(()=>api<Sealed[]>(`/payroll/drafts/${period.id}/sealed`),[period.id]);
  const breakdown=useData(()=>api<BreakdownPayload>(`/payroll/drafts/${period.id}/employees`),[period.id]);

  const [selectedSnapshotId,setSelectedSnapshotId]=useState('');
  const activeSnapshotId=selectedSnapshotId||snapshots.data?.[0]?.id||'';
  const review=useData(()=>activeSnapshotId?api<EvidenceReview>(`/payroll/snapshots/${activeSnapshotId}/review`):Promise.resolve(null),[activeSnapshotId]);
  const acknowledgements=useData(()=>activeSnapshotId?api<Acknowledgement[]>(`/payroll/snapshots/${activeSnapshotId}/acknowledgements`):Promise.resolve([] as Acknowledgement[]),[activeSnapshotId]);

  const [drift,setDrift]=useState<Drift|null>(null);
  const [ackNote,setAckNote]=useState('');
  const [empSearch,setEmpSearch]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [showManual,setShowManual]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);

  const currentState=recon.data?.state||period.state;
  const reopening=currentState==='Closing'||currentState==='Sealed';
  const latestVersionId=recon.data?.versions?.[0]?.id||'';
  const allEmployees=breakdown.data?.employees||[];
  const availableSites=useMemo(()=>{
    const set=new Set<string>();
    for(const r of allEmployees)if(r.siteName)set.add(r.siteName);
    return [...set].sort((a,b)=>a.localeCompare(b));
  },[allEmployees]);
  const empRows=useMemo(()=>allEmployees.filter(r=>{
    if(siteFilter&&r.siteName!==siteFilter)return false;
    if(empSearch.trim()&&!`${r.displayName} ${r.employeeNumber} ${r.siteName}`.toLowerCase().includes(empSearch.trim().toLowerCase()))return false;
    return true;
  }),[allEmployees,siteFilter,empSearch]);
  const empTotals=useMemo(()=>empRows.reduce((acc,r)=>({
    payableDays:acc.payableDays+Number(r.payableDays||0),
    unpaidLeaveDays:acc.unpaidLeaveDays+Number(r.unpaidLeaveDays||0),
    confirmedAbsenceDays:acc.confirmedAbsenceDays+Number(r.confirmedAbsenceDays||0),
    approvedOtMins:acc.approvedOtMins+Number(r.approvedOvertimeMinutes||0),
    encashmentDays:acc.encashmentDays+Number(r.encashmentDays||0)
  }),{payableDays:0,unpaidLeaveDays:0,confirmedAbsenceDays:0,approvedOtMins:0,encashmentDays:0}),[empRows]);
  const empPg=usePaged(empRows,pageSize);

  function dlFilteredBreakdownCsv(){
    const headers=['Employee Code','Employee Name','Site','Calendar Days','Rostered Shifts','Punches','Unpaid Leave (LOP)','Confirmed Absences','Approved OT (Hours)','Arrears Days','Arrears OT (Minutes)','Encashment Days','Payable Days'];
    const lines=[
      headers.map(csvSafe).join(','),
      ...empRows.map(r=>[
        r.employeeNumber,r.displayName,r.siteName,r.calendarDays,r.rosteredShifts,r.punchCount,
        r.unpaidLeaveDays,r.confirmedAbsenceDays,(r.approvedOvertimeMinutes/60).toFixed(2),
        r.arrearsPayableDays,r.arrearsOvertimeMinutes,r.encashmentDays,r.payableDays
      ].map(csvSafe).join(','))
    ];
    const suffix=siteFilter?`-${siteFilter.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`:'';
    triggerDownload(lines.join('\r\n'),`payroll-breakdown-${period.period}${suffix}.csv`,'text/csv;charset=utf-8');
  }

  async function refreshAll(){
    await Promise.all([readiness.reload(),coverage.reload(),snapshots.reload(),recon.reload(),sealed.reload(),breakdown.reload()]);
    onRefreshOverview();
  }

  async function captureSnapshot(){
    setErr('');setMsg('');setBusy(true);
    try{
      const s=await api<{id:string}>(`/payroll/drafts/${period.id}/snapshots`,{method:'POST'});
      await snapshots.reload();
      if(s?.id)setSelectedSnapshotId(s.id);
      onRefreshOverview();
      setMsg('Attendance snapshot captured. You can now proceed to Step 2.');
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function compareDrift(id:string){
    setErr('');setDrift(null);
    try{setDrift(await api<Drift>(`/payroll/snapshots/${id}/drift`))}catch(e){setErr((e as Error).message)}
  }

  async function submitAck(e:FormEvent){
    e.preventDefault();if(!activeSnapshotId)return;
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/payroll/snapshots/${activeSnapshotId}/acknowledgements`,{method:'POST',body:JSON.stringify({note:ackNote})});
      setAckNote('');
      await acknowledgements.reload();
      setMsg('Peer review acknowledgement recorded.');
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function transitionState(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const f=e.currentTarget,fd=new FormData(f);
    setErr('');setMsg('');setBusy(true);
    try{
      const next=['Closing','Sealed'].includes(currentState)?'Reopened':'Closing';
      await api(`/payroll/drafts/${period.id}/reconciliation`,{method:'POST',body:JSON.stringify({state:next,reasonCode:fd.get('code'),reason:fd.get('reason')})});
      f.reset();
      await refreshAll();
      setMsg(`Payroll period moved to ${next}.`);
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function saveCalcVersion(){
    if(!activeSnapshotId){setErr('Capture an attendance snapshot in Step 1 before saving a calculation version.');return;}
    setErr('');setMsg('');setBusy(true);
    try{
      const r=await api<{version:number;blockers:string[]}>(`/payroll/drafts/${period.id}/calculation-versions`,{method:'POST',body:JSON.stringify({snapshotId:activeSnapshotId})});
      await refreshAll();
      setMsg(`Saved calculation v${r.version} (${sealBlockers(r.blockers).length} blocker(s) flagged).`);
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function sealPeriod(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const f=e.currentTarget,fd=new FormData(f);
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/payroll/drafts/${period.id}/seal`,{method:'POST',body:JSON.stringify({
        calculationVersionId:latestVersionId,
        rosterComplete:fd.has('roster'),
        certify:fd.has('certify'),
        ...(fd.has('siteExcludedReviewed')?{siteExcludedReviewed:true}:{}),
        reason:fd.get('reason')
      })});
      f.reset();
      await refreshAll();
      setMsg('Payroll period sealed and locked. Ready to download official CSV exports.');
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function dlEvidenceJson(id:string){try{const d=await api<unknown>(`/payroll/snapshots/${id}/export`);triggerDownload(JSON.stringify(d,null,2),`inattend-evidence-${period.period}-${id}.json`,'application/json')}catch(e){setErr((e as Error).message)}}
  async function dlEvidenceCsv(id:string){try{const d=await apiText(`/payroll/snapshots/${id}/evidence.csv`);triggerDownload(d,`inattend-evidence-${period.period}-${id}.csv`,'text/csv;charset=utf-8')}catch(e){setErr((e as Error).message)}}
  async function dlCalcCsv(id:string){try{const d=await apiText(`/payroll/calculation-versions/${id}/export.csv`);triggerDownload(d,`reconciliation-${period.period}-${id}.csv`,'text/csv;charset=utf-8')}catch(e){setErr((e as Error).message)}}
  async function dlSummaryCsv(){try{const d=await apiText(`/payroll/drafts/${period.id}/summary.csv`);triggerDownload(d,`payroll-handoff-${period.period}.csv`,'text/csv;charset=utf-8')}catch(e){setErr((e as Error).message)}}
  async function dlSealed(id:string,arrears=false){try{const d=await apiText(`/payroll/sealed/${id}/${arrears?'arrears.csv':'export.csv'}`);triggerDownload(d,`${arrears?'arrears':'sealed'}-${period.period}-${id}.csv`,'text/csv;charset=utf-8')}catch(e){setErr((e as Error).message)}}

  const blockers=(readiness.data?.pendingRegularizations||0)+(readiness.data?.pendingLeave||0)+(readiness.data?.unresolvedDeviceEvents||0);
  const steps:{id:StepKey;num:number;title:string;meta:string;status?:'done'|'warn'}[]=[
    {id:'evidence',num:1,title:'Verify attendance',meta:`${snapshots.data?.length||0} snapshot(s)`,status:(snapshots.data?.length||0)>0?'done':undefined},
    {id:'exceptions',num:2,title:'Exceptions & absences',meta:blockers?`${blockers} blocker(s)`:'Clear',status:blockers?'warn':'done'},
    {id:'calculate',num:3,title:'Review payable days',meta:recon.data?.versions?.length?`Saved v${recon.data.versions[0].version}`:'Not saved',status:recon.data?.versions?.length?'done':undefined},
    {id:'sites',num:4,title:'Site approvals',meta:period.siteSignoffRequired?`${period.sitesSigned}/${period.activeSites} signed`:'Optional',status:period.siteSignoffRequired&&period.sitesSigned<period.activeSites?'warn':period.sitesSigned>0?'done':undefined},
    {id:'seal',num:5,title:'Finalize & export',meta:currentState==='Sealed'?'Sealed & locked':currentState,status:currentState==='Sealed'?'done':undefined}
  ];

  const idx=stepOrder.indexOf(step);
  const prevStep=idx>0?stepOrder[idx-1]:null;
  const nextStep=idx<stepOrder.length-1?stepOrder[idx+1]:null;
  const nextTitle=nextStep?steps.find(s=>s.id===nextStep)?.title:'';

  return <>
    <PageHeader
      title={<><button className="button sm ghost" onClick={onBack} aria-label="Back to payroll periods"><ArrowLeft size={15}/></button>Payroll · <span className="mono">{period.period}</span></>}
      tag={currentState}
      sub="Follow steps 1 to 5 in order to lock attendance, verify employee payable days, and export the final payroll file."
      actions={<>
        <button className="button" onClick={()=>void refreshAll()}><RefreshCw size={14}/>Refresh</button>
        <button className="button" onClick={()=>void dlSummaryCsv()}><Download size={14}/>Preview CSV</button>
      </>}
    />

    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <nav className="stepper" aria-label="Payroll closing steps">
      {steps.map(s=><button
        key={s.id}
        type="button"
        className={`step-btn ${s.status==='done'?'is-done':s.status==='warn'?'is-warn':''}`}
        aria-current={step===s.id?'step':undefined}
        onClick={()=>onStep(s.id)}
      >
        <span className="step-num">{s.num}</span>
        <span className="step-meta"><b>{s.title}</b><small>{s.meta}</small></span>
      </button>)}
    </nav>

    {step==='evidence'&&<div className="stack">
      <Kpis items={[
        {label:'Rostered shifts',value:readiness.data?.assignedShifts??'—',sub:`${readiness.data?.employeesWithShifts??0} employee(s)`,tone:'info',icon:FileCheck2},
        {label:'Matched punches',value:coverage.data?.matched??'—',sub:'Aligned with shifts',tone:'ok',icon:CheckCircle2},
        {label:'Punch anomalies',value:(coverage.data?.outsideCount||0)+(coverage.data?.ambiguousWindows||0)+(coverage.data?.uncertainSite||0),sub:'Outside / overlap / site',tone:((coverage.data?.outsideCount||0)+(coverage.data?.ambiguousWindows||0)+(coverage.data?.uncertainSite||0))?'warn':'neutral',icon:AlertTriangle},
        {label:'Snapshots captured',value:snapshots.data?.length??0,sub:'Verifiable SHA-256',tone:'accent',icon:ShieldCheck}
      ]}/>

      <Panel title="1A. Check punch alignment" sub="Verify that employee punches fall inside their assigned shift windows." actions={<button className="button sm" onClick={()=>void coverage.reload()}>Re-check</button>}>
        {coverage.loading?<Loading/>:coverage.error?<ErrorState error={coverage.error} retry={coverage.reload}/>:coverage.data&&<>
          {(coverage.data.outside.length+coverage.data.ambiguous.length+coverage.data.uncertain.length)>0?
            <DataGrid label="Punch coverage issues" empty="No coverage issues." rows={[...coverage.data.outside.map(x=>({...x,issue:'Outside shift window'})),...coverage.data.ambiguous.map(x=>({...x,issue:'Overlapping window'})),...coverage.data.uncertain.map(x=>({...x,siteDate:'—',issue:'Uncertain site'}))]} rowKey={x=>x.id} columns={[{id:'emp',label:'Employee ID',render:x=><span className="mono">{x.employeeId}</span>},{id:'date',label:'Site date',render:x=><span className="mono">{x.siteDate}</span>},{id:'time',label:'Punch time',render:x=><span className="mono">{dateTime(x.occurredAt)}</span>},{id:'issue',label:'Issue',render:x=><Pill tone="warn">{x.issue}</Pill>}]}/>:
            <div className="panel-body"><div className="all-clear"><CheckCircle2 size={15}/>All {coverage.data.matched} punches align cleanly with rostered shift windows.</div></div>}
        </>}
      </Panel>

      <Panel title="1B. Capture attendance snapshot" sub="Takes a frozen point-in-time copy of shifts and punches to feed into payroll calculation." actions={can('attendance.write')&&<button className="button primary sm" disabled={busy} onClick={()=>void captureSnapshot()}>Capture snapshot</button>}>
        {snapshots.loading?<Loading/>:snapshots.error?<ErrorState error={snapshots.error} retry={snapshots.reload}/>:
          <DataGrid label="Evidence snapshots" rows={snapshots.data||[]} rowKey={x=>x.id} empty="No snapshot yet — click Capture snapshot above to start." columns={[
            {id:'sel',label:'Active',render:x=>activeSnapshotId===x.id?<Pill tone="info">Selected</Pill>:<button className="button sm" onClick={()=>setSelectedSnapshotId(x.id)}>Use</button>},
            {id:'created',label:'Captured at',render:x=><span className="mono">{dateTime(x.created_at)}</span>},
            {id:'hash',label:'Fingerprint',render:x=><code className="mono" style={{fontSize:11}}>{x.sha256.slice(0,16)}…</code>},
            {id:'actions',label:'Actions',render:x=><span className="inline-actions"><button className="button sm" onClick={()=>void compareDrift(x.id)}>Check changes</button><button className="button sm" onClick={()=>void dlEvidenceCsv(x.id)}>CSV</button><button className="button sm" onClick={()=>void dlEvidenceJson(x.id)}>JSON</button></span>}
          ]}/>}
        {drift&&<div className="note" role="status">Since capture: <strong>{drift.added}</strong> added, <strong>{drift.removed}</strong> removed, <strong>{drift.changed}</strong> modified records.</div>}
      </Panel>

      {activeSnapshotId&&review.data&&<div className="grid g-2">
        <Panel title="Snapshot shift exceptions" sub={`${review.data.missingIn} missing clock-in · ${review.data.exceptions} exception(s)`}>
          <DataGrid label="Snapshot shifts" rows={review.data.shifts.slice(0,40)} rowKey={s=>s.id} empty="No rostered shifts in snapshot." columns={[
            {id:'date',label:'Date',render:s=><span className="mono">{s.date}</span>},
            {id:'punches',label:'Punches',render:s=><span className="mono">{s.punchCount}</span>},
            {id:'worked',label:'Minutes',render:s=><span className="mono">{s.workedMinutes}</span>},
            {id:'status',label:'Status',render:s=>s.noIn?<Pill tone="bad">Missing IN</Pill>:s.exceptions.length?<Pill tone="warn">{s.exceptions.join(', ')}</Pill>:<Pill tone="ok">Paired</Pill>}
          ]}/>
        </Panel>
        <Panel title="Peer verification (optional)" sub="A second administrator can sign off that attendance evidence looks complete.">
          <div className="panel-body">
            {(acknowledgements.data||[]).length>0?<ul className="timeline" style={{marginBottom:12}}>{(acknowledgements.data||[]).map(a=><li key={a.id}><b>{a.reviewer}</b><small>{dateTime(a.created_at)} · {a.note}</small></li>)}</ul>:<p className="muted" style={{marginTop:0}}>No peer acknowledgements yet.</p>}
            {can('attendance.write')&&<form onSubmit={submitAck}><label>Verification note<input value={ackNote} onChange={e=>setAckNote(e.target.value)} required maxLength={500} placeholder="Verified attendance punches and shift coverage"/></label><button className="button sm" disabled={busy}>Record verification</button></form>}
          </div>
        </Panel>
      </div>}
    </div>}

    {step==='exceptions'&&<div className="stack">
      <Panel title="2A. Pending approvals & blockers" sub="Clear pending requests overlapping this month so payable days stay accurate." actions={<button className="button sm" onClick={()=>void readiness.reload()}><RefreshCw size={13}/>Re-check blockers</button>}>
        <div className="panel-body">
          {blockers===0&&<div className="all-clear" style={{marginBottom:12}}><CheckCircle2 size={15}/>Zero pending approvals or biometric holds for {period.period}. You can proceed to Step 3.</div>}
          <ul className="check-list">
            <li>
              {readiness.data?.pendingRegularizations?<AlertTriangle size={16} className="tone-warn"/>:<CheckCircle2 size={16} className="tone-ok"/>}
              <div style={{flex:1}}><b>Pending missed-punch requests: {readiness.data?.pendingRegularizations??0}</b><small>Approve or reject employee punch corrections before closing.</small></div>
              {(can('attendance.write')||can('payroll.prepare'))&&can('attendance.read')?<button className="button sm" onClick={()=>go('ops','attendance')}>Review Attendance</button>:<span className="muted" style={{fontSize:12}}>Attendance Admin</span>}
            </li>
            <li>
              {readiness.data?.pendingLeave?<AlertTriangle size={16} className="tone-warn"/>:<CheckCircle2 size={16} className="tone-ok"/>}
              <div style={{flex:1}}><b>Pending leave requests: {readiness.data?.pendingLeave??0}</b><small>Unresolved leave overlapping {period.period} affects unpaid leave deductions.</small></div>
              {can('leave.read')&&moduleOn('leave')?<button className="button sm" onClick={()=>go(workspace,'leave')}>Open Leave</button>:<span className="muted" style={{fontSize:12}}>Leave Admin</span>}
            </li>
            <li>
              {readiness.data?.unresolvedDeviceEvents?<AlertTriangle size={16} className="tone-warn"/>:<CheckCircle2 size={16} className="tone-ok"/>}
              <div style={{flex:1}}><b>Held biometric events: {readiness.data?.unresolvedDeviceEvents??0}</b><small>Unmapped biometric punches should be mapped and processed in System Administration.</small></div>
              {can('devices.manage')?<button className="button sm" onClick={()=>go('system','devices',{section:'events'})}>Open Device Queue</button>:<span className="muted" style={{fontSize:12}}>System Admin</span>}
            </li>
          </ul>
        </div>
      </Panel>
      <PayrollPolicy period={period.period} snapshotId={activeSnapshotId}/>
    </div>}

    {step==='calculate'&&<div className="stack">
      <Panel title="3A. Closing status & saved calculation versions" sub="Move the period into Closing, then save a calculation version to lock numbers for review.">
        <div className="panel-body">
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10,marginBottom:12}}>
            <div style={{display:'flex',alignItems:'center',gap:8}}><strong>Period status:</strong> <Pill tone={stateTone(currentState)}>{currentState}</Pill></div>
            {can('payroll.prepare')&&currentState==='Closing'&&<button className="button primary" disabled={busy||!activeSnapshotId} onClick={()=>void saveCalcVersion()}>Save calculation version</button>}
          </div>
          {!activeSnapshotId&&<div className="alert warn" style={{marginBottom:12}}>Capture a snapshot in Step 1 first before saving a calculation version. <button type="button" className="link" onClick={()=>onStep('evidence')}>Go to Step 1</button></div>}
          {can('payroll.close')&&<div className="form-section" style={{marginBottom:0}}>
            <h4>Workflow state transition</h4>
            <form className="roster-form" style={{padding:0}} onSubmit={transitionState}>
              <label>Reason type<select key={currentState} name="code" defaultValue={reopening?'correction':'review'}>{!reopening&&<option value="review">Ready for review</option>}<option value="correction">Correction needed</option><option value="other">Other</option></select></label>
              <label>Audit note<input name="reason" required maxLength={500} placeholder={reopening?'Reopening to fix attendance':'Moving period to closing review'}/></label>
              <button className="button" disabled={busy}>{currentState==='Sealed'?'Reopen sealed month':currentState==='Closing'?'Reopen to Draft':'Start Closing'}</button>
            </form>
          </div>}
        </div>
        <DataGrid label="Calculation versions" rows={recon.data?.versions||[]} rowKey={v=>v.id} empty="No saved calculation versions yet." columns={[
          {id:'ver',label:'Version',render:v=><strong className="mono">v{v.version}</strong>},
          {id:'created',label:'Saved at',render:v=><span className="mono">{dateTime(v.created_at)}</span>},
          {id:'hash',label:'SHA-256',render:v=><code className="mono" style={{fontSize:11}}>{v.sha256.slice(0,18)}…</code>},
          {id:'exp',label:'Export',render:v=><button className="button sm" onClick={()=>void dlCalcCsv(v.id)}><FileSpreadsheet size={13}/>Review CSV</button>}
        ]}/>
      </Panel>

      <Panel title="3B. Employee payable days summary" sub="Calendar days minus unpaid leave and confirmed absences, plus approved overtime, arrears, and encashment." actions={<span className="inline-actions">
        {(siteFilter||empSearch.trim())&&<button className="button sm" onClick={dlFilteredBreakdownCsv}><Download size={13}/>Export Filtered CSV</button>}
        <button className="button sm" onClick={()=>void dlSummaryCsv()}><Download size={13}/>Full Handoff CSV</button>
      </span>}>
        <div className="toolbar">
          <div className="search"><Search size={14}/><input value={empSearch} onChange={e=>setEmpSearch(e.target.value)} placeholder="Search employee name, code, or site…" aria-label="Filter employees"/></div>
          {availableSites.length>1&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter payable days by site"><option value="">All sites ({allEmployees.length})</option>{availableSites.map(s=><option key={s} value={s}>{s}</option>)}</select></label>}
          {(siteFilter||empSearch)&&<button type="button" className="button sm" onClick={()=>{setSiteFilter('');setEmpSearch('')}}>Reset</button>}
          <span className="count">{empRows.length} employee(s)</span>
        </div>
        {!breakdown.loading&&!breakdown.error&&empRows.length>0&&<div className="payroll-totals-strip">
          <div><small>Payable days</small><strong className="mono tone-ok">{empTotals.payableDays.toFixed(1)} d</strong></div>
          <div><small>Unpaid leave (LOP)</small><strong className="mono">{empTotals.unpaidLeaveDays.toFixed(1)} d</strong></div>
          <div><small>Confirmed absences</small><strong className={`mono ${empTotals.confirmedAbsenceDays?'tone-warn':''}`}>{empTotals.confirmedAbsenceDays.toFixed(1)} d</strong></div>
          <div><small>Approved OT</small><strong className="mono">{(empTotals.approvedOtMins/60).toFixed(1)} h</strong></div>
          <div><small>Encashment</small><strong className="mono">{empTotals.encashmentDays.toFixed(1)} d</strong></div>
        </div>}
        {breakdown.loading?<Loading/>:breakdown.error?<ErrorState error={breakdown.error} retry={breakdown.reload}/>:
          <>
            <DataGrid
              label="Employee payroll breakdown"
              exportRows={empRows}
              exportTitle={`Employee Payroll Breakdown (${period.period})`}
              exportSubtitle={`${empRows.length} active employees${siteFilter?` · Site: ${siteFilter}`:''}`}
              exportFilename={`payroll-breakdown-${period.period}`}
              rows={empPg.list}
              rowKey={r=>r.employeeId}
              empty="No active employees match these filters."
              columns={[
                {id:'emp',label:'Employee',sticky:'left',minWidth:195,sortBy:r=>r.displayName,exportValue:r=>`${r.displayName} (${r.employeeNumber})`,render:r=><><strong>{r.displayName}</strong><small className="mono">{r.employeeNumber}</small></>},
                {id:'site',label:'Site',minWidth:130,sortBy:r=>r.siteName,render:r=>r.siteName},
                {id:'shifts',label:'Shifts / Punches',minWidth:120,render:r=><span className="mono">{r.rosteredShifts} / {r.punchCount}</span>},
                {id:'unpaid',label:'LOP days',minWidth:95,sortBy:r=>r.unpaidLeaveDays,render:r=><span className="mono">{r.unpaidLeaveDays}</span>},
                {id:'abs',label:'Absences',minWidth:95,sortBy:r=>r.confirmedAbsenceDays,render:r=><span className={`mono ${r.confirmedAbsenceDays?'tone-warn':''}`}>{r.confirmedAbsenceDays}</span>},
                {id:'ot',label:'Approved OT',minWidth:110,sortBy:r=>r.approvedOvertimeMinutes,render:r=><span className="mono">{(r.approvedOvertimeMinutes/60).toFixed(1)} h</span>},
                {id:'arr',label:'Arrears',minWidth:90,sortBy:r=>r.arrearsPayableDays,render:r=><span className="mono">{r.arrearsPayableDays} d · {r.arrearsOvertimeMinutes} min</span>},
                {id:'enc',label:'Encash',minWidth:90,sortBy:r=>r.encashmentDays,render:r=><span className="mono">{r.encashmentDays} d</span>},
                {id:'pay',label:'Payable days',sticky:'right',width:130,sortBy:r=>r.payableDays,render:r=><strong className="mono tone-ok">{r.payableDays} / {r.calendarDays}</strong>}
              ]}
            />
            <Pager p={empPg}/>
          </>}
      </Panel>

      <PayrollArrears draftId={period.id} period={period.period} state={currentState} versionId={latestVersionId}/>
    </div>}

    {step==='sites'&&<div className="stack">
      <div className="info-strip">
        <Building2 size={15}/>
        <span><strong>Site sign-offs:</strong> Optional unless enabled. When required, each site reviewer approves their site’s numbers before final company seal.</span>
      </div>
      <PayrollSiteSignoffs draftId={period.id} versionId={latestVersionId} company={true} canClose={can('payroll.close')}/>
    </div>}

    {step==='seal'&&<div className="stack">
      <div className="info-strip">
        <ShieldCheck size={15}/>
        <span><strong>Two-person lock:</strong> Sealing locks attendance, rosters, leave, and overtime for {period.period} and generates official immutable CSV files.</span>
      </div>

      {currentState!=='Sealed'&&(currentState!=='Closing'||!latestVersionId)&&<div className="alert warn">
        Before sealing {period.period}, move the period to <strong>Closing</strong> and save a calculation version in Step 3.{' '}
        <button type="button" className="link" onClick={()=>onStep('calculate')}>Go to Step 3</button>
      </div>}

      {currentState==='Closing'&&can('payroll.close')&&latestVersionId&&<Panel title="Authorize final seal" sub="An independent approver (different from the calculation preparer) confirms completeness and locks the month.">
        <form className="panel-body" onSubmit={sealPeriod}>
          <div className="form-section">
            <h4>Seal authorization note</h4>
            <label>Audit note<input name="reason" required maxLength={500} placeholder="All site reviews complete and attendance verified"/></label>
          </div>
          <div className="form-section">
            <h4>Mandatory closing certifications</h4>
            <label className="chk-inline"><input type="checkbox" name="roster" required/>I confirm rosters and attendance are complete for {period.period}.</label>
            <label className="chk-inline"><input type="checkbox" name="certify" required/>I have reviewed calculation v{recon.data?.versions?.[0]?.version} and authorize locking this month.</label>
            <label className="chk-inline"><input type="checkbox" name="siteExcludedReviewed"/>I have reviewed any employees excluded from site sign-offs.</label>
          </div>
          <button className="button primary" disabled={busy}><Lock size={14}/>Seal &amp; lock {period.period}</button>
        </form>
      </Panel>}

      <Panel title="Official sealed exports" sub="Download the locked payroll handoff CSV and arrears CSV once the month is Sealed.">
        {sealed.loading?<Loading/>:sealed.error?<ErrorState error={sealed.error} retry={sealed.reload}/>:
          <DataGrid label="Sealed snapshots" rows={sealed.data||[]} rowKey={x=>x.id} empty="Not sealed yet — complete steps 1–4 and authorize seal above." columns={[
            {id:'ver',label:'Sealed version',render:x=><strong className="mono">v{x.version}</strong>},
            {id:'at',label:'Locked at',render:x=><span className="mono">{dateTime(x.sealed_at)}</span>},
            {id:'hash',label:'SHA-256',render:x=><code className="mono" style={{fontSize:11}}>{x.sha256.slice(0,20)}…</code>},
            {id:'exp',label:'Downloads',render:x=><span className="inline-actions">
              <button className="button sm primary" disabled={currentState!=='Sealed'||sealed.data?.[0]?.id!==x.id} onClick={()=>void dlSealed(x.id)}><Download size={13}/>Payroll CSV</button>
              <button className="button sm" disabled={currentState!=='Sealed'||sealed.data?.[0]?.id!==x.id} onClick={()=>void dlSealed(x.id,true)}>Arrears CSV</button>
            </span>}
          ]}/>}
      </Panel>

      {moduleOn('payroll_connector')&&<TemplateExportBar draftId={period.id} period={period.period}/>}
      {moduleOn('payroll_connector')&&<SealedExportsPanel periods={[{id:period.id,period:period.period,state:currentState}]}/>}

      <Panel
        title="Audit & transition history"
        sub="Complete log of Closing, Sealed, and Reopened actions."
        actions={<button className="button sm" onClick={()=>setShowManual(v=>!v)}>{showManual?'Hide manual handoff':'Alternative: Manual handoff'}</button>}
      >
        <div className="panel-body">
          {(recon.data?.events||[]).length===0?<p className="muted" style={{margin:0}}>No state transitions recorded yet.</p>:
            <ul className="timeline">{(recon.data?.events||[]).map((ev,i)=><li key={`${ev.created_at}-${i}`}><b>{ev.from_state} → {ev.to_state} · {ev.reason_code}</b><small>{dateTime(ev.created_at)} — {ev.reason}</small></li>)}</ul>}
        </div>
      </Panel>

      {showManual&&<ManualPayroll draftId={period.id} snapshots={snapshots.data||[]}/>}
    </div>}

    <div className="step-footer">
      <div>{prevStep&&<button className="button" onClick={()=>onStep(prevStep)}><ArrowLeft size={14}/>Previous step</button>}</div>
      <div>{nextStep&&<button className="button primary" onClick={()=>onStep(nextStep)}>Continue to {nextTitle}<ArrowRight size={14}/></button>}</div>
    </div>
  </>;
}
