import {AlertTriangle,CalendarDays,CheckCircle2,Clock3,Eye,Search,Users} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {notifyToast} from '../components/Toast';
import {Dialog,ErrorState,Loading,Pill} from '../components/ui';
import {ymd} from '../lib/time';
import {REGULARIZATION_CATEGORIES,type RegularizationCategory} from './Regularization';

type BulkEmployee={
  id:string;
  employeeNumber:string;
  displayName:string;
  siteId:string|null;
  siteName:string|null;
  departmentId:string|null;
  departmentName:string|null;
  defaultShiftMasterId?:string|null;
};

type ShiftGroup={
  id:string;
  code:string;
  name:string;
  startTime:string;
  endTime:string;
  overnight?:number;
};

type BulkContext={
  roleScope:'admin'|'site_admin'|'manager';
  employees:BulkEmployee[];
  sites:{id:string;name:string;timeZone:string}[];
  departments:{id:string;name:string}[];
  shiftGroups:ShiftGroup[];
};

type AnomalyFilter='all'|'anomalies_only'|'missing_or_absent'|'late_or_early';

type BulkResult={
  batchId:string|null;
  targetEmployeesCount?:number;
  appliedCount:number;
  skippedCount:number;
  totalEmployeeDays:number;
  anomalyBreakdown?:{absent:number;missingPunch:number;late:number;earlyExit:number};
  appliedSample:{date:string;employeeId:string;employeeName:string;detail:string}[];
  skipped:{date:string;employeeId?:string;employeeName?:string;reason:string}[];
};

function hhmmDiffLabel(from:string,to:string){
  const [fh,fm]=from.split(':').map(Number);
  const [th,tm]=to.split(':').map(Number);
  const mins=(th*60+tm)-(fh*60+fm);
  if(!Number.isFinite(mins)||mins<=0)return 'Invalid range';
  const h=Math.floor(mins/60),m=mins%60;
  return m?`${h}h ${m}m`:`${h}h`;
}

