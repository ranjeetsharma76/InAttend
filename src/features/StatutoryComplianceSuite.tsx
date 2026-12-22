import {AlertTriangle,Download,FileSpreadsheet,Scale,ShieldCheck,TrendingUp,Users} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api,apiText} from '../api';
import {notifyToast} from '../components/Toast';
import {DataGrid,ErrorState,Kpis,Panel,Pill,Tabs,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {triggerFileDownload} from '../lib/money';
import {TdsChallans,type Register} from './TdsChallans'
import {cin,type Filing} from '../../shared/finance/tdsChallans'
import {StateRules} from './StateRules';

type RunItem={id:string;period:string;status:string};
type VarianceRow={employeeId:string;employeeNumber:string;displayName:string;category:string;prevGross:number;currGross:number;grossDelta:number;prevNet:number;currNet:number;netDelta:number;netDeltaPct:number;flags:string[]};
type VarianceResp={currentRun:{id:string;period:string;status:string};previousRun:{id:string;period:string;status:string}|null;summary:{currHeadcount:number;prevHeadcount:number;totalCurrGross:number;totalPrevGross:number;grossDelta:number;totalCurrNet:number;totalPrevNet:number;netDelta:number;newJoiners:number;exits:number;largeSpikes:number;complianceWarnings:number};rows:VarianceRow[]};

export type LwfConfig={stateCode:string;stateName:string;enabled:boolean;applicableMonths:string;employeeContribution:number;employerContribution:number;frequency:'monthly'|'half_yearly'|'annual';bonusPct:number;bonusWageCeiling:number;presets:Record<string,{state:string;employee:number;employer:number;frequency:'monthly'|'half_yearly'|'annual';applicableMonths:string}>;overrides:Record<string,{employee_contribution:number;employer_contribution:number;frequency:'monthly'|'half_yearly'|'annual';applicable_months:string}>};
type LwfResp={period:string;config:LwfConfig;totals:{employees:number;employeeTotal:number;employerTotal:number;grandTotal:number};rows:{employeeId:string;employeeNumber:string;displayName:string;siteName:string;monthlyGross:number;employeeShare:number;employerShare:number;totalContribution:number}[]};
type Form24QResp={filing:Filing;preview:boolean;yearTotals:{grossPaid:number;tdsDeducted:number};reconciliation:{quarter:string;missingPeriods:string[];grossPaid:number;tdsDeducted:number}[];financialYear:string;quarter:string;periods:string[];totals:{deductees:number;grossPaid:number;tdsDeducted:number;missingPanCount:number};rows:{employeeId:string;employeeNumber:string;displayName:string;panNumber:string;taxRegime:string;monthsIncluded:number;grossPaid:number;tdsDeducted:number}[]};
type GratuityResp={formula:string;totals:{employees:number;eligibleCount:number;eligibleLiability:number;totalProvision:number};rows:{employeeId:string;employeeNumber:string;displayName:string;hireDate:string;tenureYears:number;completedYears:number;eligible:boolean;basicMonthly:number;accruedProvision:number}[]};
type BonusResp={financialYear:string;bonusPct:number;wageCeiling:number;totals:{employees:number;eligibleCount:number;totalBonusPayable:number};rows:{employeeId:string;employeeNumber:string;displayName:string;monthlyGross:number;basicMonthly:number;eligible:boolean;calcWageMonthly:number;bonusPct:number;annualBonus:number}[]};

const inr=(n:number)=>`₹${Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:2})}`;

export function PayrollVarianceAuditPanel(){
  const runs=useData(()=>api<RunItem[]>('/payroll-runs').catch(()=>[]),[]);
  const [runId,setRunId]=useState('');
  const [exporting,setExporting]=useState(false);
  useEffect(()=>{if(!runId&&runs.data?.length)setRunId(runs.data[0].id)},[runId,runs.data]);
  const variance=useData(()=>runId?api<VarianceResp>(`/payroll-runs/${runId}/variance`):Promise.resolve(null),[runId]);

  async function exportVarianceCsv(){
    if(!runId)return;
    setExporting(true);
    try{
      const csv=await apiText(`/payroll-runs/${runId}/variance.csv`);
      const period=runs.data?.find(r=>r.id===runId)?.period||runId;
      triggerFileDownload(csv,`payroll-variance-${period}.csv`,'text/csv;charset=utf-8');
      notifyToast('Exported payroll variance CSV.','ok');
    }catch(e){
      notifyToast((e as Error).message,'bad');
    }finally{
      setExporting(false);
    }
  }

  if(runs.error)return <Panel><ErrorState error={runs.error} retry={runs.reload}/></Panel>;

  const s=variance.data?.summary;
  return <div className="stack">
    <Panel
      title="Payroll variance & pre-seal audit"
      sub="Compare any pay run against the prior period to spot new joiners, exits, ≥10% net pay jumps, and missing Bank / UAN / PAN fields before sealing."
      actions={<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <select value={runId} onChange={e=>setRunId(e.target.value)} aria-label="Select payroll run" style={{width:210}}>
          {!(runs.data||[]).length&&<option value="">No payroll runs yet</option>}
          {(runs.data||[]).map(r=><option key={r.id} value={r.id}>{r.period} · {r.status}</option>)}
        </select>
        {runId&&<button type="button" className="button" disabled={exporting} onClick={()=>void exportVarianceCsv()}><Download size={14}/>{exporting?'Exporting…':'Variance CSV'}</button>}
      </div>}
    >
      {s&&<div className="panel-body" style={{paddingBottom:0}}>
        <Kpis label="Payroll variance summary" items={[
          {label:'Headcount change',value:`${s.currHeadcount} (${s.currHeadcount-s.prevHeadcount>=0?'+':''}${s.currHeadcount-s.prevHeadcount})`,tone:'neutral',sub:`+${s.newJoiners} joined · -${s.exits} exited`,icon:Users},
          {label:'Gross variance',value:`${s.grossDelta>=0?'+':''}${inr(s.grossDelta)}`,tone:s.grossDelta>0?'info':'neutral',sub:`Current ${inr(s.totalCurrGross)}`,icon:TrendingUp},
          {label:'Net pay variance',value:`${s.netDelta>=0?'+':''}${inr(s.netDelta)}`,tone:'accent',sub:variance.data?.previousRun?`vs ${variance.data.previousRun.period}`:'First run in company',icon:Scale},
          {label:'Audit warnings',value:s.largeSpikes+s.complianceWarnings,tone:(s.largeSpikes+s.complianceWarnings)>0?'warn':'ok',sub:`${s.largeSpikes} pay spikes · ${s.complianceWarnings} missing KYC`,icon:AlertTriangle},
        ]}/>
      </div>}
      {variance.error?<ErrorState error={variance.error} retry={variance.reload}/>:
        <DataGrid
          label="Payroll variance audit rows"
          loading={variance.loading||runs.loading}
          rows={variance.data?.rows||[]}
          rowKey={r=>r.employeeId}
          empty="Generate a payroll run first to inspect month-over-month variance and compliance flags."
          columns={[
            {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
            {id:'cat',label:'Category',render:r=><Pill tone={r.category==='Normal'?'ok':r.category==='New Joiner'?'info':'warn'}>{r.category}</Pill>},
            {id:'prev',label:'Prev Net',render:r=><span className="mono">{inr(r.prevNet)}</span>},
            {id:'curr',label:'Current Net',render:r=><strong className="mono">{inr(r.currNet)}</strong>},
            {id:'delta',label:'Net Delta',render:r=><span className="mono" style={{color:r.netDelta>0?'var(--ok)':r.netDelta<0?'var(--bad)':'var(--muted)'}}>{r.netDelta>=0?'+':''}{inr(r.netDelta)} ({r.netDeltaPct}%)</span>},
            {id:'flags',label:'Audit Flags',render:r=>r.flags.length?<span style={{color:'var(--warn)',fontSize:12}}>{r.flags.join(' · ')}</span>:<span className="muted">Clean</span>},
          ]}
        />}
    </Panel>
  </div>;
}

export function ExtendedStatutoryPanel(){
  const {can}=useApp();
  const canEdit=can('payroll.prepare')||can('payroll.close');
  const [sub,setSub]=useState('lwf');
  const now=new Date();
  const start=now.getFullYear()-(now.getMonth()<3?1:0);
  const [quarter,setQuarter]=useState('Q'+(1+Math.floor(((now.getMonth()+9)%12)/3)));
  const [fy,setFy]=useState(start+'-'+String(start+1).slice(-2));
  const [yearInput,setYearInput]=useState(fy);
  const [preview,setPreview]=useState(false);
  const [registers,setRegisters]=useState<Record<string,Register>>({});
  function changeYear(value:string){
    setYearInput(value);
    const y=Number(value.slice(0,4));
    if(Number.isInteger(y)&&y>=1000&&y<=9998&&value===y+'-'+String(y+1).slice(-2))setFy(value);
  }
  const [saving,setSaving]=useState(false);
  const [exportingKey,setExportingKey]=useState('');

  async function downloadStatutoryCsv(key:string,url:string,filename:string){
    setExportingKey(key);
    try{
      const csv=await apiText(url);
      triggerFileDownload(csv,filename,'text/csv;charset=utf-8');
      notifyToast(`Exported ${filename}.`,'ok');
    }catch(e){
      notifyToast((e as Error).message,'bad');
    }finally{
      setExportingKey('');
    }
  }

  const lwf=useData(()=>api<LwfResp>('/payroll/statutory/lwf'),[]);
  const query='?fy='+fy+'&quarter='+quarter+(preview?'&preview=1':'');
  const form24q=useData(()=>api<Form24QResp>('/payroll/statutory/form24q'+query),[query]);
  const report=yearInput===fy&&!form24q.loading&&!form24q.error&&form24q.data?.financialYear===fy&&form24q.data.quarter===quarter&&form24q.data.preview===preview?form24q.data:null;
  const registerKey=JSON.stringify([report?.filing.companyId,fy,quarter]);
  const otherReceipts=new Set(Object.entries(registers)
    .filter(([key])=>key!==registerKey&&JSON.parse(key)[0]===report?.filing.companyId)
    .flatMap(([,register])=>register.rows.map(cin)));
  const gratuity=useData(()=>api<GratuityResp>('/payroll/statutory/gratuity'),[]);
  const bonus=useData(()=>api<BonusResp>(`/payroll/statutory/bonus?fy=${encodeURIComponent(fy)}`),[fy]);

  const [bonusPct,setBonusPct]=useState(8.33);
  const [bonusCap,setBonusCap]=useState(21000);

  useEffect(()=>{
    const c=lwf.data?.config;
    if(!c)return;
    setBonusPct(c.bonusPct);
    setBonusCap(c.bonusWageCeiling);
  },[lwf.data]);

  async function saveConfig(){
    if(!lwf.data)return;
    setSaving(true);
    try{
      await api('/payroll/statutory/lwf-config',{method:'PUT',body:JSON.stringify({
        ...lwf.data.config,bonusPct,bonusWageCeiling:bonusCap
      })});
      notifyToast('LWF & Statutory Bonus configuration updated.','ok');
      await Promise.all([lwf.reload(),bonus.reload()]);
    }catch(e){notifyToast((e as Error).message,'bad')}finally{setSaving(false)}
  }

  return <div className="stack">
    <Tabs label="Extended statutory compliance registers" value={sub} onChange={setSub} items={[
      {id:'lwf',label:'Labour Welfare Fund (LWF)'},
      {id:'24q',label:'Form 24Q (Quarterly TDS)'},
      {id:'gratuity',label:'Gratuity Provision (5Y)'},
      {id:'bonus',label:'Statutory Bonus Act'},
    ]}/>

    {sub==='lwf'&&lwf.data&&<StateRules config={lwf.data.config} editable={canEdit} reload={lwf.reload}/>}
    {sub==='lwf'&&<Panel
      title="Labour Welfare Fund (LWF) register"
      sub="State-wise employee and employer LWF contribution schedule."
      actions={<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <button type="button" className="button sm" disabled={exportingKey==='lwf'} onClick={()=>void downloadStatutoryCsv('lwf','/payroll/statutory/lwf.csv','lwf-register.csv')}><Download size={13}/>{exportingKey==='lwf'?'Exporting…':'LWF CSV'}</button>
      </div>}
    >
      {lwf.data&&<div className="panel-body" style={{paddingBottom:0}}>
        <Kpis label="LWF summary" items={[
          {label:'State & cadence',value:`${lwf.data.config.stateName}`,tone:'neutral',sub:lwf.data.config.frequency.replace('_',' '),icon:ShieldCheck},
          {label:'Employee LWF',value:inr(lwf.data.totals.employeeTotal),tone:'info',sub:`₹${lwf.data.config.employeeContribution}/employee`,icon:Users},
          {label:'Employer LWF',value:inr(lwf.data.totals.employerTotal),tone:'accent',sub:`₹${lwf.data.config.employerContribution}/employee`,icon:FileSpreadsheet},
          {label:'Total remittance',value:inr(lwf.data.totals.grandTotal),tone:'ok',sub:`${lwf.data.totals.employees} active staff`,icon:Scale},
        ]}/>
      </div>}
      <DataGrid
        label="LWF register"
        loading={lwf.loading}
        rows={lwf.data?.rows||[]}
        rowKey={r=>r.employeeId}
        empty="No active employees found for LWF calculation."
        columns={[
          {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
          {id:'site',label:'Site',render:r=><span>{r.siteName}</span>},
          {id:'gross',label:'Monthly Gross',render:r=><span className="mono">{inr(r.monthlyGross)}</span>},
          {id:'ee',label:'Employee Share',render:r=><span className="mono">₹{r.employeeShare}</span>},
          {id:'er',label:'Employer Share',render:r=><span className="mono">₹{r.employerShare}</span>},
          {id:'tot',label:'Total LWF',render:r=><strong className="mono">₹{r.totalContribution}</strong>},
        ]}
      />
    </Panel>}

    {sub==='24q'&&<Panel
      title="Form 24Q — Quarterly TDS statement"
      sub="Published payslips by default. The CSV is a reconciliation worksheet. Held payslips are excluded."
      actions={<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <label><input type="checkbox" checked={preview} onChange={e=>setPreview(e.target.checked)}/> Preview including approved runs</label>
        <input value={yearInput} onChange={e=>changeYear(e.target.value)} aria-label="Financial year" style={{width:100}}/>
        <select value={quarter} onChange={e=>setQuarter(e.target.value)} aria-label="Quarter" style={{width:96}}>
          <option value="Q1">Q1 (Apr–Jun)</option>
          <option value="Q2">Q2 (Jul–Sep)</option>
          <option value="Q3">Q3 (Oct–Dec)</option>
          <option value="Q4">Q4 (Jan–Mar)</option>
        </select>
        <button type="button" className="button sm" disabled={!report||exportingKey==='24q'} onClick={()=>void downloadStatutoryCsv('24q',`/payroll/statutory/form24q.csv${query}`,`form24q-${fy}-${quarter}${preview?'-preview':''}.csv`)}><Download size={13}/>{exportingKey==='24q'?'Exporting…':'Form 24Q CSV'}</button>
      </div>}
    >
      {yearInput!==fy?<div className="alert error" role="alert">Enter consecutive years in YYYY-YY format.</div>:form24q.error?<ErrorState error={form24q.error} retry={form24q.reload}/>:null}
      {report&&<div className="panel-body" style={{paddingBottom:0}}>
        {report.preview?<p className="alert">Switch off preview for challan reconciliation and filing checks.</p>:
          <TdsChallans otherReceipts={otherReceipts} key={registerKey} filing={report.filing} register={registers[registerKey]||{tan:'',rows:[]}}
            save={data=>setRegisters(current=>({...current,[registerKey]:data}))} refresh={form24q.reload}/>}
        <h3>Published payroll reconciliation · FY {fy}</h3>
        <table aria-label="Published payroll reconciliation">
          <thead><tr><th>Quarter</th><th>Months without published payslips</th><th>Gross earnings</th><th>TDS</th></tr></thead>
          <tbody>{report.reconciliation.map(r=><tr key={r.quarter}><th>{r.quarter}</th><td>{r.missingPeriods.join(', ')||'None'}</td><td>{inr(r.grossPaid)}</td><td>{inr(r.tdsDeducted)}</td></tr>)}</tbody>
          <tfoot><tr><th colSpan={2}>Financial year total</th><td>{inr(report.yearTotals.grossPaid)}</td><td>{inr(report.yearTotals.tdsDeducted)}</td></tr></tfoot>
        </table>
        <h3>{preview?'Quarter preview including approved runs':'Published quarter'}</h3>
        <Kpis label="Form 24Q totals" items={[
          {label:'Quarter covered',value:`${report.financialYear} ${report.quarter}`,tone:'neutral',sub:report.periods.join(', '),icon:FileSpreadsheet},
          {label:'Deductees',value:report.totals.deductees,tone:'info',sub:'Employees in pay runs',icon:Users},
          {label:'Total TDS deducted',value:inr(report.totals.tdsDeducted),tone:'accent',sub:`On ${inr(report.totals.grossPaid)} gross`,icon:Scale},
          {label:'Missing PAN alerts',value:report.totals.missingPanCount,tone:report.totals.missingPanCount>0?'bad':'ok',sub:'Employees without PAN',icon:AlertTriangle},
        ]}/>
      </div>}
      <DataGrid
        label="Form 24Q quarterly TDS rows"
        loading={form24q.loading}
        rows={report?.rows||[]}
        rowKey={r=>r.employeeId}
        empty="No payslips found for the selected financial year and quarter."
        columns={[
          {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
          {id:'pan',label:'PAN',render:r=>r.panNumber==='MISSING'?<Pill tone="bad">Missing PAN</Pill>:<span className="mono">{r.panNumber}</span>},
          {id:'reg',label:'Regime',render:r=><span style={{textTransform:'capitalize'}}>{r.taxRegime}</span>},
          {id:'mo',label:'Months',render:r=><span className="mono">{r.monthsIncluded}</span>},
          {id:'gross',label:'Quarterly Gross',render:r=><span className="mono">{inr(r.grossPaid)}</span>},
          {id:'tds',label:'TDS Deducted',render:r=><strong className="mono">{inr(r.tdsDeducted)}</strong>},
        ]}
      />
    </Panel>}

    {sub==='gratuity'&&<Panel
      title="Gratuity eligibility & liability provision"
      sub={gratuity.data?.formula||'Payment of Gratuity Act calculation based on active tenure and last drawn Basic salary.'}
      actions={<button type="button" className="button sm" disabled={exportingKey==='gratuity'} onClick={()=>void downloadStatutoryCsv('gratuity','/payroll/statutory/gratuity.csv','gratuity-provision.csv')}><Download size={13}/>{exportingKey==='gratuity'?'Exporting…':'Gratuity CSV'}</button>}
    >
      {gratuity.data&&<div className="panel-body" style={{paddingBottom:0}}>
        <Kpis label="Gratuity summary" items={[
          {label:'Active employees',value:gratuity.data.totals.employees,tone:'neutral',sub:'Evaluated for tenure',icon:Users},
          {label:'Eligible (5Y rule)',value:gratuity.data.totals.eligibleCount,tone:'ok',sub:'≥ 4 yrs 240 days',icon:ShieldCheck},
          {label:'Vested liability',value:inr(gratuity.data.totals.eligibleLiability),tone:'warn',sub:'Payable on exit today',icon:Scale},
          {label:'Total accrued provision',value:inr(gratuity.data.totals.totalProvision),tone:'accent',sub:'Balance sheet reserve',icon:TrendingUp},
        ]}/>
      </div>}
      <DataGrid
        label="Gratuity provision register"
        loading={gratuity.loading}
        rows={gratuity.data?.rows||[]}
        rowKey={r=>r.employeeId}
        empty="No active employees found."
        columns={[
          {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
          {id:'hire',label:'Hire Date',render:r=><span className="mono">{r.hireDate}</span>},
          {id:'ten',label:'Tenure / Completed',render:r=><span className="mono">{r.tenureYears}y ({r.completedYears}y)</span>},
          {id:'elig',label:'5Y Eligibility',render:r=><Pill tone={r.eligible?'ok':'neutral'}>{r.eligible?'Eligible':'Accruing'}</Pill>},
          {id:'basic',label:'Monthly Basic',render:r=><span className="mono">{inr(r.basicMonthly)}</span>},
          {id:'prov',label:'Provision (INR)',render:r=><strong className="mono">{inr(r.accruedProvision)}</strong>},
        ]}
      />
    </Panel>}

    {sub==='bonus'&&<Panel
      title="Statutory Bonus register (Payment of Bonus Act)"
      sub="Tracks eligible employees within the statutory wage ceiling and computes annual bonus provision (8.33% minimum to 20% maximum)."
      actions={<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        {canEdit&&<>
          <label style={{display:'inline-flex',alignItems:'center',gap:6,margin:0,fontSize:12}}>Bonus %
            <input type="number" step="0.01" min="8.33" max="20" value={bonusPct} onChange={e=>setBonusPct(Number(e.target.value))} style={{width:78}}/>
          </label>
          <label style={{display:'inline-flex',alignItems:'center',gap:6,margin:0,fontSize:12}}>Ceiling ₹
            <input type="number" step="500" min="7000" max="100000" value={bonusCap} onChange={e=>setBonusCap(Number(e.target.value))} style={{width:92}}/>
          </label>
          <button type="button" className="button primary sm" disabled={saving} onClick={()=>void saveConfig()}>Save</button>
        </>}
        <button type="button" className="button sm" disabled={exportingKey==='bonus'} onClick={()=>void downloadStatutoryCsv('bonus',`/payroll/statutory/bonus.csv?fy=${encodeURIComponent(fy)}`,`statutory-bonus-${fy}.csv`)}><Download size={13}/>{exportingKey==='bonus'?'Exporting…':'Bonus CSV'}</button>
      </div>}
    >
      {bonus.data&&<div className="panel-body" style={{paddingBottom:0}}>
        <Kpis label="Statutory bonus summary" items={[
          {label:'Financial year',value:bonus.data.financialYear,tone:'neutral',sub:`Rate ${bonus.data.bonusPct}%`,icon:FileSpreadsheet},
          {label:'Eligible employees',value:bonus.data.totals.eligibleCount,tone:'ok',sub:`Basic ≤ ₹${bonus.data.wageCeiling.toLocaleString('en-IN')}`,icon:Users},
          {label:'Annual bonus payable',value:inr(bonus.data.totals.totalBonusPayable),tone:'accent',sub:'Capped on ₹7,000 calc wage',icon:Scale},
        ]}/>
      </div>}
      <DataGrid
        label="Statutory bonus register"
        loading={bonus.loading}
        rows={bonus.data?.rows||[]}
        rowKey={r=>r.employeeId}
        empty="No active employees found."
        columns={[
          {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
          {id:'basic',label:'Monthly Basic',render:r=><span className="mono">{inr(r.basicMonthly)}</span>},
          {id:'elig',label:'Eligibility',render:r=><Pill tone={r.eligible?'ok':'neutral'}>{r.eligible?'Eligible':'Above Ceiling'}</Pill>},
          {id:'wage',label:'Calc Wage/Mo',render:r=><span className="mono">{inr(r.calcWageMonthly)}</span>},
          {id:'pct',label:'Rate',render:r=><span className="mono">{r.bonusPct}%</span>},
          {id:'amt',label:'Annual Bonus',render:r=><strong className="mono">{inr(r.annualBonus)}</strong>},
        ]}
      />
    </Panel>}
  </div>;
}
