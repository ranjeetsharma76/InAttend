import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../../api';
import {Dialog} from '../../components/ui';

export type PunchMode='EVERY_PUNCH'|'FIRST_LAST'|'SINGLE_PUNCH';

export type AttendancePolicyRow={
  id:string;
  effective_from:string;
  max_overtime_minutes:number;
  punch_mode?:PunchMode;
  auto_break_minutes?:number;
  break_threshold_minutes?:number;
  geofence_max_accuracy_m?:number;
  row_version?:number;
  reason:string;
};

export function punchModeLabel(mode?:string){
  if(mode==='EVERY_PUNCH')return 'Every Punch (All IN/OUT pairs)';
  if(mode==='SINGLE_PUNCH')return 'Single Punch (Full shift)';
  return 'First-Last (In to Out)';
}

export function PolicySettingsFields({
  punchMode,
  autoBreakMinutes,
  breakThresholdMinutes,
  geofenceMaxAccuracyM,
  onChange,
}:{
  punchMode:PunchMode;
  autoBreakMinutes:number;
  breakThresholdMinutes:number;
  geofenceMaxAccuracyM:number;
  onChange:(patch:Partial<{punchMode:PunchMode;autoBreakMinutes:number;breakThresholdMinutes:number;geofenceMaxAccuracyM:number}>)=>void;
}){
  return <div className="form-section" style={{marginTop:10}}>
    <h4>Floor punch mode, break deduction &amp; GPS threshold</h4>
    <div className="sub-grid-2">
      <label>Punch evaluation mode
        <select value={punchMode} onChange={e=>onChange({punchMode:e.target.value as PunchMode})}>
          <option value="FIRST_LAST">First-Last (First IN to Last OUT)</option>
          <option value="EVERY_PUNCH">Every Punch (Sum paired IN/OUT intervals)</option>
          <option value="SINGLE_PUNCH">Single Punch (Auto-credit shift on check-in)</option>
        </select>
      </label>
      <label>Max GPS accuracy radius (meters)
        <input type="number" min={10} max={2000} value={geofenceMaxAccuracyM} onChange={e=>onChange({geofenceMaxAccuracyM:Math.max(10,Math.min(2000,Number(e.target.value)||100))})} required/>
      </label>
    </div>
    <div className="sub-grid-2">
      <label>Auto-break deduction (minutes)
        <input type="number" min={0} max={240} value={autoBreakMinutes} onChange={e=>onChange({autoBreakMinutes:Math.max(0,Math.min(240,Number(e.target.value)||0))})} required/>
      </label>
      <label>Break threshold (min worked minutes)
        <input type="number" min={60} max={720} value={breakThresholdMinutes} onChange={e=>onChange({breakThresholdMinutes:Math.max(60,Math.min(720,Number(e.target.value)||360))})} required/>
      </label>
    </div>
  </div>;
}

export function EditPolicyModal({
  policy,
  onClose,
  onSaved,
}:{
  policy:AttendancePolicyRow|null;
  onClose:()=>void;
  onSaved:()=>Promise<void>|void;
}){
  const [maxOt,setMaxOt]=useState(120);
  const [punchMode,setPunchMode]=useState<PunchMode>('FIRST_LAST');
  const [autoBreak,setAutoBreak]=useState(0);
  const [breakThreshold,setBreakThreshold]=useState(360);
  const [maxAcc,setMaxAcc]=useState(100);
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  useEffect(()=>{
    if(!policy)return;
    setMaxOt(Number(policy.max_overtime_minutes??120));
    setPunchMode(policy.punch_mode||'FIRST_LAST');
    setAutoBreak(Number(policy.auto_break_minutes??0));
    setBreakThreshold(Number(policy.break_threshold_minutes??360));
    setMaxAcc(Number(policy.geofence_max_accuracy_m??100));
    setReason(policy.reason||'');
    setErr('');
  },[policy]);

  async function save(e:FormEvent){
    e.preventDefault();
    if(!policy||busy)return;
    setBusy(true);setErr('');
    try{
      await api(`/attendance/policies/${policy.id}`,{
        method:'PATCH',
        body:JSON.stringify({
          maxOvertimeMinutes:maxOt,
          punchMode,
          autoBreakMinutes:autoBreak,
          breakThresholdMinutes:breakThreshold,
          geofenceMaxAccuracyM:maxAcc,
          reason:reason.trim(),
          rowVersion:Number(policy.row_version||1),
        }),
      });
      await onSaved();
      onClose();
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <Dialog
    open={!!policy}
    onClose={onClose}
    title="Edit attendance policy"
    sub={policy?`Effective ${policy.effective_from} · Optimistic lock v${policy.row_version||1}`:''}
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button className="button primary" form="edit-att-policy-form" disabled={busy||!reason.trim()}>{busy?'Saving…':'Update policy'}</button>
    </>}
  >
    <form id="edit-att-policy-form" onSubmit={save}>
      <label>Daily overtime limit (minutes)
        <input type="number" min={0} max={720} value={maxOt} onChange={e=>setMaxOt(Math.max(0,Math.min(720,Number(e.target.value)||0)))} required/>
      </label>
      <PolicySettingsFields
        punchMode={punchMode}
        autoBreakMinutes={autoBreak}
        breakThresholdMinutes={breakThreshold}
        geofenceMaxAccuracyM={maxAcc}
        onChange={p=>{
          if(p.punchMode!==undefined)setPunchMode(p.punchMode);
          if(p.autoBreakMinutes!==undefined)setAutoBreak(p.autoBreakMinutes);
          if(p.breakThresholdMinutes!==undefined)setBreakThreshold(p.breakThresholdMinutes);
          if(p.geofenceMaxAccuracyM!==undefined)setMaxAcc(p.geofenceMaxAccuracyM);
        }}
      />
      <label style={{marginTop:10}}>Change reason
        <input value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} required placeholder="Updated floor break or punch calculation rule"/>
      </label>
      {err&&<div className="alert error" role="alert" style={{marginTop:10}}>{err}</div>}
    </form>
  </Dialog>;
}
