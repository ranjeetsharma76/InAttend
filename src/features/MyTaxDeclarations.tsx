import {Calculator,CheckCircle2,FileText,Scale,ShieldCheck,Wallet} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,ErrorState,Kpis,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {fmtMoney} from '../lib/money';
import {dateTime} from '../lib/time';

type TaxComparison={
  annualGross:number;
  newRegime:{taxableIncome:number;standardDeduction:number;annualTax:number;monthlyTds:number};
  oldRegime:{taxableIncome:number;totalDeductions:number;annualTax:number;monthlyTds:number};
  recommended:'new'|'old';
  savings:number;
};
type TaxDecl={
  id:string;financial_year:string;regime:'new'|'old';
  sec_80c:number;sec_80d:number;hra_annual:number;home_loan_interest:number;nps_80ccd:number;other_exemptions:number;
  proof_reference:string|null;status:string;review_note:string|null;submitted_at:string;reviewed_at:string|null;
};
type TaxPayload={annualGross:number;currency:string;currentRegime:'new'|'old';comparison:TaxComparison;declarations:TaxDecl[]};

function estimateLocal(annualGross:number,f:{sec80c:number;sec80d:number;hraAnnual:number;homeLoanInterest:number;nps80ccd:number;otherExemptions:number}){
  const gross=Math.max(0,annualGross);
  const newTaxable=Math.max(0,gross-Math.min(75000,gross));
  let newBase=0;
  if(newTaxable>1200000){
    const slabs:readonly [number,number][]=[[400000,0],[800000,0.05],[1200000,0.10],[1600000,0.15],[2000000,0.20],[2400000,0.25],[Infinity,0.30]];
    let prev=0;
    for(const [cap,rate] of slabs){if(newTaxable>prev){newBase+=(Math.min(newTaxable,cap)-prev)*rate;prev=cap}}
  }
  const newTax=Math.round(newBase*1.04);
  const oldDed=Math.min(50000,gross)+Math.min(150000,Math.max(0,f.sec80c))+Math.min(100000,Math.max(0,f.sec80d))+Math.max(0,f.hraAnnual)+Math.min(200000,Math.max(0,f.homeLoanInterest))+Math.min(50000,Math.max(0,f.nps80ccd))+Math.max(0,f.otherExemptions);
  const oldTaxable=Math.max(0,gross-oldDed);
  let oldBase=0;
  if(oldTaxable>500000){
    const slabs:readonly [number,number][]=[[250000,0],[500000,0.05],[1000000,0.20],[Infinity,0.30]];
    let prev=0;
    for(const [cap,rate] of slabs){if(oldTaxable>prev){oldBase+=(Math.min(oldTaxable,cap)-prev)*rate;prev=cap}}
  }
  const oldTax=Math.round(oldBase*1.04);
  return {newTax,oldTax,newTaxable,oldTaxable,oldDed,recommended:newTax<=oldTax?'new':'old',savings:Math.abs(newTax-oldTax)};
}

function shortFY(value:string){
  const fy=value.trim().replace(/^FY /,'');
  const start=Number(fy.slice(0,4));
  return fy===start+'-'+(start+1)?start+'-'+fy.slice(-2):fy;
}

function defaultFY(){
  const d=new Date(),y=d.getMonth()>=3?d.getFullYear():d.getFullYear()-1;
  return `${y}-${String((y+1)%100).padStart(2,'0')}`;
}

