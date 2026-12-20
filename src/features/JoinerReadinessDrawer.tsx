import {CalendarClock,CheckCircle2,Clock3,FileCheck2,Fingerprint,KeyRound,PlayCircle,ShieldCheck,Smartphone,Sparkles,X} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {notifyToast} from '../components/Toast';
import {Pill,Tabs} from '../components/ui';
import {useApp} from '../lib/context';
import {shortDate} from '../lib/time';
import {EmployeeDocumentsPanel} from './DocumentsLetters';

export type PreboardingItem={
  id:string;stage:string;category:string;title:string;required:boolean;status:string;hr_note:string|null;employee_note:string|null;
};
export type ShiftMasterLite={id:string;code:string;name:string;start_time:string;end_time:string};
export type UpcomingJoiner={
  id:string;
  employee_number:string;
  display_name:string;
  email:string;
  phone:string|null;
  whatsapp_number:string|null;
  work_mode_default:string;
  access_mode:'ess_now'|'preboarding_doj'|'biometric_whatsapp_only';
  default_shift_master_id:string|null;
  default_shift_name:string|null;
  biometric_code:string|null;
  status:string;
  hire_date:string|null;
  daysUntilDoj:number|null;
  within7Days:boolean;
  site_id:string|null;
  site_name:string|null;
  department_name:string|null;
  designation_name:string|null;
  manager_name:string|null;
  username:string|null;
  readiness:{
    docsVerifiedCount:number;
    docsTotalSlots:number;
    docsPendingCount:number;
    docsActionRequiredCount:number;
    docsMissingSlots:number;
    slotStatus:Record<string,string>;
    mandatoryPoliciesSigned:number;
    mandatoryPoliciesTotal:number;
    hasShift:boolean;
    hasLeavePolicy:boolean;
    leavePolicySummary:string;
    holidayCount:number;
    hasBiometric:boolean;
    hasWhatsApp:boolean;
    hasBiometricOrWhatsApp:boolean;
    hasLogin:boolean;
    preboardingDone:number;
    preboardingTotal:number;
    missingDocuments:boolean;
    pendingVerification:boolean;
    setupIncomplete:boolean;
    readyForDay1:boolean;
  };
  preboardingItems:PreboardingItem[];
};

function generateStrongPassword():string{
  const upper='ABCDEFGHJKLMNPQRSTUVWXYZ',lower='abcdefghijkmnopqrstuvwxyz',digits='23456789',sym='!@#$%&*';
  const pick=(s:string)=>s[Math.floor(Math.random()*s.length)];
  const arr=[pick(upper),pick(upper),pick(lower),pick(lower),pick(digits),pick(digits),pick(sym),pick(sym)];
  const all=upper+lower+digits+sym;
  while(arr.length<12)arr.push(pick(all));
  return arr.sort(()=>Math.random()-0.5).join('');
}

