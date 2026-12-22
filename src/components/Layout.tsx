import {AlertTriangle,Bell,BookOpen,Building2,CalendarDays,Check,CheckCheck,ChevronDown,ChevronLeft,ChevronRight,Clock3,FileCheck2,FileText,Fingerprint,KeyRound,Layers,LifeBuoy,ListChecks,LogOut,Menu,Moon,Plus,Search,ShieldCheck,SlidersHorizontal,Sun,TabletSmartphone,Upload,UserRound,Wallet,X} from 'lucide-react';
import {DisplayPreferences} from './DisplayPreferences';
import {InAttendLogo} from './brand/InAttendLogo';
import {CompanyBrandMark} from './brand/CompanyBrandMark';
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {api} from '../api';
import {go,href} from '../lib/router';
import type {GlobalPrefs} from '../lib/prefs';
import {roleLabel,type Identity,type Workspace,type WorkspaceId} from '../lib/workspaces';
import {Dialog,PageContainer} from './ui';
import {OfflineIndicator,PWAInstallButton} from './PWAInstall';

export type NoticeCategory='approvals'|'operations'|'payroll'|'personal';
export type Notice={
  id:string;
  text:string;
  workspace:WorkspaceId;
  page:string;
  params?:Record<string,string>;
  severity?:'warn'|'bad';
  category?:NoticeCategory;
  meta?:string;
  count?:number;
};

type QuickEmployee={id:string;display_name:string;employee_number:string;department_name?:string|null;site_name?:string|null;status?:string};
type PaletteEntry={key:string;group:'recent'|'actions'|'employees'|'pages';label:string;sub:string;badge?:string;icon:typeof Plus;run:()=>void};
type RecentNav={workspace:WorkspaceId;page:string};
const RECENT_KEY='inattend.recent.pages';

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

function usePopover(){
  const [open,setOpen]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const off=(e:MouseEvent)=>{if(!ref.current?.contains(e.target as Node))setOpen(false)};
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false)};
    document.addEventListener('mousedown',off);
    document.addEventListener('keydown',esc);
    return()=>{document.removeEventListener('mousedown',off);document.removeEventListener('keydown',esc)};
  },[open]);
  return {open,setOpen,ref};
}

