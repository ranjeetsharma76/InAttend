import {AlertTriangle,ArrowDown,ArrowLeftRight,ArrowUp,Banknote,Building2,CalendarDays,CalendarPlus,CalendarRange,Camera,Check,CheckCircle2,ChevronLeft,ChevronRight,Clock3,Download,FileEdit,House,KeyRound,Laptop,Layers,ListChecks,LogOut,MapPin,Printer,RefreshCw,Search,ShieldCheck,UserCheck,Users,WifiOff,X} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {DayQuickActionDialog} from '../components/DayQuickActionDialog';
import {ExportMenu} from '../components/ExportMenu';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,statusTone,Tabs,useData} from '../components/ui';
import {WhoIsAwayCalendar} from '../components/WhoIsAwayCalendar';
import {DecisionDialog,type TeamRequest} from '../dashboards/ManagerDashboard';
import {useApp} from '../lib/context';
import {useOfflinePunchQueue} from '../lib/offlineQueue';
import {go,parse} from '../lib/router';
import {downloadTableCsv} from '../lib/tableExport';
import {dateTime,hm,monthName,pad,shortDate,tz,ymd,zoneDate} from '../lib/time';
import {summarizeUserAgent} from './ActiveSessionsPanel';
import {ApplyLeave,type MyBalance} from './ApplyLeave';
import {MyAssignedAssetsPanel} from './AssetsManager';
import {MyOvertime,TeamOvertime} from './AttendancePolicy';
import {CompOffPanel,EncashmentPanel} from './LeaveExtras';
import {MyLeaveLedger} from './MyLeaveLedger';
import {OptionalHolidays} from './OptionalHolidays';
import {MyRegularization,MyRegularizationList,MyWorkModesList,TeamRegularizations,TeamWorkModes} from './Regularization';
import {MyRosterAndSwaps,TeamSwapsQueue} from './ShiftManagement';
import {AccountSecurityCards,DelegationDialog} from './SecurityGovernance';

type Request={id:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;decision_reason:string|null;submitted_at?:string;leave_type?:string|null};
type Punch={id:string;occurred_at:string;direction:string;source:string;work_mode?:string|null;display_name?:string;employee_number?:string};
type FieldTrailItem={id:string;occurred_at:string;direction:string;source:string;work_mode:string|null;latitude:number|null;longitude:number|null;accuracy_m:number|null;geofence_status:string|null;distance_m:number|null;offline_queued:number;synced_at:string|null;location_note:string|null;has_selfie:number};
type SiteDay={date:string;timeZone:string;punches:Punch[];workedMinutes:number;punchCount:number;exceptions:string[]};
type SelfProfile={employee:{id:string;display_name:string;employee_number:string};role:string;sites:{effective_from:string;effective_to:string|null;name:string;time_zone:string}[]};

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';
const modeTone=(m?:string|null)=>m==='WFH'?'violet':m==='Office'?'info':m==='Site'?'ok':'neutral';
function geofenceLabel(status:string){
  switch(status){
    case 'inside':return 'Inside site';
    case 'outside':return 'Outside site';
    case 'missing':return 'Location not provided';
    case 'unchecked':return 'Geofence not checked';
    case 'kiosk':return 'Kiosk location not verified';
    case 'verified':return 'Legacy verification';
    default:return `Geofence: ${status}`;
  }
}
function weekdayName(iso:string){
  try{return new Date(iso+'T12:00:00').toLocaleDateString('en-IN',{weekday:'short'})}catch{return ''}
}

