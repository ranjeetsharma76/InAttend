import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';
import {Building2,Clock3,Eye,Layers,RefreshCw,RotateCcw,Search} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {DataGrid,Dialog,ErrorState,Loading,Pager,Panel,Pill,useData,usePaged} from '../components/ui';
import {useApp} from '../lib/context';
import {dateTime,hm,shortDate,ymd} from '../lib/time';

type OutcomePunch={id:string;occurredAt:string;direction:string;source:string;workMode:string|null};
type OutcomeRow={
  rosterId:string;employeeId:string;employeeNumber:string;displayName:string;
  siteId?:string|null;siteName?:string|null;departmentId?:string|null;departmentName?:string|null;
  shiftDate:string;shiftLabel:string;overnight:boolean;shiftStart:string;shiftEnd:string;
  firstIn:string|null;lastOut:string|null;punchCount:number;punches?:OutcomePunch[];
  workedMinutes:number;netMinutes:number;lateMinutes:number;earlyExitMinutes:number;
  workModes:string[];regularizations:number;outcome:string;reasons:string[];
};
type FilterOpt={id:string;name:string};
type OutcomePayload={from:string;to:string;sites?:FilterOpt[];departments?:FilterOpt[];items:OutcomeRow[]};

function shiftAgo(days:number){const d=new Date();d.setDate(d.getDate()-days);return ymd(d);}
function fmtClock(iso:string|null){
  if(!iso)return '—';
  try{return new Date(iso).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hour12:false})}catch{return iso.slice(11,16)}
}
function outcomeTone(o:string){
  if(o==='Present'||o==='Holiday'||o==='On leave')return 'ok';
  if(o==='Late'||o==='Early exit'||o==='Half-day')return 'warn';
  if(o==='Missing punch'||o==='Absent'||o==='Conflict')return 'bad';
  return 'info';
}

