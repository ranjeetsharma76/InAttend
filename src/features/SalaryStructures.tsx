import {Building2,Calculator,CheckCircle2,Edit3,Eye,EyeOff,History,IndianRupee,Layers,Plus,RefreshCw,Search,ShieldCheck,SlidersHorizontal,Trash2,TrendingUp,Users} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {notifyToast} from '../components/Toast';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Pager,Panel,Pill,Tabs,useData,usePaged} from '../components/ui';
import {useApp} from '../lib/context';
import {fmtLakhs,fmtMoney} from '../lib/money';
import {shortDate} from '../lib/time';
import {SingleRevisionDialog} from './CompensationRevisions';

export type PfBasis='full_basic'|'statutory_ceiling'|'employee_specific';
export type EmpPfBasis='inherit'|'full_basic'|'statutory_ceiling';
export type PfPolicy={calculationBasis:PfBasis;wageCeiling:number};

type SalaryComponent={
  id:string;code:string;name:string;category:'earning'|'deduction'|'employer_contribution';
  calc_type:string;default_value:number;taxable:number;prorate_on_lop:number;is_statutory:number;display_order:number;status:string;
};
type TemplateComponent={code:string;name:string;calcType:'percent_of_ctc'|'percent_of_basic'|'fixed'|'balance';value:number;prorateOnLop:boolean};
export type SalaryTemplate={
  id:string;code:string;name:string;description:string|null;pf_applicable:boolean;pf_wage_ceiling:number;
  esi_applicable:boolean;pt_applicable:boolean;ot_multiplier:number;components:TemplateComponent[];status:string;assigned_count:number;
};
export type EmpStructure={
  id:string;templateId:string|null;templateName:string;effectiveFrom:string;annualCtc:number;monthlyGross:number;currency:string;payBasis:string;
  pfEnabled:boolean;pfCapped:boolean;pfBasis?:EmpPfBasis;effectivePfLabel?:string;esiEnabled:boolean;ptEnabled:boolean;taxRegime:'new'|'old';monthlyTdsOverride:number|null;otMultiplier:number;
  components:{code:string;name:string;calcType:string;value:number;prorateOnLop:boolean;monthlyAmount:number}[];
  bankName:string;bankAccountNo:string;bankAccountMasked:string;bankIfsc:string;panNumber:string;uanNumber:string;pfNumber:string;esiNumber:string;revisionReason:string;
};
export type EmpSalaryRow={
  employeeId:string;employeeNumber:string;displayName:string;email:string;hireDate:string|null;
  siteName:string;departmentName:string;designationName:string;structure:EmpStructure|null;
};
type EmpSalaryPayload={
  payrollMode:string;
  pfPolicy?:PfPolicy;
  summary:{totalEmployees:number;configuredCount:number;missingCount:number;totalMonthlyCtc:number;totalMonthlyGross:number;avgAnnualCtc:number};
  employees:EmpSalaryRow[];
};
type PreviewResult={
  annualCtc:number;monthlyCtc:number;monthlyGross:number;basicMonthly:number;
  pfPolicyApplied?:{enabled:boolean;capped:boolean;ceiling:number;basisUsed:string;label:string;companyBasis:string};
  earnings:{code:string;name:string;monthlyAmount:number}[];
  deductions:{code:string;name:string;amount:number}[];
  employerContributions:{code:string;name:string;amount:number}[];
  totalDeductions:number;totalEmployerContrib:number;estimatedNetPay:number;
};
type HistoryEntry={
  id:string;template_name:string|null;effective_from:string;effective_to:string|null;annual_ctc:number;monthly_gross:number;currency:string;
  status:string;revision_reason:string|null;tax_regime:string;pf_enabled:boolean;esi_enabled:boolean;pt_enabled:boolean;
  bank_name:string|null;bank_account_masked:string;bank_ifsc:string|null;pan_number:string|null;uan_number:string|null;
  components:{code:string;name:string;monthlyAmount:number}[];
};

const MASKED_AMOUNT='₹ ••••••';
const PF_BASIS_LABELS:Record<PfBasis,string>={
  full_basic:'Full Basic Salary',
  statutory_ceiling:'EPF Statutory Ceiling',
  employee_specific:'Employee-specific PF',
};

const DEFAULT_TPL_ROWS:TemplateComponent[]=[
  {code:'BASIC',name:'Basic Salary',calcType:'percent_of_ctc',value:40,prorateOnLop:true},
  {code:'HRA',name:'House Rent Allowance (HRA)',calcType:'percent_of_basic',value:50,prorateOnLop:true},
  {code:'CONV',name:'Conveyance & Commute Allowance',calcType:'fixed',value:1600,prorateOnLop:true},
  {code:'MED',name:'Medical & Wellness Allowance',calcType:'fixed',value:1250,prorateOnLop:true},
  {code:'SPL',name:'Special Allowance',calcType:'balance',value:0,prorateOnLop:true},
];

