import {Activity,AlertTriangle,ArrowDown,ArrowUp,ArrowUpDown,CalendarDays,CheckCircle2,ChevronRight,Clock3,Database,ShieldCheck,Users,Wallet,X,type LucideIcon} from 'lucide-react';
import {useCallback,useEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {useApp} from '../lib/context';
import {num} from '../lib/format';
import {extractNodeText,type ExportValue} from '../lib/tableExport';
import {ExportMenu} from './ExportMenu';

// Shared dashboard framework: every workspace composes these widgets instead of bespoke pages.

export function useData<T>(load:()=>Promise<T>,deps:unknown[]){
 const [data,setData]=useState<T|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[at,setAt]=useState<Date|null>(null);
 const generation=useRef(0);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 const run=useCallback(async()=>{const current=++generation.current;setLoading(true);setError('');try{const value=await load();if(current===generation.current){setData(value);setAt(new Date())}}catch(e){if(current===generation.current)setError((e as Error).message)}finally{if(current===generation.current)setLoading(false)}},deps);
 useEffect(()=>{void run();return()=>{generation.current++}},[run]);
 return {data,error,loading,reload:run,refreshedAt:at};
}

export function PageContainer({children,className='',id='main'}:{children:ReactNode;className?:string;id?:string}){
 return <main id={id} className={`page page-container${className?` ${className}`:''}`}>{children}</main>;
}

export function PageHeader({title,tag,sub,actions}:{title:ReactNode;tag?:string;sub?:ReactNode;actions?:ReactNode}){
 return <div className="page-head"><div><h1>{title}{tag&&<span className="tag">{tag}</span>}</h1>{sub&&<p>{sub}</p>}</div>{actions&&<div className="head-actions">{actions}</div>}</div>;
}

export function Panel({title,sub,actions,children,className='',id}:{title?:ReactNode;sub?:ReactNode;actions?:ReactNode;children:ReactNode;className?:string;id?:string}){
 return <section className={`panel ${className}`} id={id} aria-label={typeof title==='string'?title:undefined}>{(title||actions)&&<div className="panel-head"><div>{title&&<h2>{title}</h2>}{sub&&<p>{sub}</p>}</div>{actions}</div>}{children}</section>;
}

export type Tone='ok'|'warn'|'bad'|'info'|'accent'|'violet'|'neutral'|undefined;
export type KpiItem={label:string;value:number|string|null|undefined;sub?:ReactNode;tone?:Tone;onClick?:()=>void;title?:string;icon?:LucideIcon};
function kpiIcon(label:string):LucideIcon{const v=label.toLowerCase();if(/people|employee|team|headcount|users|workforce/.test(v))return Users;if(/hour|time|punch|late|duration/.test(v))return Clock3;if(/leave|holiday|day|period/.test(v))return CalendarDays;if(/approval|security|health|exception/.test(v))return ShieldCheck;if(/balance|payroll/.test(v))return Wallet;if(/database|device|session/.test(v))return Database;return Activity}

interface ParsedMetric{
  target:number;
  decimals:number;
  prefix:string;
  suffix:string;
  useGrouping:boolean;
}

function parseAnimatableMetric(value:number|string):ParsedMetric|null{
  if(typeof value==='number'){
    if(!Number.isFinite(value))return null;
    const dec=Number.isInteger(value)?0:Math.min(2,(String(value).split('.')[1]||'').length);
    return {target:value,decimals:dec,prefix:'',suffix:'',useGrouping:true};
  }
  const trimmed=String(value).trim();
  // Skip dates, timestamps, ratios, or multi-number strings (e.g. "09:15", "2026-04-01", "12 / 15")
  if(!trimmed||/[:/]/.test(trimmed)||/^\d{4}-\d{2}/.test(trimmed))return null;
  const match=trimmed.match(/^([^\d\-+]*)([-+]?\d[\d,]*(?:\.\d+)?)([^\d]*)$/);
  if(!match)return null;
  const [,prefix,rawNum,suffix]=match;
  const cleaned=rawNum.replace(/,/g,'');
  const parsed=Number(cleaned);
  if(!Number.isFinite(parsed))return null;
  const dec=cleaned.includes('.')?Math.min(2,cleaned.split('.')[1].length):0;
  return {target:parsed,decimals:dec,prefix,suffix,useGrouping:rawNum.includes(',')||Math.abs(parsed)>=1000};
}

function formatAnimatedMetric(val:number,spec:ParsedMetric):string{
  const rounded=spec.decimals>0?Number(val.toFixed(spec.decimals)):Math.round(val);
  let formatted:string;
  if(spec.useGrouping){
    formatted=spec.decimals>0
      ?rounded.toLocaleString('en-IN',{minimumFractionDigits:spec.decimals,maximumFractionDigits:spec.decimals})
      :num(rounded);
  }else{
    formatted=spec.decimals>0?rounded.toFixed(spec.decimals):String(rounded);
  }
  return `${spec.prefix}${formatted}${spec.suffix}`;
}

function AnimatedKpiValue({value}:{value:number|string}){
  const parsed=useMemo(()=>parseAnimatableMetric(value),[value]);
  const prevRef=useRef<number>(0);
  const [display,setDisplay]=useState<string>(()=>{
    if(!parsed)return typeof value==='number'?num(value):value;
    if(typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
      return formatAnimatedMetric(parsed.target,parsed);
    }
    return formatAnimatedMetric(0,parsed);
  });

  useEffect(()=>{
    if(!parsed){
      setDisplay(typeof value==='number'?num(value):value);
      return;
    }
    const reduced=typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if(reduced||parsed.target===prevRef.current){
      prevRef.current=parsed.target;
      setDisplay(formatAnimatedMetric(parsed.target,parsed));
      return;
    }
    const from=prevRef.current;
    const to=parsed.target;
    const duration=540;
    const start=performance.now();
    let raf=0;
    const tick=(now:number)=>{
      const elapsed=now-start;
      const t=Math.min(1,elapsed/duration);
      const eased=1-Math.pow(1-t,3);
      const current=from+(to-from)*eased;
      setDisplay(formatAnimatedMetric(t>=1?to:current,parsed));
      if(t<1){
        raf=requestAnimationFrame(tick);
      }else{
        prevRef.current=to;
      }
    };
    raf=requestAnimationFrame(tick);
    return()=>{cancelAnimationFrame(raf);prevRef.current=to;};
  },[parsed,value]);

  return <span className="val">{display}</span>;
}

// A null value means "not tracked by the application" and is never shown as zero.
export function Kpis({items,label='Key metrics'}:{items:KpiItem[];label?:string}){
 return <div className="kpis" role="group" aria-label={label}>{items.map((k,i)=>{
   const Icon=k.icon||kpiIcon(k.label),badge=k.tone||(['info','neutral','warn','violet','accent'] as const)[i%5];
   const style={'--kpi-i':i} as CSSProperties;
   const body=<><span className={`kpi-icon badge-${badge}`} aria-hidden="true"><Icon size={22} strokeWidth={2}/></span><span className="kpi-content">{k.value===null||k.value===undefined?<span className="val na">Not tracked</span>:<AnimatedKpiValue value={k.value}/>}<span className="lbl">{k.label}{k.onClick&&<ChevronRight size={14} aria-hidden="true"/>}</span>{k.sub&&<span className="sub">{k.sub}</span>}</span></>;
   return k.onClick
     ?<button key={k.label} className={`kpi kpi-enter kpi-tone-${badge}`} style={style} onClick={k.onClick} title={k.title||`Open ${k.label}`}>{body}</button>
     :<div key={k.label} className={`kpi kpi-enter kpi-tone-${badge}`} style={style} title={k.title}>{body}</div>;
 })}</div>;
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

export function Loading({rows=6,variant='table',cols=5}:{rows?:number;variant?:'lines'|'table';cols?:number}){
 if(variant==='lines'){
  return <div className="panel-body" role="status" aria-label="Loading" style={{display:'grid',gap:10}}>{Array.from({length:rows},(_,i)=><div key={i} className="skeleton" style={{width:`${Math.max(38,92-i*11)}%`}}/>)}</div>;
 }
 return <div className="data-grid-wrap" role="status" aria-label="Loading table data">
  <div className="table-scroll">
   <table className="skeleton-table" aria-hidden="true">
    <thead><tr>{Array.from({length:cols},(_,c)=><th key={c}><div className="skeleton skeleton-th" style={{width:`${55+(c%3)*14}%`}}/></th>)}</tr></thead>
    <tbody>{Array.from({length:rows},(_,r)=><tr key={r} className="skeleton-row">{Array.from({length:cols},(_,c)=><td key={c}><div className="skeleton skeleton-cell" style={{width:`${48+((r+c)%4)*13}%`}}/></td>)}</tr>)}</tbody>
   </table>
  </div>
 </div>;
}
export function PageLoader(){
 return <div className="page-loader" role="status" aria-label="Loading view">
  <div className="page-head" aria-hidden="true">
   <div style={{display:'grid',gap:8,width:'min(420px,100%)'}}>
    <div className="skeleton" style={{height:22,width:'58%'}}/>
    <div className="skeleton" style={{height:12,width:'86%'}}/>
   </div>
   <div className="skeleton" style={{height:32,width:132,borderRadius:7}}/>
  </div>
  <div className="kpis">{[0,1,2,3].map(i=><div key={i} className="kpi"><div className="skeleton" style={{width:44,height:44,borderRadius:11,flex:'0 0 44px'}}/><div style={{flex:1,display:'grid',gap:8}}><div className="skeleton" style={{height:22,width:'55%'}}/><div className="skeleton" style={{height:12,width:'75%'}}/></div></div>)}</div>
  <div className="panel"><Loading rows={6} cols={5}/></div>
 </div>;
}
export function ErrorState({error,retry}:{error:string;retry?:()=>void}){return <div className="panel-body"><div className="alert error" role="alert">{error}</div>{retry&&<button className="button sm" onClick={retry}>Retry</button>}</div>}

export type GridColumn<T>={
 id:string;
 label:string;
 render:(row:T)=>ReactNode;
 exportValue?:(row:T)=>ExportValue;
 exportExclude?:boolean;
 sortBy?:(row:T)=>string|number|null|undefined;
 sticky?:'left'|'right';
 stickyOffset?:number;
 width?:number|string;
 minWidth?:number|string;
 maxWidth?:number|string;
};

const EXPORT_WORKSPACES=new Set(['manager','hr','ops','site','system']);
const ACTION_COL_RE=/^(action|actions|inspect|select)$/i;

function compareSortVals(a:string|number|null|undefined,b:string|number|null|undefined):number{
 if(a===b)return 0;
 if(a===null||a===undefined||a==='')return 1;
 if(b===null||b===undefined||b==='')return -1;
 if(typeof a==='number'&&typeof b==='number')return a-b;
 return String(a).localeCompare(String(b),undefined,{numeric:true,sensitivity:'base'});
}

// Shared semantic table wrapper with optional sorting, loading skeleton rows, stable min-height, and automatic CSV/PDF export.
export function DataGrid<T>({label,columns,rows,rowKey,empty,loading,skeletonRows=6,compact,minHeight,exportable,exportRows,exportTitle,exportSubtitle,exportFilename}:{
 label:string;
 columns:GridColumn<T>[];
 rows:T[];
 rowKey:(row:T)=>string;
 empty:string;
 loading?:boolean;
 skeletonRows?:number;
 compact?:boolean;
 minHeight?:number|string;
 exportable?:boolean;
 exportRows?:T[];
 exportTitle?:string;
 exportSubtitle?:string;
 exportFilename?:string;
}){
 const {workspace}=useApp();
 const [sort,setSort]=useState<{id:string;dir:'asc'|'desc'}|null>(null);

 const activeSortCol=useMemo(()=>sort?columns.find(c=>c.id===sort.id&&c.sortBy):undefined,[columns,sort]);

 const sortList=useCallback((list:T[])=>{
  if(!activeSortCol?.sortBy||!sort)return list;
  const getter=activeSortCol.sortBy;
  const mult=sort.dir==='asc'?1:-1;
  return [...list].sort((a,b)=>compareSortVals(getter(a),getter(b))*mult);
 },[activeSortCol,sort]);

 const displayRows=useMemo(()=>sortList(rows),[rows,sortList]);
 const sourceRows=exportRows??rows;

 const exportCols=useMemo(()=>columns.filter(c=>
  !c.exportExclude&&c.label.trim().length>0&&!ACTION_COL_RE.test(c.label.trim())&&!ACTION_COL_RE.test(c.id)
 ),[columns]);

 const allowExport=!loading&&(exportable===true||(exportable!==false&&EXPORT_WORKSPACES.has(workspace)&&sourceRows.length>0&&exportCols.length>0));

 const toggleSort=(colId:string)=>{
  setSort(cur=>{
   if(!cur||cur.id!==colId)return {id:colId,dir:'asc'};
   if(cur.dir==='asc')return {id:colId,dir:'desc'};
   return null;
  });
 };

 const buildDataset=useCallback(()=>{
  const sorted=sortList(sourceRows);
  return {
   title:exportTitle||label,
   subtitle:exportSubtitle,
   filename:exportFilename||exportTitle||label,
   headers:exportCols.map(c=>c.label),
   rows:sorted.map(row=>exportCols.map(c=>c.exportValue?c.exportValue(row):extractNodeText(c.render(row))))
  };
 },[exportCols,exportFilename,exportSubtitle,exportTitle,label,sortList,sourceRows]);

 const wrapStyle=minHeight!==undefined?{minHeight}:undefined;

 const hasStickyCols=useMemo(()=>columns.some(c=>Boolean(c.sticky)),[columns]);
 const firstRightStickyIdx=useMemo(()=>columns.findIndex(c=>c.sticky==='right'),[columns]);

 const colMeta=useCallback((c:GridColumn<T>,idx:number):{className?:string;style?:CSSProperties}=>{
  const s:CSSProperties={};
  if(c.width!==undefined){s.width=c.width;s.minWidth=c.minWidth??c.width;s.maxWidth=c.maxWidth??c.width;}
  else{
   if(c.minWidth!==undefined)s.minWidth=c.minWidth;
   if(c.maxWidth!==undefined)s.maxWidth=c.maxWidth;
  }
  if(c.sticky==='left'){
   if(c.stickyOffset!==undefined)s.left=c.stickyOffset;
   return {className:'col-sticky-l',style:Object.keys(s).length?s:undefined};
  }
  if(c.sticky==='right'){
   s.right=c.stickyOffset??0;
   const cls=idx===firstRightStickyIdx?'col-sticky-r col-sticky-r-edge':'col-sticky-r';
   return {className:cls,style:s};
  }
  return {style:Object.keys(s).length?s:undefined};
 },[firstRightStickyIdx]);

 return <div className={`data-grid-wrap${compact?' is-compact':''}`} style={wrapStyle}>
  {allowExport&&<div className="grid-tools-bar">
   <span className="muted grid-tools-count">{num(sourceRows.length)} {sourceRows.length===1?'record':'records'}</span>
   <ExportMenu
    compact
    title={exportTitle||label}
    subtitle={exportSubtitle}
    filename={exportFilename||exportTitle||label}
    rowCount={sourceRows.length}
    getDataset={buildDataset}
   />
  </div>}
  <div className="table-scroll" role="region" aria-label={label} aria-busy={loading||undefined} tabIndex={0}>
   <table className={hasStickyCols?'table-sticky-lr':undefined}>
    <thead>
     <tr>
      {columns.map((c,ci)=>{
       const isSorted=sort?.id===c.id;
       const meta=colMeta(c,ci);
       return <th
        scope="col"
        key={c.id}
        className={meta.className}
        style={meta.style}
        aria-sort={c.sortBy?(isSorted?(sort?.dir==='asc'?'ascending':'descending'):'none'):undefined}
       >
        {c.sortBy
         ?<button type="button" className={`sort-btn${isSorted?' active':''}`} onClick={()=>toggleSort(c.id)}>
          <span>{c.label}</span>
          {isSorted?(sort?.dir==='asc'?<ArrowUp size={12} aria-hidden="true"/>:<ArrowDown size={12} aria-hidden="true"/>):<ArrowUpDown size={12} className="sort-idle" aria-hidden="true"/>}
         </button>
         :c.label}
       </th>;
      })}
     </tr>
    </thead>
    <tbody>
     {loading
      ?Array.from({length:skeletonRows},(_,r)=><tr key={`sk-${r}`} className="skeleton-row" aria-hidden="true">
       {columns.map((c,ci)=>{
        const meta=colMeta(c,ci);
        return <td key={c.id} className={meta.className} style={meta.style}><div className="skeleton skeleton-cell" style={{width:`${46+((r+ci)%4)*14}%`}}/></td>;
       })}
      </tr>)
      :<>
       {displayRows.map(row=><tr key={rowKey(row)}>{columns.map((c,ci)=>{
        const meta=colMeta(c,ci);
        return <td key={c.id} className={meta.className} style={meta.style}>{c.render(row)}</td>;
       })}</tr>)}
       {!displayRows.length&&<tr><td colSpan={columns.length} className="empty">{empty}</td></tr>}
      </>}
    </tbody>
   </table>
  </div>
 </div>;
}

export function Tabs<T extends string>({value,onChange,items,label,compact}:{value:T;onChange:(v:T)=>void;items:{id:T;label:string;icon?:LucideIcon}[];label:string;compact?:boolean}){
 return <div className={`tabs-pill${compact?' is-compact':''}`} role="tablist" aria-label={label}>{items.map(t=><button key={t.id} type="button" role="tab" aria-selected={value===t.id} onClick={()=>onChange(t.id)}>{t.icon&&<t.icon size={13}/>}{t.label}</button>)}</div>;
}

// Focused popup workflow (reference: AssetPlus edit dialogs). Native <dialog> gives focus trapping and Esc.
export function Dialog({open,onClose,title,sub,pinnedTop,children,footer,wide,panelClassName}:{open:boolean;onClose:()=>void;title:string;sub?:string;pinnedTop?:ReactNode;children:ReactNode;footer?:ReactNode;wide?:boolean;panelClassName?:string}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;if(!d)return;if(open&&!d.open)d.showModal();if(!open&&d.open)d.close()},[open]);
 return <dialog ref={ref} className={`dlg${wide?' dlg-wide':''}${panelClassName?` ${panelClassName}`:''}`} style={wide&&!panelClassName?{width:'min(960px,calc(100vw - 32px))'}:undefined} onClose={onClose} onCancel={e=>{e.preventDefault();onClose()}} aria-label={title}>{open&&<><div className="dlg-head"><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div><button className="button ghost sm" onClick={onClose} aria-label="Close"><X size={16}/></button></div>{pinnedTop&&<div className="dlg-pinned">{pinnedTop}</div>}<div className="dlg-body">{children}</div>{footer&&<div className="dlg-foot">{footer}</div>}</>}</dialog>;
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
