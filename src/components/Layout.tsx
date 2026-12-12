import {Bell,Building2,CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight,KeyRound,LogOut,Menu,Moon,Search,SlidersHorizontal,Sun,Fingerprint} from 'lucide-react';
import {DisplayPreferences} from './DisplayPreferences';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {go,href} from '../lib/router';
import type {GlobalPrefs} from '../lib/prefs';
import {roleLabel,type Identity,type Workspace,type WorkspaceId} from '../lib/workspaces';
import {Dialog} from './ui';

export type Notice={id:string;text:string;workspace:WorkspaceId;page:string;params?:Record<string,string>;severity?:'warn'|'bad'};
const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

function usePopover(){const [open,setOpen]=useState(false);const ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!open)return;const off=(e:MouseEvent)=>{if(!ref.current?.contains(e.target as Node))setOpen(false)};const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false)};document.addEventListener('mousedown',off);document.addEventListener('keydown',esc);return()=>{document.removeEventListener('mousedown',off);document.removeEventListener('keydown',esc)}},[open]);
 return {open,setOpen,ref};}

export function Layout({identity,workspaces,workspace,page,prefs,orgDefaults,onPrefs,onSavePrefs,onOrgSaved,onCompany,notices,onLogout,children}:{identity:Identity;workspaces:Workspace[];workspace:Workspace;page:string;prefs:GlobalPrefs;orgDefaults:GlobalPrefs;onPrefs:(p:Partial<GlobalPrefs>)=>void;onSavePrefs:(p:GlobalPrefs)=>void;onOrgSaved:(p:GlobalPrefs)=>void;onCompany:(id:string)=>void;notices:Notice[];onLogout:()=>void;children:ReactNode}){
 const [menu,setMenu]=useState(false),[search,setSearch]=useState(false),[term,setTerm]=useState(''),[display,setDisplay]=useState(false);
 const ws=usePopover(),bell=usePopover(),me=usePopover(),co=usePopover();
 const collapsed=!!prefs.sidebarCollapsed,current=workspace.nav.find(n=>n.page===page)||workspace.nav[0];
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(true)}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[]);
 const destinations=useMemo(()=>workspaces.flatMap(w=>w.nav.map(n=>({w,n}))),[workspaces]);
 const found=destinations.filter(({w,n})=>`${n.label} ${w.label}`.toLowerCase().includes(term.trim().toLowerCase()));
 const sections=[...new Set(workspace.nav.map(n=>n.section))];
 const dark=document.documentElement.dataset.theme==='dark';
 const today=new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric'}).format(new Date());
 return <div className={`shell ${collapsed?'collapsed':''} ${menu?'menu-open':''}`}>
  <a className="skip" href="#main">Skip to content</a>
  <header className="topbar">
   <button className="icon-btn mobile-only" aria-label="Open navigation" onClick={()=>setMenu(true)}><Menu size={17}/></button>
   <a className="brand" href={href(workspace.id)}><span className="brand-mark"><Fingerprint size={16}/></span><span><b>InAttend</b><small>Workforce Management</small></span></a>
   <div className="center">
    <div className="pop-wrap" ref={ws.ref}>
     <button className="chip" aria-haspopup="menu" aria-expanded={ws.open} onClick={()=>ws.setOpen(!ws.open)}><workspace.icon size={14}/>{workspace.label}<ChevronDown size={13}/></button>
     {ws.open&&<div className="pop left" role="menu" style={{width:340}}><div className="pop-title">Active workspace</div><div className="pop-sub">Choose the context for dashboards and navigation. Access is still checked for every action.</div>
      {workspaces.map(w=><button key={w.id} role="menuitemradio" aria-checked={w.id===workspace.id} className="pop-item" onClick={()=>{ws.setOpen(false);onPrefs({workspace:w.id});go(w.id)}}><w.icon size={16}/><span><b>{w.label}</b><small>{w.description}</small></span>{w.id===workspace.id&&<Check size={15} className="check"/>}</button>)}</div>}
    </div>
    <div className="pop-wrap" ref={co.ref}>{identity.companies.length>1?<button className="chip hide-md" aria-haspopup="menu" aria-expanded={co.open} onClick={()=>co.setOpen(!co.open)} title="Company"><Building2 size={14}/>{identity.company.name}<ChevronDown size={13}/></button>:<span className="chip hide-md" title="Company"><Building2 size={14}/>{identity.company.name}</span>}
     {co.open&&<div className="pop left" role="menu" style={{width:300}}><div className="pop-title">Company</div><div className="pop-sub">Switch the legal entity you are working in. Your roles are checked separately in each company.</div>{identity.companies.map(c=><button key={c.id} role="menuitemradio" aria-checked={c.id===identity.company.id} className="pop-item" onClick={()=>{co.setOpen(false);if(c.id!==identity.company.id)onCompany(c.id)}}><Building2 size={15}/><span><b>{c.name}</b>{c.id===identity.homeCompanyId&&<small>Home company</small>}</span>{c.id===identity.company.id&&<Check size={15} className="check"/>}</button>)}</div>}
    </div>
    <span className="chip hide-md" title="Today"><CalendarDays size={14}/>{today}</span>
   </div>
   <span className="spacer"/>
   <button className="icon-btn" onClick={()=>setSearch(true)} aria-label="Search (Ctrl+K)"><Search size={15}/><span className="kbd-hint" style={{marginLeft:6}}><kbd>Ctrl K</kbd></span></button>
   <div className="pop-wrap" ref={bell.ref}>
    <button className="icon-btn" aria-label={`Notifications, ${notices.length} items`} aria-expanded={bell.open} onClick={()=>bell.setOpen(!bell.open)}><Bell size={15}/>{notices.length>0&&<span className="dot">{notices.length>99?'99+':notices.length}</span>}</button>
    {bell.open&&<div className="pop right" style={{width:340}}><div className="pop-title">Notifications</div>{notices.length?notices.map(n=><button key={n.id} className="pop-item" onClick={()=>{bell.setOpen(false);go(n.workspace,n.page,n.params)}}><Bell size={14}/><span><b>{n.text}</b><small>{workspaces.find(w=>w.id===n.workspace)?.label}</small></span></button>):<div className="pop-sub" style={{padding:'6px 10px 10px'}}>You're all caught up.</div>}</div>}
   </div>
   <button className="icon-btn" aria-label={dark?'Switch to light mode':'Switch to dark mode'} title={dark?'Light mode':'Dark mode'} onClick={()=>onPrefs({theme:dark?'light':'dark'})}>{dark?<Sun size={15}/>:<Moon size={15}/>}</button>
   <div className="pop-wrap" ref={me.ref}>
    <button className="profile-chip" aria-haspopup="menu" aria-expanded={me.open} onClick={()=>me.setOpen(!me.open)}><span className="avatar">{initials(identity.user.displayName)}</span><span className="who"><b>{identity.user.displayName}</b><small>{workspace.label}</small></span><ChevronDown size={13}/></button>
    {me.open&&<div className="pop right" role="menu" style={{width:290}}>
     <div className="pop-who"><b>{identity.user.displayName}</b><small>{identity.company.name} · {roleLabel(identity)}</small></div><hr/>
     {identity.user.hasEmployee&&<button className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('my','account')}}><KeyRound size={15}/><span><b>Change password</b></span></button>}
     <button className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);setDisplay(true)}}><SlidersHorizontal size={15}/><span><b>Display & grid preferences</b><small>Theme, palette, density, paging, number format</small></span></button><hr/>
     <button className="pop-item danger" role="menuitem" onClick={onLogout}><LogOut size={15}/><span><b>Sign out</b></span></button>
    </div>}
   </div>
  </header>
  {menu&&<button className="scrim" aria-label="Close navigation" onClick={()=>setMenu(false)}/>}
  <aside className="sidebar" aria-label="Main navigation">
   <div className="side-head"><span>NAVIGATION</span><button aria-label={collapsed?'Expand navigation':'Collapse navigation'} onClick={()=>onPrefs({sidebarCollapsed:!collapsed})}>{collapsed?<ChevronRight size={15}/>:<ChevronLeft size={15}/>}</button></div>
   <div className="side-ws"><div className="side-caption">Workspace</div>{workspaces.map(w=><button key={w.id} className={`side-link ${w.id===workspace.id?'active':''}`} onClick={()=>{setMenu(false);onPrefs({workspace:w.id});go(w.id)}}><w.icon size={16}/><span>{w.label}</span></button>)}</div>
   <nav>{sections.map(s=><div key={s}><div className="side-caption">{s}</div>{workspace.nav.filter(n=>n.section===s).map(n=><a key={n.page} className={`side-link ${n.page===current.page?'active':''}`} aria-current={n.page===current.page?'page':undefined} title={n.label} href={href(workspace.id,n.page)} onClick={()=>setMenu(false)}><n.icon size={16}/><span>{n.label}</span></a>)}</div>)}</nav>
   <div className="side-foot"><div className="row"><span>Workspace</span><b>{workspace.label}</b></div></div>
  </aside>
  <div className="content">
   <div className="crumbs"><nav aria-label="Breadcrumb"><a href={href(workspace.id)} style={{color:'inherit'}}>Home</a><ChevronRight size={12}/><span>{workspace.label}</span><ChevronRight size={12}/><b>{current.label}</b></nav>{identity.previewData&&<span className="preview-indicator">Preview data</span>}<span className="asof">{identity.company.name} · As of {today}</span></div>
   <main id="main" className="page">{children}</main>
  </div>
  <DisplayPreferences open={display} onClose={()=>setDisplay(false)} user={identity.user.displayName} effective={prefs} orgDefaults={orgDefaults} workspaces={workspaces} canSetOrg={identity.user.permissions.includes('settings.org')} onSave={onSavePrefs} onOrgSaved={onOrgSaved}/>
  <Dialog open={search} onClose={()=>{setSearch(false);setTerm('')}} title="Go to" sub="Search the pages available to you">
   <div className="palette" style={{margin:'0 -18px'}}><input autoFocus placeholder="Type a page or workspace…" value={term} onChange={e=>setTerm(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&found[0]){go(found[0].w.id,found[0].n.page);setSearch(false);setTerm('')}}} aria-label="Search pages"/>
    <ul>{found.map(({w,n})=><li key={w.id+n.page}><button className="pop-item" onClick={()=>{go(w.id,n.page);setSearch(false);setTerm('')}}><n.icon size={15}/><span><b>{n.label}</b><small>{w.label}</small></span></button></li>)}{!found.length&&<li className="pop-sub" style={{padding:12}}>No matching page.</li>}</ul></div>
  </Dialog>
 </div>;
}
