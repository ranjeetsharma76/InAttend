import {ArrowLeft,Building2,CheckCircle2,Download,Eye,FileSpreadsheet,IndianRupee,Landmark,Lock,Plus,Printer,RefreshCw,Search,Send,SlidersHorizontal,Wallet} from 'lucide-react';
import {useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {PayslipModal,type PayslipDocument} from '../components/PayslipModal';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Pager,Panel,Pill,useData,usePaged} from '../components/ui';
import {useApp} from '../lib/context';
import {fmtLakhs,fmtMoney,periodLabel,triggerFileDownload} from '../lib/money';
import {dateTime,shortDate} from '../lib/time';

type PayrollRunSummary={
  id:string;period:string;draft_id:string|null;status:'Draft'|'Approved'|'Published';pay_date:string|null;currency:string;
  employee_count:number;hold_count:number;published_count:number;
  total_gross:number;total_deductions:number;total_employer_contrib:number;total_net_pay:number;
  notes:string|null;generated_by_name:string|null;generated_at:string;approved_by_name:string|null;approved_at:string|null;
  published_by_name:string|null;published_at:string|null;
};

type PayslipRow={
  id:string;employeeId:string;period:string;status:'Draft'|'Approved'|'Published'|'Hold';currency:string;
  employeeNumber:string;displayName:string;siteName:string;departmentName:string;designationName:string;
  calendarDays:number;payableDays:number;lopDays:number;overtimeMinutes:number;arrearsDays:number;encashmentDays:number;
  annualCtc:number;monthlyCtc:number;grossEarnings:number;overtimePay:number;encashmentPay:number;arrearsPay:number;
  bonusAmount:number;reimbursementAmount:number;otherDeductionAmount:number;adjustmentNote:string;
  totalEarnings:number;totalDeductions:number;totalEmployerContrib:number;netPay:number;
  bankMasked:string;bankName:string;publishedAt:string|null;
};

type RunDetailPayload={
  run:PayrollRunSummary;
  payrollMode:string;
  payslips:PayslipRow[];
};

type BulkPayslipPacket={
  run:{id:string;period:string;status:string;payDate:string|null;currency:string};
  company:{name:string;address:string;taxId:string};
  count:number;
  payslips:Array<{
    id:string;period:string;status:string;payDate:string|null;currency:string;
    employee:{employeeNumber:string;displayName:string;siteName:string;departmentName:string;designationName:string;bankName:string;bankAccountMasked:string;panNumber:string;uanNumber:string};
    attendance:{calendarDays:number;payableDays:number;lopDays:number};
    earnings:Array<{code:string;name:string;amount:number}>;
    deductions:Array<{code:string;name:string;amount:number}>;
    employerContributions:Array<{code:string;name:string;amount:number}>;
    totals:{totalEarnings:number;totalDeductions:number;totalEmployerContrib:number;netPay:number};
  }>;
};

const runTone=(s:string)=>s==='Published'?'ok':s==='Approved'?'info':s==='Hold'?'bad':'warn';

function defaultNewRunMonth(runs:PayrollRunSummary[]):string{
  const now=new Date();
  const cur=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  if(!runs.some(r=>r.period===cur))return cur;
  const next=new Date(now.getFullYear(),now.getMonth()+1,1);
  return `${next.getFullYear()}-${String(next.getMonth()+1).padStart(2,'0')}`;
}

