import {Award,Building2,Cake,CalendarDays,CalendarPlus,Camera,Clock3,Compass,History,House,ListChecks,LogIn,LogOut,PartyPopper,Plus,QrCode,ShieldCheck,Wallet} from 'lucide-react';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {api} from '../api';
import {MonthCalendar,type DayCell} from '../components/MonthCalendar';
import {DayQuickActionDialog} from '../components/DayQuickActionDialog';
import {SelfieCaptureModal} from '../components/SelfieCaptureModal';
import {haversineMeters,SiteGeofenceCard,type GeoCoords,type SiteGeoInfo} from '../components/SiteGeofenceCard';
import {notifyToast} from '../components/Toast';
import {ErrorState,Kpis,Loading,Panel,Refreshed,useData} from '../components/ui';
import {ApplyLeave} from '../features/ApplyLeave';
import {NoticeboardBanner} from '../features/Announcements';
import {getClientDeviceId,newIdempotencyKey} from '../features/attendance/deviceId';
import {QrScanPunchModal} from '../features/attendance/QrScanPunchModal';
import type {Roster} from '../features/Rosters';
import {go} from '../lib/router';
import {useApp} from '../lib/context';
import {enqueueOfflinePunch,useOfflinePunchQueue} from '../lib/offlineQueue';
import {pendingPunchDirection} from '../lib/offlineQueueStorage';
import {geolocationErrorMessage} from '../lib/geolocation';
import {fromYmd,greeting,hm,monthWindow,qs,shortDate,tz,ymd,zoneDate,zonedDay,zonedMonth} from '../lib/time';

type Punch={id:string;occurred_at:string;direction:string;source:string;work_mode?:string|null;geofence_status?:string|null;distance_m?:number|null};
type Today={punchCount:number;workedMinutes:number;exceptions:string[];firstInAt:string|null;lastPunchAt:string|null;lastDirection:string|null;currentlyIn:boolean;punches:Punch[]};
type Day={date:string;punchCount:number;workedMinutes:number;exceptions:string[];currentlyIn:boolean};
type Calendar={
  weeklyOffDays:number[]|null;
  weeklyOffByDate?:Record<string,number[]>;
  holidays:{holiday_date:string;name:string}[];
  optionalHolidays:{holiday_date:string;name:string}[];
  leave:{start_date:string;end_date:string;status:string;leave_days?:number;reason?:string|null;leave_type?:string|null}[];
  workModes?:{id:string;mode:'WFH'|'OnDuty';start_date:string;end_date:string;status:string;location_note?:string|null;reason?:string|null}[];
};
type Request={id:string;start_date:string;end_date:string;leave_days:number;reason:string;status:string;leave_type?:string|null;decision_reason:string|null;submitted_at:string;decided_at:string|null};
type Balance={tracked:boolean;days:number|null;types:{id:string;name:string;code:string;paid:boolean;tracksBalance:boolean;active:boolean;balance:number;pending:number;available:number;annualEntitlement?:number|null}[]};
type Profile={employee:{display_name:string;employee_number:string};sites:(SiteGeoInfo&{effective_from:string;effective_to:string|null})[]};

function eachDate(from:string,to:string,fn:(d:string)=>void){const d=fromYmd(from),end=fromYmd(to);while(d<=end){fn(ymd(d));d.setDate(d.getDate()+1)}}
function fmtRange(start:string,end:string){return start===end?shortDate(start):`${shortDate(start)} – ${shortDate(end)}`}
function dayParts(ymdDate:string){
  const dt=fromYmd(ymdDate);
  return {
    day:String(dt.getDate()).padStart(2,'0'),
    mon:dt.toLocaleDateString('en-IN',{month:'short'})
  };
}

