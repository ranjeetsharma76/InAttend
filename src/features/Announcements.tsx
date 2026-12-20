import {Archive,Bell,Building2,Megaphone,Pin,Plus,Trash2} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {go} from '../lib/router';
import {shortDate} from '../lib/time';

export type Announcement={
  id:string;title:string;body:string;category:string;priority:'Normal'|'Important'|'Urgent';
  site_id:string|null;site_name:string|null;pinned:boolean;expires_at:string|null;status:string;
  created_at:string;created_by_name:string|null;
};

const CATEGORIES=['HR Update','Policy','Holiday','Payroll','Event','IT & Ops'] as const;

export function NoticeboardBanner(){
  const {moduleOn}=useApp();
  const enabled=moduleOn('announcements');
  const feed=useData(()=>enabled?api<Announcement[]>('/announcements'):Promise.resolve([] as Announcement[]),[enabled]);
  if(!enabled||!feed.data?.length)return null;
  const pinned=feed.data.filter(a=>a.pinned);
  const top=pinned[0]||feed.data[0];
  if(!top)return null;
  const tone=top.priority==='Urgent'?'var(--bad-soft)':top.priority==='Important'?'color-mix(in srgb,var(--accent,#0D9488) 9%,var(--surface))':'var(--surface-2)';
  const border=top.priority==='Urgent'?'color-mix(in srgb,var(--bad) 32%,var(--line))':top.priority==='Important'?'color-mix(in srgb,var(--accent,#0D9488) 32%,var(--line))':'var(--line)';
  const accent=top.priority==='Urgent'?'var(--bad)':top.priority==='Important'?'var(--accent,#0D9488)':'var(--text-2)';

  return (
    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,padding:'10px 14px',borderRadius:12,background:tone,border:`1px solid ${border}`}}>
      <div style={{display:'flex',alignItems:'center',gap:10,minWidth:0}}>
        <span style={{width:28,height:28,borderRadius:8,background:'var(--surface)',border:`1px solid ${border}`,display:'inline-flex',alignItems:'center',justifyContent:'center',color:accent,flexShrink:0}}>
          <Megaphone size={15}/>
        </span>
        <div style={{minWidth:0}}>
          <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}>
            <strong style={{fontSize:13,color:'var(--text)'}}>{top.title}</strong>
            <Pill tone={top.priority==='Urgent'?'bad':top.priority==='Important'?'accent':'neutral'}>{top.category}</Pill>
            {top.pinned&&<span style={{fontSize:11,color:accent,fontWeight:600}}>Pinned</span>}
          </div>
          <div style={{fontSize:12,color:'var(--text-2)',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',maxWidth:'65vw'}}>{top.body}</div>
        </div>
      </div>
      <button type="button" className="button sm" onClick={()=>go('my','announcements')}>
        Noticeboard ({feed.data.length}) →
      </button>
    </div>
  );
}

