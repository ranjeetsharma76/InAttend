import {useEffect,useState} from 'react';
import {api} from '../../api';
import {Dialog} from '../../components/ui';
import {EmployeeOptionSelect} from '../../components/EmployeeOptionSelect';

type LeaveType={id:string;code:string;name:string};
export function RequestOnBehalf({open,defaultDate,leaveOn,onDutyOn,onClose,onDone}:{open:boolean;defaultDate:string;leaveOn:boolean;onDutyOn:boolean;onClose:()=>void;onDone:()=>void}){
 const [kind,setKind]=useState<'leave'|'work_mode'|'regularization'>(leaveOn?'leave':onDutyOn?'work_mode':'regularization');
 const [employeeId,setEmployeeId]=useState(''),[leaveTypeId,setLeaveTypeId]=useState(''),[types,setTypes]=useState<LeaveType[]>([]);
 const [from,setFrom]=useState(defaultDate),[to,setTo]=useState(defaultDate),[mode,setMode]=useState<'WFH'|'OnDuty'>('WFH');
 const [punchTime,setPunchTime]=useState('09:00'),[outDate,setOutDate]=useState(defaultDate),[outTime,setOutTime]=useState('18:00');
 const [direction,setDirection]=useState<'IN'|'OUT'>('IN'),[requestMode,setRequestMode]=useState<'single'|'full_day'|'partial_hours'>('single');
 const [category,setCategory]=useState('forgot_punch');
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{if(!open)return;setError('');setReason('');setEmployeeId('');setFrom(defaultDate);setTo(defaultDate);setOutDate(defaultDate);setKind(leaveOn?'leave':onDutyOn?'work_mode':'regularization');
  const controller=new AbortController();api<{leaveTypes:LeaveType[]}>('/team/on-behalf/options',{signal:controller.signal}).then(x=>{setTypes(x.leaveTypes);setLeaveTypeId(x.leaveTypes[0]?.id||'')}).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message)});return()=>controller.abort();
 },[open,defaultDate,leaveOn,onDutyOn]);
 async function submit(){setBusy(true);setError('');try{const punch=kind==='regularization';const body=punch?{employeeId,date:from,time:punchTime,direction,requestMode,category,reason:reason.trim(),...(requestMode!=='single'?{outDate,outTime}:{})}:{kind,employeeId,from,to,reason:reason.trim(),...(kind==='leave'&&leaveTypeId?{leaveTypeId}:{}),...(kind==='work_mode'?{mode}:{})};await api(punch?'/team/regularizations/on-behalf':'/team/requests/on-behalf',{method:'POST',body:JSON.stringify(body)});window.dispatchEvent(new Event('inattend:approvals-changed'));onDone();onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <Dialog open={open} onClose={onClose} title="Request on behalf" sub="A different authorized reviewer must decide the request. Closed periods cannot be changed." footer={<><button type="button" className="button" onClick={onClose}>Cancel</button><button type="button" className="button primary" disabled={busy||!employeeId||!from||!to||reason.trim().length<3} onClick={()=>void submit()}>{busy?'Submitting…':'Submit request'}</button></>}>
  <div className="stack"><div><strong>Team member</strong><EmployeeOptionSelect name="onBehalfEmployee" value={employeeId} onChange={setEmployeeId}/></div>
   <label>Request category<select value={kind} onChange={e=>setKind(e.target.value as 'leave'|'work_mode'|'regularization')}>{leaveOn&&<option value="leave">Leave</option>}{onDutyOn&&<option value="work_mode">WFH / On-Duty</option>}<option value="regularization">Punch regularization</option></select></label>
   {kind==='leave'?<label>Leave type<select value={leaveTypeId} onChange={e=>setLeaveTypeId(e.target.value)}><option value="">Select leave type</option>{types.map(t=><option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}</select></label>:kind==='work_mode'?<label>Work mode<select value={mode} onChange={e=>setMode(e.target.value as 'WFH'|'OnDuty')}><option value="WFH">Work from home</option><option value="OnDuty">On-Duty</option></select></label>:<><label>Correction type<select value={requestMode} onChange={e=>setRequestMode(e.target.value as 'single'|'full_day'|'partial_hours')}><option value="single">Single punch</option><option value="full_day">Full day (IN and OUT)</option><option value="partial_hours">Partial hours (IN and OUT)</option></select></label><label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="forgot_punch">Forgot punch</option><option value="biometric_issue">Biometric issue</option><option value="shift_mismatch">Shift mismatch</option><option value="client_visit">Client visit</option><option value="official_travel">Official travel</option><option value="custom">Other</option></select></label></>}
   <div className="grid g-2"><label>{kind==='regularization'?'Punch date':'From date'}<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>{kind==='regularization'?<label>Site-local time<input type="time" value={punchTime} onChange={e=>setPunchTime(e.target.value)}/></label>:<label>To date<input type="date" min={from} value={to} onChange={e=>setTo(e.target.value)}/></label>}</div>
   {kind==='regularization'&&(requestMode==='single'?<label>Direction<select value={direction} onChange={e=>setDirection(e.target.value as 'IN'|'OUT')}><option value="IN">IN</option><option value="OUT">OUT</option></select></label>:<div className="grid g-2"><label>OUT date<input type="date" value={outDate} onChange={e=>setOutDate(e.target.value)}/></label><label>OUT site-local time<input type="time" value={outTime} onChange={e=>setOutTime(e.target.value)}/></label></div>)}
   <label>Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required/></label>{error&&<div className="alert error" role="alert">{error}</div>}
   {kind==='regularization'&&<small>Times use the employee’s assigned site and historical time zone. Requests always require independent approval.</small>}
  </div>
 </Dialog>;
}
