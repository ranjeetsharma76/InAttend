import {AlertCircle,CheckCircle2,Clock3,LifeBuoy,MessageSquare,Plus,Search,Send,UserCheck} from 'lucide-react';
import {useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {dateTime,shortDate} from '../lib/time';

type Ticket={
  id:string;ticket_number:string;employee_id:string;employee_number?:string;employee_name?:string;
  category:string;priority:'Low'|'Normal'|'High'|'Urgent';subject:string;description:string;
  status:'Open'|'In Progress'|'Resolved'|'Closed';assigned_name?:string|null;resolution_note?:string|null;
  comment_count:number;created_at:string;updated_at:string;resolved_at:string|null;
};
type TicketDetail={
  ticket:Ticket;
  comments:{id:string;author_name:string;isInternal:boolean;body:string;created_at:string}[];
};

const CATEGORIES=['Payroll & Tax','Attendance & Shift','Leave & Holidays','HR Documents','IT & Access','Facilities','General HR'] as const;

export function HelpdeskPage({adminMode=false}:{adminMode?:boolean}){
  const list=useData(()=>api<Ticket[]>(adminMode?'/helpdesk/tickets':'/self/tickets'),[adminMode]);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const detail=useData(()=>selectedId?api<TicketDetail>(`/helpdesk/tickets/${selectedId}`):Promise.resolve(null),[selectedId]);

  const [statusFilter,setStatusFilter]=useState('');
  const [catFilter,setCatFilter]=useState('');
  const [search,setSearch]=useState('');
  const [createOpen,setCreateOpen]=useState(false);
  const [category,setCategory]=useState<string>(CATEGORIES[0]);
  const [priority,setPriority]=useState<'Low'|'Normal'|'High'|'Urgent'>('Normal');
  const [subject,setSubject]=useState('');
  const [description,setDescription]=useState('');
  const [reply,setReply]=useState('');
  const [isInternal,setIsInternal]=useState(false);
  const [resNote,setResNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [formErr,setFormErr]=useState('');
  const [msg,setMsg]=useState('');

  function openTicket(id:string,resolution=''){
    if(id===selectedId)return;
    setReply('');
    setIsInternal(false);
    setResNote(resolution);
    setErr('');
    setSelectedId(id);
  }

  async function submitTicket(e:FormEvent){
    e.preventDefault();setFormErr('');setErr('');setMsg('');setBusy(true);
    try{
      const r=await api<{id:string;ticketNumber:string}>('/self/tickets',{method:'POST',body:JSON.stringify({category,priority,subject,description})});
      setCreateOpen(false);setSubject('');setDescription('');
      setMsg(`Ticket ${r.ticketNumber} submitted to HR Helpdesk.`);
      await list.reload();
      openTicket(r.id);
    }catch(x){setFormErr((x as Error).message)}finally{setBusy(false)}
  }

  async function postReply(e:FormEvent){
    e.preventDefault();if(!selectedId||!reply.trim())return;
    setErr('');setBusy(true);
    try{
      await api(`/helpdesk/tickets/${selectedId}/comments`,{method:'POST',body:JSON.stringify({body:reply.trim(),isInternal:adminMode&&isInternal})});
      setReply('');setIsInternal(false);
      await Promise.all([detail.reload(),list.reload()]);
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function updateTicket(patch:Record<string,unknown>){
    if(!selectedId)return;setErr('');setBusy(true);
    try{
      await api(`/helpdesk/tickets/${selectedId}`,{method:'PATCH',body:JSON.stringify(patch)});
      if(patch.status==='In Progress')setResNote('');
      setMsg('Ticket updated.');
      await Promise.all([detail.reload(),list.reload()]);
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const rows=list.data||[];
  const filtered=useMemo(()=>{
    const term=search.trim().toLowerCase();
    return rows.filter(t=>(!statusFilter||t.status===statusFilter)&&(!catFilter||t.category===catFilter)&&(!term||`${t.ticket_number} ${t.subject} ${t.description} ${t.employee_name||''} ${t.employee_number||''}`.toLowerCase().includes(term)));
  },[rows,statusFilter,catFilter,search]);
  const openCount=rows.filter(t=>t.status==='Open').length;
  const inProgCount=rows.filter(t=>t.status==='In Progress').length;
  const resolvedCount=rows.filter(t=>t.status==='Resolved'||t.status==='Closed').length;
  const urgentCount=rows.filter(t=>(t.priority==='Urgent'||t.priority==='High')&&t.status!=='Resolved'&&t.status!=='Closed').length;
  const unassigned=rows.filter(t=>!t.assigned_name&&t.status==='Open').length;

  return <>
    <PageHeader
      title={adminMode?'HR Helpdesk & Ticket Console':'HR Helpdesk & Support'}
      tag="Support"
      sub={adminMode?'Manage employee queries across payroll, attendance, leave, documents and IT with threaded replies and SLA tracking.':'Raise HR, payroll, attendance or IT tickets and track responses in one place.'}
      actions={!adminMode&&<button type="button" className="button primary" onClick={()=>{setErr('');setFormErr('');setCreateOpen(true)}}><Plus size={14}/>Raise Ticket</button>}
    />

    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis label="Helpdesk metrics" items={[
      {label:'Open tickets',value:openCount,tone:openCount?'warn':'ok',sub:'Awaiting first action',icon:LifeBuoy},
      {label:'In progress',value:inProgCount,tone:'info',sub:'Actively being worked',icon:Clock3},
      {label:'Resolved / Closed',value:resolvedCount,tone:'ok',sub:'Completed requests',icon:CheckCircle2},
      {label:'High / Urgent open',value:urgentCount,tone:urgentCount?'bad':'neutral',sub:'Priority escalations',icon:AlertCircle},
      {label:'Unassigned queue',value:unassigned,tone:unassigned?'warn':'neutral',sub:'Ready for agent pickup',icon:UserCheck},
      {label:'Total tickets',value:rows.length,tone:'violet',sub:'All categories',icon:MessageSquare},
    ]}/>

    <div className="grid g-main">
      <Panel title={adminMode?'Employee Ticket Queue':'My Support Tickets'} sub="Click any ticket to view conversation history and update status.">
        <div className="toolbar">
          <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search ticket #, subject, employee…" aria-label="Search helpdesk tickets"/></div>
          <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} aria-label="Filter by status" style={{width:'auto'}}>
            <option value="">All statuses</option>
            <option value="Open">Open</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>
          <select value={catFilter} onChange={e=>setCatFilter(e.target.value)} aria-label="Filter by category" style={{width:'auto'}}>
            <option value="">All categories</option>
            {CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
          </select>
          <span className="count">{filtered.length} ticket(s)</span>
        </div>
        {list.loading?<Loading rows={4}/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:
          <DataGrid
            label="Helpdesk tickets"
            rows={filtered}
            rowKey={t=>t.id}
            empty="No helpdesk tickets found."
            columns={[
              {id:'no',label:'Ticket',render:t=><button type="button" className="link" disabled={busy} onClick={()=>openTicket(t.id,t.resolution_note||'')}><strong className="mono">{t.ticket_number}</strong><small style={{display:'block',color:'var(--text-2)'}}>{t.subject}</small></button>},
              ...(adminMode?[{id:'emp',label:'Employee',render:(t:Ticket)=><><span>{t.employee_name}</span><small className="mono" style={{display:'block'}}>{t.employee_number}</small></>}]:[]),
              {id:'cat',label:'Category',render:t=><Pill tone="neutral">{t.category}</Pill>},
              {id:'pri',label:'Priority',render:t=><Pill tone={t.priority==='Urgent'||t.priority==='High'?'bad':t.priority==='Low'?'neutral':'info'}>{t.priority}</Pill>},
              {id:'st',label:'Status',render:t=><Pill tone={t.status==='Resolved'||t.status==='Closed'?'ok':t.status==='In Progress'?'info':'warn'}>{t.status}</Pill>},
              {id:'upd',label:'Updated',render:t=><span className="mono">{shortDate(t.updated_at.slice(0,10))}</span>},
            ]}
          />}
      </Panel>

      <Panel title={detail.data?`${detail.data.ticket.ticket_number} · ${detail.data.ticket.subject}`:'Ticket Thread'} sub={detail.data?`${detail.data.ticket.category} · Priority ${detail.data.ticket.priority}${detail.data.ticket.assigned_name?` · Assigned to ${detail.data.ticket.assigned_name}`:''}`:'Select a ticket from the list to inspect and reply.'}>
        {!selectedId?<div className="panel-body muted">Select a ticket to open the conversation thread.</div>:
         detail.loading?<Loading rows={3}/>:
         detail.error?<ErrorState error={detail.error} retry={detail.reload}/>:
         detail.data&&<div className="panel-body" style={{display:'flex',flexDirection:'column',gap:12}}>
          <div style={{background:'var(--surface-2)',padding:12,borderRadius:8,fontSize:13,lineHeight:1.55}}>
            <div style={{display:'flex',justifyContent:'space-between',marginBottom:6,fontSize:11.5,color:'var(--muted)'}}>
              <span>{detail.data.ticket.employee_name||'You'} · {dateTime(detail.data.ticket.created_at)}</span>
              <Pill tone={detail.data.ticket.status==='Resolved'||detail.data.ticket.status==='Closed'?'ok':detail.data.ticket.status==='In Progress'?'info':'warn'}>{detail.data.ticket.status}</Pill>
            </div>
            <div style={{whiteSpace:'pre-wrap'}}>{detail.data.ticket.description}</div>
          </div>

          {detail.data.ticket.resolution_note&&<div className="info-strip">
            <strong>Resolution</strong> {detail.data.ticket.resolution_note}
          </div>}
          {adminMode&&<div style={{display:'flex',flexDirection:'column',gap:8,padding:10,border:'1px solid var(--line)',borderRadius:8}}>
            <div className="inline-actions" style={{flexWrap:'wrap'}}>
              <button type="button" className="button sm" disabled={busy} onClick={()=>void updateTicket({assignToMe:true,status:'In Progress'})}><UserCheck size={12}/>{detail.data.ticket.status==='Closed'?'Reopen and assign to me':'Assign to Me'}</button>
              <button type="button" className="button sm primary" disabled={busy} onClick={()=>void updateTicket({status:'Resolved',resolutionNote:resNote||'Resolved by HR'})}><CheckCircle2 size={12}/>Mark Resolved</button>
              <button type="button" className="button sm" disabled={busy} onClick={()=>void updateTicket({status:'Closed',resolutionNote:resNote||detail.data?.ticket.resolution_note||'Closed'})}>Close</button>
            </div>
            <input value={resNote} onChange={e=>setResNote(e.target.value)} maxLength={500} placeholder="Resolution summary (optional)…"/>
          </div>}

          <div style={{display:'flex',flexDirection:'column',gap:8,maxHeight:260,overflowY:'auto'}}>
            {detail.data.comments.map(c=>(
              <div key={c.id} style={{padding:'8px 12px',borderRadius:8,border:'1px solid var(--line)',background:c.isInternal?'var(--warn-soft)':'var(--surface-2)',fontSize:12.5}}>
                <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'var(--muted)',marginBottom:4}}>
                  <strong>{c.author_name}{c.isInternal?' (Internal HR Note)':''}</strong>
                  <span className="mono">{dateTime(c.created_at)}</span>
                </div>
                <div style={{whiteSpace:'pre-wrap'}}>{c.body}</div>
              </div>
            ))}
            {!detail.data.comments.length&&<span className="muted" style={{fontSize:12}}>No replies yet.</span>}
          </div>

          {detail.data.ticket.status==='Closed'?<p className="muted">This ticket is closed.</p>:<form onSubmit={postReply} style={{display:'flex',flexDirection:'column',gap:8}}>
            <textarea rows={2} value={reply} onChange={e=>setReply(e.target.value)} maxLength={2000} placeholder="Write a reply…" required/>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              {adminMode?<label style={{display:'flex',flexDirection:'row',alignItems:'center',gap:6,margin:0,fontSize:12}}><input type="checkbox" checked={isInternal} onChange={e=>setIsInternal(e.target.checked)} style={{width:'auto'}}/>Internal HR note</label>:<span/>}
              <button className="button primary sm" disabled={busy||!reply.trim()}><Send size={12}/>Send Reply</button>
            </div>
          </form>}
         </div>}
      </Panel>
    </div>

    <Dialog open={createOpen} onClose={()=>{setCreateOpen(false);setFormErr('');}} title="Raise HR Helpdesk Ticket" sub="Our HR, Payroll and Ops teams will respond directly in this ticket thread." footer={<>
      <button type="button" className="button" onClick={()=>{setCreateOpen(false);setFormErr('');}}>Cancel</button>
      <button className="button primary" form="new-ticket-form" disabled={busy}>{busy?'Submitting…':'Submit Ticket'}</button>
    </>}>
      <form id="new-ticket-form" onSubmit={submitTicket}>
        {formErr&&<div className="alert error" role="alert">{formErr}</div>}
        <div className="sub-grid-2">
          <label>Category
            <select value={category} onChange={e=>setCategory(e.target.value)}>
              {CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Priority
            <select value={priority} onChange={e=>setPriority(e.target.value as 'Low'|'Normal'|'High'|'Urgent')}>
              <option value="Low">Low</option>
              <option value="Normal">Normal</option>
              <option value="High">High</option>
              <option value="Urgent">Urgent</option>
            </select>
          </label>
        </div>
        <label>Subject<input value={subject} onChange={e=>setSubject(e.target.value)} required maxLength={180} placeholder="e.g. Form 16 PAN correction / Shift swap query"/></label>
        <label>Details<textarea rows={4} value={description} onChange={e=>setDescription(e.target.value)} required maxLength={4000} placeholder="Provide dates, pay period or relevant details…"/></label>
      </form>
    </Dialog>
  </>;
}
