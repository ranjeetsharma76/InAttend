import {FileDown,Printer,X} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {api} from '../../../api';
import {CompanyBrandMark} from '../../../components/brand/CompanyBrandMark';
import {InAttendLogo} from '../../../components/brand/InAttendLogo';
import type {PayslipDocument} from '../../../components/PayslipModal';
import {ErrorState,Loading,Pill} from '../../../components/ui';
import {useApp} from '../../../lib/context';
import {amountInWords,fmtMoney,periodLabel} from '../../../lib/money';
import {downloadPayslipPdf} from '../../../lib/payslipPdf';
import {fullDate} from '../../../lib/time';

export interface PayslipPreviewTarget{
  id:string;
  payroll_run_id?:string;
  period:string;
  status:string;
}

export function PayslipPreviewModal({
  target,
  onClose,
}:{
  target:PayslipPreviewTarget|null;
  onClose:()=>void;
}){
  const {companyBranding}=useApp();
  const dlgRef=useRef<HTMLDialogElement>(null);
  const [doc,setDoc]=useState<PayslipDocument|null>(null);
  const [loading,setLoading]=useState(false);
  const [err,setErr]=useState('');
  const [pdfBusy,setPdfBusy]=useState(false);

  useEffect(()=>{
    const dlg=dlgRef.current;
    if(!dlg)return;
    if(target&&!dlg.open)dlg.showModal();
    if(!target&&dlg.open)dlg.close();
  },[target]);

  useEffect(()=>{
    if(!target){setDoc(null);setErr('');return;}
    if(!target.payroll_run_id){setErr('Payroll run reference is unavailable for this payslip.');return;}
    let alive=true;
    setLoading(true);setErr('');setDoc(null);
    api<PayslipDocument>(`/payroll-runs/${target.payroll_run_id}/payslips/${target.id}`)
      .then(res=>{if(alive)setDoc(res)})
      .catch(e=>{if(alive)setErr((e as Error).message||'Unable to load payslip.')})
      .finally(()=>{if(alive)setLoading(false)});
    return()=>{alive=false};
  },[target?.id,target?.payroll_run_id]);

  async function handlePdf(){
    if(!doc||pdfBusy)return;
    setPdfBusy(true);
    try{await downloadPayslipPdf(doc,companyBranding?.logoDataUrl)}finally{setPdfBusy(false)}
  }

  return <dialog
    ref={dlgRef}
    className="dlg dlg-wide emp360-teal e360-payslip-dlg"
    onClose={onClose}
    onCancel={e=>{e.preventDefault();onClose()}}
    aria-label="A4 Payslip preview"
  >
    {target&&<>
      <header className="dlg-head">
        <div>
          <h3>{doc?`Payslip · ${periodLabel(doc.period)}`:`Payslip · ${periodLabel(target.period)}`}</h3>
          <p className="muted" style={{margin:'2px 0 0',fontSize:12}}>
            {doc?`${doc.employee.displayName} (${doc.employee.employeeNumber}) · ${doc.company.name}`:'Loading A4 pay statement…'}
          </p>
        </div>
        <div className="inline-actions">
          {doc&&<button type="button" className="button sm" onClick={()=>window.print()}>
            <Printer size={13}/>Print / Save PDF
          </button>}
          {doc&&<button type="button" className="button sm primary" disabled={pdfBusy} onClick={()=>void handlePdf()}>
            <FileDown size={13}/>{pdfBusy?'Exporting…':'Download PDF'}
          </button>}
          <button type="button" className="button ghost sm" onClick={onClose} aria-label="Close payslip preview">
            <X size={16}/>
          </button>
        </div>
      </header>

      <div className="dlg-body e360-payslip-body">
        {loading?<Loading rows={4}/>:err?<ErrorState error={err}/>:doc&&<article className="payslip-sheet e360-a4-payslip">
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
                  {doc.company.taxId&&<span>Tax ID: {doc.company.taxId}</span>}
                </div>
              </div>
            </div>
            <div className="payslip-period-box">
              <span className="payslip-kicker">Pay statement</span>
              <strong>{periodLabel(doc.period)}</strong>
              <div className="payslip-period-sub">
                <Pill tone={doc.status==='Published'?'ok':'info'}>{doc.status}</Pill>
                {doc.payDate&&<span className="mono tabular-nums">Pay date: {fullDate(doc.payDate)}</span>}
              </div>
            </div>
          </div>

          <div className="payslip-emp-grid">
            <div><span>Employee name</span><strong>{doc.employee.displayName}</strong></div>
            <div><span>Employee code</span><strong className="mono">{doc.employee.employeeNumber}</strong></div>
            <div><span>Department</span><strong>{doc.employee.departmentName||'—'}</strong></div>
            <div><span>Designation</span><strong>{doc.employee.designationName||'—'}</strong></div>
            <div><span>Work location</span><strong>{doc.employee.siteName||'—'}</strong></div>
            <div><span>Date of joining</span><strong className="mono tabular-nums">{doc.employee.hireDate?fullDate(doc.employee.hireDate):'—'}</strong></div>
            <div><span>Bank &amp; account</span><strong>{doc.employee.bankName||'—'} · <span className="mono">{doc.employee.bankAccountMasked||'—'}</span></strong></div>
            <div><span>IFSC code</span><strong className="mono">{doc.employee.bankIfsc||'—'}</strong></div>
            <div><span>PAN</span><strong className="mono">{doc.employee.panNumber||'—'}</strong></div>
            <div><span>UAN / PF</span><strong className="mono">{doc.employee.uanNumber||'—'}</strong></div>
            <div><span>Tax regime</span><strong>{doc.employee.taxRegime==='old'?'Old Regime':'New Regime'}</strong></div>
            <div><span>Annual CTC</span><strong className="mono tabular-nums">{fmtMoney(doc.totals.annualCtc,doc.currency)}</strong></div>
          </div>

          <div className="payslip-att-strip">
            <div><small>Calendar days</small><strong className="mono tabular-nums">{doc.attendance.calendarDays}</strong></div>
            <div><small>Payable days</small><strong className="mono tabular-nums tone-ok">{doc.attendance.payableDays}</strong></div>
            <div><small>LOP days</small><strong className={`mono tabular-nums ${doc.attendance.lopDays?'tone-warn':''}`}>{doc.attendance.lopDays}</strong></div>
            <div><small>Approved OT</small><strong className="mono tabular-nums">{(doc.attendance.overtimeMinutes/60).toFixed(1)} h</strong></div>
            <div><small>Arrears</small><strong className="mono tabular-nums">{doc.attendance.arrearsDays} d</strong></div>
            <div><small>Encashment</small><strong className="mono tabular-nums">{doc.attendance.encashmentDays} d</strong></div>
          </div>

          <div className="payslip-ledgers">
            <div className="payslip-ledger-col">
              <h4>Earnings</h4>
              <table>
                <thead><tr><th>Component</th><th className="num">Monthly</th><th className="num">Earned</th></tr></thead>
                <tbody>
                  {doc.earnings.map((e,i)=><tr key={`${e.code}-${i}`}>
                    <td>{e.name}</td>
                    <td className="num mono tabular-nums muted">{e.fixedAmount?fmtMoney(e.fixedAmount,doc.currency):'—'}</td>
                    <td className="num mono tabular-nums">{fmtMoney(e.amount,doc.currency)}</td>
                  </tr>)}
                </tbody>
                <tfoot>
                  <tr><th colSpan={2}>Total Earnings (A)</th><th className="num mono tabular-nums">{fmtMoney(doc.totals.totalEarnings,doc.currency)}</th></tr>
                </tfoot>
              </table>
            </div>

            <div className="payslip-ledger-col">
              <h4>Deductions (Statutory &amp; Taxes)</h4>
              <table>
                <thead><tr><th>Component</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {doc.deductions.length===0?<tr><td colSpan={2} className="muted">No deductions for this period.</td></tr>:
                    doc.deductions.map((d,i)=><tr key={`${d.code}-${i}`}>
                      <td>{d.name}{d.statutory?<small className="muted"> · Statutory</small>:null}</td>
                      <td className="num mono tabular-nums">{fmtMoney(d.amount,doc.currency)}</td>
                    </tr>)}
                </tbody>
                <tfoot>
                  <tr><th>Total Deductions (B)</th><th className="num mono tabular-nums">{fmtMoney(doc.totals.totalDeductions,doc.currency)}</th></tr>
                </tfoot>
              </table>
            </div>
          </div>

          <div className="payslip-net-banner">
            <div>
              <span className="payslip-net-label">Net Take-Home Pay (A − B)</span>
              <p className="payslip-net-words">{amountInWords(doc.totals.netPay,doc.currency)}</p>
            </div>
            <strong className="payslip-net-figure mono tabular-nums">{fmtMoney(doc.totals.netPay,doc.currency)}</strong>
          </div>

          <div className="payslip-footer-grid">
            <div className="payslip-subbox">
              <h5>Employer contributions</h5>
              {!doc.employerContributions.length?<p className="muted" style={{margin:0,fontSize:12}}>None applicable.</p>:
                <ul className="payslip-mini-list">
                  {doc.employerContributions.map(c=><li key={c.code}><span>{c.name}</span><strong className="mono tabular-nums">{fmtMoney(c.amount,doc.currency)}</strong></li>)}
                  <li className="payslip-mini-total"><span>Total Employer Contribution</span><strong className="mono tabular-nums">{fmtMoney(doc.totals.totalEmployerContrib,doc.currency)}</strong></li>
                </ul>}
            </div>
            <div className="payslip-subbox">
              <h5>Year-to-date ({doc.ytd.fyLabel})</h5>
              <ul className="payslip-mini-list">
                <li><span>YTD Gross Earnings</span><strong className="mono tabular-nums">{fmtMoney(doc.ytd.totalEarnings,doc.currency)}</strong></li>
                <li><span>YTD Deductions</span><strong className="mono tabular-nums">{fmtMoney(doc.ytd.totalDeductions,doc.currency)}</strong></li>
                <li className="payslip-mini-total"><span>YTD Net Disbursed</span><strong className="mono tabular-nums">{fmtMoney(doc.ytd.netPay,doc.currency)}</strong></li>
              </ul>
            </div>
          </div>

          <p className="payslip-disclaimer">System-generated pay statement issued by {doc.company.name} · No physical signature required.</p>
        </article>}
      </div>
    </>}
  </dialog>;
}
