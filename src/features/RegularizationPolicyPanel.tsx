import {Archive,CheckCircle2,Clock3,Plus,RotateCcw,ShieldAlert,ShieldCheck,Sliders} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {notifyToast} from '../components/Toast';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,useData} from '../components/ui';
import {ymd} from '../lib/time';

export type RegularizationPolicyRow={
  id:string;
  name:string;
  effective_from:string;
  status:'Active'|'Archived';
  max_lookback_days:number;
  monthly_auto_approve_limit:number;
  missed_punch_enabled:number;
  missed_punch_window_days:number;
  missed_punch_auto_approve_max_minutes:number;
  missed_punch_auto_approve_monthly_cap:number;
  shift_mismatch_enabled:number;
  shift_mismatch_tolerance_minutes:number;
  shift_mismatch_auto_approve_max_minutes:number;
  shift_mismatch_allow_cross_shift:number;
  strike_forgiveness_enabled:number;
  strike_window_days:number;
  strike_max_daily_hours:number;
  strike_auto_approve_max_hours:number;
  strike_require_location_note:number;
  notes:string|null;
  created_at:string;
};

type PolicyResponse={
  policies:RegularizationPolicyRow[];
  monthStats:{
    totalRequests:number;
    autoApprovedCount:number;
    missedAutoCount:number;
    shiftMismatchAutoCount:number;
    strikeAutoCount:number;
  };
};

