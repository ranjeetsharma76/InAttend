import {AlertTriangle,ArrowRight,CalendarRange,CheckCircle2} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../../api';
import {notifyToast} from '../../components/Toast';
import {Dialog,Pill} from '../../components/ui';
import {fullDate,ymd} from '../../lib/time';
import {newIdempotencyKey} from './deviceId';
import {EmployeePaginatedPicker} from './EmployeePaginatedPicker';

type ShiftOption={id:string;code:string;name:string;start_time:string;end_time:string;overnight?:number};
type FilterOpt={id:string;name:string};

type PreviewResult={
  canCommit:boolean;
  effectiveFrom:string;
  horizonEndDate:string;
  targetShift:{id:string;code:string;name:string;startTime:string;endTime:string};
  weeklyOffDays:number[]|null;
  affectedCount:number;
  sealedConflicts:string[];
  employeesWithLeaveInWindow:number;
  sampleEmployees:{id:string;employeeNumber:string;displayName:string;siteName:string}[];
};

const WEEKDAYS=[
  {dow:0,label:'Sun'},
  {dow:1,label:'Mon'},
  {dow:2,label:'Tue'},
  {dow:3,label:'Wed'},
  {dow:4,label:'Thu'},
  {dow:5,label:'Fri'},
  {dow:6,label:'Sat'},
];

