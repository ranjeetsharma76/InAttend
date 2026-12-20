import {ArrowRight,Building2,CalendarClock,Check,CheckCircle2,Clock3,Copy,Eye,EyeOff,FileText,Fingerprint,KeyRound,RefreshCw,Settings2,ShieldCheck,SkipForward,Smartphone,Sparkles,UserCheck,UserPlus,Wallet} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {useApp} from '../lib/context';
import {ymd} from '../lib/time';
import {DobInput} from './DobInput';
import {Dialog,Pill} from './ui';
import {EmployeeDocumentsPanel} from '../features/DocumentsLetters';

type Site={id:string;code:string;name:string;time_zone:string;status:string};
type Master={id:string;kind:string;code:string;name:string;parent_id:string|null;status:string};
type CodeSeries={prefix:string;nextNumber:number;padding:number;previewCode:string;existingCount:number};
type DirEmployee={id:string;employee_number:string;display_name:string;is_manager:boolean;status:string};
type SalaryTemplate={id:string;code:string;name:string;status:string;pf_applicable:boolean;esi_applicable:boolean;pt_applicable:boolean;ot_multiplier:number};
type PfPolicy={calculationBasis:'statutory_ceiling'|'full_basic'|'employee_specific';wageCeiling:number};
type SalaryPreview={
  monthlyGross:number;estimatedNetPay:number;totalDeductions:number;
  pfPolicyApplied?:{basisUsed:'statutory_ceiling'|'full_basic'|'exempt';capped:boolean;ceiling:number;label:string};
  deductions:{code:string;name:string;amount:number}[];
};
type ShiftMaster={id:string;code:string;name:string;start_time:string;end_time:string;overnight:boolean;status:string};
type AccessMode='ess_now'|'preboarding_doj'|'biometric_whatsapp_only';
type StepKey='intake'|'salary'|'documents';

function fmtMoney(n:number){
  return `₹${Math.round(n||0).toLocaleString('en-IN')}`;
}

function generateStrongPassword():string{
  const upper='ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower='abcdefghijkmnopqrstuvwxyz';
  const digits='23456789';
  const symbols='!@#$%&*';
  const all=upper+lower+digits+symbols;
  const pick=(s:string)=>s[Math.floor(Math.random()*s.length)];
  const chars=[pick(upper),pick(upper),pick(lower),pick(lower),pick(digits),pick(digits),pick(symbols),pick(symbols)];
  while(chars.length<12)chars.push(pick(all));
  for(let i=chars.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [chars[i],chars[j]]=[chars[j],chars[i]];
  }
  return chars.join('');
}

function suggestUsername(email:string,firstName:string,lastName:string):string{
  const e=email.trim().toLowerCase();
  if(e.includes('@')){
    const local=e.split('@')[0].replace(/[^a-z0-9._-]/g,'');
    if(local.length>=3)return local.slice(0,40);
  }
  const base=[firstName,lastName].filter(Boolean).join('.').toLowerCase().replace(/[^a-z0-9.]/g,'');
  return base.length>=3?base.slice(0,40):`${base||'emp'}${Math.floor(100+Math.random()*900)}`;
}

function buildShiftDates(startIso:string):string[]{
  const start=new Date(`${startIso}T00:00:00Z`);
  if(!Number.isFinite(start.getTime()))return [];
  const out:string[]=[];
  const d=new Date(start);
  let guard=0;
  while(out.length<7&&guard<14){
    if(d.getUTCDay()!==0)out.push(d.toISOString().slice(0,10));
    d.setUTCDate(d.getUTCDate()+1);
    guard++;
  }
  return out;
}

const ACCESS_OPTIONS:{id:AccessMode;title:string;sub:string;badge:string}[]=[
  {id:'ess_now',title:'Activate ESS Login Now',sub:'Active immediately with self-service portal login.',badge:'Immediate'},
  {id:'preboarding_doj',title:'Preboarding (Activate on DOJ)',sub:'Starts in Upcoming Joiners; auto-activates on joining date.',badge:'Preboarding'},
  {id:'biometric_whatsapp_only',title:'Biometric / WhatsApp Only',sub:'No web login needed; tracks via Biometric/Kiosk & WhatsApp.',badge:'Field / Plant'},
];