function buildCells(year:number,month:number,days:Day[],cal:Calendar|null,todayKey:string):Record<string,DayCell>{
 const cells:Record<string,DayCell>={},byDate=new Map(days.map(d=>[d.date,d]));
 const last=new Date(year,month+1,0).getDate();
 for(let i=1;i<=last;i++){const date=ymd(new Date(year,month,i)),dow=new Date(year,month,i).getDay(),ev=byDate.get(date);
  if(ev){const incomplete=ev.exceptions.length>0&&!(date===todayKey&&ev.currentlyIn&&ev.exceptions.length===1);cells[date]=date===todayKey&&ev.currentlyIn?{cls:'d-in',label:'IN',title:'Currently punched in'}:incomplete?{cls:'d-x',label:'MP',title:ev.exceptions.join(', ')}:{cls:'d-p',label:hm(ev.workedMinutes),title:`${ev.punchCount} punches · ${hm(ev.workedMinutes)}`}}
  else if((cal?.weeklyOffByDate?.[date] ?? cal?.weeklyOffDays)?.includes(dow))cells[date]={cls:'d-wo',label:'WO',title:'Weekly off'}}
 for(const h of [...(cal?.holidays||[]),...(cal?.optionalHolidays||[])])if(!byDate.has(h.holiday_date))cells[h.holiday_date]={cls:'d-h',label:'H',sublabel:h.name,title:h.name,tooltip:{title:h.name,status:'Holiday',tone:'violet',range:shortDate(h.holiday_date)}};
 for(const l of cal?.leave||[])eachDate(l.start_date,l.end_date,d=>{
  if(cells[d]?.cls==='d-wo'||cells[d]?.cls==='d-h')return;
  if(!byDate.has(d)){
   const approved=l.status==='Approved';
   const name=l.leave_type||'Leave';
   const daysLabel=l.leave_days?`${l.leave_days} day${l.leave_days===1?'':'s'}`:undefined;
   cells[d]={
    cls:approved?'d-l':'d-lp',
    label:approved?'L':'L?',
    title:`${name} (${l.status})`,
    tooltip:{title:name,status:approved?'Approved':'Pending',tone:approved?'ok':'warn',range:fmtRange(l.start_date,l.end_date),meta:daysLabel,detail:l.reason||undefined}
   };
  }
 });
 for(const w of cal?.workModes||[])eachDate(w.start_date,w.end_date,d=>{
  if(cells[d])return;
  const approved=w.status==='Approved';
  const isWfh=w.mode==='WFH';
  const tag=isWfh?'WFH':'OD';
  const title=isWfh?'Work From Home':'On-Duty';
  cells[d]={
   cls:approved?'d-wfh':'d-wfh d-wfh-p',
   label:approved?tag:`${tag}?`,
   title:`${title} (${w.status})`,
   tooltip:{title,status:approved?'Approved':'Pending',tone:approved?'ok':'warn',range:fmtRange(w.start_date,w.end_date),meta:w.location_note||undefined,detail:w.reason||undefined}
  };
 });
 return cells;
}

function getBrowserCoords(timeoutMs=2800,onError?:(error:GeolocationPositionError)=>void):Promise<GeoCoords|null>{
 if(typeof navigator==='undefined'||!navigator.geolocation)return Promise.resolve(null);
 return new Promise(resolve=>{
  navigator.geolocation.getCurrentPosition(
   pos=>resolve({latitude:pos.coords.latitude,longitude:pos.coords.longitude,accuracyM:Math.round(pos.coords.accuracy),capturedAt:Date.now()}),
   error=>{onError?.(error);resolve(null)},
   {enableHighAccuracy:true,timeout:timeoutMs,maximumAge:60000}
  );
 });
}

function PunchCheckmarkSvg(){
 return (
  <svg className="punch-check-svg" viewBox="0 0 36 36" width="22" height="22" aria-hidden="true">
   <circle className="punch-check-ring" cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeWidth="2.2"/>
   <path className="punch-check-tick" d="M11 18.5l4.8 4.8L25.5 13.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
 );
}

