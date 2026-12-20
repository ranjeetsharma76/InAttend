import {Check,Copy,KeyRound,ShieldAlert,ShieldOff} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../api';
import {Panel,Pill} from '../components/ui';
import {dateTime} from '../lib/time';
import {buildConnectionSnippet,CONNECTION_METHOD_INFO,type ConnectionMethod} from './HardwareIntegrations';

type Device={id:string;name:string;code:string;vendor?:string;connection_method?:string;serial_number?:string|null;connection_config_json?:string|null;has_credential?:number};
type Revocation={id:string;reason:string;revoked_at:string};

export function DeviceAccess({devices,initialDeviceId,onChanged}:{devices:Device[];initialDeviceId?:string;onChanged?:()=>void}){
  const [id,setId]=useState(()=>initialDeviceId||devices[0]?.id||'');
  const [token,setToken]=useState('');
  const [copied,setCopied]=useState<'token'|'snippet'|null>(null);
  const [error,setError]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const [revoking,setRevoking]=useState(false);
  const [revokeReason,setRevokeReason]=useState('');
  const [revocations,setRevocations]=useState<Revocation[]>([]);
  const [revLoading,setRevLoading]=useState(false);

  useEffect(()=>{
    if(initialDeviceId&&devices.some(d=>d.id===initialDeviceId))setId(initialDeviceId);
    else if(!id&&devices.length)setId(devices[0].id);
  },[initialDeviceId,devices,id]);

  useEffect(()=>{
    if(!id){setRevocations([]);return;}
    let active=true;
    setRevLoading(true);
    api<Revocation[]>(`/devices/${id}/credential/revocations`)
      .then(list=>{if(active)setRevocations(list||[])})
      .catch(()=>{if(active)setRevocations([])})
      .finally(()=>{if(active)setRevLoading(false)});
    return ()=>{active=false};
  },[id]);

  const selected=devices.find(d=>d.id===id)||null;
  const hasActive=Number(selected?.has_credential||0)>0||!!token;

  async function create(){
    if(!id)return;
    setError('');setMsg('');setToken('');setCopied(null);setBusy(true);
    try{
      const result=await api<{token:string}>(`/devices/${id}/credential`,{method:'POST'});
      setToken(result.token);
      setMsg('New gateway bearer token issued. Previous tokens for this reader are now invalid.');
      onChanged?.();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  async function revoke(e:FormEvent){
    e.preventDefault();
    if(!id||!revokeReason.trim())return;
    setError('');setMsg('');setRevoking(true);
    try{
      await api(`/devices/${id}/credential/revoke`,{method:'POST',body:JSON.stringify({reason:revokeReason.trim()})});
      setToken('');
      setRevokeReason('');
      setMsg('Gateway credential revoked immediately. This terminal cannot push punches until a new token is issued.');
      const list=await api<Revocation[]>(`/devices/${id}/credential/revocations`);
      setRevocations(list||[]);
      onChanged?.();
    }catch(err){setError((err as Error).message)}finally{setRevoking(false)}
  }

  async function copyText(text:string,kind:'token'|'snippet'){
    if(!text)return;
    try{await navigator.clipboard.writeText(text);setCopied(kind);setTimeout(()=>setCopied(null),2500)}catch{}
  }

  const origin=typeof window!=='undefined'?window.location.origin:'https://your-inattend-host';
  const method=((selected?.connection_method||'rest_api') as ConnectionMethod);
  let parsedCfg:{mssqlTable?:string}={};
  try{if(selected?.connection_config_json)parsedCfg=JSON.parse(selected.connection_config_json)||{}}catch{}
  const generated=selected?buildConnectionSnippet({
    origin,
    vendor:selected.vendor||'Custom',
    method:CONNECTION_METHOD_INFO[method]?method:'rest_api',
    serialNumber:selected.serial_number,
    code:selected.code,
    token,
    mssqlTable:parsedCfg.mssqlTable
  }):null;
  const snippet=token&&generated?generated.code:'';

  return <Panel title="Gateway credentials & revocation" sub="Issue, rotate, or revoke bearer tokens for biometric readers. Each reader has at most one active token.">
    <div className="panel-body">
      <div className="form-section">
        <h4>Target device</h4>
        <label>Select device
          <select value={id} onChange={e=>{setId(e.target.value);setToken('');setError('');setMsg('')}}>
            <option value="">Choose a registered device…</option>
            {devices.map(d=><option key={d.id} value={d.id}>{d.name} · {d.code}</option>)}
          </select>
        </label>
        {selected&&<div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap',paddingTop:4}}>
          <div style={{display:'flex',alignItems:'center',gap:8}}>
            <span className="muted" style={{fontSize:12}}>Credential status:</span>
            {hasActive?<Pill tone="ok">Active token</Pill>:<Pill tone="warn">No active token</Pill>}
          </div>
          <button type="button" className="button primary sm" disabled={!id||busy} onClick={()=>void create()}>
            <KeyRound size={13}/>{busy?'Issuing…':hasActive?'Rotate token':'Issue gateway token'}
          </button>
        </div>}
      </div>

      {error&&<div className="alert error" role="alert" style={{marginBottom:10}}>{error}</div>}
      {msg&&<div className="alert" role="status" style={{marginBottom:10}}>{msg}</div>}

      {token&&<div className="token-box" style={{marginBottom:12}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}}>
          <strong style={{fontSize:12}}>Copy bearer token now — shown once only</strong>
          <button type="button" className="button sm" onClick={()=>void copyText(token,'token')}>
            {copied==='token'?<><Check size={12}/>Copied</>:<><Copy size={12}/>Copy token</>}
          </button>
        </div>
        <input readOnly value={token} className="mono" onFocus={e=>e.currentTarget.select()} aria-label="Issued gateway token"/>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,marginTop:6,flexWrap:'wrap'}}>
          <span className="muted" style={{fontSize:11.5}}>{generated?.title||'Endpoint'}: <code className="mono">{generated?.endpoint||`POST ${origin}/api/devices/ingest`}</code></span>
          <button type="button" className="button sm" onClick={()=>void copyText(snippet,'snippet')}>
            {copied==='snippet'?<><Check size={12}/>Config copied</>:<><Copy size={12}/>Copy setup snippet</>}
          </button>
        </div>
        {snippet&&<pre className="code-block mono" style={{marginTop:8,fontSize:11}}>{snippet}</pre>}
      </div>}

      {selected&&hasActive&&<form onSubmit={revoke} className="form-section" style={{borderColor:'var(--bad-soft)'}}>
        <h4 style={{color:'var(--bad)'}}><ShieldAlert size={12} style={{display:'inline',marginRight:4,verticalAlign:'-1px'}}/>Emergency credential revocation</h4>
        <label>Audit reason
          <input value={revokeReason} onChange={e=>setRevokeReason(e.target.value)} required maxLength={500} placeholder="e.g. Reader decommissioned or gateway host replaced"/>
        </label>
        <div>
          <button type="submit" className="button danger sm" disabled={revoking||!revokeReason.trim()}>
            <ShieldOff size={13}/>{revoking?'Revoking…':'Revoke active token'}
          </button>
        </div>
      </form>}

      {selected&&<div style={{marginTop:12}}>
        <div style={{fontSize:11.5,fontWeight:700,textTransform:'uppercase',letterSpacing:'.05em',color:'var(--muted)',marginBottom:6}}>
          Revocation audit trail ({revocations.length})
        </div>
        {revLoading?<p className="muted" style={{fontSize:12,margin:0}}>Loading history…</p>:
          revocations.length===0?<p className="muted" style={{fontSize:12,margin:0}}>No credentials revoked for this reader.</p>:
          <ul className="timeline">
            {revocations.slice(0,5).map(r=><li key={r.id}>
              <b>Credential revoked</b>
              <small>{dateTime(r.revoked_at)} · {r.reason}</small>
            </li>)}
          </ul>}
      </div>}
    </div>
  </Panel>;
}
