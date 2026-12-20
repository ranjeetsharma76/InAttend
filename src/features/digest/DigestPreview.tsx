import {OutcomeReview} from './OutcomeReview';
import {WhatsAppSettings} from './WhatsAppSettings';
import {useEffect,useState} from 'react';
import {api} from '../../api';
import {Panel} from '../../components/ui';

type Site={id:string;name:string};
type Preview={date:string;site:string;timeZone:string;metrics:Record<string,number>;notice:string};
type Config={siteId:string|null;enabled:boolean;sendTime:string;includeWeekOffs:boolean;email:string;optedIn:true;rowVersion:number};
type Delivery={digest_date_local:string;recipient_masked:string;status:string;error_summary:string|null};
const blank:Config={siteId:'',enabled:false,sendTime:'10:30',includeWeekOffs:false,email:'',optedIn:true,rowVersion:0};
export function DigestPreview(){
 const [open,setOpen]=useState(false),[sites,setSites]=useState<Site[]>([]),[site,setSite]=useState(''),[date,setDate]=useState(''),[result,setResult]=useState<Preview|null>(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[config,setConfig]=useState<Config>(blank),[history,setHistory]=useState<Delivery[]>([]),[consent,setConsent]=useState(false),[refreshKey,setRefreshKey]=useState(0);
 async function load(){const [s,c,h]=await Promise.all([api<Site[]>('/org/sites'),api<Config|null>('/digest/config'),api<{items:Delivery[]}>('/digest/history')]);setSites(s);if(c){setConfig(c);setSite(c.siteId||'all');setConsent(true)}setHistory(h.items)}
 useEffect(()=>{if(open)void load().catch(e=>setError((e as Error).message))},[open]);
 async function preview(){if(!site||busy)return;setBusy(true);setError('');try{const params=new URLSearchParams({siteId:site});if(date)params.set('date',date);setResult(await api<Preview>(`/digest/preview?${params}`))}catch(e){setResult(null);setError((e as Error).message)}finally{setBusy(false)}}
 async function sendTest(channel:'EMAIL'|'WHATSAPP'){setBusy(true);setError('');setMessage('');try{const r=await api<{status:string}>('/digest/send-test',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({channel})});setMessage('Test delivery: '+r.status);await load()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function save(){if(!consent){setError('Confirm the recipient has opted in.');return}setBusy(true);setError('');setMessage('');try{const c=await api<Config>('/digest/config',{method:'PUT',body:JSON.stringify({...config,optedIn:true})});setConfig(c);setMessage('Schedule saved. Delivery uses the configured SMTP channel.');setRefreshKey(refreshKey+1);await load()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <Panel title="Owner digest" sub="Preview attendance evidence and schedule an email for an opted-in recipient." actions={<button type="button" className="button" onClick={()=>setOpen(!open)}>{open?'Close':'Configure digest'}</button>}>
 {open&&<div className="panel-body"><p className="note">Evidence summary only. Configure an active SMTP channel before enabling delivery. Failed or interrupted deliveries are recorded and are not automatically retried.</p>
 <div className="toolbar"><label>Preview site<select value={site} onChange={e=>{setSite(e.target.value);setResult(null)}}><option value="">Select site</option><option value="all">Company-wide</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Site date<input type="date" value={date} onChange={e=>{setDate(e.target.value);setResult(null)}}/></label><button type="button" className="button" disabled={!site||busy} onClick={()=>void preview()}>Preview</button></div>
 {result&&<div><p>{result.notice}</p><p>{result.site} · {result.date} · {result.timeZone}</p><dl className="digest-metrics">{Object.entries(result.metrics).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>}
 <OutcomeReview site={site} date={date} onConfirmed={()=>{if(result)void preview()}}/>
 <h3>Daily email schedule</h3><div className="grid g-3"><label>Site<select value={config.siteId===null?'all':config.siteId} onChange={e=>setConfig({...config,siteId:e.target.value==='all'?null:e.target.value})}><option value="">Select site</option><option value="all">Company-wide (Asia/Kolkata schedule)</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Send time (site time)<input type="time" value={config.sendTime} onChange={e=>setConfig({...config,sendTime:e.target.value})}/></label><label>Recipient email<input type="email" value={config.email} onChange={e=>{setConsent(false);setConfig({...config,email:e.target.value})}}/></label></div>
 <div className="toolbar"><label><input type="checkbox" checked={config.enabled} onChange={e=>setConfig({...config,enabled:e.target.checked})}/> Enable daily delivery</label><label><input type="checkbox" checked={config.includeWeekOffs} onChange={e=>setConfig({...config,includeWeekOffs:e.target.checked})}/> Include holidays and weekly offs</label><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Recipient has opted in</label><button type="button" className="button primary" disabled={busy||config.siteId===''||!config.email} onClick={()=>void save()}>Save schedule</button></div>
 {error&&<div className="alert error" role="alert">{error}</div>}{message&&<div role="status">{message}</div>}
 <WhatsAppSettings refreshKey={refreshKey} onSaved={()=>{setRefreshKey(refreshKey+1);void load()}}/>
 <div className="toolbar"><button className="button" type="button" disabled={busy} onClick={()=>void sendTest('EMAIL')}>Send email test</button><button className="button" type="button" disabled={busy} onClick={()=>void sendTest('WHATSAPP')}>Send WhatsApp test</button></div><h3>Recent deliveries</h3>{history.length?<ul>{history.map((h,i)=><li key={i}>{h.digest_date_local} · {h.recipient_masked} · {h.status}{h.error_summary?` · ${h.error_summary}`:''}</li>)}</ul>:<p>No deliveries recorded.</p>}
 </div>}
 </Panel>;
}
