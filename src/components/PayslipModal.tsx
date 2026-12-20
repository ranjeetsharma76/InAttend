import {Download,FileDown,Printer} from 'lucide-react';
import {CompanyBrandMark} from './brand/CompanyBrandMark';
import {InAttendLogo} from './brand/InAttendLogo';
import {useState} from 'react';
import {Dialog,ErrorState,Loading,Pill} from './ui';
import {useApp} from '../lib/context';
import {amountInWords,fmtMoney,periodLabel,triggerFileDownload} from '../lib/money';
import {downloadPayslipPdf} from '../lib/payslipPdf';
import {shortDate} from '../lib/time';

export type PayslipDocument={
  id:string;
  period:string;
  status:string;
  payDate:string|null;
  publishedAt:string|null;
  currency:string;
  company:{
    name:string;
    legalCode:string;
    registrationNumber:string;
    taxId:string;
    address:string;
    contactEmail:string;
    contactPhone:string;
  };
  employee:{
    id:string;
    employeeNumber:string;
    displayName:string;
    email:string;
    hireDate:string|null;
    siteName:string;
    departmentName:string;
    designationName:string;
    bankName:string;
    bankAccountMasked:string;
    bankIfsc:string;
    panNumber:string;
    uanNumber:string;
    pfNumber:string;
    esiNumber:string;
    taxRegime:string;
  };
  attendance:{
    calendarDays:number;
    payableDays:number;
    lopDays:number;
    overtimeMinutes:number;
    arrearsDays:number;
    encashmentDays:number;
  };
  earnings:{code:string;name:string;fixedAmount?:number;amount:number}[];
  deductions:{code:string;name:string;amount:number;statutory?:boolean}[];
  employerContributions:{code:string;name:string;amount:number}[];
  totals:{
    annualCtc:number;
    monthlyCtc:number;
    grossEarnings:number;
    totalEarnings:number;
    totalDeductions:number;
    totalEmployerContrib:number;
    netPay:number;
  };
  adjustmentNote:string;
  ytd:{
    fyLabel:string;
    totalEarnings:number;
    totalDeductions:number;
    netPay:number;
    employerContrib:number;
  };
  taxBreakdown?:{
    fyLabel?:string;
    regime:'new'|'old';
    proofsApplied?:boolean;
    projectedAnnualIncome:number;
    standardDeduction:number;
    approvedDeductions:number|{total:number;sec80c?:number;sec80d?:number;hraAnnual?:number;homeLoanInterest?:number;nps80ccd?:number;otherExemptions?:number};
    taxableAnnualIncome:number;
    annualTaxLiability:number;
    ytdTdsPaid:number;
    remainingMonthsInFy:number;
    monthlyTdsDeducted:number;
  }|null;
  otBreakdown?:Array<{
    code:string;
    multiplier:number;
    minutes:number;
    hours:number;
    hourlyRate:number;
    amount:number;
    entryCount?:number;
  }>;
};

