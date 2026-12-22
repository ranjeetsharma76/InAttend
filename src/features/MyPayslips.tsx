import {Archive,Building2,CalendarDays,Download,Eye,EyeOff,FileDown,FileText,IndianRupee,Landmark,Printer,Receipt,ShieldCheck,Wallet} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {PayslipModal,type PayslipDocument} from '../components/PayslipModal';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {csvSafeCell,fmtMoney,periodLabel,triggerFileDownload} from '../lib/money';
import {buildPayslipPdfBytes,downloadPayslipPdf,downloadRevisionLetterPdf,type RevisionLetterPayload} from '../lib/payslipPdf';
import {fullDate,shortDate} from '../lib/time';
import {useApp} from '../lib/context';
import {buildZipBlob,triggerBlobDownload} from '../lib/zipBuilder';
import {MyTaxDeclarationsPanel} from './MyTaxDeclarations';

type SelfPayslipItem={
  id:string;period:string;payDate:string|null;publishedAt:string|null;currency:string;
  calendarDays:number;payableDays:number;lopDays:number;
  grossEarnings:number;totalEarnings:number;totalDeductions:number;totalEmployerContrib:number;netPay:number;
};

type SelfPayslipsPayload={
  currency:string;
  fyStartMonth?:number;
  ytd:{fyLabel:string;monthsCount:number;totalEarnings:number;totalDeductions:number;netPay:number;employerContrib:number};
  payslips:SelfPayslipItem[];
};

type CompHistoryRow={
  id:string;
  effectiveFrom:string;
  effectiveTo:string|null;
  annualCtc:number;
  monthlyGross:number;
  status:string;
  revisionReason:string;
  hikePct?:number|null;
  revisionId?:string|null;
  letterDocId?:string|null;
};

type SelfCompensationPayload={
  configured:boolean;
  payrollMode?:string;
  current:{
    id:string;templateName:string;effectiveFrom:string;currency:string;annualCtc:number;monthlyGross:number;
    taxRegime:string;pfEnabled:boolean;esiEnabled:boolean;ptEnabled:boolean;
    bankName:string;bankAccountMasked:string;bankIfsc:string;panNumber:string;uanNumber:string;
    breakdown:{
      earnings:{code:string;name:string;monthlyAmount:number}[];
      deductions:{code:string;name:string;amount:number}[];
      employerContributions:{code:string;name:string;amount:number}[];
      totalDeductions:number;totalEmployerContrib:number;estimatedNetPay:number;
    };
  }|null;
  history:CompHistoryRow[];
};

function fyForPeriod(period:string,fyStartMonth=4):string{
  const [yStr,mStr]=period.split('-');
  const y=Number(yStr),m=Number(mStr);
  if(!y||!m)return period.slice(0,4);
  if(fyStartMonth<=1)return `FY ${y}`;
  const startY=m>=fyStartMonth?y:y-1;
  return `FY ${startY}–${String((startY+1)%100).padStart(2,'0')}`;
}

function currencySymbol(currency='INR'):string{
  return currency.toUpperCase()==='INR'?'₹':`${currency.toUpperCase()} `;
}

