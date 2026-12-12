import {Save} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {ErrorState,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {useApp,type Features} from '../lib/context';
import {dateTime} from '../lib/time';

type Data={features:Features;payrollModes:{id:string;available:boolean}[];history:{at:string;by:string;reason:string;changes:{feature:string;from:unknown;to:unknown}[]}[]};
const modeInfo:Record<string,[string,string]>={attendance_only:['Attendance only','Payable days, loss of pay and approved overtime are available; no salary processing.'],external:['External payroll','Field mapping and sealed exports to an existing payroll provider or accountant.'],basic:['Basic salary','Simple monthly, daily or hourly wages, overtime and advances. Not a statutory exemption.'],full:['Full payroll','Salary structures, statutory calculations, payslips and bank files.']};
const label=(k:string)=>k==='leave'?'Leave':k==='payrollMode'?'Payroll mode':k==='setupMode'?'Setup mode':k;

// Per-company feature switches (spec sections 07, 08, 11, 14). Changes are audited with a reason.
export function CompanySettingsPage(){
 const {can,reloadIdentity}=useApp(),f=useData(()=>api<Data>('/org/features'),[]),[draft,setDraft]=useState<Features|null>(null),[reason,setReason]=useState(''),[err,setErr]=useState(''),[msg,setMsg]=useState('');
 useEffect(()=>{if(f.data)setDraft(f.data.features)},[f.data]);
 const changed=draft&&f.data&&(Object.keys(draft) as (keyof Features)[]).some(k=>draft[k]!==f.data!.features[k]);
 async function save(){setErr('');setMsg('');try{await api('/org/features',{method:'PUT',body:JSON.stringify({...draft,reason})});setReason('');setMsg('Company settings saved.');await f.reload();reloadIdentity()}catch(e){setErr((e as Error).message)}}
 const edit=can('company.configure');
 return <><PageHeader title="Company settings" tag="Features" sub="Turn capabilities on or off for this company. Switching never deletes records: balances, requests and history are kept." actions={edit&&<button className="button primary" disabled={!changed||!reason.trim()} onClick={()=>void save()}><Save size={14}/>Save changes</button>}/>
  {err&&<div className="alert error" role="alert">{err}</div>}{msg&&<div className="alert" role="status">{msg}</div>}
  {f.loading||!draft?<Panel><Loading/></Panel>:f.error?<Panel><ErrorState error={f.error}/></Panel>:<div className="stack">
   <div className="grid g-2">
    <Panel title="Leave" sub="Leave is on by default. Turning it off hides leave screens and blocks leave APIs for everyone in this company.">
     <div className="panel-body"><div className="setting"><div><b>Leave management</b><small>Requests, approvals, balances, holidays and accrual</small></div><button className="switch" role="switch" aria-checked={draft.leave} disabled={!edit} aria-label="Leave management" onClick={()=>setDraft({...draft,leave:!draft.leave})}/></div><p className="muted" style={{fontSize:12}}>It cannot be turned off while leave or holiday requests are pending.</p></div>
    </Panel>
    <Panel title="Setup mode" sub="A presentation preset only. Both modes use the same data, rules and security.">
     <div className="panel-body"><div className="mode" role="radiogroup" aria-label="Setup mode">{(['simple','advanced'] as const).map(m=><button key={m} role="radio" aria-checked={draft.setupMode===m} aria-pressed={draft.setupMode===m} disabled={!edit} onClick={()=>setDraft({...draft,setupMode:m})}>{m==='simple'?'Simple':'Advanced'}</button>)}</div><p className="muted" style={{fontSize:12}}>{draft.setupMode==='simple'?'Hides cost centres, teams and employment types. Existing values are kept and shown where already set.':'Shows all organization dimensions and configuration controls.'}</p></div>
    </Panel>
   </div>
   <Panel title="Payroll mode" sub="Configured per legal company. Modes other than Attendance only need the payroll module, which is not available yet.">
    <div className="panel-body"><div className="palettes" role="radiogroup" aria-label="Payroll mode">{f.data!.payrollModes.map(m=><button key={m.id} className="pal" style={{gridTemplateColumns:'1fr auto'}} role="radio" aria-checked={draft.payrollMode===m.id} aria-pressed={draft.payrollMode===m.id} disabled={!edit||!m.available} onClick={()=>setDraft({...draft,payrollMode:m.id})}><b>{modeInfo[m.id][0]}</b>{m.available?(draft.payrollMode===m.id?<Pill tone="ok">Selected</Pill>:<span/>):<Pill tone="neutral">Not available</Pill>}<small style={{fontFamily:'var(--font)',gridColumn:'1/3',whiteSpace:'normal'}}>{modeInfo[m.id][1]}</small></button>)}</div></div>
   </Panel>
   {edit&&changed&&<Panel title="Reason for change" sub="Required. Stored in the change history and audit log."><div className="panel-body"><input value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="For example: customer uses an external payroll provider" aria-label="Reason for change"/></div></Panel>}
   <Panel title="Change history">{!f.data!.history.length?<div className="panel-body muted">No changes yet. Defaults: Leave on, Attendance only, Simple setup.</div>:<div className="table-scroll"><table><thead><tr><th>When</th><th>By</th><th>Changes</th><th>Reason</th></tr></thead><tbody>{f.data!.history.map((h,i)=><tr key={i}><td className="mono">{dateTime(h.at)}</td><td>{h.by}</td><td>{h.changes.map(c=>`${label(c.feature)}: ${String(c.from)} → ${String(c.to)}`).join('; ')}</td><td style={{whiteSpace:'normal'}}>{h.reason}</td></tr>)}</tbody></table></div>}</Panel>
  </div>}</>;
}