export function AttendanceOutcomes({refreshKey=0}:{refreshKey?:number}){
  const {pageSize}=useApp();
  const [from,setFrom]=useState(()=>shiftAgo(14));
  const [to,setTo]=useState(()=>ymd(new Date()));
  const [employeeId,setEmployeeId]=useState('');
  const [siteId,setSiteId]=useState('');
  const [departmentId,setDepartmentId]=useState('');
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState('All');
  const [inspect,setInspect]=useState<OutcomeRow|null>(null);

  const query=useMemo(()=>{
    const qs=new URLSearchParams({from,to});
    if(employeeId)qs.set('employeeId',employeeId);
    if(siteId)qs.set('siteId',siteId);
    if(departmentId)qs.set('departmentId',departmentId);
    return `/attendance/outcomes?${qs.toString()}`;
  },[from,to,employeeId,siteId,departmentId]);
  const data=useData(()=>api<OutcomePayload>(query),[query,refreshKey]);

  const items=data.data?.items||[];
  const sites=data.data?.sites||[];
  const departments=data.data?.departments||[];

  const searched=useMemo(()=>{
    const q=search.trim().toLowerCase();
    if(!q)return items;
    return items.filter(r=>`${r.displayName} ${r.employeeNumber} ${r.siteName||''} ${r.departmentName||''} ${r.shiftLabel} ${r.outcome} ${r.reasons.join(' ')}`.toLowerCase().includes(q));
  },[items,search]);

  const counts=useMemo(()=>{
    const map:Record<string,number>={};
    for(const r of searched)map[r.outcome]=(map[r.outcome]||0)+1;
    return map;
  },[searched]);
  const rows=useMemo(()=>searched.filter(r=>filter==='All'||r.outcome===filter),[searched,filter]);
  const pg=usePaged(rows,pageSize);

  const buckets=['All','Present','Late','Early exit','Half-day','Missing punch','Absent','On leave','Holiday','Conflict','Awaiting punch'];
  const hasFilters=Boolean(employeeId||siteId||departmentId||search.trim()||filter!=='All');

  function resetFilters(){
    setEmployeeId('');
    setSiteId('');
    setDepartmentId('');
    setSearch('');
    setFilter('All');
  }

  function buildExportDataset(){
    return {
      title:'Calculated Attendance Outcomes',
      subtitle:`Period: ${from} to ${to} · Filter: ${filter}`,
      filename:`attendance-outcomes-${from}-to-${to}`,
      headers:['Date','Code','Employee','Site','Department','Shift','First IN','Last OUT','Punches','Net Worked','Late (m)','Early Exit (m)','Work Modes','Outcome','Reasons'],
      rows:rows.map(r=>[
        r.shiftDate,
        r.employeeNumber,
        r.displayName,
        r.siteName||'',
        r.departmentName||'',
        r.shiftLabel,
        fmtClock(r.firstIn),
        fmtClock(r.lastOut),
        r.punchCount,
        hm(r.netMinutes),
        r.lateMinutes,
        r.earlyExitMinutes,
        r.workModes.join('; '),
        r.outcome,
        r.reasons.join('; ')
      ])
    };
  }

  return <div className="stack">
    <div className="metric-strip">
      <div className="metric-tile"><span>Present</span><strong className="tone-ok">{counts['Present']||0}</strong><small>Full shift threshold met</small></div>
      <div className="metric-tile"><span>Late / Early exit</span><strong className="tone-warn">{(counts['Late']||0)+(counts['Early exit']||0)}</strong><small>Beyond grace period</small></div>
      <div className="metric-tile"><span>Half-day</span><strong className="tone-warn">{counts['Half-day']||0}</strong><small>Between half &amp; full threshold</small></div>
      <div className="metric-tile"><span>Missing punch / Conflict</span><strong className="tone-bad">{(counts['Missing punch']||0)+(counts['Conflict']||0)}</strong><small>Needs regularization</small></div>
      <div className="metric-tile"><span>Absent</span><strong className="tone-bad">{counts['Absent']||0}</strong><small>No punch or leave</small></div>
    </div>

    <Panel
      title="Calculated attendance outcomes"
      sub="Unites raw punches, versioned shifts, overnight site time zones, breaks, leave, holidays, regularizations, and work modes. Click Inspect on any row for full punch drill-down."
      actions={<span className="inline-actions">
        <ExportMenu
          title="Calculated Attendance Outcomes"
          subtitle={`Period: ${from} to ${to}`}
          filename={`attendance-outcomes-${from}-to-${to}`}
          rowCount={rows.length}
          disabled={rows.length===0}
          getDataset={buildExportDataset}
        />
        <button type="button" className="button sm" onClick={()=>void data.reload()}><RefreshCw size={13}/>Recalculate</button>
      </span>}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search employee, shift, or reason…" aria-label="Search attendance outcomes"/></div>
        <label style={{margin:0,display:'flex',alignItems:'center',gap:6}}>From<input type="date" value={from} onChange={e=>setFrom(e.target.value)} style={{width:136}}/></label>
        <label style={{margin:0,display:'flex',alignItems:'center',gap:6}}>To<input type="date" value={to} onChange={e=>setTo(e.target.value)} style={{width:136}}/></label>
        {sites.length>0&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteId} onChange={e=>setSiteId(e.target.value)} aria-label="Filter by site"><option value="">All sites</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {departments.length>0&&<label className="roster-filter-select"><Layers size={13}/><select value={departmentId} onChange={e=>setDepartmentId(e.target.value)} aria-label="Filter by department"><option value="">All departments</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        <EmployeeOptionSelect name="employeeFilter" required={false} emptyLabel="All active employees" value={employeeId} onChange={setEmployeeId}/>
        {hasFilters&&<button type="button" className="button sm" onClick={resetFilters}><RotateCcw size={12}/>Reset</button>}
        <span className="count">{rows.length} rostered shift(s)</span>
      </div>

      <div className="queue-tabs" role="group" aria-label="Filter by outcome">
        {buckets.map(b=>{
          const count=b==='All'?searched.length:(counts[b]||0);
          if(b!=='All'&&count===0)return null;
          return <button key={b} type="button" className="queue-tab" aria-pressed={filter===b} onClick={()=>setFilter(b)}>{b}<span>{count}</span></button>;
        })}
      </div>

      {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:
        <>
          <DataGrid
            label="Attendance outcomes"
            exportable={false}
            rows={pg.list}
            rowKey={r=>r.rosterId}
            empty="No rostered shifts match these filters. Adjust dates or assign shifts in Shifts & Rosters to evaluate attendance outcomes."
            columns={[
              {id:'date',label:'Date',sortBy:r=>r.shiftDate,render:r=><strong className="mono">{r.shiftDate}</strong>},
              {id:'emp',label:'Employee',sortBy:r=>r.displayName,render:r=><><strong>{r.displayName}</strong><small className="mono">{r.employeeNumber}{r.siteName?` · ${r.siteName}`:''}</small></>},
              {id:'shift',label:'Shift',sortBy:r=>r.shiftLabel,render:r=><>{r.shiftLabel}{r.overnight?<small className="mono">Overnight</small>:r.departmentName?<small>{r.departmentName}</small>:null}</>},
              {id:'punches',label:'First IN / Last OUT',render:r=><span className="mono">{fmtClock(r.firstIn)} / {fmtClock(r.lastOut)}<small>{r.punchCount} punch(es){r.regularizations?` · ${r.regularizations} reg`:''}</small></span>},
              {id:'worked',label:'Net worked',sortBy:r=>r.netMinutes,render:r=><span className="mono">{hm(r.netMinutes)}{r.lateMinutes>0?<small className="tone-warn">+{r.lateMinutes}m late</small>:null}</span>},
              {id:'mode',label:'Mode',render:r=>r.workModes.length?r.workModes.join(', '):'—'},
              {id:'outcome',label:'Outcome',render:r=><Pill tone={outcomeTone(r.outcome)}>{r.outcome}</Pill>},
              {id:'reason',label:'Traceable reason',render:r=><span style={{whiteSpace:'normal',display:'block',maxWidth:250}}>{r.reasons.join('; ')||'—'}</span>},
              {id:'inspect',label:'',render:r=><button type="button" className="button sm" onClick={()=>setInspect(r)}><Eye size={12}/>Inspect</button>}
            ]}
          />
          <Pager p={pg}/>
        </>}
    </Panel>

    <Dialog
      open={!!inspect}
      wide
      onClose={()=>setInspect(null)}
      title={inspect?`Attendance drill-down · ${inspect.displayName}`:'Attendance drill-down'}
      sub={inspect?`${inspect.employeeNumber} · ${shortDate(inspect.shiftDate)} · ${inspect.shiftLabel}`:''}
      footer={<button type="button" className="button primary" onClick={()=>setInspect(null)}>Done</button>}
    >
      {inspect&&<div className="stack">
        <div className="payroll-totals-strip">
          <div><small>Outcome</small><strong><Pill tone={outcomeTone(inspect.outcome)}>{inspect.outcome}</Pill></strong></div>
          <div><small>Net worked</small><strong className="mono">{hm(inspect.netMinutes)}</strong></div>
          <div><small>Gross worked</small><strong className="mono">{hm(inspect.workedMinutes)}</strong></div>
          <div><small>Late arrival</small><strong className={`mono ${inspect.lateMinutes?'tone-warn':''}`}>{inspect.lateMinutes}m</strong></div>
          <div><small>Early exit</small><strong className={`mono ${inspect.earlyExitMinutes>15?'tone-warn':''}`}>{inspect.earlyExitMinutes}m</strong></div>
        </div>

        <div className="form-section">
          <h4>Shift &amp; site context</h4>
          <dl className="kv" style={{margin:0}}>
            <dt>Site / Department</dt><dd>{[inspect.siteName,inspect.departmentName].filter(Boolean).join(' · ')||'—'}</dd>
            <dt>Scheduled shift</dt><dd className="mono">{dateTime(inspect.shiftStart)} → {dateTime(inspect.shiftEnd)}{inspect.overnight?' (Overnight)':''}</dd>
            <dt>Work modes</dt><dd>{inspect.workModes.length?inspect.workModes.join(', '):'Standard'}</dd>
            <dt>Regularizations</dt><dd className="mono">{inspect.regularizations} linked request(s)</dd>
          </dl>
        </div>

        <div className="form-section">
          <h4>Traceable rule evaluation</h4>
          {inspect.reasons.length?
            <ul className="plain-list" style={{margin:0}}>{inspect.reasons.map((rsn,i)=><li key={i}><span>{rsn}</span></li>)}</ul>:
            <p className="muted" style={{margin:0,fontSize:12}}>Standard shift evaluation applied.</p>}
        </div>

        <div className="form-section" style={{marginBottom:0}}>
          <h4><Clock3 size={13} style={{verticalAlign:'-2px',marginRight:6}}/>Captured punches ({inspect.punches?.length??inspect.punchCount})</h4>
          {inspect.punches&&inspect.punches.length>0?
            <div className="table-scroll">
              <table>
                <thead><tr><th>Timestamp</th><th>Direction</th><th>Work mode</th><th>Source</th></tr></thead>
                <tbody>
                  {inspect.punches.map(p=><tr key={p.id}>
                    <td className="mono"><strong>{dateTime(p.occurredAt)}</strong></td>
                    <td><Pill tone={p.direction==='IN'?'ok':'info'}>{p.direction}</Pill></td>
                    <td>{p.workMode?<Pill tone={p.workMode==='WFH'?'violet':'info'}>{p.workMode}</Pill>:'—'}</td>
                    <td>{p.source}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>:
            <p className="muted" style={{margin:0,fontSize:12}}>No raw punches were recorded within this shift’s capture window.</p>}
        </div>
      </div>}
    </Dialog>
  </div>;
}
