import {Building2,Calculator,CheckCircle2,Download,FileSpreadsheet,FileText,Landmark,Scale,ShieldCheck,UserMinus,Wallet} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {fmtMoney,periodLabel,triggerFileDownload} from '../lib/money';
import {dateTime,shortDate} from '../lib/time';

type RunItem={id:string;period:string;status:string;employee_count:number;total_gross:number;total_deductions:number;total_employer_contrib:number;total_net_pay:number;currency:string;pay_date:string|null};
type Summary={runs:RunItem[];fnfCount:number;fnfPending:number;fnfTotalPayable:number;taxTotal:number;taxPending:number};
type FnfRow={id:string;employee_number:string;display_name:string;separation_date:string;worked_days:number;calendar_days:number;prorated_salary:number;leave_encashment_days:number;leave_encashment_amount:number;gratuity_amount:number;bonus_amount:number;notice_recovery_days:number;notice_recovery_amount:number;other_deductions:number;net_payable:number;currency:string;status:string;notes:string|null;created_at:string;approved_by_name:string|null;pending_asset_count?:number};
type FnfEmp={id:string;employee_number:string;display_name:string;status:string;separation_date:string|null;monthly_gross:number|null;encashable_days:number;pending_asset_count?:number};
type TaxRow={id:string;employee_number:string;display_name:string;financial_year:string;regime:'new'|'old';sec_80c:number;sec_80d:number;hra_annual:number;home_loan_interest:number;nps_80ccd:number;other_exemptions:number;proof_reference:string|null;status:string;review_note:string|null;submitted_at:string;monthly_gross:number|null;comparison:{recommended:'new'|'old';savings:number;newRegime:{annualTax:number};oldRegime:{annualTax:number}}};

const BANKS=[
  {id:'hdfc',name:'HDFC Bank Corporate NEFT',desc:'HDFC ENet bulk salary CSV (Transaction Type, Beneficiary Code, Account, Amount, IFSC, Narrative)'},
  {id:'icici',name:'ICICI Bank CIB Payout',desc:'ICICI Corporate Internet Banking NEFT/FT bulk upload template'},
  {id:'axis',name:'Axis Bank Corporate Bulk',desc:'Axis Bank corporate payment upload with corporate ref and value date'},
  {id:'sbi',name:'SBI Corporate CMP',desc:'State Bank of India CMP salary transfer template'},
  {id:'generic',name:'Generic NEFT / IMPS CSV',desc:'Generic CSV for reconciliation. Verify the column mapping before import.'}
] as const;

function normalizeSub(raw:string|undefined,fullStatutory:boolean):'filings'|'bank'|'fnf'|'tax'{
  if(raw==='bank'||raw==='fnf')return raw;
  if((raw==='filings'||raw==='tax')&&fullStatutory)return raw;
  return fullStatutory?'filings':'bank';
}

