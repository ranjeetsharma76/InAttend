import {CalendarDays,CalendarPlus,CalendarRange,CheckCircle2,Clock3,ListChecks,Search,Sparkles,Users,XCircle} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {api} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {WhoIsAwayCalendar} from '../components/WhoIsAwayCalendar';
import {DecisionDialog,type TeamRequest} from '../dashboards/ManagerDashboard';
import {go} from '../lib/router';
import {shortDate,ymd} from '../lib/time';
import {CompOffPanel} from './LeaveExtras';
import {OptionalHolidays} from './OptionalHolidays';

type OverviewSnap={
  teamSize:number;
  onApprovedLeave:number;
  pendingLeave:number;
  pendingHolidays:number;
};

type BalanceType={
  id:string;code:string;name:string;paid:boolean;tracksBalance:boolean;annualEntitlement:number|null;
};
type MemberBalance={
  employeeId:string;employeeNumber:string;displayName:string;
  balances:{typeId:string;code:string;name:string;balance:number;pending:number;available:number}[];
};
type TeamBalancesPayload={
  types:BalanceType[];
  members:MemberBalance[];
  upcomingHolidays:{id:string;holiday_date:string;name:string}[];
};

type TabKey='requests'|'away'|'balances'|'extras';

const statusTone=(s:string)=>s==='Approved'?'ok':s==='Rejected'||s==='Cancelled'?'bad':'warn';