export function MyTaxDeclarationsPanel(){
  const res=useData(()=>api<TaxPayload>('/self/tax-declarations'),[]);
  const [fy,setFy]=useState(defaultFY);
  const latest=res.data?.declarations.find(d=>shortFY(d.financial_year)===shortFY(fy));
  const [regime,setRegime]=useState<'new'|'old'>('new');
  const [sec80c,setSec80c]=useState('0');
  const [sec80d,setSec80d]=useState('0');
  const [hra,setHra]=useState('0');
  const [homeLoan,setHomeLoan]=useState('0');
  const [nps,setNps]=useState('0');
  const [other,setOther]=useState('0');
  const [proofRef,setProofRef]=useState('');
  useEffect(()=>{
    setRegime(latest?.regime||res.data?.currentRegime||'new');
    setSec80c(String(latest?.sec_80c??0));
    setSec80d(String(latest?.sec_80d??0));
    setHra(String(latest?.hra_annual??0));
    setHomeLoan(String(latest?.home_loan_interest??0));
    setNps(String(latest?.nps_80ccd??0));
    setOther(String(latest?.other_exemptions??0));
    setProofRef(latest?.proof_reference||'');
  },[fy,latest,res.data?.currentRegime]);
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  const cur=res.data?.currency||'INR';
  const gross=res.data?.annualGross||0;
  const est=useMemo(()=>estimateLocal(gross,{
    sec80c:Number(sec80c)||0,
    sec80d:Number(sec80d)||0,
    hraAnnual:Number(hra)||0,
    homeLoanInterest:Number(homeLoan)||0,
    nps80ccd:Number(nps)||0,
    otherExemptions:Number(other)||0
  }),[gross,sec80c,sec80d,hra,homeLoan,nps,other]);

  async function submit(e:FormEvent){
    e.preventDefault();
    setBusy(true);setErr('');setMsg('');
    try{
      await api('/self/tax-declarations',{
        method:'POST',
        body:JSON.stringify({
          financialYear:fy.trim(),
          regime,
          sec80c:Number(sec80c)||0,
          sec80d:Number(sec80d)||0,
          hraAnnual:Number(hra)||0,
          homeLoanInterest:Number(homeLoan)||0,
          nps80ccd:Number(nps)||0,
          otherExemptions:Number(other)||0,
          proofReference:proofRef.trim()||undefined
        })
      });
      setMsg(`Tax declaration for FY ${fy} submitted for HR/Payroll verification.`);
      await res.reload();
    }catch(x){setErr((x as Error).message)}
    finally{setBusy(false)}
  }

  if(res.loading)return <Panel><Loading rows={4}/></Panel>;
  if(res.error)return <Panel><ErrorState error={res.error} retry={res.reload}/></Panel>;

  return <div className="stack">
    {msg&&<div className="alert" role="status">{msg}</div>}
    {err&&<div className="alert error" role="alert">{err}</div>}

    <Kpis label="Tax regime comparison" items={[
      {label:'Annualized gross',value:fmtMoney(gross,cur),tone:'neutral',sub:'From active salary structure',icon:Wallet},
      {label:'New regime tax',value:fmtMoney(est.newTax,cur),tone:est.recommended==='new'?'ok':'info',sub:`≈ ${fmtMoney(Math.round(est.newTax/12),cur)}/mo TDS`,icon:Calculator},
      {label:'Old regime tax',value:fmtMoney(est.oldTax,cur),tone:est.recommended==='old'?'ok':'info',sub:`≈ ${fmtMoney(Math.round(est.oldTax/12),cur)}/mo TDS`,icon:Scale},
      {label:'Recommended',value:est.recommended==='new'?'New Regime':'Old Regime',tone:'accent',sub:est.savings?`Saves ${fmtMoney(est.savings,cur)}/yr`:'Same liability',icon:CheckCircle2},
      {label:'Latest status',value:latest?.status||'Not submitted',tone:latest?.status==='Approved'?'ok':latest?.status==='Rejected'?'bad':'warn',sub:latest?`FY ${latest.financial_year}`:'Submit below',icon:ShieldCheck}
    ]}/>

    <div className="grid g-2">
      <Panel title="Submit / update FY tax declaration" sub="Compare Old vs New tax regimes live and submit proof references for HR payroll verification.">
        <form className="panel-body" onSubmit={submit}>
          <div className="sub-grid-2">
            <label>Financial year<input value={fy} onChange={e=>setFy(e.target.value)} placeholder="2026-27" required/></label>
            <label>Chosen tax regime
              <select value={regime} onChange={e=>setRegime(e.target.value as 'new'|'old')}>
                <option value="new">New Tax Regime (Default — lower slabs, Rs 75k std ded)</option>
                <option value="old">Old Tax Regime (80C, 80D, HRA, Home Loan exemptions)</option>
              </select>
            </label>
          </div>
          <div className="sub-grid-2">
            <label>Section 80C (PF, ELSS, LIC — max 1.5L)<input type="number" min={0} max={500000} value={sec80c} onChange={e=>setSec80c(e.target.value)}/></label>
            <label>Section 80D (Medical insurance)<input type="number" min={0} max={200000} value={sec80d} onChange={e=>setSec80d(e.target.value)}/></label>
          </div>
          <div className="sub-grid-2">
            <label>Annual HRA exemption<input type="number" min={0} max={5000000} value={hra} onChange={e=>setHra(e.target.value)}/></label>
            <label>Home loan interest (Sec 24b — max 2L)<input type="number" min={0} max={500000} value={homeLoan} onChange={e=>setHomeLoan(e.target.value)}/></label>
          </div>
          <div className="sub-grid-2">
            <label>NPS Sec 80CCD(1B) (max 50k)<input type="number" min={0} max={200000} value={nps} onChange={e=>setNps(e.target.value)}/></label>
            <label>Other exemptions (LTA / 80G)<input type="number" min={0} max={5000000} value={other} onChange={e=>setOther(e.target.value)}/></label>
          </div>
          <label>Investment proof reference / document link
            <input value={proofRef} onChange={e=>setProofRef(e.target.value)} maxLength={300} placeholder="e.g. Form 12BB + rent receipts & ELSS folio uploaded to HR folder"/>
          </label>
          <button className="button primary" disabled={busy||latest?.status==='Approved'}><FileText size={14}/>{busy?'Submitting…':'Submit declaration for HR review'}</button>
        </form>
      </Panel>

      <Panel title="Submission history" sub="Approved declarations are locked and apply only to the selected financial year.">
        <DataGrid label="My tax declarations" rows={res.data?.declarations||[]} rowKey={d=>d.id} empty="No tax declarations submitted yet." columns={[
          {id:'fy',label:'FY',render:d=><strong className="mono">{d.financial_year}</strong>},
          {id:'reg',label:'Regime',render:d=><Pill tone="info">{d.regime==='new'?'New':'Old'}</Pill>},
          {id:'ded',label:'Claimed 80C+80D+HRA',render:d=><span className="mono">{fmtMoney(Number(d.sec_80c)+Number(d.sec_80d)+Number(d.hra_annual)+Number(d.home_loan_interest)+Number(d.nps_80ccd)+Number(d.other_exemptions),cur)}</span>},
          {id:'status',label:'Status',render:d=><>
            <Pill tone={statusTone(d.status)}>{d.status}</Pill>
            {d.review_note&&<small>{d.review_note}</small>}
          </>},
          {id:'sub',label:'Submitted',render:d=><span className="mono">{dateTime(d.submitted_at)}</span>}
        ]}/>
      </Panel>
    </div>
  </div>;
}