export function PayslipModal({
  open,
  onClose,
  doc,
  loading,
  error,
}:{
  open:boolean;
  onClose:()=>void;
  doc:PayslipDocument|null;
  loading?:boolean;
  error?:string;
}){
  const {companyBranding}=useApp();
  const [pdfBusy,setPdfBusy]=useState(false);

  async function handleDownloadPdf(){
    if(!doc||pdfBusy)return;
    setPdfBusy(true);
    try{
      await downloadPayslipPdf(doc,companyBranding?.logoDataUrl);
    }finally{
      setPdfBusy(false);
    }
  }

  function downloadJson(){
    if(!doc)return;
    triggerFileDownload(
      JSON.stringify(doc,null,2),
      `payslip-${doc.employee.employeeNumber}-${doc.period}.json`,
      'application/json'
    );
  }

  return <Dialog
    open={open}
    onClose={onClose}
    wide
    title={doc?`Payslip · ${periodLabel(doc.period)}`:'Payslip preview'}
    sub={doc?`${doc.employee.displayName} (${doc.employee.employeeNumber}) · ${doc.company.name}`:'Loading payslip document…'}
    footer={<>
      {doc&&<button type="button" className="button" onClick={downloadJson}><Download size={14}/>JSON</button>}
      {doc&&<button type="button" className="button" onClick={()=>window.print()}><Printer size={14}/>Print</button>}
      {doc&&<button type="button" className="button primary" disabled={pdfBusy} onClick={()=>void handleDownloadPdf()}><FileDown size={14}/>{pdfBusy?'Generating PDF…':'Download PDF'}</button>}
      <button type="button" className="button" onClick={onClose}>Close</button>
    </>}
  >
    {loading?<Loading/>:error?<ErrorState error={error}/>:!doc?<Loading/>:<div className="payslip-sheet">
      <div className="payslip-top">
        <div className={`payslip-brand${companyBranding?.logoDataUrl ? ' has-company-logo' : ''}`}>
          <div className={`payslip-brand-icon${companyBranding?.logoDataUrl ? ' has-company-logo' : ''}`}>
            {companyBranding?.logoDataUrl?(
              <CompanyBrandMark companyName={doc.company.name} logoDataUrl={companyBranding.logoDataUrl} variant="doc"/>
            ):(
              <><span className="brand-screen"><InAttendLogo variant="icon"/></span><span className="brand-print"><InAttendLogo variant="mono"/></span></>
            )}
          </div>
          <div>
            <h3 className={companyBranding?.logoDataUrl?'sr-only':undefined}>{doc.company.name}</h3>
            {doc.company.address&&<p>{doc.company.address}</p>}
            <div className="payslip-legal-meta">
              {doc.company.registrationNumber&&<span>CIN: {doc.company.registrationNumber}</span>}
              {doc.company.taxId&&<span>GSTIN / Tax ID: {doc.company.taxId}</span>}
            </div>
          </div>
        </div>
        <div className="payslip-period-box">
          <span className="payslip-kicker">Pay statement</span>
          <strong>{periodLabel(doc.period)}</strong>
          <div className="payslip-period-sub">
            <Pill tone={doc.status==='Published'?'ok':doc.status==='Approved'?'info':doc.status==='Hold'?'bad':'warn'}>{doc.status}</Pill>
            {doc.payDate&&<span className="mono">Pay date: {shortDate(doc.payDate)}</span>}
          </div>
        </div>
      </div>

      <div className="payslip-emp-grid">
        <div><span>Employee name</span><strong>{doc.employee.displayName}</strong></div>
        <div><span>Employee code</span><strong className="mono">{doc.employee.employeeNumber}</strong></div>
        <div><span>Department</span><strong>{doc.employee.departmentName}</strong></div>
        <div><span>Designation</span><strong>{doc.employee.designationName}</strong></div>
        <div><span>Work location</span><strong>{doc.employee.siteName}</strong></div>
        <div><span>Date of joining</span><strong className="mono">{doc.employee.hireDate?shortDate(doc.employee.hireDate):'—'}</strong></div>
        <div><span>Bank &amp; account</span><strong>{doc.employee.bankName} · <span className="mono">{doc.employee.bankAccountMasked}</span></strong></div>
        <div><span>IFSC code</span><strong className="mono">{doc.employee.bankIfsc}</strong></div>
        <div><span>PAN</span><strong className="mono">{doc.employee.panNumber}</strong></div>
        <div><span>UAN / PF</span><strong className="mono">{doc.employee.uanNumber||'—'}</strong></div>
        <div><span>Tax regime</span><strong>{doc.employee.taxRegime==='old'?'Old Regime':'New Regime'}</strong></div>
        <div><span>Annual CTC</span><strong className="mono">{fmtMoney(doc.totals.annualCtc,doc.currency)}</strong></div>
      </div>

      <div className="payslip-att-strip">
        <div><small>Calendar days</small><strong className="mono">{doc.attendance.calendarDays}</strong></div>
        <div><small>Payable days</small><strong className="mono tone-ok">{doc.attendance.payableDays}</strong></div>
        <div><small>LOP days</small><strong className={`mono ${doc.attendance.lopDays?'tone-warn':''}`}>{doc.attendance.lopDays}</strong></div>
        <div><small>Approved OT</small><strong className="mono">{(doc.attendance.overtimeMinutes/60).toFixed(1)} h</strong></div>
        <div><small>Arrears</small><strong className="mono">{doc.attendance.arrearsDays} d</strong></div>
        <div><small>Encashment</small><strong className="mono">{doc.attendance.encashmentDays} d</strong></div>
      </div>

      <div className="payslip-ledgers">
        <div className="payslip-ledger-col">
          <h4>Earnings</h4>
          <table>
            <thead><tr><th>Component</th><th className="num">Monthly</th><th className="num">Earned</th></tr></thead>
            <tbody>
              {doc.earnings.map((e,i)=><tr key={`${e.code}-${i}`}>
                <td>{e.name}</td>
                <td className="num mono muted">{e.fixedAmount?fmtMoney(e.fixedAmount,doc.currency):'—'}</td>
                <td className="num mono">{fmtMoney(e.amount,doc.currency)}</td>
              </tr>)}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={2}>Total Earnings (A)</th>
                <th className="num mono">{fmtMoney(doc.totals.totalEarnings,doc.currency)}</th>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="payslip-ledger-col">
          <h4>Deductions</h4>
          <table>
            <thead><tr><th>Component</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {doc.deductions.length===0?<tr><td colSpan={2} className="muted">No deductions for this period.</td></tr>:doc.deductions.map((d,i)=><tr key={`${d.code}-${i}`}>
                <td>{d.name}</td>
                <td className="num mono">{fmtMoney(d.amount,doc.currency)}</td>
              </tr>)}
            </tbody>
            <tfoot>
              <tr>
                <th>Total Deductions (B)</th>
                <th className="num mono">{fmtMoney(doc.totals.totalDeductions,doc.currency)}</th>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="payslip-net-banner">
        <div>
          <span className="payslip-net-label">Net Take-Home Pay (A − B)</span>
          <p className="payslip-net-words">{amountInWords(doc.totals.netPay,doc.currency)}</p>
        </div>
        <strong className="payslip-net-figure mono">{fmtMoney(doc.totals.netPay,doc.currency)}</strong>
      </div>

      {doc.adjustmentNote&&<div className="payslip-note"><strong>Adjustment note:</strong> {doc.adjustmentNote}</div>}

      <div className="payslip-footer-grid">
        <div className="payslip-subbox">
          <h5>Employer contributions (part of CTC)</h5>
          {doc.employerContributions.length===0?<p className="muted" style={{margin:0,fontSize:12}}>None applicable.</p>:
            <ul className="payslip-mini-list">
              {doc.employerContributions.map(c=><li key={c.code}><span>{c.name}</span><strong className="mono">{fmtMoney(c.amount,doc.currency)}</strong></li>)}
              <li className="payslip-mini-total"><span>Total Employer Contribution</span><strong className="mono">{fmtMoney(doc.totals.totalEmployerContrib,doc.currency)}</strong></li>
            </ul>}
        </div>
        <div className="payslip-subbox">
          <h5>Year-to-date summary ({doc.ytd.fyLabel})</h5>
          <ul className="payslip-mini-list">
            <li><span>YTD Gross Earnings</span><strong className="mono">{fmtMoney(doc.ytd.totalEarnings,doc.currency)}</strong></li>
            <li><span>YTD Deductions</span><strong className="mono">{fmtMoney(doc.ytd.totalDeductions,doc.currency)}</strong></li>
            <li className="payslip-mini-total"><span>YTD Net Disbursed</span><strong className="mono">{fmtMoney(doc.ytd.netPay,doc.currency)}</strong></li>
          </ul>
        </div>
        {doc.taxBreakdown&&<div className="payslip-subbox">
          <h5>Income tax (TDS) calculation · {doc.taxBreakdown.regime==='old'?'Old':'New'} Regime{doc.taxBreakdown.proofsApplied?' (Proofs Verified)':''}</h5>
          <ul className="payslip-mini-list">
            <li><span>Projected Annual Income</span><strong className="mono">{fmtMoney(doc.taxBreakdown.projectedAnnualIncome,doc.currency)}</strong></li>
            <li><span>Standard + Approved Deductions</span><strong className="mono">{fmtMoney((doc.taxBreakdown.standardDeduction||0)+(typeof doc.taxBreakdown.approvedDeductions==='number'?doc.taxBreakdown.approvedDeductions:Number(doc.taxBreakdown.approvedDeductions?.total||0)),doc.currency)}</strong></li>
            <li><span>Annual Tax / YTD TDS Paid</span><strong className="mono">{fmtMoney(doc.taxBreakdown.annualTaxLiability,doc.currency)} / {fmtMoney(doc.taxBreakdown.ytdTdsPaid,doc.currency)}</strong></li>
            <li className="payslip-mini-total"><span>Monthly TDS ({doc.taxBreakdown.remainingMonthsInFy} mo left)</span><strong className="mono">{fmtMoney(doc.taxBreakdown.monthlyTdsDeducted,doc.currency)}</strong></li>
          </ul>
        </div>}
        {doc.otBreakdown&&doc.otBreakdown.length>1&&<div className="payslip-subbox">
          <h5>Tiered overtime breakdown</h5>
          <ul className="payslip-mini-list">
            {doc.otBreakdown.map(t=><li key={t.code}><span>{t.hours} h @ {t.multiplier}×</span><strong className="mono">{fmtMoney(t.amount,doc.currency)}</strong></li>)}
          </ul>
        </div>}
      </div>

      <p className="payslip-disclaimer">This is a system-generated pay statement issued by {doc.company.name} and does not require a physical signature.</p>
    </div>}
  </Dialog>;
}
