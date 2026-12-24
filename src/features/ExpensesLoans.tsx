import {useApp} from '../lib/context';
import {AlertTriangle,Banknote,CheckCircle2,Clock3,CreditCard,Download,Eye,PauseCircle,PlayCircle,Plus,Receipt,RotateCcw,Search,Trash2,Upload,Wallet,XCircle} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {fmtMoney} from '../lib/money';
import {fullDate,ymd} from '../lib/time';

function financeAmount(amount:Parameters<typeof fmtMoney>[0],currency='INR'){
  return fmtMoney(amount,currency,2);
}

type ExpenseClaimItem={
  id:string;item_date:string;category:string;merchant:string;amount:number;description:string;
  receipt_name:string|null;hasReceipt:boolean;
};
type ExpenseClaim={
  id:string;has_manager?:number;employee_id?:string;employee_number?:string;display_name?:string;
  title?:string|null;claim_date:string;category:string;merchant:string;amount:number;currency:string;description:string;
  receipt_name:string|null;hasReceipt:boolean;itemCount?:number;items?:ExpenseClaimItem[];
  status:string;manager_note:string|null;finance_note:string|null;
  approval_stage?:string;requires_l2?:number;escalated_at?:string|null;
  payout_mode?:'payroll'|'off_cycle';payout_reference?:string|null;disallowed_reason?:string|null;
  paid_in_run_id:string|null;created_at:string;
};
type DraftExpenseItem={
  key:string;
  itemDate:string;
  category:string;
  merchant:string;
  amount:string;
  description:string;
  receipt:{name:string;mime:string;data:string}|null;
};
type LoanEligibility={
  monthlyGross:number;
  maxRecommended:number|null;
  activeLoansCount:number;
  activeOutstanding:number;
  capWarning:string|null;
};
type EmployeeLoan={
  id:string;has_manager?:number;employee_id?:string;employee_number?:string;display_name?:string;
  loan_type:string;principal_amount:number;emi_amount:number;total_installments:number;paid_installments:number;
  remaining_balance:number;start_period:string;status:string;approval_stage?:string;reason:string;
  decision_note:string|null;pause_note?:string|null;paused_at?:string|null;created_at:string;
  eligibility?:LoanEligibility;
};

const EXPENSE_CATEGORIES=['Travel','Meals & Client','Lodging','Internet & Telecom','Office Supplies','Training','Medical','Other'] as const;
const LOAN_TYPES=['Salary Advance','Personal Loan','Emergency Loan','Relocation Advance'] as const;

function readFileAsDataUrl(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    if(file.size>1200000){reject(new Error('Receipt must be under 1.2 MB.'));return;}
    const r=new FileReader();
    r.onload=()=>resolve(String(r.result||''));
    r.onerror=()=>reject(new Error('Failed to read receipt file.'));
    r.readAsDataURL(file);
  });
}