export function JoinerReadinessDrawer({
  joiner,
  shiftMasters,
  onClose,
  onChanged,
  onOpen360,
}:{
  joiner:UpcomingJoiner|null;
  shiftMasters:ShiftMasterLite[];
  onClose:()=>void;
  onChanged:()=>void;
  onOpen360:(id:string)=>void;
}){
  const {can}=useApp();
  const canManage=can('people.write');
  const canAccounts=can('access.employees');

  const [tab,setTab]=useState<'documents'|'setup'>('documents');
  const [shiftId,setShiftId]=useState('');
  const [publishRoster,setPublishRoster]=useState(true);
  const [workMode,setWorkMode]=useState('Site');
  const [accessMode,setAccessMode]=useState<'ess_now'|'preboarding_doj'|'biometric_whatsapp_only'>('ess_now');
  const [biometricCode,setBiometricCode]=useState('');
  const [whatsappNumber,setWhatsappNumber]=useState('');
  const [busy,setBusy]=useState('');
  const [err,setErr]=useState('');

  // Quick ESS account provision inside drawer
  const [newUsername,setNewUsername]=useState('');
  const [newPassword,setNewPassword]=useState('');
  const [createdCreds,setCreatedCreds]=useState<{username:string;password:string}|null>(null);

  useEffect(()=>{
    if(!joiner)return;
    setTab(joiner.readiness.missingDocuments||joiner.readiness.pendingVerification?'documents':'setup');
    setShiftId(joiner.default_shift_master_id||shiftMasters[0]?.id||'');
    setPublishRoster(!joiner.readiness.hasShift);
    setWorkMode(joiner.work_mode_default||'Site');
    setAccessMode(joiner.access_mode||'ess_now');
    setBiometricCode(joiner.biometric_code||'');
    setWhatsappNumber(joiner.whatsapp_number||joiner.phone||'');
    setErr('');
    setCreatedCreds(null);
    const local=(joiner.email||'').split('@')[0].replace(/[^a-z0-9._-]/gi,'').toLowerCase();
    setNewUsername(local.length>=3?local:joiner.employee_number.toLowerCase().replace(/[^a-z0-9._-]/g,''));
    setNewPassword(generateStrongPassword());
  },[joiner?.id]);

  if(!joiner)return null;

  async function saveQuickSetup(){
    if(!joiner)return;
    setBusy('setup');setErr('');
    try{
      const res=await api<{publishedDays:number}>(`/onboarding/${joiner.id}/quick-setup`,{
        method:'POST',
        body:JSON.stringify({
          defaultShiftMasterId:shiftId||null,
          publishInitialRoster:Boolean(shiftId&&publishRoster),
          workModeDefault:workMode,
          accessMode,
          biometricCode:biometricCode.trim()||null,
          whatsappNumber:whatsappNumber.trim()||null,
        }),
      });
      notifyToast(res.publishedDays?`Saved readiness defaults and published ${res.publishedDays} shift day(s).`:'Saved readiness defaults.','ok');
      onChanged();
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  async function activateNow(){
    if(!joiner)return;
    setBusy('activate');setErr('');
    try{
      await api(`/onboarding/${joiner.id}/activate`,{method:'POST'});
      notifyToast(`${joiner.display_name} is now Active for Day 1.`,'ok');
      onChanged();
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  async function provisionLogin(){
    if(!joiner)return;
    setBusy('login');setErr('');
    try{
      await api('/employee-accounts',{
        method:'POST',
        body:JSON.stringify({
          employeeId:joiner.id,
          username:newUsername.trim().toLowerCase(),
          password:newPassword,
          role:'employee',
          notifyHr:true,
          notifyManager:false,
          notifyEmployee:true,
        }),
      });
      setCreatedCreds({username:newUsername.trim().toLowerCase(),password:newPassword});
      notifyToast('ESS login provisioned.','ok');
      onChanged();
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  async function markChecklistItem(itemId:string,status:'Verified'|'Waived'|'Pending'){
    setBusy(`pre:${itemId}`);setErr('');
    try{
      await api(`/preboarding/items/${itemId}`,{method:'PATCH',body:JSON.stringify({status})});
      onChanged();
    }catch(x){setErr((x as Error).message)}finally{setBusy('')}
  }

  const r=joiner.readiness;

  return <div
    role="dialog"
    aria-modal="true"
    aria-label={`Readiness & Documents for ${joiner.display_name}`}
    onClick={e=>{if(e.target===e.currentTarget)onClose()}}
    style={{
      position:'fixed',inset:0,zIndex:120,background:'rgba(15,23,42,0.48)',backdropFilter:'blur(2px)',
      display:'flex',justifyContent:'flex-end',
    }}
  >
    <div style={{
      width:'min(760px, 96vw)',height:'100%',background:'var(--bg)',borderLeft:'1px solid var(--line)',
      display:'flex',flexDirection:'column',boxShadow:'-12px 0 36px rgba(15,23,42,0.22)',
    }}>
      {/* Drawer Header */}
      <div style={{padding:'16px 20px',background:'var(--surface)',borderBottom:'1px solid var(--line)',display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12}}>
        <div>
          <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
            <h2 style={{margin:0,fontSize:18}}>{joiner.display_name}</h2>
            <span className="code">{joiner.employee_number}</span>
            <Pill tone={joiner.status==='Active'?'ok':'info'}>{joiner.status}</Pill>
            {r.readyForDay1&&<Pill tone="ok">Ready for Day 1</Pill>}
          </div>
          <div className="muted" style={{fontSize:12,marginTop:4}}>
            {[joiner.site_name,joiner.department_name,joiner.designation_name].filter(Boolean).join(' · ')||'Unassigned'}
            {joiner.hire_date?` · DOJ ${shortDate(joiner.hire_date)}`:''}
          </div>
        </div>
        <div className="inline-actions">
          {canManage&&joiner.status==='Preboarding'&&<button type="button" className="button sm primary" disabled={busy==='activate'} onClick={()=>void activateNow()}>
            <PlayCircle size={13}/>{busy==='activate'?'Activating…':'Activate Now'}
          </button>}
          <button type="button" className="button sm" onClick={()=>{onClose();onOpen360(joiner.id)}}>360°</button>
          <button type="button" className="button sm ghost" onClick={onClose} aria-label="Close readiness drawer"><X size={16}/></button>
        </div>
      </div>

      {/* Readiness Summary Strip */}
      <div style={{padding:'10px 20px',background:'var(--surface-2)',borderBottom:'1px solid var(--line)',display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <Pill tone={r.docsVerifiedCount>=r.docsTotalSlots?'ok':r.docsActionRequiredCount?'bad':'warn'}>
          Documents {r.docsVerifiedCount}/{r.docsTotalSlots}
        </Pill>
        <Pill tone={r.hasShift?'ok':'warn'}>Shift: {r.hasShift?(joiner.default_shift_name||'Set'):'Pending'}</Pill>
        <Pill tone={r.hasLeavePolicy?'ok':'warn'}>Leave: {r.leavePolicySummary}</Pill>
        <Pill tone={r.hasBiometricOrWhatsApp?'ok':'warn'}>Biometric/WhatsApp: {r.hasBiometricOrWhatsApp?'Ready':'Missing'}</Pill>
        <Pill tone={r.hasLogin||joiner.access_mode==='biometric_whatsapp_only'?'ok':'warn'}>
          Access: {r.hasLogin?joiner.username:joiner.access_mode==='biometric_whatsapp_only'?'Bio/WA Only':'No Login'}
        </Pill>
      </div>

      {/* Pinned Drawer Tabs */}
      <div style={{padding:'10px 20px',background:'var(--surface)',borderBottom:'1px solid var(--line)',flex:'none'}}>
        <Tabs
          compact
          label="Readiness drawer tabs"
          value={tab}
          onChange={setTab}
          items={[
            {id:'documents',label:`Documents & Verification (${r.docsVerifiedCount}/${r.docsTotalSlots})`,icon:FileCheck2},
            {id:'setup',label:`Day-1 Setup & Checklist (${r.preboardingDone}/${r.preboardingTotal})`,icon:CalendarClock},
          ]}
        />
      </div>

      {/* Drawer Body */}
      <div style={{flex:1,minHeight:0,overflowY:'auto',padding:'16px 20px'}}>
        {err&&<div className="alert error" role="alert" style={{marginBottom:12}}>{err}</div>}

        {tab==='documents'&&<EmployeeDocumentsPanel employeeId={joiner.id} employeeName={joiner.display_name} compactDrawer onChanged={onChanged}/>}

        {tab==='setup'&&<div className="stack" style={{gap:14}}>
          {/* 1-Click Attendance, Shift & Device Defaults */}
          <div className="panel">
            <div className="panel-head">
              <div>
                <h2>1-Click Shift, Attendance &amp; Biometric Setup</h2>
                <p>Complete missing attendance defaults without leaving Upcoming Joiners.</p>
              </div>
              {canManage&&<button type="button" className="button sm primary" disabled={busy==='setup'} onClick={()=>void saveQuickSetup()}>
                <CheckCircle2 size={13}/>{busy==='setup'?'Saving…':'Save Defaults'}
              </button>}
            </div>
            <div className="panel-body">
              <div className="sub-grid-2">
                <label>Default Shift
                  <select value={shiftId} onChange={e=>setShiftId(e.target.value)} disabled={!canManage}>
                    <option value="">Not assigned</option>
                    {shiftMasters.map(s=><option key={s.id} value={s.id}>{s.name} ({s.code}) · {s.start_time}–{s.end_time}</option>)}
                  </select>
                </label>
                <label>Attendance Mode
                  <select value={workMode} onChange={e=>setWorkMode(e.target.value)} disabled={!canManage}>
                    <option value="Site">Site Geofence (On-site)</option>
                    <option value="Office">Office</option>
                    <option value="Hybrid">Hybrid</option>
                    <option value="WFH">Work From Home (WFH)</option>
                    <option value="Field">Field Duty (GPS)</option>
                  </select>
                </label>
                <label>Biometric / Kiosk ID
                  <input value={biometricCode} onChange={e=>setBiometricCode(e.target.value)} maxLength={64} placeholder="e.g. BIO-1042" disabled={!canManage}/>
                </label>
                <label>Mobile / WhatsApp Number
                  <input value={whatsappNumber} onChange={e=>setWhatsappNumber(e.target.value)} maxLength={40} placeholder="+91 98765 43210" disabled={!canManage}/>
                </label>
                <label>Access Mode
                  <select value={accessMode} onChange={e=>setAccessMode(e.target.value as 'ess_now'|'preboarding_doj'|'biometric_whatsapp_only')} disabled={!canManage}>
                    <option value="ess_now">Activate ESS Login Now</option>
                    <option value="preboarding_doj">Preboarding (Activate on DOJ)</option>
                    <option value="biometric_whatsapp_only">Biometric / WhatsApp Only</option>
                  </select>
                </label>
                <div style={{display:'flex',flexDirection:'column',justifyContent:'center',paddingTop:14}}>
                  {shiftId&&canManage&&<label className="chk-inline" style={{margin:0,fontSize:12}}>
                    <input type="checkbox" checked={publishRoster} onChange={e=>setPublishRoster(e.target.checked)}/>
                    <span>Also publish first 7 working days from DOJ</span>
                  </label>}
                </div>
              </div>
              <div className="info-strip" style={{marginTop:10,marginBottom:0}}>
                <Clock3 size={14}/>
                <span>Leave Policy: <strong>{r.leavePolicySummary}</strong> · Holiday Calendar: <strong>{r.holidayCount} holiday(s)</strong> configured for this entity.</span>
              </div>
            </div>
          </div>

          {/* Quick ESS Account Provisioning (if missing) */}
          {!r.hasLogin&&joiner.access_mode!=='biometric_whatsapp_only'&&canAccounts&&<div className="panel">
            <div className="panel-head">
              <div>
                <h2>Provision ESS / Preboarding Login</h2>
                <p>Give this joiner portal access to upload their own KYC documents and sign policies.</p>
              </div>
            </div>
            <div className="panel-body">
              {createdCreds?<div className="alert success">
                <strong>Login created:</strong> Username <span className="mono">{createdCreds.username}</span> · Temp Password <span className="mono">{createdCreds.password}</span>
              </div>:<div className="sub-grid-3" style={{alignItems:'end'}}>
                <label style={{marginBottom:0}}>Username
                  <input value={newUsername} onChange={e=>setNewUsername(e.target.value)} minLength={3} maxLength={100}/>
                </label>
                <label style={{marginBottom:0}}>Temp Password
                  <div style={{display:'flex',gap:4}}>
                    <input value={newPassword} onChange={e=>setNewPassword(e.target.value)} minLength={12}/>
                    <button type="button" className="button sm" onClick={()=>setNewPassword(generateStrongPassword())}><Sparkles size={12}/></button>
                  </div>
                </label>
                <button type="button" className="button primary" disabled={busy==='login'||newUsername.trim().length<3||newPassword.length<12} onClick={()=>void provisionLogin()}>
                  <KeyRound size={13}/>{busy==='login'?'Creating…':'Create Login'}
                </button>
              </div>}
            </div>
          </div>}

          {/* Pre-Boarding Checklist Items */}
          <div className="panel">
            <div className="panel-head">
              <div>
                <h2>Pre-Boarding Checklist ({r.preboardingDone}/{r.preboardingTotal})</h2>
                <p>Verify or waive individual Day-1 readiness items.</p>
              </div>
            </div>
            <div className="panel-body">
              {joiner.preboardingItems.length===0?<p className="muted" style={{margin:0}}>No checklist items initialized.</p>:
                <div className="stack" style={{gap:8}}>
                  {joiner.preboardingItems.map(it=>(
                    <div key={it.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,padding:'9px 11px',border:'1px solid var(--line)',borderRadius:8,background:'var(--surface)'}}>
                      <div>
                        <div style={{display:'flex',alignItems:'center',gap:6}}>
                          <Pill tone="neutral">{it.stage}</Pill>
                          <strong style={{fontSize:12.5}}>{it.title}</strong>
                        </div>
                        {it.employee_note&&<div className="muted" style={{fontSize:11.5,marginTop:3}}>Employee note: {it.employee_note}</div>}
                      </div>
                      <div className="inline-actions" style={{flexShrink:0}}>
                        <Pill tone={it.status==='Verified'||it.status==='Waived'?'ok':it.status==='Submitted'?'warn':'neutral'}>{it.status}</Pill>
                        {canManage&&it.status!=='Verified'&&<button type="button" className="button sm primary" disabled={busy===`pre:${it.id}`} onClick={()=>void markChecklistItem(it.id,'Verified')}>
                          <ShieldCheck size={11}/>Verify
                        </button>}
                        {canManage&&it.status==='Pending'&&<button type="button" className="button sm" disabled={busy===`pre:${it.id}`} onClick={()=>void markChecklistItem(it.id,'Waived')}>
                          Waive
                        </button>}
                      </div>
                    </div>
                  ))}
                </div>}
            </div>
          </div>

          <div style={{display:'flex',gap:10,fontSize:11.5}} className="muted">
            <span style={{display:'inline-flex',alignItems:'center',gap:4}}><Fingerprint size={12}/>Biometric: {joiner.biometric_code||'Not set'}</span>
            <span style={{display:'inline-flex',alignItems:'center',gap:4}}><Smartphone size={12}/>WhatsApp: {joiner.whatsapp_number||joiner.phone||'Not set'}</span>
          </div>
        </div>}
      </div>
    </div>
  </div>;
}