export function PayrollRunsSection(){
  const {can,pageSize}=useApp();
  const canPrepare=can('payroll.prepare')||can('payroll.close');
  const runsQuery=useData(()=>api<PayrollRunSummary[]>('/payroll-runs'),[]);
  const [activeRunId,setActiveRunId]=useState('');
  const [genOpen,setGenOpen]=useState(false);
  const [genErr,setGenErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [q,setQ]=useState('');
  const [msg,setMsg]=useState('');

  const runs=runsQuery.data||[];
  const filtered=useMemo(()=>runs.filter(r=>`${r.period} ${periodLabel(r.period)} ${r.status}`.toLowerCase().includes(q.trim().toLowerCase())),[runs,q]);
  const pg=usePaged(filtered,pageSize);

  async function generateRun(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setGenErr('');setBusy(true);
    try{
      const fd=new FormData(e.currentTarget);
      const res=await api<{id:string;generatedCount:number;skippedMissing:{displayName:string}[]}>('/payroll-runs',{
        method:'POST',
        body:JSON.stringify({
          period:String(fd.get('period')||''),
          payDate:String(fd.get('payDate')||'')||undefined,
          notes:String(fd.get('notes')||'')||undefined,
        }),
      });
      setGenOpen(false);
      await runsQuery.reload();
      setActiveRunId(res.id);
      if(res.skippedMissing?.length){
        setMsg(`Generated ${res.generatedCount} payslip(s). ${res.skippedMissing.length} employee(s) skipped (no salary structure assigned yet).`);
      }else{
        setMsg(`Generated pay run with ${res.generatedCount} employee payslips.`);
      }
    }catch(ex){
      setGenErr((ex as Error).message);
    }finally{
      setBusy(false);
    }
  }

  if(activeRunId){
    return <PayRunDetail
      runId={activeRunId}
      initialMsg={msg}
      onBack={()=>{setActiveRunId('');setMsg('');void runsQuery.reload()}}
    />;
  }

  const latest=runs[0];
  const publishedCount=runs.filter(r=>r.status==='Published').length;
  const draftCount=runs.filter(r=>r.status!=='Published').length;

  return <div className="stack">
    <Kpis items={[
      {label:'Latest net disbursement',value:latest?fmtLakhs(latest.total_net_pay,latest.currency):'—',sub:latest?`${periodLabel(latest.period)} · ${latest.employee_count} staff`:'Generate first pay run',tone:'ok',icon:Wallet},
      {label:'Latest gross earnings',value:latest?fmtLakhs(latest.total_gross,latest.currency):'—',sub:latest?`Employer PF/ESI: ${fmtMoney(latest.total_employer_contrib,latest.currency)}`:'Earnings before deductions',tone:'info',icon:IndianRupee},
      {label:'Statutory & deductions',value:latest?fmtLakhs(latest.total_deductions,latest.currency):'—',sub:'PF, ESI, PT, TDS & recoveries',tone:'accent',icon:Landmark},
      {label:'Pay runs completed',value:publishedCount,sub:draftCount?`${draftCount} in Draft / Approved`:'All generated runs published',tone:draftCount?'warn':'neutral',icon:CheckCircle2},
    ]}/>

    <Panel
      title="Monthly pay runs & payslip batches"
      sub="Generate monthly salary registers directly from attendance payable days, LOP, approved overtime, arrears, and leave encashment."
      actions={<>
        <button className="button sm" onClick={()=>void runsQuery.reload()}><RefreshCw size={13}/>Refresh</button>
        {canPrepare&&<button className="button sm primary" onClick={()=>{setGenErr('');setGenOpen(true)}}><Plus size={14}/>Generate pay run</button>}
      </>}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search month or status…" aria-label="Search pay runs"/></div>
        <span className="count">{filtered.length} pay run(s)</span>
      </div>
      {runsQuery.loading?<Loading/>:runsQuery.error?<ErrorState error={runsQuery.error} retry={runsQuery.reload}/>:filtered.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Wallet size={18}/></div>
          <h3>No monthly pay runs yet</h3>
          <p>Run your first monthly salary calculation to compute prorated earnings, statutory deductions, NEFT payout files, and employee payslips.</p>
          {canPrepare&&<button className="button primary" onClick={()=>setGenOpen(true)}><Plus size={14}/>Generate first pay run</button>}
        </div>:
        <>
          <DataGrid
            label="Monthly pay runs"
            rows={pg.list}
            rowKey={r=>r.id}
            empty="No pay runs found."
            columns={[
              {id:'period',label:'Pay period',render:r=><><strong>{periodLabel(r.period)}</strong><small className="mono">{r.period}{r.pay_date?` · Pay date ${shortDate(r.pay_date)}`:''}</small></>},
              {id:'status',label:'Status',render:r=><Pill tone={runTone(r.status)}>{r.status}</Pill>},
              {id:'emps',label:'Employees',render:r=><span className="mono">{r.employee_count}{r.hold_count?` (${r.hold_count} hold)`:''}</span>},
              {id:'gross',label:'Gross earnings',render:r=><span className="mono">{fmtMoney(r.total_gross,r.currency)}</span>},
              {id:'ded',label:'Deductions',render:r=><span className="mono">{fmtMoney(r.total_deductions,r.currency)}</span>},
              {id:'net',label:'Net bank payout',render:r=><strong className="mono tone-ok">{fmtMoney(r.total_net_pay,r.currency)}</strong>},
              {id:'act',label:'',render:r=><button className="button sm primary" onClick={()=>setActiveRunId(r.id)}>Open pay run</button>},
            ]}
          />
          <Pager p={pg}/>
        </>}
    </Panel>

    <Dialog open={genOpen} onClose={()=>setGenOpen(false)} title="Generate monthly pay run" sub="Calculates salary, LOP proration, OT, arrears, encashment, and statutory deductions for all configured employees." footer={<>
      <button type="button" className="button" onClick={()=>setGenOpen(false)}>Cancel</button>
      <button className="button primary" form="gen-payrun-form" disabled={busy}>{busy?'Calculating…':'Generate draft pay run'}</button>
    </>}>
      <form id="gen-payrun-form" onSubmit={generateRun}>
        <div className="form-section">
          <h4>Pay period details</h4>
          <div className="form-grid-2">
            <label>Pay month (YYYY-MM)
              <input type="month" name="period" defaultValue={defaultNewRunMonth(runs)} required/>
            </label>
            <label>Scheduled pay date (optional)
              <input type="date" name="payDate"/>
            </label>
          </div>
          <label style={{marginBottom:0}}>Run notes
            <input name="notes" maxLength={500} placeholder="For example: Regular monthly payroll with Q4 performance incentives"/>
          </label>
        </div>
        {genErr&&<div className="alert error" role="alert" style={{marginBottom:0}}>{genErr}</div>}
      </form>
    </Dialog>
  </div>;
}

function PayRunDetail({runId,initialMsg,onBack}:{runId:string;initialMsg?:string;onBack:()=>void}){
  const {can,roles,pageSize}=useApp();
  const canPrepare=can('payroll.prepare')||can('payroll.close');
  const canClose=can('payroll.close');
  const isSuperAdmin=roles.includes('system_admin');
  const detail=useData(()=>api<RunDetailPayload>(`/payroll-runs/${runId}`),[runId]);

  const [search,setSearch]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [statusFilter,setStatusFilter]=useState('');
  const [msg,setMsg]=useState(initialMsg||'');
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);
  const [blockedStatus,setBlockedStatus]=useState<'Approved'|'Published'|null>(null);
  const [overrideReason,setOverrideReason]=useState('');

  const [adjustSlip,setAdjustSlip]=useState<PayslipRow|null>(null);
  const [previewDoc,setPreviewDoc]=useState<PayslipDocument|null>(null);
  const [previewOpen,setPreviewOpen]=useState(false);
  const [previewLoading,setPreviewLoading]=useState(false);
  const [previewErr,setPreviewErr]=useState('');
  const [bulkOpen,setBulkOpen]=useState(false);
  const [bulkLoading,setBulkLoading]=useState(false);
  const [bulkErr,setBulkErr]=useState('');
  const [bulkData,setBulkData]=useState<BulkPayslipPacket|null>(null);

  const run=detail.data?.run;
  const slips=detail.data?.payslips||[];
  const sites=useMemo(()=>[...new Set(slips.map(s=>s.siteName).filter(Boolean))].sort((a,b)=>a.localeCompare(b)),[slips]);
  const filtered=useMemo(()=>slips.filter(s=>{
    if(siteFilter&&s.siteName!==siteFilter)return false;
    if(statusFilter&&s.status!==statusFilter)return false;
    if(search.trim()&&!`${s.displayName} ${s.employeeNumber} ${s.siteName} ${s.departmentName}`.toLowerCase().includes(search.trim().toLowerCase()))return false;
    return true;
  }),[slips,siteFilter,statusFilter,search]);
  const pg=usePaged(filtered,pageSize);

  async function openPayslip(slip:PayslipRow){
    setPreviewOpen(true);setPreviewLoading(true);setPreviewErr('');setPreviewDoc(null);
    try{
      setPreviewDoc(await api<PayslipDocument>(`/payroll-runs/${runId}/payslips/${slip.id}`));
    }catch(ex){
      setPreviewErr((ex as Error).message);
    }finally{
      setPreviewLoading(false);
    }
  }

  async function recalculate(){
    setErr('');setMsg('');setBusy(true);
    try{
      const r=await api<{generatedCount:number}>(`/payroll-runs/${runId}/recalculate`,{method:'POST'});
      await detail.reload();
      setMsg(`Recalculated ${r.generatedCount} payslip(s) from latest attendance and salary structures.`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function setStatus(status:'Draft'|'Approved'|'Published',reasonOverride?:string){
    setErr('');setMsg('');setBusy(true);
    try{
      await api(`/payroll-runs/${runId}/status`,{
        method:'POST',
        body:JSON.stringify(reasonOverride?{status,overrideReason:reasonOverride}:{status}),
      });
      setBlockedStatus(null);
      setOverrideReason('');
      await detail.reload();
      setMsg(
        status==='Approved'
          ?reasonOverride?'Pay run approved with audited super-admin governance override.':'Pay run approved. Review bank payout file and publish payslips when ready.'
          :status==='Published'
            ?reasonOverride?'Payslips published with audited super-admin governance override.':'Payslips published! Employees can now view and print their pay statements in My Workspace.'
            :'Pay run reopened to Draft for adjustments.'
      );
    }catch(ex){
      const message=(ex as Error).message;
      setErr(message);
      if((status==='Approved'||status==='Published')&&isSuperAdmin&&/seal|sign-off|blocker|governance/i.test(message)){
        setBlockedStatus(status);
      }
    }finally{setBusy(false)}
  }

  async function downloadCsv(kind:'register'|'bank-file'|'statutory'){
    if(!run)return;
    setErr('');
    try{
      const content=await apiText(`/payroll-runs/${run.id}/${kind}.csv`);
      const name=kind==='bank-file'?`neft-${run.status==='Draft'?'draft-preview':'bank-payout'}-${run.period}.csv`:kind==='statutory'?`statutory-challan-${run.period}.csv`:`payroll-register-${run.period}.csv`;
      triggerFileDownload(content,name,'text/csv;charset=utf-8');
    }catch(ex){setErr((ex as Error).message)}
  }

  async function openBulkPayslips(){
    if(!run)return;
    setBulkOpen(true);setBulkLoading(true);setBulkErr('');setBulkData(null);
    try{
      setBulkData(await api<BulkPayslipPacket>(`/payroll-runs/${run.id}/bulk-payslips`));
    }catch(ex){
      setBulkErr((ex as Error).message);
    }finally{
      setBulkLoading(false);
    }
  }

  if(detail.loading)return <Panel><Loading/></Panel>;
  if(detail.error||!run)return <Panel><ErrorState error={detail.error||'Pay run not found.'} retry={detail.reload}/></Panel>;

  const isDraft=run.status==='Draft';
  const isApproved=run.status==='Approved';
  const isPublished=run.status==='Published';

  return <div className="stack">
    <div className="payrun-bar">
      <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
        <button className="button sm" onClick={onBack}><ArrowLeft size={14}/>All pay runs</button>
        <h3 style={{margin:0,fontSize:18}}>{periodLabel(run.period)} Pay Run</h3>
        <Pill tone={runTone(run.status)}>{run.status}</Pill>
        {run.pay_date&&<span className="muted mono" style={{fontSize:12}}>Pay date: {shortDate(run.pay_date)}</span>}
      </div>
      <div className="inline-actions">
        {isDraft&&canPrepare&&<button className="button sm" disabled={busy} onClick={()=>void recalculate()}><RefreshCw size={13}/>Sync attendance</button>}
        {isDraft&&canClose&&<button className="button sm primary" disabled={busy} onClick={()=>void setStatus('Approved')}><CheckCircle2 size={14}/>Approve pay run</button>}
        {isApproved&&canClose&&<>
          <button className="button sm" disabled={busy} onClick={()=>void setStatus('Draft')}>Reopen draft</button>
          <button className="button sm primary" disabled={busy} onClick={()=>void setStatus('Published')}><Send size={14}/>Publish payslips</button>
        </>}
        {isPublished&&<span className="muted" style={{fontSize:12}}><Lock size={13} style={{verticalAlign:'-2px',marginRight:4}}/>Locked · Published {run.published_at?dateTime(run.published_at):''}</span>}
      </div>
    </div>

    {err&&<div className="alert error" role="alert">
      <div>{err}</div>
      {blockedStatus&&isSuperAdmin&&<div style={{marginTop:10,display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <input
          value={overrideReason}
          onChange={e=>setOverrideReason(e.target.value)}
          placeholder="Super-admin audited override reason (min 10 characters)…"
          aria-label="Governance override reason"
          style={{flex:'1 1 260px',minWidth:220}}
          maxLength={500}
        />
        <button
          type="button"
          className="button sm danger"
          disabled={busy||overrideReason.trim().length<10}
          onClick={()=>void setStatus(blockedStatus,overrideReason.trim())}
        >
          Override &amp; {blockedStatus==='Approved'?'Approve':'Publish'}
        </button>
      </div>}
    </div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <div className="stepper" role="list" aria-label="Pay run stages">
      {[
        {num:1,title:'Draft & adjustments',meta:'Attendance sync, bonus & holds',done:isApproved||isPublished,active:isDraft},
        {num:2,title:'Approved for payout',meta:run.approved_by_name?`By ${run.approved_by_name}`:'Pending sign-off',done:isPublished,active:isApproved},
        {num:3,title:'Published to employees',meta:isPublished?`${slips.filter(s=>s.status==='Published').length} slips live`:'Locked after release',done:isPublished,active:isPublished},
      ].map(st=><div key={st.num} className={`step-btn ${st.done?'is-done':''}`} aria-current={st.active?'step':undefined} style={{cursor:'default'}}>
        <span className="step-num">{st.num}</span>
        <span className="step-meta"><b>{st.title}</b><small>{st.meta}</small></span>
      </div>)}
    </div>

    <Kpis items={[
      {label:'Total gross earnings',value:fmtMoney(run.total_gross,run.currency),sub:`${run.employee_count} employee(s) in batch`,tone:'info',icon:IndianRupee},
      {label:'Employee deductions',value:fmtMoney(run.total_deductions,run.currency),sub:'PF, ESI, PT, TDS & recoveries',tone:'warn',icon:Landmark},
      {label:'Employer PF & ESI',value:fmtMoney(run.total_employer_contrib,run.currency),sub:'Over and above employee gross',tone:'accent',icon:Building2},
      {label:'Total net pay',value:fmtMoney(run.total_net_pay,run.currency),sub:isDraft?'Draft estimate · Awaiting approval':isPublished?'Payslips published · Verify payment separately':'Approved · Payment unconfirmed',tone:isDraft?'info':'ok',icon:Wallet},
    ]}/>

    <Panel
      title="Employee salary register & payslips"
      sub="Review every employee's prorated earnings, statutory deductions, and net take-home. Click Preview to open the printable A4 payslip."
      actions={<span className="inline-actions">
        <button className="button sm" onClick={()=>void openBulkPayslips()} disabled={!slips.length}><Printer size={13}/>Print all payslips</button>
        <button className="button sm" onClick={()=>void downloadCsv('register')}><FileSpreadsheet size={13}/>Register CSV</button>
        <button className="button sm" onClick={()=>void downloadCsv('statutory')}><Download size={13}/>Statutory CSV</button>
        {canClose&&<button className="button sm primary" onClick={()=>void downloadCsv('bank-file')}><Landmark size={13}/>{isDraft?'Draft NEFT Preview CSV':'NEFT Bank CSV'}</button>}
      </span>}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search employee, code, site…" aria-label="Search payslips"/></div>
        {sites.length>1&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter by site"><option value="">All sites</option>{sites.map(s=><option key={s} value={s}>{s}</option>)}</select></label>}
        <label className="roster-filter-select"><SlidersHorizontal size={13}/><select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} aria-label="Filter by status"><option value="">All statuses</option><option value="Draft">Draft</option><option value="Approved">Approved</option><option value="Published">Published</option><option value="Hold">On Hold</option></select></label>
        <span className="count">{filtered.length} payslip(s)</span>
      </div>
      <DataGrid
        label="Pay run employee payslips"
        rows={pg.list}
        rowKey={s=>s.id}
        empty="No payslips match these filters."
        columns={[
          {id:'emp',label:'Employee',sticky:'left',minWidth:210,render:s=><><strong>{s.displayName}</strong><small className="mono">{s.employeeNumber} · {s.siteName}</small></>},
          {id:'days',label:'Paid / LOP',minWidth:110,render:s=><span className="mono">{s.payableDays}/{s.calendarDays} d{s.lopDays?<small className="tone-warn"> ({s.lopDays} LOP)</small>:''}</span>},
          {id:'gross',label:'Earnings',minWidth:135,render:s=><>
            <span className="mono">{fmtMoney(s.totalEarnings,s.currency)}</span>
            {(s.overtimePay+s.bonusAmount+s.reimbursementAmount+s.encashmentPay)>0&&<small className="muted">incl. +{fmtMoney(s.overtimePay+s.bonusAmount+s.reimbursementAmount+s.encashmentPay,s.currency)} var</small>}
          </>},
          {id:'ded',label:'Deductions',minWidth:115,render:s=><span className="mono">{fmtMoney(s.totalDeductions,s.currency)}</span>},
          {id:'er',label:'Employer PF/ESI',minWidth:125,render:s=><span className="mono muted">{fmtMoney(s.totalEmployerContrib,s.currency)}</span>},
          {id:'status',label:'Status',minWidth:105,render:s=><Pill tone={runTone(s.status)}>{s.status}</Pill>},
          {id:'net',label:'Net pay',sticky:'right',width:128,stickyOffset:176,render:s=><strong className={`mono ${s.status==='Hold'?'muted':'tone-ok'}`}>{fmtMoney(s.netPay,s.currency)}</strong>},
          {id:'act',label:'Actions',sticky:'right',width:176,stickyOffset:0,render:s=><span className="inline-actions">
            <button className="button sm" onClick={()=>void openPayslip(s)}><Eye size={13}/>Payslip</button>
            {isDraft&&canPrepare&&<button className="button sm" onClick={()=>setAdjustSlip(s)}>Adjust</button>}
          </span>},
        ]}
      />
      <Pager p={pg}/>
    </Panel>

    {adjustSlip&&<AdjustPayslipDialog
      runId={runId}
      slip={adjustSlip}
      onClose={()=>setAdjustSlip(null)}
      onSaved={async text=>{setAdjustSlip(null);setMsg(text);await detail.reload()}}
    />}

    <PayslipModal
      open={previewOpen}
      onClose={()=>setPreviewOpen(false)}
      doc={previewDoc}
      loading={previewLoading}
      error={previewErr}
    />

    <Dialog
      wide
      open={bulkOpen}
      onClose={()=>setBulkOpen(false)}
      title={`Bulk Payslip Packet · ${periodLabel(run.period)}`}
      sub={bulkData?`${bulkData.count} employee payslip(s) ready for printing or PDF export (excludes payslips on Hold).`:'Loading all payslips in this run…'}
      footer={<>
        <button type="button" className="button" onClick={()=>setBulkOpen(false)}>Close</button>
        <button type="button" className="button primary" disabled={!bulkData||!bulkData.payslips.length} onClick={()=>window.print()}><Printer size={14}/>Print / Save PDF</button>
      </>}
    >
      {bulkLoading?<Loading/>:bulkErr?<ErrorState error={bulkErr} retry={openBulkPayslips}/>:bulkData&&bulkData.payslips.length===0?
        <div className="empty-state"><h3>No printable payslips</h3><p>All payslips in this run are currently on Hold or none have been generated.</p></div>:
        bulkData&&<div className="stack" style={{gap:18}}>
          {bulkData.payslips.map((slip,idx)=><div key={slip.id} style={{border:'1px solid var(--line)',borderRadius:12,padding:16,background:'var(--surface)',pageBreakAfter:idx<bulkData.payslips.length-1?'always':'auto'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,borderBottom:'1px solid var(--line)',paddingBottom:10,marginBottom:12}}>
              <div>
                <strong style={{fontSize:15}}>{bulkData.company.name||'Company'}</strong>
                {bulkData.company.address&&<div className="muted" style={{fontSize:11.5}}>{bulkData.company.address}</div>}
              </div>
              <div style={{textAlign:'right'}}>
                <strong style={{fontSize:13}}>Payslip · {periodLabel(slip.period)}</strong>
                <div className="muted mono" style={{fontSize:11.5}}>{slip.payDate?`Pay date ${shortDate(slip.payDate)}`:slip.status}</div>
              </div>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))',gap:'6px 14px',fontSize:12,marginBottom:12}}>
              <div><span className="muted">Employee: </span><strong>{slip.employee.displayName}</strong></div>
              <div><span className="muted">Code: </span><span className="mono">{slip.employee.employeeNumber}</span></div>
              <div><span className="muted">Department: </span>{slip.employee.departmentName}</div>
              <div><span className="muted">Designation: </span>{slip.employee.designationName}</div>
              <div><span className="muted">Site: </span>{slip.employee.siteName}</div>
              <div><span className="muted">Paid / LOP: </span><span className="mono">{slip.attendance.payableDays}/{slip.attendance.calendarDays} d ({slip.attendance.lopDays} LOP)</span></div>
              <div><span className="muted">Bank: </span>{slip.employee.bankName} ({slip.employee.bankAccountMasked})</div>
              <div><span className="muted">PAN / UAN: </span><span className="mono">{slip.employee.panNumber} / {slip.employee.uanNumber}</span></div>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
              <div>
                <div style={{fontSize:11.5,fontWeight:700,textTransform:'uppercase',letterSpacing:'.04em',marginBottom:6,color:'var(--muted)'}}>Earnings</div>
                <table className="data-table" style={{width:'100%',fontSize:12}}>
                  <tbody>
                    {slip.earnings.map((e,i)=><tr key={i}><td>{e.name}</td><td className="mono" style={{textAlign:'right'}}>{fmtMoney(e.amount,slip.currency)}</td></tr>)}
                    <tr style={{fontWeight:700,borderTop:'1px solid var(--line)'}}><td>Total Earnings</td><td className="mono" style={{textAlign:'right'}}>{fmtMoney(slip.totals.totalEarnings,slip.currency)}</td></tr>
                  </tbody>
                </table>
              </div>
              <div>
                <div style={{fontSize:11.5,fontWeight:700,textTransform:'uppercase',letterSpacing:'.04em',marginBottom:6,color:'var(--muted)'}}>Deductions</div>
                <table className="data-table" style={{width:'100%',fontSize:12}}>
                  <tbody>
                    {slip.deductions.length===0?<tr><td colSpan={2} className="muted">No deductions</td></tr>:
                      slip.deductions.map((d,i)=><tr key={i}><td>{d.name}</td><td className="mono" style={{textAlign:'right'}}>{fmtMoney(d.amount,slip.currency)}</td></tr>)}
                    <tr style={{fontWeight:700,borderTop:'1px solid var(--line)'}}><td>Total Deductions</td><td className="mono" style={{textAlign:'right'}}>{fmtMoney(slip.totals.totalDeductions,slip.currency)}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginTop:10,padding:'8px 12px',borderRadius:8,background:'var(--surface-2)'}}>
              <span style={{fontSize:12}}><strong>Net Take-Home Pay</strong>{slip.totals.totalEmployerContrib>0&&<span className="muted"> · Employer PF/ESI: {fmtMoney(slip.totals.totalEmployerContrib,slip.currency)}</span>}</span>
              <strong className="mono tone-ok" style={{fontSize:15}}>{fmtMoney(slip.totals.netPay,slip.currency)}</strong>
            </div>
          </div>)}
        </div>}
    </Dialog>
  </div>;
}

function AdjustPayslipDialog({
  runId,slip,onClose,onSaved,
}:{
  runId:string;slip:PayslipRow;onClose:()=>void;onSaved:(msg:string)=>Promise<void>;
}){
  const [bonus,setBonus]=useState(String(slip.bonusAmount||0));
  const [reimb,setReimb]=useState(String(slip.reimbursementAmount||0));
  const [otherDed,setOtherDed]=useState(String(slip.otherDeductionAmount||0));
  const [note,setNote]=useState(slip.adjustmentNote||'');
  const [hold,setHold]=useState(slip.status==='Hold');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  async function submit(e:FormEvent){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      await api(`/payroll-runs/${runId}/payslips/${slip.id}`,{
        method:'PATCH',
        body:JSON.stringify({
          bonusAmount:Math.max(0,Number(bonus)||0),
          reimbursementAmount:Math.max(0,Number(reimb)||0),
          otherDeductionAmount:Math.max(0,Number(otherDed)||0),
          adjustmentNote:note.trim(),
          status:hold?'Hold':'Draft',
        }),
      });
      await onSaved(`Updated payslip adjustments for ${slip.displayName}.`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  return <Dialog open={true} onClose={onClose} title={`Adjust payslip · ${slip.displayName}`} sub={`${slip.employeeNumber} · ${periodLabel(slip.period)} · Current net ${fmtMoney(slip.netPay,slip.currency)}`} footer={<>
    <button type="button" className="button" onClick={onClose}>Cancel</button>
    <button className="button primary" form="adjust-slip-form" disabled={busy}>{busy?'Recalculating…':'Save adjustments'}</button>
  </>}>
    <form id="adjust-slip-form" onSubmit={submit}>
      <div className="form-section">
        <h4>One-time additions &amp; recoveries</h4>
        <div className="form-grid-2">
          <label>Bonus / Incentive (taxable)
            <input type="number" min={0} step="0.01" value={bonus} onChange={e=>setBonus(e.target.value)}/>
          </label>
          <label>Expense reimbursement (non-taxable)
            <input type="number" min={0} step="0.01" value={reimb} onChange={e=>setReimb(e.target.value)}/>
          </label>
          <label>Advance / Other deduction
            <input type="number" min={0} step="0.01" value={otherDed} onChange={e=>setOtherDed(e.target.value)}/>
          </label>
        </div>
        <label style={{marginBottom:0}}>Adjustment note (shown on payslip)
          <input value={note} onChange={e=>setNote(e.target.value)} maxLength={400} placeholder="For example: Quarterly delivery bonus or travel reimbursement"/>
        </label>
      </div>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Payout hold</h4>
        <label className="chk-inline"><input type="checkbox" checked={hold} onChange={e=>setHold(e.target.checked)}/>Place this employee’s payslip on Hold (excluded from NEFT payout and employee publishing)</label>
      </div>
      {err&&<div className="alert error" role="alert" style={{marginTop:10,marginBottom:0}}>{err}</div>}
    </form>
  </Dialog>;
}