export function TeamLeavePage({params}:{params?:URLSearchParams}){
  const today=ymd(new Date());
  const in30=ymd(new Date(Date.now()+30*86400000));
  const ov=useData(()=>api<OverviewSnap>('/team/site-overview'),[today]);
  const reqs=useData(()=>api<TeamRequest[]>('/team/leave'),[]);
  const bals=useData(()=>api<TeamBalancesPayload>('/team/leave-balances'),[]);

  const rawTab=params?.get('section')||'';
  const resolvedTab:TabKey=['requests','away','balances','extras'].includes(rawTab)?(rawTab as TabKey):'requests';
  const [tab,setTab]=useState<TabKey>(resolvedTab);
  useEffect(()=>{if(rawTab)setTab(resolvedTab)},[rawTab,resolvedTab]);
  const [statusFilter,setStatusFilter]=useState<'Pending'|'Approved'|'Rejected'|'All'>('Pending');
  const [search,setSearch]=useState('');
  const [balSearch,setBalSearch]=useState('');
  const [review,setReview]=useState<TeamRequest|null>(null);
  const [picked,setPicked]=useState<string[]>([]);
  const [bulkAction,setBulkAction]=useState<'Approved'|'Rejected'|null>(null);
  const [bulkReason,setBulkReason]=useState('');
  const [bulkBusy,setBulkBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  const allReqs=reqs.data||[];
  const pendingReqs=useMemo(()=>allReqs.filter(r=>r.status==='Pending'),[allReqs]);
  const upcomingApproved=useMemo(
    ()=>allReqs.filter(r=>r.status==='Approved'&&r.end_date>=today&&r.start_date<=in30).sort((a,b)=>a.start_date.localeCompare(b.start_date)),
    [allReqs,today,in30]
  );

  const filteredReqs=useMemo(()=>allReqs.filter(r=>{
    if(statusFilter!=='All'&&r.status!==statusFilter)return false;
    if(search.trim()&&!`${r.display_name} ${r.leave_type||''} ${r.reason} ${r.start_date} ${r.end_date}`.toLowerCase().includes(search.trim().toLowerCase()))return false;
    return true;
  }),[allReqs,statusFilter,search]);

  const pendingIdsInView=useMemo(()=>filteredReqs.filter(r=>r.status==='Pending').map(r=>r.id),[filteredReqs]);
  const validPicked=useMemo(()=>picked.filter(id=>pendingReqs.some(r=>r.id===id)),[picked,pendingReqs]);
  const allViewSelected=pendingIdsInView.length>0&&pendingIdsInView.every(id=>validPicked.includes(id));

  const trackedTypes=useMemo(()=>(bals.data?.types||[]).filter(t=>t.tracksBalance),[bals.data?.types]);
  const filteredMembers=useMemo(()=>(bals.data?.members||[]).filter(m=>{
    if(!balSearch.trim())return true;
    return `${m.displayName} ${m.employeeNumber}`.toLowerCase().includes(balSearch.trim().toLowerCase());
  }),[bals.data?.members,balSearch]);

  const upcomingHolidays=bals.data?.upcomingHolidays||[];
  const nextHoliday=upcomingHolidays[0];
  const teamSize=ov.data?.teamSize??(bals.data?.members.length||0);
  const onLeaveToday=ov.data?.onApprovedLeave??0;
  const coveragePct=teamSize>0?Math.round(((teamSize-onLeaveToday)/teamSize)*100):100;

  function reloadAll(){
    void ov.reload();
    void reqs.reload();
    void bals.reload();
  }

  function toggleOne(id:string){
    setPicked(cur=>cur.includes(id)?cur.filter(x=>x!==id):[...cur,id]);
  }
  function toggleAllView(){
    if(allViewSelected)setPicked(cur=>cur.filter(id=>!pendingIdsInView.includes(id)));
    else setPicked(cur=>[...new Set([...cur,...pendingIdsInView])]);
  }

  async function runBulkDecision(){
    if(!bulkAction||!validPicked.length||!bulkReason.trim())return;
    setBulkBusy(true);setErr('');setMsg('');
    try{
      const out=await api<{processed:number;skipped:{id:string;name?:string;error:string}[]}>('/team/leave/bulk-decision',{
        method:'POST',
        body:JSON.stringify({ids:validPicked,decision:bulkAction,reason:bulkReason.trim()}),
      });
      setBulkAction(null);
      setBulkReason('');
      setPicked([]);
      const skippedNote=out.skipped?.length?` (${out.skipped.length} skipped)`:'';
      setMsg(`${out.processed} leave request(s) ${bulkAction.toLowerCase()}${skippedNote}.`);
      reloadAll();
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBulkBusy(false);
    }
  }

  function buildTeamLeaveDataset(){
    return {
      title:'Team Leave Requests',
      subtitle:`Status: ${statusFilter}${search.trim()?` · Search: "${search.trim()}"`:''}`,
      filename:`team-leave-${statusFilter.toLowerCase()}-${today}`,
      headers:['Employee','Leave Type','Start Date','End Date','Days','Status','Reason','Decision Note'],
      rows:filteredReqs.map(r=>[r.display_name,r.leave_type||'Untyped',r.start_date,r.end_date,r.leave_days,r.status,r.reason,r.decision_reason||''])
    };
  }

  function buildTeamBalancesDataset(){
    return {
      title:'Team Leave Balances',
      subtitle:`As of ${today}`,
      filename:`team-leave-balances-${today}`,
      headers:['Employee Code','Employee Name',...trackedTypes.map(t=>`${t.name} (Avail)`),'Total Available'],
      rows:filteredMembers.map(m=>{
        const totalAvail=Math.round(m.balances.reduce((s,b)=>s+b.available,0)*100)/100;
        return [
          m.employeeNumber,
          m.displayName,
          ...trackedTypes.map(t=>m.balances.find(x=>x.typeId===t.id)?.available??0),
          totalAvail
        ];
      })
    };
  }

  return <>
    <PageHeader
      title="Team leave"
      tag="Manager Leave Hub"
      sub="Review direct reports’ leave requests, inspect team Who’s Away coverage, compare leave balances, and manage comp-off & optional holidays."
      actions={<>
        <button className="button" onClick={()=>go('manager','approvals')}><ListChecks size={14}/>All Approvals</button>
        <button className="button" onClick={()=>go('manager','roster')}><CalendarRange size={14}/>Team Roster</button>
      </>}
    />

    {msg&&<div className="alert success" role="status">{msg}</div>}
    {err&&<div className="alert error" role="alert">{err}</div>}

    <Kpis label="Team leave summary" items={[
      {label:'On leave today',value:ov.loading?'…':onLeaveToday,tone:onLeaveToday?'info':'ok',sub:`of ${teamSize} active report(s)`,icon:CalendarDays,onClick:()=>setTab('away')},
      {label:'Pending leave',value:reqs.loading?'…':pendingReqs.length,tone:pendingReqs.length?'warn':'ok',sub:`${pendingReqs.reduce((s,r)=>s+r.leave_days,0)} day(s) awaiting decision`,icon:Clock3,onClick:()=>{setStatusFilter('Pending');setTab('requests')}},
      {label:'Upcoming (30d)',value:reqs.loading?'…':upcomingApproved.length,tone:'accent',sub:upcomingApproved[0]?`Next ${upcomingApproved[0].display_name} (${shortDate(upcomingApproved[0].start_date)})`:'None scheduled',icon:CalendarRange,onClick:()=>{setStatusFilter('Approved');setTab('requests')}},
      {label:'Team coverage',value:ov.loading?'…':`${coveragePct}%`,tone:coveragePct>=80?'ok':'warn',sub:`${Math.max(0,teamSize-onLeaveToday)} available today`,icon:Users,onClick:()=>setTab('away')},
      {label:'Optional holidays',value:ov.loading?'…':(ov.data?.pendingHolidays??0),tone:ov.data?.pendingHolidays?'warn':'neutral',sub:'Pending requests & comp-off',icon:Sparkles,onClick:()=>setTab('extras')},
      {label:'Next holiday',value:bals.loading?'…':(nextHoliday?shortDate(nextHoliday.holiday_date):'—'),tone:'violet',sub:nextHoliday?nextHoliday.name:'No company holidays scheduled',icon:CalendarPlus,onClick:()=>setTab('extras')},
    ]}/>

    <Tabs label="Team leave views" value={tab} onChange={v=>{setTab(v as TabKey);go('manager','team-leave',v==='requests'?undefined:{section:v},true);}} items={[
      {id:'requests',label:`Leave Requests (${pendingReqs.length} pending)`,icon:CalendarDays},
      {id:'away',label:'Who’s Away Calendar',icon:CalendarRange},
      {id:'balances',label:`Team Balances (${bals.data?.members.length??0})`,icon:Users},
      {id:'extras',label:'Comp-Off & Holidays',icon:Sparkles},
    ]}/>

    {tab==='requests'&&<Panel
      title="Team leave requests"
      sub="Review individual requests with real-time balance & overlap checks, or select multiple pending requests for bulk approval."
      actions={<span className="inline-actions">
        <div className="input-icon"><Search size={13}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search employee, type, reason…" aria-label="Search team leave requests"/></div>
        <div className="seg-filter" role="group" aria-label="Filter team leave status">
          {(['Pending','Approved','Rejected','All'] as const).map(s=><button key={s} type="button" className={statusFilter===s?'active':''} onClick={()=>setStatusFilter(s)}>{s}</button>)}
        </div>
        <ExportMenu
          title="Team Leave Requests"
          filename={`team-leave-${statusFilter.toLowerCase()}-${today}`}
          rowCount={filteredReqs.length}
          disabled={!filteredReqs.length}
          getDataset={buildTeamLeaveDataset}
        />
      </span>}
    >
      {validPicked.length>0&&<div className="toolbar" style={{background:'var(--bg-subtle, #f8fafc)',padding:'8px 12px',borderRadius:8,border:'1px solid var(--line)',marginBottom:12}}>
        <strong style={{fontSize:13}}>{validPicked.length} pending request(s) selected</strong>
        <span className="inline-actions">
          <button type="button" className="button sm primary" onClick={()=>setBulkAction('Approved')}><CheckCircle2 size={13}/>Bulk Approve</button>
          <button type="button" className="button sm danger" onClick={()=>setBulkAction('Rejected')}><XCircle size={13}/>Bulk Reject</button>
          <button type="button" className="button sm" onClick={()=>setPicked([])}>Clear</button>
        </span>
      </div>}

      {reqs.loading?<Loading/>:reqs.error?<ErrorState error={reqs.error} retry={reqs.reload}/>:filteredReqs.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarDays size={18}/></div>
          <h3>No {statusFilter==='All'?'':statusFilter.toLowerCase()+' '}team leave requests</h3>
          <p>{statusFilter==='Pending'?'All caught up — there are no pending leave requests from your direct reports.':'Switch the status filter or clear your search to view other records.'}</p>
        </div>:
        <div className="table-scroll" role="region" aria-label="Team leave requests" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th style={{width:34}}>
                  {pendingIdsInView.length>0&&<input type="checkbox" aria-label="Select all pending requests" checked={allViewSelected} onChange={toggleAllView}/>}
                </th>
                <th>Employee</th>
                <th>Leave type</th>
                <th>Period</th>
                <th>Days</th>
                <th>Reason</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredReqs.map(r=><tr key={r.id}>
                <td>
                  {r.status==='Pending'&&<input type="checkbox" aria-label={`Select ${r.display_name}`} checked={validPicked.includes(r.id)} onChange={()=>toggleOne(r.id)}/>}
                </td>
                <td><strong>{r.display_name}</strong></td>
                <td>{r.leave_type||'General leave'}</td>
                <td className="mono">{shortDate(r.start_date)} – {shortDate(r.end_date)}</td>
                <td className="mono"><strong>{r.leave_days}</strong></td>
                <td style={{whiteSpace:'normal',maxWidth:280}}>{r.reason}</td>
                <td><Pill tone={statusTone(r.status)}>{r.status}</Pill>{r.decision_reason&&<small>{r.decision_reason}</small>}</td>
                <td>
                  {r.status==='Pending'
                    ?<button type="button" className="button sm primary" onClick={()=>setReview(r)}>Review</button>
                    :<span className="muted" style={{fontSize:12}}>Decided</span>}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>}
    </Panel>}

    {tab==='away'&&<WhoIsAwayCalendar scope="team" title="Team Who’s Away" sub="Monthly leave, WFH, On-Duty, and company holiday calendar across your direct reports."/>}

    {tab==='balances'&&<Panel
      title="Team leave balances"
      sub="Current available days (ledger balance minus pending requests) across tracked leave types for your direct reports."
      actions={<span className="inline-actions">
        <div className="input-icon"><Search size={13}/><input value={balSearch} onChange={e=>setBalSearch(e.target.value)} placeholder="Search team member…" aria-label="Search team leave balances"/></div>
        <ExportMenu
          title="Team Leave Balances"
          filename={`team-leave-balances-${today}`}
          rowCount={filteredMembers.length}
          disabled={!filteredMembers.length||!trackedTypes.length}
          getDataset={buildTeamBalancesDataset}
        />
      </span>}
    >
      {bals.loading?<Loading/>:bals.error?<ErrorState error={bals.error} retry={bals.reload}/>:filteredMembers.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Users size={18}/></div>
          <h3>No direct reports found</h3>
          <p>{balSearch?'No team member matches your search.':'Direct reports assigned to you will appear here with their leave balances.'}</p>
        </div>:
        trackedTypes.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarDays size={18}/></div>
          <h3>No tracked leave types configured</h3>
          <p>Ask HR to enable balance tracking on company leave types in Leave Management.</p>
        </div>:
        <div className="table-scroll" role="region" aria-label="Team leave balance matrix" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                {trackedTypes.map(t=><th key={t.id}><span>{t.name}</span><small className="mono" style={{display:'block',fontWeight:400}}>{t.code}</small></th>)}
                <th>Total available</th>
              </tr>
            </thead>
            <tbody>
              {filteredMembers.map(m=>{
                const totalAvail=Math.round(m.balances.reduce((s,b)=>s+b.available,0)*100)/100;
                return <tr key={m.employeeId}>
                  <td><strong>{m.displayName}</strong><small className="mono">{m.employeeNumber}</small></td>
                  {trackedTypes.map(t=>{
                    const b=m.balances.find(x=>x.typeId===t.id);
                    const avail=b?.available??0;
                    const pen=b?.pending??0;
                    return <td key={t.id} className="mono">
                      <strong className={avail<=1?'tone-bad':''}>{avail}</strong>
                      <small style={{display:'block',color:'var(--muted)'}}>{pen>0?`${pen} pending`:`bal ${b?.balance??0}`}</small>
                    </td>;
                  })}
                  <td className="mono"><strong>{totalAvail} d</strong></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
    </Panel>}

    {tab==='extras'&&<div className="stack">
      <Panel title="Upcoming company holidays" sub="Mandatory company holidays automatically excluded from leave day counts.">
        {bals.loading?<Loading/>:upcomingHolidays.length===0?
          <p className="muted" style={{margin:0}}>No upcoming company holidays scheduled.</p>:
          <div className="table-scroll">
            <table>
              <thead><tr><th>Date</th><th>Holiday</th></tr></thead>
              <tbody>
                {upcomingHolidays.map(h=><tr key={h.id}>
                  <td className="mono"><strong>{shortDate(h.holiday_date)}</strong> <span className="muted">({h.holiday_date})</span></td>
                  <td>{h.name}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
      </Panel>
      <CompOffPanel mode="manager"/>
      <OptionalHolidays mode="manager"/>
    </div>}

    <DecisionDialog
      request={review}
      onClose={()=>setReview(null)}
      onDone={m=>{setMsg(m);reloadAll()}}
    />

    <Dialog
      open={!!bulkAction}
      onClose={()=>{setBulkAction(null);setBulkReason('')}}
      title={bulkAction==='Approved'?`Bulk approve ${validPicked.length} leave request(s)`:`Bulk reject ${validPicked.length} leave request(s)`}
      sub="A decision reason is required and logged against every processed request in the audit trail."
      footer={<>
        <button type="button" className="button" onClick={()=>{setBulkAction(null);setBulkReason('')}}>Cancel</button>
        <button type="button" className={bulkAction==='Approved'?'button primary':'button danger'} disabled={bulkBusy||!bulkReason.trim()} onClick={()=>void runBulkDecision()}>
          {bulkBusy?'Processing…':bulkAction==='Approved'?'Approve selected':'Reject selected'}
        </button>
      </>}
    >
      <label>Decision reason
        <textarea value={bulkReason} onChange={e=>setBulkReason(e.target.value)} maxLength={500} required placeholder={bulkAction==='Approved'?'e.g. Approved as per team coverage plan':'e.g. Critical sprint deadline — please reschedule'}/>
      </label>
    </Dialog>
  </>;
}
