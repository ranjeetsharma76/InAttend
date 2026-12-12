import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Panel} from '../components/ui';

// Diagnostic only. Real device authentication and PUSH handshakes are not implemented.
export function MatrixPreview(){
 const [error,setError]=useState(''),[result,setResult]=useState('');
 async function preview(e:FormEvent<HTMLFormElement>){e.preventDefault();setError('');setResult('');try{
  const form=new FormData(e.currentTarget),query=new URLSearchParams(String(form.get('query')).replace(/^.*\?/,'').trim()),event:Record<string,string>={};
  for(const [key,value] of query){if(Object.hasOwn(event,key))throw new Error(`Duplicate parameter: ${key}`);event[key]=value}
  const data=await api<{event:unknown;note:string}>('/devices/matrix/preview',{method:'POST',body:JSON.stringify({event,offset:form.get('offset'),entryCode:form.get('entryCode'),exitCode:form.get('exitCode'),sequenceEpoch:form.get('sequenceEpoch')})});setResult(JSON.stringify(data.event,null,2));
 }catch(x){setError((x as Error).message)}}
 return <Panel className="block" title="Matrix COSEC event preview" sub="Diagnostic only. No connection, device handshake or punch is created."><form className="inner" onSubmit={preview}><label>Set-event query string<textarea name="query" required placeholder="device-type=...&serial-no=...&seq-no=...&evt_id=101&..."/></label><div className="grid g-2"><label>Device UTC offset<input name="offset" defaultValue="+05:30" required pattern="[+-][0-9]{2}:[0-9]{2}"/></label><label>Sequence epoch<input name="sequenceEpoch" required maxLength={32} placeholder="Configured rollover identifier"/></label><label>Entry code in field 3<input name="entryCode" required/></label><label>Exit code in field 3<input name="exitCode" required/></label></div><button className="button">Preview event</button>{error&&<p className="tone-bad" role="alert">{error}</p>}{result&&<><p className="muted">Converted evidence preview. Confirm codes and offset against the device configuration.</p><pre style={{overflow:'auto'}}>{result}</pre></>}</form></Panel>;
}
