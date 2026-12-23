import {Play,RefreshCw,Save,SlidersHorizontal,Wand2} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {notifyToast} from '../components/Toast';
import {DataGrid,ErrorState,Panel,Pill,useData} from '../components/ui';
import {dateTime} from '../lib/time';

type AutoMatch={
  employeeId:string;employeeNumber:string;displayName:string;shiftDate:string;
  firstPunchAt:string;matchedShiftCode:string;matchedShiftName:string;shiftWindow:string;deltaMinutes:number;
};
type AutoPreview={eligibleShifts:number;unrosteredDaysScanned:number;matches:AutoMatch[]};
type OtPolicy={requirePreApproval:boolean;dailyCapMinutes:number;monthlyCapMinutes:number;defaultMultiplier:number;updatedAt:string|null};

export function AutoShiftDetectionPanel({canManage}:{canManage:boolean}){
  const today=new Date().toISOString().slice(0,10);
  const weekAgo=new Date(Date.now()-6*86400000).toISOString().slice(0,10);
  const [from,setFrom]=useState(weekAgo);
  const [to,setTo]=useState(today);
  const [preview,setPreview]=useState<AutoPreview|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  async function runPreview(){
    setBusy(true);setErr('');
    try{
      const res=await api<AutoPreview>('/shifts/auto-detect/preview',{method:'POST',body:JSON.stringify({from,to})});
      setPreview(res);
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function runApply(){
    setBusy(true);setErr('');
    try{
      const res=await api<{assigned:number}>('/shifts/auto-detect/apply',{method:'POST',body:JSON.stringify({from,to})});
      notifyToast(`Auto-assigned ${res.assigned} shift roster${res.assigned===1?'':'s'} from punches.`,'ok');
      await runPreview();
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  return <Panel
    title="Auto-shift detection (unrostered rotating punches)"
    sub="Scans employee IN punches that have no pre-assigned daily roster and matches each punch to the closest active shift template within its configured detection window."
    actions={<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
      <input type="date" value={from} onChange={e=>setFrom(e.target.value)} aria-label="From date" style={{width:142}}/>
      <input type="date" value={to} onChange={e=>setTo(e.target.value)} aria-label="To date" style={{width:142}}/>
      <button type="button" className="button sm" disabled={busy} onClick={()=>void runPreview()}><RefreshCw size={13}/>Scan Punches</button>
      {canManage&&<button type="button" className="button primary sm" disabled={busy||!preview||!preview.matches.length} onClick={()=>void runApply()}><Play size={13}/>Assign {preview?.matches.length||0} Matched</button>}
    </div>}
  >
    <div className="panel-body" style={{paddingBottom:preview?8:14}}>
      {err&&<div className="alert error">{err}</div>}
      {preview&&<div className="alert">
        <Wand2 size={15}/>
        <span>Scanned <strong className="mono">{preview.unrosteredDaysScanned}</strong> unrostered employee punch day(s) against <strong className="mono">{preview.eligibleShifts}</strong> auto-detect shift master(s) · <strong className="mono">{preview.matches.length}</strong> matched.</span>
      </div>}
    </div>
    <DataGrid
      label="Auto-shift detection matches"
      rows={preview?.matches||[]}
      rowKey={r=>`${r.employeeId}-${r.shiftDate}`}
      empty="Select a date range and click Scan Punches to preview automatic shift matches for unrostered staff."
      columns={[
        {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
        {id:'date',label:'Date',render:r=><span className="mono">{r.shiftDate}</span>},
        {id:'punch',label:'First IN Punch',render:r=><span className="mono">{dateTime(r.firstPunchAt)}</span>},
        {id:'shift',label:'Matched Shift',render:r=><div><Pill tone="ok">{r.matchedShiftCode}</Pill> <span style={{marginLeft:6}}>{r.matchedShiftName}</span> <small className="mono muted">({r.shiftWindow})</small></div>},
        {id:'delta',label:'Offset',render:r=><span className="mono">±{r.deltaMinutes} min</span>},
      ]}
    />
  </Panel>;
}

export function OvertimePolicyPanel({canManage}:{canManage:boolean}){
  const data=useData(()=>api<OtPolicy>('/overtime/policy'),[]);
  const [loadedPolicy,setLoadedPolicy]=useState<OtPolicy|null>(null);
  const [dailyCap,setDailyCap]=useState(240);
  const [monthlyCap,setMonthlyCap]=useState(3000);
  const [mult,setMult]=useState(1.5);
  const [saving,setSaving]=useState(false);

  useEffect(()=>{
    if(!data.data)return;
    setDailyCap(data.data.dailyCapMinutes);
    setMonthlyCap(data.data.monthlyCapMinutes);
    setMult(data.data.defaultMultiplier);
    setLoadedPolicy(data.data);
  },[data.data]);

  const ready=!!loadedPolicy&&loadedPolicy===data.data&&!data.loading&&!data.error;
  async function save(){
    if(!canManage||!ready||!loadedPolicy)return;
    setSaving(true);
    try{
      await api('/overtime/policy',{method:'PUT',body:JSON.stringify({
        requirePreApproval:loadedPolicy.requirePreApproval,dailyCapMinutes:dailyCap,monthlyCapMinutes:monthlyCap,defaultMultiplier:mult
      })});
      notifyToast('Overtime policy saved.','ok');
      await data.reload();
    }catch(e){notifyToast((e as Error).message,'bad')}finally{setSaving(false)}
  }

  return <Panel
    title="Overtime limits & pay rate"
    sub="Hard daily and monthly overtime ceilings enforced automatically whenever employees or managers submit overtime claims."
    actions={canManage?<button type="button" className="button primary sm" disabled={saving||!ready} onClick={()=>void save()}><Save size={13}/>{saving?'Saving…':'Save Policy'}</button>:<Pill tone="info"><SlidersHorizontal size={12}/> Read-only</Pill>}
  >
    {data.error&&<ErrorState error={data.error} retry={()=>void data.reload()}/>}
    <div className="panel-body">
      <p className="muted">Overtime requests require a separate reviewer before payroll. Advance authorization before the work begins is not tracked.</p>
      {!loadedPolicy&&data.loading&&<p role="status">Loading overtime policy…</p>}
      {loadedPolicy&&<div className="sub-grid-2" style={{gap:14}}>
        <label>Daily overtime cap (minutes)
          <input type="number" min="30" max="720" step="15" disabled={!canManage||!ready||saving} value={dailyCap} onChange={e=>setDailyCap(Number(e.target.value))}/>
          <small className="muted">{(dailyCap/60).toFixed(1)} hrs max per day</small>
        </label>
        <label>Monthly overtime cap (minutes)
          <input type="number" min="60" max="12000" step="30" disabled={!canManage||!ready||saving} value={monthlyCap} onChange={e=>setMonthlyCap(Number(e.target.value))}/>
          <small className="muted">{(monthlyCap/60).toFixed(1)} hrs max per calendar month</small>
        </label>
        <label>Default OT pay multiplier
          <input type="number" min="1" max="3" step="0.25" disabled={!canManage||!ready||saving} value={mult} onChange={e=>setMult(Number(e.target.value))}/>
          <small className="muted">Confirm the multiplier with your payroll policy.</small>
        </label>
      </div>}
    </div>
  </Panel>;
}
