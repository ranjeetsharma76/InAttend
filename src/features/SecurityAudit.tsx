import {Activity,CalendarDays,Fingerprint,RefreshCw,Search,ShieldAlert,ShieldCheck,Users} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {DataGrid,ErrorState,Kpis,Loading,PageHeader,Pager,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {dateTime} from '../lib/time';

type AuditRow={
  id:string;action:string;target_id:string;occurred_at:string;
  actor_id:string;actor_name:string;actor_username:string;
};
type AuditPayload={
  items:AuditRow[];total:number;page:number;pageSize:number;pages:number;
  summary:{total24h:number;total7d:number;securityEvents:number;uniqueActors:number};
};

type Category='all'|'security'|'people'|'attendance'|'leave'|'payroll'|'devices'|'organization';
const CATEGORIES:{id:Category;label:string}[]=[
  {id:'all',label:'All events'},
  {id:'security',label:'Security & Roles'},
  {id:'people',label:'People'},
  {id:'attendance',label:'Attendance & Shifts'},
  {id:'leave',label:'Leave'},
  {id:'payroll',label:'Payroll'},
  {id:'devices',label:'Devices'},
  {id:'organization',label:'Organization'}
];



function actionCategory(action:string):{label:string;tone:'ok'|'warn'|'bad'|'info'|'violet'|'neutral'}{
  const a=action.toLowerCase();
  if(a.includes('revok')||a.includes('reject')||a.includes('reopen')||a.includes('separat'))return {label:'High sensitivity',tone:'bad'};
  if(a.startsWith('role.')||a.startsWith('auth.')||a.startsWith('password.')||a.startsWith('admin.')||a.startsWith('access.'))return {label:'Security',tone:'violet'};
  if(a.startsWith('payroll.')||a.startsWith('seal.'))return {label:'Payroll',tone:'warn'};
  if(a.startsWith('device.'))return {label:'Device',tone:'info'};
  if(a.startsWith('employee.')||a.startsWith('reporting.'))return {label:'People',tone:'ok'};
  if(a.startsWith('leave.')||a.startsWith('holiday.'))return {label:'Leave',tone:'info'};
  return {label:'Operations',tone:'neutral'};
}

function formatActionLabel(action:string){
  return action.split('.').map(s=>s.replace(/_/g,' ')).map(s=>s?s[0].toUpperCase()+s.slice(1):'').join(' · ');
}

export function SecurityAuditPage(){
  const {pageSize}=useApp();
  const [q,setQ]=useState('');
  const [category,setCategory]=useState<Category>('all');
  const [from,setFrom]=useState('');
  const [to,setTo]=useState('');
  const [page,setPage]=useState(0);
  const [size,setSize]=useState(pageSize);

  useEffect(()=>setSize(pageSize),[pageSize]);
  useEffect(()=>setPage(0),[q,category,from,to]);

  const qs=new URLSearchParams({
    page:String(page+1),
    pageSize:String(size),
    category,
    ...(q.trim()?{q:q.trim()}:{}),
    ...(from?{from}:{}),
    ...(to?{to}:{})
  }).toString();

  const audit=useData(()=>api<AuditPayload>(`/system/audit-events?${qs}`),[qs]);
  const rows=audit.data?.items||[];
  const sum=audit.data?.summary;

  function buildAuditDataset(){
    return {
      title:'Security Audit Trail',
      subtitle:`Category: ${category}${from||to?` · Range: ${from||'…'} to ${to||'…'}`:''} · Page ${page+1} of ${audit.data?.pages||1}`,
      filename:`audit-log-${category}-p${page+1}`,
      headers:['Timestamp','Classification','Action Code','Event','Actor','Username','Target Reference'],
      rows:rows.map(r=>[
        dateTime(r.occurred_at),
        actionCategory(r.action).label,
        r.action,
        formatActionLabel(r.action),
        r.actor_name,
        r.actor_username,
        r.target_id
      ])
    };
  }

  return <>
    <PageHeader
      title="Security audit trail"
      tag="Immutable ledger"
      sub="Review every administrative, security, role, device, and payroll closing action recorded for the active company."
      actions={<>
        <button className="button" onClick={()=>void audit.reload()}><RefreshCw size={14}/>Refresh</button>
        <ExportMenu
          title="Security Audit Trail"
          filename={`audit-log-${category}-p${page+1}`}
          rowCount={rows.length}
          disabled={rows.length===0}
          getDataset={buildAuditDataset}
        />
      </>}
    />

    <Kpis label="Audit activity summary" items={[
      {label:'Events (24h)',value:sum?.total24h??'—',sub:'Recent activity',tone:'info',icon:Activity},
      {label:'Events (7 days)',value:sum?.total7d??'—',sub:'Rolling week total',tone:'accent',icon:CalendarDays},
      {label:'Security & role events',value:sum?.securityEvents??'—',sub:'Grants, revocations & auth',tone:'violet',icon:ShieldCheck,onClick:()=>setCategory('security')},
      {label:'Distinct actors',value:sum?.uniqueActors??'—',sub:'Active operators recorded',tone:'ok',icon:Users}
    ]}/>

    <Panel
      title="Company audit events"
      sub="Append-only event stream scoped strictly to the active legal entity."
      actions={<span className="count">{audit.data?.total??0} matching event(s)</span>}
    >
      <div className="queue-tabs" role="group" aria-label="Filter audit category">
        {CATEGORIES.map(c=><button key={c.id} type="button" className="queue-tab" aria-pressed={category===c.id} onClick={()=>setCategory(c.id)}>{c.label}</button>)}
      </div>
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search action, actor name, username, or target ID…" aria-label="Search audit log"/></div>
        <label className="roster-filter-select"><CalendarDays size={13}/><input type="date" value={from} onChange={e=>setFrom(e.target.value)} aria-label="From date" style={{border:0,height:24,padding:0,background:'transparent'}}/></label>
        <label className="roster-filter-select"><CalendarDays size={13}/><input type="date" value={to} onChange={e=>setTo(e.target.value)} aria-label="To date" style={{border:0,height:24,padding:0,background:'transparent'}}/></label>
        {(q||category!=='all'||from||to)&&<button type="button" className="button sm" onClick={()=>{setQ('');setCategory('all');setFrom('');setTo('')}}>Reset</button>}
      </div>

      {audit.loading?<Loading/>:audit.error?<ErrorState error={audit.error} retry={audit.reload}/>:
        rows.length===0?
          <div className="empty-state">
            <div className="empty-state-icon"><ShieldAlert size={18}/></div>
            <h3>No audit events match your filters</h3>
            <p>Broaden your search or date range, or switch the category filter back to All events.</p>
          </div>:
          <>
            <DataGrid
              label="Security audit events"
              exportable={false}
              rows={rows}
              rowKey={r=>r.id}
              empty="No audit events."
              columns={[
                {id:'when',label:'Timestamp',sortBy:r=>r.occurred_at,render:r=><span className="mono">{dateTime(r.occurred_at)}</span>},
                {id:'cat',label:'Classification',sortBy:r=>actionCategory(r.action).label,render:r=>{const c=actionCategory(r.action);return <Pill tone={c.tone}>{c.label}</Pill>;}},
                {id:'action',label:'Event',sortBy:r=>r.action,render:r=><><strong>{formatActionLabel(r.action)}</strong><small className="mono">{r.action}</small></>},
                {id:'actor',label:'Actor',sortBy:r=>r.actor_name,render:r=><><strong>{r.actor_name}</strong><small className="mono">{r.actor_username}</small></>},
                {id:'target',label:'Target reference',render:r=><span className="code">{r.target_id.length>22?`${r.target_id.slice(0,18)}…`:r.target_id}</span>}
              ]}
            />
            <Pager p={{page,pages:audit.data?.pages||1,size,total:audit.data?.total||0,setPage,setSize}}/>
          </>}
    </Panel>

    <div className="info-strip" role="note" style={{marginTop:14}}>
      <Fingerprint size={15}/>
      <span><strong>Retention &amp; integrity:</strong> Every role assignment, credential rotation, payroll seal, and master record change is written atomically within the same database transaction as the change itself.</span>
    </div>
  </>;
}