export function EmployeeOnboardingWizard({
  open,
  onClose,
  onCompleted,
  onOpen360,
  onOpenReadiness,
  sites,
  masters,
}:{
  open:boolean;
  onClose:()=>void;
  onCompleted:()=>void;
  onOpen360:(employeeId:string)=>void;
  onOpenReadiness?:(employeeId:string)=>void;
  sites:Site[];
  masters:Master[];
}){
  const {can,features,moduleOn,companyName}=useApp();
  const activeSites=useMemo(()=>sites.filter(s=>s.status==='Active'),[sites]);
  const opts=(kind:string)=>masters.filter(m=>m.kind===kind&&m.status==='Active');
  const adv=features.setupMode==='advanced';
  const showMaster=(k:string)=>adv||opts(k).length>0;

  const canAccount=can('access.employees');
  const canEditSalary=can('payroll.prepare')||can('payroll.close');
  const salaryModeActive=moduleOn('payroll')&&['basic','full'].includes(features.payrollMode);
  const canSalary=salaryModeActive&&canEditSalary;
  const canShift=moduleOn('shifts')&&can('attendance.write');

  const steps=useMemo(()=>{
    const list:{key:StepKey;label:string;optional?:boolean}[]=[{key:'intake',label:'Intake & Access'}];
    if(canSalary)list.push({key:'salary',label:'Salary & PF',optional:true});
    list.push({key:'documents',label:'Documents & Finish',optional:true});
    return list;
  },[canSalary]);

  const [step,setStep]=useState<StepKey>('intake');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [notice,setNotice]=useState('');

  // Created employee state
  const [created,setCreated]=useState<{id:string;employeeNumber:string;displayName:string;email:string;hireDate:string;status:string;accessMode:AccessMode}|null>(null);
  const [doneFlags,setDoneFlags]=useState<{account:boolean;manager:boolean;salary:boolean;shift:boolean}>({account:false,manager:false,salary:false,shift:false});
  const [createdCreds,setCreatedCreds]=useState<{username:string;password:string;role:string;notifiedGroups?:string[]}|null>(null);
  const [copiedCreds,setCopiedCreds]=useState(false);

  // Code series
  const [series,setSeries]=useState<CodeSeries|null>(null);
  const [seriesOpen,setSeriesOpen]=useState(false);
  const [seriesPrefix,setSeriesPrefix]=useState('EMP-');
  const [seriesNext,setSeriesNext]=useState('1001');
  const [seriesPadding,setSeriesPadding]=useState('4');
  const [seriesSaving,setSeriesSaving]=useState(false);

  // Section 1: Identity & Contact
  const [employeeNumber,setEmployeeNumber]=useState('');
  const [codeManual,setCodeManual]=useState(false);
  const [firstName,setFirstName]=useState('');
  const [lastName,setLastName]=useState('');
  const [email,setEmail]=useState('');
  const [phone,setPhone]=useState('');
  const [hireDate,setHireDate]=useState(()=>ymd(new Date()));
  const [employmentTypeId,setEmploymentTypeId]=useState('');
  const [dateOfBirth,setDateOfBirth]=useState('');

  // Section 2: Site & Attendance Defaults
  const [siteId,setSiteId]=useState('');
  const [departmentId,setDepartmentId]=useState('');
  const [designationId,setDesignationId]=useState('');
  const [costCentreId,setCostCentreId]=useState('');
  const [managerEmployeeId,setManagerEmployeeId]=useState('');
  const [workModeDefault,setWorkModeDefault]=useState('Site');
  const [shiftMasterId,setShiftMasterId]=useState('');
  const [autoPublishShift,setAutoPublishShift]=useState(true);
  const [biometricCode,setBiometricCode]=useState('');

  // Reference data loaded once when opened
  const [managers,setManagers]=useState<DirEmployee[]>([]);
  const [shiftMasters,setShiftMasters]=useState<ShiftMaster[]>([]);
  const [leaveSummary,setLeaveSummary]=useState<{types:number;holidays:number}>({types:0,holidays:0});

  // Section 3: Access Mode (3 Options)
  const [accessMode,setAccessMode]=useState<AccessMode>('ess_now');
  const [provisionPreboardingLogin,setProvisionPreboardingLogin]=useState(true);
  const [username,setUsername]=useState('');
  const [usernameEdited,setUsernameEdited]=useState(false);
  const [password,setPassword]=useState('');
  const [showPwd,setShowPwd]=useState(false);
  const [loginRole,setLoginRole]=useState<'employee'|'manager'>('employee');
  const [mfaPolicy,setMfaPolicy]=useState<'inherit'|'required'|'exempt'>('inherit');
  const [notifyEmployee,setNotifyEmployee]=useState(true);

  // Step 2: Salary & PF
  const [templates,setTemplates]=useState<SalaryTemplate[]>([]);
  const [pfPolicy,setPfPolicy]=useState<PfPolicy>({calculationBasis:'statutory_ceiling',wageCeiling:15000});
  const [templateId,setTemplateId]=useState('');
  const [annualCtc,setAnnualCtc]=useState('900000');
  const [effectiveFrom,setEffectiveFrom]=useState(()=>ymd(new Date()));
  const [pfEnabled,setPfEnabled]=useState(true);
  const [pfBasis,setPfBasis]=useState<'statutory_ceiling'|'full_basic'>('statutory_ceiling');
  const [esiEnabled,setEsiEnabled]=useState(true);
  const [ptEnabled,setPtEnabled]=useState(true);
  const [taxRegime,setTaxRegime]=useState<'new'|'old'>('new');
  const [bankName,setBankName]=useState('');
  const [bankAccountNo,setBankAccountNo]=useState('');
  const [bankIfsc,setBankIfsc]=useState('');
  const [panNumber,setPanNumber]=useState('');
  const [uanNumber,setUanNumber]=useState('');
  const [salaryPreview,setSalaryPreview]=useState<SalaryPreview|null>(null);

  const shouldCreateLogin=canAccount&&(accessMode==='ess_now'||(accessMode==='preboarding_doj'&&provisionPreboardingLogin));

  // Auto-suggest username while user types name/email unless manually edited
  useEffect(()=>{
    if(usernameEdited)return;
    if(email.trim()||firstName.trim()){
      setUsername(suggestUsername(email,firstName,lastName));
    }
  },[email,firstName,lastName,usernameEdited]);

  // Reset & load reference data whenever opened
  useEffect(()=>{
    if(!open)return;
    setStep('intake');
    setErr('');
    setNotice('');
    setCreated(null);
    setDoneFlags({account:false,manager:false,salary:false,shift:false});
    setCreatedCreds(null);
    setCopiedCreds(false);
    setSeriesOpen(false);
    setCodeManual(false);
    setFirstName('');
    setLastName('');
    setDateOfBirth('');
    setHireDate(ymd(new Date()));
    setEmail('');
    setPhone('');
    setWorkModeDefault('Site');
    setSiteId(activeSites[0]?.id||'');
    setDepartmentId('');
    setDesignationId('');
    setCostCentreId('');
    setEmploymentTypeId('');
    setManagerEmployeeId('');
    setBiometricCode('');
    setAutoPublishShift(true);
    setAccessMode('ess_now');
    setProvisionPreboardingLogin(true);
    setUsername('');
    setUsernameEdited(false);
    setPassword(generateStrongPassword());
    setShowPwd(false);
    setLoginRole('employee');
    setMfaPolicy('inherit');
    setNotifyEmployee(true);
    setAnnualCtc('900000');
    setEffectiveFrom(ymd(new Date()));
    setPfEnabled(true);
    setPfBasis('statutory_ceiling');
    setTaxRegime('new');
    setBankName('');
    setBankAccountNo('');
    setBankIfsc('');
    setPanNumber('');
    setUanNumber('');
    setSalaryPreview(null);

    let alive=true;
    api<CodeSeries>('/org/employee-code-series').then(s=>{
      if(!alive)return;
      setSeries(s);
      setEmployeeNumber(s.previewCode);
      setSeriesPrefix(s.prefix);
      setSeriesNext(String(s.nextNumber));
      setSeriesPadding(String(s.padding));
    }).catch(()=>{});

    if(canAccount){
      api<{employees:DirEmployee[]}>('/access/directory').then(d=>{
        if(!alive)return;
        setManagers((d.employees||[]).filter(e=>e.is_manager&&e.status==='Active'));
      }).catch(()=>{});
    }
    if(canShift){
      api<ShiftMaster[]>('/shifts/masters').then(list=>{
        if(!alive)return;
        const act=(list||[]).filter(m=>m.status==='Active');
        setShiftMasters(act);
        if(act.length){
          const preferred=act.find(m=>/^(gen|general|day)/i.test(m.code)||/\b(general|day)\b/i.test(m.name))||act[0];
          setShiftMasterId(preferred.id);
        }
      }).catch(()=>{});
    }
    Promise.all([
      api<{id:string;status?:string}[]>('/leave/types').catch(()=>[]),
      api<{holidays?:unknown[]}>('/leave/calendar').catch(()=>({holidays:[]})),
    ]).then(([types,cal])=>{
      if(!alive)return;
      setLeaveSummary({
        types:(types||[]).filter(t=>!t.status||t.status==='Active').length,
        holidays:(cal?.holidays||[]).length,
      });
    });

    return()=>{alive=false};
  },[open,activeSites,canAccount,canShift]);

  // Lazy load salary templates only if user enters Salary step
  useEffect(()=>{
    if(!open||step!=='salary'||!canSalary)return;
    let alive=true;
    Promise.all([
      api<SalaryTemplate[]>('/salary/templates').catch(()=>[]),
      api<PfPolicy>('/salary/pf-policy').catch(()=>({calculationBasis:'statutory_ceiling' as const,wageCeiling:15000})),
    ]).then(([tpls,pol])=>{
      if(!alive)return;
      const activeTpls=tpls.filter(t=>t.status==='Active');
      setTemplates(activeTpls);
      setPfPolicy(pol);
      if(activeTpls.length&&!templateId){
        const t=activeTpls[0];
        setTemplateId(t.id);
        setPfEnabled(t.pf_applicable);
        setEsiEnabled(t.esi_applicable);
        setPtEnabled(t.pt_applicable);
      }
      if(pol.calculationBasis==='full_basic')setPfBasis('full_basic');
      else if(pol.calculationBasis==='statutory_ceiling')setPfBasis('statutory_ceiling');
    });
    return()=>{alive=false};
  },[open,step,canSalary,templateId]);

  useEffect(()=>{
    if(!open||step!=='salary'||!canSalary)return;
    const ctc=Number(annualCtc);
    if(!Number.isFinite(ctc)||ctc<=0){setSalaryPreview(null);return}
    let alive=true;
    const timer=setTimeout(()=>{
      api<SalaryPreview>('/salary/preview',{
        method:'POST',
        body:JSON.stringify({
          annualCtc:ctc,
          templateId:templateId||undefined,
          pfEnabled,
          pfCapped:pfBasis!=='full_basic',
          pfBasis,
          esiEnabled,
          ptEnabled,
          taxRegime,
        }),
      }).then(p=>{if(alive)setSalaryPreview(p)}).catch(()=>{});
    },200);
    return()=>{alive=false;clearTimeout(timer)};
  },[open,step,canSalary,annualCtc,templateId,pfEnabled,pfBasis,esiEnabled,ptEnabled,taxRegime]);

  const seriesLivePreview=useMemo(()=>{
    const n=Math.max(1,Number(seriesNext)||1);
    const pad=Math.max(1,Math.min(8,Number(seriesPadding)||4));
    return `${seriesPrefix}${String(Math.floor(n)).padStart(pad,'0')}`;
  },[seriesPrefix,seriesNext,seriesPadding]);

  function nextStepAfter(cur:StepKey):StepKey{
    const idx=steps.findIndex(s=>s.key===cur);
    return steps[idx+1]?.key||'documents';
  }

  async function saveSeries(){
    setSeriesSaving(true);setErr('');setNotice('');
    try{
      const updated=await api<CodeSeries>('/org/employee-code-series',{
        method:'PUT',
        body:JSON.stringify({prefix:seriesPrefix,nextNumber:Number(seriesNext)||1,padding:Number(seriesPadding)||4}),
      });
      setSeries(updated);
      setEmployeeNumber(updated.previewCode);
      setCodeManual(false);
      setSeriesOpen(false);
      setNotice(`Employee code series updated — next auto code is ${updated.previewCode}.`);
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setSeriesSaving(false);
    }
  }

  async function submitIntake(continueFlow:boolean){
    if(!firstName.trim()){setErr('First name is required.');return}
    if(!email.trim()){setErr('Work email is required.');return}
    if(!siteId){setErr('Select a site.');return}
    if(shouldCreateLogin){
      if(!username.trim()||username.trim().length<3){setErr('Login username must be at least 3 characters.');return}
      if(!password||password.length<12){setErr('Temporary password must be at least 12 characters.');return}
    }
    setBusy(true);setErr('');setNotice('');
    try{
      const payload:Record<string,unknown>={
        firstName:firstName.trim(),
        lastName:lastName.trim()||undefined,
        email:email.trim(),
        phone:phone.trim()||undefined,
        whatsappNumber:phone.trim()||undefined,
        workModeDefault,
        accessMode,
        defaultShiftMasterId:shiftMasterId||undefined,
        biometricCode:biometricCode.trim()||undefined,
        hireDate,
        siteId,
        departmentId:departmentId||undefined,
        designationId:designationId||undefined,
        costCentreId:costCentreId||undefined,
        employmentTypeId:employmentTypeId||undefined,
      };
      if(dateOfBirth)payload.dateOfBirth=dateOfBirth;
      if(codeManual&&employeeNumber.trim())payload.employeeNumber=employeeNumber.trim();

      const res=await api<{id:string;employeeNumber:string;displayName:string;status:string;accessMode:AccessMode}>('/employees',{
        method:'POST',
        body:JSON.stringify(payload),
      });

      const flags={account:false,manager:false,salary:false,shift:false};
      const warnings:string[]=[];

      // 1. Reporting manager
      if(managerEmployeeId&&canAccount){
        try{
          await api('/reporting-lines',{method:'PUT',body:JSON.stringify({employeeId:res.id,managerEmployeeId})});
          flags.manager=true;
        }catch(x){warnings.push(`Manager not linked: ${(x as Error).message}`)}
      }

      // 2. ESS login provisioning (immediate or preboarding)
      if(shouldCreateLogin){
        try{
          const acc=await api<{id:string;notifiedGroups?:string[]}>('/employee-accounts',{
            method:'POST',
            body:JSON.stringify({
              employeeId:res.id,
              username:username.trim().toLowerCase(),
              password,
              role:loginRole,
              notifyHr:true,
              notifyManager:Boolean(managerEmployeeId),
              notifyEmployee,
              managerEmployeeId:managerEmployeeId||null,
            }),
          });
          if(mfaPolicy!=='inherit'){
            await api(`/security/users/${acc.id}/mfa-policy`,{method:'PUT',body:JSON.stringify({policy:mfaPolicy})}).catch(()=>{});
          }
          setCreatedCreds({
            username:username.trim().toLowerCase(),
            password,
            role:loginRole,
            notifiedGroups:acc.notifiedGroups||[],
          });
          flags.account=true;
        }catch(x){warnings.push(`Login not created: ${(x as Error).message}`)}
      }

      // 3. Initial shift roster (7 working days from DOJ)
      if(canShift&&shiftMasterId&&autoPublishShift){
        const dates=buildShiftDates(hireDate||ymd(new Date()));
        if(dates.length){
          try{
            await api('/rosters/from-master',{
              method:'POST',
              body:JSON.stringify({employeeId:res.id,dates,shiftMasterId,status:'Published'}),
            });
            flags.shift=true;
          }catch(x){warnings.push(`Shift roster skipped: ${(x as Error).message}`)}
        }
      }

      setCreated({
        id:res.id,
        employeeNumber:res.employeeNumber,
        displayName:res.displayName,
        email:email.trim(),
        hireDate,
        status:res.status,
        accessMode:res.accessMode,
      });
      setDoneFlags(flags);
      setEffectiveFrom(hireDate||ymd(new Date()));
      onCompleted();

      if(warnings.length){
        setNotice(`Employee ${res.employeeNumber} created. Notes: ${warnings.join(' · ')}`);
      }else{
        setNotice(`Created ${res.displayName} (${res.employeeNumber}) in ${res.status} status.`);
      }

      if(!continueFlow&&!flags.account){
        onClose();
        return;
      }
      setStep(continueFlow?nextStepAfter('intake'):'documents');
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function submitSalary(e:FormEvent){
    e.preventDefault();
    if(!created)return;
    const ctc=Number(annualCtc);
    if(!Number.isFinite(ctc)||ctc<=0){setErr('Enter a valid Annual CTC amount.');return}
    setBusy(true);setErr('');setNotice('');
    try{
      await api(`/salary/employees/${created.id}`,{
        method:'POST',
        body:JSON.stringify({
          templateId:templateId||undefined,
          effectiveFrom:effectiveFrom||created.hireDate,
          annualCtc:ctc,
          currency:'INR',
          payBasis:'monthly',
          pfEnabled,
          pfCapped:pfBasis!=='full_basic',
          pfBasis,
          esiEnabled,
          ptEnabled,
          taxRegime,
          bankName:bankName.trim()||undefined,
          bankAccountNo:bankAccountNo.trim()||undefined,
          bankIfsc:bankIfsc.trim()||undefined,
          panNumber:panNumber.trim()||undefined,
          uanNumber:uanNumber.trim()||undefined,
          revisionReason:'Initial onboarding compensation',
        }),
      });
      setDoneFlags(f=>({...f,salary:true}));
      onCompleted();
      setStep('documents');
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  function copyCredentials(){
    if(!createdCreds||!created)return;
    const txt=`Employee: ${created.displayName} (${created.employeeNumber})\nUsername: ${createdCreds.username}\nTemporary Password: ${createdCreds.password}`;
    navigator.clipboard?.writeText(txt).then(()=>{
      setCopiedCreds(true);
      setTimeout(()=>setCopiedCreds(false),2500);
    }).catch(()=>{});
  }

  const currentIdx=steps.findIndex(s=>s.key===step);
  const pfLine=salaryPreview?.deductions?.find(d=>d.code==='PF_EE');

  return <Dialog
    open={open}
    onClose={onClose}
    wide
    title={created?`Onboarding · ${created.displayName} (${created.employeeNumber})`:'Add employee — unified intake'}
    sub={created?'Complete optional compensation or upload Day-1 documents right here, or finish and track readiness in Upcoming Joiners.':'One streamlined intake for identity, site & attendance defaults, shift, and access mode. Optional salary & documents follow seamlessly.'}
    pinnedTop={<div style={{display:'flex',gap:8,flexWrap:'wrap',padding:'9px 12px',background:'var(--surface-2)',border:'1px solid var(--line)',borderRadius:10}}>
      {steps.map((s,idx)=>{
        const isCurrent=s.key===step;
        const isDone=idx<currentIdx||(s.key==='intake'&&!!created);
        return <div key={s.key} style={{display:'flex',alignItems:'center',gap:6,fontSize:12,fontWeight:isCurrent?700:500,color:isCurrent?'var(--accent)':isDone?'var(--ok)':'var(--muted)'}}>
          <span style={{
            width:22,height:22,borderRadius:'50%',display:'inline-flex',alignItems:'center',justifyContent:'center',fontSize:11,fontWeight:700,
            background:isCurrent?'var(--accent)':isDone?'var(--ok)':'var(--line)',
            color:isCurrent||isDone?'#fff':'var(--muted)',
          }}>
            {isDone&&!isCurrent?<Check size={12}/>:idx+1}
          </span>
          <span>{s.label}</span>
          {s.optional&&<span style={{fontSize:10,opacity:0.75}}>(Optional)</span>}
          {idx<steps.length-1&&<span style={{color:'var(--line-strong)',marginLeft:4}}>→</span>}
        </div>;
      })}
    </div>}
    footer={step==='intake'?<>
      <button type="button" className="button" style={{marginRight:'auto'}} onClick={onClose}>Cancel</button>
      <button type="button" className="button" disabled={busy} onClick={()=>void submitIntake(false)}>
        <UserPlus size={14}/>{busy?'Saving…':'Create & Finish'}
      </button>
      <button type="submit" form="emp-wizard-intake" className="button primary" disabled={busy}>
        {busy?'Saving…':canSalary?'Create & Set Salary':'Create & Upload Docs'}<ArrowRight size={14}/>
      </button>
    </>:step==='salary'&&created?<>
      <button type="button" className="button" style={{marginRight:'auto'}} onClick={()=>setStep('documents')}>Skip to Documents</button>
      <button type="button" className="button" onClick={()=>{setErr('');setStep('documents')}}><SkipForward size={14}/>Skip</button>
      <button type="submit" form="emp-wizard-salary" className="button primary" disabled={busy}>{busy?'Saving…':'Save Salary & Continue'}<ArrowRight size={14}/></button>
    </>:step==='documents'&&created?<>
      <div className="inline-actions" style={{marginRight:'auto'}}>
        {onOpenReadiness&&<button type="button" className="button" onClick={()=>{const id=created.id;onClose();onOpenReadiness(id)}}><CalendarClock size={13}/>Open Readiness Drawer</button>}
        <button type="button" className="button" onClick={()=>{const id=created.id;onClose();onOpen360(id)}}>Open Employee 360°</button>
      </div>
      <button type="button" className="button primary" onClick={onClose}>Done</button>
    </>:undefined}
  >
    {err&&<div className="alert error" role="alert" style={{marginBottom:12}}>{err}</div>}
    {notice&&<div className="alert success" role="status" style={{marginBottom:12}}>{notice}</div>}

    {/* STEP 1: UNIFIED 3-SECTION INTAKE */}
    {step==='intake'&&<form id="emp-wizard-intake" onSubmit={e=>{e.preventDefault();void submitIntake(true)}}>
      {/* Section 1: Identity & Contact */}
      <div className="form-section">
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8,flexWrap:'wrap'}}>
          <h4 style={{margin:0}}>1. Identity &amp; Contact</h4>
          <button type="button" className="button sm" onClick={()=>setSeriesOpen(v=>!v)}>
            <Settings2 size={12}/>{seriesOpen?'Close code series':'Code series'}
          </button>
        </div>

        {seriesOpen&&<div style={{padding:12,marginBottom:12,borderRadius:8,background:'var(--surface-2)',border:'1px solid var(--line)'}}>
          <div style={{fontSize:12,fontWeight:600,marginBottom:8}}>Company employee code series</div>
          <div className="sub-grid-3">
            <label>Prefix<input value={seriesPrefix} onChange={e=>setSeriesPrefix(e.target.value)} maxLength={24} placeholder="EMP-"/></label>
            <label>Next number<input type="number" min={1} max={9999999} value={seriesNext} onChange={e=>setSeriesNext(e.target.value)}/></label>
            <label>Zero-pad
              <select value={seriesPadding} onChange={e=>setSeriesPadding(e.target.value)}>
                {[2,3,4,5,6].map(n=><option key={n} value={String(n)}>{n} digits</option>)}
              </select>
            </label>
          </div>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginTop:8,flexWrap:'wrap'}}>
            <span className="muted" style={{fontSize:12}}>Preview: <strong className="mono">{seriesLivePreview}</strong></span>
            <button type="button" className="button sm primary" disabled={seriesSaving} onClick={()=>void saveSeries()}>{seriesSaving?'Saving…':'Apply series'}</button>
          </div>
        </div>}

        <div className="sub-grid-3">
          <label>
            <span>Employee Code {!codeManual&&<span className="muted" style={{fontWeight:400}}>(auto)</span>}</span>
            <div style={{display:'flex',gap:4}}>
              <input value={employeeNumber} onChange={e=>{setEmployeeNumber(e.target.value);setCodeManual(true)}} maxLength={64} placeholder={series?.previewCode||'EMP-1001'}/>
              {codeManual&&series&&<button type="button" className="button sm" title="Revert to auto code" onClick={()=>{setEmployeeNumber(series.previewCode);setCodeManual(false)}}><RefreshCw size={12}/></button>}
            </div>
          </label>
          <label>First Name *
            <input value={firstName} onChange={e=>setFirstName(e.target.value)} required maxLength={80} placeholder="e.g. Aarav"/>
          </label>
          <label>Last Name
            <input value={lastName} onChange={e=>setLastName(e.target.value)} maxLength={80} placeholder="e.g. Sharma"/>
          </label>
        </div>

        <div className="sub-grid-3" style={{marginTop:8}}>
          <label>Work Email *
            <input type="email" required maxLength={190} value={email} onChange={e=>setEmail(e.target.value)} placeholder="aarav@company.com"/>
          </label>
          <label>Mobile / WhatsApp
            <input maxLength={40} value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+91 98765 43210"/>
          </label>
          <label>Date of Joining (DOJ) *
            <input type="date" required value={hireDate} onChange={e=>setHireDate(e.target.value)}/>
          </label>
        </div>

        <div className="sub-grid-2" style={{marginTop:8}}>
          {showMaster('employment_type')?<label>Employment Type
            <select value={employmentTypeId} onChange={e=>setEmploymentTypeId(e.target.value)}>
              <option value="">Standard / Full-time</option>
              {opts('employment_type').map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>:<div/>}
          <DobInput label="Date of Birth (optional)" value={dateOfBirth} onChange={setDateOfBirth}/>
        </div>
      </div>

      {/* Section 2: Site & Attendance Defaults */}
      <div className="form-section">
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8,flexWrap:'wrap'}}>
          <h4 style={{margin:0}}>2. Site &amp; Attendance Defaults</h4>
          <span className="muted" style={{fontSize:11.5,display:'inline-flex',alignItems:'center',gap:6}}>
            <Building2 size={12}/>Entity: <strong>{companyName||'Current company'}</strong>
          </span>
        </div>

        <div className="sub-grid-3">
          <label>Site / Branch *
            <select required value={siteId} onChange={e=>setSiteId(e.target.value)}>
              {activeSites.map(s=><option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}
            </select>
          </label>
          <label>Department
            <select value={departmentId} onChange={e=>setDepartmentId(e.target.value)}>
              <option value="">Not set</option>
              {opts('department').map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <label>Designation
            <select value={designationId} onChange={e=>setDesignationId(e.target.value)}>
              <option value="">Not set</option>
              {opts('designation').map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </div>

        <div className="sub-grid-3" style={{marginTop:8}}>
          <label>Reporting Manager
            <select value={managerEmployeeId} onChange={e=>setManagerEmployeeId(e.target.value)} disabled={!canAccount}>
              <option value="">Assign later</option>
              {managers.map(m=><option key={m.id} value={m.id}>{m.display_name} ({m.employee_number})</option>)}
            </select>
          </label>
          <label>Attendance Mode
            <select value={workModeDefault} onChange={e=>setWorkModeDefault(e.target.value)}>
              <option value="Site">Site Geofence (On-site)</option>
              <option value="Office">Office</option>
              <option value="Hybrid">Hybrid</option>
              <option value="WFH">Work From Home (WFH)</option>
              <option value="Field">Field Duty (GPS Check-in)</option>
            </select>
          </label>
          <label>Biometric / Kiosk ID (optional)
            <input maxLength={64} value={biometricCode} onChange={e=>setBiometricCode(e.target.value)} placeholder="e.g. BIO-1042 or Badge #"/>
          </label>
        </div>

        <div className="sub-grid-2" style={{marginTop:8,alignItems:'end'}}>
          <label style={{marginBottom:0}}>Default Shift
            <select value={shiftMasterId} onChange={e=>setShiftMasterId(e.target.value)} disabled={!canShift||shiftMasters.length===0}>
              {shiftMasters.length===0?<option value="">Company default shift</option>:<>
                <option value="">Not set yet</option>
                {shiftMasters.map(s=><option key={s.id} value={s.id}>{s.name} ({s.code}) · {s.start_time}–{s.end_time}</option>)}
              </>}
            </select>
          </label>
          <div style={{display:'flex',flexDirection:'column',gap:5,padding:'7px 10px',borderRadius:8,background:'var(--surface-2)',border:'1px solid var(--line)',fontSize:11.5}}>
            <div style={{display:'flex',justifyContent:'space-between',gap:8}}>
              <span className="muted">Leave Policy &amp; Holidays</span>
              <strong>{leaveSummary.types} leave type(s) · {leaveSummary.holidays} holiday(s)</strong>
            </div>
            {canShift&&shiftMasterId&&<label className="chk-inline" style={{margin:0,fontSize:11.5}}>
              <input type="checkbox" checked={autoPublishShift} onChange={e=>setAutoPublishShift(e.target.checked)}/>
              <span>Auto-publish first 7 working days from DOJ</span>
            </label>}
          </div>
        </div>

        {showMaster('cost_centre')&&<div style={{marginTop:8,maxWidth:260}}>
          <label style={{marginBottom:0}}>Cost Centre
            <select value={costCentreId} onChange={e=>setCostCentreId(e.target.value)}>
              <option value="">Not set</option>
              {opts('cost_centre').map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        </div>}
      </div>

      {/* Section 3: Access Mode (3 Options) */}
      <div className="form-section">
        <h4 style={{margin:'0 0 8px',display:'flex',alignItems:'center',gap:6}}><KeyRound size={14}/>3. Access Mode</h4>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:10,marginBottom:10}}>
          {ACCESS_OPTIONS.map(opt=>{
            const active=accessMode===opt.id;
            return <button
              key={opt.id}
              type="button"
              onClick={()=>setAccessMode(opt.id)}
              style={{
                textAlign:'left',
                padding:'10px 12px',
                borderRadius:10,
                border:`1.5px solid ${active?'var(--accent)':'var(--line)'}`,
                background:active?'var(--accent-soft)':'var(--surface)',
                cursor:'pointer',
                display:'flex',
                flexDirection:'column',
                gap:4,
              }}
            >
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:6}}>
                <strong style={{fontSize:12.5,color:'var(--ink)'}}>{opt.title}</strong>
                <Pill tone={active?'info':'neutral'}>{opt.badge}</Pill>
              </div>
              <span className="muted" style={{fontSize:11.5,lineHeight:1.35}}>{opt.sub}</span>
            </button>;
          })}
        </div>

        {accessMode==='preboarding_doj'&&canAccount&&<label className="chk-inline" style={{margin:'0 0 10px',fontSize:12}}>
          <input type="checkbox" checked={provisionPreboardingLogin} onChange={e=>setProvisionPreboardingLogin(e.target.checked)}/>
          <span>Provision Preboarding portal login now so the joiner can upload KYC documents &amp; sign policies before DOJ</span>
        </label>}

        {shouldCreateLogin&&<div style={{padding:12,borderRadius:8,background:'var(--surface-2)',border:'1px solid var(--line)'}}>
          <div className="sub-grid-2">
            <label>ESS Username *
              <input value={username} onChange={e=>{setUsername(e.target.value);setUsernameEdited(true)}} required minLength={3} maxLength={100} placeholder="aarav.sharma"/>
            </label>
            <label>Temporary Password *
              <div style={{display:'flex',gap:4}}>
                <input type={showPwd?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} required minLength={12}/>
                <button type="button" className="button sm" title={showPwd?'Hide':'Show'} onClick={()=>setShowPwd(v=>!v)}>{showPwd?<EyeOff size={12}/>:<Eye size={12}/>}</button>
                <button type="button" className="button sm" title="Regenerate" onClick={()=>{setPassword(generateStrongPassword());setShowPwd(true)}}><Sparkles size={12}/></button>
              </div>
            </label>
          </div>
          <div className="sub-grid-3" style={{marginTop:8,alignItems:'center'}}>
            <label style={{marginBottom:0}}>Workspace Role
              <select value={loginRole} onChange={e=>setLoginRole(e.target.value as 'employee'|'manager')}>
                <option value="employee">Employee (ESS)</option>
                <option value="manager">Manager (ESS + Approvals)</option>
              </select>
            </label>
            <label style={{marginBottom:0}}>2FA Policy
              <select value={mfaPolicy} onChange={e=>setMfaPolicy(e.target.value as 'inherit'|'required'|'exempt')}>
                <option value="inherit">Company default</option>
                <option value="required">Require 2FA</option>
                <option value="exempt">Exempt</option>
              </select>
            </label>
            <label className="chk-inline" style={{margin:'16px 0 0',fontSize:12}}>
              <input type="checkbox" checked={notifyEmployee} onChange={e=>setNotifyEmployee(e.target.checked)}/>
              <span>Send welcome notice</span>
            </label>
          </div>
        </div>}

        {accessMode==='biometric_whatsapp_only'&&<div className="info-strip" style={{margin:0}}>
          <Fingerprint size={14}/>
          <span>No web login will be created. Attendance &amp; notifications use Biometric/Kiosk ID and Mobile/WhatsApp. You can enable ESS login anytime later.</span>
        </div>}
      </div>
    </form>}

    {/* STEP 2: OPTIONAL SALARY & PF */}
    {step==='salary'&&created&&<form id="emp-wizard-salary" onSubmit={submitSalary}>
      <div className="form-section">
        <h4 style={{display:'flex',alignItems:'center',gap:6}}><Wallet size={14}/>Compensation &amp; Provident Fund (PF)</h4>
        <div className="sub-grid-3">
          <label>CTC template
            <select value={templateId} onChange={e=>{
              const id=e.target.value;
              setTemplateId(id);
              const t=templates.find(x=>x.id===id);
              if(t){setPfEnabled(t.pf_applicable);setEsiEnabled(t.esi_applicable);setPtEnabled(t.pt_applicable)}
            }}>
              <option value="">Standard breakdown</option>
              {templates.map(t=><option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
            </select>
          </label>
          <label>Annual CTC (₹) *
            <input type="number" min={10000} step={1000} required value={annualCtc} onChange={e=>setAnnualCtc(e.target.value)}/>
          </label>
          <label>Effective from
            <input type="date" required value={effectiveFrom} onChange={e=>setEffectiveFrom(e.target.value)}/>
          </label>
        </div>

        <div className="sub-grid-2" style={{marginTop:8}}>
          <label>PF calculation basis
            {pfPolicy.calculationBasis==='employee_specific'?
              <select value={pfBasis} onChange={e=>setPfBasis(e.target.value as 'statutory_ceiling'|'full_basic')} disabled={!pfEnabled}>
                <option value="statutory_ceiling">EPF Statutory Ceiling (₹{pfPolicy.wageCeiling.toLocaleString('en-IN')})</option>
                <option value="full_basic">Full Basic Salary (12%)</option>
              </select>:
              <div style={{padding:'7px 10px',border:'1px solid var(--line)',borderRadius:7,fontSize:12,background:'var(--surface-2)'}}>
                {pfPolicy.calculationBasis==='full_basic'
                  ?'Company policy: Full Basic Salary (12%)'
                  :`Company policy: EPF Ceiling (₹${pfPolicy.wageCeiling.toLocaleString('en-IN')})`}
              </div>}
          </label>
          <label>Income tax regime
            <select value={taxRegime} onChange={e=>setTaxRegime(e.target.value as 'new'|'old')}>
              <option value="new">New Tax Regime (Default)</option>
              <option value="old">Old Tax Regime</option>
            </select>
          </label>
        </div>

        <div style={{display:'flex',gap:16,flexWrap:'wrap',marginTop:10,fontSize:12}}>
          <label className="chk-inline" style={{margin:0}}><input type="checkbox" checked={pfEnabled} onChange={e=>setPfEnabled(e.target.checked)}/>PF Applicable</label>
          <label className="chk-inline" style={{margin:0}}><input type="checkbox" checked={esiEnabled} onChange={e=>setEsiEnabled(e.target.checked)}/>ESI Applicable</label>
          <label className="chk-inline" style={{margin:0}}><input type="checkbox" checked={ptEnabled} onChange={e=>setPtEnabled(e.target.checked)}/>Professional Tax (PT)</label>
        </div>

        {salaryPreview&&<div style={{marginTop:12,padding:'10px 12px',borderRadius:8,background:'var(--surface-2)',border:'1px solid var(--line)',display:'flex',flexWrap:'wrap',gap:16,justifyContent:'space-between',alignItems:'center',fontSize:12}}>
          <div><span className="muted">Monthly Gross:</span> <strong className="mono">{fmtMoney(salaryPreview.monthlyGross)}</strong></div>
          <div><span className="muted">Employee PF:</span> <strong className="mono">{pfLine?fmtMoney(pfLine.amount):'₹0'}</strong></div>
          <div><span className="muted">Est. Monthly Net:</span> <strong className="mono tone-ok">{fmtMoney(salaryPreview.estimatedNetPay)}</strong></div>
        </div>}
      </div>

      <div className="form-section">
        <h4>Bank &amp; statutory IDs (optional)</h4>
        <div className="sub-grid-3">
          <label>Bank name<input value={bankName} onChange={e=>setBankName(e.target.value)} maxLength={120} placeholder="HDFC Bank"/></label>
          <label>Account number<input value={bankAccountNo} onChange={e=>setBankAccountNo(e.target.value)} maxLength={40} placeholder="Account #"/></label>
          <label>IFSC code<input value={bankIfsc} onChange={e=>setBankIfsc(e.target.value.toUpperCase())} maxLength={20} placeholder="HDFC0001234"/></label>
          <label>PAN<input value={panNumber} onChange={e=>setPanNumber(e.target.value.toUpperCase())} maxLength={20} placeholder="ABCDE1234F"/></label>
          <label>UAN (EPFO)<input value={uanNumber} onChange={e=>setUanNumber(e.target.value)} maxLength={20} placeholder="12-digit UAN"/></label>
        </div>
      </div>
    </form>}

    {/* STEP 3: DOCUMENTS & COMPLETION SUMMARY */}
    {step==='documents'&&created&&<div className="stack" style={{gap:12}}>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:8}}>
        <div style={{padding:'9px 11px',border:'1px solid var(--line)',borderRadius:8,background:'var(--surface)'}}>
          <div className="muted" style={{fontSize:11}}>Status &amp; DOJ</div>
          <div style={{display:'flex',alignItems:'center',gap:6,marginTop:3}}>
            <Pill tone={created.status==='Active'?'ok':'info'}>{created.status}</Pill>
            <span className="mono" style={{fontSize:12}}>{created.hireDate}</span>
          </div>
        </div>
        <div style={{padding:'9px 11px',border:'1px solid var(--line)',borderRadius:8,background:'var(--surface)'}}>
          <div className="muted" style={{fontSize:11}}>ESS Access</div>
          <div style={{marginTop:3,fontSize:12,fontWeight:600,display:'flex',alignItems:'center',gap:5}}>
            {doneFlags.account?<><CheckCircle2 size={13} className="tone-ok"/>{createdCreds?.username}</>:created.accessMode==='biometric_whatsapp_only'?<><Smartphone size={13}/>Biometric / WhatsApp</>:<span className="muted">Pending login</span>}
          </div>
        </div>
        <div style={{padding:'9px 11px',border:'1px solid var(--line)',borderRadius:8,background:'var(--surface)'}}>
          <div className="muted" style={{fontSize:11}}>Shift &amp; Manager</div>
          <div style={{marginTop:3,fontSize:12,fontWeight:600,display:'flex',alignItems:'center',gap:8}}>
            <span style={{display:'inline-flex',alignItems:'center',gap:4}}><Clock3 size={12}/>{doneFlags.shift?'Rostered':'Default'}</span>
            <span style={{display:'inline-flex',alignItems:'center',gap:4}}><UserCheck size={12}/>{doneFlags.manager?'Linked':'Unset'}</span>
          </div>
        </div>
      </div>

      {createdCreds&&<div style={{padding:12,borderRadius:8,background:'var(--ok-soft)',border:'1px solid var(--line)',display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
        <div style={{fontSize:12}}>
          <div style={{fontWeight:700,display:'flex',alignItems:'center',gap:5}}><ShieldCheck size={14} className="tone-ok"/>Temporary ESS Login Credentials</div>
          <div className="mono" style={{marginTop:4}}>Username: <strong>{createdCreds.username}</strong> · Password: <strong>{createdCreds.password}</strong></div>
        </div>
        <button type="button" className="button sm" onClick={copyCredentials}><Copy size={12}/>{copiedCreds?'Copied!':'Copy credentials'}</button>
      </div>}

      <div>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:6}}>
          <strong style={{fontSize:13,display:'inline-flex',alignItems:'center',gap:6}}><FileText size={14}/>Upload Day-1 Onboarding Documents (Optional)</strong>
          <span className="muted" style={{fontSize:11.5}}>Drop files directly into slots now or complete later in Upcoming Joiners</span>
        </div>
        <EmployeeDocumentsPanel employeeId={created.id} employeeName={created.displayName} compactDrawer/>
      </div>
    </div>}
  </Dialog>;
}
