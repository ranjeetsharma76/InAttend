import {Activity,AlertTriangle,CalendarDays,CheckCircle2,ChevronRight,Clock3,Database,ShieldCheck,Users,Wallet,X,type LucideIcon} from 'lucide-react';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {num} from '../lib/format';

// Shared dashboard framework: every workspace composes these widgets instead of bespoke pages.

export function useData<T>(load:()=>Promise<T>,deps:unknown[]){
 const [data,setData]=useState<T|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[at,setAt]=useState<Date|null>(null);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 const run=useCallback(async()=>{setLoading(true);setError('');try{setData(await load());setAt(new Date())}catch(e){setError((e as Error).message)}finally{setLoading(false)}},deps);
 useEffect(()=>{void run()},[run]);
 return {data,error,loading,reload:run,refreshedAt:at};
}

export function PageHeader({title,tag,sub,actions}:{title:ReactNode;tag?:string;sub?:ReactNode;actions?:ReactNode}){
 return <div className="page-head"><div><h1>{title}{tag&&<span className="tag">{tag}</span>}</h1>{sub&&<p>{sub}</p>}</div>{actions&&<div className="head-actions">{actions}</div>}</div>;
}

export function Panel({title,sub,actions,children,className='',id}:{title?:ReactNode;sub?:ReactNode;actions?:ReactNode;children:ReactNode;className?:string;id?:string}){
 return <section className={`panel ${className}`} id={id} aria-label={typeof title==='string'?title:undefined}>{(title||actions)&&<div className="panel-head"><div>{title&&<h2>{title}</h2>}{sub&&<p>{sub}</p>}</div>{actions}</div>}{children}</section>;
}

export type Tone='ok'|'warn'|'bad'|'info'|'accent'|'violet'|undefined;
export type KpiItem={label:string;value:number|string|null|undefined;sub?:ReactNode;tone?:Tone;onClick?:()=>void;title?:string;icon?:LucideIcon};
function kpiIcon(label:string):LucideIcon{const v=label.toLowerCase();if(/people|employee|team|headcount|users|workforce/.test(v))return Users;if(/hour|time|punch|late|duration/.test(v))return Clock3;if(/leave|holiday|day|period/.test(v))return CalendarDays;if(/approval|security|health|exception/.test(v))return ShieldCheck;if(/balance|payroll/.test(v))return Wallet;if(/database|device|session/.test(v))return Database;return Activity}
// A null value means "not tracked by the application" and is never shown as zero.
export function Kpis({items,label}:{items:KpiItem[];label:string}){
 return <div className={`kpis ${items.length===6?'kpis-six':''}`} role="group" aria-label={label}>{items.map((k,i)=>{const Icon=k.icon||kpiIcon(k.label),badge=k.tone||(['info','ok','warn','violet'] as const)[i%4];const body=<><span className={`kpi-icon badge-${badge}`} aria-hidden="true"><Icon size={20} strokeWidth={1.5}/></span><span className="kpi-content">{k.value===null||k.value===undefined?<span className="val na">Not tracked</span>:<span className="val">{typeof k.value==='number'?num(k.value):k.value}</span>}<span className="lbl">{k.label}{k.onClick&&<ChevronRight size={14} aria-hidden="true"/>}</span>{k.sub&&<span className="sub">{k.sub}</span>}</span></>;
  return k.onClick?<button key={k.label} className={`kpi kpi-tone-${badge}`} onClick={k.onClick} title={k.title||`Open ${k.label}`}>{body}</button>:<div key={k.label} className={`kpi kpi-tone-${badge}`} title={k.title}>{body}</div>})}</div>;
}

export const Pill=({tone,children}:{tone?:Tone|'neutral';children:ReactNode})=><span className={`pill ${tone||''}`}>{children}</span>;
export const statusTone=(s:string):Tone=>s==='Approved'?'ok':s==='Rejected'?'bad':s==='Pending'?'warn':undefined;

export type AttentionItem={id:string;text:ReactNode;action?:string;onAction?:()=>void;severity?:'warn'|'bad'};
// Rendered only when genuine actionable items exist (spec: no permanent empty alert areas).
export function Attention({items,title='Needs your attention'}:{items:AttentionItem[];title?:string}){
 if(!items.length)return null;
 return <section className="panel attention" aria-label={title}><div className="panel-head"><h2>{title}</h2><span className="pill warn">{items.length}</span></div><ul>{items.map(i=><li key={i.id} className={i.severity==='bad'?'bad':''}><span className="why"><AlertTriangle size={15}/>{i.text}</span>{i.onAction&&<button className="link" onClick={i.onAction}>{i.action||'Open'}<ChevronRight size={13}/></button>}</li>)}</ul></section>;
}
export const AllClear=({text='Everything is up to date. No action needed.'}:{text?:string})=><div className="all-clear" role="status"><CheckCircle2 size={16}/>{text}</div>;

