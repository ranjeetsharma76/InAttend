import {AlertTriangle,CheckCircle2,Clock3,GitPullRequest,Play,RefreshCw,Save,ShieldCheck} from 'lucide-react';
import {useEffect,useMemo,useState} from 'react';
import {api} from '../api';
import {DataGrid,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {fmtMoney} from '../lib/money';
import {dateTime} from '../lib/time';

type WorkflowRule={
  id?:string;
  domain:'expense'|'leave'|'loan';
  name?:string;
  enabled:boolean;
  thresholdValue:number;
  l2Role:'hr_admin'|'finance_payroll'|'l2_manager';
  slaHours:number;
  autoEscalate:boolean;
  updatedAt?:string;
};

type PendingL2Response={
  expenses:{id:string;title:string|null;merchant:string;category:string;amount:number;status:string;approval_stage:string;l1_approved_at:string|null;escalated_at:string|null;created_at:string;display_name:string;employee_number:string}[];
  leaves:{id:string;start_date:string;end_date:string;leave_days:number;leave_type:string|null;status:string;approval_stage:string;l1_approved_at:string|null;escalated_at:string|null;submitted_at:string;display_name:string;employee_number:string}[];
  loans:{id:string;loan_type:string;principal_amount:number;status:string;approval_stage:string;l1_approved_at:string|null;escalated_at:string|null;created_at:string;display_name:string;employee_number:string}[];
};

type PendingL2Item={
  domain:'expense'|'leave'|'loan';
  id:string;
  employee_number:string;
  display_name:string;
  title:string;
  metric:number;
  status:string;
  escalated_at:string|null;
  created_at:string;
};

const DOMAIN_META:Record<WorkflowRule['domain'],{label:string;unit:string;desc:string;roles:{id:WorkflowRule['l2Role'];label:string}[]}>={
  expense:{
    label:'High-Value Expense Claims',
    unit:'₹ (amount ≥)',
    desc:'Claims at or above this threshold require L1 Manager approval followed by L2 Finance / Payroll sign-off before entering Monthly Pay Runs.',
    roles:[
      {id:'finance_payroll',label:'Finance / Payroll Approver'},
      {id:'hr_admin',label:'HR Admin'},
      {id:'l2_manager',label:'L2 Skip-Level Manager'},
    ],
  },
  leave:{
    label:'Long Leave Requests',
    unit:'days (duration >)',
    desc:'Leave applications exceeding this number of working days move from L1 Manager approval to L2 HR / Leave Admin before balance debit.',
    roles:[
      {id:'hr_admin',label:'HR / Leave Admin'},
      {id:'l2_manager',label:'L2 Skip-Level Manager'},
      {id:'finance_payroll',label:'Finance / Operations Lead'},
    ],
  },
  loan:{
    label:'Salary Advances & Employee Loans',
    unit:'₹ (principal ≥)',
    desc:'Advances and loans at or above this amount are flagged for L2 Finance / HR verification and escalation SLA tracking.',
    roles:[
      {id:'finance_payroll',label:'Finance / Payroll Approver'},
      {id:'hr_admin',label:'HR Admin'},
      {id:'l2_manager',label:'L2 Skip-Level Manager'},
    ],
  },
};

export function WorkflowsManagerPage(){
  const {can}=useApp();
  const canEdit=can('company.configure')||can('access.admins');
  const rulesRes=useData(()=>api<{rules:WorkflowRule[]}>('/workflows/rules'),[]);
  const queueRes=useData(()=>api<PendingL2Response>('/workflows/pending-l2').catch(()=>({expenses:[],leaves:[],loans:[]} as PendingL2Response)),[]);

  const [drafts,setDrafts]=useState<Record<string,WorkflowRule>>({});
  const [busy,setBusy]=useState('');
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  useEffect(()=>{
    if(rulesRes.data?.rules){
      const next:Record<string,WorkflowRule>={};
      for(const r of rulesRes.data.rules)next[r.domain]={...r};
      setDrafts(next);
    }
  },[rulesRes.data]);

  function updateDraft(domain:WorkflowRule['domain'],patch:Partial<WorkflowRule>){
    setDrafts(prev=>({...prev,[domain]:{...prev[domain],...patch}}));
    setMsg('');setErr('');
  }

  async function saveRule(domain:WorkflowRule['domain']){
    const d=drafts[domain];
    if(!d)return;
    setBusy(domain);setErr('');setMsg('');
    try{
      await api(`/workflows/rules/${domain}`,{
        method:'PUT',
        body:JSON.stringify({
          name:d.name,
          enabled:d.enabled,
          thresholdValue:Number(d.thresholdValue),
          l2Role:d.l2Role,
          slaHours:Number(d.slaHours),
          autoEscalate:d.autoEscalate,
        }),
      });
      await rulesRes.reload();
      setMsg(`Saved multi-level approval rule for ${DOMAIN_META[domain].label}.`);
    }catch(e){setErr((e as Error).message)}finally{setBusy('')}
  }

  async function runEscalationCheck(){
    setBusy('escalate');setErr('');setMsg('');
    try{
      const r=await api<{totalEscalated:number}>('/workflows/escalate',{method:'POST',body:JSON.stringify({})});
      await queueRes.reload();
      setMsg(r.totalEscalated>0
        ?`Escalated ${r.totalEscalated} overdue item(s) to L2 approvers and dispatched alert notifications.`
        :'SLA check complete — no pending approvals have breached their escalation SLA window.');
    }catch(e){setErr((e as Error).message)}finally{setBusy('')}
  }

  const ruleList=rulesRes.data?.rules||[];
  const queue=useMemo<PendingL2Item[]>(()=>{
    const q=queueRes.data;
    if(!q)return [];
    return [
      ...(q.expenses||[]).map(x=>({domain:'expense' as const,id:x.id,employee_number:x.employee_number,display_name:x.display_name,title:x.title||`${x.category} · ${x.merchant}`,metric:Number(x.amount||0),status:x.status,escalated_at:x.escalated_at,created_at:x.created_at})),
      ...(q.leaves||[]).map(x=>({domain:'leave' as const,id:x.id,employee_number:x.employee_number,display_name:x.display_name,title:`${x.leave_type||'Leave'} (${x.start_date} → ${x.end_date})`,metric:Number(x.leave_days||0),status:x.status,escalated_at:x.escalated_at,created_at:x.submitted_at})),
      ...(q.loans||[]).map(x=>({domain:'loan' as const,id:x.id,employee_number:x.employee_number,display_name:x.display_name,title:x.loan_type,metric:Number(x.principal_amount||0),status:x.status,escalated_at:x.escalated_at,created_at:x.created_at})),
    ].sort((a,b)=>(a.created_at||'').localeCompare(b.created_at||''));
  },[queueRes.data]);

  const enabledCount=ruleList.filter(r=>r.enabled).length;
  const escalatedCount=queue.filter(i=>Boolean(i.escalated_at)).length;
  const l1ApprovedCount=queue.filter(i=>i.status==='L1 Approved').length;

  return <>
    <PageHeader
      title="Workflows & escalation SLAs"
      tag="System Administration"
      sub="Configure L1 Manager → L2 HR/Finance chained approvals for high-value expenses, long leaves, and salary advances, plus automatic SLA escalation."
      actions={<>
        <button type="button" className="button" onClick={()=>{void rulesRes.reload();void queueRes.reload()}}><RefreshCw size={14}/>Refresh</button>
        {canEdit&&<button type="button" className="button primary" disabled={busy==='escalate'} onClick={()=>void runEscalationCheck()}><Play size={14}/>{busy==='escalate'?'Checking SLAs…':'Run SLA Escalation Check'}</button>}
      </>}
    />

    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis label="Approval workflow health" items={[
      {label:'Active L1→L2 chains',value:`${enabledCount} / 3`,sub:'Expenses · Leaves · Advances',tone:'ok',icon:GitPullRequest},
      {label:'Awaiting L2 sign-off',value:l1ApprovedCount,sub:'Passed L1 Manager review',tone:l1ApprovedCount?'info':'neutral',icon:CheckCircle2},
      {label:'Escalated (SLA breach)',value:escalatedCount,sub:'Unactioned past SLA window',tone:escalatedCount?'warn':'ok',icon:AlertTriangle},
      {label:'Default SLA window',value:`${ruleList[0]?.slaHours||48}h`,sub:'Auto-escalates to L2',tone:'violet',icon:Clock3},
    ]}/>

    <div className="stack">
      <Panel
        title="Multi-level approval rules"
        sub="Requests below the threshold complete in a single step (L1). Requests meeting the threshold automatically route to L2 after L1 approval or SLA breach."
        actions={<Pill tone="ok"><ShieldCheck size={12}/>Audited on every change</Pill>}
      >
        {rulesRes.loading?<Loading/>:rulesRes.error?<ErrorState error={rulesRes.error} retry={rulesRes.reload}/>:
        <div className="panel-body">
          <div className="grid g-3">
            {(['expense','leave','loan'] as const).map(domain=>{
              const meta=DOMAIN_META[domain];
              const d=drafts[domain];
              if(!d)return null;
              return <article key={domain} className="panel" style={{padding:16,display:'flex',flexDirection:'column',gap:12,justifyContent:'space-between'}}>
                <div style={{display:'grid',gap:10}}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:8}}>
                    <div>
                      <strong style={{fontSize:14.5}}>{meta.label}</strong>
                      <div style={{marginTop:4}}><Pill tone={d.enabled?'ok':'neutral'}>{d.enabled?'L1 → L2 Active':'Single-Level Only'}</Pill></div>
                    </div>
                    <button
                      type="button"
                      className="switch"
                      role="switch"
                      aria-checked={d.enabled}
                      disabled={!canEdit}
                      aria-label={`Enable multi-level chain for ${meta.label}`}
                      onClick={()=>updateDraft(domain,{enabled:!d.enabled})}
                    />
                  </div>
                  <p className="muted" style={{fontSize:12.5,margin:0}}>{meta.desc}</p>
                  <label>
                    Threshold ({meta.unit})
                    <input
                      type="number"
                      min={0}
                      step={domain==='leave'?1:500}
                      disabled={!canEdit||!d.enabled}
                      value={d.thresholdValue}
                      onChange={e=>updateDraft(domain,{thresholdValue:Number(e.target.value)||0})}
                    />
                  </label>
                  <label>
                    L2 Approver Role
                    <select disabled={!canEdit||!d.enabled} value={d.l2Role} onChange={e=>updateDraft(domain,{l2Role:e.target.value as WorkflowRule['l2Role']})}>
                      {meta.roles.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
                    </select>
                  </label>
                  <div className="grid g-2">
                    <label>
                      SLA Escalation (hrs)
                      <input
                        type="number"
                        min={1}
                        max={720}
                        disabled={!canEdit}
                        value={d.slaHours}
                        onChange={e=>updateDraft(domain,{slaHours:Math.max(1,Number(e.target.value)||48)})}
                      />
                    </label>
                    <label className="chk-inline" style={{alignSelf:'end',paddingBottom:8}}>
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={d.autoEscalate}
                        onChange={e=>updateDraft(domain,{autoEscalate:e.target.checked})}
                      />
                      Auto-escalate
                    </label>
                  </div>
                </div>
                {canEdit&&<button type="button" className="button primary sm" disabled={busy===domain} onClick={()=>void saveRule(domain)}>
                  <Save size={13}/>{busy===domain?'Saving…':'Save rule'}
                </button>}
              </article>;
            })}
          </div>
        </div>}
      </Panel>

      <Panel
        title="Unified L2 & escalated approval queue"
        sub="Items that have passed L1 Manager sign-off or were automatically escalated past their SLA window. Decide them in Expenses & Loans or Leave Management."
      >
        {queueRes.loading?<Loading/>:
          <DataGrid
            label="Pending L2 and escalated items"
            rows={queue}
            rowKey={i=>`${i.domain}-${i.id}`}
            empty="No items currently waiting at L2 or escalated."
            columns={[
              {id:'dom',label:'Domain',render:i=><Pill tone={i.domain==='expense'?'info':i.domain==='leave'?'violet':'accent'}>{i.domain==='expense'?'Expense':i.domain==='leave'?'Leave':'Advance/Loan'}</Pill>},
              {id:'emp',label:'Employee',render:i=><><strong>{i.display_name}</strong><small className="mono">{i.employee_number}</small></>},
              {id:'ttl',label:'Summary',render:i=><span>{i.title}</span>},
              {id:'val',label:'Value / Days',render:i=><strong className="mono">{i.domain==='leave'?`${i.metric} day(s)`:fmtMoney(i.metric,'INR')}</strong>},
              {id:'st',label:'Stage & Status',render:i=><span className="inline-actions" style={{gap:5}}>
                <Pill tone={i.status==='L1 Approved'?'info':'warn'}>{i.status}</Pill>
                {i.escalated_at&&<Pill tone="bad">Escalated</Pill>}
              </span>},
              {id:'at',label:'Submitted',render:i=><span className="mono">{dateTime(i.created_at)}</span>},
            ]}
          />}
      </Panel>
    </div>
  </>;
}
