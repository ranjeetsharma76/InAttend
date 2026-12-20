import {AlertCircle,CalendarClock,CheckCircle2,Clock3,FileCheck2,Fingerprint,Search,ShieldAlert,UserPlus,Users} from 'lucide-react';
import {useMemo,useState} from 'react';
import {api} from '../api';
import {ErrorState,Kpis,Loading,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {shortDate} from '../lib/time';
import {JoinerReadinessDrawer,type ShiftMasterLite,type UpcomingJoiner} from './JoinerReadinessDrawer';

type JoinerFilter='all'|'missing_docs'|'pending_review'|'setup_incomplete'|'ready';

type UpcomingResponse={
  summary:{
    total:number;
    preboardingCount:number;
    missingDocuments:number;
    pendingVerification:number;
    setupIncomplete:number;
    readyForDay1:number;
  };
  shiftMasters:ShiftMasterLite[];
  companyDefaults:{leaveTypesCount:number;holidayCount:number};
  joiners:UpcomingJoiner[];
};

const ACCESS_LABELS:Record<string,string>={
  ess_now:'ESS Active',
  preboarding_doj:'Preboarding (DOJ)',
  biometric_whatsapp_only:'Bio / WhatsApp Only',
};

function dojLabel(days:number|null){
  if(days===null)return '—';
  if(days===0)return 'Today (Day 1)';
  if(days>0)return `In ${days} day${days===1?'':'s'}`;
  return `${Math.abs(days)}d ago`;
}

export function UpcomingJoinersTab({
  onAddEmployee,
  onOpen360,
  onDirectoryChanged,
  initialSelectedId,
  onClearInitialSelected,
}:{
  onAddEmployee:()=>void;
  onOpen360:(id:string)=>void;
  onDirectoryChanged:()=>void;
  initialSelectedId?:string|null;
  onClearInitialSelected?:()=>void;
}){
  const {can}=useApp();
  const data=useData(()=>api<UpcomingResponse>('/onboarding/upcoming-joiners'),[]);
  const [filter,setFilter]=useState<JoinerFilter>('all');
  const [search,setSearch]=useState('');
  const [selectedId,setSelectedId]=useState<string|null>(initialSelectedId||null);

  const activeSelectedId=selectedId||initialSelectedId||null;

  const summary=data.data?.summary||{total:0,preboardingCount:0,missingDocuments:0,pendingVerification:0,setupIncomplete:0,readyForDay1:0};
  const joiners=data.data?.joiners||[];
  const shiftMasters=data.data?.shiftMasters||[];

  const filtered=useMemo(()=>{
    const q=search.trim().toLowerCase();
    return joiners.filter(j=>{
      if(filter==='missing_docs'&&!j.readiness.missingDocuments)return false;
      if(filter==='pending_review'&&!j.readiness.pendingVerification)return false;
      if(filter==='setup_incomplete'&&!j.readiness.setupIncomplete)return false;
      if(filter==='ready'&&!j.readiness.readyForDay1)return false;
      if(q&&!`${j.display_name} ${j.employee_number} ${j.email} ${j.site_name||''} ${j.department_name||''}`.toLowerCase().includes(q))return false;
      return true;
    });
  },[joiners,filter,search]);

  const selectedJoiner=useMemo(()=>joiners.find(j=>j.id===activeSelectedId)||null,[joiners,activeSelectedId]);

  function closeDrawer(){
    setSelectedId(null);
    onClearInitialSelected?.();
  }

  function handleChanged(){
    void data.reload();
    onDirectoryChanged();
  }

  return <>
    <Kpis label="Upcoming joiners readiness" items={[
      {label:'Upcoming joiners',value:summary.total,sub:`${summary.preboardingCount} in Preboarding`,tone:'info',icon:Users,onClick:()=>setFilter('all')},
      {label:'Ready for Day 1',value:summary.readyForDay1,sub:'Docs & setup complete',tone:summary.readyForDay1?'ok':'neutral',icon:CheckCircle2,onClick:()=>setFilter('ready')},
      {label:'Missing documents',value:summary.missingDocuments,sub:'Required slots incomplete',tone:summary.missingDocuments?'bad':'neutral',icon:AlertCircle,onClick:()=>setFilter('missing_docs')},
      {label:'Pending verification',value:summary.pendingVerification,sub:'Awaiting HR review',tone:summary.pendingVerification?'warn':'neutral',icon:FileCheck2,onClick:()=>setFilter('pending_review')},
      {label:'Setup incomplete',value:summary.setupIncomplete,sub:'Shift, login or bio pending',tone:summary.setupIncomplete?'violet':'neutral',icon:ShieldAlert,onClick:()=>setFilter('setup_incomplete')},
    ]}/>

    <Panel
      title="Upcoming Joiners & Day-1 Readiness"
      sub="Shows all employees in Preboarding or within 7 days of Date of Joining. Click any joiner to open the Readiness & Documents Drawer."
    >
      <div className="toolbar">
        <div className="search">
          <Search size={14}/>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search joiner name, code, site, department…" aria-label="Search upcoming joiners"/>
        </div>
        <div className="seg-filter" role="group" aria-label="Readiness filter chips">
          {([
            ['all',`All Joiners (${summary.total})`],
            ['missing_docs',`Missing Documents (${summary.missingDocuments})`],
            ['pending_review',`Pending Verification (${summary.pendingVerification})`],
            ['setup_incomplete',`Setup Incomplete (${summary.setupIncomplete})`],
            ['ready',`Ready for Day 1 (${summary.readyForDay1})`],
          ] as [JoinerFilter,string][]).map(([id,label])=>(
            <button key={id} type="button" className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}</button>
          ))}
        </div>
      </div>

      {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:filtered.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><CalendarClock size={18}/></div>
          <h3>{joiners.length===0?'No upcoming joiners right now':'No joiners match this readiness filter'}</h3>
          <p>{joiners.length===0?'Add a new employee with Preboarding (Activate on DOJ) or a recent/upcoming joining date to track Day-1 readiness here.':'Try switching the filter chip above to view all upcoming joiners.'}</p>
          {joiners.length===0&&can('people.write')&&<button type="button" className="button primary" onClick={onAddEmployee}><UserPlus size={14}/>Add Employee</button>}
        </div>:
        <div className="table-scroll" role="region" aria-label="Upcoming joiners table" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Joiner</th>
                <th>DOJ &amp; Mode</th>
                <th>Site &amp; Dept</th>
                <th>Day-1 Readiness Badges</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(j=>{
                const r=j.readiness;
                const docTone=r.docsVerifiedCount>=r.docsTotalSlots?'ok':r.docsActionRequiredCount?'bad':r.docsPendingCount?'warn':'neutral';
                return <tr key={j.id} style={{cursor:'pointer'}} onClick={()=>setSelectedId(j.id)}>
                  <td>
                    <div style={{display:'flex',flexDirection:'column',gap:2}}>
                      <strong>{j.display_name} <span className="code" style={{marginLeft:4}}>{j.employee_number}</span></strong>
                      <small className="muted">{j.email}</small>
                    </div>
                  </td>
                  <td>
                    <div className="mono" style={{fontWeight:600}}>{j.hire_date?shortDate(j.hire_date):'—'}</div>
                    <small className={j.daysUntilDoj!==null&&j.daysUntilDoj<=1?'tone-warn':'muted'}>
                      {dojLabel(j.daysUntilDoj)} · {ACCESS_LABELS[j.access_mode]||j.access_mode}
                    </small>
                  </td>
                  <td>
                    <strong>{j.site_name||'—'}</strong>
                    <small style={{display:'block'}} className="muted">{j.department_name||'No department'}</small>
                  </td>
                  <td>
                    <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
                      <Pill tone={docTone}>Documents {r.docsVerifiedCount}/{r.docsTotalSlots}</Pill>
                      <Pill tone={r.hasShift?'ok':'warn'}><Clock3 size={10} style={{verticalAlign:-1,marginRight:3}}/>Shift</Pill>
                      <Pill tone={r.hasLeavePolicy?'ok':'warn'}>Leave Policy</Pill>
                      <Pill tone={r.hasBiometricOrWhatsApp?'ok':'warn'}><Fingerprint size={10} style={{verticalAlign:-1,marginRight:3}}/>Biometric/WA</Pill>
                    </div>
                  </td>
                  <td>
                    {r.readyForDay1?<Pill tone="ok">Ready for Day 1</Pill>:
                      <Pill tone={j.status==='Preboarding'?'info':'warn'}>{j.status}</Pill>}
                  </td>
                  <td onClick={e=>e.stopPropagation()}>
                    <button type="button" className="button sm primary" onClick={()=>setSelectedId(j.id)}>
                      Readiness &amp; Docs
                    </button>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
    </Panel>

    <JoinerReadinessDrawer
      joiner={selectedJoiner}
      shiftMasters={shiftMasters}
      onClose={closeDrawer}
      onChanged={handleChanged}
      onOpen360={onOpen360}
    />
  </>;
}
