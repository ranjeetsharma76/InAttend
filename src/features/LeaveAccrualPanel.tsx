import {CalendarCheck2,Play,RefreshCw,Save} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {notifyToast} from '../components/Toast';
import {DataGrid,ErrorState,Panel,Pill,useData} from '../components/ui';
import {dateTime} from '../lib/time';

type AccrualRule={
  leaveTypeId:string;code:string;name:string;
  cadence:'monthly'|'quarterly'|'annual';
  creditDays:number;maxBalance:number;carryForwardCap:number;
  lapseExcess:boolean;enabled:boolean;updatedAt:string|null;
};
type AccrualRun={
  id:string;run_kind:'accrual'|'year_end_rollover';period_key:string;leave_code:string;leave_name:string;
  employees_processed:number;total_days_credited:number;total_days_lapsed:number;
  executed_by_name:string|null;executed_at:string;
};
type PlanItem={employeeId:string;employeeNumber:string;displayName:string;currentBalance:number;delta:number;projectedBalance:number;note:string};
type PlanResp={leaveTypeId:string;leaveCode:string;leaveName:string;runKind:'accrual'|'year_end_rollover';periodKey:string;alreadyExecuted:boolean;executedAt:string|null;employeesCount:number;totalCredit:number;totalLapse:number;items:PlanItem[]};

