import {useEffect,useState} from 'react';
import {api} from '../api';
import {useApp} from '../lib/context';

type Option={id:string;employee_number:string;display_name:string};
type Page={items:Option[];total:number;page:number;pageSize:number;hasMore:boolean};

export function EmployeeOptionSelect({name,onChange,required=true,emptyLabel='Select employee',value}:{name:string;onChange?:(id:string)=>void;required?:boolean;emptyLabel?:string;value?:string}){
 const {workspace}=useApp();
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1);
 const [result,setResult]=useState<Page|null>(null),[selected,setSelected]=useState<Option|null>(null),[error,setError]=useState('');
 useEffect(()=>{if(value==='')setSelected(null)},[value]);
 useEffect(()=>{if(!value||selected?.id===value)return;const controller=new AbortController();api<Page>(`/directory/options?ids=${encodeURIComponent(value)}${workspace==='manager'?'&workspace=manager':''}`,{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setSelected(data.items[0]||null)}).catch(()=>{});return()=>controller.abort()},[value,workspace]);
 useEffect(()=>{const timer=window.setTimeout(()=>{setQuery(search.trim());setPage(1)},250);return()=>window.clearTimeout(timer)},[search]);
 useEffect(()=>{const controller=new AbortController();setError('');
  const params=new URLSearchParams({page:String(page),pageSize:'25',status:'Active',...(query?{q:query}:{}),...(workspace==='manager'?{workspace:'manager'}:{})});
  api<Page>(`/directory/options?${params}`,{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setResult(data)}).catch(e=>{if(!controller.signal.aborted){setResult(null);setError((e as Error).message)}});
  return()=>controller.abort();
 },[page,query,workspace]);
 const items=result?.items||[];const shown=selected&&!items.some(item=>item.id===selected.id)?[selected,...items]:items;
 return <div className="stack" style={{gap:6}}>
  <input type="search" value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search employees" placeholder="Search employees"/>
  <select name={name} required={required} value={selected?.id||''} onChange={e=>{setSelected(shown.find(item=>item.id===e.target.value)||null);onChange?.(e.target.value)}} aria-label="Employee">
   <option value="">{emptyLabel}</option>{shown.map(item=><option key={item.id} value={item.id}>{item.display_name} · {item.employee_number}</option>)}
  </select>
  {error?<small role="alert">{error}</small>:<div className="inline-actions"><button type="button" className="button sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</button><small>Page {page} · {result?.total??'…'} employees</small><button type="button" className="button sm" disabled={!result?.hasMore} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
 </div>;
}