export function MyDashboard({user,leaveOn=true}:{user:string;leaveOn?:boolean}){
 const app=useApp();
 const shiftsOn=app.moduleOn('shifts');
 const qrKioskOn=app.moduleOn('qr_kiosk');
 const payrollOn=app.moduleOn('payroll');
 const salaryOn=payrollOn&&['basic','full'].includes(app.features?.payrollMode);
 // Keep labels aligned with the work modes stored in attendance records.
 const [mode,setMode]=useState<'Site'|'WFH'|'Duty'>('Site');
 const [locationNote,setLocationNote]=useState('');
 const offlineQueue=useOfflinePunchQueue();
 const [showAllUpcoming,setShowAllUpcoming]=useState(false);
 const [geoHint,setGeoHint]=useState('');
 const [validateGeofence,setValidateGeofence]=useState(true);
 const [userCoords,setUserCoords]=useState<GeoCoords|null>(null);
 const [locating,setLocating]=useState(false);
 const [geoError,setGeoError]=useState('');
 const [selfiePrompt,setSelfiePrompt]=useState<'IN'|'OUT'|null>(null);
 const [qrOpen,setQrOpen]=useState(false);
 const [punchSuccess,setPunchSuccess]=useState<'IN'|'OUT'|null>(null);
 const successTimerRef=useRef<number|null>(null);

 const now=new Date(),[ym,setYm]=useState({y:now.getFullYear(),m:now.getMonth()}),[busy,setBusy]=useState(false),[msg,setMsg]=useState(''),[err,setErr]=useState(''),[apply,setApply]=useState<{open:boolean;from?:string}>({open:false}),[day,setDay]=useState<string|null>(null),[tick,setTick]=useState(Date.now());
 const profile=useData(()=>api<Profile>('/self'),[]);
 const site=profile.data?.sites?.find(s=>{const d=zoneDate(now,s.time_zone);return s.effective_from<=d&&(!s.effective_to||s.effective_to>=d)}),zone=site?.time_zone||tz;
 useEffect(()=>{const [y,m]=zoneDate(new Date(),zone).split('-').map(Number);setYm({y,m:m-1})},[zone]);
 const today=zonedDay(zoneDate(now,zone),zone),month=zonedMonth(ym.y,ym.m,zone);
 const time=(iso?:string|null)=>iso?new Intl.DateTimeFormat('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date(iso)):'—';
 const t=useData(()=>api<Today>(`/self/today?${qs({from:today.from,to:today.to})}`),[today.from]);
 const days=useData(()=>api<{days:Day[];unassigned:{date:string}[]}>(`/self/site-days?${qs({from:month.fromDate,to:month.toDate})}`),[month.fromDate,month.toDate]);
 const rosters=useData(()=>shiftsOn?api<Roster[]>(`/self/rosters?${qs({from:month.fromDate,to:month.toDate})}`):Promise.resolve([] as Roster[]),[month.fromDate,month.toDate,shiftsOn]);
 const cal=useData(()=>leaveOn?api<Calendar>(`/self/calendar?${qs({from:month.fromDate,to:month.toDate})}`):Promise.resolve(null),[month.fromDate,leaveOn]);
 const reqs=useData(()=>leaveOn?api<Request[]>('/self/leave'):Promise.resolve([] as Request[]),[leaveOn]);
 const bal=useData(()=>leaveOn?api<Balance>('/self/leave-balance'):Promise.resolve(null),[leaveOn]);
 const hol=useData(()=>api<{holiday_date:string;name:string}[]>(`/self/upcoming-holidays?${qs({from:today.date})}`),[today.date]);
 const milestones=useData(()=>api<{events:{employeeId:string;name:string;type:'birthday'|'anniversary';date:string;years?:number}[]}>(`/self/team-milestones?${qs({from:today.date})}`),[today.date]);
 useEffect(()=>{if(offlineQueue.syncRevision){void t.reload();void days.reload();void rosters.reload()}},[offlineQueue.syncRevision]);
 useEffect(()=>{const i=setInterval(()=>setTick(Date.now()),1000);return()=>clearInterval(i)},[]);
 useEffect(()=>()=>{if(successTimerRef.current)window.clearTimeout(successTimerRef.current)},[]);

 const locateMe=useCallback(async()=>{
  if(typeof navigator==='undefined'||!navigator.geolocation){
   setGeoError('Browser geolocation is unavailable.');
   return null;
  }
  setLocating(true);
  setGeoError('');
  const c=await getBrowserCoords(15000,error=>setGeoError(geolocationErrorMessage(error)));
  setLocating(false);
  if(c){
   setUserCoords(c);
  }
  return c;
 },[]);

 // Capture an initial non-blocking GPS fix when the site has geofencing configured or user toggles validation
 useEffect(()=>{
  if(site&&Number(site.require_geofence)===1)setValidateGeofence(true);
 },[site?.id,site?.require_geofence]);

 const cells=useMemo(()=>buildCells(ym.y,ym.m,days.data?.days||[],cal.data,today.date),[ym,days.data,cal.data,today.date]);
 const todayCell=cells[today.date];
 const todayRoster=useMemo(()=>rosters.data?.find(r=>r.date===today.date),[rosters.data,today.date]);
 const todayShiftLabel=todayRoster
  ? `${time(todayRoster.start)} – ${time(todayRoster.end)}`
  : null;

 const requireSelfie=Boolean(site&&Number(site.require_selfie)===1);
 const siteEnforcedGeo=Boolean(site&&Number(site.require_geofence)===1);
 const effectiveValidateGeo=siteEnforcedGeo||validateGeofence;

 function triggerSuccessCheck(direction:'IN'|'OUT'){
  if(successTimerRef.current)window.clearTimeout(successTimerRef.current);
  setPunchSuccess(direction);
  successTimerRef.current=window.setTimeout(()=>{
   setPunchSuccess(null);
   successTimerRef.current=null;
  },1650);
 }

 async function executePunch(direction:'IN'|'OUT',selfieData?:string|null){
  setBusy(true);setErr('');setMsg('');setGeoHint('');
  const noteTrim=locationNote.trim()||null;
  let coords:GeoCoords|null=null;
  if(mode==='Site'||mode==='Duty'){
   const fresh=userCoords&&userCoords.capturedAt&&(Date.now()-userCoords.capturedAt)<60000;
   coords=fresh?userCoords:await getBrowserCoords(2500);
   if(coords)setUserCoords(coords);
  }

  // Client-side geofence radius validation when toggle is active in Office (Site) mode
  if(mode==='Site'&&effectiveValidateGeo&&site&&site.latitude!=null&&site.longitude!=null&&Number(site.geofence_radius_m)>0){
   if(!coords){
    const blockMsg=`Location access is required while geofence validation is enabled for ${site.name} (${site.geofence_radius_m} m).`;
    setErr(blockMsg);
    notifyToast(blockMsg,'warn');
    setBusy(false);
    return;
   }
   const dist=haversineMeters(coords.latitude,coords.longitude,Number(site.latitude),Number(site.longitude));
   const rad=Number(site.geofence_radius_m);
   if(dist>rad){
    const blockMsg=`Outside ${site.name} geofence (${dist} m away · limit ${rad} m). Move inside the boundary or toggle off geofence validation.`;
    setErr(blockMsg);
    setGeoHint(`Outside boundary (${dist} m)`);
    notifyToast(blockMsg,'bad');
    setBusy(false);
    return;
   }
  }

  const queueOffline=()=>{
   try{
   enqueueOfflinePunch({
    direction,
    workMode:mode,
    latitude:coords?.latitude??null,
    longitude:coords?.longitude??null,
    accuracyM:coords?.accuracyM??null,
    selfieData:selfieData??null,
    locationNote:noteTrim,
   });
   setLocationNote('');
   triggerSuccessCheck(direction);
   setMsg(`Saved ${direction} punch offline on this device (${mode==='Site'?'Site / office':mode==='Duty'?'On-duty':mode}${coords?' · GPS tagged':''}). It will sync automatically when connectivity returns.`);
   }catch(error){
    const message=(error as Error).message||'Could not save the offline punch on this device.';
    setErr(message);
    notifyToast(message,'bad');
   }
  };
  if(typeof navigator!=='undefined'&&!navigator.onLine){
   queueOffline();
   setBusy(false);
   return;
  }
  try{
   const out=await api<{id:string;occurredAt?:string;geofenceStatus?:string|null;distanceM?:number|null;hasSelfie?:boolean;reviewStatus?:string}>('/self/punches',{
    method:'POST',
    headers:{'Idempotency-Key':newIdempotencyKey('punch')},
    body:JSON.stringify({
     direction,
     workMode:mode,
     deviceId:getClientDeviceId(),
     captureMethod:'MOBILE_GPS',
     ...(coords?{latitude:coords.latitude,longitude:coords.longitude,accuracyM:coords.accuracyM}:{}),
     ...(selfieData?{selfieData}:{}),
     ...(noteTrim?{locationNote:noteTrim}:{})
    })
   });
   setLocationNote('');
   if(out?.geofenceStatus==='outside'&&out.distanceM!=null)setGeoHint(`Outside site (${out.distanceM} m)`);
   else if(out?.geofenceStatus==='inside'&&out.distanceM!=null)setGeoHint(`Inside geofence (${out.distanceM} m)`);
   triggerSuccessCheck(direction);
   notifyToast(
    out?.reviewStatus==='REVIEW_PENDING'
     ?`${direction} punch saved · flagged for supervisor review.`
     :direction==='IN'?'Punched in successfully.':'Punched out successfully.',
    out?.reviewStatus==='REVIEW_PENDING'?'warn':'ok'
   );
   await Promise.all([t.reload(),days.reload(),rosters.reload()]);
  }catch(e){
   const message=(e as Error).message||'Could not record punch.';
   if(e instanceof TypeError||/Failed to fetch|NetworkError|Load failed/i.test(message)){
    queueOffline();
   }else{
    setErr(message);
    notifyToast(message,'bad');
   }
  }finally{setBusy(false)}
 }
 function punch(direction:'IN'|'OUT'){
  if(requireSelfie){setSelfiePrompt(direction);return;}
  void executePunch(direction);
 }
 const refreshAll=()=>{void profile.reload();void t.reload();void days.reload();void rosters.reload();void cal.reload();void reqs.reload();void bal.reload();void hol.reload();void milestones.reload()};
 const jumpToday=()=>{const [y,m]=zoneDate(new Date(),zone).split('-').map(Number);setYm({y,m:m-1})};

 const pending=(reqs.data||[]).filter(r=>r.status==='Pending');
 const approvedUpcoming=(reqs.data||[]).filter(r=>r.status==='Approved'&&r.end_date>=today.date).sort((a,b)=>a.start_date.localeCompare(b.start_date));
 const plannedLeave=(reqs.data||[]).filter(r=>(r.status==='Approved'||r.status==='Pending')&&r.end_date>=today.date).sort((a,b)=>a.start_date.localeCompare(b.start_date));
 const incompleteDays=(days.data?.days||[]).filter(d=>d.date<today.date&&d.exceptions.length).sort((a,b)=>b.date.localeCompare(a.date));
 const evidenceDays=(days.data?.days||[]).length,workedMonth=(days.data?.days||[]).reduce((s,d)=>s+d.workedMinutes,0);
 const availableLeaveTotal=bal.data?.tracked?Math.round((bal.data.types.filter(x=>x.tracksBalance&&x.active).reduce((s,x)=>s+x.available,0))*100)/100:null;
 const holidaysMonth=Object.values(cells).filter(c=>c.cls==='d-h').length;
 // Normalize elapsed open shift duration against current UTC instant & strictly clamp >= 0 to prevent negative worked time
 const st=t.data;
 const pendingDirection=pendingPunchDirection(offlineQueue.items.filter(p=>p.occurredAt>=today.from&&p.occurredAt<today.to),st?.lastPunchAt);
 const currentlyIn=pendingDirection?pendingDirection==='IN':Boolean(st?.currentlyIn);
 const lastInMs=st?.currentlyIn&&st.lastPunchAt?Date.parse(st.lastPunchAt):NaN;
 const openMs=Number.isFinite(lastInMs)?Math.max(0,tick-lastInMs):0;
 const workedMs=Math.max(0,(st?.workedMinutes||0)*60000+openMs);
 const special=todayCell?.cls==='d-wo'?'Weekly off':todayCell?.cls==='d-h'?`Holiday · ${todayCell.title}`:todayCell?.cls==='d-l'?'Approved leave':null;
 const rosterCount=(name:string)=>rosters.data?.filter(r=>r.outcome===name).length??0;

 const punchCard=(
  <section className="punch punch-compact" aria-label="Today's attendance">
   <div className="punch-top-band">
    <div className="punch-top-info">
     <div className="punch-top">
      <time className="punch-clock" dateTime={new Date(tick).toISOString()}>
       {new Intl.DateTimeFormat('en-IN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:true}).format(tick)}
      </time>
      <span className={`punch-state-text${currentlyIn?' is-in':''}`}>
       {t.loading&&!st&&!pendingDirection?'Loading':t.error&&!st&&!pendingDirection?'Unavailable':currentlyIn?'Punched in':'Not punched in'}{pendingDirection?' (pending sync)':''}
      </span>
     </div>

     {(special||requireSelfie||geoHint)&&(
      <div className="punch-submeta">
       {special&&<span>{special}</span>}
       {requireSelfie&&<span><Camera size={10} aria-hidden="true"/> Selfie required</span>}
       {geoHint&&<span>{geoHint}</span>}
      </div>
     )}

     <div className="punch-metrics-row">
      <div><span>Worked</span><strong>{st?hm(Math.floor(workedMs/60000)):'—'}</strong></div>
      <div><span>First in</span><strong>{time(st?.firstInAt)}</strong></div>
      <div><span>Last</span><strong>{time(st?.lastPunchAt)}</strong></div>
     </div>
    </div>

    <div className="punch-action-stack">
     <button
      type="button"
      className={`punch-circle ${punchSuccess?'is-success':currentlyIn?'punch-out':'punch-in'}`}
      disabled={busy||offlineQueue.syncing||(t.loading&&(!st||offlineQueue.syncRevision>0))}
      onClick={()=>punch(currentlyIn?'OUT':'IN')}
      aria-live="polite"
     >
      {punchSuccess?(
       <>
        <PunchCheckmarkSvg/>
        <span>{punchSuccess==='OUT'?'Punched Out':'Punched In'}</span>
       </>
      ):busy?(
       <>
        <Clock3 size={18} className="punch-spin"/>
        <span>Saving…</span>
       </>
      ):currentlyIn?(
       <>
        <LogOut size={18}/>
        <span>Punch Out</span>
       </>
      ):(
       <>
        <LogIn size={18}/>
        <span>Punch In</span>
       </>
      )}
     </button>
     {!requireSelfie&&(
      <button type="button" className="punch-selfie-link" disabled={busy||t.loading} onClick={()=>setSelfiePrompt(currentlyIn?'OUT':'IN')}>
       <Camera size={11}/><span>Selfie</span>
      </button>
     )}
     {qrKioskOn&&(
      <button type="button" className="punch-selfie-link" disabled={busy} onClick={()=>setQrOpen(true)}>
       <QrCode size={11}/><span>QR Scan</span>
      </button>
     )}
     {offlineQueue.items.length>0&&(
      <button type="button" className="punch-selfie-link" onClick={()=>go('my','attendance')}>
       {offlineQueue.items.length} queued →
      </button>
     )}
    </div>
   </div>

   <fieldset className="work-mode">
    <legend className="sr-only">Work mode</legend>
    {([
     {value:'Site' as const,label:'Site / office',icon:Building2},
     {value:'WFH' as const,label:'WFH',icon:House},
     {value:'Duty' as const,label:'On-duty',icon:Compass},
    ]).map(({value,label,icon:Icon})=>(
     <label key={value}>
      <input type="radio" name="workMode" value={value} checked={mode===value} onChange={()=>setMode(value)}/>
      <span><Icon size={11} aria-hidden="true"/>{label}</span>
     </label>
    ))}
   </fieldset>

   {mode==='Duty'&&(
    <input
     className="punch-note-input"
     value={locationNote}
     onChange={e=>setLocationNote(e.target.value)}
     maxLength={160}
     placeholder="Client / project site note (optional)"
     aria-label="Site visit location note"
    />
   )}

   {err&&<p className="punch-inline-err" role="alert">{err}</p>}
  </section>
 );

 const quick=[
  {label:'Punch logs',icon:History,tone:'info' as const,onClick:()=>go('my','attendance')},
  ...(leaveOn?[{label:'Apply leave',icon:CalendarPlus,tone:'ok' as const,onClick:()=>setApply({open:true})},{label:'My requests',icon:ListChecks,tone:'violet' as const,onClick:()=>go('my','leave')}]:[{label:'Regularize',icon:Clock3,tone:'ok' as const,onClick:()=>go('my','attendance')}]),
  salaryOn?{label:'My payslips',icon:Wallet,tone:'accent' as const,onClick:()=>go('my','payslips')}:leaveOn?{label:'Optional holidays',icon:PartyPopper,tone:'accent' as const,onClick:()=>go('my','leave',{section:'holidays'})}:{label:'My account',icon:ShieldCheck,tone:'accent' as const,onClick:()=>go('my','account')}
 ];

 // Holidays are always pinned at the top chronologically, followed by approved leave, birthdays, and work anniversaries.
 const upcomingEvents=[
  ...(hol.data||[]).map(h=>({id:`holiday-${h.holiday_date}`,date:h.holiday_date,kind:'holiday' as const,label:h.name})),
  ...approvedUpcoming.map(r=>({id:`leave-${r.id}`,date:r.start_date,kind:'leave' as const,label:`Approved leave · ${r.leave_days} day${r.leave_days===1?'':'s'}`})),
  ...(milestones.data?.events||[]).map(m=>({id:`${m.type}-${m.employeeId}-${m.date}`,date:m.date,kind:m.type,label:m.type==='birthday'?`${m.name} — Birthday`:`${m.name} — ${m.years}-year anniversary`}))
 ].sort((a,b)=>({holiday:0,leave:1,birthday:2,anniversary:3}[a.kind]-{holiday:0,leave:1,birthday:2,anniversary:3}[b.kind])||a.date.localeCompare(b.date));

 const visibleUpcoming=showAllUpcoming?upcomingEvents:upcomingEvents.slice(0,5);
 const leaveQuota=(item:Balance['types'][number])=>item.annualEntitlement&&item.annualEntitlement>0?Math.max(item.annualEntitlement,item.balance):Math.max(item.balance,1);
 const barColors=['#10b981','#0d9488','#3b82f6','#8b5cf6'];

 const upcoming=<Panel title="Upcoming" className="upcoming-card" actions={upcomingEvents.length>5?<button type="button" className="link" onClick={()=>setShowAllUpcoming(v=>!v)}>{showAllUpcoming?'Show less':`View all (${upcomingEvents.length})`}</button>:undefined}>
  {hol.loading||reqs.loading||milestones.loading?<Loading/>:<>
   {(hol.error||reqs.error||milestones.error)&&<div className="note">Some upcoming events could not be loaded.</div>}
   <ul className={`upcoming-timeline${showAllUpcoming?' is-expanded':''}`} tabIndex={0} aria-label="Upcoming events">
    {visibleUpcoming.map(e=>{
     const dp=dayParts(e.date);
     const Icon=e.kind==='holiday'?CalendarDays:e.kind==='birthday'?Cake:e.kind==='anniversary'?Award:CalendarPlus;
     return <li key={e.id}>
      <div className="up-date">
       <strong>{e.date===today.date?'Now':dp.day}</strong>
       <span>{e.date===today.date?'Today':dp.mon}</span>
      </div>
      <div className={`up-chip is-${e.kind}`}>
       <Icon size={14} aria-hidden="true"/>
       <span>{e.label}</span>
      </div>
     </li>;
    })}
    {!upcomingEvents.length&&<li className="muted" style={{padding:'8px 0'}}>No upcoming events.</li>}
   </ul>
  </>}
 </Panel>;

 return <>
  <section className="welcome-card" aria-label="Welcome">
   <div className="welcome-hero-lead">
    <div>
     <div className="welcome-label">{app.companyName?`${app.companyName} · My Workspace`:'My Workspace'}</div>
     <h1>{greeting()}, {profile.data?.employee.display_name||user}</h1>
     <p>{profile.data?.employee.employee_number?`Employee · ${profile.data.employee.employee_number}${site?` · ${site.name}`:''}`:'Your daily attendance, calendar and leave overview'}</p>
    </div>
   </div>
   <Refreshed at={t.refreshedAt} onRefresh={refreshAll}/>
  </section>
  {msg&&<div className="alert" role="status">{msg}</div>}
  <div className="stack">
   {t.error&&<ErrorState error={t.error} retry={t.reload}/>}
   <Kpis label="This month" items={[
    {label:'Days worked',value:days.loading?'…':evidenceDays,tone:'info',sub:monthWindow(ym.y,ym.m).fromDate.slice(0,7),icon:CalendarDays,onClick:()=>go('my','attendance')},
    {label:'Incomplete days',value:days.loading?'…':incompleteDays.length,tone:incompleteDays.length?'bad':'bad',sub:'Missing or unpaired punches',onClick:incompleteDays.length?()=>setDay(incompleteDays[0].date):undefined},
    {label:'Hours recorded',value:days.loading?'…':hm(workedMonth),tone:'warn',sub:'Paired IN/OUT evidence',icon:Clock3,onClick:()=>go('my','attendance')},
    ...(leaveOn?[
     {label:'Leave available',value:bal.loading?'…':availableLeaveTotal,tone:'violet' as const,sub:pending.length?`${pending.length} pending approval`:'Open My Leave',onClick:()=>go('my','leave')}
    ]:[
     {label:'Rostered days',value:rosters.loading?'…':(rosters.data?.length??0),tone:'violet' as const,sub:'Assigned this month',onClick:()=>go('my','attendance')}
    ]),
    {label:'Holidays',value:holidaysMonth,tone:'ok',sub:'Company + optional',icon:CalendarDays,onClick:leaveOn?()=>go('my','leave',{section:'holidays'}):undefined},
    {label:'Present / Late',value:shiftsOn?(rosters.loading?'…':`${rosterCount('Present')} / ${rosterCount('Late')}`):(days.loading?'…':`${evidenceDays} / 0`),tone:'accent',sub:shiftsOn?'Assigned shifts · provisional':'Recorded this month',icon:ListChecks,onClick:()=>go('my','attendance')}
   ]}/>
   <NoticeboardBanner/>
   <div className="grid g-main my-attendance-grid my-workspace-align">
    <Panel className="dashboard-calendar" title="My monthly calendar" sub="Punches grouped using the site assigned on each date. Click any day for quick actions.">{days.error?<ErrorState error={days.error} retry={days.reload}/>:<><MonthCalendar year={ym.y} month={ym.m} cells={cells} onDay={setDay} onToday={jumpToday} onPrev={()=>setYm(p=>p.m?{y:p.y,m:p.m-1}:{y:p.y-1,m:11})} onNext={()=>setYm(p=>p.m===11?{y:p.y+1,m:0}:{y:p.y,m:p.m+1})}/>{!!days.data?.unassigned.length&&<div className="note">{days.data.unassigned.length} date(s) have no unambiguous site assignment.</div>}</>}</Panel>
    <div className="stack dashboard-side">
     <div className="punch-row">
      {punchCard}
      <SiteGeofenceCard
       site={site}
       shiftLabel={todayShiftLabel}
       workMode={mode}
       validateGeofence={validateGeofence}
       onToggleValidate={setValidateGeofence}
       userCoords={userCoords}
       locating={locating}
       geoError={geoError}
       onLocate={()=>{void locateMe()}}
       canEditSite={app.can('org.write')}
       onSiteUpdated={()=>{void profile.reload()}}
       mapHeight={64}
      />
     </div>
     <div className={leaveOn?'dashboard-pair':''}>
      {leaveOn&&<Panel className="leave-balances-card" title="Leave balances" actions={<button type="button" className="link" onClick={()=>setApply({open:true})}><Plus size={13}/>Request Leave</button>}>
       {bal.loading?<Loading/>:bal.error?<ErrorState error={bal.error} retry={bal.reload}/>:<div className="leave-balances-body">
        <div className="balance-bars">
         {(bal.data?.types||[]).filter(t=>t.tracksBalance&&t.active).map((t,idx)=>{
          const quota=leaveQuota(t);
          const pct=Math.max(0,Math.min(100,Math.round((t.available/quota)*100)));
          return <div key={t.id} className="bal-item">
           <div className="bal-head"><span>{t.name}</span><strong className="balance-fraction" aria-label={`${t.available} of ${quota} days available`}>{t.available}<span> / {quota} available</span></strong></div>
           <div className="bal-track"><div className="bal-fill" style={{width:`${pct}%`,background:barColors[idx%barColors.length]}}/></div>
          </div>;
         })}
         {!(bal.data?.types||[]).some(t=>t.tracksBalance&&t.active)&&<span className="muted">No tracked leave balances configured.</span>}
        </div>
        {plannedLeave.length>0&&(
         <div className="planned-leave-strip" aria-label="Planned leave">
          <div className="planned-leave-head">
           <span>Planned leave</span>
           {plannedLeave.length>2&&<button type="button" className="link" onClick={()=>go('my','leave')}>View all ({plannedLeave.length})</button>}
          </div>
          <div className="planned-leave-list">
           {plannedLeave.slice(0,2).map(r=>(
            <button key={r.id} type="button" className="planned-leave-row" onClick={()=>go('my','leave')}>
             <span className="planned-leave-meta">
              <strong>{r.leave_type||'Leave'}</strong>
              <span>{fmtRange(r.start_date,r.end_date)} · {r.leave_days}d</span>
             </span>
             <span className={`pill ${r.status==='Approved'?'ok':'warn'}`}>{r.status}</span>
            </button>
           ))}
          </div>
         </div>
        )}
       </div>}
      </Panel>}
      {upcoming}
     </div>
     <div className="dashboard-quick-strip" role="group" aria-label="Quick actions">
      {quick.map(a=>(
       <button key={a.label} type="button" className="quick-strip-btn" onClick={a.onClick}>
        <span className={`quick-strip-ico tone-${a.tone}`} aria-hidden="true"><a.icon size={15} strokeWidth={2.1}/></span>
        <span className="quick-strip-lbl">{a.label}</span>
       </button>
      ))}
     </div>
    </div>
   </div>
   <Panel title="InAttend Workspaces" sub="Your attendance and workforce tools" className="workspace-hub"><div className="workspace-cards">
    <button className="workspace-attendance" onClick={()=>go('my','attendance')}>
     <span className="workspace-card-title"><span className="workspace-icon"><Clock3 size={20}/></span><strong>My Attendance</strong></span>
     <span className="workspace-description">Punch logs, attendance history and regularizations</span>
     <span className="workspace-foot"><span className="workspace-meta">Daily Register · Calendar</span><span className="workspace-link">Open →</span></span>
    </button>
    {leaveOn&&<button className="workspace-leave" onClick={()=>go('my','leave')}>
     <span className="workspace-card-title"><span className="workspace-icon"><CalendarDays size={20}/></span><strong>My Leave</strong></span>
     <span className="workspace-description">Balances, requests, optional holidays and comp-off</span>
     <span className="workspace-foot"><span className="workspace-meta">Balances · Applications</span><span className="workspace-link">Open →</span></span>
    </button>}
    {salaryOn&&<button className="workspace-ops" onClick={()=>go('my','payslips')}>
     <span className="workspace-card-title"><span className="workspace-icon"><Wallet size={20}/></span><strong>My Payslips</strong></span>
     <span className="workspace-description">Monthly payslips, YTD summary and tax declarations</span>
     <span className="workspace-foot"><span className="workspace-meta">Payslips · Tax Regime</span><span className="workspace-link">Open →</span></span>
    </button>}
    <button className="workspace-admin" onClick={()=>go('my','account')}>
     <span className="workspace-card-title"><span className="workspace-icon"><ShieldCheck size={20}/></span><strong>Account &amp; Security</strong></span>
     <span className="workspace-description">Profile, password, 2FA authenticator and sessions</span>
     <span className="workspace-foot"><span className="workspace-meta">2FA · Kiosk PIN</span><span className="workspace-link">Open →</span></span>
    </button>
   </div></Panel>
  </div>
  <ApplyLeave open={apply.open} defaultFrom={apply.from} onClose={()=>setApply({open:false})} onDone={()=>{setMsg('Leave request submitted.');void reqs.reload();void cal.reload();void bal.reload()}}/>
  <DayQuickActionDialog date={day} zone={zone} cell={day?cells[day]:undefined} leaveOn={leaveOn} onClose={()=>setDay(null)} onDone={m=>{setMsg(m);refreshAll()}}/>
  <SelfieCaptureModal
   open={!!selfiePrompt}
   title={selfiePrompt==='OUT'?'Selfie Verification · Punch Out':'Selfie Verification · Punch In'}
   subtitle={requireSelfie?`${site?.name||'Your site'} requires live selfie verification before recording a punch.`:'Capture an optional verification photo for this punch.'}
   confirmLabel={selfiePrompt==='OUT'?'Confirm & Punch Out':'Confirm & Punch In'}
   onClose={()=>setSelfiePrompt(null)}
   onCapture={dataUrl=>{const dir=selfiePrompt||'IN';setSelfiePrompt(null);void executePunch(dir,dataUrl)}}
  />
  <QrScanPunchModal
   open={qrOpen}
   onClose={()=>setQrOpen(false)}
   onPunched={async()=>{await Promise.all([t.reload(),days.reload(),rosters.reload()])}}
  />
 </>;
}