export function MyPayslipsPage(){
  const {companyBranding}=useApp();
  const [tab,setTab]=useState<'payslips'|'structure'|'tax'>('payslips');
  const [selectedFy,setSelectedFy]=useState('');
  const [masked,setMasked]=useState<boolean>(true);
  const slipsQuery=useData(()=>api<SelfPayslipsPayload>('/self/payslips'),[]);
  const compQuery=useData(()=>api<SelfCompensationPayload>('/self/compensation'),[]);

  const [doc,setDoc]=useState<PayslipDocument|null>(null);
  const [modalOpen,setModalOpen]=useState(false);
  const [modalLoading,setModalLoading]=useState(false);
  const [modalErr,setModalErr]=useState('');
  const [downloadingId,setDownloadingId]=useState<string|null>(null);
  const [zipBusy,setZipBusy]=useState(false);
  const [letterBusyId,setLetterBusyId]=useState<string|null>(null);
  const [actionErr,setActionErr]=useState('');

  const [form16,setForm16]=useState<{
    financialYear:string;assessmentYear:string;periodFrom:string;periodTo:string;currency:string;regime:string;monthsCovered:number;
    employer:{name:string;tanOrTaxId:string;address:string};
    employee:{employeeNumber:string;displayName:string;panNumber:string;uanNumber:string};
    partB:{grossSalary:number;exemptReimbursements:number;hraExemption:number;netSalary:number;standardDeduction:number;professionalTax:number;incomeChargeable:number;chapterVia:{sec80c:number;sec80d:number;homeLoan:number;nps:number;otherEx:number;total:number};totalTaxableIncome:number;estimatedAnnualTax:number;tdsDeductedToDate:number;balanceTaxPayable:number;pfEmployeeTotal:number};
    monthly:{period:string;gross:number;pf:number;pt:number;tds:number;netPay:number}[];
  }|null>(null);
  const [form16Open,setForm16Open]=useState(false);
  const [form16Busy,setForm16Busy]=useState(false);
  const [form16Err,setForm16Err]=useState('');

  function toggleMask(){
    setMasked(prev=>!prev);
  }

  async function openForm16(){
    setForm16Open(true);setForm16Busy(true);setForm16Err('');
    try{
      setForm16(null);
      const year=Number(activeFy.slice(3,7));
      const fy=year ? year+'-'+String(year+1).slice(-2) : '';
      setForm16(await api('/self/form16'+(fy?'?fy='+fy:'')));
    }catch(ex){setForm16Err((ex as Error).message)}
    finally{setForm16Busy(false)}
  }

  const fyStartMonth=slipsQuery.data?.fyStartMonth||4;
  const payslips=slipsQuery.data?.payslips||[];
  const fyOptions=useMemo(()=>{
    const set=new Set<string>();
    for(const p of payslips)set.add(fyForPeriod(p.period,fyStartMonth));
    return [...set].sort((a,b)=>b.localeCompare(a));
  },[payslips,fyStartMonth]);

  const activeFy=selectedFy&&fyOptions.includes(selectedFy)?selectedFy:(fyOptions[0]||'');

  const visibleSlips=useMemo(
    ()=>activeFy?payslips.filter(p=>fyForPeriod(p.period,fyStartMonth)===activeFy):payslips,
    [payslips,activeFy,fyStartMonth]
  );

  // Dynamically compute YTD metrics for the selected Financial Year so KPI cards and table always stay in sync
  const fyYtd=useMemo(()=>{
    if(!visibleSlips.length){
      return slipsQuery.data?.ytd||null;
    }
    return {
      fyLabel:activeFy||slipsQuery.data?.ytd?.fyLabel||'Current FY',
      monthsCount:visibleSlips.length,
      totalEarnings:visibleSlips.reduce((s,p)=>s+Number(p.totalEarnings||0),0),
      totalDeductions:visibleSlips.reduce((s,p)=>s+Number(p.totalDeductions||0),0),
      netPay:visibleSlips.reduce((s,p)=>s+Number(p.netPay||0),0),
      employerContrib:visibleSlips.reduce((s,p)=>s+Number(p.totalEmployerContrib||0),0),
    };
  },[visibleSlips,activeFy,slipsQuery.data?.ytd]);

  const latest=visibleSlips[0]||payslips[0];
  const cur=compQuery.data?.current;
  const currency=slipsQuery.data?.currency||cur?.currency||'INR';

  const displayMoney=(amount:number|string|null|undefined,curr=currency)=>{
    if(masked)return `${currencySymbol(curr)}••••••`;
    return fmtMoney(amount,curr);
  };

  async function viewPayslip(id:string){
    setModalOpen(true);setModalLoading(true);setModalErr('');setDoc(null);
    try{
      setDoc(await api<PayslipDocument>(`/self/payslips/${id}`));
    }catch(ex){
      setModalErr((ex as Error).message);
    }finally{
      setModalLoading(false);
    }
  }

  async function quickDownloadPdf(id:string){
    setActionErr('');setDownloadingId(id);
    try{
      const fullDoc=await api<PayslipDocument>(`/self/payslips/${id}`);
      await downloadPayslipPdf(fullDoc,companyBranding?.logoDataUrl);
    }catch(ex){
      setActionErr((ex as Error).message);
    }finally{
      setDownloadingId(null);
    }
  }

  async function downloadFyZip(){
    if(!visibleSlips.length||zipBusy)return;
    setActionErr('');setZipBusy(true);
    try{
      const entries:{name:string;data:Uint8Array}[]=[];
      for(const slip of visibleSlips){
        const fullDoc=await api<PayslipDocument>(`/self/payslips/${slip.id}`);
        const bytes=await buildPayslipPdfBytes(fullDoc,companyBranding?.logoDataUrl);
        entries.push({
          name:`Payslip-${fullDoc.employee.employeeNumber}-${fullDoc.period}.pdf`,
          data:bytes,
        });
      }
      const blob=buildZipBlob(entries);
      const safeFy=(activeFy||'all').replace(/[^a-zA-Z0-9_-]+/g,'-');
      triggerBlobDownload(blob,`InAttend-Payslips-${safeFy}.zip`);
    }catch(ex){
      setActionErr((ex as Error).message);
    }finally{
      setZipBusy(false);
    }
  }

  async function downloadRevisionLetter(row:CompHistoryRow){
    const targetId=row.revisionId||row.id;
    setActionErr('');setLetterBusyId(row.id);
    try{
      const payload=await api<RevisionLetterPayload>(`/self/compensation/letter/${targetId}`);
      await downloadRevisionLetterPdf(payload,companyBranding?.logoDataUrl);
    }catch(ex){
      setActionErr((ex as Error).message);
    }finally{
      setLetterBusyId(null);
    }
  }

  function exportAnnualCsv(){
    if(!visibleSlips.length)return;
    const headers=['Period','Month','Pay Date','Calendar Days','Payable Days','LOP Days','Total Earnings','Total Deductions','Employer PF/ESI','Net Take-Home'];
    const lines=[
      headers.map(csvSafeCell).join(','),
      ...visibleSlips.map(s=>[
        s.period,periodLabel(s.period),s.payDate||'',s.calendarDays,s.payableDays,s.lopDays,
        s.totalEarnings,s.totalDeductions,s.totalEmployerContrib,s.netPay,
      ].map(csvSafeCell).join(',')),
    ];
    const safeFy=(activeFy||'all').replace(/[^a-zA-Z0-9_-]+/g,'-');
    triggerFileDownload(lines.join('\r\n'),`my-payslips-${safeFy}.csv`,'text/csv;charset=utf-8');
  }

  return <>
    <PageHeader
      title="My payslips & compensation"
      tag="Payroll"
      sub="View and download monthly PDF pay statements, inspect financial-year statutory deductions, and track effective-dated salary revisions."
      actions={<div className="inline-actions">
        <button
          type="button"
          className="button"
          onClick={toggleMask}
          aria-pressed={masked}
          title={masked?'Show compensation figures':'Mask compensation figures for privacy'}
        >
          {masked?<Eye size={14}/>:<EyeOff size={14}/>}
          {masked?'Show amounts':'Hide amounts'}
        </button>
        <button type="button" className="button" disabled={!activeFy||slipsQuery.loading||form16Busy} onClick={()=>void openForm16()}><FileText size={14}/>Form 16 (Part B)</button>
        {visibleSlips.length>0&&<button type="button" className="button" onClick={exportAnnualCsv}><Download size={14}/>Export CSV</button>}
      </div>}
    />

    {actionErr&&<div className="alert error" role="alert">{actionErr}</div>}

    <Kpis items={[
      {label:'Latest net pay',value:latest?displayMoney(latest.netPay,currency):'—',sub:latest?`${periodLabel(latest.period)} · ${latest.payableDays}/${latest.calendarDays} d`:'No published slip yet',tone:'ok',icon:Wallet},
      {label:fyYtd?`YTD gross (${fyYtd.fyLabel})`:'YTD gross earnings',value:fyYtd?displayMoney(fyYtd.totalEarnings,currency):'—',sub:fyYtd?`${fyYtd.monthsCount} pay period(s)`:'Current financial year',tone:'info',icon:IndianRupee},
      {label:'YTD statutory & tax',value:fyYtd?displayMoney(fyYtd.totalDeductions,currency):'—',sub:fyYtd?`Excl. employer PF/ESI: ${displayMoney(fyYtd.employerContrib,currency)}`:'PF, PT, TDS & recoveries',tone:'accent',icon:Landmark},
      {label:'Current annual CTC',value:cur?displayMoney(cur.annualCtc,cur.currency):'—',sub:cur?`${displayMoney(cur.monthlyGross,cur.currency)}/mo gross · ${cur.taxRegime==='old'?'Old':'New'} tax`:'Awaiting HR assignment',tone:'neutral',icon:ShieldCheck},
    ]}/>

    <div style={{marginBottom:14}}>
      <Tabs
        label="My payslips sections"
        value={tab}
        onChange={v=>setTab(v as typeof tab)}
        items={[
          {id:'payslips',label:`Published Payslips (${payslips.length})`},
          {id:'structure',label:'My Salary Structure & Revisions'},
          {id:'tax',label:'Tax Declarations & Regime'},
        ]}
      />
    </div>

    {tab==='payslips'&&<Panel
      title="Monthly pay statements"
      sub="Only HR-published payslips appear here. Download any month as a PDF directly or bundle the selected financial year into a ZIP archive."
      actions={visibleSlips.length>0&&<button type="button" className="button sm" disabled={zipBusy} onClick={()=>void downloadFyZip()}>
        <Archive size={13}/>{zipBusy?'Packaging ZIP…':`Download ${activeFy||'FY'} ZIP`}
      </button>}
    >
      <div className="toolbar">
        {fyOptions.length>0&&<label className="roster-filter-select">
          <CalendarDays size={13}/>
          <select value={activeFy} onChange={e=>setSelectedFy(e.target.value)} aria-label="Select financial year">
            {fyOptions.map(fy=><option key={fy} value={fy}>{fy}</option>)}
          </select>
        </label>}
        <span className="count">{visibleSlips.length} statement(s){activeFy?` in ${activeFy}`:''}</span>
      </div>
      {slipsQuery.loading?<Loading/>:slipsQuery.error?<ErrorState error={slipsQuery.error} retry={slipsQuery.reload}/>:visibleSlips.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Receipt size={18}/></div>
          <h3>No published payslips yet</h3>
          <p>Once HR publishes a monthly pay run, your official pay statement will be available here for viewing and 1-click PDF download.</p>
        </div>:
        <DataGrid
          label="My published payslips"
          rows={visibleSlips}
          rowKey={s=>s.id}
          empty="No payslips found."
          columns={[
            {id:'period',label:'Pay period',render:s=><><strong>{periodLabel(s.period)}</strong><small className="mono">{s.period}</small></>},
            {id:'payDate',label:'Pay date',render:s=><span className="mono">{s.payDate?fullDate(s.payDate):'—'}</span>},
            {id:'days',label:'Payable days',render:s=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{s.payableDays} / {s.calendarDays}{s.lopDays?` (${s.lopDays} LOP)`:''}</span>},
            {id:'gross',label:'Total earnings',render:s=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(s.totalEarnings,s.currency)}</span>},
            {id:'ded',label:'Deductions',render:s=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(s.totalDeductions,s.currency)}</span>},
            {id:'net',label:'Net take-home',render:s=><strong className="mono tone-ok" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(s.netPay,s.currency)}</strong>},
            {id:'act',label:'Actions',render:s=><div className="inline-actions">
              <button type="button" className="button sm primary" onClick={()=>void viewPayslip(s.id)}><Eye size={13}/>View</button>
              <button
                type="button"
                className="button sm"
                disabled={downloadingId===s.id}
                onClick={()=>void quickDownloadPdf(s.id)}
                title={`Download ${periodLabel(s.period)} PDF`}
                aria-label={`Download ${periodLabel(s.period)} PDF`}
              >
                <FileDown size={13}/>{downloadingId===s.id?'…':'PDF'}
              </button>
            </div>},
          ]}
        />}
    </Panel>}

    {tab==='structure'&&<div className="stack">
      {compQuery.loading?<Panel><Loading/></Panel>:compQuery.error?<Panel><ErrorState error={compQuery.error} retry={compQuery.reload}/></Panel>:!cur?
        <Panel><div className="empty-state"><div className="empty-state-icon"><Wallet size={18}/></div><h3>Salary structure not configured yet</h3><p>HR has not assigned an active compensation structure to your profile yet.</p></div></Panel>:
        <>
          <div className="grid g-2">
            <Panel title="Active CTC breakdown" sub={`${cur.templateName} · Effective ${fullDate(cur.effectiveFrom)}`}>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Earning component</th><th className="num">Monthly</th><th className="num">Annual</th></tr></thead>
                  <tbody>
                    {cur.breakdown.earnings.map(e=><tr key={e.code}>
                      <td>{e.name}</td>
                      <td className="num mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(e.monthlyAmount,cur.currency)}</td>
                      <td className="num mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(e.monthlyAmount*12,cur.currency)}</td>
                    </tr>)}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>Monthly Gross Salary</th>
                      <th className="num mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(cur.monthlyGross,cur.currency)}</th>
                      <th className="num mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(cur.monthlyGross*12,cur.currency)}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Panel>

            <Panel title="Statutory deductions & bank profile" sub={`Tax regime: ${cur.taxRegime==='old'?'Old Regime':'New Regime'}`}>
              <div className="panel-body">
                <div className="salary-preview-block" style={{borderTop:0,paddingTop:0}}>
                  <h5>Estimated monthly deductions ({displayMoney(cur.breakdown.totalDeductions,cur.currency)}/mo)</h5>
                  {cur.breakdown.deductions.length===0?<p className="muted" style={{margin:0,fontSize:12}}>None configured.</p>:
                    <ul>{cur.breakdown.deductions.map(d=><li key={d.code}><span>{d.name}</span><strong className="mono tone-warn" style={{fontVariantNumeric:'tabular-nums'}}>−{displayMoney(d.amount,cur.currency)}</strong></li>)}</ul>}
                </div>
                {cur.breakdown.employerContributions.length>0&&<div className="salary-preview-block">
                  <h5>Employer contributions (part of CTC)</h5>
                  <ul>{cur.breakdown.employerContributions.map(c=><li key={c.code}><span>{c.name}</span><strong className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(c.amount,cur.currency)}</strong></li>)}</ul>
                </div>}
                <div className="salary-preview-block">
                  <h5><Building2 size={12} style={{verticalAlign:'-2px',marginRight:4}}/>Payout &amp; compliance profile</h5>
                  <ul>
                    <li><span>Bank</span><strong>{cur.bankName}</strong></li>
                    <li><span>Account number</span><strong className="mono">{cur.bankAccountMasked}</strong></li>
                    <li><span>IFSC</span><strong className="mono">{cur.bankIfsc}</strong></li>
                    <li><span>PAN</span><strong className="mono">{cur.panNumber}</strong></li>
                    <li><span>UAN (PF)</span><strong className="mono">{cur.uanNumber}</strong></li>
                  </ul>
                </div>
              </div>
            </Panel>
          </div>

          <Panel
            title="Compensation revision history"
            sub="Effective-dated record of your CTC structure, hikes, and official revision letters."
          >
            <DataGrid
              label="Compensation history"
              rows={compQuery.data?.history||[]}
              rowKey={h=>h.id}
              empty="No compensation history recorded."
              columns={[
                {id:'eff',label:'Effective period',render:h=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{fullDate(h.effectiveFrom)} → {h.effectiveTo?fullDate(h.effectiveTo):'Present'}</span>},
                {id:'hike',label:'% Hike',render:h=>h.hikePct!=null&&h.hikePct!==0
                  ?<Pill tone={h.hikePct>0?'ok':'warn'}>{h.hikePct>0?`+${h.hikePct.toFixed(1)}%`:`${h.hikePct.toFixed(1)}%`}</Pill>
                  :<span className="muted">—</span>},
                {id:'ctc',label:'Annual CTC',render:h=><strong className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(h.annualCtc,cur.currency)}</strong>},
                {id:'gross',label:'Monthly Gross',render:h=><span className="mono" style={{fontVariantNumeric:'tabular-nums'}}>{displayMoney(h.monthlyGross,cur.currency)}</span>},
                {id:'reason',label:'Reason / Note',render:h=>h.revisionReason},
                {id:'st',label:'Status',render:h=><Pill tone={h.status==='Active'?'ok':'neutral'}>{h.status}</Pill>},
                {id:'letter',label:'Letter',render:h=><button
                  type="button"
                  className="button sm"
                  disabled={letterBusyId===h.id}
                  onClick={()=>void downloadRevisionLetter(h)}
                >
                  <FileDown size={13}/>{letterBusyId===h.id?'Preparing…':'Download Letter'}
                </button>},
              ]}
            />
          </Panel>
        </>}
    </div>}

    {tab==='tax'&&<MyTaxDeclarationsPanel/>}

    <PayslipModal
      open={modalOpen}
      onClose={()=>setModalOpen(false)}
      doc={doc}
      loading={modalLoading}
      error={modalErr}
    />

    <Dialog wide open={form16Open} onClose={()=>setForm16Open(false)} title="Form 16 (Part B) · Annual Tax & TDS Summary" sub={form16?`FY ${form16.financialYear} · Assessment Year ${form16.assessmentYear}`:'Aggregated from published payslips and tax declarations'} footer={<>
      <button type="button" className="button" onClick={()=>setForm16Open(false)}>Close</button>
      {form16&&<button type="button" className="button primary" onClick={()=>window.print()}><Printer size={14}/>Print / Save PDF</button>}
    </>}>
      {form16Busy?<Loading rows={4}/>:form16Err?<ErrorState error={form16Err}/>:form16&&<div className="form16-summary" style={{background:'#ffffff',border:'1px solid #e2e8f0',borderRadius:10,padding:20,color:'#0f172a',fontSize:13}}>
        <div style={{display:'flex',justifyContent:'space-between',borderBottom:'2px solid #0D9488',paddingBottom:10,marginBottom:14}}>
          <div>
            <strong style={{fontSize:16}}>{form16.employer.name}</strong>
            <div style={{fontSize:12,color:'#475569'}}>TAN / Tax ID: <span className="mono">{form16.employer.tanOrTaxId}</span></div>
            {form16.employer.address&&<div style={{fontSize:11.5,color:'#64748b'}}>{form16.employer.address}</div>}
          </div>
          <div style={{textAlign:'right',fontSize:12}}>
            <div><strong>Form 16 — Part B Summary</strong></div>
            <div className="mono">FY {form16.financialYear} (AY {form16.assessmentYear})</div>
            <div>Regime: <strong>{form16.regime==='old'?'Old Regime':'New Regime'}</strong></div>
          </div>
        </div>
        <div className="sub-grid-2" style={{marginBottom:14,padding:10,background:'#f8fafc',borderRadius:8}}>
          <div><strong>{form16.employee.displayName}</strong> <span className="mono">({form16.employee.employeeNumber})</span></div>
          <div style={{textAlign:'right'}} className="mono">PAN: {form16.employee.panNumber} · UAN: {form16.employee.uanNumber}</div>
        </div>
        <table style={{width:'100%',borderCollapse:'collapse',marginBottom:16}}>
          <thead><tr style={{background:'#f1f5f9'}}><th style={{textAlign:'left',padding:'7px 10px'}}>Particulars (Part B — Annexure)</th><th style={{textAlign:'right',padding:'7px 10px'}}>Amount ({form16.currency})</th></tr></thead>
          <tbody>
            {[
              ['1. Gross Salary (Section 17(1))',form16.partB.grossSalary],
              ['Less: Exempt Reimbursements & HRA Exemption',-(form16.partB.exemptReimbursements+form16.partB.hraExemption)],
              ['2. Net Salary',form16.partB.netSalary],
              ['Less: Standard Deduction u/s 16(ia)',-form16.partB.standardDeduction],
              ['Professional tax paid (shown for reference only)',form16.partB.professionalTax],
              ['3. Income Chargeable under head Salaries',form16.partB.incomeChargeable],
              ['Less: Chapter VI-A Deductions (80C/80D/80CCD/24b)',-form16.partB.chapterVia.total],
              ['4. Total Taxable Income',form16.partB.totalTaxableIncome],
              ['5. Estimated Annual Tax Liability (incl. 4% Cess)',form16.partB.estimatedAnnualTax],
              ['6. Total TDS Deducted to Date',form16.partB.tdsDeductedToDate],
              ['7. Balance Tax Payable / (Refundable)',form16.partB.balanceTaxPayable],
            ].map(([lbl,val])=><tr key={String(lbl)} style={{borderTop:'1px solid #e2e8f0'}}>
              <td style={{padding:'6px 10px',fontWeight:String(lbl).startsWith('4.')||String(lbl).startsWith('5.')||String(lbl).startsWith('7.')?600:400}}>{lbl}</td>
              <td className="mono" style={{textAlign:'right',padding:'6px 10px',fontWeight:String(lbl).startsWith('4.')||String(lbl).startsWith('5.')||String(lbl).startsWith('7.')?700:400}}>{fmtMoney(Number(val),form16.currency)}</td>
            </tr>)}
          </tbody>
        </table>
        {form16.monthly.length>0&&<>
          <h4 style={{margin:'0 0 8px',fontSize:13}}>Month-wise Salary &amp; TDS Breakdown ({form16.monthsCovered} month(s))</h4>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Month</th><th className="num">Gross</th><th className="num">PF</th><th className="num">PT</th><th className="num">TDS</th><th className="num">Net Pay</th></tr></thead>
              <tbody>{form16.monthly.map(m=><tr key={m.period}><td className="mono">{m.period}</td><td className="num mono">{fmtMoney(m.gross,form16.currency)}</td><td className="num mono">{fmtMoney(m.pf,form16.currency)}</td><td className="num mono">{fmtMoney(m.pt,form16.currency)}</td><td className="num mono">{fmtMoney(m.tds,form16.currency)}</td><td className="num mono"><strong>{fmtMoney(m.netPay,form16.currency)}</strong></td></tr>)}</tbody>
            </table>
          </div>
        </>}
      </div>}
    </Dialog>
  </>;
}
