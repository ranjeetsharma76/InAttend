import {useState,type FormEvent} from 'react'
import {cin,importRegister,reconcile,registerCsv,validTan,validateDeposit,type Deposit,type Filing} from '../../shared/finance/tdsChallans'
import {buildCsv} from '../../shared/imports/csvUtils'
import {triggerFileDownload} from '../lib/money'

export type Register={tan:string;rows:Deposit[]}
const money=(n:number)=>n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})
const todayIndia=()=>new Date(Date.now()+330*60000).toISOString().slice(0,10)

export function TdsChallans({filing,register,otherReceipts,save,refresh}:{filing:Filing;register:Register;otherReceipts:Set<string>;save:(data:Register)=>void;refresh:()=>void}){
  const {tan,rows}=register
  const months=filing.monthly.map(m=>m.period)
  const [draft,setDraft]=useState<Deposit>({period:months[0],bsr:'',serial:'',date:'',amount:''})
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const {totals,issues}=reconcile(filing,tan,rows,todayIndia())
  if(rows.some(r=>otherReceipts.has(cin(r))))issues.push('A receipt also appears in another loaded quarter.')
  const download=(kind:string,data:string)=>triggerFileDownload(data,kind+'-'+months[0]+'.csv','text/csv;charset=utf-8')
  function add(e:FormEvent){
    e.preventDefault()
    try{
      if(!validTan(tan))throw Error('Enter a valid deductor TAN.')
      validateDeposit(draft,months,todayIndia())
      if(otherReceipts.has(cin(draft))||rows.some(r=>cin(r)===cin(draft)))throw Error('Duplicate challan. Check BSR, date and serial.')
      if(rows.length>=500)throw Error('Maximum 500 deposits per quarter.')
      save({tan,rows:[...rows,draft]})
      setDraft({...draft,serial:'',amount:''})
      setError('')
    }catch(e){setError((e as Error).message)}
  }
  async function load(file:File){
    setBusy(true)
    try{
      if(file.size>200000)throw Error('Maximum file size is 200 KB.')
      const added=importRegister(await file.text(),filing.companyId,tan,months,todayIndia(),rows)
      if(added.some(r=>otherReceipts.has(cin(r))))throw Error('Duplicate challan in another loaded quarter.')
      save({tan,rows:[...rows,...added]})
      setError('')
    }catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  function report(){
    download('tds-review',buildCsv(['TAN','Month','Published TDS','Deposited','Difference','Review notes'],
      totals.map(t=>[tan,t.period,t.tds,t.paid,t.delta,issues.join(' | ')||'Local checks passed. Official validation pending.'])))
  }
  return <section aria-label="TDS challans" className="stack">
    <h3>Quarterly filing checks · {months[0]>='2026-04'?'Form 138 (formerly 24Q)':'Form 24Q'}</h3>
    <p>Use bank challans for this quarter only. Enter the salary TDS portion excluding interest and fees. Use each receipt once for one month. Export before leaving payroll. Entries stay in this screen only.</p>
    <form onSubmit={add}>
      <fieldset disabled={busy} className="sub-grid-2">
        <legend>Match a TDS deposit</legend>
        <label>Deductor TAN<input value={tan} maxLength={10} readOnly={rows.length>0} onChange={e=>save({tan:e.target.value.trim().toUpperCase(),rows})}/></label>
        <label>Payroll month<select aria-label="Payroll month" value={draft.period} onChange={e=>setDraft({...draft,period:e.target.value})}>{months.map(p=><option key={p}>{p}</option>)}</select></label>
        <label>Bank BSR code<input inputMode="numeric" maxLength={7} value={draft.bsr} onChange={e=>setDraft({...draft,bsr:e.target.value})}/></label>
        <label>Challan serial<input inputMode="numeric" maxLength={5} value={draft.serial} onChange={e=>setDraft({...draft,serial:e.target.value})}/></label>
        <label>Deposit date<input type="date" value={draft.date} onChange={e=>setDraft({...draft,date:e.target.value})}/></label>
        <label>TDS deposited (INR)<input inputMode="decimal" value={draft.amount} onChange={e=>setDraft({...draft,amount:e.target.value})}/></label>
        <button className="button primary">Add challan</button>
        <label>Import challan register<input type="file" accept=".csv" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void load(f)}}/></label>
      </fieldset>
    </form>
    {error&&<div role="alert" className="alert error">{error}</div>}
    {rows.length>0&&<div className="table-scroll"><table aria-label="Challan register">
      <thead><tr><th>Payroll month</th><th>BSR · Date · Serial</th><th>INR</th><th>Action</th></tr></thead>
      <tbody>{rows.map(r=><tr key={cin(r)}><td>{r.period}</td><td>{cin(r)}</td><td>{money(Number(r.amount))}</td><td>
        <button type="button" disabled={busy} className="button sm" onClick={()=>{save({tan,rows:rows.filter(x=>x!==r)});setError('')}}>Remove</button>
      </td></tr>)}</tbody>
    </table></div>}
    <table aria-label="Monthly TDS reconciliation">
      <thead><tr><th>Month</th><th>Published TDS</th><th>Deposited</th><th>Due (+) / excess (−)</th></tr></thead>
      <tbody>{totals.map(t=><tr key={t.period}><th>{t.period}</th><td>{money(t.tds)}</td><td>{money(t.paid)}</td><td>{money(t.delta)}</td></tr>)}</tbody>
    </table>
    <div role="status" className={issues.length?'alert error':'alert'}>
      <strong>{issues.length?'Review required':'Local checks passed'}</strong>
      {issues.length>0&&<ul>{issues.map(i=><li key={i}>{i}</li>)}</ul>}
    </div>
    <p className="muted">Checks cover the loaded payroll and entered amounts. Verify TAN, PAN and challan credits independently and complete official RPU/FVU validation. No payment or filing takes place here.</p>
    <div className="inline-actions">
      <button type="button" className="button" onClick={refresh}>Refresh payroll</button>
      <button type="button" className="button" onClick={()=>download('tds-challans',registerCsv(filing.companyId,tan,rows))}>Export challan register</button>
      <button type="button" className="button" onClick={report}>Export TDS review</button>
    </div>
  </section>
}
