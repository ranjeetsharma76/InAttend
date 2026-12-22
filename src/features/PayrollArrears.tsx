import {Plus} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,statusTone,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';

type Draft={id:string;period:string};
type Item={id:string;display_name:string;source_period:string;target_period:string;payable_day_delta:number;overtime_minute_delta:number;reason:string;status:string;decision_reason:string|null;voided_at:string|null;void_reason:string|null};

export function PayrollArrears({draftId,period,state,versionId}:{draftId:string;period:string;state:string;versionId:string}){
  const {can}=useApp();
  const list=useData(()=>api<Item[]>(`/payroll/drafts/${draftId}/arrears`),[draftId]);
  const drafts=useData(()=>api<Draft[]>('/payroll/drafts?arrearsTarget=1'),[draftId,state]);
  const [open,setOpen]=useState(false);
  const [selected,setSelected]=useState<Item|null>(null);
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const f=e.currentTarget,d=new FormData(f);
    setError('');setMessage('');setBusy(true);
    try{
      await api('/payroll/arrears',{method:'POST',body:JSON.stringify({sourceDraftId:draftId,sourceVersionId:versionId,targetDraftId:d.get('target'),employeeId:d.get('employee'),payableDayDelta:Number(d.get('days')),overtimeMinuteDelta:Number(d.get('minutes')),reason:d.get('reason')})});
      f.reset();setOpen(false);setMessage('Arrears adjustment submitted for independent approval.');await list.reload();
    }catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  async function decide(decision:'Approved'|'Rejected'){
    if(!selected)return;setBusy(true);setError('');
    try{await api(`/payroll/arrears/${selected.id}/decision`,{method:'POST',body:JSON.stringify({decision,reason})});setSelected(null);setReason('');setMessage(`Arrears ${decision.toLowerCase()}.`);await list.reload()}
    catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  async function voidAdjustment(){
    if(!selected)return;setBusy(true);setError('');
    try{await api(`/payroll/arrears/${selected.id}/void`,{method:'POST',body:JSON.stringify({reason})});setSelected(null);setReason('');setMessage('Arrears adjustment voided.');await list.reload()}
    catch(x){setError((x as Error).message)}finally{setBusy(false)}
  }

  const laterPeriods=(drafts.data||[]).filter(d=>d.period>period);

  return <>
    {error&&!open&&!selected&&<div className="alert error" role="alert">{error}</div>}
    {message&&<div className="alert" role="status">{message}</div>}
    <Panel
      title="Arrears & retroactive adjustments"
      sub="Approved adjustments from prior sealed months flow into this month’s payable days and overtime."
      actions={state==='Sealed'&&can('payroll.prepare')&&<button className="button sm primary" disabled={!versionId||!laterPeriods.length} onClick={()=>{setError('');setOpen(true)}}><Plus size={13}/>Add arrears</button>}
    >
      {list.loading?<Loading/>:list.error?<ErrorState error={list.error} retry={list.reload}/>:
        <DataGrid label="Arrears requests" rows={list.data||[]} rowKey={r=>r.id} empty="No arrears adjustments linked to this month." columns={[
          {id:'employee',label:'Employee',render:r=><strong>{r.display_name}</strong>},
          {id:'period',label:'Source → Target',render:r=><span className="mono">{r.source_period} → {r.target_period}</span>},
          {id:'days',label:'Day delta',render:r=><span className="mono">{r.payable_day_delta>0?`+${r.payable_day_delta}`:r.payable_day_delta}</span>},
          {id:'minutes',label:'OT delta',render:r=><span className="mono">{r.overtime_minute_delta}m</span>},
          {id:'status',label:'Status',render:r=><Pill tone={r.voided_at?'neutral':statusTone(r.status)}>{r.voided_at?'Voided':r.status}</Pill>},
          {id:'action',label:'',render:r=>!r.voided_at&&can('payroll.close')&&(r.status==='Pending'||r.status==='Approved')?<button className="button sm" onClick={()=>{setError('');setReason('');setSelected(r)}}>{r.status==='Pending'?'Review':'Void'}</button>:<span className="muted">{r.void_reason||r.decision_reason||'—'}</span>}
        ]}/>}
    </Panel>

    <Dialog
      open={open}
      wide
      onClose={()=>setOpen(false)}
      title="Submit arrears adjustment"
      sub="Carries a payable-day or overtime correction from this sealed month into a later open period. Sync attendance in the target draft after approval or voiding."
      footer={<>
        <button type="button" className="button" onClick={()=>setOpen(false)}>Cancel</button>
        <button className="button primary" form="arrears-form" disabled={busy}>{busy?'Submitting…':'Submit for review'}</button>
      </>}
    >
      <form id="arrears-form" onSubmit={submit}>
        <div className="form-section">
          <h4>Employee &amp; target payroll period</h4>
          <div className="sub-grid-2">
            <div><span>Employee</span><EmployeeOptionSelect name="employee"/></div>
            <label>Apply in later period<select name="target" required defaultValue=""><option value="">Select period</option>{laterPeriods.map(d=><option key={d.id} value={d.id}>{d.period}</option>)}</select></label>
          </div>
        </div>
        <div className="form-section" style={{marginBottom:0}}>
          <h4>Retroactive delta &amp; justification</h4>
          <div className="sub-grid-2">
            <label>Payable day delta<input name="days" type="number" min="-31" max="31" defaultValue="0" required/></label>
            <label>Overtime delta (minutes)<input name="minutes" type="number" min="-100000" max="100000" defaultValue="0" required/></label>
          </div>
          <label>Reason<input name="reason" required maxLength={500} placeholder="Correction approved after period lock"/></label>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
    </Dialog>

    <Dialog open={!!selected} onClose={()=>{setSelected(null);setError('');setReason('')}} title={selected?.status==='Approved'?'Void arrears adjustment':'Review arrears adjustment'} sub={selected?`${selected.display_name} · ${selected.source_period} → ${selected.target_period}`:''} footer={<>
      <button type="button" className="button" onClick={()=>setSelected(null)}>Cancel</button>
      {selected?.status==='Approved'?<button type="button" className="button danger" disabled={busy||!reason.trim()} onClick={()=>void voidAdjustment()}>Void adjustment</button>:<><button type="button" className="button danger" disabled={busy||!reason.trim()} onClick={()=>void decide('Rejected')}>Reject</button><button type="button" className="button primary" disabled={busy||!reason.trim()} onClick={()=>void decide('Approved')}>Approve</button></>}
    </>}>
      <div className="form-section">
        <h4>Submitted request</h4>
        <p style={{margin:0,fontSize:13}}>{selected?.reason}</p>
      </div>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Audited decision</h4>
        <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={500}/></label>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </>;
}