export function AnnouncementsPage({adminMode=false}:{adminMode?:boolean}){
  const {can}=useApp();
  const canManage=adminMode&&(can('people.write')||can('org.write'));
  const feed=useData(()=>api<Announcement[]>(canManage?'/announcements?all=1':'/announcements'),[canManage]);
  const sites=useData(()=>canManage?api<{id:string;code:string;name:string}[]>('/org/sites'):Promise.resolve([]),[canManage]);

  const [open,setOpen]=useState(false);
  const [title,setTitle]=useState('');
  const [body,setBody]=useState('');
  const [category,setCategory]=useState<string>('HR Update');
  const [priority,setPriority]=useState<'Normal'|'Important'|'Urgent'>('Normal');
  const [siteId,setSiteId]=useState('');
  const [pinned,setPinned]=useState(false);
  const [expiresAt,setExpiresAt]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');

  async function createNotice(e:FormEvent){
    e.preventDefault();setErr('');setMsg('');setBusy(true);
    try{
      await api('/announcements',{method:'POST',body:JSON.stringify({title,body,category,priority,siteId:siteId||null,pinned,expiresAt:expiresAt||null})});
      setOpen(false);setTitle('');setBody('');setPinned(false);setExpiresAt('');setSiteId('');
      setMsg('Announcement published to company noticeboard.');
      await feed.reload();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function togglePin(a:Announcement){
    setErr('');
    try{
      await api(`/announcements/${a.id}`,{method:'PATCH',body:JSON.stringify({pinned:!a.pinned})});
      await feed.reload();
    }catch(x){setErr((x as Error).message)}
  }

  async function toggleArchive(a:Announcement){
    setErr('');
    try{
      await api(`/announcements/${a.id}`,{method:'PATCH',body:JSON.stringify({status:a.status==='Active'?'Archived':'Active'})});
      await feed.reload();
    }catch(x){setErr((x as Error).message)}
  }

  async function removeNotice(id:string){
    setErr('');
    try{
      await api(`/announcements/${id}`,{method:'DELETE'});
      setMsg('Announcement deleted.');
      await feed.reload();
    }catch(x){setErr((x as Error).message)}
  }

  const rows=feed.data||[];
  const activeCount=rows.filter(r=>r.status==='Active').length;
  const pinnedCount=rows.filter(r=>r.status==='Active'&&r.pinned).length;
  const urgentCount=rows.filter(r=>r.status==='Active'&&r.priority==='Urgent').length;
  const siteTargeted=rows.filter(r=>r.site_id).length;

  return <>
    <PageHeader
      title={canManage?'HR Announcements & Company Noticeboard':'Company Noticeboard'}
      tag="Communications"
      sub={canManage?'Publish company-wide or site-specific HR updates, policy notices, and pinned dashboard alerts.':'Official company announcements, policy updates, holiday notices and HR bulletins.'}
      actions={canManage&&<button type="button" className="button primary" onClick={()=>{setErr('');setOpen(true)}}><Plus size={14}/>New Announcement</button>}
    />

    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis label="Noticeboard overview" items={[
      {label:'Active notices',value:activeCount,tone:'info',sub:'Visible to employees',icon:Megaphone},
      {label:'Pinned banners',value:pinnedCount,tone:'ok',sub:'Shown on My Dashboard',icon:Pin},
      {label:'Urgent bulletins',value:urgentCount,tone:urgentCount?'bad':'neutral',sub:'High-priority alerts',icon:Bell},
      {label:'Site-specific',value:siteTargeted,tone:'violet',sub:'Targeted to one site',icon:Building2},
    ]}/>

    <Panel title="Published Notices" sub="Pinned announcements automatically appear at the top of employee dashboards.">
      {feed.loading?<Loading rows={3}/>:feed.error?<ErrorState error={feed.error} retry={feed.reload}/>:!rows.length?
        <div className="panel-body muted">No announcements published yet.</div>:
        <div className="panel-body" style={{display:'flex',flexDirection:'column',gap:12}}>
          {rows.map(a=>(
            <article key={a.id} style={{border:'1px solid var(--line)',borderLeft:`4px solid ${a.priority==='Urgent'?'var(--bad,#dc2626)':a.priority==='Important'?'var(--accent,#0D9488)':'var(--muted,#64748b)'}`,borderRadius:10,padding:14,background:a.status==='Archived'?'var(--surface-2)':'var(--surface)'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,flexWrap:'wrap'}}>
                <div>
                  <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBottom:4}}>
                    <strong style={{fontSize:14.5}}>{a.title}</strong>
                    <Pill tone={a.priority==='Urgent'?'bad':a.priority==='Important'?'accent':'neutral'}>{a.priority}</Pill>
                    <Pill tone="neutral">{a.category}</Pill>
                    {a.pinned&&<Pill tone="ok"><Pin size={10}/> Pinned</Pill>}
                    {a.site_name?<Pill tone="violet">{a.site_name}</Pill>:<Pill tone="neutral">All Sites</Pill>}
                    {a.status==='Archived'&&<Pill tone="warn">Archived</Pill>}
                  </div>
                  <p style={{margin:'6px 0 8px',fontSize:13,lineHeight:1.55,color:'var(--text-2)',whiteSpace:'pre-wrap'}}>{a.body}</p>
                  <div className="muted" style={{fontSize:11.5}}>
                    Posted by {a.created_by_name||'HR'} · {shortDate(a.created_at.slice(0,10))}{a.expires_at?` · Expires ${shortDate(a.expires_at)}`:''}
                  </div>
                </div>
                {canManage&&<div className="inline-actions">
                  <button type="button" className="button sm" onClick={()=>void togglePin(a)}><Pin size={12}/>{a.pinned?'Unpin':'Pin'}</button>
                  <button type="button" className="button sm" onClick={()=>void toggleArchive(a)}><Archive size={12}/>{a.status==='Active'?'Archive':'Restore'}</button>
                  <button type="button" className="button sm danger" onClick={()=>void removeNotice(a.id)} aria-label="Delete announcement"><Trash2 size={12}/></button>
                </div>}
              </div>
            </article>
          ))}
        </div>}
    </Panel>

    <Dialog open={open} onClose={()=>setOpen(false)} title="Publish Company Announcement" sub="Broadcast updates to all employees or target a specific work site." footer={<>
      <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
      <button className="button primary" form="new-announcement-form" disabled={busy}>{busy?'Publishing…':'Publish Notice'}</button>
    </>}>
      <form id="new-announcement-form" onSubmit={createNotice}>
        <label>Headline<input value={title} onChange={e=>setTitle(e.target.value)} required maxLength={180} placeholder="e.g. FY 2026-27 Investment Proof Submission Window Open"/></label>
        <div className="sub-grid-2">
          <label>Category
            <select value={category} onChange={e=>setCategory(e.target.value)}>
              {CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Priority
            <select value={priority} onChange={e=>setPriority(e.target.value as 'Normal'|'Important'|'Urgent')}>
              <option value="Normal">Normal</option>
              <option value="Important">Important</option>
              <option value="Urgent">Urgent</option>
            </select>
          </label>
        </div>
        <div className="sub-grid-2">
          <label>Audience site
            <select value={siteId} onChange={e=>setSiteId(e.target.value)}>
              <option value="">All Sites (Company-wide)</option>
              {(sites.data||[]).map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
            </select>
          </label>
          <label>Auto-expire date (optional)<input type="date" value={expiresAt} onChange={e=>setExpiresAt(e.target.value)}/></label>
        </div>
        <label>Message body<textarea rows={4} value={body} onChange={e=>setBody(e.target.value)} required maxLength={4000} placeholder="Share key dates, instructions or policy details…"/></label>
        <label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8}}><input type="checkbox" checked={pinned} onChange={e=>setPinned(e.target.checked)} style={{width:'auto'}}/> Pin to top of Employee Dashboard</label>
      </form>
    </Dialog>
  </>;
}
