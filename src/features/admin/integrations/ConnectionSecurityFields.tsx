import {CheckCircle2,Info,ShieldAlert} from 'lucide-react';
type Props={enabled:boolean;hasKey:boolean;publicKey:string;privateRef:string;testMsg:{ok:boolean;text:string}|null;onPublicKey:(value:string)=>void;onPrivateRef:(value:string)=>void};
export function ConnectionSecurityFields(p:Props){
 return <>
  {p.enabled&&<div className="space-y-2 border border-slate-200 rounded-lg p-3 bg-slate-50"><div className="flex items-start gap-2 text-xs text-slate-600"><Info size={14} className="shrink-0 mt-0.5 text-teal-700"/><span>SuccessFactors Integration Center requires SF-generated SSH auth keys, while outbound PGP keys should be generated externally so your app holds the private key to decrypt.</span></div><label className="field"><span>Outbound Armored PGP Public Key {p.hasKey?'(Configured)':''}</span><textarea rows={3} className="mono text-xs" value={p.publicKey} onChange={e=>p.onPublicKey(e.target.value)} placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"/></label><label className="field"><span>Inbound PGP Private Key Env Reference</span><input className="mono" value={p.privateRef} onChange={e=>p.onPrivateRef(e.target.value)} placeholder="SF_PGP_PRIVATE_KEY"/></label></div>}
  {p.testMsg&&<div className={`text-xs p-2.5 rounded border flex items-center gap-2 ${p.testMsg.ok?'bg-teal-50 border-teal-200 text-teal-900':'bg-red-50 border-red-200 text-red-800'}`}>{p.testMsg.ok?<CheckCircle2 size={14}/>:<ShieldAlert size={14}/>}<span>{p.testMsg.text}</span></div>}
 </>;
}