export function LeaveAccrualPanel({canAdmin}:{canAdmin:boolean}){
  const data=useData(()=>api<{rules:AccrualRule[];runs:AccrualRun[]}>('/leave/accrual-rules'),[]);
  const [drafts,setDrafts]=useState<Record<string,AccrualRule>>({});
  const [selectedType,setSelectedType]=useState('');
  const [runKind,setRunKind]=useState<'accrual'|'year_end_rollover'>('accrual');
  const [periodKey,setPeriodKey]=useState(()=>new Date().toISOString().slice(0,7));
  const [plan,setPlan]=useState<PlanResp|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  useEffect(()=>{
    if(!data.data?.rules)return;
    const map:Record<string,AccrualRule>={};
    for(const r of data.data.rules)map[r.leaveTypeId]=r;
    setDrafts(map);
    setSelectedType(current=>map[current]?.enabled?current:data.data?.rules.find(r=>r.enabled)?.leaveTypeId||'');
  },[data.data]);

  const cadence=runKind==='year_end_rollover'?'annual':data.data?.rules.find(r=>r.leaveTypeId===selectedType)?.cadence||'monthly';
  useEffect(()=>{
    const now=new Date();
    setPeriodKey(cadence==='monthly'?now.toISOString().slice(0,7):cadence==='quarterly'
      ?`${now.getUTCFullYear()}-Q${Math.floor(now.getUTCMonth()/3)+1}`:String(now.getUTCFullYear()));
    setPlan(null);
  },[cadence,selectedType,runKind]);

  function patchDraft(id:string,patch:Partial<AccrualRule>){
    setDrafts(cur=>({...cur,[id]:{...cur[id],...patch}}));
  }

  async function saveRule(id:string){
    const r=drafts[id];
    if(!r)return;
    setBusy(true);setErr('');
    try{
      await api(`/leave/accrual-rules/${id}`,{method:'PUT',body:JSON.stringify({
        cadence:r.cadence,creditDays:Number(r.creditDays),maxBalance:Number(r.maxBalance),
        carryForwardCap:Number(r.carryForwardCap),lapseExcess:r.lapseExcess,enabled:r.enabled
      })});
      notifyToast(`Saved accrual rule for ${r.code}.`,'ok');
      setPlan(null);
      await data.reload();
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function previewRun(){
    if(!selectedType)return;
    setBusy(true);setErr('');
    try{
      const res=await api<PlanResp>('/leave/accrual-rules/preview',{method:'POST',body:JSON.stringify({leaveTypeId:selectedType,runKind,periodKey})});
      setPlan(res);
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  async function executeRun(){
    if(!selectedType)return;
    setBusy(true);setErr('');
    try{
      const res=await api<PlanResp>('/leave/accrual-rules/run',{method:'POST',body:JSON.stringify({leaveTypeId:selectedType,runKind,periodKey})});
      setPlan(res);
      notifyToast(`${runKind==='accrual'?'Leave accrual':'Year-end rollover'} posted to the immutable leave ledger.`,'ok');
      await data.reload();
    }catch(e){setErr((e as Error).message)}finally{setBusy(false)}
  }

  if(data.error)return <Panel><ErrorState error={data.error} retry={data.reload}/></Panel>;

  const rules=Object.values(drafts);
  const enabledRules=data.data?.rules.filter(r=>r.enabled)||[];

  return <div className="stack">
    <Panel title="Leave accrual & carry-forward policies" sub="Define periodic credit rules, maximum accumulation ceilings, and year-end carry-forward / lapse caps per tracked leave type.">
      <DataGrid
        label="Leave accrual rules"
        loading={data.loading}
        rows={rules}
        rowKey={r=>r.leaveTypeId}
        empty="No balance-tracked leave types found. Enable balance tracking on a leave type first."
        columns={[
          {id:'type',label:'Leave Type',render:r=><div><strong>{r.name}</strong><small className="mono" style={{display:'block'}}>{r.code}</small></div>},
          {id:'cadence',label:'Cadence',render:r=><select disabled={!canAdmin} value={r.cadence} onChange={e=>patchDraft(r.leaveTypeId,{cadence:e.target.value as AccrualRule['cadence']})} style={{width:120}}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </select>},
          {id:'credit',label:'Credit Days',render:r=><input disabled={!canAdmin} type="number" step="0.5" min="0" max="60" value={r.creditDays} onChange={e=>patchDraft(r.leaveTypeId,{creditDays:Number(e.target.value)})} style={{width:86}}/>},
          {id:'max',label:'Max Balance',render:r=><input disabled={!canAdmin} type="number" step="1" min="0" max="365" value={r.maxBalance} onChange={e=>patchDraft(r.leaveTypeId,{maxBalance:Number(e.target.value)})} style={{width:86}}/>},
          {id:'cf',label:'Carry-Fwd Cap',render:r=><input disabled={!canAdmin} type="number" step="1" min="0" max="365" value={r.carryForwardCap} onChange={e=>patchDraft(r.leaveTypeId,{carryForwardCap:Number(e.target.value)})} style={{width:86}}/>},
          {id:'lapse',label:'Lapse Excess',render:r=><label style={{display:'inline-flex',alignItems:'center',gap:6,margin:0}}><input disabled={!canAdmin} type="checkbox" checked={r.lapseExcess} onChange={e=>patchDraft(r.leaveTypeId,{lapseExcess:e.target.checked})} style={{width:'auto'}}/>{r.lapseExcess?'Lapse':'Keep'}</label>},
          {id:'save',label:'Action',render:r=>canAdmin?<button type="button" className="button sm primary" disabled={busy} onClick={()=>void saveRule(r.leaveTypeId)}><Save size={12}/>Save</button>:<Pill tone={r.enabled?'ok':'neutral'}>{r.enabled?'Active':'Draft'}</Pill>},
        ]}
      />
    </Panel>

    <Panel title="Run accrual or year-end rollover" sub="Preview per-employee credits or excess lapses before posting idempotent entries into the append-only leave ledger.">
      <div className="panel-body" style={{display:'grid',gap:12}}>
        <div className="toolbar" style={{padding:0,minHeight:48,display:'flex',flexWrap:'wrap',gap:10,alignItems:'center'}}>
          <select value={selectedType} onChange={e=>{setSelectedType(e.target.value);setPlan(null)}} aria-label="Leave type" style={{width:190}}>
            {!enabledRules.length&&<option value="">Enable a rule first</option>}
            {enabledRules.map(r=><option key={r.leaveTypeId} value={r.leaveTypeId}>{r.code} · {r.name}</option>)}
          </select>
          <select value={runKind} onChange={e=>{const next=e.target.value as 'accrual'|'year_end_rollover';setRunKind(next);setPlan(null)}} aria-label="Run type" style={{width:190}}>
            <option value="accrual">Periodic Accrual Credit</option>
            <option value="year_end_rollover">Year-End Rollover &amp; Lapse</option>
          </select>
          <input value={periodKey} onChange={e=>{setPeriodKey(e.target.value);setPlan(null)}} placeholder={cadence==='monthly'?'YYYY-MM':cadence==='quarterly'?'YYYY-Q1':'YYYY'} aria-label="Period key" style={{width:130}}/>
          <button type="button" className="button" disabled={busy||!selectedType} onClick={()=>void previewRun()}><RefreshCw size={13}/>Preview Batch</button>
          {canAdmin&&<button type="button" className="button primary" disabled={busy||!plan||plan.alreadyExecuted} onClick={()=>void executeRun()}><Play size={13}/>Execute &amp; Post to Ledger</button>}
        </div>
        {err&&<div className="alert error">{err}</div>}
        {plan&&<div className={`alert ${plan.alreadyExecuted?'warn':''}`}>
          <CalendarCheck2 size={15}/>
          <span>
            <strong>{plan.leaveCode} ({plan.periodKey}):</strong> {plan.employeesCount} active employee(s) · Total credit <strong className="mono">+{plan.totalCredit}d</strong> · Total lapse <strong className="mono">-{plan.totalLapse}d</strong>
            {plan.alreadyExecuted&&` · Already executed on ${dateTime(plan.executedAt||'')}`}
          </span>
        </div>}
      </div>
      {plan&&<DataGrid
        label="Accrual batch preview"
        rows={plan.items}
        rowKey={r=>r.employeeId}
        empty="No active employees found."
        columns={[
          {id:'emp',label:'Employee',render:r=><div><strong>{r.displayName}</strong><small className="mono" style={{display:'block'}}>{r.employeeNumber}</small></div>},
          {id:'cur',label:'Current Bal',render:r=><span className="mono">{r.currentBalance}d</span>},
          {id:'delta',label:'Batch Delta',render:r=><Pill tone={r.delta>0?'ok':r.delta<0?'warn':'neutral'}>{r.delta>0?`+${r.delta}d`:`${r.delta}d`}</Pill>},
          {id:'proj',label:'Projected Bal',render:r=><strong className="mono">{r.projectedBalance}d</strong>},
          {id:'note',label:'Rule Applied',render:r=><span className="muted">{r.note}</span>},
        ]}
      />}
    </Panel>

    <Panel title="Executed accrual & rollover history" sub="Idempotent batch ledger — each period and leave type can only run once.">
      <DataGrid
        label="Accrual execution history"
        rows={data.data?.runs||[]}
        rowKey={r=>r.id}
        empty="No automated leave accrual or rollover batches have been executed yet."
        columns={[
          {id:'period',label:'Period',render:r=><span className="mono">{r.period_key}</span>},
          {id:'kind',label:'Batch Type',render:r=><Pill tone={r.run_kind==='accrual'?'ok':'info'}>{r.run_kind==='accrual'?'Accrual':'Year-End Rollover'}</Pill>},
          {id:'leave',label:'Leave Type',render:r=><span>{r.leave_code} · {r.leave_name}</span>},
          {id:'emps',label:'Processed',render:r=><span className="mono">{r.employees_processed}</span>},
          {id:'days',label:'Credited / Lapsed',render:r=><span className="mono">+{r.total_days_credited}d / -{r.total_days_lapsed}d</span>},
          {id:'at',label:'Executed',render:r=><span className="mono">{dateTime(r.executed_at)}</span>},
        ]}
      />
    </Panel>
  </div>;
}