export function BulkShiftChangeModal({
  open,
  masters,
  sites,
  departments,
  onClose,
  onCommitted,
}:{
  open:boolean;
  masters:ShiftOption[];
  sites:FilterOpt[];
  departments:FilterOpt[];
  onClose:()=>void;
  onCommitted:()=>Promise<void>|void;
}){
  const [effectiveFrom,setEffectiveFrom]=useState(()=>ymd(new Date()));
  const [targetShiftId,setTargetShiftId]=useState('');
  const [siteId,setSiteId]=useState('');
  const [departmentId,setDepartmentId]=useState('');
  const [employeeIds,setEmployeeIds]=useState<string[]>([]);
  const [overrideWeeklyOff,setOverrideWeeklyOff]=useState(false);
  const [weeklyOffDays,setWeeklyOffDays]=useState<number[]>([0,6]);
  const [horizonDays,setHorizonDays]=useState(30);
  const [reason,setReason]=useState('');
  const [preview,setPreview]=useState<PreviewResult|null>(null);
  const [commitKey,setCommitKey]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  useEffect(()=>{
    if(!open)return;
    setEffectiveFrom(ymd(new Date()));
    setTargetShiftId(masters[0]?.id||'');
    setPreview(null);
    setCommitKey('');
    setErr('');
  },[open,masters]);

  function resetPreview(){
    setPreview(null);
    setCommitKey('');
    setErr('');
  }

  function toggleEmp(id:string){
    setEmployeeIds(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
    resetPreview();
  }

  function toggleDow(dow:number){
    setWeeklyOffDays(prev=>prev.includes(dow)?prev.filter(d=>d!==dow):[...prev,dow].sort());
    resetPreview();
  }

  const payload=()=>({
    effectiveFrom,
    targetShiftId,
    weeklyOffDays:overrideWeeklyOff?weeklyOffDays:null,
    siteId:siteId||null,
    departmentId:departmentId||null,
    employeeIds,
    horizonDays,
    reason:reason.trim(),
  });

  async function runPreview(){
    if(busy)return;
    setBusy(true);setErr('');
    try{
      const res=await api<PreviewResult>('/rosters/bulk-shift-change/preview',{
        method:'POST',
        body:JSON.stringify(payload()),
      });
      setPreview(res);
      setCommitKey(newIdempotencyKey('bulk-shift'));
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function runCommit(){
    if(busy||!preview?.canCommit)return;
    setBusy(true);setErr('');
    const key=commitKey||newIdempotencyKey('bulk-shift');
    try{
      const res=await api<{batchId:string;affectedCount:number;rostersUpdated:number}>('/rosters/bulk-shift-change/commit',{
        method:'POST',
        headers:{'Idempotency-Key':key},
        body:JSON.stringify(payload()),
      });
      notifyToast(`Bulk shift updated for ${res.affectedCount} employee(s) (${res.rostersUpdated} future slots).`,'ok');
      await onCommitted();
      onClose();
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  const hasTarget=Boolean(siteId||departmentId||employeeIds.length>0);

  return <Dialog
    open={open}
    onClose={onClose}
    title={preview?'Confirm bulk shift change':'Bulk shift change (Effective-dated)'}
    sub={preview?'Review impact summary before committing atomic effective-dated roster slices.':'Schedule future shift & weekly-off changes while keeping all historical attendance prior to the effective date intact.'}
    footer={<>
      {preview?(
        <>
          <button type="button" className="button" disabled={busy} onClick={()=>setPreview(null)}>Back to edit</button>
          <button type="button" className="button primary" disabled={busy||!preview.canCommit} onClick={()=>void runCommit()}>
            <CheckCircle2 size={14}/>{busy?'Committing…':`Commit for ${preview.affectedCount} employee(s)`}
          </button>
        </>
      ):(
        <>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="button" className="button primary" disabled={busy||!targetShiftId||!hasTarget||reason.trim().length<2} onClick={()=>void runPreview()}>
            {busy?'Previewing…':<>Preview impact <ArrowRight size={14}/></>}
          </button>
        </>
      )}
    </>}
  >
    {!preview?(
      <div>
        <div className="sub-grid-2">
          <label>Effective from (site today or future)
            <input type="date" min={ymd(new Date())} value={effectiveFrom} onChange={e=>{setEffectiveFrom(e.target.value);resetPreview()}} required/>
          </label>
          <label>Target active shift
            <select value={targetShiftId} onChange={e=>{setTargetShiftId(e.target.value);resetPreview()}} required>
              {!masters.length&&<option value="">No active shifts</option>}
              {masters.map(m=><option key={m.id} value={m.id}>{m.code} · {m.name} ({m.start_time}–{m.end_time}{m.overnight?' +1d':''})</option>)}
            </select>
          </label>
        </div>

        <div className="sub-grid-2" style={{marginTop:8}}>
          <label>Filter by site (optional)
            <select value={siteId} onChange={e=>{setSiteId(e.target.value);resetPreview()}}>
              <option value="">All accessible sites</option>
              {sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label>Filter by department (optional)
            <select value={departmentId} onChange={e=>{setDepartmentId(e.target.value);resetPreview()}}>
              <option value="">All departments</option>
              {departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        </div>

        <EmployeePaginatedPicker
          siteId={siteId}
          departmentId={departmentId}
          selectedIds={employeeIds}
          onToggle={toggleEmp}
          onClear={()=>{setEmployeeIds([]);resetPreview()}}
        />

        <div className="form-section" style={{marginTop:10}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}}>
            <label style={{display:'inline-flex',alignItems:'center',gap:6,margin:0,cursor:'pointer',fontSize:12,fontWeight:600}}>
              <input type="checkbox" checked={overrideWeeklyOff} onChange={e=>{setOverrideWeeklyOff(e.target.checked);resetPreview()}} style={{width:'auto',margin:0}}/>
              Override weekly off pattern
            </label>
            <label style={{margin:0,fontSize:12,display:'inline-flex',alignItems:'center',gap:6}}>
              Horizon (days)
              <input type="number" min={1} max={60} value={horizonDays} onChange={e=>{setHorizonDays(Math.max(1,Math.min(60,Number(e.target.value)||30)));resetPreview()}} style={{width:72}}/>
            </label>
          </div>
          {overrideWeeklyOff&&(
            <div className="inline-actions" style={{marginTop:8,flexWrap:'wrap'}}>
              {WEEKDAYS.map(w=>(
                <button key={w.dow} type="button" className={`button sm ${weeklyOffDays.includes(w.dow)?'primary':''}`} onClick={()=>toggleDow(w.dow)}>
                  {w.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <label style={{marginTop:10}}>Audit reason (required)
          <input value={reason} onChange={e=>{setReason(e.target.value);setErr('')}} maxLength={500} required placeholder="e.g. Plant A Q4 shift rotation effective next Monday"/>
        </label>
      </div>
    ):(
      <div style={{display:'grid',gap:12}}>
        {preview.sealedConflicts.length>0&&(
          <div className="alert error" role="alert">
            <AlertTriangle size={15}/> Sealed payroll conflict detected for period(s): <strong>{preview.sealedConflicts.join(', ')}</strong>. Cannot commit changes into a sealed period.
          </div>
        )}
        <div className="info-strip" style={{display:'grid',gap:6}}>
          <div><strong>Effective Window:</strong> <span className="mono">{fullDate(preview.effectiveFrom)} → {fullDate(preview.horizonEndDate)}</span></div>
          <div><strong>Target Shift:</strong> {preview.targetShift.code} · {preview.targetShift.name} (<span className="mono">{preview.targetShift.startTime}–{preview.targetShift.endTime}</span>)</div>
          <div><strong>Employees Affected:</strong> <Pill tone="info">{preview.affectedCount}</Pill> {preview.employeesWithLeaveInWindow>0&&<span className="muted">({preview.employeesWithLeaveInWindow} with approved leave days skipped automatically)</span>}</div>
        </div>
        {preview.sampleEmployees.length>0&&(
          <div style={{border:'1px solid var(--line)',borderRadius:8,padding:10}}>
            <div style={{fontSize:11,fontWeight:600,color:'var(--muted)',marginBottom:6,display:'flex',alignItems:'center',gap:6}}>
              <CalendarRange size={12}/>Sample impacted employees ({Math.min(preview.sampleEmployees.length,preview.affectedCount)} of {preview.affectedCount})
            </div>
            <div style={{display:'grid',gap:4,fontSize:12}}>
              {preview.sampleEmployees.map(s=>(
                <div key={s.id} style={{display:'flex',justifyContent:'space-between'}}>
                  <span><strong>{s.displayName}</strong> <span className="mono muted">({s.employeeNumber})</span></span>
                  <span className="muted">{s.siteName}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    )}
    {err&&<div className="alert error" role="alert" style={{marginTop:10}}>{err}</div>}
  </Dialog>;
}
