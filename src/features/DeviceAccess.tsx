import { useState } from 'react';
import { api } from '../api';
type Device={id:string;name:string;code:string};
export function DeviceAccess({devices}:{devices:Device[]}) {
 const [id,setId]=useState(''),[token,setToken]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function create(){setError('');setToken('');setBusy(true);try{const result=await api<{token:string}>(`/devices/${id}/credential`,{method:'POST'});setToken(result.token)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <section className="panel form-panel block"><div className="panel-head"><div><h2>Device ingestion credential</h2><p>For a compatible gateway. Issuing a new credential replaces the previous one.</p></div></div><div className="inner"><label>Device<select value={id} onChange={e=>{setId(e.target.value);setToken('')}}><option value="">Select device</option>{devices.map(d=><option key={d.id} value={d.id}>{d.name} · {d.code}</option>)}</select></label><button className="button" disabled={!id||busy} onClick={()=>void create()}>Issue credential</button>{error&&<p role="alert">{error}</p>}{token&&<><label>Credential — copy now; it will not be shown again<input readOnly value={token} onFocus={e=>e.currentTarget.select()}/></label><p>Treat this credential as a password. See the device API documentation for the event format.</p></>}</div></section>
}