export function RegularizationPolicyPanel(){
  const data=useData(()=>api<PolicyResponse>('/regularization/policies'),[]);
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  // Form state
  const [name,setName]=useState('Standard Enterprise Regularization Policy');
  const [effectiveFrom,setEffectiveFrom]=useState(()=>ymd(new Date()));
  const [maxLookbackDays,setMaxLookbackDays]=useState('30');
  const [monthlyAutoApproveLimit,setMonthlyAutoApproveLimit]=useState('3');

  const [missedPunchEnabled,setMissedPunchEnabled]=useState(true);
  const [missedPunchWindowDays,setMissedPunchWindowDays]=useState('7');
  const [missedPunchAutoApproveMaxMinutes,setMissedPunchAutoApproveMaxMinutes]=useState('60');
  const [missedPunchAutoApproveMonthlyCap,setMissedPunchAutoApproveMonthlyCap]=useState('2');

  const [shiftMismatchEnabled,setShiftMismatchEnabled]=useState(true);
  const [shiftMismatchToleranceMinutes,setShiftMismatchToleranceMinutes]=useState('120');
  const [shiftMismatchAutoApproveMaxMinutes,setShiftMismatchAutoApproveMaxMinutes]=useState('45');
  const [shiftMismatchAllowCrossShift,setShiftMismatchAllowCrossShift]=useState(true);

  const [strikeForgivenessEnabled,setStrikeForgivenessEnabled]=useState(true);
  const [strikeWindowDays,setStrikeWindowDays]=useState('14');
  const [strikeMaxDailyHours,setStrikeMaxDailyHours]=useState('9');
  const [strikeAutoApproveMaxHours,setStrikeAutoApproveMaxHours]=useState('4');
  const [strikeRequireLocationNote,setStrikeRequireLocationNote]=useState(false);
  const [notes,setNotes]=useState('');

  function openNew(){
    setErr('');
    setName('Standard Enterprise Regularization Policy');
    setEffectiveFrom(ymd(new Date()));
    setMaxLookbackDays('30');
    setMonthlyAutoApproveLimit('3');
    setMissedPunchEnabled(true);
    setMissedPunchWindowDays('7');
    setMissedPunchAutoApproveMaxMinutes('60');
    setMissedPunchAutoApproveMonthlyCap('2');
    setShiftMismatchEnabled(true);
    setShiftMismatchToleranceMinutes('120');
    setShiftMismatchAutoApproveMaxMinutes('45');
    setShiftMismatchAllowCrossShift(true);
    setStrikeForgivenessEnabled(true);
    setStrikeWindowDays('14');
    setStrikeMaxDailyHours('9');
    setStrikeAutoApproveMaxHours('4');
    setStrikeRequireLocationNote(false);
    setNotes('');
    setOpen(true);
  }

  async function submitPolicy(e:FormEvent){
    e.preventDefault();
    setErr('');
    setBusy(true);
    try{
      await api('/regularization/policies',{
        method:'POST',
        body:JSON.stringify({
          name:name.trim(),
          effectiveFrom,
          maxLookbackDays:Number(maxLookbackDays),
          monthlyAutoApproveLimit:Number(monthlyAutoApproveLimit),
          missedPunchEnabled,
          missedPunchWindowDays:Number(missedPunchWindowDays),
          missedPunchAutoApproveMaxMinutes:Number(missedPunchAutoApproveMaxMinutes),
          missedPunchAutoApproveMonthlyCap:Number(missedPunchAutoApproveMonthlyCap),
          shiftMismatchEnabled,
          shiftMismatchToleranceMinutes:Number(shiftMismatchToleranceMinutes),
          shiftMismatchAutoApproveMaxMinutes:Number(shiftMismatchAutoApproveMaxMinutes),
          shiftMismatchAllowCrossShift,
          strikeForgivenessEnabled,
          strikeWindowDays:Number(strikeWindowDays),
          strikeMaxDailyHours:Number(strikeMaxDailyHours),
          strikeAutoApproveMaxHours:Number(strikeAutoApproveMaxHours),
          strikeRequireLocationNote,
          notes:notes.trim(),
        }),
      });
      setOpen(false);
      notifyToast('Enterprise regularization policy version saved.','ok');
      await data.reload();
    }catch(ex){
      setErr((ex as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function toggleStatus(row:RegularizationPolicyRow){
    const next=row.status==='Active'?'Archived':'Active';
    try{
      await api(`/regularization/policies/${row.id}/status`,{
        method:'POST',
        body:JSON.stringify({status:next}),
      });
      notifyToast(`Policy "${row.name}" marked ${next}.`,'ok');
      await data.reload();
    }catch(ex){
      notifyToast((ex as Error).message,'bad');
    }
  }

  const policies=data.data?.policies||[];
  const todayStr=ymd(new Date());
  const activePolicy=policies.find(p=>p.status==='Active'&&p.effective_from<=todayStr)||policies.find(p=>p.status==='Active')||null;
  const stats=data.data?.monthStats;

  return <div className="stack">
    <Kpis items={[
      {
        label:'Missed punch window',
        value:activePolicy?(activePolicy.missed_punch_enabled?`${activePolicy.missed_punch_window_days}d · ≤${activePolicy.missed_punch_auto_approve_max_minutes}m auto`:'Disabled'):'Unconfigured',
        sub:activePolicy?`${activePolicy.missed_punch_auto_approve_monthly_cap}/mo missed auto cap`:'All requests go to manager',
        tone:activePolicy?.missed_punch_enabled?'ok':'neutral',
        icon:Clock3,
      },
      {
        label:'Shift-mismatch tolerance',
        value:activePolicy?(activePolicy.shift_mismatch_enabled?`${activePolicy.shift_mismatch_tolerance_minutes}m · ≤${activePolicy.shift_mismatch_auto_approve_max_minutes}m auto`:'Disabled'):'Unconfigured',
        sub:activePolicy?.shift_mismatch_allow_cross_shift?'Cross-shift alignment allowed':'Assigned shift only',
        tone:activePolicy?.shift_mismatch_enabled?'info':'neutral',
        icon:Sliders,
      },
      {
        label:'Strike / Disruption',
        value:activePolicy?(activePolicy.strike_forgiveness_enabled?`${activePolicy.strike_window_days}d · ≤${activePolicy.strike_auto_approve_max_hours}h auto`:'Disabled'):'Unconfigured',
        sub:activePolicy?`Max ${activePolicy.strike_max_daily_hours}h/day cap`:'No disruption ceiling set',
        tone:activePolicy?.strike_forgiveness_enabled?'warn':'neutral',
        icon:ShieldAlert,
      },
      {
        label:'Monthly auto-approvals',
        value:stats?`${stats.autoApprovedCount}/${stats.totalRequests}`:'0',
        sub:activePolicy?`Quota ${activePolicy.monthly_auto_approve_limit}/employee/mo`:'Manual approval workflow',
        tone:'accent',
        icon:CheckCircle2,
      },
    ]}/>

    <Panel
      title="Enterprise regularization policy engine"
      sub="Configure effective-dated forgiveness windows, shift-mismatch tolerances, strike/disruption caps, and automatic approval thresholds."
      actions={<button type="button" className="button primary sm" onClick={openNew}><Plus size={14}/>Configure policy version</button>}
    >
      {data.loading?<Loading/>:data.error?<ErrorState error={data.error} retry={data.reload}/>:policies.length===0?(
        <div className="empty-state">
          <div className="empty-state-icon"><ShieldCheck size={18}/></div>
          <h3>No regularization policy configured</h3>
          <p>Define forgiveness windows and auto-approval thresholds for missed punches, shift mismatches, and strike/disruption events. Until configured, all requests require manual manager approval.</p>
          <button type="button" className="button primary sm" onClick={openNew}><Plus size={14}/>Configure policy version</button>
        </div>
      ):(
        <DataGrid
          label="Regularization policies"
          rows={policies}
          rowKey={p=>p.id}
          empty="No regularization policies found."
          columns={[
            {
              id:'name',
              label:'Policy & Effective Date',
              render:p=><>
                <strong>{p.name}</strong>
                <small className="mono">Effective {p.effective_from} · {p.max_lookback_days}d max lookback</small>
              </>,
            },
            {
              id:'missed',
              label:'Missed Punch Rule',
              render:p=>p.missed_punch_enabled
                ?<><span className="mono">{p.missed_punch_window_days}d window</span><small>Auto ≤{p.missed_punch_auto_approve_max_minutes}m ({p.missed_punch_auto_approve_monthly_cap}/mo)</small></>
                :<Pill tone="neutral">Disabled</Pill>,
            },
            {
              id:'mismatch',
              label:'Shift-Mismatch Rule',
              render:p=>p.shift_mismatch_enabled
                ?<><span className="mono">{p.shift_mismatch_tolerance_minutes}m tolerance</span><small>Auto ≤{p.shift_mismatch_auto_approve_max_minutes}m{p.shift_mismatch_allow_cross_shift?' · Cross-shift OK':''}</small></>
                :<Pill tone="neutral">Disabled</Pill>,
            },
            {
              id:'strike',
              label:'Strike / Disruption',
              render:p=>p.strike_forgiveness_enabled
                ?<><span className="mono">{p.strike_window_days}d · {p.strike_max_daily_hours}h max</span><small>Auto ≤{p.strike_auto_approve_max_hours}h{p.strike_require_location_note?' · Loc required':''}</small></>
                :<Pill tone="neutral">Disabled</Pill>,
            },
            {
              id:'quota',
              label:'Auto Quota',
              render:p=><strong className="mono">{p.monthly_auto_approve_limit}/mo</strong>,
            },
            {
              id:'status',
              label:'Status',
              render:p=><Pill tone={p.status==='Active'?'ok':'neutral'}>{p.status}</Pill>,
            },
            {
              id:'action',
              label:'',
              render:p=><button type="button" className="button sm" onClick={()=>void toggleStatus(p)}>
                {p.status==='Active'?<><Archive size={13}/>Archive</>:<><RotateCcw size={13}/>Activate</>}
              </button>,
            },
          ]}
        />
      )}
    </Panel>

    <Dialog
      wide
      open={open}
      onClose={()=>setOpen(false)}
      title="Configure Regularization Policy Version"
      sub="Rules apply from the chosen effective date onward and evaluate employee requests automatically upon submission."
      footer={<>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button type="submit" form="reg-policy-form" className="button primary" disabled={busy||!name.trim()}>
          {busy?'Saving…':'Save Policy Version'}
        </button>
      </>}
    >
      <form id="reg-policy-form" onSubmit={e=>void submitPolicy(e)} className="stack" style={{gap:14}}>
        {err&&<div className="alert error" role="alert">{err}</div>}

        <div className="form-section" style={{marginBottom:0}}>
          <h4>General Forgiveness &amp; Auto-Approval Quota</h4>
          <div className="sub-grid-2">
            <label style={{marginBottom:0}}>Policy name
              <input value={name} onChange={e=>setName(e.target.value)} required maxLength={120}/>
            </label>
            <label style={{marginBottom:0}}>Effective from
              <input type="date" value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)} required/>
            </label>
          </div>
          <div className="sub-grid-2" style={{marginTop:10}}>
            <label style={{marginBottom:0}}>Max lookback limit (days)
              <input type="number" min={1} max={365} value={maxLookbackDays} onChange={e=>setMaxLookbackDays(e.target.value)} required/>
            </label>
            <label style={{marginBottom:0}}>Total auto-approvals / employee / month
              <input type="number" min={0} max={31} value={monthlyAutoApproveLimit} onChange={e=>setMonthlyAutoApproveLimit(e.target.value)} required/>
            </label>
          </div>
        </div>

        <div className="form-section" style={{marginBottom:0}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <h4 style={{margin:0}}>1. Missed Punch Forgiveness &amp; Auto-Approval</h4>
            <label className="chk-inline" style={{marginBottom:0}}>
              <input type="checkbox" checked={missedPunchEnabled} onChange={e=>setMissedPunchEnabled(e.target.checked)}/>
              Enabled
            </label>
          </div>
          {missedPunchEnabled&&(
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10}}>
              <label style={{marginBottom:0}}>Forgiveness window (days)
                <input type="number" min={1} max={90} value={missedPunchWindowDays} onChange={e=>setMissedPunchWindowDays(e.target.value)} required/>
              </label>
              <label style={{marginBottom:0}}>Auto-approve variance (min)
                <input type="number" min={0} max={480} value={missedPunchAutoApproveMaxMinutes} onChange={e=>setMissedPunchAutoApproveMaxMinutes(e.target.value)} required/>
              </label>
              <label style={{marginBottom:0}}>Missed-punch monthly auto cap
                <input type="number" min={0} max={31} value={missedPunchAutoApproveMonthlyCap} onChange={e=>setMissedPunchAutoApproveMonthlyCap(e.target.value)} required/>
              </label>
            </div>
          )}
        </div>

        <div className="form-section" style={{marginBottom:0}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <h4 style={{margin:0}}>2. Shift-Mismatch Forgiveness &amp; Cross-Shift Alignment</h4>
            <label className="chk-inline" style={{marginBottom:0}}>
              <input type="checkbox" checked={shiftMismatchEnabled} onChange={e=>setShiftMismatchEnabled(e.target.checked)}/>
              Enabled
            </label>
          </div>
          {shiftMismatchEnabled&&(
            <>
              <div className="sub-grid-2">
                <label style={{marginBottom:0}}>Max shift-mismatch tolerance (minutes)
                  <input type="number" min={0} max={720} value={shiftMismatchToleranceMinutes} onChange={e=>setShiftMismatchToleranceMinutes(e.target.value)} required/>
                </label>
                <label style={{marginBottom:0}}>Auto-approve threshold (minutes)
                  <input type="number" min={0} max={480} value={shiftMismatchAutoApproveMaxMinutes} onChange={e=>setShiftMismatchAutoApproveMaxMinutes(e.target.value)} required/>
                </label>
              </div>
              <label className="chk-inline" style={{marginTop:8,marginBottom:0}}>
                <input type="checkbox" checked={shiftMismatchAllowCrossShift} onChange={e=>setShiftMismatchAllowCrossShift(e.target.checked)}/>
                Auto-approve when punches align cleanly with another active company shift master
              </label>
            </>
          )}
        </div>

        <div className="form-section" style={{marginBottom:0}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <h4 style={{margin:0}}>3. Strike / Disruption Forgiveness Window</h4>
            <label className="chk-inline" style={{marginBottom:0}}>
              <input type="checkbox" checked={strikeForgivenessEnabled} onChange={e=>setStrikeForgivenessEnabled(e.target.checked)}/>
              Enabled
            </label>
          </div>
          {strikeForgivenessEnabled&&(
            <>
              <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10}}>
                <label style={{marginBottom:0}}>Forgiveness window (days)
                  <input type="number" min={1} max={90} value={strikeWindowDays} onChange={e=>setStrikeWindowDays(e.target.value)} required/>
                </label>
                <label style={{marginBottom:0}}>Max daily forgiveness (hours)
                  <input type="number" min={0.5} max={24} step={0.5} value={strikeMaxDailyHours} onChange={e=>setStrikeMaxDailyHours(e.target.value)} required/>
                </label>
                <label style={{marginBottom:0}}>Auto-approve threshold (hours)
                  <input type="number" min={0} max={24} step={0.5} value={strikeAutoApproveMaxHours} onChange={e=>setStrikeAutoApproveMaxHours(e.target.value)} required/>
                </label>
              </div>
              <label className="chk-inline" style={{marginTop:8,marginBottom:0}}>
                <input type="checkbox" checked={strikeRequireLocationNote} onChange={e=>setStrikeRequireLocationNote(e.target.checked)}/>
                Require incident / transit disruption location note on employee submissions
              </label>
            </>
          )}
        </div>

        <label style={{marginBottom:0}}>Policy notes / HR circular reference (optional)
          <input value={notes} onChange={e=>setNotes(e.target.value)} maxLength={500} placeholder="e.g. FY26 Attendance & Regularization SOP v2.1"/>
        </label>
      </form>
    </Dialog>
  </div>;
}
