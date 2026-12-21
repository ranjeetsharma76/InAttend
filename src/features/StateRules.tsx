import {useEffect,useState} from 'react';
import {api} from '../api';
import {Panel,useData} from '../components/ui';
import {notifyToast} from '../components/Toast';
import type {LwfConfig} from './StatutoryComplianceSuite';
import './state-rules.css';

type Band={stateCode:string;minGross:number;maxGross:number|null;taxAmount:number;specificMonth:number|null;genderFilter:string;active:boolean};
const months='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const root='/payroll/statutory/';
const defaults={annual:'12',half_yearly:'6,12',monthly:'1,2,3,4,5,6,7,8,9,10,11,12'};

export function StateRules({config:c,editable,reload}:{config:LwfConfig;editable:boolean;reload:()=>unknown}){
  const [code,select]=useState(c.stateCode);
  const [tab,setTab]=useState<'fund'|'tax'>('fund');
  const bands=useData(()=>api<Band[]>(root+'pt-slabs'),[]);
  const [rows,setRows]=useState<Band[]>([]);
  const [busy,setBusy]=useState(false);
  const [dirty,mark]=useState(false);
  const [error,setError]=useState('');
  const [enabled,enable]=useState(c.enabled);
  const base=code===c.stateCode;
  const saved=c.overrides[code];
  const preset=c.presets[code];
  function initial(){
    return base?{employee:c.employeeContribution,employer:c.employerContribution,frequency:c.frequency,months:c.applicableMonths}:
      {employee:saved?.employee_contribution??preset?.employee??0,employer:saved?.employer_contribution??preset?.employer??0,
       frequency:saved?.frequency??preset?.frequency??'annual',months:saved?.applicable_months??preset?.applicableMonths??'12'};
  }
  const [fund,set]=useState(initial);
  const codes=[...new Set([c.stateCode,...Object.keys(c.overrides),...Object.keys(c.presets),...(bands.data||[]).map(b=>b.stateCode)])].filter(k=>k.length===2);
  function reset(){set(initial());enable(c.enabled);setRows((bands.data||[]).filter(r=>r.stateCode===code));setError('');mark(false)}
  useEffect(()=>{reset()},[code,c,tab]);
  useEffect(()=>{if(!dirty)setRows((bands.data||[]).filter(r=>r.stateCode===code))},[bands.data]);
  const update=(idx:number,patch:Partial<Band>)=>setRows(rows.map((r,i)=>i===idx?{...r,...patch}:r));
  async function save(){
    setBusy(true);setError('');
    try{
      if(tab==='fund'){
        await api(root+'lwf-config',{method:'PUT',body:JSON.stringify({stateCode:code,stateOnly:!base,enabled,
          employeeContribution:fund.employee,employerContribution:fund.employer,frequency:fund.frequency,applicableMonths:fund.months,
          bonusPct:c.bonusPct,bonusWageCeiling:c.bonusWageCeiling})});
        await reload();
      }else{
        await api(root+'pt-slabs',{method:'PUT',body:JSON.stringify({stateCode:code,slabs:rows})});
        mark(false);await bands.reload();
      }
      mark(false);notifyToast((preset?.state||code)+' rules saved.','ok');
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <Panel title="State rules" sub="Select the state where employees work." actions={
    <select aria-label="Work state" value={code} disabled={busy||dirty} onChange={e=>select(e.target.value)}>
      {codes.map(k=><option key={k} value={k}>{c.presets[k]?.state||k} · {k}</option>)}
    </select>}>
    <form className="panel-body state-rules" onChange={()=>mark(true)} onSubmit={e=>{e.preventDefault();void save()}}>
      <div className="sr-actions">{(['fund','tax'] as const).map(k=><button type="button" key={k} className={'button sm '+(tab===k?'primary':'')} aria-pressed={tab===k} disabled={busy||dirty} onClick={()=>setTab(k)}>{k==='fund'?'Labour welfare':'Professional tax'}</button>)}</div>
      <fieldset disabled={busy||!editable}>
      {tab==='fund'?<>
        <p>{base?'Company default':saved?'Saved state override':'Suggested values · review before saving'} · {c.enabled?'Welfare deductions enabled':'Welfare deductions disabled for all states'}</p>
        <div className="sr-fields">
          <label>Employee share (₹)<input required type="number" min="0" max="500" step=".01" value={fund.employee} onChange={e=>set({...fund,employee:+e.target.value})}/></label>
          <label>Employer share (₹)<input required type="number" min="0" max="1500" step=".01" value={fund.employer} onChange={e=>set({...fund,employer:+e.target.value})}/></label>
          <label>Frequency<select value={fund.frequency} onChange={e=>{const frequency=e.target.value as LwfConfig['frequency'];set({...fund,frequency,months:defaults[frequency]})}}>
            <option value="annual">Annual</option><option value="half_yearly">Half-yearly</option><option value="monthly">Monthly</option>
          </select></label>
        </div>
        <p>Contribution months</p>
        <div className="sr-months">{months.map((m,i)=>{
          const list=fund.months.split(',').filter(Boolean).map(Number),active=list.includes(i+1);
          return <button type="button" className={'button sm '+(active?'primary':'')} key={m} disabled={fund.frequency==='monthly'} aria-pressed={active} onClick={()=>{
            const next=fund.frequency==='annual'?[i+1]:active?list.filter(v=>v!==i+1):[...list,i+1];
            set({...fund,months:next.sort((a,b)=>a-b).join(',')});mark(true)
          }}>{m}</button>
        })}</div>
        {base&&<label><input type="checkbox" checked={enabled} onChange={e=>enable(e.target.checked)}/> Enable welfare deductions for all configured states</label>}
      </>:<>
        <p>Monthly gross in rupees. Leave the upper limit blank for no ceiling. Month-specific amounts take priority.</p>
        {bands.error&&<p role="alert">Could not load tax bands. Reload before editing.</p>}
        <div style={{overflowX:'auto'}}><table><thead><tr>{['From ₹','Through ₹','Tax ₹','Month','Category','Active',''].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r,i)=><tr key={i}>
          {(['minGross','maxGross','taxAmount'] as const).map(k=><td key={k}><input aria-label={k+' '+(i+1)} type="number" required={k!=='maxGross'} min="0" step=".01" value={r[k]??''} onChange={e=>update(i,{[k]:e.target.value===''?null:+e.target.value})}/></td>)}
          <td><select aria-label={'Month '+(i+1)} value={r.specificMonth||0} onChange={e=>update(i,{specificMonth:+e.target.value||null})}><option value="0">All</option>{months.map((m,j)=><option key={m} value={j+1}>{m}</option>)}</select></td>
          <td><select aria-label={'Category '+(i+1)} value={r.genderFilter} onChange={e=>update(i,{genderFilter:e.target.value})}>{['ALL','M','F'].map(g=><option key={g}>{g}</option>)}</select></td>
          <td><input type="checkbox" aria-label={'Active '+(i+1)} checked={r.active} onChange={e=>update(i,{active:e.target.checked})}/></td>
          <td><button type="button" className="button sm" disabled={rows.length===1} onClick={()=>{setRows(rows.filter((_,j)=>j!==i));mark(true)}}>Remove</button></td>
        </tr>)}</tbody></table></div>
        <button type="button" className="button sm" disabled={!bands.data||!!bands.error||rows.length>=40} onClick={()=>{setRows([...rows,{stateCode:code,minGross:0,maxGross:null,taxAmount:0,specificMonth:null,genderFilter:'ALL',active:true}]);mark(true)}}>Add band</button>
      </>}
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      {editable&&<div className="sr-actions"><button type="submit" className="button primary sm" disabled={busy||(!dirty&&(tab==='tax'||base||!!saved))}>{busy?'Saving…':tab==='tax'?'Save tax bands':'Save welfare rule'}</button>{dirty&&<button type="button" disabled={busy} className="button sm" onClick={reset}>Discard changes</button>}</div>}
    </form>
  </Panel>
}