export function Layout({identity,workspaces,workspace,page,prefs,orgDefaults,onPrefs,onSavePrefs,onOrgSaved,onCompany,notices,badges,onLogout,children}:{identity:Identity;workspaces:Workspace[];workspace:Workspace;page:string;prefs:GlobalPrefs;orgDefaults:GlobalPrefs;onPrefs:(p:Partial<GlobalPrefs>)=>void;onSavePrefs:(p:GlobalPrefs)=>void;onOrgSaved:(p:GlobalPrefs)=>void;onCompany:(id:string)=>void;notices:Notice[];badges?:Record<string,number>;onLogout:()=>void;children:ReactNode}){
  const [menu,setMenu]=useState(false);
  const [search,setSearch]=useState(false);
  const [term,setTerm]=useState('');
  const [activeIdx,setActiveIdx]=useState(0);
  const [empCache,setEmpCache]=useState<QuickEmployee[]|null>(null);
  const [display,setDisplay]=useState(false);
  const [noticeTab,setNoticeTab]=useState<'all'|NoticeCategory>('all');
  const [readIds,setReadIds]=useState<string[]>([]);
  const [recentPages,setRecentPages]=useState<RecentNav[]>(()=>{
    try{const raw=sessionStorage.getItem(RECENT_KEY);const p=raw?JSON.parse(raw):[];return Array.isArray(p)?p:[]}catch{return []}
  });
  const ws=usePopover(),bell=usePopover(),me=usePopover(),co=usePopover();
  const contentRef=useRef<HTMLDivElement>(null);
  const collapsed=!!prefs.sidebarCollapsed;
  const current=workspace.nav.find(n=>n.page===page)||workspace.nav[0];

  useEffect(()=>{
    contentRef.current?.scrollTo({top:0});
  },[workspace.id,page,identity.company.id]);

  // Notification center strictly scoped to the active workspace
  const workspaceNotices=useMemo(()=>notices.filter(n=>n.workspace===workspace.id),[notices,workspace.id]);
  const normalizedNotices=useMemo(()=>workspaceNotices.map(n=>({...n,category:n.category||'operations' as NoticeCategory})),[workspaceNotices]);
  const unreadNotices=useMemo(()=>normalizedNotices.filter(n=>(n.workspace==='manager'&&n.category==='approvals')||!readIds.includes(n.id)),[normalizedNotices,readIds]);
  const unreadCount=unreadNotices.reduce((total,n)=>total+(n.count||1),0);

  useEffect(()=>{
    setNoticeTab('all');
  },[workspace.id]);

  useEffect(()=>{
    setRecentPages(prev=>{
      const next=[{workspace:workspace.id,page:current.page},...prev.filter(x=>!(x.workspace===workspace.id&&x.page===current.page))].slice(0,5);
      try{sessionStorage.setItem(RECENT_KEY,JSON.stringify(next))}catch{}
      return next;
    });
  },[workspace.id,current.page]);

  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearch(s=>!s)}};
    window.addEventListener('keydown',key);
    return()=>window.removeEventListener('keydown',key);
  },[]);

  // Reset cached employee directory when active company switches
  useEffect(()=>{setEmpCache(null);setReadIds([])},[identity.company.id]);

  // Search the authorized directory on the server instead of loading a full list.
  const canSearchPeople=identity.user.permissions.includes('people.read')||(identity.user.sitePermissions?.['people.read']?.length||0)>0;
  useEffect(()=>{
    if(!search||!canSearchPeople||!term.trim()){setEmpCache(null);return}
    let alive=true;
    const timer=window.setTimeout(()=>{api<{items:QuickEmployee[]}>(`/directory?status=Active&pageSize=25&search=${encodeURIComponent(term.trim())}${workspace.id==='manager'?'&workspace=manager':''}`).then(result=>{
      if(alive)setEmpCache(result.items||[]);
    }).catch(()=>{if(alive)setEmpCache([])})},250);
    return()=>{alive=false;window.clearTimeout(timer)};
  },[search,canSearchPeople,term,workspace.id]);

  const salaryOn=['basic','full'].includes(identity.features?.payrollMode)&&identity.features?.modules?.payroll!==false;
  const docsOn=identity.features?.modules?.documents!==false;
  const helpdeskOn=identity.features?.modules?.helpdesk!==false;
  const hasSystemWs=workspaces.some(w=>w.id==='system');
  const canAudit=identity.user.permissions.includes('system.read')||identity.user.permissions.includes('access.admins');

  const quickActions=useMemo(()=>{
    const items:PaletteEntry[]=[];
    if(identity.user.permissions.includes('people.write')){
      items.push({key:'act-add-emp',group:'actions',label:'Add new employee',sub:'HR Workspace · Employee Directory',icon:Plus,run:()=>go('hr','people',{action:'add'})});
      items.push({key:'act-imp-emp',group:'actions',label:'Import employees via CSV',sub:'HR Workspace · Bulk onboarding',icon:Upload,run:()=>go('hr','people',{action:'import'})});
    }
    if(identity.user.permissions.includes('org.read')){
      items.push({key:'act-org-sites',group:'actions',label:'Manage sites & departments',sub:'HR Workspace · Organization Setup',icon:Building2,run:()=>go('hr','organization',{section:'sites'})});
    }
    if(identity.user.permissions.includes('leave.read')&&identity.features?.leave!==false){
      const wsId=workspaces.some(w=>w.id==='hr')?'hr':'ops';
      items.push({key:'act-away',group:'actions',label:'Open Who’s Away calendar',sub:'Organization leave & WFH calendar',icon:CalendarDays,run:()=>go(wsId,'leave',{section:'away'})});
    }
    if(identity.user.permissions.includes('payroll.read')&&(identity.features?.modules?.period_close!==false||salaryOn)){
      const wsId=workspaces.some(w=>w.id==='hr')?'hr':'ops';
      items.push({key:'act-pay',group:'actions',label:salaryOn?'Open Pay Runs & Payslips':'Open Attendance Closing',sub:salaryOn?'Payroll & Closing workspace':'Attendance Closing workspace',icon:FileCheck2,run:()=>go(wsId,'payroll')});
    }
    if(identity.user.permissions.includes('devices.manage')&&identity.features?.modules?.devices!==false){
      items.push({key:'act-dev-add',group:'actions',label:'Register biometric device',sub:'System Administration · eSSL, ZKTeco, Matrix COSEC, Hikvision',icon:Fingerprint,run:()=>go('system','devices',{action:'add'})});
    }
    if((identity.user.permissions.includes('kiosk.manage')||identity.user.permissions.includes('devices.manage'))&&identity.features?.modules?.devices!==false){
      items.push({key:'act-kiosk',group:'actions',label:'Open Site Kiosk & Field Check-In',sub:'System Administration · Shared tablet terminal & GPS trail',icon:TabletSmartphone,run:()=>go('system','kiosk')});
    }
    if(identity.user.roles.includes('manager')){
      items.push({key:'act-mgr-app',group:'actions',label:'Review team approvals (bulk)',sub:'Manager Workspace · Approvals Inbox',icon:ListChecks,run:()=>go('manager','approvals')});
    }
    if(identity.user.hasEmployee&&identity.features?.leave!==false){
      items.push({key:'act-leave',group:'actions',label:'Apply for leave',sub:'My Workspace · My Leave',icon:CalendarDays,run:()=>go('my','leave',{action:'apply'})});
    }
    if(identity.user.hasEmployee&&salaryOn){
      items.push({key:'act-payslips',group:'actions',label:'View my payslips & CTC',sub:'My Workspace · Pay & Benefits',icon:Wallet,run:()=>go('my','payslips')});
    }
    items.push({key:'act-help',group:'actions',label:'Open Help & Setup Guide',sub:'Onboarding, Upcoming Joiners, Biometric Hardware, Payroll & Security guides',icon:BookOpen,run:()=>go(workspace.id,'help')});
    return items;
  },[identity.user.permissions,identity.user.roles,identity.user.hasEmployee,identity.features?.leave,identity.features?.modules?.devices,identity.features?.modules?.period_close,salaryOn,workspaces,workspace.id]);

  const destinations=useMemo(()=>workspaces.flatMap(w=>w.nav.map(n=>({
    key:`page-${w.id}-${n.page}`,
    group:'pages' as const,
    label:n.label,
    sub:`${w.label} · ${n.section}`,
    icon:n.icon,
    run:()=>go(w.id,n.page)
  }))),[workspaces]);

  const q=term.trim().toLowerCase();
  const foundActions=useMemo(()=>quickActions.filter(a=>!q||`${a.label} ${a.sub}`.toLowerCase().includes(q)),[quickActions,q]);
  const foundEmployees=useMemo<PaletteEntry[]>(()=>{
    if(!q||!empCache?.length)return [];
    const targetWs:WorkspaceId=workspaces.some(w=>w.id==='hr')?'hr':'site';
    return empCache
      .slice(0,6)
      .map(e=>({
        key:`emp-${e.id}`,
        group:'employees' as const,
        label:e.display_name,
        sub:[e.employee_number,e.department_name,e.site_name].filter(Boolean).join(' · '),
        badge:'Employee',
        icon:UserRound,
        run:()=>{
          try{sessionStorage.setItem('inattend.grid.people',e.employee_number)}catch{}
          go(targetWs,'people',{q:e.employee_number});
        }
      }));
  },[q,empCache,workspaces]);
  const foundRecents=useMemo<PaletteEntry[]>(()=>{
    if(q)return [];
    const out:PaletteEntry[]=[];
    for(const r of recentPages){
      if(r.workspace===workspace.id&&r.page===current.page)continue;
      const w=workspaces.find(x=>x.id===r.workspace);
      const nav=w?.nav.find(x=>x.page===r.page);
      if(!w||!nav)continue;
      out.push({key:`rec-${w.id}-${nav.page}`,group:'recent',label:nav.label,sub:`${w.label} · ${nav.section}`,icon:nav.icon,run:()=>go(w.id,nav.page)});
    }
    return out.slice(0,4);
  },[q,recentPages,workspaces,workspace.id,current.page]);
  const foundPages=useMemo(()=>destinations.filter(d=>!q||`${d.label} ${d.sub}`.toLowerCase().includes(q)),[destinations,q]);

  const flatResults=useMemo(()=>[...foundRecents,...foundActions,...foundEmployees,...foundPages],[foundRecents,foundActions,foundEmployees,foundPages]);
  useEffect(()=>{setActiveIdx(0)},[term,search]);

  function runEntry(entry?:PaletteEntry){
    if(!entry)return;
    entry.run();
    setSearch(false);
    setTerm('');
  }

  const filteredNotices=noticeTab==='all'?normalizedNotices:normalizedNotices.filter(n=>n.category===noticeTab);
  const catCounts=useMemo(()=>{
    const c:Record<NoticeCategory,number>={approvals:0,operations:0,payroll:0,personal:0};
    for(const n of normalizedNotices)c[n.category]+=n.count||1;
    return c;
  },[normalizedNotices]);

  const sections=[...new Set(workspace.nav.map(n=>n.section))];
  const dark=document.documentElement.dataset.theme==='dark';
  const today=new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric'}).format(new Date());
  const primaryRole=roleLabel(identity).split(' · ')[0]||'User';

  const noticeIcon=(cat:NoticeCategory,sev?:'warn'|'bad')=>{
    if(sev==='bad')return <AlertTriangle size={14} className="tone-bad"/>;
    if(cat==='approvals')return <ListChecks size={14} className="tone-warn"/>;
    if(cat==='payroll')return <FileCheck2 size={14} className="tone-info"/>;
    if(cat==='personal')return <CalendarDays size={14} className="tone-ok"/>;
    return <Clock3 size={14} className="tone-info"/>;
  };

  const navBadge=(pageId:string)=>{
    if(workspace.id==='manager'&&pageId==='approvals')return badges?.approvals||0;
    if(workspace.id==='manager'&&pageId==='team-leave')return badges?.teamLeave||0;
    if((workspace.id==='hr'||workspace.id==='ops')&&pageId==='leave')return badges?.hrLeave||0;
    if(workspace.id==='system'&&pageId==='devices')return badges?.devices||0;
    if(workspace.id==='system'&&pageId==='kiosk')return badges?.kiosks||0;
    if((workspace.id==='hr'||workspace.id==='ops')&&pageId==='payroll')return badges?.payroll||0;
    if(workspace.id==='hr'&&pageId==='helpdesk')return badges?.helpdesk||0;
    if(workspace.id==='hr'&&pageId==='expenses')return badges?.expenses||0;
    if(workspace.id==='hr'&&pageId==='offboarding')return badges?.offboarding||0;
    if(workspace.id==='hr'&&pageId==='policies')return badges?.hrPolicies||0;
    if(workspace.id==='my'&&pageId==='documents')return badges?.policies||0;
    return 0;
  };

  // Curated thumb-friendly 4-item mobile bottom bar + Menu drawer toggle (keeps mobile fixed chrome <= 13%)
  const mobileBarItems=useMemo(()=>{
    if(workspace.id==='my'){
      const preferred=['home','attendance','leave','payslips','documents','account'];
      const picked:typeof workspace.nav=[];
      for(const id of preferred){
        const found=workspace.nav.find(n=>n.page===id);
        if(found&&picked.length<4)picked.push(found);
      }
      return picked;
    }
    return workspace.nav.slice(0,4);
  },[workspace]);

  const mobileShortLabel=(label:string)=>label
    .replace(/^My\s+/i,'')
    .replace(/^Team\s+/i,'')
    .replace(/^HR\s+/i,'')
    .replace(/\s+&.*$/,'')
    .replace(/Dashboard|Overview|Operations Centre|System Health/i,'Home')
    .slice(0,11);

  let cursor=0;

  return <div className={`shell ${collapsed?'collapsed':''} ${menu?'menu-open':''}`}>
    <a className="skip" href="#main">Skip to content</a>

    <header className="topbar">
      <div className="topbar-left">
        <button type="button" className="icon-btn mobile-only" aria-label="Open navigation" aria-expanded={menu} onClick={()=>setMenu(m=>!m)}><Menu size={17}/></button>
        <a className="brand" href={href(workspace.id,'home')}>
          <InAttendLogo variant="navbar"/>
        </a>
        <span className="topbar-div hide-md" aria-hidden="true"/>
        <div className="topbar-company-brand hide-md" title={identity.company.name}>
          <CompanyBrandMark companyName={identity.company.name} logoDataUrl={identity.company.branding?.logoDataUrl} variant="nav"/>
        </div>
      </div>

      <div className="topbar-center">
        <button type="button" className="search-trigger" onClick={()=>setSearch(true)} aria-label="Search pages, employees, and actions (Ctrl+K)">
          <span className="search-trigger-left">
            <Search size={14}/>
            <span className="search-trigger-text">Search pages, employees, or actions…</span>
          </span>
          <kbd className="kbd-hint">Ctrl K</kbd>
        </button>
      </div>

      <div className="topbar-right">
        <div className="pop-wrap hide-md" ref={co.ref}>
          <button type="button" className="chip company-pill" aria-haspopup="menu" aria-expanded={co.open} onClick={()=>co.setOpen(!co.open)} title={identity.company.name} aria-label={`Legal entity: ${identity.company.name}`}>
            {identity.company.branding?.shortLogoDataUrl&&<CompanyBrandMark companyName={identity.company.name} logoDataUrl={identity.company.branding.shortLogoDataUrl} variant="pill"/>}
            <span>{identity.company.name.trim().split(/\s+/).slice(0,2).join(' ')}</span>
            <ChevronDown size={13}/>
          </button>
          {co.open&&<div className="pop right" role="menu" style={{width:300}}>
            <div className="pop-title">Legal entity</div>
            <div className="pop-sub">{identity.companies.length>1?'Switch active company. Roles and records are isolated per legal entity.':'Active company workspace. Roles and records are isolated per legal entity.'}</div>
            {identity.companies.map(c=><button key={c.id} role="menuitemradio" aria-checked={c.id===identity.company.id} className="pop-item" onClick={()=>{co.setOpen(false);if(c.id!==identity.company.id)onCompany(c.id)}}>
              {c.branding?.shortLogoDataUrl&&<CompanyBrandMark companyName={c.name} logoDataUrl={c.branding.shortLogoDataUrl} variant="pill"/>}
              <span><b>{c.name}</b>{c.id===identity.homeCompanyId&&<small>Home company</small>}</span>
              {c.id===identity.company.id&&<Check size={15} className="check"/>}
            </button>)}
          </div>}
        </div>
        <span className="topbar-div hide-md" aria-hidden="true"/>

        <div className="pop-wrap" ref={ws.ref}>
          <button type="button" className="chip ws-chip" aria-haspopup="menu" aria-expanded={ws.open} onClick={()=>ws.setOpen(!ws.open)}>
            <workspace.icon size={14}/>
            <span>{workspace.label}</span>
            <ChevronDown size={13}/>
          </button>
          {ws.open&&<div className="pop right" role="menu" style={{width:336}}>
            <div className="pop-title">Switch workspace</div>
            <div className="pop-sub">Workspaces organize views by role. Every API still enforces exact permissions.</div>
            {workspaces.map(w=><button key={w.id} role="menuitemradio" aria-checked={w.id===workspace.id} className="pop-item" onClick={()=>{ws.setOpen(false);onPrefs({workspace:w.id});go(w.id)}}>
              <w.icon size={16}/>
              <span><b>{w.label}</b><small>{w.description}</small></span>
              {w.id===workspace.id&&<Check size={15} className="check"/>}
            </button>)}
          </div>}
        </div>

        <div className="pop-wrap" ref={bell.ref}>
          <button type="button" className="icon-btn" aria-label={`Notifications, ${unreadCount} pending or unread`} aria-expanded={bell.open} onClick={()=>bell.setOpen(!bell.open)}>
            <Bell size={15}/>{unreadCount>0&&<span className="dot">{unreadCount>99?'99+':unreadCount}</span>}
          </button>
          {bell.open&&<div className="pop right notice-pop" style={{width:380}}>
            <div className="notice-head">
              <div>
                <div className="pop-title" style={{padding:0}}>Notification center</div>
                <small className="muted">{workspace.label} · {unreadCount} pending or unread</small>
              </div>
              {unreadNotices.some(n=>!(n.workspace==='manager'&&n.category==='approvals'))&&<button type="button" className="button sm ghost" onClick={()=>setReadIds(normalizedNotices.filter(n=>!(n.workspace==='manager'&&n.category==='approvals')).map(n=>n.id))}><CheckCheck size={13}/>Mark read</button>}
            </div>
            <div className="notice-tabs" role="tablist" aria-label="Notification categories">
              {([['all','All',normalizedNotices.length],['approvals','Approvals',catCounts.approvals],['operations','Ops',catCounts.operations],['payroll','Payroll',catCounts.payroll],['personal','Personal',catCounts.personal]] as const).map(([id,lbl,cnt])=>(
                (id==='all'||cnt>0)&&<button key={id} type="button" role="tab" aria-selected={noticeTab===id} className={`notice-tab ${noticeTab===id?'active':''}`} onClick={()=>setNoticeTab(id)}>
                  {lbl}<span className="mono">{cnt}</span>
                </button>
              ))}
            </div>
            <div className="notice-list">
              {filteredNotices.length?filteredNotices.map(n=>{
                const isRead=!(n.workspace==='manager'&&n.category==='approvals')&&readIds.includes(n.id);
                return <button key={n.id} type="button" className={`pop-item notice-item ${isRead?'is-read':''}`} onClick={()=>{
                  if(!isRead)setReadIds(cur=>[...cur,n.id]);
                  bell.setOpen(false);
                  go(n.workspace,n.page,n.params);
                }}>
                  {noticeIcon(n.category,n.severity)}
                  <span>
                    <b>{n.text}</b>
                    <small>{workspaces.find(w=>w.id===n.workspace)?.label}{n.meta?` · ${n.meta}`:''}{n.severity==='bad'?' · Urgent':''}</small>
                  </span>
                </button>;
              }):<div className="pop-sub" style={{padding:'14px 12px'}}>You’re all caught up in this category.</div>}
            </div>
          </div>}
        </div>

        <PWAInstallButton/>
        <button type="button" className="icon-btn" aria-label={dark?'Switch to light mode':'Switch to dark mode'} title={dark?'Light mode':'Dark mode'} onClick={()=>onPrefs({theme:dark?'light':'dark'})}>
          {dark?<Sun size={15}/>:<Moon size={15}/>}
        </button>

        <div className="pop-wrap" ref={me.ref}>
          <button type="button" className="profile-chip" aria-haspopup="menu" aria-expanded={me.open} onClick={()=>me.setOpen(!me.open)}>
            <span className="avatar">{initials(identity.user.displayName)}</span>
            <span className="who"><b>{identity.user.displayName}</b><small>{primaryRole}</small></span>
            <ChevronDown size={13}/>
          </button>
          {me.open&&<div className="pop right pop-profile" role="menu">
            <div className="pop-who-card">
              <span className="avatar avatar-md">{initials(identity.user.displayName)}</span>
              <div className="pop-who-meta">
                <b>{identity.user.displayName}</b>
                <small>{identity.company.name}</small>
                <span className="pop-who-sub">
                  <span>{roleLabel(identity)}</span>
                  <span aria-hidden="true">·</span>
                  <span className={identity.user.mfaEnabled?'tone-ok':'muted'}>{identity.user.mfaEnabled?'2FA enabled':'2FA off'}</span>
                </span>
              </div>
            </div>
            <hr/>

            <div className="pop-title">Account &amp; self-service</div>
              <button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go(identity.user.hasEmployee?'my':workspace.id,'account')}}>
                <KeyRound size={15}/>
                <span><b>My Account</b><small>Password, 2FA &amp; active sessions</small></span>
              </button>
            {identity.user.hasEmployee&&<>
              <button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('my','attendance')}}>
                <Clock3 size={15}/>
                <span><b>My Attendance Log</b><small>Daily punches, work hours &amp; regularization</small></span>
              </button>
              {salaryOn&&<button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('my','payslips')}}>
                <Wallet size={15}/>
                <span><b>My Payslips &amp; Tax</b><small>Monthly payslips, salary revisions &amp; declarations</small></span>
              </button>}
              {docsOn&&<button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('my','documents')}}>
                <FileText size={15}/>
                <span><b>Documents &amp; Policies</b><small>Letters, company policies &amp; acknowledgments</small></span>
              </button>}
              {helpdeskOn&&<button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('my','helpdesk')}}>
                <LifeBuoy size={15}/>
                <span><b>HR Helpdesk</b><small>Raise or track HR, payroll &amp; IT tickets</small></span>
              </button>}
            </>}
            {hasSystemWs&&<button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('system','security')}}>
              <ShieldCheck size={15}/>
              <span><b>Security &amp; Access</b><small>Organization 2FA policies, sessions &amp; IP rules</small></span>
            </button>}
            {!identity.user.hasEmployee&&canAudit&&<button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go('system','audit')}}>
              <ListChecks size={15}/>
              <span><b>Security Audit Trail</b><small>Review login events &amp; governance logs</small></span>
            </button>}

            <hr/>
            <div className="pop-title">Appearance &amp; shortcuts</div>
            <button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);setDisplay(true)}}>
              <SlidersHorizontal size={15}/>
              <span><b>Display &amp; grid preferences</b><small>Theme, accent palette, density, paging &amp; number format</small></span>
            </button>
            <button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);go(workspace.id,'help')}}>
              <BookOpen size={15}/>
              <span><b>Help &amp; Setup Guide</b><small>Onboarding, documents, biometric hardware, payroll &amp; security</small></span>
            </button>
            <button type="button" className="pop-item" role="menuitem" onClick={()=>{me.setOpen(false);setSearch(true)}}>
              <Search size={15}/>
              <span><b>Command Palette</b><small>Jump to any page, employee, or action</small></span>
              <kbd className="pop-kbd">Ctrl K</kbd>
            </button>

            <hr/>
            <button type="button" className="pop-item danger" role="menuitem" onClick={onLogout}>
              <LogOut size={15}/>
              <span><b>Sign out</b><small>End your current session on this device</small></span>
            </button>
          </div>}
        </div>
      </div>
    </header>

    {menu&&<button type="button" className="scrim" aria-label="Close navigation" onClick={()=>setMenu(false)}/>}

    <aside className="sidebar" aria-label="Main navigation">
      <div className="side-head">
        <span>{workspace.label.toUpperCase()}</span>
        <button aria-label={collapsed?'Expand navigation':'Collapse navigation'} title={collapsed?'Expand sidebar':'Collapse sidebar'} onClick={()=>onPrefs({sidebarCollapsed:!collapsed})}>
          {collapsed?<ChevronRight size={15}/>:<ChevronLeft size={15}/>}
        </button>
      </div>
      <div className="side-ws">
        <div className="side-caption">Switch workspace</div>
        {workspaces.map(w=><button key={w.id} className={`side-link ${w.id===workspace.id?'active':''}`} onClick={()=>{setMenu(false);onPrefs({workspace:w.id});go(w.id)}}><w.icon size={16}/><span>{w.label}</span></button>)}
      </div>
      <nav>
        {sections.map(s=><div key={s}>
          <div className="side-caption">{s}</div>
          {workspace.nav.filter(n=>n.section===s).map(n=>{
            const count=navBadge(n.page);
            return <a key={n.page} className={`side-link ${n.page===current.page?'active':''}`} aria-current={n.page===current.page?'page':undefined} title={n.label} href={href(workspace.id,n.page)} onClick={()=>setMenu(false)}>
              <n.icon size={16}/><span>{n.label}</span>{count>0&&<span className="count" aria-label={`${count} pending`}>{count>99?'99+':count}</span>}
            </a>;
          })}
        </div>)}
      </nav>
      <div className="side-foot">
        {workspaces.length>1&&<button type="button" className="side-link" title="Switch workspace" onClick={()=>{const idx=workspaces.findIndex(w=>w.id===workspace.id);const next=workspaces[(idx+1)%workspaces.length];onPrefs({workspace:next.id});go(next.id)}}>
          <Layers size={15}/><span>Next: {workspaces[(workspaces.findIndex(w=>w.id===workspace.id)+1)%workspaces.length].label}</span>
        </button>}
        <div className="side-brand-foot"><span>inAttend</span><b>Workforce</b></div>
      </div>
    </aside>

    <div className="content" ref={contentRef}>
      <div className="crumbs">
        <nav aria-label="Breadcrumb">
          <a href={href(workspaces[0]?.id||workspace.id,'home')}>Home</a>
          <ChevronRight size={12}/>
          <a href={href(workspace.id,'home')}>{workspace.label}</a>
          <ChevronRight size={12}/>
          <a href={href(workspace.id,current.page)} className="crumb-current" aria-current="page">{current.label}</a>
        </nav>
        {identity.previewData&&<span className="preview-indicator">Preview data</span>}
        <span className="asof">{identity.company.name} · {today}</span>
      </div>
      <PageContainer id="main"><OfflineIndicator/>{children}</PageContainer>
    </div>

    <DisplayPreferences open={display} onClose={()=>setDisplay(false)} user={identity.user.displayName} effective={prefs} orgDefaults={orgDefaults} workspaces={workspaces} canSetOrg={identity.user.permissions.includes('settings.org')} onSave={onSavePrefs} onOrgSaved={onOrgSaved}/>

    <Dialog open={search} onClose={()=>{setSearch(false);setTerm('')}} title="Command Palette" sub="Use ↑ ↓ arrows and Enter to jump to any page, employee, or workflow">
      <div className="palette" style={{margin:'0 -18px'}}>
        <input
          autoFocus
          placeholder={canSearchPeople?'Search pages, employees (name or EMP code), or actions…':'Search pages or quick actions…'}
          value={term}
          onChange={e=>setTerm(e.target.value)}
          onKeyDown={e=>{
            if(e.key==='ArrowDown'){e.preventDefault();setActiveIdx(i=>flatResults.length?Math.min(flatResults.length-1,i+1):0)}
            else if(e.key==='ArrowUp'){e.preventDefault();setActiveIdx(i=>Math.max(0,i-1))}
            else if(e.key==='Enter'){e.preventDefault();runEntry(flatResults[activeIdx]||flatResults[0])}
          }}
          aria-label="Search pages, employees, and actions"
        />
        <ul>
          {foundRecents.length>0&&<li className="pop-title" style={{padding:'8px 14px 2px'}}>Recently visited</li>}
          {foundRecents.map(r=>{const idx=cursor++;return <li key={r.key}><button type="button" className={`pop-item ${activeIdx===idx?'is-active':''}`} onMouseEnter={()=>setActiveIdx(idx)} onClick={()=>runEntry(r)}><r.icon size={15}/><span><b>{r.label}</b><small>{r.sub}</small></span></button></li>})}
          {foundActions.length>0&&<li className="pop-title" style={{padding:'8px 14px 2px'}}>Quick actions</li>}
          {foundActions.map(a=>{const idx=cursor++;return <li key={a.key}><button type="button" className={`pop-item ${activeIdx===idx?'is-active':''}`} onMouseEnter={()=>setActiveIdx(idx)} onClick={()=>runEntry(a)}><a.icon size={15}/><span><b>{a.label}</b><small>{a.sub}</small></span></button></li>})}
          {foundEmployees.length>0&&<li className="pop-title" style={{padding:'8px 14px 2px'}}>Employees</li>}
          {foundEmployees.map(emp=>{const idx=cursor++;return <li key={emp.key}><button type="button" className={`pop-item ${activeIdx===idx?'is-active':''}`} onMouseEnter={()=>setActiveIdx(idx)} onClick={()=>runEntry(emp)}><emp.icon size={15}/><span><b>{emp.label}</b><small>{emp.sub}</small></span></button></li>})}
          {foundPages.length>0&&<li className="pop-title" style={{padding:'8px 14px 2px'}}>Authorized pages</li>}
          {foundPages.map(p=>{const idx=cursor++;return <li key={p.key}><button type="button" className={`pop-item ${activeIdx===idx?'is-active':''}`} onMouseEnter={()=>setActiveIdx(idx)} onClick={()=>runEntry(p)}><p.icon size={15}/><span><b>{p.label}</b><small>{p.sub}</small></span></button></li>})}
          {!flatResults.length&&<li className="pop-sub" style={{padding:14}}>No matching pages, employees, or actions.</li>}
        </ul>
        <div className="palette-foot">
          <span>↑↓ Navigate</span>
          <span>↵ Open</span>
          <span>Esc Close</span>
        </div>
      </div>
    </Dialog>
    <nav className="mobile-bottom-nav" aria-label="Quick mobile navigation">
      {mobileBarItems.map(n=>{
        const count=navBadge(n.page);
        const active=n.page===current.page&&!menu;
        return <a
          key={n.page}
          href={href(workspace.id,n.page)}
          className={`mbn-item ${active?'active':''}`}
          aria-current={active?'page':undefined}
          onClick={()=>setMenu(false)}
        >
          <span className="mbn-ico">
            <n.icon size={19}/>
            {count>0&&<span className="mbn-badge">{count>9?'9+':count}</span>}
          </span>
          <span className="mbn-lbl">{mobileShortLabel(n.label)}</span>
        </a>;
      })}
      <button
        type="button"
        className={`mbn-item ${menu?'active':''}`}
        aria-expanded={menu}
        onClick={()=>setMenu(m=>!m)}
      >
        <span className="mbn-ico"><Menu size={19}/></span>
        <span className="mbn-lbl">Menu</span>
      </button>
    </nav>

  </div>;
}