export type QuickAction={label:string;icon:LucideIcon;onClick:()=>void};
export function QuickActions({items}:{items:QuickAction[]}){
 return <Panel title="Quick actions"><div className="quick">{items.map(a=><button key={a.label} onClick={a.onClick}><a.icon size={19}/>{a.label}</button>)}</div></Panel>;
}

export function Loading({rows=3}:{rows?:number}){return <div className="panel-body" role="status" aria-label="Loading" style={{display:'grid',gap:8}}>{Array.from({length:rows},(_,i)=><div key={i} className="skeleton" style={{width:`${90-i*15}%`}}/>)}</div>}
export function ErrorState({error,retry}:{error:string;retry?:()=>void}){return <div className="panel-body"><div className="alert error" role="alert">{error}</div>{retry&&<button className="button sm" onClick={retry}>Retry</button>}</div>}

export type GridColumn<T>={id:string;label:string;render:(row:T)=>ReactNode};
// Shared semantic table wrapper. Paging and search remain controlled by the consuming screen.
export function DataGrid<T>({label,columns,rows,rowKey,empty}:{label:string;columns:GridColumn<T>[];rows:T[];rowKey:(row:T)=>string;empty:string}){
 return <div className="table-scroll" role="region" aria-label={label} tabIndex={0}><table><thead><tr>{columns.map(c=><th scope="col" key={c.id}>{c.label}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={rowKey(row)}>{columns.map(c=><td key={c.id}>{c.render(row)}</td>)}</tr>)}{!rows.length&&<tr><td colSpan={columns.length} className="empty">{empty}</td></tr>}</tbody></table></div>;
}

export function Tabs<T extends string>({value,onChange,items,label}:{value:T;onChange:(v:T)=>void;items:{id:T;label:string;icon?:LucideIcon}[];label:string}){
 return <div className="tabs-pill" role="tablist" aria-label={label}>{items.map(t=><button key={t.id} role="tab" aria-selected={value===t.id} onClick={()=>onChange(t.id)}>{t.icon&&<t.icon size={14}/>}{t.label}</button>)}</div>;
}

// Focused popup workflow (reference: AssetPlus edit dialogs). Native <dialog> gives focus trapping and Esc.
export function Dialog({open,onClose,title,sub,children,footer,wide}:{open:boolean;onClose:()=>void;title:string;sub?:string;children:ReactNode;footer?:ReactNode;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;if(!d)return;if(open&&!d.open)d.showModal();if(!open&&d.open)d.close()},[open]);
 return <dialog ref={ref} className="dlg" style={wide?{width:'min(860px,calc(100vw - 32px))'}:undefined} onClose={onClose} onCancel={e=>{e.preventDefault();onClose()}} aria-label={title}>{open&&<><div className="dlg-head"><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div><button className="button ghost sm" onClick={onClose} aria-label="Close"><X size={16}/></button></div><div className="dlg-body">{children}</div>{footer&&<div className="dlg-foot">{footer}</div>}</>}</dialog>;
}

export function Refreshed({at,onRefresh}:{at:Date|null;onRefresh:()=>void}){return <button className="button sm ghost" onClick={onRefresh} title="Refresh">{at?`Updated ${at.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}`:'Refresh'}</button>}

// Client-side paging for bounded lists, using the user's default page size.
export function usePaged<T>(rows:T[],pageSize:number){const [page,setPage]=useState(0),[size,setSize]=useState(pageSize);useEffect(()=>setSize(pageSize),[pageSize]);const pages=Math.max(1,Math.ceil(rows.length/size)),p=Math.min(page,pages-1);return {list:rows.slice(p*size,p*size+size),page:p,pages,size,setPage,setSize,total:rows.length}}
export function Pager({p}:{p:{page:number;pages:number;size:number;total:number;setPage:(n:number)=>void;setSize:(n:number)=>void}}){
 const from=p.total?p.page*p.size+1:0,to=Math.min(p.total,(p.page+1)*p.size);
 return <div className="pager"><span>Showing {num(from)}–{num(to)} of {num(p.total)}</span><span className="nav"><label style={{margin:0,display:'flex',gap:6,alignItems:'center',fontWeight:500}}>Rows<select value={p.size} onChange={e=>{p.setSize(Number(e.target.value));p.setPage(0)}}>{[10,25,50,100].map(n=><option key={n}>{n}</option>)}</select></label><button className="button sm" disabled={p.page===0} onClick={()=>p.setPage(p.page-1)} aria-label="Previous page">‹</button>Page {p.page+1} / {p.pages}<button className="button sm" disabled={p.page>=p.pages-1} onClick={()=>p.setPage(p.page+1)} aria-label="Next page">›</button></span></div>;
}
// Grid search text is remembered for the browser session (cleared by "Reset grid" in preferences).
export function useGridSearch(key:string){const k='inattend.grid.'+key;const [q,setQ]=useState(()=>{try{return sessionStorage.getItem(k)||''}catch{return ''}});useEffect(()=>{try{q?sessionStorage.setItem(k,q):sessionStorage.removeItem(k)}catch{}},[k,q]);return [q,setQ] as const}