export function SalaryStructuresSection(){
  const {can,pageSize,features}=useApp();
  const canEdit=can('payroll.prepare')||can('payroll.close');
  const [subTab,setSubTab]=useState<'employees'|'templates'|'components'>('employees');
  const empData=useData(()=>api<EmpSalaryPayload>('/salary/employees'),[]);
  const tplData=useData(()=>api<SalaryTemplate[]>('/salary/templates'),[]);
  const compData=useData(()=>api<SalaryComponent[]>('/salary/components'),[]);

  // Privacy masking: masked by default; HR can unhide individual rows or all figures at once.
  const [revealAll,setRevealAll]=useState(false);
  const [revealedIds,setRevealedIds]=useState<Record<string,boolean>>({});
  const isRowRevealed=(empId:string)=>revealAll||Boolean(revealedIds[empId]);
  function toggleRowReveal(empId:string){
    setRevealedIds(prev=>({...prev,[empId]:!prev[empId]}));
  }
  function toggleAllReveal(){
    setRevealAll(prev=>{
      const next=!prev;
      if(!next)setRevealedIds({});
      return next;
    });
  }

  // PF Calculation Basis policy state
  const activePfPolicy:PfPolicy=empData.data?.pfPolicy||{calculationBasis:'statutory_ceiling',wageCeiling:15000};
  const [pfBasisDraft,setPfBasisDraft]=useState<PfBasis>('statutory_ceiling');
  const [pfCeilingDraft,setPfCeilingDraft]=useState('15000');
  const [pfBusy,setPfBusy]=useState(false);
  const [pfEditorOpen,setPfEditorOpen]=useState(false);

  useEffect(()=>{
    if(empData.data?.pfPolicy){
      setPfBasisDraft(empData.data.pfPolicy.calculationBasis);
      setPfCeilingDraft(String(empData.data.pfPolicy.wageCeiling||15000));
    }
  },[empData.data?.pfPolicy?.calculationBasis,empData.data?.pfPolicy?.wageCeiling]);

  const [q,setQ]=useState('');
  const [siteFilter,setSiteFilter]=useState('');
  const [deptFilter,setDeptFilter]=useState('');
  const [covFilter,setCovFilter]=useState<'all'|'configured'|'missing'>('all');

  const [assignEmp,setAssignEmp]=useState<EmpSalaryRow|null>(null);
  const [reviseEmp,setReviseEmp]=useState<EmpSalaryRow|null>(null);
  const [historyEmp,setHistoryEmp]=useState<EmpSalaryRow|null>(null);
  const [editTpl,setEditTpl]=useState<SalaryTemplate|'new'|null>(null);
  const [newCompOpen,setNewCompOpen]=useState(false);
  const [editComp,setEditComp]=useState<SalaryComponent|null>(null);
  const [delTarget,setDelTarget]=useState<{kind:'template'|'component';id:string;name:string;code:string}|null>(null);
  const [delBusy,setDelBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  const employees=empData.data?.employees||[];
  const sites=useMemo(()=>[...new Set(employees.map(e=>e.siteName).filter(Boolean))].sort((a,b)=>a.localeCompare(b)),[employees]);
  const depts=useMemo(()=>[...new Set(employees.map(e=>e.departmentName).filter(x=>x&&x!=='—'))].sort((a,b)=>a.localeCompare(b)),[employees]);

  const filteredEmps=useMemo(()=>employees.filter(e=>{
    if(siteFilter&&e.siteName!==siteFilter)return false;
    if(deptFilter&&e.departmentName!==deptFilter)return false;
    if(covFilter==='configured'&&!e.structure)return false;
    if(covFilter==='missing'&&e.structure)return false;
    if(q.trim()&&!`${e.displayName} ${e.employeeNumber} ${e.siteName} ${e.departmentName} ${e.designationName} ${e.structure?.templateName||''}`.toLowerCase().includes(q.trim().toLowerCase()))return false;
    return true;
  }),[employees,siteFilter,deptFilter,covFilter,q]);
  const pg=usePaged(filteredEmps,pageSize);

  const summary=empData.data?.summary;
  const templates=tplData.data||[];
  const components=compData.data||[];
  const revealedCount=revealAll?employees.length:Object.values(revealedIds).filter(Boolean).length;

  async function reloadAll(){
    await Promise.all([empData.reload(),tplData.reload(),compData.reload()]);
  }

  async function savePfPolicy(e:FormEvent){
    e.preventDefault();
    setPfBusy(true);setErr('');setMsg('');
    try{
      const ceiling=Math.max(1000,Math.min(200000,Number(pfCeilingDraft)||15000));
      await api('/salary/pf-policy',{
        method:'PUT',
        body:JSON.stringify({calculationBasis:pfBasisDraft,wageCeiling:ceiling}),
      });
      setMsg(`PF calculation basis updated to "${PF_BASIS_LABELS[pfBasisDraft]}" (statutory ceiling ₹${ceiling.toLocaleString('en-IN')}).`);
      setPfEditorOpen(false);
      await empData.reload();
    }catch(ex){setErr((ex as Error).message)}finally{setPfBusy(false)}
  }

  async function toggleComponent(c:SalaryComponent){
    setErr('');setMsg('');
    try{
      await api(`/salary/components/${c.id}`,{method:'PATCH',body:JSON.stringify({status:c.status==='Active'?'Inactive':'Active'})});
      setMsg(`${c.name} marked ${c.status==='Active'?'Inactive':'Active'}.`);
      await compData.reload();
    }catch(e){setErr((e as Error).message)}
  }

  async function confirmDelete(){
    if(!delTarget)return;
    setDelBusy(true);setErr('');setMsg('');
    try{
      const url=delTarget.kind==='template'?`/salary/templates/${delTarget.id}`:`/salary/components/${delTarget.id}`;
      await api(url,{method:'DELETE'});
      setMsg(`Deleted ${delTarget.kind==='template'?'CTC template':'pay component'} "${delTarget.name}" (${delTarget.code}).`);
      setDelTarget(null);
      await reloadAll();
    }catch(e){setErr((e as Error).message)}finally{setDelBusy(false)}
  }

  const ceilingNum=Math.max(1000,Number(pfCeilingDraft)||15000);
  const sampleFullBasicPf=Math.round(40000*0.12);
  const sampleCapPf=Math.round(Math.min(40000,ceilingNum)*0.12);

  return <div className="stack">
    {err&&!delTarget&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Compensation coverage',value:summary?`${summary.configuredCount} / ${summary.totalEmployees}`:'—',sub:summary?.missingCount?`${summary.missingCount} awaiting CTC`:'All active staff covered',tone:summary?.missingCount?'warn':'ok',icon:Users},
      {label:'Monthly CTC outflow',value:summary?(revealAll?fmtLakhs(summary.totalMonthlyCtc):MASKED_AMOUNT):'—',sub:revealAll?(summary?`${fmtMoney(summary.totalMonthlyGross)} monthly gross`:'Fixed monthly budget'):'Masked · click to reveal',tone:'info',icon:IndianRupee,onClick:toggleAllReveal},
      {label:'Average annual CTC',value:summary?(revealAll?fmtLakhs(summary.avgAnnualCtc):MASKED_AMOUNT):'—',sub:features.payrollMode==='full'?'Full statutory mode':'Basic salary mode',tone:'accent',icon:Calculator,onClick:toggleAllReveal},
      {label:'PF calculation basis',value:activePfPolicy.calculationBasis==='full_basic'?'Full Basic':activePfPolicy.calculationBasis==='statutory_ceiling'?`Cap ₹${activePfPolicy.wageCeiling.toLocaleString('en-IN')}`:'Per Employee',sub:canEdit?'Click to configure PF rule':'Company statutory policy',tone:'violet',icon:ShieldCheck,onClick:canEdit?()=>setPfEditorOpen(v=>!v):undefined},
      {label:'CTC templates',value:templates.filter(t=>t.status==='Active').length,sub:'Reusable grade structures',tone:'neutral',icon:Layers,onClick:()=>setSubTab('templates')},
      {label:'Pay components',value:components.filter(c=>c.status==='Active').length,sub:`${components.filter(c=>c.is_statutory).length} statutory · ${components.filter(c=>!c.is_statutory).length} custom`,tone:'ok',icon:SlidersHorizontal,onClick:()=>setSubTab('components')},
    ]}/>

    {pfEditorOpen&&<Panel
      title="Provident Fund (PF) Calculation Basis"
      sub="Choose whether 12% EPF applies to full Basic Salary, is restricted to the government statutory wage ceiling (₹15,000), or is selected per employee."
      actions={<button type="button" className="button sm" onClick={()=>setPfEditorOpen(false)}>Close</button>}
    >
      <form className="panel-body stack" onSubmit={savePfPolicy}>
        <div className="grid g-3">
          {([
            {id:'statutory_ceiling' as const,title:`EPF Statutory Wage Ceiling (₹${ceilingNum.toLocaleString('en-IN')})`,desc:`Restricts 12% PF to max ₹${ceilingNum.toLocaleString('en-IN')}/month Basic (₹${sampleCapPf.toLocaleString('en-IN')}/mo cap) per EPFO guidelines.`},
            {id:'full_basic' as const,title:'Full Basic Salary',desc:`Calculates 12% PF on actual earned Basic salary with no wage cap (e.g. ₹40,000 Basic → ₹${sampleFullBasicPf.toLocaleString('en-IN')}/mo).`},
            {id:'employee_specific' as const,title:'Employee-specific PF Basis',desc:'Lets HR choose Full Basic or Statutory Ceiling individually inside each employee’s salary structure.'},
          ]).map(opt=><label
            key={opt.id}
            style={{
              display:'flex',flexDirection:'column',gap:6,padding:12,borderRadius:10,cursor:'pointer',
              border:pfBasisDraft===opt.id?'1.5px solid var(--accent)':'1px solid var(--line)',
              background:pfBasisDraft===opt.id?'var(--accent-soft)':'var(--surface)',
              marginBottom:0,
            }}
          >
            <span style={{display:'flex',alignItems:'center',gap:8,fontWeight:600,fontSize:13}}>
              <input type="radio" name="pfBasis" value={opt.id} checked={pfBasisDraft===opt.id} onChange={()=>setPfBasisDraft(opt.id)} style={{width:'auto',margin:0}}/>
              {opt.title}
            </span>
            <span className="muted" style={{fontSize:12,fontWeight:400,lineHeight:1.45}}>{opt.desc}</span>
          </label>)}
        </div>
        <div style={{display:'flex',alignItems:'flex-end',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
          <div style={{display:'flex',alignItems:'flex-end',gap:12,flexWrap:'wrap'}}>
            <label style={{marginBottom:0,minWidth:220}}>
              Statutory PF wage ceiling (INR/month)
              <input type="number" min={1000} max={200000} step={500} value={pfCeilingDraft} onChange={e=>setPfCeilingDraft(e.target.value)} required/>
            </label>
            <div className="muted" style={{fontSize:12,paddingBottom:8}}>
              Example on <strong>₹40,000</strong> Basic: Statutory Cap = <strong className="mono">₹{sampleCapPf.toLocaleString('en-IN')}/mo</strong> · Full Basic = <strong className="mono">₹{sampleFullBasicPf.toLocaleString('en-IN')}/mo</strong>
            </div>
          </div>
          {canEdit&&<button type="submit" className="button primary" disabled={pfBusy}><CheckCircle2 size={14}/>{pfBusy?'Saving…':'Save PF Policy'}</button>}
        </div>
      </form>
    </Panel>}

    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
      <Tabs
        label="Salary structure sections"
        value={subTab}
        onChange={v=>setSubTab(v as typeof subTab)}
        items={[
          {id:'employees',label:`Employee Compensation (${employees.length})`},
          {id:'templates',label:`CTC Templates (${templates.length})`},
          {id:'components',label:`Pay Components (${components.length})`},
        ]}
      />
      <div className="inline-actions">
        {subTab==='employees'&&<button
          type="button"
          className={`button sm ${revealAll?'':'primary'}`}
          onClick={toggleAllReveal}
          title={revealAll?'Mask all compensation figures':'Unhide all employee salary figures'}
        >
          {revealAll?<><EyeOff size={13}/>Mask all figures</>:<><Eye size={13}/>Unhide all figures{revealedCount>0?` (${revealedCount} shown)`:''}</>}
        </button>}
        {canEdit&&<button type="button" className="button sm" onClick={()=>setPfEditorOpen(v=>!v)}><ShieldCheck size={13}/>PF Basis: {PF_BASIS_LABELS[activePfPolicy.calculationBasis]}</button>}
        <button className="button sm" onClick={()=>void reloadAll()}><RefreshCw size={13}/>Refresh</button>
        {subTab==='templates'&&canEdit&&<button className="button sm primary" onClick={()=>setEditTpl('new')}><Plus size={14}/>New CTC template</button>}
        {subTab==='components'&&canEdit&&<button className="button sm primary" onClick={()=>setNewCompOpen(true)}><Plus size={14}/>Add pay component</button>}
      </div>
    </div>

    {subTab==='employees'&&<Panel
      title="Employee salary structures"
      sub="Salary figures are masked by default for screen privacy — click the eye icon on any row to reveal an individual package, or use Unhide all figures above."
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search employee, code, template…" aria-label="Search employee compensation"/></div>
        {sites.length>1&&<label className="roster-filter-select"><Building2 size={13}/><select value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} aria-label="Filter by site"><option value="">All sites</option>{sites.map(s=><option key={s} value={s}>{s}</option>)}</select></label>}
        {depts.length>1&&<label className="roster-filter-select"><SlidersHorizontal size={13}/><select value={deptFilter} onChange={e=>setDeptFilter(e.target.value)} aria-label="Filter by department"><option value="">All departments</option>{depts.map(d=><option key={d} value={d}>{d}</option>)}</select></label>}
        <div className="mode" role="group" aria-label="Coverage filter">
          {(['all','configured','missing'] as const).map(f=><button key={f} type="button" aria-pressed={covFilter===f} onClick={()=>setCovFilter(f)}>{f==='all'?'All':f==='configured'?'Configured':'Missing'}</button>)}
        </div>
        <span className="count">{filteredEmps.length} employee(s)</span>
      </div>
      {empData.loading?<Loading/>:empData.error?<ErrorState error={empData.error} retry={empData.reload}/>:<>
        <DataGrid
          label="Employee compensation structures"
          rows={pg.list}
          rowKey={r=>r.employeeId}
          empty="No active employees match these filters."
          columns={[
            {id:'emp',label:'Employee',render:r=><><strong>{r.displayName}</strong><small className="mono">{r.employeeNumber} · {r.designationName}</small></>},
            {id:'loc',label:'Site / Dept',render:r=><>{r.siteName}<small>{r.departmentName}</small></>},
            {id:'tpl',label:'Structure',render:r=>r.structure?<>{r.structure.templateName}<small className="mono">Eff. {shortDate(r.structure.effectiveFrom)}</small></>:<Pill tone="warn">Not configured</Pill>},
            {id:'ctc',label:'Annual CTC',render:r=>{
              if(!r.structure)return <span className="muted">—</span>;
              const shown=isRowRevealed(r.employeeId);
              return <strong className={`mono ${shown?'':'muted'}`}>{shown?fmtMoney(r.structure.annualCtc,r.structure.currency):MASKED_AMOUNT}</strong>;
            }},
            {id:'gross',label:'Monthly Gross',render:r=>{
              if(!r.structure)return <span className="muted">—</span>;
              const shown=isRowRevealed(r.employeeId);
              return <span className={`mono ${shown?'':'muted'}`}>{shown?fmtMoney(r.structure.monthlyGross,r.structure.currency):MASKED_AMOUNT}</span>;
            }},
            {id:'stat',label:'PF Basis & Statutory',render:r=>r.structure?<span className="muted" style={{fontSize:12}}>
              {[r.structure.pfEnabled?`PF (${r.structure.effectivePfLabel||'On'})`:'PF Exempt',r.structure.esiEnabled&&r.structure.monthlyGross<=21000?'ESI':null,r.structure.ptEnabled?'PT':null,r.structure.taxRegime==='old'?'Old Tax':'New Tax'].filter(Boolean).join(' · ')}
            </span>:<span className="muted">—</span>},
            {id:'bank',label:'Payout Bank',render:r=>r.structure?.bankAccountMasked?<>{r.structure.bankName}<small className="mono">{r.structure.bankAccountMasked}</small></>:<span className="muted">Pending</span>},
            {id:'act',label:'Actions',render:r=>{
              const shown=isRowRevealed(r.employeeId);
              return <span className="inline-actions">
                {r.structure&&<button
                  type="button"
                  className="button sm"
                  onClick={()=>toggleRowReveal(r.employeeId)}
                  disabled={revealAll}
                  title={revealAll?'All figures are currently unhidden':shown?`Mask ${r.displayName}'s salary`:`Unhide ${r.displayName}'s salary`}
                  aria-label={shown?`Mask ${r.displayName} salary`:`Unhide ${r.displayName} salary`}
                >
                  {shown?<EyeOff size={13}/>:<Eye size={13}/>}
                </button>}
                {r.structure&&<button className="button sm" onClick={()=>setHistoryEmp(r)}><History size={13}/>History</button>}
                {canEdit&&r.structure&&<button className="button sm primary" onClick={()=>setReviseEmp(r)} title="Initiate governed CTC increment / salary revision"><TrendingUp size={13}/>Revise CTC</button>}
                {canEdit&&<button className={`button sm ${r.structure?'':'primary'}`} onClick={()=>setAssignEmp(r)} title={r.structure?'Update bank, PAN/UAN, tax regime & statutory toggles':'Assign initial CTC salary structure'}>{r.structure?<><SlidersHorizontal size={12}/>Bank &amp; Tax</>:<><Edit3 size={13}/>Assign CTC</>}</button>}
              </span>;
            }},
          ]}
        />
        <Pager p={pg}/>
      </>}
    </Panel>}

    {subTab==='templates'&&<Panel title="CTC structure templates" sub="Standardized compensation formulas reused across departments, grades, or employment types.">
      {tplData.loading?<Loading/>:tplData.error?<ErrorState error={tplData.error} retry={tplData.reload}/>:templates.length===0?
        <div className="empty-state">
          <div className="empty-state-icon"><Layers size={18}/></div>
          <h3>No CTC templates yet</h3>
          <p>Create a reusable salary template (e.g. 40% Basic, 50% HRA, Special Allowance) to speed up employee onboarding.</p>
          {canEdit&&<button className="button primary" onClick={()=>setEditTpl('new')}><Plus size={14}/>Create first template</button>}
        </div>:
        <div className="tpl-cards-grid">
          {templates.map(t=><div key={t.id} className="tpl-card">
            <div className="tpl-card-head">
              <div>
                <div className="tpl-card-code mono">{t.code}</div>
                <h4>{t.name}</h4>
              </div>
              <Pill tone={t.status==='Active'?'ok':'neutral'}>{t.status}</Pill>
            </div>
            {t.description&&<p className="tpl-card-desc">{t.description}</p>}
            <ul className="tpl-comp-list">
              {t.components.map(c=><li key={c.code}>
                <span>{c.name}</span>
                <strong className="mono">{c.calcType==='percent_of_ctc'?`${c.value}% of CTC`:c.calcType==='percent_of_basic'?`${c.value}% of Basic`:c.calcType==='balance'?'Balancing figure':fmtMoney(c.value)}</strong>
              </li>)}
            </ul>
            <div className="tpl-card-foot">
              <span className="muted" style={{fontSize:12}}>
                {[t.pf_applicable?`PF (cap ₹${t.pf_wage_ceiling.toLocaleString('en-IN')})`:'No PF',t.esi_applicable?'ESI':null,t.pt_applicable?'PT':null,`OT ${t.ot_multiplier}×`].filter(Boolean).join(' · ')}
              </span>
              <div className="inline-actions">
                <span className="muted mono" style={{fontSize:12}}>{t.assigned_count} assigned</span>
                {canEdit&&<button className="button sm" onClick={()=>setEditTpl(t)}><Edit3 size={13}/>Edit</button>}
                {canEdit&&<button className="button sm danger" title={`Delete template ${t.name}`} onClick={()=>{setErr('');setDelTarget({kind:'template',id:t.id,name:t.name,code:t.code})}}><Trash2 size={12}/>Delete</button>}
              </div>
            </div>
          </div>)}
        </div>}
    </Panel>}

    {subTab==='components'&&<Panel title="Pay components catalog" sub="Master list of company earnings, statutory deductions, and employer contributions.">
      {compData.loading?<Loading/>:compData.error?<ErrorState error={compData.error} retry={compData.reload}/>:
        <DataGrid
          label="Salary components"
          rows={components}
          rowKey={c=>c.id}
          empty="No salary components configured."
          columns={[
            {id:'code',label:'Code',render:c=><strong className="mono">{c.code}</strong>},
            {id:'name',label:'Component name',render:c=>c.name},
            {id:'cat',label:'Category',render:c=><Pill tone={c.category==='earning'?'ok':c.category==='deduction'?'warn':'info'}>{c.category==='employer_contribution'?'Employer CTC':c.category==='earning'?'Earning':'Deduction'}</Pill>},
            {id:'calc',label:'Calculation rule',render:c=><span className="mono" style={{fontSize:12}}>{c.calc_type==='percent_of_ctc'?`${c.default_value}% of CTC`:c.calc_type==='percent_of_basic'?`${c.default_value}% of Basic`:c.calc_type==='balance'?'Balancing allowance':c.calc_type==='statutory'?`Statutory (${c.default_value})`:fmtMoney(c.default_value)}</span>},
            {id:'flags',label:'Behavior',render:c=><span className="muted" style={{fontSize:12}}>{[c.taxable?'Taxable':'Non-taxable',c.prorate_on_lop?'LOP prorated':'Fixed'].join(' · ')}</span>},
            {id:'status',label:'Status',render:c=><Pill tone={c.status==='Active'?'ok':'neutral'}>{c.status}</Pill>},
            {id:'act',label:'',render:c=>canEdit&&!c.is_statutory?<span className="inline-actions">
              <button className="button sm" onClick={()=>setEditComp(c)}><Edit3 size={12}/>Edit</button>
              <button className="button sm" onClick={()=>void toggleComponent(c)}>{c.status==='Active'?'Deactivate':'Activate'}</button>
              {c.code!=='BASIC'&&<button className="button sm danger" title={`Delete ${c.name}`} onClick={()=>{setErr('');setDelTarget({kind:'component',id:c.id,name:c.name,code:c.code})}}><Trash2 size={12}/>Delete</button>}
            </span>:<span className="muted" style={{fontSize:11}}>{c.is_statutory?'System statutory':''}</span>},
          ]}
        />}
    </Panel>}

    {assignEmp&&<AssignSalaryDialog
      employee={assignEmp}
      templates={templates.filter(t=>t.status==='Active')}
      statutoryFull={features.payrollMode==='full'}
      pfPolicy={activePfPolicy}
      onClose={()=>setAssignEmp(null)}
      onSaved={async text=>{setAssignEmp(null);setMsg(text);await reloadAll()}}
    />}

    {reviseEmp&&<SingleRevisionDialog
      employees={employees}
      templates={templates.filter(t=>t.status==='Active')}
      initialEmployeeId={reviseEmp.employeeId}
      lockEmployee
      onClose={()=>setReviseEmp(null)}
      onSaved={async text=>{setReviseEmp(null);setMsg(text);notifyToast(text,'ok');await reloadAll()}}
    />}

    {historyEmp&&<SalaryHistoryDialog employee={historyEmp} initiallyRevealed={isRowRevealed(historyEmp.employeeId)} onClose={()=>setHistoryEmp(null)}/>}

    {editTpl&&<TemplateEditorDialog
      template={editTpl==='new'?null:editTpl}
      onClose={()=>setEditTpl(null)}
      onSaved={async text=>{setEditTpl(null);setMsg(text);await tplData.reload()}}
    />}

    {newCompOpen&&<AddComponentDialog
      onClose={()=>setNewCompOpen(false)}
      onSaved={async text=>{setNewCompOpen(false);setMsg(text);await compData.reload()}}
    />}

    {editComp&&<EditComponentDialog
      component={editComp}
      onClose={()=>setEditComp(null)}
      onSaved={async text=>{setEditComp(null);setMsg(text);await compData.reload()}}
    />}

    <Dialog open={!!delTarget} onClose={()=>{setDelTarget(null);setErr('')}} title={`Delete ${delTarget?.kind==='template'?'CTC template':'pay component'}`} sub={delTarget?`Permanently remove "${delTarget.name}" (${delTarget.code})? Items referenced by active structures or templates cannot be deleted.`:''} footer={<>
      <button type="button" className="button" onClick={()=>{setDelTarget(null);setErr('')}}>Cancel</button>
      <button type="button" className="button danger" disabled={delBusy} onClick={()=>void confirmDelete()}><Trash2 size={13}/>{delBusy?'Deleting…':'Delete permanently'}</button>
    </>}>
      {err&&<div className="alert error" role="alert">{err}</div>}
      {!err&&<p className="muted" style={{margin:0,fontSize:13}}>This permanently deletes the unused item and records an audit entry.</p>}
    </Dialog>
  </div>;
}

export function AssignSalaryDialog({
  employee,templates,statutoryFull,pfPolicy,panelClassName,onClose,onSaved,
}: {
  employee:EmpSalaryRow;templates:SalaryTemplate[];statutoryFull:boolean;pfPolicy:PfPolicy;panelClassName?:string;onClose:()=>void;onSaved:(msg:string)=>Promise<void>;
}){
  const cur=employee.structure;
  const [templateId,setTemplateId]=useState(cur?.templateId||templates[0]?.id||'');
  const [effectiveFrom,setEffectiveFrom]=useState(new Date().toISOString().slice(0,10));
  const [annualCtc,setAnnualCtc]=useState(String(cur?.annualCtc||1200000));
  const [pfEnabled,setPfEnabled]=useState(cur?cur.pfEnabled:true);
  const [pfBasis,setPfBasis]=useState<EmpPfBasis>(
    cur?.pfBasis && cur.pfBasis!=='inherit'
      ? cur.pfBasis
      : cur
        ? (cur.pfCapped?'statutory_ceiling':'full_basic')
        : 'statutory_ceiling'
  );
  const pfCapped=pfBasis!=='full_basic';
  const [esiEnabled,setEsiEnabled]=useState(cur?cur.esiEnabled:true);
  const [ptEnabled,setPtEnabled]=useState(cur?cur.ptEnabled:true);
  const [taxRegime,setTaxRegime]=useState<'new'|'old'>(cur?.taxRegime||'new');
  const [tdsOverride,setTdsOverride]=useState(cur?.monthlyTdsOverride!==null&&cur?.monthlyTdsOverride!==undefined?String(cur.monthlyTdsOverride):'');
  const [otMultiplier,setOtMultiplier]=useState(String(cur?.otMultiplier||1.5));
  const [bankName,setBankName]=useState(cur?.bankName||'');
  const [bankAccountNo,setBankAccountNo]=useState(cur?.bankAccountNo||'');
  const [bankIfsc,setBankIfsc]=useState(cur?.bankIfsc||'');
  const [panNumber,setPanNumber]=useState(cur?.panNumber||'');
  const [uanNumber,setUanNumber]=useState(cur?.uanNumber||'');
  const [reason,setReason]=useState(cur?'Annual compensation revision':'Initial CTC assignment');
  const [preview,setPreview]=useState<PreviewResult|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  // Auto-sync template statutory defaults when switching template
  function handleTemplateChange(nextId:string){
    setTemplateId(nextId);
    const tpl=templates.find(t=>t.id===nextId);
    if(tpl){
      setPfEnabled(tpl.pf_applicable);
      setEsiEnabled(tpl.esi_applicable);
      setPtEnabled(tpl.pt_applicable);
      setOtMultiplier(String(tpl.ot_multiplier||1.5));
    }
  }

  useEffect(()=>{
    const ctc=Number(annualCtc);
    if(!Number.isFinite(ctc)||ctc<=0){setPreview(null);return}
    let alive=true;
    const t=setTimeout(()=>{
      api<PreviewResult>('/salary/preview',{
        method:'POST',
        body:JSON.stringify({
          annualCtc:ctc,
          templateId:templateId||undefined,
          pfEnabled,pfCapped,pfBasis,esiEnabled,ptEnabled,taxRegime,
          monthlyTdsOverride:tdsOverride.trim()===''?null:Number(tdsOverride),
        }),
      }).then(r=>{if(alive)setPreview(r)}).catch(()=>{});
    },180);
    return()=>{alive=false;clearTimeout(t)};
  },[annualCtc,templateId,pfEnabled,pfCapped,pfBasis,esiEnabled,ptEnabled,taxRegime,tdsOverride]);

  async function submit(e:FormEvent){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      await api(`/salary/employees/${employee.employeeId}`,{
        method:'POST',
        body:JSON.stringify({
          templateId:templateId||undefined,
          effectiveFrom,
          annualCtc:Number(annualCtc),
          currency:'INR',
          payBasis:'monthly',
          pfEnabled,pfCapped,pfBasis,esiEnabled,ptEnabled,taxRegime,
          monthlyTdsOverride:tdsOverride.trim()===''?null:Number(tdsOverride),
          otMultiplier:Number(otMultiplier)||1.5,
          bankName,bankAccountNo,bankIfsc,panNumber,uanNumber,
          revisionReason:reason,
        }),
      });
      await onSaved(`Salary structure saved for ${employee.displayName}.`);
    }catch(ex){
      setErr((ex as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <Dialog
    open={true}
    onClose={onClose}
    wide
    panelClassName={panelClassName}
    title={cur?`Salary, bank & statutory profile · ${employee.displayName}`:`Assign salary structure · ${employee.displayName}`}
    sub={`${employee.employeeNumber} · ${employee.designationName} · ${employee.siteName}`}
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button className="button primary" form="assign-salary-form" disabled={busy}><CheckCircle2 size={14}/>{busy?'Saving…':cur?'Save settings & bank':'Assign salary structure'}</button>
    </>}
  >
    <form id="assign-salary-form" onSubmit={submit}>
      <div className="salary-calc-split">
        <div className="stack">
          <div className="form-section">
            <h4>Package &amp; template</h4>
            <div className="form-grid-2">
              <label>CTC template
                <select value={templateId} onChange={e=>handleTemplateChange(e.target.value)}>
                  <option value="">Default 40% Basic / 50% HRA</option>
                  {templates.map(t=><option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
                </select>
              </label>
              <label>Effective from
                <input type="date" value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)} required/>
              </label>
              <label>Annual CTC (INR)
                <input type="number" min={12000} max={500000000} step={1000} value={annualCtc} onChange={e=>setAnnualCtc(e.target.value)} required/>
              </label>
              <label>Overtime multiplier
                <input type="number" min={1} max={4} step={0.25} value={otMultiplier} onChange={e=>setOtMultiplier(e.target.value)} required/>
              </label>
            </div>
            <label>Revision / assignment reason
              <input value={reason} onChange={e=>setReason(e.target.value)} maxLength={400} placeholder="Annual increment, promotion, or initial offer"/>
            </label>
          </div>

          <div className="form-section">
            <h4>Statutory &amp; tax settings {!statutoryFull&&<span className="muted" style={{fontWeight:400,textTransform:'none'}}>(Basic salary mode: statutory auto-deductions paused)</span>}</h4>
            <div className="form-grid-2">
              <label>Income tax regime
                <select value={taxRegime} onChange={e=>setTaxRegime(e.target.value as 'new'|'old')}>
                  <option value="new">New Tax Regime (default)</option>
                  <option value="old">Old Tax Regime (80C/HRA)</option>
                </select>
              </label>
              <label>Monthly TDS override (optional)
                <input type="number" min={0} step={100} value={tdsOverride} onChange={e=>setTdsOverride(e.target.value)} placeholder="Auto-calculated from slab"/>
              </label>
            </div>
            <div style={{display:'grid',gap:8,marginTop:4}}>
              <label className="chk-inline"><input type="checkbox" checked={pfEnabled} onChange={e=>setPfEnabled(e.target.checked)}/>Provident Fund (12% Employee + 12% Employer)</label>
              {pfEnabled&&pfPolicy.calculationBasis==='employee_specific'&&(
                <label style={{marginLeft:20,marginBottom:2}}>
                  Employee PF Calculation Basis
                  <select value={pfBasis} onChange={e=>setPfBasis(e.target.value as EmpPfBasis)}>
                    <option value="statutory_ceiling">PF Restricted to Statutory Limit (₹{pfPolicy.wageCeiling.toLocaleString('en-IN')})</option>
                    <option value="full_basic">PF on Actual Full Basic Salary</option>
                  </select>
                </label>
              )}
              {pfEnabled&&pfPolicy.calculationBasis!=='employee_specific'&&(
                <div className="muted" style={{marginLeft:20,fontSize:12}}>
                  Company PF basis active: <strong>{pfPolicy.calculationBasis==='full_basic'?'Full Basic Salary (12% uncapped)':`EPF Statutory Wage Ceiling (₹${pfPolicy.wageCeiling.toLocaleString('en-IN')}/mo cap)`}</strong>
                </div>
              )}
              <label className="chk-inline"><input type="checkbox" checked={esiEnabled} onChange={e=>setEsiEnabled(e.target.checked)}/>ESI applicable when monthly gross ≤ ₹21,000</label>
              <label className="chk-inline"><input type="checkbox" checked={ptEnabled} onChange={e=>setPtEnabled(e.target.checked)}/>Professional Tax (₹200/month above threshold)</label>
            </div>
          </div>

          <div className="form-section">
            <h4>Bank &amp; compliance profile (for payslips &amp; NEFT payout)</h4>
            <div className="form-grid-2">
              <label>Bank name<input value={bankName} onChange={e=>setBankName(e.target.value)} placeholder="HDFC Bank" maxLength={120}/></label>
              <label>Account number<input value={bankAccountNo} onChange={e=>setBankAccountNo(e.target.value)} placeholder={cur?.bankAccountMasked&&!cur?.bankAccountNo?`Keep existing (${cur.bankAccountMasked})`:'50100482910421'} maxLength={64}/></label>
              <label>IFSC code<input value={bankIfsc} onChange={e=>setBankIfsc(e.target.value.toUpperCase())} placeholder="HDFC0000148" maxLength={32}/></label>
              <label>PAN number<input value={panNumber} onChange={e=>setPanNumber(e.target.value.toUpperCase())} placeholder="ABKPK4821M" maxLength={32}/></label>
              <label>UAN (Provident Fund)<input value={uanNumber} onChange={e=>setUanNumber(e.target.value)} placeholder="101482910421" maxLength={32}/></label>
            </div>
          </div>
        </div>

        <div className="salary-preview-pane">
          <div className="salary-preview-head">
            <span>Live monthly breakdown</span>
            <strong className="mono">{preview?fmtMoney(preview.estimatedNetPay):'—'}</strong>
            <small>Estimated monthly net take-home</small>
          </div>
          {!preview?<div className="muted" style={{padding:16,fontSize:12}}>Enter a valid annual CTC to preview earnings and deductions.</div>:<>
            <div className="salary-preview-block">
              <h5>Earnings ({fmtMoney(preview.monthlyGross)}/mo)</h5>
              <ul>{preview.earnings.map(x=><li key={x.code}><span>{x.name}</span><strong className="mono">{fmtMoney(x.monthlyAmount)}</strong></li>)}</ul>
            </div>
            <div className="salary-preview-block">
              <h5>Employee deductions ({fmtMoney(preview.totalDeductions)}/mo)</h5>
              {preview.deductions.length===0?<p className="muted" style={{margin:0,fontSize:12}}>None applicable.</p>:
                <ul>{preview.deductions.map(x=><li key={x.code}><span>{x.name}</span><strong className="mono tone-warn">−{fmtMoney(x.amount)}</strong></li>)}</ul>}
            </div>
            <div className="salary-preview-block">
              <h5>Employer contributions ({fmtMoney(preview.totalEmployerContrib)}/mo)</h5>
              {preview.employerContributions.length===0?<p className="muted" style={{margin:0,fontSize:12}}>None applicable.</p>:
                <ul>{preview.employerContributions.map(x=><li key={x.code}><span>{x.name}</span><strong className="mono">{fmtMoney(x.amount)}</strong></li>)}</ul>}
            </div>
            <div className="salary-preview-total">
              <span>Total Monthly CTC</span>
              <strong className="mono">{fmtMoney(preview.monthlyCtc)}</strong>
            </div>
          </>}
        </div>
      </div>
      {err&&<div className="alert error" role="alert" style={{marginTop:10,marginBottom:0}}>{err}</div>}
    </form>
  </Dialog>;
}

function SalaryHistoryDialog({employee,initiallyRevealed=false,onClose}:{employee:EmpSalaryRow;initiallyRevealed?:boolean;onClose:()=>void}){
  const hist=useData(()=>api<HistoryEntry[]>(`/salary/employees/${employee.employeeId}/history`),[employee.employeeId]);
  const [shown,setShown]=useState(initiallyRevealed);
  return <Dialog open={true} onClose={onClose} wide title={`Compensation history · ${employee.displayName}`} sub={`${employee.employeeNumber} · ${employee.designationName} · Effective-dated CTC records`} footer={<button type="button" className="button" onClick={onClose}>Close</button>}>
    <div style={{display:'flex',justifyContent:'flex-end',marginBottom:10}}>
      <button type="button" className="button sm" onClick={()=>setShown(v=>!v)}>
        {shown?<><EyeOff size={13}/>Mask figures</>:<><Eye size={13}/>Unhide figures</>}
      </button>
    </div>
    {hist.loading?<Loading/>:hist.error?<ErrorState error={hist.error}/>:
      <div className="stack">
        {(hist.data||[]).map(h=><div key={h.id} className="form-section" style={{marginBottom:0}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:8}}>
            <div>
              <strong style={{fontSize:14}} className="mono">{shown?`${fmtMoney(h.annual_ctc,h.currency)} / yr`:MASKED_AMOUNT}</strong>
              <span className="muted" style={{fontSize:12,marginLeft:8}}>({shown?`${fmtMoney(h.monthly_gross,h.currency)}/mo gross`:MASKED_AMOUNT} · {h.template_name||'Custom'})</span>
            </div>
            <div className="inline-actions">
              <span className="mono muted" style={{fontSize:12}}>{shortDate(h.effective_from)} → {h.effective_to?shortDate(h.effective_to):'Present'}</span>
              <Pill tone={h.status==='Active'?'ok':'neutral'}>{h.status}</Pill>
            </div>
          </div>
          {h.revision_reason&&<p className="muted" style={{margin:'2px 0 6px',fontSize:12}}>{h.revision_reason}</p>}
          <div className="table-scroll">
            <table>
              <thead><tr><th>Earning component</th><th className="num">Monthly</th><th className="num">Annual</th></tr></thead>
              <tbody>
                {h.components.map(c=><tr key={c.code}><td>{c.name}</td><td className="num mono">{shown?fmtMoney(c.monthlyAmount,h.currency):MASKED_AMOUNT}</td><td className="num mono">{shown?fmtMoney(c.monthlyAmount*12,h.currency):MASKED_AMOUNT}</td></tr>)}
              </tbody>
            </table>
          </div>
        </div>)}
      </div>}
  </Dialog>;
}

function TemplateEditorDialog({template,onClose,onSaved}:{template:SalaryTemplate|null;onClose:()=>void;onSaved:(msg:string)=>Promise<void>}){
  const [code,setCode]=useState(template?.code||'');
  const [name,setName]=useState(template?.name||'');
  const [desc,setDesc]=useState(template?.description||'');
  const [pf,setPf]=useState(template?template.pf_applicable:true);
  const [pfCap,setPfCap]=useState(String(template?.pf_wage_ceiling??15000));
  const [esi,setEsi]=useState(template?template.esi_applicable:true);
  const [pt,setPt]=useState(template?template.pt_applicable:true);
  const [ot,setOt]=useState(String(template?.ot_multiplier??1.5));
  const [rows,setRows]=useState<TemplateComponent[]>(template?.components?.length?template.components:DEFAULT_TPL_ROWS);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  function updateRow(idx:number,patch:Partial<TemplateComponent>){
    setRows(prev=>prev.map((r,i)=>i===idx?{...r,...patch}:r));
  }
  function addRow(){
    setRows(prev=>[...prev,{code:`ALW${prev.length+1}`,name:'Custom Allowance',calcType:'fixed',value:1000,prorateOnLop:true}]);
  }
  function removeRow(idx:number){
    setRows(prev=>prev.filter((_,i)=>i!==idx));
  }

  async function submit(e:FormEvent){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      const payload={
        code:code.trim().toUpperCase(),name:name.trim(),description:desc.trim(),
        pfApplicable:pf,pfWageCeiling:Number(pfCap)||0,esiApplicable:esi,ptApplicable:pt,otMultiplier:Number(ot)||1.5,
        status:template?.status||'Active',
        components:rows.map(r=>({...r,value:Number(r.value)||0})),
      };
      if(template){
        await api(`/salary/templates/${template.id}`,{method:'PUT',body:JSON.stringify(payload)});
        await onSaved(`Updated CTC template "${name}".`);
      }else{
        await api('/salary/templates',{method:'POST',body:JSON.stringify(payload)});
        await onSaved(`Created CTC template "${name}".`);
      }
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  return <Dialog open={true} onClose={onClose} wide title={template?`Edit template · ${template.name}`:'Create CTC template'} sub="Define percentage and fixed earning rules plus statutory applicability." footer={<>
    <button type="button" className="button" onClick={onClose}>Cancel</button>
    <button className="button primary" form="tpl-editor-form" disabled={busy}>{busy?'Saving…':template?'Save template':'Create template'}</button>
  </>}>
    <form id="tpl-editor-form" onSubmit={submit}>
      <div className="form-section">
        <h4>Template profile</h4>
        <div className="form-grid-2">
          <label>Template code<input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} disabled={!!template} placeholder="GRADE-L3" required maxLength={32}/></label>
          <label>Template name<input value={name} onChange={e=>setName(e.target.value)} placeholder="Mid-Level Salaried Package" required maxLength={140}/></label>
        </div>
        <label>Description<input value={desc} onChange={e=>setDesc(e.target.value)} placeholder="Who this CTC structure applies to" maxLength={400}/></label>
      </div>
      <div className="form-section">
        <h4>Statutory defaults</h4>
        <div className="form-grid-2">
          <label>PF wage ceiling (INR/month)<input type="number" min={0} step={500} value={pfCap} onChange={e=>setPfCap(e.target.value)}/></label>
          <label>Overtime rate multiplier<input type="number" min={1} max={4} step={0.25} value={ot} onChange={e=>setOt(e.target.value)}/></label>
        </div>
        <div style={{display:'flex',gap:18,flexWrap:'wrap',marginTop:4}}>
          <label className="chk-inline"><input type="checkbox" checked={pf} onChange={e=>setPf(e.target.checked)}/>PF applicable</label>
          <label className="chk-inline"><input type="checkbox" checked={esi} onChange={e=>setEsi(e.target.checked)}/>ESI applicable</label>
          <label className="chk-inline"><input type="checkbox" checked={pt} onChange={e=>setPt(e.target.checked)}/>Professional Tax</label>
        </div>
      </div>
      <div className="form-section">
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <h4>Earning components</h4>
          <button type="button" className="button sm" onClick={addRow}><Plus size={13}/>Add row</button>
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Code</th><th>Name</th><th>Rule</th><th>Value</th><th>Prorate</th><th/></tr></thead>
            <tbody>
              {rows.map((r,idx)=><tr key={idx}>
                <td><input value={r.code} onChange={e=>updateRow(idx,{code:e.target.value.toUpperCase()})} style={{minWidth:76}} required/></td>
                <td><input value={r.name} onChange={e=>updateRow(idx,{name:e.target.value})} style={{minWidth:150}} required/></td>
                <td><select value={r.calcType} onChange={e=>updateRow(idx,{calcType:e.target.value as TemplateComponent['calcType']})}>
                  <option value="percent_of_ctc">% of CTC</option>
                  <option value="percent_of_basic">% of Basic</option>
                  <option value="fixed">Fixed monthly</option>
                  <option value="balance">Balancing remainder</option>
                </select></td>
                <td><input type="number" min={0} step={0.5} disabled={r.calcType==='balance'} value={r.value} onChange={e=>updateRow(idx,{value:Number(e.target.value)})} style={{width:86}}/></td>
                <td><input type="checkbox" checked={r.prorateOnLop} onChange={e=>updateRow(idx,{prorateOnLop:e.target.checked})} aria-label="Prorate on LOP"/></td>
                <td>{rows.length>1&&<button type="button" className="button sm" onClick={()=>removeRow(idx)}>Remove</button>}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>
      {err&&<div className="alert error" role="alert" style={{marginBottom:0}}>{err}</div>}
    </form>
  </Dialog>;
}

function AddComponentDialog({onClose,onSaved}:{onClose:()=>void;onSaved:(msg:string)=>Promise<void>}){
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      const fd=new FormData(e.currentTarget);
      await api('/salary/components',{
        method:'POST',
        body:JSON.stringify({
          code:String(fd.get('code')||''),
          name:String(fd.get('name')||''),
          category:String(fd.get('category')||'earning'),
          calcType:String(fd.get('calcType')||'fixed'),
          defaultValue:Number(fd.get('defaultValue')||0),
          taxable:fd.has('taxable'),
          prorateOnLop:fd.has('prorate'),
        }),
      });
      await onSaved(`Added pay component "${fd.get('name')}".`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }
  return <Dialog open={true} onClose={onClose} title="Add pay component" sub="Add a custom earning, allowance, or deduction to the company pay catalog." footer={<>
    <button type="button" className="button" onClick={onClose}>Cancel</button>
    <button className="button primary" form="add-comp-form" disabled={busy}>{busy?'Saving…':'Add component'}</button>
  </>}>
    <form id="add-comp-form" onSubmit={submit}>
      <div className="form-section">
        <h4>Component details</h4>
        <div className="form-grid-2">
          <label>Code<input name="code" placeholder="TEL_ALW" required maxLength={32}/></label>
          <label>Name<input name="name" placeholder="Internet & Telephone Allowance" required maxLength={120}/></label>
          <label>Category<select name="category" defaultValue="earning"><option value="earning">Earning</option><option value="deduction">Deduction</option><option value="employer_contribution">Employer contribution</option></select></label>
          <label>Calculation rule<select name="calcType" defaultValue="fixed"><option value="fixed">Fixed monthly amount</option><option value="percent_of_ctc">% of CTC</option><option value="percent_of_basic">% of Basic</option></select></label>
          <label>Default value<input type="number" name="defaultValue" min={0} step={1} defaultValue={1500}/></label>
        </div>
        <div style={{display:'flex',gap:18,marginTop:4}}>
          <label className="chk-inline"><input type="checkbox" name="taxable" defaultChecked/>Taxable</label>
          <label className="chk-inline"><input type="checkbox" name="prorate" defaultChecked/>Prorate on Loss of Pay</label>
        </div>
      </div>
      {err&&<div className="alert error" role="alert" style={{marginBottom:0}}>{err}</div>}
    </form>
  </Dialog>;
}

function EditComponentDialog({component,onClose,onSaved}:{component:SalaryComponent;onClose:()=>void;onSaved:(msg:string)=>Promise<void>}){
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setErr('');setBusy(true);
    try{
      const fd=new FormData(e.currentTarget);
      await api(`/salary/components/${component.id}`,{
        method:'PATCH',
        body:JSON.stringify({
          name:String(fd.get('name')||'').trim(),
          defaultValue:Number(fd.get('defaultValue')||0),
          taxable:fd.has('taxable'),
          prorateOnLop:fd.has('prorate'),
        }),
      });
      await onSaved(`Updated pay component "${fd.get('name')}".`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }
  return <Dialog open={true} onClose={onClose} title={`Edit pay component · ${component.code}`} sub="Update display label, default value, taxability, or LOP proration." footer={<>
    <button type="button" className="button" onClick={onClose}>Cancel</button>
    <button className="button primary" form="edit-comp-form" disabled={busy}>{busy?'Saving…':'Save changes'}</button>
  </>}>
    <form id="edit-comp-form" onSubmit={submit}>
      <div className="form-section">
        <h4>Component rules</h4>
        <div className="form-grid-2">
          <label>Name<input name="name" defaultValue={component.name} required maxLength={120}/></label>
          <label>Default value<input type="number" name="defaultValue" min={0} step={0.5} defaultValue={component.default_value}/></label>
        </div>
        <div style={{display:'flex',gap:18,marginTop:4}}>
          <label className="chk-inline"><input type="checkbox" name="taxable" defaultChecked={Boolean(component.taxable)}/>Taxable</label>
          <label className="chk-inline"><input type="checkbox" name="prorate" defaultChecked={Boolean(component.prorate_on_lop)}/>Prorate on Loss of Pay</label>
        </div>
      </div>
      {err&&<div className="alert error" role="alert" style={{marginBottom:0}}>{err}</div>}
    </form>
  </Dialog>;
}
