import {Building2,ChevronDown,ChevronRight,GitBranch,KeyRound,Layers,LayoutGrid,Mail,MapPin,Maximize2,Minimize2,Phone,RotateCcw,Search,Users,ZoomIn,ZoomOut} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,useData} from './ui';
import {useApp} from '../lib/context';
import {go} from '../lib/router';

type ChartNode={
  id:string;
  employee_number:string;
  display_name:string;
  email:string;
  phone:string|null;
  work_mode_default:string|null;
  status:string;
  manager_id:string|null;
  site_id:string|null;
  site_name:string|null;
  site_code:string|null;
  department_id:string|null;
  department_name:string|null;
  department_code:string|null;
  designation_id:string|null;
  designation_name:string|null;
};
type FilterOpt={id:string;code:string;name:string};
type ChartRes={nodes:ChartNode[];sites:FilterOpt[];departments:FilterOpt[]};

type TreeItem={
  node:ChartNode;
  children:TreeItem[];
  totalDescendants:number;
  depth:number;
};

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

export function OrgChartView({embedded=false}:{embedded?:boolean}){
  const {can}=useApp();
  const res=useData(()=>api<ChartRes>('/org/chart'),[]);
  const [view,setView]=useState<'tree'|'department'>('tree');
  const [q,setQ]=useState('');
  const [siteId,setSiteId]=useState('');
  const [deptId,setDeptId]=useState('');
  const [zoom,setZoom]=useState<number>(100);
  const [collapsed,setCollapsed]=useState<Set<string>>(()=>new Set());
  const [selected,setSelected]=useState<ChartNode|null>(null);

  const nodes=res.data?.nodes||[];
  const sites=res.data?.sites||[];
  const departments=res.data?.departments||[];

  const byId=useMemo(()=>new Map(nodes.map(n=>[n.id,n])),[nodes]);

  const matchSet=useMemo(()=>{
    const term=q.trim().toLowerCase();
    const out=new Set<string>();
    for(const n of nodes){
      if(siteId&&n.site_id!==siteId)continue;
      if(deptId&&n.department_id!==deptId)continue;
      if(term&&!`${n.display_name} ${n.employee_number} ${n.designation_name||''} ${n.department_name||''} ${n.site_name||''} ${n.email}`.toLowerCase().includes(term))continue;
      out.add(n.id);
    }
    return out;
  },[nodes,q,siteId,deptId]);

  const hasFilters=Boolean(q.trim()||siteId||deptId);

  // Build hierarchical forest while safely guarding against any cycle
  const {roots,maxDepth,managerCount}=useMemo(()=>{
    const childMap=new Map<string,ChartNode[]>();
    const rootNodes:ChartNode[]=[];
    for(const n of nodes){
      if(n.manager_id&&byId.has(n.manager_id)&&n.manager_id!==n.id){
        const arr=childMap.get(n.manager_id)||[];
        arr.push(n);
        childMap.set(n.manager_id,arr);
      }else{
        rootNodes.push(n);
      }
    }
    // Sort roots so people with the most reports appear first (MD / CEO at the top)
    const countSub=(id:string,seen=new Set<string>()):number=>{
      if(seen.has(id))return 0;
      seen.add(id);
      const kids=childMap.get(id)||[];
      return kids.reduce((acc,k)=>acc+1+countSub(k.id,new Set(seen)),0);
    };
    rootNodes.sort((a,b)=>countSub(b.id)-countSub(a.id)||a.display_name.localeCompare(b.display_name));

    let deepest=0;
    const managers=new Set<string>();
    const build=(node:ChartNode,depth:number,ancestors:Set<string>):TreeItem=>{
      deepest=Math.max(deepest,depth);
      const nextAnc=new Set(ancestors);
      nextAnc.add(node.id);
      const rawKids=(childMap.get(node.id)||[]).filter(k=>!nextAnc.has(k.id));
      rawKids.sort((a,b)=>countSub(b.id)-countSub(a.id)||a.display_name.localeCompare(b.display_name));
      if(rawKids.length)managers.add(node.id);
      const children=rawKids.map(k=>build(k,depth+1,nextAnc));
      const totalDescendants=children.reduce((acc,c)=>acc+1+c.totalDescendants,0);
      return {node,children,totalDescendants,depth};
    };
    const built=rootNodes.map(r=>build(r,1,new Set()));
    return {roots:built,maxDepth:deepest,managerCount:managers.size};
  },[nodes,byId]);

  // Determine which nodes should be visible in tree view when filters are active (node matches OR has a matching descendant)
  const visibleTreeIds=useMemo(()=>{
    if(!hasFilters)return null;
    const vis=new Set<string>();
    const mark=(item:TreeItem):boolean=>{
      const childHit=item.children.map(mark).some(Boolean);
      const selfHit=matchSet.has(item.node.id);
      if(selfHit||childHit){vis.add(item.node.id);return true}
      return false;
    };
    roots.forEach(mark);
    return vis;
  },[roots,matchSet,hasFilters]);

  const deptGroups=useMemo(()=>{
    const map=new Map<string,{name:string;members:ChartNode[]}>();
    for(const n of nodes){
      if(!matchSet.has(n.id))continue;
      const key=n.department_name||'Unassigned Department';
      const entry=map.get(key)||{name:key,members:[]};
      entry.members.push(n);
      map.set(key,entry);
    }
    return [...map.values()].sort((a,b)=>b.members.length-a.members.length||a.name.localeCompare(b.name));
  },[nodes,matchSet]);

  const directReportsOf=(id:string)=>nodes.filter(n=>n.manager_id===id);

  function toggleCollapse(id:string){
    setCollapsed(prev=>{
      const next=new Set(prev);
      if(next.has(id))next.delete(id);else next.add(id);
      return next;
    });
  }
  function collapseAll(){
    const allMgrs=new Set<string>();
    const walk=(item:TreeItem)=>{
      if(item.depth>=2&&item.children.length)allMgrs.add(item.node.id);
      item.children.forEach(walk);
    };
    roots.forEach(walk);
    setCollapsed(allMgrs);
  }
  function expandAll(){setCollapsed(new Set())}

  function renderBranch(item:TreeItem){
    if(visibleTreeIds&&!visibleTreeIds.has(item.node.id))return null;
    const n=item.node;
    const visibleChildren=visibleTreeIds?item.children.filter(c=>visibleTreeIds.has(c.node.id)):item.children;
    const isCollapsed=!hasFilters&&collapsed.has(n.id);
    const isMatch=!hasFilters||matchSet.has(n.id);
    const isRoot=item.depth===1;

    return <li key={n.id} className="org-branch">
      <div className={`org-node ${isRoot?'is-root':''} ${!isMatch?'is-dim':''} ${selected?.id===n.id?'is-selected':''}`}>
        <button type="button" className="org-node-main" onClick={()=>setSelected(n)}>
          <div className="org-node-top">
            <span className="org-avatar">{initials(n.display_name)}</span>
            <div className="org-node-title">
              <strong>{n.display_name}</strong>
              <span>{n.designation_name||'Team Member'}</span>
            </div>
          </div>
          <div className="org-node-meta">
            <span>{n.department_name||'Unassigned'}</span>
            <span aria-hidden="true">·</span>
            <span>{n.site_code||n.site_name||'—'}</span>
            {n.work_mode_default&&<><span aria-hidden="true">·</span><span>{n.work_mode_default}</span></>}
          </div>
        </button>
        {visibleChildren.length>0&&<button
          type="button"
          className="org-node-toggle"
          onClick={()=>toggleCollapse(n.id)}
          aria-expanded={!isCollapsed}
          title={isCollapsed?'Expand direct reports':'Collapse direct reports'}
        >
          {isCollapsed?<ChevronRight size={13}/>:<ChevronDown size={13}/>}
          <span className="mono">{visibleChildren.length} direct{item.totalDescendants>visibleChildren.length?` · ${item.totalDescendants} team`:''}</span>
        </button>}
      </div>
      {visibleChildren.length>0&&!isCollapsed&&<ul className="org-children">
        {visibleChildren.map(renderBranch)}
      </ul>}
    </li>;
  }

  const selectedManager=selected?.manager_id?byId.get(selected.manager_id)||null:null;
  const selectedReports=selected?directReportsOf(selected.id):[];

  return <>
    {!embedded&&<PageHeader
      title="Organization chart"
      tag="Reporting Hierarchy"
      sub="Explore company reporting lines, department leads, and site distribution across active employees."
      actions={<>
        {can('access.employees')&&<button type="button" className="button" onClick={()=>go('hr','access')}><KeyRound size={14}/>Edit reporting lines</button>}
        {can('people.read')&&<button type="button" className="button primary" onClick={()=>go('hr','people')}><Users size={14}/>Employee directory</button>}
      </>}
    />}

    <Kpis label="Organization hierarchy summary" items={[
      {label:'Active people',value:nodes.length,sub:hasFilters?`${matchSet.size} matching filters`:`Across ${sites.length} site(s)`,tone:'info',icon:Users},
      {label:'People managers',value:managerCount,sub:`Max ${maxDepth} reporting level(s)`,tone:'accent',icon:GitBranch},
      {label:'Departments',value:departments.length,sub:'Active functional units',tone:'violet',icon:Layers},
      {label:'Top-level roots',value:roots.length,sub:roots.length===1?'Single unified hierarchy':'Multiple top-level heads',tone:roots.length<=1?'ok':'warn',icon:Building2}
    ]}/>

    <Panel
      title={view==='tree'?'Reporting hierarchy':'Directory by department'}
      sub="Click any employee card to inspect contact details, work mode, manager, and direct reports."
      actions={<span className="inline-actions">
        <div className="seg-filter" role="group" aria-label="Chart view mode">
          <button type="button" className={view==='tree'?'active':''} onClick={()=>setView('tree')}><GitBranch size={13}/>Tree</button>
          <button type="button" className={view==='department'?'active':''} onClick={()=>setView('department')}><LayoutGrid size={13}/>Departments</button>
        </div>
        {view==='tree'&&<>
          <button type="button" className="button sm" onClick={expandAll} title="Expand all branches"><Maximize2 size={12}/>Expand</button>
          <button type="button" className="button sm" onClick={collapseAll} title="Collapse lower branches"><Minimize2 size={12}/>Collapse</button>
          <button type="button" className="button sm" onClick={()=>setZoom(z=>Math.max(70,z-10))} aria-label="Zoom out"><ZoomOut size={13}/></button>
          <span className="mono muted" style={{fontSize:11.5,minWidth:34,textAlign:'center'}}>{zoom}%</span>
          <button type="button" className="button sm" onClick={()=>setZoom(z=>Math.min(110,z+10))} aria-label="Zoom in"><ZoomIn size={13}/></button>
        </>}
      </span>}
    >
      <div className="toolbar">
        <div className="search">
          <Search size={14}/>
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search employee name, title, code, or email…" aria-label="Search organization chart"/>
        </div>
        <select value={siteId} onChange={e=>setSiteId(e.target.value)} style={{width:'auto'}} aria-label="Filter by site">
          <option value="">All sites ({sites.length})</option>
          {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={deptId} onChange={e=>setDeptId(e.target.value)} style={{width:'auto'}} aria-label="Filter by department">
          <option value="">All departments ({departments.length})</option>
          {departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        {hasFilters&&<button type="button" className="button sm" onClick={()=>{setQ('');setSiteId('');setDeptId('')}}><RotateCcw size={12}/>Reset</button>}
        <span className="count mono">{matchSet.size} of {nodes.length} people</span>
      </div>

      {res.loading?<Loading rows={6}/>:res.error?<ErrorState error={res.error} retry={res.reload}/>:matchSet.size===0?
        <div className="empty-state">
          <div className="empty-state-icon"><GitBranch size={18}/></div>
          <h3>No employees match these filters</h3>
          <p>Clear your search, site, or department filter to view the full organization chart.</p>
          <button type="button" className="button sm" onClick={()=>{setQ('');setSiteId('');setDeptId('')}}>Reset filters</button>
        </div>:
      view==='tree'?
        <div className="org-canvas" role="region" aria-label="Organization hierarchy tree" tabIndex={0}>
          <div className="org-canvas-inner" style={{transform:`scale(${zoom/100})`,transformOrigin:'top center'}}>
            <ul className="org-tree">
              {roots.map(renderBranch)}
            </ul>
          </div>
        </div>:
        <div className="org-dept-grid">
          {deptGroups.map(g=><section key={g.name} className="org-dept-col">
            <header className="org-dept-head">
              <strong>{g.name}</strong>
              <span className="mono">{g.members.length}</span>
            </header>
            <div className="org-dept-list">
              {g.members.map(m=><button key={m.id} type="button" className="org-dept-item" onClick={()=>setSelected(m)}>
                <span className="avatar-sm">{initials(m.display_name)}</span>
                <div style={{minWidth:0,flex:1,textAlign:'left'}}>
                  <strong>{m.display_name}</strong>
                  <small>{m.designation_name||'Team Member'} · {m.site_code||m.site_name||'—'}</small>
                </div>
                <span className="mono muted" style={{fontSize:11}}>{m.employee_number}</span>
              </button>)}
            </div>
          </section>)}
        </div>}
    </Panel>

    <Dialog
      open={!!selected}
      onClose={()=>setSelected(null)}
      title={selected?.display_name||'Employee details'}
      sub={selected?`${selected.employee_number} · ${selected.designation_name||'Team Member'}`:''}
      footer={<>
        <button type="button" className="button" onClick={()=>setSelected(null)}>Close</button>
        {can('access.employees')&&<button type="button" className="button" onClick={()=>{setSelected(null);go('hr','access')}}><KeyRound size={13}/>Edit reporting line</button>}
        {can('people.read')&&<button type="button" className="button primary" onClick={()=>{setSelected(null);go('hr','people')}}><Users size={13}/>Open in People</button>}
      </>}
    >
      {selected&&<>
        <div className="profile-banner" style={{marginBottom:14}}>
          <span className="avatar-lg">{initials(selected.display_name)}</span>
          <div style={{flex:1}}>
            <h3>{selected.display_name}</h3>
            <p className="muted">{[selected.designation_name,selected.department_name,selected.site_name].filter(Boolean).join(' · ')||'Active employee'}</p>
          </div>
        </div>
        <dl className="kv" style={{marginBottom:14}}>
          <dt>Work email</dt><dd><Mail size={12} style={{verticalAlign:'-2px',marginRight:5}}/>{selected.email}</dd>
          <dt>Phone</dt><dd className="mono"><Phone size={12} style={{verticalAlign:'-2px',marginRight:5}}/>{selected.phone||'—'}</dd>
          <dt>Work location</dt><dd><MapPin size={12} style={{verticalAlign:'-2px',marginRight:5}}/>{selected.site_name||'—'}</dd>
          <dt>Default work mode</dt><dd>{selected.work_mode_default||'Site'}</dd>
          <dt>Reports to</dt>
          <dd>{selectedManager?
            <button type="button" className="link-btn" onClick={()=>setSelected(selectedManager)}>{selectedManager.display_name} ({selectedManager.designation_name||'Manager'})</button>:
            <span className="muted">Top-level executive (no manager)</span>}
          </dd>
        </dl>
        {selectedReports.length>0&&<div>
          <h4 style={{margin:'0 0 8px',fontSize:12,color:'var(--muted)',textTransform:'uppercase',letterSpacing:'.05em'}}>Direct reports ({selectedReports.length})</h4>
          <div className="org-reports-list">
            {selectedReports.map(r=><button key={r.id} type="button" className="org-dept-item" onClick={()=>setSelected(r)}>
              <span className="avatar-sm">{initials(r.display_name)}</span>
              <div style={{textAlign:'left',flex:1}}>
                <strong>{r.display_name}</strong>
                <small>{r.designation_name||'Team Member'} · {r.site_name||'—'}</small>
              </div>
              <ChevronRight size={14} className="muted"/>
            </button>)}
          </div>
        </div>}
      </>}
    </Dialog>
  </>;
}