function makeBlankItem(dateStr:string):DraftExpenseItem{
  return {
    key:`it-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,
    itemDate:dateStr,
    category:EXPENSE_CATEGORIES[0],
    merchant:'',
    amount:'',
    description:'',
    receipt:null,
  };
}

function loanTone(status:string):'ok'|'info'|'warn'|'bad'|'neutral'{
  if(status==='Closed')return 'ok';
  if(status==='Active'||status==='HR Approved'||status==='Manager Approved')return 'info';
  if(status==='Rejected')return 'bad';
  if(status==='Paused'||status==='Pending')return 'warn';
  return 'neutral';
}

function expenseTone(status:string):'ok'|'info'|'warn'|'bad'|'neutral'{
  if(status==='Paid'||status==='Approved')return 'ok';
  if(status==='L1 Approved')return 'info';
  if(status==='Rejected')return 'bad';
  if(status==='Returned'||status==='Pending')return 'warn';
  return 'neutral';
}

export function ExpensesLoansPage({mode}:{mode:'self'|'manager'|'admin'}){
  const {moduleOn}=useApp();
  const payrollOn=moduleOn('payroll');
  const defaultMode=payrollOn?'payroll':'off_cycle';
  const [tab,setTab]=useState<'expenses'|'loans'>('expenses');
  const [claimOpen,setClaimOpen]=useState(false);
  const [loanOpen,setLoanOpen]=useState(false);
  const [reviewExp,setReviewExp]=useState<ExpenseClaim|null>(null);
  const [reviewLoan,setReviewLoan]=useState<EmployeeLoan|null>(null);
  const [note,setNote]=useState('');
  const [payoutRef,setPayoutRef]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [formErr,setFormErr]=useState('');
  const [msg,setMsg]=useState('');
  const [expSearch,setExpSearch]=useState('');
  const [expStatus,setExpStatus]=useState('All');
  const [loanSearch,setLoanSearch]=useState('');
  const [loanStatus,setLoanStatus]=useState('All');
  const [expPage,setExpPage]=useState(1),[loanPage,setLoanPage]=useState(1);

  // Multi-item expense claim form state
  const today=ymd(new Date());
  const nextMonth=`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}`;
  const [claimTitle,setClaimTitle]=useState('');
  const [claimNotes,setClaimNotes]=useState('');
  const [claimPayoutMode,setClaimPayoutMode]=useState<'payroll'|'off_cycle'>(defaultMode);
  const [headerReceipt,setHeaderReceipt]=useState<{name:string;mime:string;data:string}|null>(null);
  const [draftItems,setDraftItems]=useState<DraftExpenseItem[]>(()=>[makeBlankItem(today)]);

  // Loan form state
  const [loanType,setLoanType]=useState<string>(LOAN_TYPES[0]);
  const [principal,setPrincipal]=useState('');
  const [installments,setInstallments]=useState('3');
  const [startPeriod,setStartPeriod]=useState(nextMonth);
  const [loanReason,setLoanReason]=useState('');

  const expUrl=mode==='self'?'/self/expenses':mode==='manager'?'/team/expenses':'/expenses';
  const loanUrl=mode==='self'?'/self/loans':mode==='manager'?'/team/loans':'/loans';

  type Page<T>={items:T[];total:number;totalPages:number;hasMore:boolean;metrics:Record<string,number>};
  const expenses=useData(()=>api<Page<ExpenseClaim>>(`${expUrl}/paged?${new URLSearchParams({page:String(expPage),pageSize:'25',status:expStatus,search:expSearch})}`),[expUrl,expPage,expStatus,expSearch]);
  const loans=useData(()=>api<Page<EmployeeLoan>>(`${loanUrl}/paged?${new URLSearchParams({page:String(loanPage),pageSize:'25',status:loanStatus,search:loanSearch})}`),[loanUrl,loanPage,loanStatus,loanSearch]);

  const draftTotal=draftItems.reduce((sum,it)=>sum+(Number(it.amount)>0?Number(it.amount):0),0);

  function updateItem(key:string,patch:Partial<DraftExpenseItem>){
    setDraftItems(prev=>prev.map(it=>it.key===key?{...it,...patch}:it));
  }
  function addItem(){
    if(draftItems.length>=20){setFormErr('Maximum 20 line items per expense claim.');return;}
    setFormErr('');
    setDraftItems(prev=>[...prev,makeBlankItem(today)]);
  }
  function removeItem(key:string){
    if(draftItems.length<=1)return;
    setDraftItems(prev=>prev.filter(it=>it.key!==key));
  }

  async function submitExpense(e:FormEvent){
    e.preventDefault();setFormErr('');setErr('');setMsg('');setBusy(true);
    try{
      const payloadItems=draftItems.map(it=>({
        itemDate:it.itemDate,
        category:it.category,
        merchant:it.merchant.trim(),
        amount:Number(it.amount),
        description:it.description.trim(),
        receiptName:it.receipt?.name||null,
        receiptMime:it.receipt?.mime||null,
        receiptData:it.receipt?.data||null,
      }));
      const res=await api<{id:string;amount:number;itemCount:number;payoutMode?:string}>('/self/expenses',{
        method:'POST',
        body:JSON.stringify({
          title:claimTitle.trim()||null,
          description:claimNotes.trim()||null,
          payoutMode:claimPayoutMode,
          receiptName:headerReceipt?.name||null,
          receiptMime:headerReceipt?.mime||null,
          receiptData:headerReceipt?.data||null,
          items:payloadItems,
        }),
      });
      setClaimOpen(false);
      setTab('expenses');setExpPage(1);setExpSearch('');setExpStatus('All');
      setClaimTitle('');setClaimNotes('');setClaimPayoutMode(defaultMode);setHeaderReceipt(null);
      setDraftItems([makeBlankItem(today)]);
      setMsg(`Expense claim submitted (${res.itemCount} item${res.itemCount===1?'':'s'} · ${financeAmount(res.amount)}) for ${claimPayoutMode==='off_cycle'?'off-cycle bank transfer':'monthly payroll'} payout.`);
      if(expPage===1&&!expSearch&&expStatus==='All')await expenses.reload();
    }catch(x){setFormErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitLoan(e:FormEvent){
    e.preventDefault();setFormErr('');setErr('');setMsg('');setBusy(true);
    try{
      const res=await api<{id:string;eligibilityWarning?:string|null}>('/self/loans',{method:'POST',body:JSON.stringify({
        loanType,principalAmount:Number(principal),totalInstallments:Number(installments),startPeriod,reason:loanReason
      })});
      setLoanOpen(false);setLoanType(LOAN_TYPES[0]);setPrincipal('');setInstallments('3');setStartPeriod(nextMonth);setLoanReason('');
      setTab('loans');setLoanPage(1);setLoanSearch('');setLoanStatus('All');
      setMsg(res.eligibilityWarning
        ?`Salary advance / loan request submitted (Note: ${res.eligibilityWarning})`
        :'Salary advance / loan request submitted into the Manager → HR → Finance approval chain.');
      if(loanPage===1&&!loanSearch&&loanStatus==='All')await loans.reload();
    }catch(x){setFormErr((x as Error).message)}finally{setBusy(false)}
  }

  async function decideExpense(decision:'Approved'|'Returned'|'Rejected'|'Paid',overrideMode?:'payroll'|'off_cycle'){
    if(!reviewExp)return;setFormErr('');setErr('');setBusy(true);
    try{
      const url=mode==='manager'?`/team/expenses/${reviewExp.id}/decision`:`/expenses/${reviewExp.id}/decision`;
      const payload:Record<string,unknown>={
        decision,
        note:note.trim()||(decision==='Returned'?'Returned for receipt/amount clarification':decision==='Rejected'?'Declined per expense policy':'Approved'),
      };
      if(mode==='admin'){
        if(overrideMode)payload.payoutMode=overrideMode;
        if(decision==='Paid'&&payoutRef.trim())payload.payoutReference=payoutRef.trim();
      }
      await api(url,{method:'POST',body:JSON.stringify(payload)});
      setReviewExp(null);setNote('');setPayoutRef('');
      const toFinance=mode==='manager'&&decision==='Approved'&&(reviewExp.payout_mode==='off_cycle'||Number(reviewExp.requires_l2)===1);
      setMsg(toFinance?'Manager review complete. Awaiting Finance approval.':`Expense claim updated to ${decision}.`);
      await expenses.reload();
    }catch(x){setFormErr((x as Error).message)}finally{setBusy(false)}
  }

  async function decideLoan(decision:'Manager Approved'|'HR Approved'|'Active'|'Paused'|'Rejected'|'Closed'){
    if(!reviewLoan)return;setFormErr('');setErr('');setBusy(true);
    try{
      const url=mode==='manager'?`/team/loans/${reviewLoan.id}/decision`:`/loans/${reviewLoan.id}/decision`;
      await api(url,{method:'POST',body:JSON.stringify({
        decision,
        note:note.trim()||(decision==='Paused'?'EMI temporarily paused':decision==='Closed'?'Loan foreclosed / settled':'Reviewed'),
      })});
      setReviewLoan(null);setNote('');
      setMsg(`Loan / advance status updated to ${decision}.`);
      await loans.reload();
    }catch(x){setFormErr((x as Error).message)}finally{setBusy(false)}
  }

  async function downloadReceipt(id:string){
    setErr('');
    try{
      const r=await api<{fileName:string;fileData:string}>(`/expenses/${id}/receipt`);
      const a=document.createElement('a');a.href=r.fileData;a.download=r.fileName;a.click();
    }catch(x){setErr((x as Error).message)}
  }

  async function downloadItemReceipt(claimId:string,itemId:string){
    setErr('');
    try{
      const r=await api<{fileName:string;fileData:string}>(`/expenses/${claimId}/items/${itemId}/receipt`);
      const a=document.createElement('a');a.href=r.fileData;a.download=r.fileName;a.click();
    }catch(x){setErr((x as Error).message)}
  }

  const expRows=expenses.data?.items||[];
  const loanRows=loans.data?.items||[];

  const filteredExp=expRows;
  const filteredLoans=loanRows;

  const needsManager=(item:ExpenseClaim|EmployeeLoan|null)=>mode==='admin'&&item?.status==='Pending'&&Boolean(Number(item.has_manager));
  const canDecideReviewExp=!needsManager(reviewExp)&&!reviewExp?.paid_in_run_id&&Boolean(reviewExp&&((mode==='manager'&&reviewExp.status==='Pending')||(mode==='admin'&&['Pending','L1 Approved','Approved'].includes(reviewExp.status))));
  const canDecideReviewLoan=!needsManager(reviewLoan)&&Boolean(reviewLoan&&((mode==='manager'&&reviewLoan.status==='Pending')||(mode==='admin'&&!['Closed','Rejected'].includes(reviewLoan.status))));

  const em=expenses.data?.metrics||{},lm=loans.data?.metrics||{};
  const metric=(m:Record<string,number>,key:string,_fallback:number)=>m[key]||0;
  const displayKpis=tab==='expenses'?[
    {label:'Pending claims',value:metric(em,'pending_count',0),tone:'warn' as const,sub:`${financeAmount(metric(em,'pending_amount',0))} awaiting approval`,icon:Clock3},
    {label:'Queued for payout',value:financeAmount(metric(em,'queued_amount',0)),tone:'info' as const,sub:`${metric(em,'payroll_count',0)} payroll · ${metric(em,'off_cycle_count',0)} off-cycle`,icon:Receipt},
    {label:'Paid reimbursements',value:financeAmount(metric(em,'paid_amount',0)),tone:'ok' as const,sub:`${metric(em,'paid_count',0)} settled claim(s)`,icon:CheckCircle2},
    {label:'Disallowed / returned',value:metric(em,'disallowed_count',0),tone:'bad' as const,sub:`${financeAmount(metric(em,'disallowed_amount',0))} rejected or returned`,icon:XCircle},
  ]:[
    {label:'Active loans / advances',value:metric(lm,'active_count',0),tone:'violet' as const,sub:`${metric(lm,'paused_count',0)} paused · ${metric(lm,'pending_count',0)} in approval`,icon:CreditCard},
    {label:'Outstanding balance',value:financeAmount(metric(lm,'outstanding',0)),tone:'warn' as const,sub:'Remaining principal to recover',icon:Banknote},
    {label:payrollOn?'Next payroll EMI':'Scheduled EMI',value:financeAmount(metric(lm,'next_emi',0)),tone:'accent' as const,sub:payrollOn?'Auto-deducted for active loans':'Payroll deductions are off',icon:Wallet},
    {label:'Total repaid',value:financeAmount(metric(lm,'repaid',0)),tone:'ok' as const,sub:`Across ${metric(lm,'repaid_count',0)} approved/active loan(s)`,icon:CheckCircle2},
  ];

  return <>
    <PageHeader
      title={mode==='self'?'Expenses & Salary Advances':mode==='manager'?'Team Expenses & Advance Approvals':'Expenses, Reimbursements & Employee Loans'}
      tag="Payroll & Finance"
      sub={mode==='self'
        ? (payrollOn?'Submit single or itemized claims and track advances through manager, HR and finance review.':'Submit off-cycle expense claims and track salary advances. Payroll deductions are off.')
        :mode==='manager'
        ?'Review team expense claims and endorse salary advances for HR and Finance review.'
        :!payrollOn?'Review off-cycle reimbursements and manage advances and loans. Payroll deductions are off.':'Review expense reimbursements for payroll or off-cycle bank transfer, and manage employee loan approvals, EMI pauses, and foreclosures.'}
      actions={mode==='self'&&<div className="inline-actions">
        <button type="button" className="button primary" onClick={()=>{setErr('');setFormErr('');setClaimOpen(true)}}><Plus size={14}/>New Expense Claim</button>
        <button type="button" className="button" onClick={()=>{setErr('');setFormErr('');setLoanOpen(true)}}><CreditCard size={14}/>Request Advance / Loan</button>
      </div>}
    />

    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis label={tab==='expenses'?'Expense claims summary':'Advances and loans summary'} items={displayKpis}/>

    <div style={{marginBottom:14}}>
      <Tabs label="Expenses and loans tabs" value={tab} onChange={setTab} items={[
        {id:'expenses',label:`Expense Claims (${metric(em,'total_count',0)})`,icon:Receipt},
        {id:'loans',label:`Advances & Loans (${metric(lm,'total_count',0)})`,icon:CreditCard}
      ]}/>
    </div>

    {tab==='expenses'&&<Panel
      title="Expense & Travel Reimbursements"
      sub="Managers review claims first. Off-cycle payments and claims flagged by company policy also require Finance approval."
      actions={<span className="inline-actions">
        <div className="input-icon"><Search size={13}/><input value={expSearch} onChange={e=>{setExpPage(1);setExpSearch(e.target.value)}} maxLength={150} placeholder="Search claim, merchant, employee…" aria-label="Search expense claims"/></div>
        <select value={expStatus} onChange={e=>{setExpPage(1);setExpStatus(e.target.value)}} aria-label="Filter expenses by status" style={{width:'auto'}}>
          <option value="All">All statuses</option>
          <option value="Pending">Pending</option>
          <option value="L1 Approved">L1 Approved</option>
          <option value="Approved">Approved</option>
          <option value="Paid">Paid</option>
          <option value="Returned">Returned</option>
          <option value="Rejected">Rejected</option>
        </select>
      </span>}
    >
      {expenses.loading?<Loading rows={4}/>:expenses.error?<ErrorState error={expenses.error} retry={expenses.reload}/>:expRows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Receipt size={20}/></div>
          <h3>No expense claims yet</h3>
          <p>{mode==='self'
            ?'Submit travel, client meal, lodging, or office supply receipts for Manager & Finance reimbursement.'
            :'No team or organization expense claims have been submitted yet.'}</p>
          {mode==='self'&&<button type="button" className="button primary" onClick={()=>{setErr('');setFormErr('');setClaimOpen(true)}}><Plus size={14}/>New Expense Claim</button>}
        </div>:
        <DataGrid
          label="Expense claims"
          rows={filteredExp}
          rowKey={x=>x.id}
          empty="No expense claims match your current filter."
          columns={[
            ...(mode!=='self'?[{id:'emp',label:'Employee',render:(x:ExpenseClaim)=><><strong>{x.display_name}</strong><small className="mono" style={{display:'block'}}>{x.employee_number}</small></>}]:[]),
            {id:'dt',label:'Date',render:x=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{fullDate(x.claim_date)}</span>},
            {id:'cat',label:'Claim & Line Items',render:x=>{
              const count=x.itemCount||x.items?.length||1;
              const receiptsCount=(x.hasReceipt?1:0)+(x.items||[]).filter(i=>i.hasReceipt).length;
              return <>
                <strong>{x.title||x.merchant}</strong>
                <small className="muted" style={{display:'block'}}>
                  {x.category} · {count} {count===1?'item':'items'}{receiptsCount>0?` · ${receiptsCount} receipt${receiptsCount===1?'':'s'}`:''} · {x.description}
                </small>
              </>;
            }},
            {id:'payout',label:'Settlement',render:x=><div style={{display:'flex',flexDirection:'column',gap:3,alignItems:'flex-start'}}>
              <Pill tone={x.payout_mode==='off_cycle'?'info':'neutral'}>{x.payout_mode==='off_cycle'?'Off-Cycle Bank':'Monthly Payroll'}</Pill>
              {x.payout_reference&&<small className="mono muted">Ref: {x.payout_reference}</small>}
            </div>},
            {id:'amt',label:'Total',render:x=><strong className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{financeAmount(x.amount,x.currency)}</strong>},
            {id:'st',label:'Status',render:x=><div style={{display:'flex',flexDirection:'column',gap:4,alignItems:'flex-start'}}>
              <Pill tone={expenseTone(x.status)}>{x.status}</Pill>
              {x.escalated_at&&<Pill tone="bad">SLA Escalated</Pill>}
              {(x.status==='Pending'||x.status==='L1 Approved')&&<small className="muted">{x.status==='L1 Approved'?'Awaiting Finance':Number(x.requires_l2)===1||x.payout_mode==='off_cycle'?'Manager → Finance':'Awaiting manager'}</small>}
            </div>},
            {id:'act',label:'Actions',render:x=><div className="inline-actions">
              {mode==='manager'&&x.status==='Pending'?
                <button type="button" className="button sm primary" onClick={()=>{setFormErr('');setReviewExp(x);setNote('');setPayoutRef('')}}>Review &amp; Decide</button>
                :mode==='admin'&&!needsManager(x)&&!x.paid_in_run_id&&['Pending','L1 Approved','Approved'].includes(x.status)?
                <button type="button" className="button sm primary" onClick={()=>{setFormErr('');setReviewExp(x);setNote('');setPayoutRef(x.payout_reference||'')}}>Finance Review</button>
                :<button type="button" className="button sm" onClick={()=>{setFormErr('');setReviewExp(x);setNote('');setPayoutRef(x.payout_reference||'')}}><Eye size={12}/>Details</button>}
            </div>}
          ]}
        />}
      {expenses.data&&<div className="inline-actions"><button className="button sm" disabled={expPage<=1} onClick={()=>setExpPage(expPage-1)}>Previous</button><span>Page {expPage} of {Math.max(1,expenses.data.totalPages)} · {expenses.data.total} matching claims</span><button className="button sm" disabled={!expenses.data.hasMore} onClick={()=>setExpPage(expPage+1)}>Next</button></div>}
    </Panel>}

    {tab==='loans'&&<Panel
      title="Salary Advances & Employee Loans"
      sub={payrollOn?'Active loan installments are deducted in payroll unless paused or foreclosed.':'Track advances and loan balances here. Payroll deductions are off.'}
      actions={<span className="inline-actions">
        <div className="input-icon"><Search size={13}/><input value={loanSearch} onChange={e=>{setLoanPage(1);setLoanSearch(e.target.value)}} maxLength={150} placeholder="Search type, reason, employee…" aria-label="Search advances and loans"/></div>
        <select value={loanStatus} onChange={e=>{setLoanPage(1);setLoanStatus(e.target.value)}} aria-label="Filter loans by status" style={{width:'auto'}}>
          <option value="All">All statuses</option>
          <option value="Pending">Pending</option>
          <option value="Manager Approved">Manager Approved</option>
          <option value="HR Approved">HR Approved</option>
          <option value="Active">Active</option>
          <option value="Paused">Paused</option>
          <option value="Closed">Closed</option>
          <option value="Rejected">Rejected</option>
        </select>
      </span>}
    >
      {loans.loading?<Loading rows={4}/>:loans.error?<ErrorState error={loans.error} retry={loans.reload}/>:loanRows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CreditCard size={20}/></div>
          <h3>No salary advances or loans</h3>
          <p>{mode==='self'
            ?'Request a salary advance, relocation advance, or employee loan with configurable monthly EMI recovery.'
            :'No active or pending salary advances and loans for your team right now.'}</p>
          {mode==='self'&&<button type="button" className="button primary" onClick={()=>{setErr('');setFormErr('');setLoanOpen(true)}}><CreditCard size={14}/>Request Advance / Loan</button>}
        </div>:
        <DataGrid
          label="Employee loans"
          rows={filteredLoans}
          rowKey={l=>l.id}
          empty="No salary advances or loans match your current filter."
          columns={[
            ...(mode!=='self'?[{id:'emp',label:'Employee',render:(l:EmployeeLoan)=><><strong>{l.display_name}</strong><small className="mono" style={{display:'block'}}>{l.employee_number}</small></>}]:[]),
            {id:'type',label:'Type & Reason',render:l=><>
              <strong>{l.loan_type}</strong>
              <small className="muted" style={{display:'block'}}>{l.reason}</small>
              {l.eligibility?.capWarning&&<span style={{display:'inline-flex',alignItems:'center',gap:4,marginTop:4,fontSize:11,color:'var(--warn)'}}><AlertTriangle size={11}/>{l.eligibility.capWarning}</span>}
            </>},
            {id:'pr',label:'Principal',render:l=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{financeAmount(l.principal_amount)}</span>},
            {id:'emi',label:'Monthly EMI',render:l=><strong className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{financeAmount(l.emi_amount)}</strong>},
            {id:'prog',label:'Installments',render:l=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{l.paid_installments} / {l.total_installments} (from {l.start_period})</span>},
            {id:'rem',label:'Remaining',render:l=><strong className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{financeAmount(l.remaining_balance)}</strong>},
            {id:'st',label:'Status',render:l=><div style={{display:'flex',flexDirection:'column',gap:3,alignItems:'flex-start'}}>
              <Pill tone={loanTone(l.status)}>{l.status}</Pill>
              {l.approval_stage&&!['Completed','Active','Closed','Rejected'].includes(l.status)&&<small className="muted">Stage: {l.approval_stage}</small>}
            </div>},
            ...(mode!=='self'?[{id:'act',label:'Action',render:(l:EmployeeLoan)=>{
              const actionable=(mode==='manager'&&l.status==='Pending')||(mode==='admin'&&!needsManager(l)&&!['Closed','Rejected'].includes(l.status));
              return actionable
                ?<button type="button" className="button sm primary" onClick={()=>{setFormErr('');setReviewLoan(l);setNote('')}}>{mode==='manager'?'Endorse / Decide':'Manage'}</button>
                :<button type="button" className="button sm" onClick={()=>{setFormErr('');setReviewLoan(l);setNote('')}}><Eye size={12}/>View</button>;
            }}]:[])
          ]}
        />}
      {loans.data&&<div className="inline-actions"><button className="button sm" disabled={loanPage<=1} onClick={()=>setLoanPage(loanPage-1)}>Previous</button><span>Page {loanPage} of {Math.max(1,loans.data.totalPages)} · {loans.data.total} matching loans</span><button className="button sm" disabled={!loans.data.hasMore} onClick={()=>setLoanPage(loanPage+1)}>Next</button></div>}
    </Panel>}

    <Dialog wide open={claimOpen} onClose={()=>{setClaimOpen(false);setFormErr('')}} title="Submit Expense Claim" sub="Add one or multiple expense line items with receipts and select your preferred reimbursement settlement mode." footer={<>
      <div style={{marginRight:'auto',fontSize:12.5}}>
        <span className="muted">{draftItems.length} line item{draftItems.length===1?'':'s'} · Total: </span>
        <strong className="mono" style={{fontSize:15,fontVariantNumeric:'tabular-nums'}}>{financeAmount(draftTotal)}</strong>
      </div>
      <button type="button" className="button" onClick={()=>{setClaimOpen(false);setFormErr('')}}>Cancel</button>
      <button className="button primary" form="exp-claim-form" disabled={busy||draftTotal<=0}>{busy?'Submitting…':'Submit Claim'}</button>
    </>}>
      <form id="exp-claim-form" onSubmit={submitExpense}>
        {formErr&&<div className="alert error" role="alert">{formErr}</div>}

        <div className="form-section">
          <h4>Claim summary &amp; settlement preference</h4>
          <div className="sub-grid-2">
            <label>Claim / trip title (optional)
              <input value={claimTitle} onChange={e=>setClaimTitle(e.target.value)} maxLength={160} placeholder="e.g. Pune Client Audit — Dec 2026"/>
            </label>
            <label>Payout settlement option
              <select value={claimPayoutMode} onChange={e=>setClaimPayoutMode(e.target.value as 'payroll'|'off_cycle')}>
                {payrollOn&&<option value="payroll">Settle via Monthly Payroll</option>}
                <option value="off_cycle">Settle Off-Cycle (Finance / Bank Transfer)</option>
              </select>
            </label>
          </div>
          <div className="sub-grid-2">
            <label style={{marginBottom:0}}>Overall business purpose (optional)
              <input value={claimNotes} onChange={e=>setClaimNotes(e.target.value)} maxLength={500} placeholder="Client implementation visit / quarterly travel"/>
            </label>
            <label style={{marginBottom:0}}>Consolidated bill / packet (optional, &lt; 1.2 MB)
              <div style={{display:'flex',alignItems:'center',gap:8,marginTop:2}}>
                <label className="button sm" style={{cursor:'pointer',margin:0}}>
                  <Upload size={12}/>{headerReceipt?'Change file':'Upload PDF / Photo'}
                  <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" style={{display:'none'}} onChange={async e=>{
                    const f=e.target.files?.[0];if(!f)return;
                    try{const data=await readFileAsDataUrl(f);setHeaderReceipt({name:f.name,mime:f.type,data});setFormErr('')}
                    catch(x){setFormErr((x as Error).message)}
                    e.target.value='';
                  }}/>
                </label>
                {headerReceipt&&<button type="button" className="button sm danger" onClick={()=>setHeaderReceipt(null)} aria-label="Remove consolidated receipt"><Trash2 size={12}/></button>}
                <span className="muted" style={{fontSize:11.5,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{headerReceipt?headerReceipt.name:'Or attach per line item below'}</span>
              </div>
            </label>
          </div>
        </div>

        <div className="form-section">
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
            <h4 style={{margin:0}}>Expense line items ({draftItems.length})</h4>
            <button type="button" className="button sm" onClick={addItem}><Plus size={12}/>Add Line Item</button>
          </div>
          <div style={{display:'grid',gap:10,maxHeight:300,overflowY:'auto',paddingRight:2}}>
            {draftItems.map((it,idx)=>(
              <div key={it.key} style={{border:'1px solid var(--line)',borderRadius:8,padding:10,background:'var(--surface)'}}>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8}}>
                  <strong style={{fontSize:12}}>Item #{idx+1}</strong>
                  <div className="inline-actions">
                    <label className="button sm" style={{cursor:'pointer',margin:0}}>
                      <Upload size={11}/>{it.receipt?it.receipt.name.slice(0,22):'Attach receipt'}
                      <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" style={{display:'none'}} onChange={async e=>{
                        const f=e.target.files?.[0];if(!f)return;
                        try{const data=await readFileAsDataUrl(f);updateItem(it.key,{receipt:{name:f.name,mime:f.type,data}});setFormErr('')}
                        catch(x){setFormErr((x as Error).message)}
                        e.target.value='';
                      }}/>
                    </label>
                    {it.receipt&&<button type="button" className="button sm" onClick={()=>updateItem(it.key,{receipt:null})} title="Clear receipt">Clear</button>}
                    {draftItems.length>1&&<button type="button" className="button sm danger" onClick={()=>removeItem(it.key)} aria-label="Remove item"><Trash2 size={12}/></button>}
                  </div>
                </div>
                <div className="sub-grid-3">
                  <label style={{marginBottom:6}}>Date<input type="date" value={it.itemDate} onChange={e=>updateItem(it.key,{itemDate:e.target.value})} required/></label>
                  <label style={{marginBottom:6}}>Category
                    <select value={it.category} onChange={e=>updateItem(it.key,{category:e.target.value})}>
                      {EXPENSE_CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
                    </select>
                  </label>
                  <label style={{marginBottom:6}}>Amount (₹)<input type="number" step="0.01" min="1" value={it.amount} onChange={e=>updateItem(it.key,{amount:e.target.value})} required placeholder="1250"/></label>
                </div>
                <div className="sub-grid-2">
                  <label style={{marginBottom:0}}>Merchant / Vendor<input value={it.merchant} onChange={e=>updateItem(it.key,{merchant:e.target.value})} required maxLength={140} placeholder="e.g. IndiGo, Uber, Taj Hotel"/></label>
                  <label style={{marginBottom:0}}>Line description<input value={it.description} onChange={e=>updateItem(it.key,{description:e.target.value})} required maxLength={400} placeholder="Airport cab / Client dinner"/></label>
                </div>
              </div>
            ))}
          </div>
        </div>
      </form>
    </Dialog>

    <Dialog open={loanOpen} onClose={()=>{setLoanOpen(false);setFormErr('');}} title="Request Salary Advance / Loan" sub="Routes through Manager → HR → Finance. Eligibility cap is checked against your active monthly gross salary." footer={<>
      <button type="button" className="button" onClick={()=>{setLoanOpen(false);setFormErr('');}}>Cancel</button>
      <button className="button primary" form="loan-req-form" disabled={busy}>{busy?'Submitting…':'Submit Request'}</button>
    </>}>
      <form id="loan-req-form" onSubmit={submitLoan}>
        {formErr&&<div className="alert error" role="alert">{formErr}</div>}
        <div className="sub-grid-2">
          <label>Advance / loan type
            <select value={loanType} onChange={e=>setLoanType(e.target.value)}>
              {LOAN_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label>Recovery start month (YYYY-MM)<input type="month" value={startPeriod} onChange={e=>setStartPeriod(e.target.value)} required/></label>
        </div>
        <div className="sub-grid-2">
          <label>Principal amount (₹)<input type="number" min="500" step="100" value={principal} onChange={e=>setPrincipal(e.target.value)} required placeholder="30000"/></label>
          <label>Installments (months)<input type="number" min="1" max="60" value={installments} onChange={e=>setInstallments(e.target.value)} required/></label>
        </div>
        {Number(principal)>0&&Number(installments)>0&&<div className="alert" style={{marginBottom:10}}>Estimated monthly EMI: <strong className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{financeAmount(Number(principal)/Number(installments))}</strong> × {installments} month(s)</div>}
        <label>Reason<textarea value={loanReason} onChange={e=>setLoanReason(e.target.value)} required maxLength={400} placeholder="Relocation deposit / medical emergency / salary advance"/></label>
      </form>
    </Dialog>

    <Dialog wide open={!!reviewExp} onClose={()=>{setReviewExp(null);setFormErr('');}} title={canDecideReviewExp?'Review & Decide Expense Claim':'Expense Claim Breakdown'} sub={reviewExp?`${reviewExp.display_name?`${reviewExp.display_name} · `:''}${reviewExp.title||reviewExp.merchant} · ${financeAmount(reviewExp.amount,reviewExp.currency)}`:''} footer={<>
      <button type="button" className="button" onClick={()=>{setReviewExp(null);setFormErr('');}}>{canDecideReviewExp?'Cancel':'Close'}</button>
      {needsManager(reviewExp)&&<span>Awaiting manager review</span>}
      {canDecideReviewExp&&<>
        <button type="button" className="button danger" disabled={busy} onClick={()=>void decideExpense('Rejected')}>Reject</button>
        <button type="button" className="button" disabled={busy} onClick={()=>void decideExpense('Returned')}><RotateCcw size={13}/>Return</button>
        {mode==='manager'
          ?<button type="button" className="button primary" disabled={busy} onClick={()=>void decideExpense('Approved')}>Approve</button>
          :<>
            {payrollOn&&reviewExp?.status!=='Approved'&&<button type="button" className="button primary" disabled={busy} onClick={()=>void decideExpense('Approved','payroll')}>Approve for Payroll</button>}
            <button type="button" className="button" disabled={busy||!payoutRef.trim()} onClick={()=>void decideExpense('Paid','off_cycle')}>Mark Paid Off-Cycle</button>
          </>}
      </>}
    </>}>
      {reviewExp&&<div className="stack" style={{gap:12}}>
        {formErr&&<div className="alert error" role="alert">{formErr}</div>}
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap',padding:'10px 12px',borderRadius:8,background:'var(--surface-2)',border:'1px solid var(--line)'}}>
          <div>
            <div style={{fontSize:13,fontWeight:600}}>{reviewExp.title||reviewExp.merchant}</div>
            <div className="muted" style={{fontSize:12}}>{fullDate(reviewExp.claim_date)} · {reviewExp.description}</div>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
            <Pill tone={reviewExp.payout_mode==='off_cycle'?'info':'neutral'}>{reviewExp.payout_mode==='off_cycle'?'Off-Cycle Bank':'Monthly Payroll'}</Pill>
            <Pill tone={expenseTone(reviewExp.status)}>{reviewExp.status}</Pill>
            <strong className="mono" style={{fontSize:16,fontVariantNumeric:'tabular-nums'}}>{financeAmount(reviewExp.amount,reviewExp.currency)}</strong>
            {reviewExp.hasReceipt&&<button type="button" className="button sm" onClick={()=>void downloadReceipt(reviewExp.id)}><Download size={12}/>Main Receipt</button>}
          </div>
        </div>

        <div className="table-scroll" style={{border:'1px solid var(--line)',borderRadius:8}}>
          <table>
            <thead>
              <tr><th>Date</th><th>Category</th><th>Merchant &amp; Description</th><th style={{textAlign:'right'}}>Amount</th><th>Receipt</th></tr>
            </thead>
            <tbody>
              {(reviewExp.items&&reviewExp.items.length>0?reviewExp.items:[{
                id:'single',item_date:reviewExp.claim_date,category:reviewExp.category,merchant:reviewExp.merchant,
                amount:reviewExp.amount,description:reviewExp.description,receipt_name:reviewExp.receipt_name,hasReceipt:false,
              }]).map(it=>(
                <tr key={it.id}>
                  <td className="mono">{fullDate(it.item_date)}</td>
                  <td><strong>{it.category}</strong></td>
                  <td style={{whiteSpace:'normal'}}><strong>{it.merchant}</strong><small className="muted" style={{display:'block'}}>{it.description}</small></td>
                  <td className="mono" style={{textAlign:'right',fontVariantNumeric:'tabular-nums'}}><strong>{financeAmount(it.amount,reviewExp.currency)}</strong></td>
                  <td>
                    {it.hasReceipt
                      ?<button type="button" className="button sm" onClick={()=>void downloadItemReceipt(reviewExp.id,it.id)}><Download size={12}/>Receipt</button>
                      :<span className="muted" style={{fontSize:11.5}}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {(reviewExp.manager_note||reviewExp.finance_note||reviewExp.payout_reference)&&<div className="info-strip">
          <span>
            {reviewExp.manager_note?<><strong>Manager note:</strong> {reviewExp.manager_note}</>:null}
            {reviewExp.manager_note&&reviewExp.finance_note?' · ':''}
            {reviewExp.finance_note?<><strong>Finance note:</strong> {reviewExp.finance_note}</>:null}
            {reviewExp.payout_reference?<> · <strong>Payout Ref / UTR:</strong> <span className="mono">{reviewExp.payout_reference}</span></>:null}
          </span>
        </div>}

        {canDecideReviewExp&&<div className="stack" style={{gap:10}}>
          {mode==='admin'&&<label style={{marginBottom:0}}>Payment reference required to mark paid
            <input value={payoutRef} onChange={e=>setPayoutRef(e.target.value)} maxLength={120} placeholder="e.g. NEFT260412994812"/>
          </label>}
          <label style={{marginBottom:0}}>Decision note
            <textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={300} placeholder="Approved as per company travel & reimbursement policy"/>
          </label>
        </div>}
      </div>}
    </Dialog>

    <Dialog open={!!reviewLoan} onClose={()=>{setReviewLoan(null);setFormErr('');}} title={canDecideReviewLoan?'Manage Employee Advance / Loan':'Advance / Loan Details'} sub={reviewLoan?`${reviewLoan.display_name||''} · ${reviewLoan.loan_type} · ${financeAmount(reviewLoan.principal_amount)} (${reviewLoan.total_installments} EMIs)`:''} footer={<>
      <button type="button" className="button" onClick={()=>{setReviewLoan(null);setFormErr('');}}>{canDecideReviewLoan?'Cancel':'Close'}</button>
      {mode==='manager'&&reviewLoan?.status==='Pending'&&<>
        <button type="button" className="button danger" disabled={busy} onClick={()=>void decideLoan('Rejected')}>Reject</button>
        <button type="button" className="button primary" disabled={busy} onClick={()=>void decideLoan('Manager Approved')}>Approve (→ HR)</button>
      </>}
      {needsManager(reviewLoan)&&<span>Awaiting manager review</span>}
      {mode==='admin'&&canDecideReviewLoan&&(reviewLoan?.status==='Pending'||reviewLoan?.status==='Manager Approved')&&<>
        <button type="button" className="button danger" disabled={busy} onClick={()=>void decideLoan('Rejected')}>Reject</button>
        <button type="button" className="button" disabled={busy} onClick={()=>void decideLoan('HR Approved')}>HR Approve (→ Finance)</button>
      </>}
      {mode==='admin'&&reviewLoan?.status==='HR Approved'&&<>
        <button type="button" className="button danger" disabled={busy} onClick={()=>void decideLoan('Rejected')}>Reject</button>
        <button type="button" className="button primary" disabled={busy} onClick={()=>void decideLoan('Active')}>{payrollOn?'Activate & Start EMI':'Activate loan'}</button>
      </>}
      {mode==='admin'&&reviewLoan?.status==='Active'&&<>
        <button type="button" className="button" disabled={busy} onClick={()=>void decideLoan('Paused')}><PauseCircle size={13}/>Pause EMI</button>
        <button type="button" className="button primary" disabled={busy} onClick={()=>void decideLoan('Closed')}>Foreclose / Close</button>
      </>}
      {mode==='admin'&&reviewLoan?.status==='Paused'&&<>
        <button type="button" className="button primary" disabled={busy} onClick={()=>void decideLoan('Active')}><PlayCircle size={13}/>Resume EMI</button>
        <button type="button" className="button" disabled={busy} onClick={()=>void decideLoan('Closed')}>Foreclose / Close</button>
      </>}
    </>}>
      {reviewLoan&&<div className="stack" style={{gap:10}}>
        {formErr&&<div className="alert error" role="alert">{formErr}</div>}
        {reviewLoan.eligibility?.capWarning&&<div className="alert warn" role="alert">
          <AlertTriangle size={14} style={{marginRight:6,verticalAlign:'-2px'}}/>
          {reviewLoan.eligibility.capWarning}
        </div>}
        <div className="info-strip">
          <span>
            <strong>Status:</strong> {reviewLoan.status} · <strong>EMI:</strong> <span className="mono">{financeAmount(reviewLoan.emi_amount)}</span>/mo · <strong>Remaining:</strong> <span className="mono">{financeAmount(reviewLoan.remaining_balance)}</span>
            {reviewLoan.eligibility?.monthlyGross?<> · <strong>Monthly Gross:</strong> <span className="mono">{financeAmount(reviewLoan.eligibility.monthlyGross)}</span></>:null}
          </span>
        </div>
        {reviewLoan.decision_note&&<div className="note" style={{margin:0}}><strong>Latest note:</strong> {reviewLoan.decision_note}</div>}
        {canDecideReviewLoan&&<label style={{marginBottom:0}}>Approval / payroll note
          <textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={300} placeholder="Endorsed / approved for payroll EMI recovery"/>
        </label>}
      </div>}
    </Dialog>
  </>;
}