export function StatutoryFinanceSection({initialSub}:{initialSub?:string}){
  const {can,features}=useApp();
  const fullStatutory=features?.payrollMode==='full';
  const [sub,setSub]=useState<'filings'|'bank'|'fnf'|'tax'>(()=>normalizeSub(initialSub,fullStatutory));
  useEffect(()=>{
    if(initialSub)setSub(normalizeSub(initialSub,fullStatutory));
  },[initialSub,fullStatutory]);
  const activeSub=!fullStatutory&&(sub==='filings'||sub==='tax')?'bank':sub;
  const [selectedRunId,setSelectedRunId]=useState('');
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');
  const [dlBusy,setDlBusy]=useState('');

  const summary=useData(()=>api<Summary>('/payroll/statutory/summary'),[]);
  const fnf=useData(()=>api<{items:FnfRow[];employees:FnfEmp[]}>('/payroll/fnf'),[]);
  const tax=useData(()=>fullStatutory?api<TaxRow[]>('/payroll/tax-declarations'):Promise.resolve([] as TaxRow[]),[fullStatutory]);

  // F&F modal state
  const [fnfOpen,setFnfOpen]=useState(false);
  const [fnfEmpId,setFnfEmpId]=useState('');
  const [exitDate,setExitDate]=useState('');
  const [fnfBusy,setFnfBusy]=useState(false);
  const [fnfErr,setFnfErr]=useState('');

  // F&F asset clearance override dialog
  const [overrideFnf,setOverrideFnf]=useState<FnfRow|null>(null);
  const [overrideNote,setOverrideNote]=useState('');
  const [overrideBusy,setOverrideBusy]=useState(false);

  // Tax review dialog
  const [reviewTax,setReviewTax]=useState<TaxRow|null>(null);
  const [reviewNote,setReviewNote]=useState('');
  const [reviewBusy,setReviewBusy]=useState(false);

  const runs=summary.data?.runs||[];
  const activeRun=runs.find(r=>r.id===selectedRunId)||runs[0]||null;
  const currency=activeRun?.currency||'INR';
  const payout=useData(()=>activeSub==='bank'&&activeRun&&can('payroll.close')
    ?api<{count:number;amount:string;balanced:boolean;missing:number;problem:string}>(`/payroll/runs/${activeRun.id}/payout-check`)
    :Promise.resolve(null),[activeSub,activeRun?.id,can('payroll.close')]);

  async function downloadFile(path:string,filename:string,mime:string,key:string){
    setDlBusy(key);setErr('');setMsg('');
    try{
      const content=await apiText(path);
      triggerFileDownload(content,filename,mime);
      setMsg(`Downloaded ${filename}.`);
    }catch(e){setErr((e as Error).message)}
    finally{setDlBusy('')}
  }

  async function createFnf(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setFnfBusy(true);setFnfErr('');setMsg('');
    const fd=new FormData(e.currentTarget);
    try{
      await api('/payroll/fnf/calculate',{
        method:'POST',
        body:JSON.stringify({
          employeeId:String(fd.get('employeeId')||''),
          separationDate:String(fd.get('separationDate')||''),
          workedDays:Number(fd.get('workedDays')||0),
          calendarDays:Number(fd.get('calendarDays')||30),
          leaveEncashmentDays:Number(fd.get('leaveEncashmentDays')||0),
          gratuityAmount:Number(fd.get('gratuityAmount')||0),
          bonusAmount:Number(fd.get('bonusAmount')||0),
          noticeRecoveryDays:Number(fd.get('noticeRecoveryDays')||0),
          otherDeductions:Number(fd.get('otherDeductions')||0),
          notes:String(fd.get('notes')||'').trim()||undefined
        })
      });
      setFnfOpen(false);
      setMsg('Full & Final settlement calculated and saved as Draft.');
      await Promise.all([fnf.reload(),summary.reload()]);
    }catch(x){setFnfErr((x as Error).message)}
    finally{setFnfBusy(false)}
  }

  async function approveFnf(row:FnfRow,recoveryOverrideNote?:string){
    if(!recoveryOverrideNote&&Number(row.pending_asset_count||0)>0){
      setOverrideFnf(row);
      setOverrideNote('');
      return;
    }
    setErr('');setMsg('');
    if(recoveryOverrideNote)setOverrideBusy(true);
    try{
      await api(`/payroll/fnf/${row.id}/approve`,{
        method:'POST',
        body:JSON.stringify(recoveryOverrideNote?{recoveryOverrideNote}:{})
      });
      setOverrideFnf(null);setOverrideNote('');
      setMsg(recoveryOverrideNote?'Full & Final settlement approved with audited asset recovery override.':'Full & Final settlement approved.');
      await Promise.all([fnf.reload(),summary.reload()]);
    }catch(x){
      const m=(x as Error).message;
      if(!recoveryOverrideNote&&/unreturned|asset/i.test(m)){
        setOverrideFnf(row);setOverrideNote('');
      }else{
        setErr(m);
      }
    }finally{
      setOverrideBusy(false);
    }
  }

  async function decideTax(status:'Approved'|'Rejected'){
    if(!reviewTax||!reviewNote.trim())return;
    setReviewBusy(true);setErr('');setMsg('');
    try{
      await api(`/payroll/tax-declarations/${reviewTax.id}/review`,{
        method:'POST',
        body:JSON.stringify({status,submittedAt:reviewTax.submitted_at,reviewNote:reviewNote.trim()})
      });
      setReviewTax(null);setReviewNote('');
      setMsg(`Tax declaration ${status.toLowerCase()}.`);
      await Promise.all([tax.reload(),summary.reload()]);
    }catch(x){setErr((x as Error).message)}
    finally{setReviewBusy(false)}
  }

  const chosenFnfEmp=(fnf.data?.employees||[]).find(e=>e.id===fnfEmpId);
  const separationDate=exitDate||chosenFnfEmp?.separation_date||new Date().toISOString().slice(0,10);
  const [exitYear,exitMonth]=separationDate.split('-').map(Number);
  const monthDays=new Date(Date.UTC(exitYear,exitMonth,0)).getUTCDate();

  return <div className="stack">
    {msg&&<div className="alert" role="status">{msg}</div>}
    {err&&<div className="alert error" role="alert">{err}</div>}

    <Kpis label="Statutory and finance summary" items={[
      {label:'Payroll runs ready',value:runs.length,tone:'info',sub:activeRun?`Latest ${periodLabel(activeRun.period)}`:'Generate a pay run first',icon:FileSpreadsheet},
      {label:'Latest net payout',value:activeRun?fmtMoney(activeRun.total_net_pay,currency):'—',tone:'ok',sub:activeRun?`${activeRun.employee_count} employee(s)`:'No run selected',icon:Wallet},
      ...(fullStatutory?[{label:'Statutory deductions',value:activeRun?fmtMoney(activeRun.total_deductions,currency):'—',tone:'accent' as const,sub:activeRun?`ER contrib: ${fmtMoney(activeRun.total_employer_contrib,currency)}`:'EPF, ESIC, PT, TDS',icon:Landmark}]:[]),
      {label:'F&F settlements',value:summary.data?.fnfCount??0,tone:summary.data?.fnfPending?'warn':'ok',sub:`${summary.data?.fnfPending??0} draft(s) pending`,icon:UserMinus,onClick:()=>setSub('fnf')},
      {label:'F&F net payable',value:fmtMoney(summary.data?.fnfTotalPayable||0,currency,2),tone:'neutral',sub:'All recorded settlements',icon:Calculator,onClick:()=>setSub('fnf')},
      ...(fullStatutory?[{label:'Tax proofs pending',value:summary.data?.taxPending??0,tone:(summary.data?.taxPending?'warn':'ok') as 'warn'|'ok',sub:`${summary.data?.taxTotal??0} total declaration(s)`,icon:Scale,onClick:()=>setSub('tax')}]:[])
    ]}/>

    {!fullStatutory&&<div className="info-strip" role="note">
      <ShieldCheck size={15}/>
      <span><strong>Core Payroll (Non-Statutory) mode:</strong> Bank Advice / NEFT payouts and Full &amp; Final settlements are active. Switch to Full Enterprise Payroll in Application Modules to enable EPF ECR, ESIC, Professional Tax, and Tax Proof Approvals.</span>
    </div>}

    <div className="sub-pills" role="tablist" aria-label="Statutory and finance sections">
      {fullStatutory&&<button type="button" role="tab" aria-selected={activeSub==='filings'} className={`sub-pill ${activeSub==='filings'?'active':''}`} onClick={()=>setSub('filings')}><FileText size={14}/>Statutory Filings (EPF / ESIC / PT)</button>}
      <button type="button" role="tab" aria-selected={activeSub==='bank'} className={`sub-pill ${activeSub==='bank'?'active':''}`} onClick={()=>setSub('bank')}><Landmark size={14}/>Bank Advice / NEFT</button>
      <button type="button" role="tab" aria-selected={activeSub==='fnf'} className={`sub-pill ${activeSub==='fnf'?'active':''}`} onClick={()=>setSub('fnf')}><UserMinus size={14}/>Full &amp; Final ({summary.data?.fnfCount??0})</button>
      {fullStatutory&&<button type="button" role="tab" aria-selected={activeSub==='tax'} className={`sub-pill ${activeSub==='tax'?'active':''}`} onClick={()=>setSub('tax')}><Scale size={14}/>Tax Proof Approvals ({summary.data?.taxPending??0})</button>}
    </div>

    {(activeSub==='filings'||activeSub==='bank')&&<Panel
      title={activeSub==='filings'?'Monthly statutory filing packs':'Bank Advice / NEFT salary disbursement'}
      sub={activeSub==='filings'?'Select a monthly payroll run to review EPFO ECR v2, ESIC monthly upload, and State Professional Tax registers.':'Export audited bank payout files with full beneficiary account numbers and IFSC codes (requires Payroll Close permission).'}
      actions={runs.length>0&&<select value={activeRun?.id||''} onChange={e=>setSelectedRunId(e.target.value)} aria-label="Select payroll run" style={{width:'auto'}}>
        {runs.map(r=><option key={r.id} value={r.id}>{periodLabel(r.period)} ({r.status} · {r.employee_count} staff)</option>)}
      </select>}
    >
      {summary.loading?<Loading/>:summary.error?<ErrorState error={summary.error} retry={summary.reload}/>:!activeRun?
        <div className="empty-state">
          <div className="empty-state-icon"><FileSpreadsheet size={18}/></div>
          <h3>No monthly pay run available yet</h3>
          <p>Generate a payroll run under Pay Runs &amp; Payslips first to export {fullStatutory?'EPF ECR, ESIC, Professional Tax, or ':''}Bank Advice files.</p>
        </div>:
        activeSub==='filings'?<div className="panel-body"><div className="grid g-3">
          <article className="panel" style={{padding:16,display:'grid',gap:10}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong>EPF Electronic Challan (ECR v2)</strong><Pill tone="ok">#~# TXT</Pill></div>
            <p className="muted" style={{fontSize:12.5,margin:0}}>ECR review file with UAN, Gross, EPF/EPS/EDLI wages, 12% EE, 8.33% EPS, 3.67% ER diff, and NCP days.</p>
            <button type="button" className="button primary sm" disabled={dlBusy==='epf'} onClick={()=>void downloadFile(`/payroll/runs/${activeRun.id}/statutory/epf-ecr.txt`,`EPF-ECR-${activeRun.period}.txt`,'text/plain;charset=utf-8','epf')}>
              <Download size={13}/>{dlBusy==='epf'?'Generating…':'Download EPF ECR (.txt)'}
            </button>
          </article>
          <article className="panel" style={{padding:16,display:'grid',gap:10}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong>ESIC Monthly Contribution</strong><Pill tone="info">CSV</Pill></div>
            <p className="muted" style={{fontSize:12.5,margin:0}}>ESIC contribution report with IP Number, days worked, monthly wages, 0.75% employee share, 3.25% employer share, and reason codes.</p>
            <button type="button" className="button primary sm" disabled={dlBusy==='esic'} onClick={()=>void downloadFile(`/payroll/runs/${activeRun.id}/statutory/esic.csv`,`ESIC-${activeRun.period}.csv`,'text/csv;charset=utf-8','esic')}>
              <Download size={13}/>{dlBusy==='esic'?'Generating…':'Download ESIC (.csv)'}
            </button>
          </article>
          <article className="panel" style={{padding:16,display:'grid',gap:10}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong>Professional Tax Register</strong><Pill tone="violet">CSV</Pill></div>
            <p className="muted" style={{fontSize:12.5,margin:0}}>Site and state-wise Professional Tax deduction register reconciled against monthly gross earnings for state challan filing.</p>
            <button type="button" className="button primary sm" disabled={dlBusy==='pt'} onClick={()=>void downloadFile(`/payroll/runs/${activeRun.id}/statutory/pt.csv`,`PT-Register-${activeRun.period}.csv`,'text/csv;charset=utf-8','pt')}>
              <Download size={13}/>{dlBusy==='pt'?'Generating…':'Download PT Register (.csv)'}
            </button>
          </article>
        </div></div>:
        <div className="panel-body">
          {can('payroll.close')&&activeRun&&(payout.loading?<Loading/>:payout.error?<ErrorState error={payout.error} retry={payout.reload}/>:payout.data&&
            <div aria-label="Payout reconciliation" className="stack">
              <p><strong>{payout.data.count} payments</strong> · Bank total {fmtMoney(Number(payout.data.amount),currency,2)} · Payroll net {fmtMoney(activeRun.total_net_pay,currency,2)}</p>
              {payout.data.problem?<p className="alert warn">{payout.data.problem}</p>:<p className="note">Payout matches payroll. Confirm settlement separately with your bank.</p>}
            </div>)}
          <div className="grid g-3">
            {BANKS.map(b=><article key={b.id} className="panel" style={{padding:16,display:'grid',gap:10}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong>{b.name}</strong><Pill tone="accent">NEFT</Pill></div>
              <p className="muted" style={{fontSize:12.5,margin:0}}>{b.desc}</p>
              <button type="button" className="button primary sm" disabled={!can('payroll.close')||payout.loading||!payout.data||!!payout.data.problem||dlBusy===b.id} onClick={()=>void downloadFile(`/payroll/runs/${activeRun.id}/bank-advice/${b.id}.csv`,`Bank-Advice-${b.id.toUpperCase()}-${activeRun.period}.csv`,'text/csv;charset=utf-8',b.id)}>
                <Download size={13}/>{dlBusy===b.id?'Exporting…':`Export ${b.id.toUpperCase()} CSV`}
              </button>
            </article>)}
          </div>
          {!can('payroll.close')&&<p className="note" style={{marginTop:12}}>Payroll Close permission is required to download unmasked bank account payout files.</p>}
        </div>}
    </Panel>}

    {activeSub==='fnf'&&<Panel
      title="Full & Final (F&F) Settlements"
      sub="Calculate prorated final salary, leave encashment, gratuity, bonus, and notice period recovery for separating employees."
      actions={(can('payroll.close')||can('payroll.prepare'))&&<button type="button" className="button primary sm" onClick={()=>{setFnfErr('');setFnfOpen(true)}}><Calculator size={14}/>Calculate F&amp;F</button>}
    >
      {fnf.loading?<Loading/>:fnf.error?<ErrorState error={fnf.error} retry={fnf.reload}/>:
        <DataGrid label="Full and final settlements" rows={fnf.data?.items||[]} rowKey={r=>r.id} empty="No Full & Final settlements calculated yet." columns={[
          {id:'emp',label:'Employee',render:r=><><strong>{r.display_name}</strong><small className="mono">{r.employee_number}</small></>},
          {id:'sep',label:'Last working day',render:r=><span className="mono">{shortDate(r.separation_date)}</span>},
          {id:'pro',label:'Prorated pay',render:r=><span className="mono">{fmtMoney(r.prorated_salary,r.currency,2)} <small className="muted">({r.worked_days}/{r.calendar_days}d)</small></span>},
          {id:'enc',label:'Leave encashment',render:r=><span className="mono">{fmtMoney(r.leave_encashment_amount,r.currency,2)} <small className="muted">({r.leave_encashment_days}d)</small></span>},
          {id:'rec',label:'Notice / deductions',render:r=><span className="mono tone-bad">-{fmtMoney(Number(r.notice_recovery_amount)+Number(r.other_deductions),r.currency,2)}</span>},
          {id:'net',label:'Net payable',render:r=><strong className="mono tone-ok">{fmtMoney(r.net_payable,r.currency,2)}</strong>},
          {id:'assets',label:'Asset clearance',render:r=>Number(r.pending_asset_count||0)>0?<Pill tone="bad">{r.pending_asset_count} unreturned</Pill>:<Pill tone="ok">Cleared</Pill>},
          {id:'st',label:'Status',render:r=><Pill tone={r.status==='Approved'?'ok':'warn'}>{r.status}</Pill>},
          {id:'act',label:'Action',render:r=>r.status==='Draft'&&can('payroll.close')?
            <button type="button" className="button sm primary" onClick={()=>void approveFnf(r)}><CheckCircle2 size={12}/>{Number(r.pending_asset_count||0)>0?'Clear / Approve':'Approve'}</button>:
            r.status==='Approved'&&can('payroll.close')?
              <span className="inline-actions">
                <button type="button" className="button sm" disabled={dlBusy===`fnf-${r.id}`} onClick={()=>void downloadFile(`/payroll/fnf/${r.id}/bank-advice/generic.csv`,`FnF-Bank-Advice-${r.employee_number}.csv`,'text/csv;charset=utf-8',`fnf-${r.id}`)}>
                  <Download size={12}/>{dlBusy===`fnf-${r.id}`?'Exporting…':'Bank CSV'}
                </button>
              </span>:
              <span className="muted">{r.approved_by_name||'—'}</span>}
        ]}/>}
    </Panel>}

    {activeSub==='tax'&&fullStatutory&&<Panel title="Employee tax declarations & proof approvals" sub="Review employee New vs Old regime choices and investment proof references before updating monthly TDS.">
      {tax.loading?<Loading/>:tax.error?<ErrorState error={tax.error} retry={tax.reload}/>:
        <DataGrid label="Tax declarations" rows={tax.data||[]} rowKey={r=>r.id} empty="No employee tax declarations have been submitted yet." columns={[
          {id:'emp',label:'Employee',render:r=><><strong>{r.display_name}</strong><small className="mono">{r.employee_number}</small></>},
          {id:'fy',label:'FY',render:r=><span className="mono">{r.financial_year}</span>},
          {id:'reg',label:'Regime',render:r=><Pill tone="info">{r.regime==='new'?'New':'Old'}</Pill>},
          {id:'claim',label:'Claimed exemptions',render:r=><span className="mono">{fmtMoney(Number(r.sec_80c)+Number(r.sec_80d)+Number(r.hra_annual)+Number(r.home_loan_interest)+Number(r.nps_80ccd)+Number(r.other_exemptions),'INR')}</span>},
          {id:'proof',label:'Proof reference',render:r=><span style={{whiteSpace:'normal',maxWidth:240,display:'block'}}>{r.proof_reference||<span className="muted">Not provided</span>}</span>},
          {id:'status',label:'Status',render:r=><><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.review_note&&<small>{r.review_note}</small>}</>},
          {id:'act',label:'Action',render:r=>r.status==='Submitted'&&(can('payroll.close')||can('payroll.prepare'))?<button type="button" className="button sm primary" onClick={()=>{setReviewTax(r);setReviewNote(r.review_note||'')}}>Review</button>:null}
        ]}/>}
    </Panel>}

    <Dialog wide open={fnfOpen} onClose={()=>setFnfOpen(false)} title="Calculate Full & Final (F&F) Settlement" sub="Automatically pulls monthly gross and encashable leave balances from the employee's records." footer={<>
      <button type="button" className="button" onClick={()=>setFnfOpen(false)}>Cancel</button>
      <button className="button primary" form="fnf-calc-form" disabled={fnfBusy}>{fnfBusy?'Calculating…':'Calculate & save draft'}</button>
    </>}>
      <form id="fnf-calc-form" onSubmit={createFnf}>
        <div className="sub-grid-2">
          <label>Employee
            <select name="employeeId" required value={fnfEmpId} onChange={e=>{setFnfEmpId(e.target.value);setExitDate('')}}>
              <option value="" disabled>Select employee</option>
              {(fnf.data?.employees||[]).map(e=><option key={e.id} value={e.id}>{e.display_name} ({e.employee_number}) · {e.status}{e.monthly_gross?` · ${fmtMoney(e.monthly_gross,'INR')}/mo`:' · No salary'}</option>)}
            </select>
          </label>
          <label>Last working / separation date<input type="date" name="separationDate" required value={separationDate} onChange={e=>setExitDate(e.target.value)}/></label>
        </div>
        <div className="sub-grid-3">
          <label>Final month worked days<input type="number" step="0.5" min={0} max={31} name="workedDays" defaultValue="15" required/></label>
          <label>Month calendar days<input key={separationDate} type="number" min={28} max={31} name="calendarDays" defaultValue={monthDays} required/></label>
          <label>Leave encashment days<input type="number" step="0.5" min={0} max={365} name="leaveEncashmentDays" key={fnfEmpId} defaultValue={String(Math.max(0,Number(chosenFnfEmp?.encashable_days||0)))}/></label>
        </div>
        <div className="sub-grid-2">
          <label>Gratuity payout<input type="number" step="0.01" min={0} name="gratuityAmount" defaultValue="0"/></label>
          <label>Pending bonus / incentives<input type="number" step="0.01" min={0} name="bonusAmount" defaultValue="0"/></label>
        </div>
        <div className="sub-grid-2">
          <label>Notice shortfall recovery (days)<input type="number" step="0.5" min={0} max={180} name="noticeRecoveryDays" defaultValue="0"/></label>
          <label>Other deductions (asset / loan recovery)<input type="number" step="0.01" min={0} name="otherDeductions" defaultValue="0"/></label>
        </div>
        <label>Settlement notes<input name="notes" maxLength={500} placeholder="e.g. Exit clearance complete, laptop returned"/></label>
        {fnfErr&&<div className="alert error" role="alert">{fnfErr}</div>}
      </form>
    </Dialog>

    <Dialog open={!!reviewTax} onClose={()=>setReviewTax(null)} title="Review employee tax declaration" sub={reviewTax?`${reviewTax.display_name} (${reviewTax.employee_number}) · FY ${reviewTax.financial_year} · ${reviewTax.regime.toUpperCase()} regime`:''} footer={<>
      <button type="button" className="button" onClick={()=>setReviewTax(null)}>Close</button>
      <button type="button" className="button danger" disabled={reviewBusy||!reviewNote.trim()} onClick={()=>void decideTax('Rejected')}>Reject</button>
      <button type="button" className="button primary" disabled={reviewBusy||!reviewNote.trim()} onClick={()=>void decideTax('Approved')}><ShieldCheck size={14}/>Approve &amp; apply</button>
    </>}>
      {reviewTax&&<>
        <dl className="kv" style={{marginBottom:12}}>
          <dt>80C / 80D</dt><dd className="mono">{fmtMoney(reviewTax.sec_80c,'INR')} / {fmtMoney(reviewTax.sec_80d,'INR')}</dd>
          <dt>HRA / Home Loan</dt><dd className="mono">{fmtMoney(reviewTax.hra_annual,'INR')} / {fmtMoney(reviewTax.home_loan_interest,'INR')}</dd>
          <dt>NPS / Other</dt><dd className="mono">{fmtMoney(reviewTax.nps_80ccd,'INR')} / {fmtMoney(reviewTax.other_exemptions,'INR')}</dd>
          <dt>Proof note</dt><dd style={{whiteSpace:'normal'}}>{reviewTax.proof_reference||'None'}</dd>
          <dt>Submitted</dt><dd className="mono">{dateTime(reviewTax.submitted_at)}</dd>
        </dl>
        <label>HR / Payroll verification note<textarea value={reviewNote} onChange={e=>setReviewNote(e.target.value)} maxLength={500} placeholder="e.g. Form 12BB and investment proofs verified."/></label>
      </>}
    </Dialog>

    <Dialog open={!!overrideFnf} onClose={()=>setOverrideFnf(null)} title="Exit Asset Clearance Hold" sub={overrideFnf?`${overrideFnf.display_name} (${overrideFnf.employee_number}) still holds ${overrideFnf.pending_asset_count||1} unreturned company asset(s)`:''} footer={<>
      <button type="button" className="button" onClick={()=>setOverrideFnf(null)}>Cancel &amp; return assets first</button>
      <button type="button" className="button danger" disabled={overrideBusy||overrideNote.trim().length<5} onClick={()=>overrideFnf&&void approveFnf(overrideFnf,overrideNote.trim())}>{overrideBusy?'Approving…':'Approve with Audited Override'}</button>
    </>}>
      <div className="alert error" role="alert" style={{marginBottom:12}}>
        Policy blocks Full &amp; Final settlement approval until all assigned laptops, SIMs, ID cards, and site badges are returned in <strong>IT &amp; Physical Assets</strong>.
      </div>
      <p className="muted" style={{fontSize:13,marginTop:0}}>
        If asset recovery has already been deducted under <em>Other deductions</em> or waived by HR leadership, enter a mandatory audit justification below (minimum 5 characters) to override this gate.
      </p>
      <label>Audited recovery / waiver justification
        <textarea value={overrideNote} onChange={e=>setOverrideNote(e.target.value)} maxLength={400} placeholder="e.g. Laptop buyout ₹28,500 deducted in F&F other deductions per IT approval #IT-409"/>
      </label>
    </Dialog>
  </div>;
}
