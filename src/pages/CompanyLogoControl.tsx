import {ImagePlus,Trash2} from 'lucide-react';
import {useEffect,useRef,useState,type ChangeEvent} from 'react';
import {api} from '../api';
import {CompanyBrandMark,type CompanyBranding} from '../components/brand/CompanyBrandMark';
import {useApp} from '../lib/context';

type LogoKey='logoDataUrl'|'shortLogoDataUrl';
export function CompanyLogoControl(){
 const {can,companyId,companyName,companyBranding,reloadIdentity}=useApp();
 const canEdit=can('settings.org')||can('company.configure')||can('access.admins');
 const [branding,setBranding]=useState<CompanyBranding>(companyBranding||{});
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const mainInput=useRef<HTMLInputElement>(null),shortInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{setBranding(companyBranding||{});setMessage('');setError('')},[companyId,companyBranding]);
 async function save(key:LogoKey,value:string|null){
  setBusy(true);setError('');setMessage('');
  try{const result=await api<{branding:CompanyBranding}>('/org/settings/branding',{method:'PUT',body:JSON.stringify({[key]:value})});setBranding(result.branding);reloadIdentity();setMessage('Company branding updated.');}
  catch(e){setError((e as Error).message||'Could not update the company logo.');}
  finally{setBusy(false)}
 }
 function select(key:LogoKey,e:ChangeEvent<HTMLInputElement>){
  const file=e.target.files?.[0];e.target.value='';if(!file)return;
  if(!/^image\/(png|webp)$/i.test(file.type)||file.size>512*1024){setError('Choose a PNG or WebP image no larger than 512 KB.');return;}
  const reader=new FileReader();reader.onload=()=>{if(typeof reader.result==='string')void save(key,reader.result)};
  reader.onerror=()=>setError('Could not read the selected image.');reader.readAsDataURL(file);
 }
 function row(key:LogoKey,title:string,description:string){
  const value=branding[key],input=key==='logoDataUrl'?mainInput:shortInput;
  return <div className="company-logo-row" key={key}>
   {value?<CompanyBrandMark companyName={companyName} logoDataUrl={value} variant="hero" size={44}/>:<span className="company-logo-placeholder" aria-hidden="true"><ImagePlus size={18}/></span>}
   <div className="company-logo-setup-copy"><strong>{title}</strong><small>{description}</small></div>
   {canEdit&&<div className="inline-actions">
    <input ref={input} className="sr-only" tabIndex={-1} type="file" accept="image/png,image/webp" disabled={busy} onChange={e=>select(key,e)}/>
    <button type="button" className="button sm" disabled={busy} onClick={()=>input.current?.click()}><ImagePlus size={14}/>{value?'Replace':'Upload'} {key==='logoDataUrl'?'logo':'short logo'}</button>
    {value&&<button type="button" className="button sm" disabled={busy} onClick={()=>void save(key,null)}><Trash2 size={14}/>Remove</button>}
   </div>}
  </div>;
 }
 return <div className="company-logo-setup">
  {row('logoDataUrl','Company logo','Sign-in, top bar and documents · PNG or WebP, max 512 KB')}
  {row('shortLogoDataUrl','Short logo (optional)','Company selector · PNG or WebP, max 512 KB')}
  {!canEdit&&<small>Only an authorized administrator can change these logos.</small>}
  {message&&<small role="status">{message}</small>}{error&&<small role="alert" className="tone-bad">{error}</small>}
 </div>;
}
