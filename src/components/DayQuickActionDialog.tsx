import {Briefcase,CalendarDays,CalendarPlus,CheckCircle2,Clock3,FileEdit,House,MapPin} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../api';
import type {DayCell} from './MonthCalendar';
import {DataGrid,Dialog,ErrorState,Loading,Pill,statusTone,useData} from './ui';
import {REGULARIZATION_CATEGORIES,type RegularizationCategory} from '../features/Regularization';
import {fromYmd,hm,longDate,qs,shortDate,zoneDate} from '../lib/time';

type Punch={id:string;occurred_at:string;direction:string;source:string;work_mode?:string|null};
type DaySummary={punchCount:number;workedMinutes:number;exceptions:string[];punches:Punch[];timeZone:string};
type LeaveType={id:string;name:string;code:string;paid:boolean;tracksBalance:boolean;active:boolean;balance:number;pending:number;available:number;annualEntitlement?:number|null};
type LeaveBalance={tracked:boolean;types:LeaveType[]};
type WorkModeReq={id:string;mode:'WFH'|'OnDuty';start_date:string;end_date:string;location_note:string|null;reason:string;status:string;decision_reason:string|null};

type ActionTab='overview'|'leave'|'regularize'|'wfh';

export function DayQuickActionDialog({
  date,
  startWithWorkMode=false,
  zone,
  cell,
  leaveOn=true,
  onDutyOn=true,
  onClose,
  onDone
}:{
  date:string|null;
  startWithWorkMode?:boolean;
  zone:string;
  cell?:DayCell;
  leaveOn?:boolean;
  onDutyOn?:boolean;
  onClose:()=>void;
  onDone:(message:string)=>void;
}){
  const today=zoneDate(new Date(),zone);
  const isFuture=Boolean(date&&date>today);
  const isOff=cell?.cls==='d-wo'||cell?.cls==='d-h';
  const hasApprovedLeave=cell?.cls==='d-l';

  const [tab,setTab]=useState<ActionTab>('overview');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  // Leave form state
  const [leaveTypeId,setLeaveTypeId]=useState('');
  const [leaveFrom,setLeaveFrom]=useState('');
  const [leaveTo,setLeaveTo]=useState('');
  const [leaveReason,setLeaveReason]=useState('');

  // Regularize Attendance form state (Single punch OR Full-day IN+OUT)
  const [regMode,setRegMode]=useState<'single'|'full_day'>('single');
  const [regInTime,setRegInTime]=useState('09:00');
  const [regOutTime,setRegOutTime]=useState('18:00');
  const [regDir,setRegDir]=useState<'IN'|'OUT'>('OUT');
  const [regCategory,setRegCategory]=useState<RegularizationCategory>('forgot_punch');
  const [regLocation,setRegLocation]=useState('');
  const [regReason,setRegReason]=useState('');

  // WFH / On-Duty form state
  const [wmMode,setWmMode]=useState<'WFH'|'OnDuty'>('WFH');
  const [wmFrom,setWmFrom]=useState('');
  const [wmTo,setWmTo]=useState('');
  const [wmLoc,setWmLoc]=useState('');
  const [wmReason,setWmReason]=useState('');

  const d=useData(async()=>{
    if(!date)return null;
    const result=await api<{days:DaySummary[];unassigned:{date:string}[]}>(`/self/site-days?${qs({from:date,to:date})}`);
    if(result.unassigned.length)throw new Error('No unambiguous site assignment for this date.');
    return result.days[0]||{punchCount:0,workedMinutes:0,exceptions:[],punches:[],timeZone:zone};
  },[date,zone]);

  const bal=useData(()=>date&&leaveOn?api<LeaveBalance>('/self/leave-balance'):Promise.resolve(null),[date,leaveOn]);
  const wms=useData(()=>date&&onDutyOn?api<WorkModeReq[]>('/self/work-modes'):Promise.resolve([] as WorkModeReq[]),[date,onDutyOn]);

  const activeLeaveTypes=(bal.data?.types||[]).filter(t=>t.active);
  const dayWorkModes=(wms.data||[]).filter(w=>date&&['Pending','Approved'].includes(w.status)&&w.start_date<=date&&w.end_date>=date);

  useEffect(()=>{
    if(!date)return;
    setTab(startWithWorkMode&&onDutyOn&&!isOff&&!hasApprovedLeave?'wfh':'overview');
    setErr('');
    setLeaveFrom(date);
    setLeaveTo(date);
    setLeaveReason('');
    setWmFrom(date);
    setWmTo(date);
    setWmMode('WFH');
    setWmLoc('');
    setWmReason('');
    setRegReason('');
    setRegLocation('');
    setRegCategory('forgot_punch');
  },[date,startWithWorkMode]);

  useEffect(()=>{
    if(!d.data)return;
    const ps=d.data.punches||[];
    const last=ps[ps.length-1];
    if(ps.length===0&&date&&date<today){
      // Past day with zero punches defaults cleanly to Full-Day Attendance (IN + OUT)
      setRegMode('full_day');
      setRegInTime('09:00');
      setRegOutTime('18:00');
    }else if(ps.length>0&&last?.direction==='IN'){
      setRegMode('single');
      setRegDir('OUT');
      setRegOutTime('18:00');
    }else{
      setRegMode('single');
      setRegDir('IN');
      setRegInTime('09:00');
    }
  },[d.data,date,today]);

  useEffect(()=>{
    if(!leaveTypeId&&activeLeaveTypes.length)setLeaveTypeId(activeLeaveTypes[0].id);
  },[activeLeaveTypes,leaveTypeId]);

  const canRegularize=Boolean(date&&!isFuture);
  const canLeave=Boolean(date&&leaveOn&&!isOff&&!hasApprovedLeave);
  const canWfh=Boolean(date&&onDutyOn&&!isOff&&!hasApprovedLeave);

  function onCategoryChange(next:RegularizationCategory){
    setRegCategory(next);
    const meta=REGULARIZATION_CATEGORIES.find(c=>c.value===next);
    if(meta?.defaultFullDay)setRegMode('full_day');
  }

  async function submitLeave(e:FormEvent){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      await api('/self/leave',{method:'POST',body:JSON.stringify({from:leaveFrom,to:leaveTo,reason:leaveReason.trim(),leaveTypeId:leaveTypeId||undefined})});
      onDone(`Leave request submitted for ${shortDate(leaveFrom)}${leaveTo!==leaveFrom?` – ${shortDate(leaveTo)}`:''}.`);
      onClose();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitReg(e:FormEvent){
    e.preventDefault();
    if(!date)return;
    setErr('');setBusy(true);
    try{
      const primaryTime=regMode==='full_day'?regInTime:(regDir==='IN'?regInTime:regOutTime);
      const startInstant=new Date(`${date}T${primaryTime}`);
      if(Number.isNaN(startInstant.getTime()))throw new Error('Enter a valid punch time.');
      let outOccurredAt:string|undefined;
      if(regMode==='full_day'){
        const endInstant=new Date(`${date}T${regOutTime}`);
        if(Number.isNaN(endInstant.getTime()))throw new Error('Enter a valid OUT time.');
        if(endInstant.getTime()<=startInstant.getTime())throw new Error('OUT time must be after IN time.');
        outOccurredAt=endInstant.toISOString();
      }
      await api('/self/regularizations',{
        method:'POST',
        body:JSON.stringify({
          requestMode:regMode,
          occurredAt:startInstant.toISOString(),
          outOccurredAt,
          direction:regMode==='full_day'?'IN':regDir,
          category:regCategory,
          locationNote:regLocation.trim(),
          reason:regReason.trim()
        })
      });
      onDone(regMode==='full_day'
        ?`Full-day attendance regularization submitted for ${shortDate(date)}.`
        :`Missed ${regDir} attendance regularization submitted for ${shortDate(date)}.`);
      onClose();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  async function submitWorkMode(e:FormEvent){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      await api('/self/work-modes',{method:'POST',body:JSON.stringify({mode:wmMode,startDate:wmFrom,endDate:wmTo,locationNote:wmLoc.trim(),reason:wmReason.trim()})});
      onDone(`${wmMode==='WFH'?'Work From Home':'On-Duty'} request submitted for ${shortDate(wmFrom)}${wmTo!==wmFrom?` – ${shortDate(wmTo)}`:''}.`);
      onClose();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  const dayTone=cell?.cls==='d-p'||cell?.cls==='d-in'?'ok':cell?.cls==='d-x'?'bad':cell?.cls==='d-l'||cell?.cls==='d-lp'?'info':cell?.cls==='d-h'||cell?.cls==='d-wfh'?'violet':'neutral';
  const dayStatusLabel=cell?.title||(isFuture?'Scheduled / Upcoming':'No punches recorded');
  const regCatMeta=REGULARIZATION_CATEGORIES.find(c=>c.value===regCategory);

  return <Dialog
    wide
    open={!!date}
    onClose={onClose}
    title={date?longDate(fromYmd(date)):''}
    sub={date?`${dayStatusLabel} · ${date===today?'Today':isFuture?'Upcoming date':'Past date'}`:''}
    pinnedTop={date?<>
      <div className="day-summary-strip" style={{marginBottom:0}}>
        <div>
          <span>Status</span>
          <Pill tone={dayTone}>{cell?.label?`${cell.label} · ${dayStatusLabel}`:dayStatusLabel}</Pill>
        </div>
        <div>
          <span>Punches</span>
          <strong className="mono">{d.data?.punchCount??0}</strong>
        </div>
        <div>
          <span>Worked</span>
          <strong className="mono">{d.data?hm(d.data.workedMinutes):'—'}</strong>
        </div>
        {dayWorkModes.length>0&&<div>
          <span>Work mode</span>
          <Pill tone={statusTone(dayWorkModes[0].status)}>{dayWorkModes[0].mode==='WFH'?'WFH':'On-Duty'} · {dayWorkModes[0].status}</Pill>
        </div>}
      </div>

      <div className="sub-pills" role="tablist" aria-label="Day actions" style={{marginBottom:0}}>
        <button type="button" role="tab" aria-selected={tab==='overview'} className={`sub-pill ${tab==='overview'?'active':''}`} onClick={()=>{setErr('');setTab('overview')}}><CalendarDays size={13}/>Day Summary</button>
        {canRegularize&&<button type="button" role="tab" aria-selected={tab==='regularize'} className={`sub-pill ${tab==='regularize'?'active':''}`} onClick={()=>{setErr('');setTab('regularize')}}><FileEdit size={13}/>Regularize Attendance</button>}
        {canLeave&&<button type="button" role="tab" aria-selected={tab==='leave'} className={`sub-pill ${tab==='leave'?'active':''}`} onClick={()=>{setErr('');setTab('leave')}}><CalendarPlus size={13}/>Apply Leave</button>}
        {canWfh&&<button type="button" role="tab" aria-selected={tab==='wfh'} className={`sub-pill ${tab==='wfh'?'active':''}`} onClick={()=>{setErr('');setTab('wfh')}}><House size={13}/>Request WFH / On-Duty</button>}
      </div>
    </>:undefined}
    footer={tab==='overview'?<button type="button" className="button" onClick={onClose}>Close</button>:tab==='leave'&&canLeave?<>
      <button type="button" className="button" onClick={()=>setTab('overview')}>Back</button>
      <button type="submit" form="dqa-leave-form" className="button primary" disabled={busy||!leaveFrom||!leaveTo||!leaveReason.trim()}><CalendarPlus size={14}/>{busy?'Submitting…':'Submit leave request'}</button>
    </>:tab==='regularize'&&canRegularize?<>
      <button type="button" className="button" onClick={()=>setTab('overview')}>Back</button>
      <button type="submit" form="dqa-reg-form" className="button primary" disabled={busy||!regReason.trim()}><CheckCircle2 size={14}/>{busy?'Submitting…':'Submit Regularization'}</button>
    </>:tab==='wfh'&&canWfh?<>
      <button type="button" className="button" onClick={()=>setTab('overview')}>Back</button>
      <button type="submit" form="dqa-wm-form" className="button primary" disabled={busy||!wmFrom||!wmTo||!wmReason.trim()}><MapPin size={14}/>{busy?'Submitting…':`Submit ${wmMode==='WFH'?'WFH':'On-Duty'} request`}</button>
    </>:undefined}
  >
    {date&&<>
      {err&&<div className="alert error" role="alert">{err}</div>}

      {tab==='overview'&&<div className="stack">
        {d.loading?<Loading rows={2}/>:d.error?<ErrorState error={d.error} retry={d.reload}/>:d.data&&<>
          {d.data.exceptions.length>0&&<div className="alert warn" role="status">
            <strong>Attention needed:</strong> {d.data.exceptions.join(', ')}. Use <strong>Regularize Attendance</strong> to correct this day.
          </div>}
          {dayWorkModes.length>0&&<div className="info-strip">
            <House size={15}/>
            <span><strong>{dayWorkModes[0].mode==='WFH'?'Work From Home':'On-Duty'}</strong> ({dayWorkModes[0].status}) · {shortDate(dayWorkModes[0].start_date)} – {shortDate(dayWorkModes[0].end_date)}{dayWorkModes[0].location_note?` · ${dayWorkModes[0].location_note}`:''}</span>
          </div>}
          <DataGrid
            label="Punches on selected date"
            rows={d.data.punches}
            rowKey={p=>p.id}
            empty={isFuture?'No punches yet — this is an upcoming date.':'No punches recorded on this date.'}
            columns={[
              {id:'time',label:`Time (${d.data.timeZone})`,render:p=><span className="mono"><strong>{new Intl.DateTimeFormat('en-IN',{timeZone:d.data!.timeZone,hour:'2-digit',minute:'2-digit'}).format(new Date(p.occurred_at))}</strong></span>},
              {id:'direction',label:'Direction',render:p=><Pill tone={p.direction==='IN'?'ok':'info'}>{p.direction}</Pill>},
              {id:'mode',label:'Work mode',render:p=>p.work_mode?<Pill tone="violet">{p.work_mode}</Pill>:'—'},
              {id:'source',label:'Source',render:p=>p.source}
            ]}
          />
        </>}

        <div className="form-section">
          <h4>Quick actions for {shortDate(date)}</h4>
          <div className="inline-actions" style={{marginTop:6}}>
            {canRegularize&&<button type="button" className={`button ${d.data?.exceptions.length?'primary':''}`} onClick={()=>setTab('regularize')}><FileEdit size={14}/>Regularize Attendance</button>}
            {canLeave&&<button type="button" className={`button ${!d.data?.exceptions.length&&isFuture?'primary':''}`} onClick={()=>setTab('leave')}><CalendarPlus size={14}/>Apply leave</button>}
            {canWfh&&<button type="button" className="button" onClick={()=>setTab('wfh')}><House size={14}/>Request WFH / On-Duty</button>}
            {!canRegularize&&!canLeave&&!canWfh&&<span className="muted" style={{fontSize:12}}>No quick requests needed — this date is marked as {dayStatusLabel.toLowerCase()}.</span>}
          </div>
        </div>
      </div>}

      {tab==='leave'&&canLeave&&<form id="dqa-leave-form" onSubmit={submitLeave}>
        {activeLeaveTypes.length>0&&<label>Leave type
          <select value={leaveTypeId} onChange={e=>setLeaveTypeId(e.target.value)} required>
            {activeLeaveTypes.map(t=><option key={t.id} value={t.id}>
              {t.name}{t.tracksBalance?` (${t.available} day${t.available===1?'':'s'} available)`:t.paid?' (Paid · Untracked)':' (Unpaid)'}
            </option>)}
          </select>
        </label>}
        <div className="sub-grid-2">
          <label>From date<input type="date" value={leaveFrom} onChange={e=>{setLeaveFrom(e.target.value);if(e.target.value>leaveTo)setLeaveTo(e.target.value)}} required/></label>
          <label>To date<input type="date" value={leaveTo} min={leaveFrom} onChange={e=>setLeaveTo(e.target.value)} required/></label>
        </div>
        <label style={{marginBottom:0}}>Reason for leave
          <textarea value={leaveReason} onChange={e=>setLeaveReason(e.target.value)} required maxLength={500} placeholder="e.g. Personal family appointment, medical rest, planned vacation"/>
        </label>
      </form>}

      {tab==='regularize'&&canRegularize&&<form id="dqa-reg-form" onSubmit={submitReg}>
        <div className="sub-pills" style={{marginBottom:12}} role="tablist" aria-label="Regularization mode">
          <button type="button" role="tab" aria-selected={regMode==='single'} className={`sub-pill ${regMode==='single'?'active':''}`} onClick={()=>setRegMode('single')}><Clock3 size={13}/>Single Missed Punch</button>
          <button type="button" role="tab" aria-selected={regMode==='full_day'} className={`sub-pill ${regMode==='full_day'?'active':''}`} onClick={()=>setRegMode('full_day')}><Briefcase size={13}/>Full-Day Attendance (IN &amp; OUT)</button>
        </div>
        <div className="sub-grid-2">
          <label>Reason category
            <select value={regCategory} onChange={e=>onCategoryChange(e.target.value as RegularizationCategory)}>
              {REGULARIZATION_CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          {regMode==='single'?
            <label>Missing punch type
              <select value={regDir} onChange={e=>setRegDir(e.target.value as 'IN'|'OUT')}>
                <option value="IN">Clock IN (Arrival)</option>
                <option value="OUT">Clock OUT (Departure)</option>
              </select>
            </label>:
            <label>Visit / Training location (optional)
              <input value={regLocation} onChange={e=>setRegLocation(e.target.value)} maxLength={200} placeholder="e.g. Client site, Pune Plant, Training Centre"/>
            </label>
          }
        </div>
        {regMode==='single'?
          <div className="sub-grid-2">
            <label>Actual punch time ({shortDate(date)})
              <input type="time" value={regDir==='IN'?regInTime:regOutTime} onChange={e=>regDir==='IN'?setRegInTime(e.target.value):setRegOutTime(e.target.value)} required/>
            </label>
            {regCatMeta?.needsLocation&&<label>Location (optional)
              <input value={regLocation} onChange={e=>setRegLocation(e.target.value)} maxLength={200} placeholder="e.g. Client site / Remote office"/>
            </label>}
          </div>:
          <div className="sub-grid-2">
            <label>Clock IN ({shortDate(date)})<input type="time" value={regInTime} onChange={e=>setRegInTime(e.target.value)} required/></label>
            <label>Clock OUT ({shortDate(date)})<input type="time" value={regOutTime} onChange={e=>setRegOutTime(e.target.value)} required/></label>
          </div>
        }
        <label style={{marginBottom:0}}>Remarks / Details
          <textarea value={regReason} onChange={e=>setRegReason(e.target.value)} required maxLength={500} placeholder={regMode==='full_day'?'e.g. Full-day customer visit / plant audit / technical training':'e.g. Forgot to punch out at main gate / biometric reader offline'}/>
        </label>
      </form>}

      {tab==='wfh'&&canWfh&&<form id="dqa-wm-form" onSubmit={submitWorkMode}>
        <div className="sub-pills" style={{marginBottom:12}}>
          <button type="button" className={`sub-pill ${wmMode==='WFH'?'active':''}`} onClick={()=>setWmMode('WFH')}><House size={13}/>Work From Home (WFH)</button>
          <button type="button" className={`sub-pill ${wmMode==='OnDuty'?'active':''}`} onClick={()=>setWmMode('OnDuty')}><Briefcase size={13}/>On-Duty / Client Visit</button>
        </div>
        <div className="sub-grid-2">
          <label>From date<input type="date" value={wmFrom} onChange={e=>{setWmFrom(e.target.value);if(e.target.value>wmTo)setWmTo(e.target.value)}} required/></label>
          <label>To date<input type="date" value={wmTo} min={wmFrom} onChange={e=>setWmTo(e.target.value)} required/></label>
        </div>
        <label>{wmMode==='WFH'?'Remote work location (optional)':'Client / Field location'}
          <div style={{position:'relative'}}>
            <input value={wmLoc} onChange={e=>setWmLoc(e.target.value)} maxLength={200} placeholder={wmMode==='WFH'?'e.g. Home office · Bengaluru':'e.g. Client site · Pune Plant'}/>
          </div>
        </label>
        <label style={{marginBottom:0}}>Reason / Work plan
          <textarea value={wmReason} onChange={e=>setWmReason(e.target.value)} required maxLength={500} placeholder={wmMode==='WFH'?'e.g. Focused sprint deliverables, home broadband maintenance':'e.g. On-site customer deployment & hardware audit'}/>
        </label>
      </form>}
    </>}
  </Dialog>;
}
