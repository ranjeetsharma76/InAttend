import {useEffect,useState} from 'react';
import {api} from '../../api';

type Option={id:string;display_name:string;detail:string};
type Page={items:Option[];total:number;page:number;hasMore:boolean};
export function AccountOptionSelect({kind,name,value,onChange,exclude=[]}:{kind:'managers'|'outgoing'|'unlinked';name?:string;value?:string;onChange?:(id:string)=>void;exclude?:string[]}){
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1),[selected,setSelected]=useState<Option|null>(null),[data,setData]=useState<Page|null>(null),[error,setError]=useState('');
 useEffect(()=>{const timer=window.setTimeout(()=>{setQuery(search.trim());setPage(1)},250);return()=>window.clearTimeout(timer)},[search]);
 useEffect(()=>{const controller=new AbortController();setError('');const qs=new URLSearchParams({kind,page:String(page),pageSize:'25',...(query?{search:query}:{})});api<Page>(`/access/directory/options?${qs}`,{signal:controller.signal}).then(result=>{if(!controller.signal.aborted)setData(result)}).catch(err=>{if(!controller.signal.aborted){setData(null);setError((err as Error).message)}});return()=>controller.abort()},[kind,page,query]);
 useEffect(()=>{if(value==='')setSelected(null)},[value]);
 const options=data?.items||[],shown=selected&&!options.some(item=>item.id===selected.id)?[selected,...options]:options;
 return <div className="stack" style={{gap:6}}><input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by name or code" aria-label="Search options"/><select name={name} required value={selected?.id||''} aria-label="Select account or manager" onChange={e=>{const next=shown.find(item=>item.id===e.target.value)||null;setSelected(next);onChange?.(next?.id||'')}}><option value="">Select an option</option>{shown.filter(item=>!exclude.includes(item.id)).map(item=><option key={item.id} value={item.id}>{item.display_name} · {item.detail}</option>)}</select>{error?<small role="alert">{error}</small>:<div className="inline-actions"><button type="button" className="button sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page} · {data?.total??'…'} results</small><button type="button" className="button sm" disabled={!data?.hasMore} onClick={()=>setPage(p=>p+1)}>Next</button></div>}</div>;
}