export function BulkRegularizationModal({
  open,
  onClose,
  onApplied,
  defaultDate,
}:{
  open:boolean;
  onClose:()=>void;
  onApplied?:()=>void|Promise<void>;
  defaultDate?:string;
}){
  const [ctx,setCtx]=useState<BulkContext|null>(null);
  const [loading,setLoading]=useState(false);
  const [ctxErr,setCtxErr]=useState('');

  const [durationType,setDurationType]=useState<'full_day'|'partial_hours'>('partial_hours');
  const [fromDate,setFromDate]=useState('');
  const [toDate,setToDate]=useState('');
  const [hoursMode,setHoursMode]=useState<'time_window'|'credit_hours'>('time_window');
  const [inTime,setInTime]=useState('15:00');
  const [outTime,setOutTime]=useState('18:00');
  const [creditHours,setCreditHours]=useState('2');
  const [skipWeekOffAndHolidays,setSkipWeekOffAndHolidays]=useState(true);

  const [targetScope,setTargetScope]=useState<'all'|'department'|'shift_group'|'site'|'selected'>('all');
  const [siteId,setSiteId]=useState('');
  const [departmentId,setDepartmentId]=useState('');
  const [shiftMasterId,setShiftMasterId]=useState('');
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [empSearch,setEmpSearch]=useState('');
  const [anomalyFilter,setAnomalyFilter]=useState<AnomalyFilter>('all');

  const [category,setCategory]=useState<RegularizationCategory>('early_leave');
  const [locationNote,setLocationNote]=useState('');
  const [reason,setReason]=useState('');

  const [previewBusy,setPreviewBusy]=useState(false);
  const [preview,setPreview]=useState<BulkResult|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [result,setResult]=useState<BulkResult|null>(null);

  useEffect(()=>{
    if(!open)return;
    const today=defaultDate||ymd(new Date());
    setFromDate(today);
    setToDate(today);
    setDurationType('partial_hours');
    setHoursMode('time_window');
    setInTime('15:00');
    setOutTime('18:00');
    setCreditHours('2');
    setSkipWeekOffAndHolidays(true);
    setTargetScope('all');
    setSiteId('');
    setDepartmentId('');
    setShiftMasterId('');
    setSelectedIds([]);
    setEmpSearch('');
    setAnomalyFilter('all');
    setCategory('early_leave');
    setLocationNote('');
    setReason('');
    setPreview(null);
    setErr('');
    setResult(null);

    let alive=true;
    setLoading(true);
    setCtxErr('');
    api<BulkContext>('/regularizations/bulk-context')
      .then(res=>{
        if(!alive)return;
        setCtx(res);
        if(res.sites[0])setSiteId(res.sites[0].id);
        if(res.departments[0])setDepartmentId(res.departments[0].id);
        if(res.shiftGroups?.[0])setShiftMasterId(res.shiftGroups[0].id);
      })
      .catch(ex=>{
        if(alive)setCtxErr((ex as Error).message);
      })
      .finally(()=>{
        if(alive)setLoading(false);
      });
    return ()=>{alive=false};
  },[open,defaultDate]);

  function switchDuration(next:'full_day'|'partial_hours'){
    setDurationType(next);
    setErr('');
    setPreview(null);
    if(next==='full_day'){
      setInTime('09:00');
      setOutTime('18:00');
      if(category==='early_leave')setCategory('strike_bandh');
    }else{
      setInTime('15:00');
      setOutTime('18:00');
      if(category==='strike_bandh'||category==='forgot_punch')setCategory('early_leave');
    }
  }

  const filteredPickList=useMemo(()=>{
    const list=ctx?.employees||[];
    const q=empSearch.trim().toLowerCase();
    if(!q)return list;
    return list.filter(e=>`${e.displayName} ${e.employeeNumber} ${e.siteName||''} ${e.departmentName||''}`.toLowerCase().includes(q));
  },[ctx?.employees,empSearch]);

  const targetCount=useMemo(()=>{
    const emps=ctx?.employees||[];
    if(targetScope==='all')return emps.length;
    if(targetScope==='site')return emps.filter(e=>e.siteId===siteId).length;
    if(targetScope==='department')return emps.filter(e=>e.departmentId===departmentId).length;
    if(targetScope==='shift_group')return emps.filter(e=>e.defaultShiftMasterId===shiftMasterId).length||emps.length;
    return selectedIds.length;
  },[ctx?.employees,targetScope,siteId,departmentId,shiftMasterId,selectedIds]);

  const dayCount=useMemo(()=>{
    if(!fromDate)return 0;
    const end=toDate||fromDate;
    if(end<fromDate)return 0;
    return Math.round((Date.parse(`${end}T00:00:00Z`)-Date.parse(`${fromDate}T00:00:00Z`))/86400000)+1;
  },[fromDate,toDate]);

  function buildPayload(){
    return {
      targetScope,
      siteId:targetScope==='site'?siteId:undefined,
      departmentId:targetScope==='department'?departmentId:undefined,
      shiftMasterId:targetScope==='shift_group'?shiftMasterId:undefined,
      employeeIds:targetScope==='selected'?selectedIds:undefined,
      anomalyFilter,
      durationType,
      fromDate,
      toDate:toDate||fromDate,
      hoursMode,
      inTime,
      outTime,
      creditHours:Number(creditHours||2),
      skipWeekOffAndHolidays,
      category,
      locationNote:locationNote.trim(),
      reason:reason.trim()||'Bulk regularization preview',
    };
  }

  async function runPreview(){
    setErr('');
    setPreviewBusy(true);
    try{
      const out=await api<BulkResult>('/regularizations/bulk-preview',{
        method:'POST',
        body:JSON.stringify(buildPayload()),
      });
      setPreview(out);
    }catch(ex){
      setErr((ex as Error).message);
    }finally{
      setPreviewBusy(false);
    }
  }

  async function submitBulk(e:FormEvent){
    e.preventDefault();
    setErr('');
    setResult(null);
    setBusy(true);
    try{
      const out=await api<BulkResult>('/regularizations/bulk-apply',{
        method:'POST',
        body:JSON.stringify(buildPayload()),
      });
      setResult(out);
      setPreview(null);
      notifyToast(
        `Bulk regularization applied to ${out.appliedCount} employee-day(s)${out.skippedCount?` (${out.skippedCount} skipped)`:''}.`,
        out.appliedCount>0?'ok':'info'
      );
      await onApplied?.();
    }catch(ex){
      setErr((ex as Error).message);
    }finally{
      setBusy(false);
    }
  }

  const scopeLabel=ctx?.roleScope==='admin'
    ?'All active employees across the organization'
    :ctx?.roleScope==='site_admin'
      ?'Employees in your authorized site(s)'
      :'Direct & extended reporting team';

  return <Dialog
    wide
    open={open}
    onClose={onClose}
    title="Bulk Attendance Regularization"
    sub="Rectify attendance anomalies or regularize full days / partial hours across entire departments, shift groups, sites, or custom employee groups over a date range."
    footer={
      <>
        <button type="button" className="button" onClick={onClose}>{result?'Done':'Cancel'}</button>
        {ctx&&(
          <>
            <button
              type="button"
              className="button"
              disabled={previewBusy||busy||loading||(targetScope!=='shift_group'&&targetCount===0)||dayCount===0||dayCount>14}
              onClick={()=>void runPreview()}
            >
              <Eye size={14}/>{previewBusy?'Scanning…':'Preview Anomalies'}
            </button>
            <button
              type="submit"
              form="bulk-reg-form"
              className="button primary"
              disabled={busy||loading||(targetScope!=='shift_group'&&targetCount===0)||dayCount===0||dayCount>14||reason.trim().length<3}
            >
              <CheckCircle2 size={14}/>
              {busy?'Applying…':`Apply (${dayCount}d)`}
            </button>
          </>
        )}
      </>
    }
  >
    {loading?<Loading rows={4}/>:ctxErr?<ErrorState error={ctxErr}/>:ctx&&(
      <form id="bulk-reg-form" onSubmit={e=>void submitBulk(e)} className="stack" style={{gap:14}}>
        {err&&<div className="alert error" role="alert">{err}</div>}

        {preview&&(
          <div className="info-strip" role="status" style={{display:'grid',gap:6}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:8}}>
              <span>
                <strong>Dry-Run Scan:</strong> <strong>{preview.appliedCount}</strong> employee-day(s) eligible to regularize
                {preview.skippedCount>0&&<> · <strong>{preview.skippedCount}</strong> skipped</>}
              </span>
              <span className="mono" style={{fontSize:11.5}}>
                {preview.targetEmployeesCount??targetCount} employee(s) × {dayCount} day(s)
              </span>
            </div>
            {preview.anomalyBreakdown&&(
              <div style={{display:'flex',flexWrap:'wrap',gap:10,fontSize:12}}>
                <span style={{display:'inline-flex',alignItems:'center',gap:4}}><AlertTriangle size={12}/>Anomalies found:</span>
                <strong>Absent: {preview.anomalyBreakdown.absent}</strong>
                <strong>Missing Punch: {preview.anomalyBreakdown.missingPunch}</strong>
                <strong>Late: {preview.anomalyBreakdown.late}</strong>
                <strong>Early Exit: {preview.anomalyBreakdown.earlyExit}</strong>
              </div>
            )}
          </div>
        )}

        {result&&(
          <div className="alert" role="status" style={{display:'grid',gap:6}}>
            <div>
              <strong>Bulk Regularization Completed:</strong> Applied to <strong>{result.appliedCount}</strong> employee-day(s)
              {result.skippedCount>0&&<> · <strong>{result.skippedCount}</strong> skipped</>}.
            </div>
            {result.skipped.length>0&&(
              <details style={{fontSize:12}}>
                <summary style={{cursor:'pointer',fontWeight:600}}>View skipped reasons ({result.skipped.length}{result.skippedCount>result.skipped.length?'+':''})</summary>
                <ul style={{margin:'6px 0 0',paddingLeft:18}}>
                  {result.skipped.map((s,idx)=>(
                    <li key={`${s.date}-${s.employeeId||idx}`}>
                      <span className="mono">{s.date}</span> · {s.employeeName||'Employee'} — {s.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {/* 1. Duration Mode & Date Range */}
        <div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8,gap:8,flexWrap:'wrap'}}>
            <strong style={{fontSize:12.5}}>1. Duration &amp; Date Range</strong>
            <Pill tone="info">{targetScope==='shift_group'?'Shift Roster':`${targetCount} employee${targetCount===1?'':'s'}`} · {dayCount} day{dayCount===1?'':'s'}</Pill>
          </div>
          <div className="sub-pills" role="tablist" aria-label="Bulk regularization duration">
            <button
              type="button"
              role="tab"
              aria-selected={durationType==='partial_hours'}
              className={`sub-pill ${durationType==='partial_hours'?'active':''}`}
              onClick={()=>switchDuration('partial_hours')}
            >
              <Clock3 size={13}/>Few Hours (Early Leave / Event / Strike)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={durationType==='full_day'}
              className={`sub-pill ${durationType==='full_day'?'active':''}`}
              onClick={()=>switchDuration('full_day')}
            >
              <CalendarDays size={13}/>Full Day (Single Date or Range)
            </button>
          </div>

          <div className="sub-grid-2" style={{marginBottom:10}}>
            <label style={{marginBottom:0}}>From date
              <input type="date" required max={ymd(new Date())} value={fromDate} onChange={e=>{setFromDate(e.target.value);if(e.target.value>toDate)setToDate(e.target.value);setPreview(null)}}/>
            </label>
            <label style={{marginBottom:0}}>To date (max 14 days)
              <input type="date" required min={fromDate} max={ymd(new Date())} value={toDate} onChange={e=>{setToDate(e.target.value);setPreview(null)}}/>
            </label>
          </div>

          {durationType==='full_day'?(
            <div className="stack" style={{gap:10}}>
              <div className="sub-grid-2">
                <label style={{marginBottom:0}}>Shift Clock IN (site local time)
                  <input type="time" required value={inTime} onChange={e=>setInTime(e.target.value)}/>
                </label>
                <label style={{marginBottom:0}}>Shift Clock OUT (site local time)
                  <input type="time" required value={outTime} onChange={e=>setOutTime(e.target.value)}/>
                </label>
              </div>
            </div>
          ):(
            <div className="stack" style={{gap:10}}>
              <div>
                <div style={{fontSize:12,fontWeight:600,color:'var(--text-2)',marginBottom:6}}>How to apply partial hours</div>
                <div className="offb-seg-choices" role="radiogroup" aria-label="Hours application method">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={hoursMode==='time_window'}
                    className={hoursMode==='time_window'?'is-active':''}
                    onClick={()=>setHoursMode('time_window')}
                  >
                    Time Window
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={hoursMode==='credit_hours'}
                    className={hoursMode==='credit_hours'?'is-active':''}
                    onClick={()=>setHoursMode('credit_hours')}
                  >
                    Credit +Hours
                  </button>
                </div>
              </div>

              {hoursMode==='time_window'?(
                <>
                  <div className="sub-grid-2">
                    <label style={{marginBottom:0}}>Window From (IN / Resume)
                      <input type="time" required value={inTime} onChange={e=>setInTime(e.target.value)}/>
                    </label>
                    <label style={{marginBottom:0}}>Window To (OUT · {hhmmDiffLabel(inTime,outTime)})
                      <input type="time" required value={outTime} onChange={e=>setOutTime(e.target.value)}/>
                    </label>
                  </div>
                  <div style={{display:'flex',flexWrap:'wrap',gap:6,alignItems:'center'}}>
                    <span className="muted" style={{fontSize:11.5}}>Quick presets:</span>
                    {[
                      ['Early Leave 15:00–18:00','15:00','18:00','early_leave'],
                      ['Strike / Rain 09:00–12:00','09:00','12:00','strike_bandh'],
                      ['Town Hall 14:00–17:00','14:00','17:00','company_event'],
                      ['Half Day 09:00–13:30','09:00','13:30','company_event'],
                    ].map(([lbl,s,e,cat])=>(
                      <button
                        key={lbl}
                        type="button"
                        className="button sm"
                        onClick={()=>{setInTime(s);setOutTime(e);setCategory(cat as RegularizationCategory)}}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </>
              ):(
                <div className="stack" style={{gap:8}}>
                  <label style={{marginBottom:0}}>Hours to credit per employee-day (0.5h – 8h)
                    <input type="number" min={0.5} max={8} step={0.5} required value={creditHours} onChange={e=>setCreditHours(e.target.value)}/>
                  </label>
                  <div style={{display:'flex',flexWrap:'wrap',gap:6,alignItems:'center'}}>
                    <span className="muted" style={{fontSize:11.5}}>Quick duration:</span>
                    {['1','1.5','2','3','4'].map(h=>(
                      <button
                        key={h}
                        type="button"
                        className={`button sm${creditHours===h?' primary':''}`}
                        onClick={()=>setCreditHours(h)}
                      >
                        +{h}h
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <label className="chk-inline" style={{marginTop:10,marginBottom:0}}>
            <input type="checkbox" checked={skipWeekOffAndHolidays} onChange={e=>{setSkipWeekOffAndHolidays(e.target.checked);setPreview(null)}}/>
            Skip weekly offs &amp; company holidays automatically
          </label>
        </div>

        {/* 2. Target Scope (Department, Shift Group, Site, Custom Group) & Anomaly Filter */}
        <div style={{borderTop:'1px solid var(--line)',paddingTop:12}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8,gap:8,flexWrap:'wrap'}}>
            <strong style={{fontSize:12.5,display:'inline-flex',alignItems:'center',gap:6}}>
              <Users size={14}/>2. Target Group &amp; Anomaly Filter
            </strong>
            <small className="muted">{scopeLabel}</small>
          </div>
          <div className="offb-seg-choices" role="radiogroup" aria-label="Target employee scope" style={{marginBottom:10,flexWrap:'wrap'}}>
            {([
              ['all',`All (${ctx.employees.length})`],
              ...(ctx.departments.length>0?[['department','Department'] as const]:[]),
              ...((ctx.shiftGroups?.length||0)>0?[['shift_group','Shift Group'] as const]:[]),
              ...(ctx.sites.length>0?[['site','Site'] as const]:[]),
              ['selected','Custom Group'],
            ] as const).map(([id,lbl])=>(
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={targetScope===id}
                className={targetScope===id?'is-active':''}
                onClick={()=>{setTargetScope(id);setPreview(null)}}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="sub-grid-2" style={{marginBottom:targetScope==='selected'?10:0}}>
            {targetScope==='department'?(
              <label style={{marginBottom:0}}>Select department
                <select value={departmentId} onChange={e=>{setDepartmentId(e.target.value);setPreview(null)}} required>
                  {ctx.departments.map(d=>(
                    <option key={d.id} value={d.id}>{d.name} ({ctx.employees.filter(e=>e.departmentId===d.id).length})</option>
                  ))}
                </select>
              </label>
            ):targetScope==='shift_group'?(
              <label style={{marginBottom:0}}>Select shift group
                <select value={shiftMasterId} onChange={e=>{setShiftMasterId(e.target.value);setPreview(null)}} required>
                  {(ctx.shiftGroups||[]).map(sg=>(
                    <option key={sg.id} value={sg.id}>{sg.name} ({sg.code} · {sg.startTime}–{sg.endTime})</option>
                  ))}
                </select>
              </label>
            ):targetScope==='site'?(
              <label style={{marginBottom:0}}>Select site
                <select value={siteId} onChange={e=>{setSiteId(e.target.value);setPreview(null)}} required>
                  {ctx.sites.map(s=>(
                    <option key={s.id} value={s.id}>{s.name} ({ctx.employees.filter(e=>e.siteId===s.id).length})</option>
                  ))}
                </select>
              </label>
            ):<div style={{fontSize:12,color:'var(--muted)',alignSelf:'center'}}>
              {targetScope==='all'?`Targeting all ${ctx.employees.length} authorized employee(s).`:`${selectedIds.length} employee(s) selected in custom group.`}
            </div>}

            <label style={{marginBottom:0}}>Rectification filter
              <select value={anomalyFilter} onChange={e=>{setAnomalyFilter(e.target.value as AnomalyFilter);setPreview(null)}}>
                <option value="all">All employees in scope (Events / Strikes)</option>
                <option value="anomalies_only">Anomalies only (Absent, Missing Punch, Late, Early Exit)</option>
                <option value="missing_or_absent">Missing punch &amp; Absent days only</option>
                <option value="late_or_early">Late arrivals &amp; Early exits only</option>
              </select>
            </label>
          </div>

          {targetScope==='selected'&&(
            <div className="stack" style={{gap:8}}>
              <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                <div className="search" style={{flex:1,minWidth:200}}>
                  <Search size={14}/>
                  <input value={empSearch} onChange={e=>setEmpSearch(e.target.value)} placeholder="Search by name, code, site, or department…"/>
                </div>
                <button
                  type="button"
                  className="button sm"
                  onClick={()=>{
                    const visibleIds=filteredPickList.map(e=>e.id);
                    setSelectedIds(prev=>[...new Set([...prev,...visibleIds])]);
                    setPreview(null);
                  }}
                >
                  Select visible ({filteredPickList.length})
                </button>
                <button type="button" className="button sm ghost" onClick={()=>{setSelectedIds([]);setPreview(null)}} disabled={!selectedIds.length}>
                  Clear
                </button>
              </div>
              <div className="offb-checklist-box" style={{maxHeight:160,overflow:'auto'}}>
                {filteredPickList.map(emp=>{
                  const checked=selectedIds.includes(emp.id);
                  return (
                    <label key={emp.id} className="offb-check-item">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={()=>{setSelectedIds(prev=>checked?prev.filter(x=>x!==emp.id):[...prev,emp.id]);setPreview(null)}}
                      />
                      <span>
                        <strong>{emp.displayName}</strong> <span className="mono muted">({emp.employeeNumber})</span>
                        {(emp.departmentName||emp.siteName)&&<small className="muted"> · {[emp.departmentName,emp.siteName].filter(Boolean).join(' · ')}</small>}
                      </span>
                    </label>
                  );
                })}
                {!filteredPickList.length&&<small className="muted">No active employees match your search.</small>}
              </div>
            </div>
          )}
        </div>

        {/* 3. Reason Category & Audit Details */}
        <div style={{borderTop:'1px solid var(--line)',paddingTop:12}} className="stack">
          <div className="sub-grid-2">
            <label style={{marginBottom:0}}>Reason category
              <select value={category} onChange={e=>setCategory(e.target.value as RegularizationCategory)}>
                {REGULARIZATION_CATEGORIES.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
            <label style={{marginBottom:0}}>Event / Location note (optional)
              <input value={locationNote} onChange={e=>setLocationNote(e.target.value)} maxLength={200} placeholder="e.g. Pune Plant, Shift B, Metro Disruption"/>
            </label>
          </div>
          <label style={{marginBottom:0}}>Remarks / Audit justification
            <textarea
              rows={2}
              required
              minLength={3}
              maxLength={500}
              value={reason}
              onChange={e=>setReason(e.target.value)}
              placeholder="e.g. Rectified biometric sync delay for Shift A / Transport strike early dispersal"
            />
          </label>
        </div>
      </form>
    )}
  </Dialog>;
}