export function MyAttendancePage(){
  const {moduleOn}=useApp();
  const shiftsOn=moduleOn('shifts');
  const leaveOn=moduleOn('leave');
  const onDutyOn=moduleOn('on_duty');
  const overtimeOn=moduleOn('overtime');
  const [tab,setTab]=useState<'logs'|'roster'|'field'|'requests'>('logs');
  const offline=useOfflinePunchQueue();
  const [regularize,setRegularize]=useState<{open:boolean;date?:string}>({open:false});
  const [quickDay,setQuickDay]=useState<string|null>(null);
  const [workModeShortcut,setWorkModeShortcut]=useState(false);
  function requestWorkMode(){
    setWorkModeShortcut(true);
    setQuickDay(zoneDate(new Date(),tz));
  }
  const [summaryOpen,setSummaryOpen]=useState(false);
  const [regRefresh,setRegRefresh]=useState(0);
  const [msg,setMsg]=useState('');
  const [showRaw,setShowRaw]=useState(false);
  const [month,setMonth]=useState(()=>{const d=new Date();return {y:d.getFullYear(),m:d.getMonth()}});

  const last=new Date(month.y,month.m+1,0).getDate();
  const ym=`${month.y}-${pad(month.m+1)}`;
  const from=`${ym}-01`,to=`${ym}-${pad(last)}`;

  const p=useData(()=>api<Punch[]>('/self/punches'),[]);
  const fieldTrail=useData(()=>api<FieldTrailItem[]>(`/self/field-trail?from=${from}&to=${to}`),[from,to]);
  const profile=useData(()=>api<SelfProfile>('/self'),[]);
  const heat=useData(()=>api<{days:SiteDay[];unassigned:{date:string}[]}>(`/self/site-days?${new URLSearchParams({from,to})}`),[from,to]);
  const regs=useData(()=>api<{id:string;status:string}[]>('/self/regularizations'),[regRefresh]);
  const wms=useData(()=>onDutyOn?api<{id:string;status:string}[]>('/self/work-modes'):Promise.resolve([] as {id:string;status:string}[]),[regRefresh,onDutyOn]);

  const days=heat.data?.days||[];
  const presentDays=days.filter(d=>d.punchCount>0&&!d.exceptions.length).length;
  const incompleteDays=days.filter(d=>d.exceptions.length>0).length;
  const totalMins=days.reduce((a,d)=>a+d.workedMinutes,0);
  const avgMins=presentDays?Math.round(totalMins/presentDays):0;
  const pendingRegs=(regs.data||[]).filter(r=>r.status==='Pending').length+(onDutyOn?(wms.data||[]).filter(r=>r.status==='Pending').length:0);

  const punchByDate=useMemo(()=>{
    const map=new Map<string,{firstIn:string|null;lastOut:string|null;mode:string|null}>();
    for(const {date:d,punches} of heat.data?.days||[])for(const item of punches){
      const cur=map.get(d)||{firstIn:null,lastOut:null,mode:null};
      if(item.direction==='IN'&&!cur.firstIn)cur.firstIn=item.occurred_at;
      if(item.direction==='OUT')cur.lastOut=item.occurred_at;
      if(item.work_mode&&!cur.mode)cur.mode=item.work_mode;
      map.set(d,cur);
    }
    return map;
  },[heat.data]);

  const sortedDays=useMemo(()=>[...days].sort((a,b)=>b.date.localeCompare(a.date)),[days]);
  const chronologicalDays=useMemo(()=>[...days].sort((a,b)=>a.date.localeCompare(b.date)),[days]);

  function exportMonthlyCsv(){
    const empName=profile.data?.employee.display_name||'Employee';
    const empNo=profile.data?.employee.employee_number||'';
    const site=profile.data?.sites?.[0]?.name||'';
    downloadTableCsv({
      title:`Attendance Summary ${ym}`,
      filename:`attendance-summary-${empNo||ym}-${ym}`,
      headers:['Employee','Employee Code','Site','Month','Date','Day','Status','First In','Last Out','Work Mode','Effective Hours','Minutes','Punches','Exceptions / Notes'],
      rows:chronologicalDays.map(d=>{
        const pd=punchByDate.get(d.date);
        return [
          empName,empNo,site,ym,d.date,weekdayName(d.date),
          d.exceptions.length?'Incomplete':'Present',
          shortTimeOnly(pd?.firstIn||null,d.timeZone),
          shortTimeOnly(pd?.lastOut||null,d.timeZone),
          pd?.mode||'—',
          hm(d.workedMinutes),
          d.workedMinutes,
          d.punchCount,
          d.exceptions.join('; ')||'Paired'
        ];
      }),
    });
    setMsg(`Downloaded monthly attendance CSV for ${monthName(month.y,month.m)}.`);
  }

  return <>
    <PageHeader
      title="My attendance"
      tag="Attendance logs"
      sub="Track your daily work hours, click any day to request Leave, Regularization, or WFH / On-Duty, and export monthly registers."
      actions={<>
        <button className="button" onClick={()=>setSummaryOpen(true)}><Printer size={14}/>Monthly Summary</button>
        {onDutyOn&&<button className="button" onClick={requestWorkMode}><House size={14}/>Request WFH / On-Duty</button>}
        <button className="button primary" onClick={()=>setRegularize({open:true})}><FileEdit size={14}/>Regularize Attendance</button>
      </>}
    />
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Days worked',value:presentDays,sub:monthName(month.y,month.m),tone:'ok',icon:CheckCircle2},
      {label:'Avg daily hours',value:avgMins?hm(avgMins):'—',sub:`Total ${hm(totalMins)}`,tone:'accent',icon:Clock3},
      {label:'Incomplete days',value:incompleteDays,sub:incompleteDays?'Needs regularization':'All punches paired',tone:incompleteDays?'bad':'neutral',icon:AlertTriangle},
      {label:'Pending requests',value:pendingRegs,sub:onDutyOn?'Regularizations & WFH':'Regularizations',tone:pendingRegs?'warn':'info',icon:FileEdit,onClick:()=>setTab('requests')}
    ]}/>

    <Tabs label="My attendance sections" value={tab} onChange={setTab} items={[
      {id:'logs',label:'Attendance Log',icon:Clock3},
      ...(shiftsOn?[{id:'roster' as const,label:'Published Roster & Swaps',icon:CalendarRange}]:[]),
      {id:'field',label:`Field Check-In Trail${offline.items.length?` (${offline.items.length} offline)`:''}`,icon:MapPin},
      {id:'requests',label:`${onDutyOn?'Requests & WFH':'Requests'}${pendingRegs?` (${pendingRegs})`:''}`,icon:FileEdit}
    ]}/>

    {tab==='logs'&&<div className="stack">
      <Panel
        className="att-monthly-panel"
        title={`Monthly log · ${monthName(month.y,month.m)}`}
        sub="Click any date in the strip or table to inspect punches or submit Leave, Regularization, or WFH / On-Duty."
        actions={<div className="inline-actions">
          <div className="cal-nav">
            <button aria-label="Previous month" onClick={()=>setMonth(prev=>prev.m?{y:prev.y,m:prev.m-1}:{y:prev.y-1,m:11})}>‹</button>
            <span>{monthName(month.y,month.m)}</span>
            <button aria-label="Next month" onClick={()=>setMonth(prev=>prev.m===11?{y:prev.y+1,m:0}:{y:prev.y,m:prev.m+1})}>›</button>
          </div>
          <div className="seg-filter" role="group" aria-label="Attendance view">
            <button type="button" className={!showRaw?'active':''} onClick={()=>setShowRaw(false)}>Daily log</button>
            <button type="button" className={showRaw?'active':''} onClick={()=>setShowRaw(true)}>Raw punches</button>
          </div>
          <button type="button" className="button sm" disabled={chronologicalDays.length===0} onClick={exportMonthlyCsv}><Download size={13}/>CSV</button>
        </div>}
      >
        {!showRaw&&<>
          {heat.loading?<Loading/>:heat.error?<ErrorState error={heat.error} retry={heat.reload}/>:<>
            <div className="att-strip-wrap">
              <div className="att-strip" role="list" aria-label={`Attendance strip ${monthName(month.y,month.m)}`} style={{['--strip-days' as string]:last}}>
                {Array.from({length:last},(_,i)=>{
                  const dayNum=i+1;
                  const date=`${month.y}-${pad(month.m+1)}-${pad(dayNum)}`;
                  const dow=weekdayName(date);
                  const isToday=date===ymd(new Date());
                  const item=days.find(x=>x.date===date);
                  const statusClass=item?(item.exceptions.length?'d-x':'d-p'):'is-empty';
                  return <button
                    key={date}
                    type="button"
                    role="listitem"
                    className={`att-cell ${statusClass} ${isToday?'is-today':''}`}
                    title={item?`${date} (${dow}) · ${hm(item.workedMinutes)} · ${item.exceptions.join(', ')||'Paired'}`:`${date} (${dow}) · Click for Leave, Regularization, or WFH`}
                    onClick={()=>setQuickDay(date)}
                  >
                    <span className="att-dow">{dow.slice(0,2)}</span>
                    <strong className="att-num">{pad(dayNum)}</strong>
                    <span className="att-dot" aria-hidden="true">{item?(item.exceptions.length?'!':'✓'):'–'}</span>
                  </button>;
                })}
              </div>
              <div className="legend">
                <span><i className="d-p"/>Present / Paired</span>
                <span><i className="d-x"/>Incomplete punch</span>
                <span>– Click any date tile for Leave, Regularization, or WFH / On-Duty</span>
              </div>
            </div>
            {sortedDays.length===0?
              <div className="empty-state">
                <div className="empty-state-icon"><Clock3 size={18}/></div>
                <h3>No attendance logged in {monthName(month.y,month.m)}</h3>
                <p>Clock in from your dashboard or click any date in the strip above to request regularization, leave, or WFH.</p>
                <button className="button primary sm" onClick={()=>go('my')}>Go to Punch Clock</button>
              </div>:
              <DataGrid label="Daily attendance log" rows={sortedDays} rowKey={d=>d.date} empty="No attendance days." columns={[
                {id:'date',label:'Date',render:d=><>
                  <strong className="mono">{shortDate(d.date)}</strong>
                  <small className="muted">{weekdayName(d.date)}</small>
                </>},
                {id:'status',label:'Status',render:d=>d.exceptions.length?<Pill tone="bad">Incomplete</Pill>:<Pill tone="ok">Present</Pill>},
                {id:'hours',label:'Effective hours',render:d=>{
                  const pct=Math.min(100,Math.round((d.workedMinutes/480)*100));
                  return <div className="hrs-bar-cell">
                    <span className="mono"><strong>{hm(d.workedMinutes)}</strong></span>
                    <div className="hrs-bar"><span style={{width:`${pct}%`}} className={d.exceptions.length?'is-warn':pct>=90?'is-ok':'is-info'}/></div>
                  </div>;
                }},
                {id:'punches',label:'Punches',render:d=><span className="mono">{d.punchCount}</span>},
                {id:'notes',label:'Details',render:d=>d.exceptions.length?<span className="tone-bad">{d.exceptions.join(', ')}</span>:<span className="muted">Paired</span>},
                {id:'act',label:'Actions',render:d=><span className="inline-actions">
                  {d.exceptions.length>0&&<button className="button sm primary" onClick={()=>setRegularize({open:true,date:d.date})}><FileEdit size={12}/>Regularize Attendance</button>}
                  <button className="button sm" onClick={()=>setQuickDay(d.date)}>Day actions</button>
                </span>}
              ]}/>}
          </>}
        </>}

        {showRaw&&(p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:
          <DataGrid label="Raw punches" rows={p.data||[]} rowKey={x=>x.id} empty="No punches recorded yet." columns={[
            {id:'time',label:'Time',render:x=><span className="mono">{dateTime(x.occurred_at)}</span>},
            {id:'direction',label:'Direction',render:x=><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill>},
            {id:'mode',label:'Work mode',render:x=>x.work_mode?<Pill tone={modeTone(x.work_mode)}>{x.work_mode}</Pill>:'—'},
            {id:'source',label:'Source',render:x=>x.source}
          ]}/>)}
      </Panel>
    </div>}

    {tab==='roster'&&shiftsOn&&<MyRosterAndSwaps/>}

    {tab==='field'&&<div className="stack">
      {offline.items.length>0&&<Panel
        title={`Offline Punch Queue (${offline.items.length} pending)`}
        sub="Punches captured on this device while offline. They sync automatically when back online, or click Sync Now."
        actions={<button type="button" className="button sm primary" disabled={!offline.online||offline.syncing} onClick={()=>{void offline.syncNow().then(()=>{void fieldTrail.reload();void p.reload();void heat.reload();})}}><RefreshCw size={13}/>{offline.syncing?'Syncing…':'Sync Now'}</button>}
      >
        <DataGrid label="Offline punch queue" rows={offline.items} rowKey={x=>x.clientEventId} empty="No queued punches." columns={[
          {id:'ts',label:'Captured at',render:x=><span className="mono">{dateTime(x.occurredAt)}</span>},
          {id:'dir',label:'Direction',render:x=><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill>},
          {id:'mode',label:'Mode',render:x=><Pill tone="warn">{x.workMode}</Pill>},
          {id:'gps',label:'GPS',render:x=>x.latitude!=null&&x.longitude!=null?<span className="mono">{x.latitude.toFixed(4)}, {x.longitude.toFixed(4)}</span>:<span className="muted">No GPS</span>},
          {id:'note',label:'Field note',render:x=>x.locationNote||<span className="muted">—</span>},
          {id:'st',label:'State',render:()=><Pill tone="warn"><WifiOff size={11}/>Queued locally</Pill>}
        ]}/>
      </Panel>}
      <Panel
        title={`Field Check-In & GPS Trail · ${monthName(month.y,month.m)}`}
        sub="GPS-tagged, selfie-verified, Field Duty, and offline-synced attendance punches."
        actions={<button type="button" className="button sm" onClick={()=>void fieldTrail.reload()}><RefreshCw size={13}/>Refresh</button>}
      >
        {offline.lastSyncMsg&&<div className="alert" role="status" style={{margin:'12px 16px 0'}}>{offline.lastSyncMsg}</div>}
        {fieldTrail.loading?<Loading/>:fieldTrail.error?<ErrorState error={fieldTrail.error} retry={fieldTrail.reload}/>:
          <DataGrid label="Field check-in trail" rows={fieldTrail.data||[]} rowKey={x=>x.id} empty="No GPS, selfie, Field Duty, or offline-synced check-ins recorded for this month yet." columns={[
            {id:'ts',label:'Time',render:x=><span className="mono">{dateTime(x.occurred_at)}</span>},
            {id:'dir',label:'Dir',render:x=><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill>},
            {id:'mode',label:'Mode',render:x=>x.work_mode?<Pill tone={modeTone(x.work_mode)}>{x.work_mode}</Pill>:'—'},
            {id:'gps',label:'Coordinates & Geofence',render:x=><>
              {x.latitude!=null&&x.longitude!=null?<span className="mono">{Number(x.latitude).toFixed(4)}, {Number(x.longitude).toFixed(4)}</span>:<span className="muted">No coordinates</span>}
              {x.geofence_status&&<div style={{marginTop:3}}><Pill tone={x.geofence_status==='inside'?'ok':x.geofence_status==='outside'||x.geofence_status==='missing'?'warn':'neutral'}>{geofenceLabel(x.geofence_status)}{x.distance_m!=null?` (${x.distance_m}m)`:''}</Pill></div>}
            </>},
            {id:'ev',label:'Evidence & Sync',render:x=><div className="inline-actions">
              {Number(x.has_selfie)===1&&<Pill tone="info"><Camera size={11}/>Selfie</Pill>}
              {Number(x.offline_queued)===1&&<Pill tone="violet">Offline synced</Pill>}
              {Number(x.has_selfie)!==1&&Number(x.offline_queued)!==1&&<span className="muted">{x.source}</span>}
            </div>},
            {id:'note',label:'Field note',render:x=>x.location_note||<span className="muted">—</span>}
          ]}/>}
      </Panel>
    </div>}

    {tab==='requests'&&<div className="stack">
      {onDutyOn&&<MyWorkModesList refreshKey={regRefresh} onRequest={requestWorkMode}/>}
      <MyRegularizationList refreshKey={regRefresh} onRequest={d=>setRegularize({open:true,date:d})}/>
      {overtimeOn&&<MyOvertime from={from} to={to}/>}
    </div>}

    <Dialog
      open={summaryOpen}
      onClose={()=>setSummaryOpen(false)}
      wide
      title={`Monthly Attendance Register · ${monthName(month.y,month.m)}`}
      sub={profile.data?`${profile.data.employee.display_name} (${profile.data.employee.employee_number}) · ${profile.data.sites?.[0]?.name||'Unassigned site'}`:`Attendance summary for ${monthName(month.y,month.m)}`}
      footer={<>
        <button type="button" className="button" onClick={()=>setSummaryOpen(false)}>Close</button>
        <button type="button" className="button" disabled={chronologicalDays.length===0} onClick={exportMonthlyCsv}><Download size={14}/>Download CSV</button>
        <button type="button" className="button primary" onClick={()=>window.print()}><Printer size={14}/>Print / Save PDF</button>
      </>}
    >
      <div className="payroll-totals-strip" style={{marginBottom:12}}>
        <div><small>Days present</small><strong className="mono tone-ok">{presentDays} d</strong></div>
        <div><small>Incomplete days</small><strong className={`mono ${incompleteDays?'tone-bad':''}`}>{incompleteDays} d</strong></div>
        <div><small>Total worked</small><strong className="mono">{hm(totalMins)}</strong></div>
        <div><small>Daily average</small><strong className="mono">{avgMins?hm(avgMins):'—'}</strong></div>
        <div><small>Logged dates</small><strong className="mono">{chronologicalDays.length}</strong></div>
      </div>
      {chronologicalDays.length===0?
        <p className="muted" style={{margin:'8px 0'}}>No attendance entries recorded in {monthName(month.y,month.m)}.</p>:
        <div className="table-scroll" style={{maxHeight:380}}>
          <table>
            <thead><tr><th>Date</th><th>Day</th><th>Status</th><th>First In</th><th>Last Out</th><th>Mode</th><th>Worked</th><th>Notes</th></tr></thead>
            <tbody>
              {chronologicalDays.map(d=>{
                const pd=punchByDate.get(d.date);
                return <tr key={d.date}>
                  <td className="mono"><strong>{d.date}</strong></td>
                  <td>{weekdayName(d.date)}</td>
                  <td>{d.exceptions.length?<Pill tone="bad">Incomplete</Pill>:<Pill tone="ok">Present</Pill>}</td>
                  <td className="mono">{shortTimeOnly(pd?.firstIn||null,d.timeZone)}</td>
                  <td className="mono">{shortTimeOnly(pd?.lastOut||null,d.timeZone)}</td>
                  <td>{pd?.mode?<Pill tone={modeTone(pd.mode)}>{pd.mode}</Pill>:'—'}</td>
                  <td className="mono"><strong>{hm(d.workedMinutes)}</strong></td>
                  <td>{d.exceptions.length?<span className="tone-bad">{d.exceptions.join(', ')}</span>:<span className="muted">Paired</span>}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
    </Dialog>

    <MyRegularization
      open={regularize.open}
      defaultDate={regularize.date}
      onClose={()=>setRegularize({open:false})}
      onChanged={()=>{void p.reload();void heat.reload();setRegRefresh(n=>n+1)}}
    />
    <DayQuickActionDialog
      date={quickDay}
      startWithWorkMode={workModeShortcut}
      zone={tz}
      leaveOn={leaveOn}
      onDutyOn={onDutyOn}
      cell={quickDay?(()=>{const d=days.find(x=>x.date===quickDay);return d?(d.exceptions.length?{cls:'d-x',label:'MP',title:d.exceptions.join(', ')}:{cls:'d-p',label:hm(d.workedMinutes),title:`${d.punchCount} punches`}):undefined})():undefined}
      onClose={()=>{setQuickDay(null);setWorkModeShortcut(false)}}
      onDone={m=>{setMsg(m);void p.reload();void heat.reload();setRegRefresh(n=>n+1)}}
    />
  </>;
}

export function MyLeavePage({params}:{params:URLSearchParams}){
  const r=useData(()=>api<Request[]>('/self/leave'),[]);
  const bal=useData(()=>api<MyBalance>('/self/leave-balance'),[]);
  const today=new Date().toISOString().slice(0,10);
  const hol=useData(()=>api<{holiday_date:string;name:string}[]>(`/self/upcoming-holidays?from=${today}`),[today]);
  const paramAction=params.get('action')||'';
  const [apply,setApply]=useState<{open:boolean;typeId?:string}>(()=>({open:paramAction==='apply'}));
  useEffect(()=>{if(paramAction==='apply')setApply({open:true})},[paramAction]);
  const [statusFilter,setStatusFilter]=useState('All');
  const [search,setSearch]=useState('');
  const [msg,setMsg]=useState(''),[err,setErr]=useState(''),[confirm,setConfirm]=useState<Request|null>(null);

  async function cancel(x:Request){
    setConfirm(null);setErr('');setMsg('');
    try{
      await api(`/self/leave/${x.id}/cancel`,{method:'POST'});
      setMsg(x.status==='Pending'?'Leave request withdrawn.':'Leave cancelled and days credited back to your balance.');
      await Promise.all([r.reload(),bal.reload()]);
    }catch(e){setErr((e as Error).message)}
  }

  const raw=params.get('section')||'';
  const section=(['requests','compoff','encashment','holidays','ledger'].includes(raw)?raw:'requests') as 'requests'|'compoff'|'encashment'|'holidays'|'ledger';
  const activeTypes=(bal.data?.types||[]).filter(t=>t.active);
  const trackedTypes=activeTypes.filter(t=>t.tracksBalance);
  const allReqs=r.data||[];
  const requests=allReqs.filter(x=>{
    if(statusFilter!=='All'&&x.status!==statusFilter)return false;
    if(search.trim()&&!`${x.leave_type||''} ${x.reason} ${x.start_date} ${x.end_date}`.toLowerCase().includes(search.trim().toLowerCase()))return false;
    return true;
  });
  const pendingReqs=allReqs.filter(x=>x.status==='Pending');
  const upcomingApproved=allReqs.filter(x=>x.status==='Approved'&&x.end_date>=today).sort((a,b)=>a.start_date.localeCompare(b.start_date));
  const currentYear=today.slice(0,4);
  const usedThisYear=allReqs.filter(x=>x.status==='Approved'&&x.start_date.startsWith(currentYear)&&x.start_date<=today).reduce((s,x)=>s+x.leave_days,0);
  const totalAvailable=bal.data?.tracked?Math.round(trackedTypes.reduce((s,t)=>s+t.available,0)*100)/100:null;
  const totalQuota=bal.data?.tracked?Math.round(trackedTypes.reduce((s,t)=>s+(t.annualEntitlement&&t.annualEntitlement>0?t.annualEntitlement:Math.max(t.balance,0)),0)*100)/100:null;
  const nextHoliday=(hol.data||[])[0];

  function exportLeaveCsv(){
    downloadTableCsv({
      title:`My Leave Requests ${currentYear}`,
      filename:`my-leave-requests-${currentYear}`,
      headers:['Leave Type','Start Date','End Date','Days','Status','Reason','Decision Note','Submitted'],
      rows:requests.map(x=>[x.leave_type||'General leave',x.start_date,x.end_date,x.leave_days,x.status,x.reason,x.decision_reason||'',x.submitted_at||'']),
    });
    setMsg(`Exported ${requests.length} leave request(s) to CSV.`);
  }

  return <>
    <PageHeader
      title="My leave"
      tag="Leave & Time Off"
      sub="Track leave quotas, apply for time off, claim compensatory offs, request encashment, and audit your running balance ledger."
      actions={<>
        <button className="button" onClick={()=>go('my','leave',{section:'holidays'},true)}><CalendarDays size={15}/>Optional holidays</button>
        <button className="button primary" onClick={()=>setApply({open:true})}><CalendarPlus size={15}/>Apply leave</button>
      </>}
    />

    {msg&&<div className="alert" role="status">{msg}</div>}
    {err&&<div className="alert error" role="alert">{err}</div>}

    <Kpis label="Leave summary" items={[
      {label:'Available balance',value:bal.loading?'…':totalAvailable,tone:'accent',sub:bal.data?.tracked?'After pending deductions':'Balance not tracked',icon:CalendarDays,onClick:()=>go('my','leave',{section:'ledger'},true)},
      {label:'Annual quota',value:bal.loading?'…':totalQuota,tone:'neutral',sub:`${trackedTypes.length} tracked type(s)`,icon:Layers,onClick:()=>go('my','leave',{section:'ledger'},true)},
      {label:'Pending requests',value:r.loading?'…':pendingReqs.length,tone:pendingReqs.length?'warn':'ok',sub:`${pendingReqs.reduce((s,x)=>s+x.leave_days,0)} day(s) awaiting manager`,icon:Clock3,onClick:()=>{setStatusFilter('Pending');go('my','leave',undefined,true)}},
      {label:'Upcoming approved',value:r.loading?'…':upcomingApproved.reduce((s,x)=>s+x.leave_days,0),tone:'info',sub:upcomingApproved[0]?`Next ${shortDate(upcomingApproved[0].start_date)}`:'None scheduled',icon:CalendarRange},
      {label:`Used in ${currentYear}`,value:r.loading?'…':usedThisYear,tone:'ok',sub:`${allReqs.filter(x=>x.status==='Approved'&&x.start_date.startsWith(currentYear)).length} approved request(s)`,icon:CheckCircle2},
      {label:'Upcoming holidays',value:hol.loading?'…':(hol.data||[]).length,tone:'violet',sub:nextHoliday?`${nextHoliday.name} · ${shortDate(nextHoliday.holiday_date)}`:'No holidays scheduled',icon:CalendarPlus,onClick:()=>go('my','leave',{section:'holidays'},true)}
    ]}/>

    {activeTypes.length>0&&<div className="block" style={{marginBottom:'var(--gap)'}}>
      <Panel
        title="Leave balances by type"
        sub="Live quotas after pending deductions. Choose any type to apply directly."
        actions={<button type="button" className="link" onClick={()=>go('my','leave',{section:'ledger'},true)}>View ledger →</button>}
      >
        <div className="panel-body">
          <div className="leave-quota-grid" aria-label="Leave balances">
            {activeTypes.map((t,idx)=>{
              const quota=t.annualEntitlement&&t.annualEntitlement>0?Math.max(t.annualEntitlement,t.balance):Math.max(t.balance,1);
              const pct=t.tracksBalance?Math.min(100,Math.round((Math.max(0,t.available)/quota)*100)):100;
              const barClass=!t.tracksBalance?'is-info':pct<25?'is-warn':idx%2===0?'is-ok':'is-info';
              return <div key={t.id} className="leave-quota-item">
                <div className="leave-quota-head">
                  <div className="leave-quota-name">
                    <strong>{t.name}</strong>
                    <span className="muted mono" style={{fontSize:11}}>{t.code}</span>
                  </div>
                  <div className="leave-quota-right">
                    <span className="mono" style={{fontSize:12.5}}>
                      {t.tracksBalance?<><strong>{t.available}</strong> <span className="muted">/ {quota} avail</span></>:<span className="muted">Untracked</span>}
                    </span>
                    <button type="button" className="link" style={{fontSize:11.5}} onClick={()=>setApply({open:true,typeId:t.id})}>Apply</button>
                  </div>
                </div>
                <div className="hrs-bar"><span style={{width:`${pct}%`}} className={barClass}/></div>
                <div className="leave-quota-sub">
                  <span>{t.tracksBalance?`Opening/Current: ${t.balance}d`:(t.paid?'Paid leave · no balance cap':'Unpaid (Loss of Pay)')}</span>
                  <span>{t.pending>0?`${t.pending}d pending approval`:t.paid?'Paid':'Unpaid'}</span>
                </div>
              </div>;
            })}
          </div>
        </div>
      </Panel>
    </div>}

    <Tabs label="Leave sections" value={section} onChange={v=>go('my','leave',v==='requests'?undefined:{section:v},true)} items={[
      {id:'requests',label:`My Requests (${allReqs.length})`,icon:CalendarDays},
      {id:'compoff',label:'Comp-Off',icon:Clock3},
      {id:'encashment',label:'Encashment',icon:Banknote},
      {id:'holidays',label:`Holidays (${(hol.data||[]).length})`,icon:CalendarPlus},
      {id:'ledger',label:'Balance Ledger',icon:ListChecks}
    ]}/>

    {section==='requests'&&<Panel
      title="Leave request history"
      sub="Pending requests can be withdrawn; future approved leaves can be cancelled to restore your balance immediately."
      actions={<span className="inline-actions">
        <div className="input-icon"><Search size={13}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search type or reason…" aria-label="Search my leave requests"/></div>
        <div className="seg-filter" role="group" aria-label="Filter leave requests">
          {['All','Pending','Approved','Rejected'].map(s=><button key={s} type="button" className={statusFilter===s?'active':''} onClick={()=>setStatusFilter(s)}>{s}</button>)}
        </div>
        <button type="button" className="button sm" disabled={requests.length===0} onClick={exportLeaveCsv}><Download size={13}/>CSV</button>
      </span>}
    >
      {r.loading?<Loading/>:r.error?<ErrorState error={r.error} retry={r.reload}/>:requests.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarDays size={18}/></div>
          <h3>No {statusFilter==='All'?'':statusFilter.toLowerCase()+' '}leave requests</h3>
          <p>{statusFilter==='All'&&!search?'Use Apply leave above to request time off from your reporting manager.':'Clear your search or switch the filter to All to see your full history.'}</p>
          {statusFilter==='All'&&!search&&<button className="button primary sm" onClick={()=>setApply({open:true})}><CalendarPlus size={14}/>Apply leave</button>}
        </div>:
        <div className="table-scroll" role="region" aria-label="My leave requests" tabIndex={0}>
          <table>
            <thead><tr><th>Leave type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th>Submitted</th><th/></tr></thead>
            <tbody>
              {requests.map(x=><tr key={x.id}>
                <td><strong>{x.leave_type||'General leave'}</strong></td>
                <td className="mono">{shortDate(x.start_date)} – {shortDate(x.end_date)}</td>
                <td className="mono"><strong>{x.leave_days}</strong></td>
                <td style={{whiteSpace:'normal',maxWidth:300}}>{x.reason}</td>
                <td><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</td>
                <td className="mono">{dateTime(x.submitted_at)}</td>
                <td>
                  {x.status==='Pending'&&<button className="button sm" onClick={()=>setConfirm(x)}>Withdraw</button>}
                  {x.status==='Approved'&&x.start_date>today&&<button className="button sm danger" onClick={()=>setConfirm(x)}>Cancel</button>}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </Panel>}

    {section==='compoff'&&<CompOffPanel mode="self"/>}
    {section==='encashment'&&<EncashmentPanel mode="self"/>}
    {section==='holidays'&&<div className="stack">
      <Panel title="Upcoming company holidays" sub="Mandatory company holidays automatically excluded from leave calculations.">
        {hol.loading?<Loading/>:hol.error?<ErrorState error={hol.error} retry={hol.reload}/>:(hol.data||[]).length===0?
          <p className="muted" style={{margin:0}}>No upcoming company holidays scheduled.</p>:
          <div className="table-scroll">
            <table>
              <thead><tr><th>Date</th><th>Holiday</th></tr></thead>
              <tbody>
                {(hol.data||[]).map(h=><tr key={h.holiday_date+h.name}>
                  <td className="mono"><strong>{shortDate(h.holiday_date)}</strong> <span className="muted">({h.holiday_date})</span></td>
                  <td>{h.name}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
      </Panel>
      <OptionalHolidays mode="self"/>
    </div>}
    {section==='ledger'&&<MyLeaveLedger/>}

    <ApplyLeave
      open={apply.open}
      defaultTypeId={apply.typeId}
      onClose={()=>{setApply({open:false});if(paramAction)go('my','leave',section==='requests'?undefined:{section},true);}}
      onDone={()=>{setMsg('Leave request submitted to your reporting manager.');void Promise.all([r.reload(),bal.reload()])}}
    />

    <Dialog open={!!confirm} onClose={()=>setConfirm(null)} title={confirm?.status==='Pending'?'Withdraw leave request?':'Cancel approved leave?'} sub={confirm?`${confirm.leave_type||'Leave'} · ${shortDate(confirm.start_date)} – ${shortDate(confirm.end_date)} · ${confirm.leave_days} day(s)`:''} footer={<>
      <button className="button" onClick={()=>setConfirm(null)}>Keep it</button>
      <button className="button danger" onClick={()=>confirm&&void cancel(confirm)}>{confirm?.status==='Pending'?'Withdraw':'Cancel leave'}</button>
    </>}>
      <p className="muted" style={{marginTop:0}}>{confirm?.status==='Pending'?'Your manager will no longer see this pending request.':'Deducted leave days will be returned to your balance immediately. The cancelled entry remains in your history.'}</p>
    </Dialog>
  </>;
}

type SelfSession={sessionId:string;createdAt:string|null;lastSeenAt:string|null;expiresAt:string;ipAddress:string|null;userAgent:string|null;isCurrent:boolean};

export function AccountPage({user,onLogout}:{user:{displayName:string;hasEmployee:boolean};onLogout:()=>void}){
  const {moduleOn,companyName}=useApp();
  const profile=useData(()=>user.hasEmployee?api<SelfProfile>('/self'):Promise.resolve(null),[user.hasEmployee]);
  const sessions=useData(()=>api<{items:SelfSession[]}>('/self/sessions'),[]);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [sessMsg,setSessMsg]=useState(''),[sessErr,setSessErr]=useState(''),[sessBusy,setSessBusy]=useState('');

  async function password(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    if(form.get('newPassword')!==form.get('confirmation')){setError('The new passwords do not match.');return}
    setBusy(true);setError('');
    try{
      await api('/password/change',{method:'POST',body:JSON.stringify({currentPassword:form.get('currentPassword'),newPassword:form.get('newPassword')})});
      onLogout();
    }catch(err){setError((err as Error).message);setBusy(false)}
  }

  async function revokeSession(id:string){
    setSessBusy(id);setSessErr('');setSessMsg('');
    try{
      await api(`/self/sessions/${id}`,{method:'DELETE'});
      setSessMsg('Signed out that session.');
      await sessions.reload();
    }catch(err){setSessErr((err as Error).message)}
    finally{setSessBusy('')}
  }

  async function revokeOthers(){
    setSessBusy('others');setSessErr('');setSessMsg('');
    try{
      const out=await api<{revoked:number}>('/self/sessions/revoke-others',{method:'POST'});
      setSessMsg(out.revoked?`Signed out ${out.revoked} other active session(s).`:'No other active sessions were found.');
      await sessions.reload();
    }catch(err){setSessErr((err as Error).message)}
    finally{setSessBusy('')}
  }

  const currentSite=profile.data?.sites?.[0];
  const sessionList=sessions.data?.items||[];
  const otherCount=sessionList.filter(s=>!s.isCurrent).length;

  return <>
    <PageHeader title="My account" tag="Profile & Security" sub="Update your password, manage two-factor authentication and review active sessions."/>
    <div className="stack">
      <div className="grid g-2">
        {user.hasEmployee?<Panel title="Employee profile" sub="Managed by HR Administration. Contact HR for transfer or detail updates.">
          {profile.loading?<Loading/>:profile.error?<ErrorState error={profile.error} retry={profile.reload}/>:profile.data&&<div className="panel-body">
            <div className="profile-banner">
              <span className="avatar-lg">{initials(profile.data.employee.display_name)}</span>
              <div>
                <h3>{profile.data.employee.display_name}</h3>
                <p className="muted mono">{profile.data.employee.employee_number} · {currentSite?.name||'No site assigned'}</p>
              </div>
            </div>
            <dl className="kv" style={{marginTop:14}}>
              <dt>Employee number</dt><dd className="mono">{profile.data.employee.employee_number}</dd>
              <dt>Primary site</dt><dd>{currentSite?.name||'—'}</dd>
              <dt>Site time zone</dt><dd className="mono">{currentSite?.time_zone||'—'}</dd>
              <dt>Assigned since</dt><dd className="mono">{currentSite?.effective_from||'—'}</dd>
            </dl>
          </div>}
        </Panel>:<Panel title="Signed in as">
          <div className="panel-body profile-banner">
            <span className="avatar-lg">{initials(user.displayName)}</span>
            <div><h3>{user.displayName}</h3><p className="muted">{companyName}</p></div>
          </div>
        </Panel>}
        <Panel title="Change password" sub="Changing your password signs you out of all active sessions immediately.">
          <form className="panel-body" onSubmit={password}>
            <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required/></label>
            <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={256} required/></label>
            <label>Confirm new password<input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={256} required/></label>
            <p className="muted" style={{fontSize:12,margin:'0 0 12px'}}>Use at least 12 characters with uppercase, lowercase, a number, and a special character.</p>
            {error&&<div className="alert error" role="alert">{error}</div>}
            <button className="button primary" disabled={busy}><KeyRound size={14}/>{busy?'Updating…':'Change password'}</button>
          </form>
        </Panel>
      </div>

      <AccountSecurityCards hasEmployee={user.hasEmployee}/>

      {user.hasEmployee&&moduleOn('assets')&&<MyAssignedAssetsPanel/>}

      <Panel
        title="Active sign-in sessions"
        sub="Devices and browsers currently signed in to your account. Revoke any session you do not recognize."
        actions={<span className="inline-actions">
          <button type="button" className="button sm" onClick={()=>void sessions.reload()}><RefreshCw size={13}/>Refresh</button>
          {otherCount>0&&<button type="button" className="button sm danger" disabled={sessBusy==='others'} onClick={()=>void revokeOthers()}><LogOut size={13}/>Sign out other sessions ({otherCount})</button>}
        </span>}
      >
        {sessErr&&<div className="alert error" role="alert" style={{margin:'12px 16px 0'}}>{sessErr}</div>}
        {sessMsg&&<div className="alert" role="status" style={{margin:'12px 16px 0'}}>{sessMsg}</div>}
        {sessions.loading?<Loading/>:sessions.error?<ErrorState error={sessions.error} retry={sessions.reload}/>:
          <DataGrid label="Your active sessions" rows={sessionList} rowKey={s=>s.sessionId} empty="No active sessions found." columns={[
            {id:'client',label:'Device / Browser',render:s=><span style={{display:'inline-flex',alignItems:'center',gap:6}} title={s.userAgent||''}><Laptop size={14}/><strong>{summarizeUserAgent(s.userAgent)}</strong>{s.isCurrent&&<Pill tone="ok">This device</Pill>}</span>},
            {id:'ip',label:'IP Address',render:s=><span className="mono">{s.ipAddress||'—'}</span>},
            {id:'last',label:'Last active',render:s=><span className="mono">{s.lastSeenAt?dateTime(s.lastSeenAt):s.createdAt?dateTime(s.createdAt):'—'}</span>},
            {id:'exp',label:'Expires',render:s=><span className="mono">{dateTime(s.expiresAt)}</span>},
            {id:'act',label:'Action',render:s=>s.isCurrent?<span className="muted" style={{fontSize:12}}>Current session</span>:<button type="button" className="button sm danger" disabled={sessBusy===s.sessionId} onClick={()=>void revokeSession(s.sessionId)}><LogOut size={12}/>Revoke</button>}
          ]}/>}
      </Panel>
    </div>
  </>;
}

export function ApprovalsPage(){
  const {moduleOn}=useApp();
  const leaveOn=moduleOn('leave');
  const shiftsOn=moduleOn('shifts');
  const onDutyOn=moduleOn('on_duty');
  const overtimeOn=moduleOn('overtime');
  const [tab,setTab]=useState<'leave'|'regularizations'|'workmodes'|'overtime'|'swaps'|'compoff'|'holidays'>(()=>shiftsOn&&parse().params.get('tab')==='swaps'?'swaps':leaveOn?'leave':'regularizations');
  const [leaveFilter,setLeaveFilter]=useState<'Pending'|'Approved'|'Rejected'|'All'>('Pending');
  const [review,setReview]=useState<TeamRequest|null>(null);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [bulkMode,setBulkMode]=useState<'Approved'|'Rejected'|null>(null);
  const [bulkReason,setBulkReason]=useState('');
  const [bulkBusy,setBulkBusy]=useState(false);
  const [bulkErr,setBulkErr]=useState('');
  const [msg,setMsg]=useState('');
  const [delegationOpen,setDelegationOpen]=useState(false);

  const [leavePage,setLeavePage]=useState(1);
  const leaveQuery=`/team/leave/paged?page=${leavePage}&pageSize=25&status=${leaveFilter}`;
  const r=useData(()=>leaveOn?api<{items:TeamRequest[];total:number;page:number;totalPages:number;hasMore:boolean}>(leaveQuery):Promise.resolve(null),[leaveOn,leaveQuery]);
  async function exportLeave(){const csv=await apiText(leaveQuery+'&export=true');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='team-leave-approvals.csv';a.click();URL.revokeObjectURL(url)}

  const approvalSummary=useData(()=>api<{managerApprovals:{allAssigned:Record<string,number>;totalPending:number}|null}>('/notifications/summary'),[]);
  useEffect(()=>{const refresh=()=>void approvalSummary.reload();window.addEventListener('inattend:approvals-changed',refresh);return()=>window.removeEventListener('inattend:approvals-changed',refresh)},[approvalSummary.reload]);
  const totals=approvalSummary.data?.managerApprovals?.allAssigned||{};
  const pLeave=totals.leave||0,pReg=totals.regularizations||0,pWm=totals.workModes||0,pOt=totals.overtime||0,pSwap=totals.swaps||0,pCo=totals.compOff||0,pHol=totals.holidays||0;
  const totalPending=approvalSummary.data?.managerApprovals?.totalPending||0;

  const leaveRows=r.data?.items||[];
  const pendingLeaveIds=leaveRows.filter(x=>x.status==='Pending').map(x=>x.id);
  const validSelected=selectedIds.filter(id=>pendingLeaveIds.includes(id));
  const allPendingSelected=pendingLeaveIds.length>0&&validSelected.length===pendingLeaveIds.length;

  function toggleOne(id:string){setSelectedIds(cur=>cur.includes(id)?cur.filter(x=>x!==id):[...cur,id])}
  function toggleAll(){setSelectedIds(allPendingSelected?[]:pendingLeaveIds)}

  async function runBulkLeave(){
    if(!bulkMode||!validSelected.length||!bulkReason.trim())return;
    setBulkBusy(true);setBulkErr('');setMsg('');
    try{
      const out=await api<{processed:number;skipped:{id:string;name?:string;error:string}[]}>('/team/leave/bulk-decision',{
        method:'POST',
        body:JSON.stringify({ids:validSelected,decision:bulkMode,reason:bulkReason.trim()})
      });
      setBulkMode(null);setBulkReason('');setSelectedIds([]);
      const skipNote=out.skipped.length?` · ${out.skipped.length} skipped (${out.skipped.map(s=>`${s.name||s.id.slice(0,6)}: ${s.error}`).join('; ')})`:'';
      setMsg(`${bulkMode} ${out.processed} leave request(s)${skipNote}`);
      await r.reload();
    }catch(e){setBulkErr((e as Error).message)}finally{setBulkBusy(false)}
  }

  return <>
    <PageHeader
      title="Approvals inbox"
      tag={totalPending?`${totalPending} pending`:'All caught up'}
      sub="Review requests individually or select multiple pending items to approve or reject in bulk with a single audited reason."
      actions={<>
        <button type="button" className="button" onClick={()=>setDelegationOpen(true)}><UserCheck size={14}/>Out-of-Office Delegation</button>
        <button type="button" className="button" onClick={()=>go('manager','team-attendance')}><CalendarRange size={14}/>Who’s Away calendar</button>
      </>}
    />
    <DelegationDialog open={delegationOpen} onClose={()=>setDelegationOpen(false)} onChanged={()=>void r.reload()}/>
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Total pending',value:totalPending,sub:'Across active queues',tone:totalPending?'accent':'ok',icon:ListChecks},
      ...(leaveOn?[{label:'Leave requests',value:pLeave,sub:'Bulk approval supported',tone:(pLeave?'warn':'ok') as 'warn'|'ok',icon:CalendarDays,onClick:()=>setTab('leave')}]:[]),
      {label:'Attendance Regularizations',value:pReg,sub:'Missed punch & full-day',tone:pReg?'bad':'neutral',icon:FileEdit,onClick:()=>setTab('regularizations')},
      ...(onDutyOn?[{label:'WFH & On-Duty',value:pWm,sub:'Planned remote & client visits',tone:(pWm?'violet':'neutral') as 'violet'|'neutral',icon:House,onClick:()=>setTab('workmodes')}]:[]),
      ...((overtimeOn||shiftsOn)?[{label:shiftsOn&&overtimeOn?'Overtime & Swaps':shiftsOn?'Shift Swaps':'Overtime claims',value:pOt+pSwap,sub:shiftsOn&&overtimeOn?`${pOt} OT · ${pSwap} shift swaps`:shiftsOn?`${pSwap} shift swaps`:`${pOt} OT pending`,tone:((pOt+pSwap)?'info':'neutral') as 'info'|'neutral',icon:ArrowLeftRight,onClick:()=>setTab(overtimeOn&&(pOt||!shiftsOn)?'overtime':'swaps')}]:[]),
      ...(leaveOn?[{label:'Comp-Off & Holidays',value:pCo+pHol,sub:`${pCo} comp-off · ${pHol} optional`,tone:((pCo+pHol)?'warn':'neutral') as 'warn'|'neutral',icon:CalendarPlus,onClick:()=>setTab(pCo?'compoff':'holidays')}]:[])
    ]}/>

    <Tabs label="Approval queues" value={tab} onChange={setTab} items={[
      ...(leaveOn?[{id:'leave' as const,label:`Leave (${pLeave})`,icon:CalendarDays}]:[]),
      {id:'regularizations',label:`Regularize Attendance (${pReg})`,icon:FileEdit},
      ...(onDutyOn?[{id:'workmodes' as const,label:`WFH & On-Duty (${pWm})`,icon:House}]:[]),
      ...(overtimeOn?[{id:'overtime' as const,label:`Overtime (${pOt})`,icon:Clock3}]:[]),
      ...(shiftsOn?[{id:'swaps' as const,label:`Shift Swaps (${pSwap})`,icon:ArrowLeftRight}]:[]),
      ...(leaveOn?[{id:'compoff' as const,label:`Comp-Off (${pCo})`,icon:ShieldCheck}]:[]),
      ...(leaveOn?[{id:'holidays' as const,label:`Holidays (${pHol})`,icon:CalendarPlus}]:[])
    ]}/>

    {tab==='leave'&&<Panel
      title="Team leave requests"
      sub="Check multiple pending rows for bulk approval/rejection, or click Review to inspect balances and overlapping team leave."
      actions={<span className="inline-actions">
        <div className="seg-filter" role="group" aria-label="Filter team leave">
          {(['Pending','Approved','Rejected','All'] as const).map(s=><button key={s} type="button" className={leaveFilter===s?'active':''} onClick={()=>{setLeaveFilter(s);setLeavePage(1);setSelectedIds([])}}>{s}</button>)}
        </div>
        <ExportMenu
          title="Team Leave Approvals"
          subtitle={`Status: ${leaveFilter}`}
          filename={`team-leave-approvals-${leaveFilter.toLowerCase()}`}
          rowCount={r.data?.total??0}
          disabled={!r.data?.total}
          onCustomCsv={exportLeave}
          csvSubtitle="All matching requests (.csv)"
          pdfSubtitle="Current page (.pdf)"
          getDataset={()=>({
            title:'Team Leave Approvals',
            subtitle:`Status: ${leaveFilter}`,
            filename:`team-leave-approvals-${leaveFilter.toLowerCase()}`,
            headers:['Employee','Leave Type','Start Date','End Date','Days','Reason','Status','Decision Note'],
            rows:leaveRows.map(x=>[x.display_name,x.leave_type||'General',x.start_date,x.end_date,x.leave_days,x.reason,x.status,x.decision_reason||''])
          })}
        />
      </span>}
    >
      {validSelected.length>0&&<div className="bulk-bar" role="region" aria-label="Bulk leave actions">
        <span><strong>{validSelected.length}</strong> pending leave request(s) selected</span>
        <span className="inline-actions">
          <button type="button" className="button sm primary" onClick={()=>{setBulkErr('');setBulkReason('');setBulkMode('Approved')}}><Check size={13}/>Approve selected</button>
          <button type="button" className="button sm danger" onClick={()=>{setBulkErr('');setBulkReason('');setBulkMode('Rejected')}}><X size={13}/>Reject selected</button>
          <button type="button" className="button sm" onClick={()=>setSelectedIds([])}>Clear</button>
        </span>
      </div>}
      {r.loading?<Loading/>:r.error?<ErrorState error={r.error} retry={r.reload}/>:leaveRows.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CheckCircle2 size={18}/></div>
          <h3>No {leaveFilter==='All'?'':leaveFilter.toLowerCase()+' '}leave requests</h3>
          <p>{leaveFilter==='Pending'?'You have reviewed every pending leave request from your team.':'No matching team leave requests.'}</p>
        </div>:
        <div className="table-scroll" role="region" aria-label="Team leave requests" tabIndex={0}>
          <table>
            <thead><tr>
              <th style={{width:36}}>{pendingLeaveIds.length>0&&<input type="checkbox" checked={allPendingSelected} onChange={toggleAll} aria-label="Select all pending leave requests"/>}</th>
              <th>Employee</th><th>Type</th><th>Period</th><th>Days</th><th>Reason</th><th>Status</th><th/>
            </tr></thead>
            <tbody>
              {leaveRows.map(x=><tr key={x.id}>
                <td>{x.status==='Pending'&&<input type="checkbox" checked={validSelected.includes(x.id)} onChange={()=>toggleOne(x.id)} aria-label={`Select ${x.display_name}`}/>}</td>
                <td><div className="emp-cell"><span className="avatar-sm">{initials(x.display_name)}</span><strong>{x.display_name}</strong></div></td>
                <td>{x.leave_type||'General'}</td>
                <td className="mono">{shortDate(x.start_date)} – {shortDate(x.end_date)}</td>
                <td className="mono"><strong>{x.leave_days}</strong></td>
                <td style={{whiteSpace:'normal',maxWidth:260}}>{x.reason}</td>
                <td><Pill tone={statusTone(x.status)}>{x.status}</Pill>{x.decision_reason&&<small>{x.decision_reason}</small>}</td>
                <td>{x.status==='Pending'&&<button className="button sm primary" onClick={()=>setReview(x)}>Review</button>}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
      {r.data&&<div className="pager"><span>Page {r.data.page} of {Math.max(1,r.data.totalPages)} · {r.data.total} requests</span><span className="nav"><button type="button" className="button sm" disabled={leavePage<=1} onClick={()=>{setSelectedIds([]);setLeavePage(p=>p-1)}}>Previous</button><button type="button" className="button sm" disabled={!r.data.hasMore} onClick={()=>{setSelectedIds([]);setLeavePage(p=>p+1)}}>Next</button></span></div>}
    </Panel>}

    {tab==='regularizations'&&<TeamRegularizations onDecided={()=>void approvalSummary.reload()}/>}
    {tab==='workmodes'&&<TeamWorkModes onDecided={()=>void approvalSummary.reload()}/>}
    {tab==='overtime'&&<TeamOvertime onDecided={()=>void approvalSummary.reload()}/>}
    {tab==='swaps'&&<TeamSwapsQueue/>}
    {tab==='compoff'&&<CompOffPanel mode="manager"/>}
    {tab==='holidays'&&<OptionalHolidays mode="manager"/>}

    <DecisionDialog request={review} onClose={()=>setReview(null)} onDone={m=>{setMsg(m);void r.reload()}}/>

    <Dialog open={!!bulkMode} onClose={()=>{setBulkMode(null);setBulkErr('');setBulkReason('')}} title={`${bulkMode==='Approved'?'Approve':'Reject'} ${validSelected.length} leave request(s)`} sub="Every selected request is validated individually for overlaps and leave balance, and recorded separately in the audit trail." footer={<>
      <button type="button" className="button" onClick={()=>setBulkMode(null)}>Cancel</button>
      <button type="button" className={`button ${bulkMode==='Approved'?'primary':'danger'}`} disabled={bulkBusy||!bulkReason.trim()} onClick={()=>void runBulkLeave()}>{bulkBusy?'Processing…':`${bulkMode==='Approved'?'Approve':'Reject'} ${validSelected.length} request(s)`}</button>
    </>}>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Audited decision reason</h4>
        <label>Reason applied to all selected requests<textarea value={bulkReason} onChange={e=>setBulkReason(e.target.value)} maxLength={500} placeholder={bulkMode==='Approved'?'Approved — team coverage confirmed':'Unable to approve due to project milestone'}/></label>
      </div>
      {bulkErr&&<div className="alert error" role="alert">{bulkErr}</div>}
    </Dialog>
  </>;
}

type PresenceRow={
  employeeId:string;employeeNumber:string;displayName:string;
  siteId:string|null;siteName:string|null;departmentId:string|null;departmentName:string|null;
  shiftName:string|null;shiftWindow:string|null;leaveType:string|null;
  firstIn:string|null;lastOut:string|null;workMode:string|null;
  punchCount:number;workedMinutes:number;lateMinutes:number;state:string;
};

function shiftDay(iso:string,delta:number){
  const d=new Date(iso+'T12:00:00');
  d.setDate(d.getDate()+delta);
  return ymd(d);
}
function shortTimeOnly(iso:string|null,timeZone?:string){
  if(!iso)return '—';
  try{return new Date(iso).toLocaleTimeString('en-IN',{timeZone,hour:'2-digit',minute:'2-digit'})}catch{return iso.slice(11,16)}
}

export function TeamPunchesPage(){
  const [tab,setTab]=useState<'presence'|'away'|'punches'>('presence');
  const [day,setDay]=useState(()=>ymd(new Date()));
  const [search,setSearch]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [stateFilter,setStateFilter]=useState('All');
  const [sortBy,setSortBy]=useState<'name'|'firstIn'|'worked'|'state'>('name');
  const [sortDir,setSortDir]=useState<'asc'|'desc'>('asc');

  // Raw punch log filters
  const [punchSearch,setPunchSearch]=useState('');
  const [dirFilter,setDirFilter]=useState('All');
  const [modeFilter,setModeFilter]=useState('All');
  const [dateFilter,setDateFilter]=useState('');

  const presence=useData(()=>api<{date:string;items:PresenceRow[]}>(`/team/presence?date=${day}`),[day]);
  const p=useData(()=>api<Punch[]>('/team/punches'),[]);

  const team=presence.data?.items||[];
  const sites=useMemo(()=>{
    const m=new Map<string,string>();
    for(const r of team)if(r.siteId&&r.siteName)m.set(r.siteId,r.siteName);
    return [...m.entries()].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name));
  },[team]);
  const depts=useMemo(()=>{
    const m=new Map<string,string>();
    for(const r of team)if(r.departmentId&&r.departmentName)m.set(r.departmentId,r.departmentName);
    return [...m.entries()].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name));
  },[team]);

  const presentCount=team.filter(r=>r.state==='Clocked In'||r.state==='Present'||r.state==='Late'||r.state==='Late · In').length;
  const lateCount=team.filter(r=>r.lateMinutes>0).length;
  const leaveCount=team.filter(r=>r.state==='On Leave').length;
  const notPunchedCount=team.filter(r=>r.state==='Not Punched').length;

  const filteredPresence=useMemo(()=>{
    const q=search.trim().toLowerCase();
    const list=team.filter(r=>{
      if(siteFilter&&r.siteId!==siteFilter)return false;
      if(deptFilter&&r.departmentId!==deptFilter)return false;
      if(stateFilter==='Present'&&!['Clocked In','Present','Late','Late · In'].includes(r.state))return false;
      if(stateFilter==='Late'&&r.lateMinutes<=0)return false;
      if(stateFilter==='On Leave'&&r.state!=='On Leave')return false;
      if(stateFilter==='Not Punched'&&r.state!=='Not Punched')return false;
      if(q&&!`${r.displayName} ${r.employeeNumber} ${r.siteName||''} ${r.departmentName||''}`.toLowerCase().includes(q))return false;
      return true;
    });
    const mul=sortDir==='asc'?1:-1;
    return [...list].sort((a,b)=>{
      if(sortBy==='firstIn')return ((a.firstIn||'9999').localeCompare(b.firstIn||'9999'))*mul;
      if(sortBy==='worked')return (a.workedMinutes-b.workedMinutes)*mul;
      if(sortBy==='state')return a.state.localeCompare(b.state)*mul;
      return a.displayName.localeCompare(b.displayName)*mul;
    });
  },[team,siteFilter,deptFilter,stateFilter,search,sortBy,sortDir]);

  const allPunches=p.data||[];
  const punchRows=useMemo(()=>allPunches.filter(x=>{
    if(dirFilter!=='All'&&x.direction!==dirFilter)return false;
    if(modeFilter!=='All'&&(x.work_mode||'None')!==modeFilter)return false;
    if(dateFilter&&x.occurred_at.slice(0,10)!==dateFilter)return false;
    if(punchSearch.trim()&&!`${x.display_name||''} ${x.employee_number||''} ${x.source}`.toLowerCase().includes(punchSearch.trim().toLowerCase()))return false;
    return true;
  }),[allPunches,dirFilter,modeFilter,dateFilter,punchSearch]);

  function toggleSort(col:'name'|'firstIn'|'worked'|'state'){
    if(sortBy===col)setSortDir(d=>d==='asc'?'desc':'asc');
    else {setSortBy(col);setSortDir('asc');}
  }
  const sortIcon=(col:string)=>sortBy===col?(sortDir==='asc'?<ArrowUp size={11}/>:<ArrowDown size={11}/>):null;
  const stateTone=(s:string)=>s==='Present'||s==='Clocked In'?'ok':s.startsWith('Late')?'warn':s==='On Leave'?'info':'bad';

  function inspectEmployeePunches(empName:string){
    setPunchSearch(empName);
    setDateFilter(day);
    setTab('punches');
  }

  function buildTeamPresenceDataset(){
    return {
      title:`Daily Team Presence (${shortDate(day)})`,
      subtitle:`Filter: ${stateFilter} · ${filteredPresence.length} direct reports`,
      filename:`team-attendance-${day}`,
      headers:['Date','Code','Employee','Site','Department','Shift','First In','Last Out','Worked','Late (m)','Mode','Status','Leave'],
      rows:filteredPresence.map(r=>[
        day,r.employeeNumber,r.displayName,r.siteName||'',r.departmentName||'',
        r.shiftName||'',shortTimeOnly(r.firstIn),shortTimeOnly(r.lastOut),
        r.workedMinutes?hm(r.workedMinutes):'0h 00m',
        r.lateMinutes,r.workMode||'',r.state,r.leaveType||''
      ])
    };
  }

  function buildTeamPunchesDataset(){
    return {
      title:'Team Raw Punch Audit Log',
      subtitle:`Date: ${dateFilter||day} · ${punchRows.length} punches`,
      filename:`team-punches-${dateFilter||day}`,
      headers:['Employee Code','Employee Name','Timestamp','Direction','Work Mode','Source'],
      rows:punchRows.map(x=>[
        x.employee_number||'',x.display_name||'',dateTime(x.occurred_at),x.direction,x.work_mode||'',x.source
      ])
    };
  }

  return <>
    <PageHeader
      title="Team attendance"
      tag="Direct reports"
      sub="See who is clocked in, working remotely, late, or on leave today — with raw swipe evidence and CSV / PDF exports on demand."
      actions={<>
        <button className="button" onClick={()=>go('manager','approvals')}><ListChecks size={14}/>Approvals</button>
        <button className="button primary" onClick={()=>go('manager','roster')}><CalendarRange size={14}/>Team Roster</button>
      </>}
    />

    <Kpis label="Team presence summary" items={[
      {label:'Present or late',value:presentCount,sub:`Of ${team.length} active report(s)`,tone:'ok',icon:CheckCircle2,onClick:()=>{setTab('presence');setStateFilter('Present')}},
      {label:'Late arrivals',value:lateCount,sub:'Beyond shift grace window',tone:lateCount?'warn':'neutral',icon:AlertTriangle,onClick:()=>{setTab('presence');setStateFilter('Late')}},
      {label:'On approved leave',value:leaveCount,sub:shortDate(day),tone:'info',icon:CalendarDays,onClick:()=>{setTab('presence');setStateFilter('On Leave')}},
      {label:'Not punched yet',value:notPunchedCount,sub:'No IN swipe recorded',tone:notPunchedCount?'bad':'ok',icon:Clock3,onClick:()=>{setTab('presence');setStateFilter('Not Punched')}}
    ]}/>

    <Tabs label="Team attendance views" value={tab} onChange={setTab} items={[
      {id:'presence',label:`Daily Team Presence (${team.length})`,icon:Users},
      {id:'away',label:'Who’s Away Calendar',icon:CalendarDays},
      {id:'punches',label:`Raw Punch Log (${allPunches.length})`,icon:Clock3}
    ]}/>

    {tab==='away'&&<WhoIsAwayCalendar scope="team" title="Team Who’s Away" sub="Monthly leave, WFH, On-Duty, and company holiday calendar for your direct reports."/>}

    {tab==='presence'&&<Panel
      title={`Team presence · ${shortDate(day)}`}
      sub="One row per direct report showing shift, clock-in/out times, worked hours, and live attendance status."
      actions={<span className="inline-actions">
        <button type="button" className="button sm" onClick={()=>setDay(d=>shiftDay(d,-1))} aria-label="Previous day"><ChevronLeft size={14}/></button>
        <input type="date" value={day} onChange={e=>e.target.value&&setDay(e.target.value)} style={{width:142,height:28}} aria-label="Select date"/>
        <button type="button" className="button sm" onClick={()=>setDay(ymd(new Date()))}>Today</button>
        <button type="button" className="button sm" onClick={()=>setDay(d=>shiftDay(d,1))} aria-label="Next day"><ChevronRight size={14}/></button>
        <ExportMenu
          title={`Daily Team Presence (${shortDate(day)})`}
          filename={`team-attendance-${day}`}
          rowCount={filteredPresence.length}
          disabled={filteredPresence.length===0}
          getDataset={buildTeamPresenceDataset}
        />
      </span>}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search team member, code, site…" aria-label="Search team presence"/></div>
        {sites.length>0&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter by site"><option value="">All sites</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {depts.length>0&&<label className="roster-filter-select"><Layers size={13}/><select value={deptFilter} onChange={e=>setDeptFilter(e.target.value)} aria-label="Filter by department"><option value="">All departments</option>{depts.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
        <div className="seg-filter" role="group" aria-label="Filter presence state">
          {['All','Present','Late','On Leave','Not Punched'].map(s=><button key={s} type="button" className={stateFilter===s?'active':''} onClick={()=>setStateFilter(s)}>{s}</button>)}
        </div>
        {(search||siteFilter||deptFilter||stateFilter!=='All')&&<button type="button" className="button sm" onClick={()=>{setSearch('');setSiteFilter('');setDeptFilter('');setStateFilter('All')}}>Reset</button>}
      </div>

      {presence.loading?<Loading/>:presence.error?<ErrorState error={presence.error} retry={presence.reload}/>:filteredPresence.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Users size={18}/></div>
          <h3>{team.length===0?'No direct reports assigned':'No team members match these filters'}</h3>
          <p>{team.length===0?'Direct reports linked to you in Accounts & Reporting appear here automatically.':'Clear your filters or switch to another date.'}</p>
        </div>:
        <div className="table-scroll" role="region" aria-label="Daily team presence" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('name')}>Employee{sortIcon('name')}</button></th>
                <th>Site &amp; Dept</th>
                <th>Shift</th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('firstIn')}>First In / Last Out{sortIcon('firstIn')}</button></th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('worked')}>Worked Hours{sortIcon('worked')}</button></th>
                <th>Mode</th>
                <th><button type="button" className="sort-btn" onClick={()=>toggleSort('state')}>Status{sortIcon('state')}</button></th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredPresence.map(r=>{
                const pct=Math.min(100,Math.round((r.workedMinutes/480)*100));
                return <tr key={r.employeeId}>
                  <td><div className="emp-cell"><span className="avatar-sm">{initials(r.displayName)}</span><div><strong>{r.displayName}</strong><small className="mono">{r.employeeNumber}</small></div></div></td>
                  <td><strong>{r.siteName||'—'}</strong>{r.departmentName&&<small>{r.departmentName}</small>}</td>
                  <td>{r.shiftName?<><strong>{r.shiftName}</strong><small className="mono">{r.shiftWindow}</small></>:<span className="muted">No roster</span>}</td>
                  <td className="mono">{shortTimeOnly(r.firstIn)} → {shortTimeOnly(r.lastOut)}{r.lateMinutes>0&&<small className="tone-warn">+{r.lateMinutes}m late</small>}</td>
                  <td>
                    <div className="hrs-bar-cell">
                      <span className="mono">{r.workedMinutes?hm(r.workedMinutes):'0h 00m'}</span>
                      <div className="hrs-bar"><span style={{width:`${pct}%`}} className={r.lateMinutes>0?'is-warn':pct>=90?'is-ok':'is-info'}/></div>
                    </div>
                  </td>
                  <td>{r.workMode?<Pill tone={modeTone(r.workMode)}>{r.workMode}</Pill>:<span className="muted">—</span>}</td>
                  <td><Pill tone={stateTone(r.state)}>{r.state}</Pill>{r.leaveType&&<small>{r.leaveType}</small>}</td>
                  <td><span className="inline-actions">
                    <button type="button" className="button sm" onClick={()=>inspectEmployeePunches(r.displayName)}>Punches ({r.punchCount})</button>
                    <button type="button" className="button sm ghost" onClick={()=>go('manager','roster')}>Roster</button>
                  </span></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
    </Panel>}

    {tab==='punches'&&<Panel
      title="Raw punch audit log"
      sub="Chronological clock-in and clock-out swipes for your direct reports (latest 100 entries)."
      actions={<ExportMenu
        title="Team Raw Punch Audit Log"
        filename={`team-punches-${dateFilter||day}`}
        rowCount={punchRows.length}
        disabled={punchRows.length===0}
        getDataset={buildTeamPunchesDataset}
      />}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={punchSearch} onChange={e=>setPunchSearch(e.target.value)} placeholder="Search team member or code…" aria-label="Search team punches"/></div>
        <input type="date" value={dateFilter} onChange={e=>setDateFilter(e.target.value)} style={{width:146}} aria-label="Filter by date"/>
        <select value={dirFilter} onChange={e=>setDirFilter(e.target.value)} style={{width:'auto'}} aria-label="Direction filter">
          <option value="All">All directions</option><option value="IN">IN</option><option value="OUT">OUT</option>
        </select>
        <select value={modeFilter} onChange={e=>setModeFilter(e.target.value)} style={{width:'auto'}} aria-label="Work mode filter">
          <option value="All">All modes</option><option value="Site">Site</option><option value="WFH">WFH</option><option value="Office">Office</option>
        </select>
        {(punchSearch||dirFilter!=='All'||modeFilter!=='All'||dateFilter)&&<button type="button" className="button sm" onClick={()=>{setPunchSearch('');setDirFilter('All');setModeFilter('All');setDateFilter('')}}>Reset</button>}
        <span className="count">{punchRows.length} punch(es)</span>
      </div>
      {p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:
        <DataGrid label="Team punches" exportable={false} rows={punchRows} rowKey={x=>x.id} empty="No team punches match these filters." columns={[
          {id:'employee',label:'Employee',sortBy:x=>x.display_name||'',render:x=><div className="emp-cell"><span className="avatar-sm">{initials(x.display_name||'U')}</span><div><strong>{x.display_name}</strong>{x.employee_number&&<small className="mono">{x.employee_number}</small>}</div></div>},
          {id:'time',label:'Time',sortBy:x=>x.occurred_at,render:x=><span className="mono">{dateTime(x.occurred_at)}</span>},
          {id:'direction',label:'Direction',sortBy:x=>x.direction,render:x=><Pill tone={x.direction==='IN'?'ok':'info'}>{x.direction}</Pill>},
          {id:'mode',label:'Work mode',render:x=>x.work_mode?<Pill tone={modeTone(x.work_mode)}>{x.work_mode}</Pill>:'—'},
          {id:'source',label:'Source',sortBy:x=>x.source,render:x=>x.source}
        ]}/>}
    </Panel>}
  </>;
}
