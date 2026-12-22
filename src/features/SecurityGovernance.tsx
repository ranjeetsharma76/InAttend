import {CheckCircle2,Copy,GlobeLock,KeyRound,Plus,ShieldAlert,ShieldCheck,Smartphone,Trash2,UserCheck} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,useData} from '../components/ui';
import {dateTime,ymd} from '../lib/time';

type MfaStatus={
  enabled:boolean;
  enrolledAt:string|null;
  recoveryCodesRemaining:number;
  mfaPolicy?:'inherit'|'required'|'exempt';
  companyRequiresMfa?:boolean;
  policyRequiresMfa:boolean;
  mfaEnforcementRequired?:boolean;
};
type MfaSetup={secret:string;otpauthUrl:string;qrDataUrl:string};
type KioskPinStatus={configured:boolean;employeeNumber?:string};

export function PersonalMfaPanel({onChanged,enforcedMode}:{onChanged?:()=>void;enforcedMode?:boolean}){
  const mfa=useData(()=>api<MfaStatus>('/self/mfa'),[]);
  const [setupData,setSetupData]=useState<MfaSetup|null>(null);
  const [verifyCode,setVerifyCode]=useState('');
  const [recoveryCodes,setRecoveryCodes]=useState<string[]|null>(null);
  const [disableOpen,setDisableOpen]=useState(false);
  const [mfaErr,setMfaErr]=useState('');
  const [mfaMsg,setMfaMsg]=useState('');
  const [mfaBusy,setMfaBusy]=useState(false);

  async function startSetup(){
    setMfaBusy(true);setMfaErr('');setMfaMsg('');setRecoveryCodes(null);
    try{
      setSetupData(await api<MfaSetup>('/self/mfa/setup',{method:'POST'}));
    }catch(ex){setMfaErr((ex as Error).message)}finally{setMfaBusy(false)}
  }

  async function verifyAndEnable(e:FormEvent){
    e.preventDefault();
    setMfaBusy(true);setMfaErr('');
    try{
      const r=await api<{enabled:boolean;recoveryCodes:string[]}>('/self/mfa/enable',{method:'POST',body:JSON.stringify({code:verifyCode})});
      setSetupData(null);setVerifyCode('');
      setRecoveryCodes(r.recoveryCodes);
      setMfaMsg('Two-factor authentication is now active. Save your recovery codes below.');
      await mfa.reload();
      if(!enforcedMode)onChanged?.();
    }catch(ex){setMfaErr((ex as Error).message)}finally{setMfaBusy(false)}
  }

  async function disableMfa(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fd=new FormData(e.currentTarget);
    setMfaBusy(true);setMfaErr('');
    try{
      await api('/self/mfa/disable',{method:'POST',body:JSON.stringify({currentPassword:fd.get('currentPassword'),code:fd.get('code')})});
      setDisableOpen(false);
      setRecoveryCodes(null);
      setMfaMsg('Two-factor authentication has been turned off.');
      await mfa.reload();
      onChanged?.();
    }catch(ex){setMfaErr((ex as Error).message)}finally{setMfaBusy(false)}
  }

  const d=mfa.data;
  const policyText=d
    ?(d.mfaPolicy==='required'?'Required specifically for your account'
      :d.mfaPolicy==='exempt'?'Optional (admin-exempt from company mandate)'
      :d.companyRequiresMfa?'Required by company security policy'
      :'Optional — recommended for extra protection')
    :'';

  return <>
    <Panel
      title="Two-factor authentication (TOTP 2FA)"
      sub="Protect your account with Google Authenticator, Microsoft Authenticator, or 1Password plus one-time recovery codes."
    >
      <div className="panel-body">
        {mfa.loading?<Loading/>:mfa.error?<ErrorState error={mfa.error} retry={mfa.reload}/>:d&&<>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap',marginBottom:12}}>
            <div>
              <div className="inline-actions" style={{gap:6}}>
                <Pill tone={d.enabled?'ok':d.policyRequiresMfa?'warn':'neutral'}>
                  {d.enabled?'2FA Enabled':'2FA Not Enabled'}
                </Pill>
                <Pill tone={d.policyRequiresMfa?'warn':'info'}>
                  {d.policyRequiresMfa?'Enforced':'Optional'}
                </Pill>
              </div>
              <p className="muted" style={{margin:'6px 0 0',fontSize:12}}>{policyText}</p>
              {d.enabled&&<p className="muted" style={{margin:'4px 0 0',fontSize:12}}>
                Enrolled {d.enrolledAt?dateTime(d.enrolledAt):''} · {d.recoveryCodesRemaining} recovery code(s) left
              </p>}
              {!d.enabled&&d.policyRequiresMfa&&<p className="tone-warn" style={{margin:'6px 0 0',fontSize:12,fontWeight:500}}>
                Please enroll your authenticator app now to continue using your workspace.
              </p>}
            </div>
            {d.enabled
              ?(d.policyRequiresMfa
                ?<span className="muted" style={{fontSize:12}}>Locked by policy (ask an admin to reset if device is lost)</span>
                :<button type="button" className="button sm danger" onClick={()=>{setMfaErr('');setDisableOpen(true)}}>Disable 2FA</button>)
              :<button type="button" className="button primary sm" disabled={mfaBusy} onClick={()=>void startSetup()}><Smartphone size={14}/>{setupData?'Restart setup':'Enable 2FA'}</button>}
          </div>

          {mfaErr&&!setupData&&!disableOpen&&<div className="alert error" role="alert">{mfaErr}</div>}
          {mfaMsg&&<div className="alert" role="status">{mfaMsg}</div>}

          {recoveryCodes&&<div className="form-section" style={{marginTop:12,marginBottom:0}}>
            <h4>One-time recovery codes (shown once)</h4>
            <p className="muted" style={{fontSize:12,marginTop:0}}>Store these safely. Each code can be used once if you lose access to your authenticator app.</p>
            <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:6,marginBottom:10}}>
              {recoveryCodes.map(c=><code key={c} className="mono" style={{padding:'6px 8px',background:'var(--surface-2)',borderRadius:6,textAlign:'center'}}>{c}</code>)}
            </div>
            <div className="inline-actions">
              <button type="button" className="button sm" onClick={()=>void navigator.clipboard?.writeText(recoveryCodes.join('\n'))}><Copy size={13}/>Copy all codes</button>
              {enforcedMode&&onChanged&&<button type="button" className="button primary sm" onClick={onChanged}>I’ve saved my codes — Continue to Workspace</button>}
            </div>
          </div>}
        </>}
      </div>
    </Panel>

    <Dialog open={!!setupData} onClose={()=>{setSetupData(null);setMfaErr('')}} title="Set up authenticator app" sub="Scan this QR code with Google Authenticator, Microsoft Authenticator, or 1Password, then enter the 6-digit code.">
      {setupData&&<form id="mfa-verify-form" onSubmit={verifyAndEnable}>
        <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:10,marginBottom:14}}>
          <img src={setupData.qrDataUrl} alt="Authenticator QR code" style={{width:190,height:190,borderRadius:8,border:'1px solid var(--line)',background:'#fff',padding:6}}/>
          <div style={{fontSize:12,color:'var(--ink-2)',textAlign:'center'}}>
            Manual key: <code className="mono">{setupData.secret}</code>
          </div>
        </div>
        <label>6-digit verification code
          <input
            value={verifyCode}
            onChange={e=>setVerifyCode(e.target.value.replace(/\D/g,'').slice(0,6))}
            inputMode="numeric"
            pattern="[0-9]{6}"
            required
            placeholder="123456"
            autoFocus
          />
        </label>
        {mfaErr&&<div className="alert error" role="alert">{mfaErr}</div>}
      </form>}
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setSetupData(null)}>Cancel</button>
        <button className="button primary" form="mfa-verify-form" disabled={mfaBusy}>{mfaBusy?'Verifying…':'Verify & Enable 2FA'}</button>
      </div>
    </Dialog>

    <Dialog open={disableOpen} onClose={()=>{setDisableOpen(false);setMfaErr('')}} title="Disable two-factor authentication" sub="Confirm your current password and an authenticator or recovery code to disable 2FA.">
      <form id="mfa-disable-form" onSubmit={disableMfa}>
        <label>Current password<input name="currentPassword" type="password" required autoComplete="current-password"/></label>
        <label>Authenticator or recovery code<input name="code" required placeholder="6-digit code or XXXX-XXXX"/></label>
        {mfaErr&&<div className="alert error" role="alert">{mfaErr}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setDisableOpen(false)}>Cancel</button>
        <button className="button danger" form="mfa-disable-form" disabled={mfaBusy}>{mfaBusy?'Disabling…':'Disable 2FA'}</button>
      </div>
    </Dialog>
  </>;
}

export function AccountSecurityCards({hasEmployee}:{hasEmployee:boolean}){
  return <div className="grid g-2">
    <PersonalMfaPanel/>
    {hasEmployee&&<KioskPinPanel/>}
  </div>;
}

function KioskPinPanel(){
  const pin=useData(()=>api<KioskPinStatus>('/self/kiosk-pin'),[]);
  const [pinValue,setPinValue]=useState('');
  const [pinMsg,setPinMsg]=useState('');
  const [pinErr,setPinErr]=useState('');
  const [pinBusy,setPinBusy]=useState(false);

  async function savePin(e:FormEvent){
    e.preventDefault();
    setPinBusy(true);setPinErr('');setPinMsg('');
    try{
      await api('/self/kiosk-pin',{method:'POST',body:JSON.stringify({pin:pinValue})});
      setPinValue('');
      setPinMsg('Kiosk PIN updated. You can now clock in/out on shared site kiosks.');
      await pin.reload();
    }catch(ex){setPinErr((ex as Error).message)}finally{setPinBusy(false)}
  }

  return <Panel
      title="Site kiosk PIN"
      sub="Set a personal 4–8 digit numeric PIN to clock in or out on shared site tablet terminals."
    >
      <form className="panel-body" onSubmit={savePin}>
        <div style={{marginBottom:10}}>
          <Pill tone={pin.data?.configured?'ok':'neutral'}>{pin.data?.configured?'Kiosk PIN configured':'No kiosk PIN set'}</Pill>
        </div>
        <label>
          {pin.data?.configured?'New Kiosk PIN (4–8 digits)':'Set Kiosk PIN (4–8 digits)'}
          <input
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4,8}"
            minLength={4}
            maxLength={8}
            required
            value={pinValue}
            onChange={e=>setPinValue(e.target.value.replace(/\D/g,''))}
            placeholder="e.g. 4829"
            autoComplete="off"
          />
        </label>
        <p className="muted" style={{fontSize:12,margin:'0 0 12px'}}>PINs are stored using salted scrypt hashing and are never visible to administrators.</p>
        {pinErr&&<div className="alert error" role="alert">{pinErr}</div>}
        {pinMsg&&<div className="alert" role="status">{pinMsg}</div>}
        <button className="button primary" disabled={pinBusy}><KeyRound size={14}/>{pinBusy?'Saving…':pin.data?.configured?'Update Kiosk PIN':'Save Kiosk PIN'}</button>
      </form>
    </Panel>;
}

type SecurityPolicyData={requireAdminMfa:boolean;requireAllMfa:boolean;updatedAt:string|null;activeAllowlistCount:number;enrolledMfaUsers:number;clientIp:string};
type AllowlistResp={clientIp:string;items:{id:string;label:string;cidrOrIp:string;status:string;createdAt:string}[]};

export function SecurityPolicyPanel(){
  const policy=useData(()=>api<SecurityPolicyData>('/security/policy'),[]);
  const allow=useData(()=>api<AllowlistResp>('/security/ip-allowlist'),[]);
  const [label,setLabel]=useState('');
  const [cidr,setCidr]=useState('');
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);

  async function savePolicy(next:{requireAdminMfa:boolean;requireAllMfa:boolean}){
    setBusy(true);setErr('');setMsg('');
    try{
      await api('/security/policy',{method:'PUT',body:JSON.stringify(next)});
      await policy.reload();
      setMsg('Organization security policy updated.');
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function addIp(e:FormEvent){
    e.preventDefault();
    setBusy(true);setErr('');setMsg('');
    try{
      await api('/security/ip-allowlist',{method:'POST',body:JSON.stringify({label,cidrOrIp:cidr})});
      setLabel('');setCidr('');
      await Promise.all([allow.reload(),policy.reload()]);
      setMsg('IP allowlist rule added.');
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function removeIp(id:string){
    setBusy(true);setErr('');setMsg('');
    try{
      await api(`/security/ip-allowlist/${id}`,{method:'DELETE'});
      await Promise.all([allow.reload(),policy.reload()]);
      setMsg('IP allowlist rule removed.');
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  const p=policy.data;
  const rules=allow.data?.items||[];
  const myIp=allow.data?.clientIp||p?.clientIp||'';

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Users with 2FA',value:p?.enrolledMfaUsers??0,sub:'Active TOTP authenticators',tone:'ok',icon:Smartphone},
      {label:'Admin 2FA policy',value:p?.requireAdminMfa?'Required':'Optional',sub:p?.requireAllMfa?'All users required':'Configurable below',tone:p?.requireAdminMfa?'ok':'info',icon:ShieldCheck},
      {label:'IP allowlist rules',value:rules.length,sub:rules.length?'Restricting logins by IP':'Open to any IP',tone:rules.length?'accent':'neutral',icon:GlobeLock},
      {label:'Your current IP',value:myIp||'—',sub:'Add before enforcing allowlist',tone:'info',icon:CheckCircle2},
    ]}/>

    <Panel
      title="Two-factor authentication policy (3-tier governance)"
      sub="2FA is optional by default so employees can opt in from My Account. Use the switches below to mandate 2FA company-wide or for admins, and override individual users (Require or Exempt) in Accounts & Reporting or Administrator Roles."
    >
      {policy.loading?<Loading/>:policy.error?<ErrorState error={policy.error} retry={policy.reload}/>:p&&<div className="panel-body">
        <div className="stack" style={{gap:10}}>
          <label className="chk-inline">
            <input
              type="checkbox"
              checked={p.requireAdminMfa}
              disabled={busy}
              onChange={e=>void savePolicy({requireAdminMfa:e.target.checked,requireAllMfa:e.target.checked?p.requireAllMfa:false})}
            />
            <span><strong>Require 2FA for Administrators</strong> — HR, Attendance, and System Admins must enroll in TOTP 2FA on next sign-in (unless individually exempted).</span>
          </label>
          <label className="chk-inline">
            <input
              type="checkbox"
              checked={p.requireAllMfa}
              disabled={busy}
              onChange={e=>void savePolicy({requireAdminMfa:e.target.checked?true:p.requireAdminMfa,requireAllMfa:e.target.checked})}
            />
            <span><strong>Require 2FA for All Employees</strong> — Enforce authenticator enrollment across the entire organization (except individually exempted users).</span>
          </label>
        </div>
      </div>}
    </Panel>

    <Panel
      title="Company IP / CIDR allowlist"
      sub="When one or more rules are active, sign-ins and API requests are only permitted from matching corporate IPs or VPN CIDR ranges."
    >
      <div className="panel-body">
        {rules.length===0&&myIp&&<div className="info-strip" style={{marginBottom:12}}>
          <ShieldAlert size={15}/>
          <span><strong>Tip before enabling:</strong> Your detected client IP is <code className="mono">{myIp}</code>. Add your own office/VPN IP first so you do not lock yourself out.</span>
          <button type="button" className="button sm" onClick={()=>{setLabel('Current Admin IP');setCidr(myIp)}}>Fill my IP</button>
        </div>}
        <form className="roster-form" style={{padding:0,marginBottom:14}} onSubmit={addIp}>
          <label>Network label<input value={label} onChange={e=>setLabel(e.target.value)} required maxLength={120} placeholder="e.g. Corporate HQ VPN"/></label>
          <label>IP address or IPv4 CIDR<input value={cidr} onChange={e=>setCidr(e.target.value)} required maxLength={80} placeholder="e.g. 203.0.113.0/24"/></label>
          <button className="button primary" disabled={busy}><Plus size={14}/>Add rule</button>
        </form>
      </div>
      {allow.loading?<Loading/>:allow.error?<ErrorState error={allow.error} retry={allow.reload}/>:
        <DataGrid
          label="IP allowlist"
          rows={rules}
          rowKey={r=>r.id}
          empty="No IP restrictions configured — logins are allowed from any network."
          columns={[
            {id:'lbl',label:'Label',render:r=><strong>{r.label}</strong>},
            {id:'ip',label:'IP / CIDR',render:r=><code className="mono">{r.cidrOrIp}</code>},
            {id:'st',label:'Status',render:r=><Pill tone="ok">{r.status}</Pill>},
            {id:'at',label:'Added',render:r=><span className="mono">{dateTime(r.createdAt)}</span>},
            {id:'act',label:'',render:r=><button type="button" className="button sm danger" disabled={busy} onClick={()=>void removeIp(r.id)} aria-label={`Remove ${r.label}`}><Trash2 size={13}/>Remove</button>},
          ]}
        />}
    </Panel>
  </div>;
}

type DelegationItem={id:string;managerEmployeeId:string;managerName:string;delegateEmployeeId:string;delegateName:string;startDate:string;endDate:string;reason:string;status:string};
type DelegationsResp={myEmployeeId:string|null;outgoing:DelegationItem[];incoming:DelegationItem[];eligibleManagers:{id:string;displayName:string;employeeNumber:string}[]};

export function DelegationDialog({open,onClose,onChanged}:{open:boolean;onClose:()=>void;onChanged?:()=>void}){
  const d=useData(()=>open?api<DelegationsResp>('/team/delegations'):Promise.resolve(null),[open]);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const today=ymd(new Date());

  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fd=new FormData(e.currentTarget);
    setBusy(true);setErr('');setMsg('');
    try{
      await api('/team/delegations',{method:'POST',body:JSON.stringify({
        delegateEmployeeId:fd.get('delegateEmployeeId'),
        startDate:fd.get('startDate'),
        endDate:fd.get('endDate'),
        reason:fd.get('reason'),
      })});
      e.currentTarget.reset();
      await d.reload();
      setMsg('Out-of-office approval delegation saved.');
      onChanged?.();
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function revoke(id:string){
    setBusy(true);setErr('');setMsg('');
    try{
      await api(`/team/delegations/${id}`,{method:'DELETE'});
      await d.reload();
      setMsg('Delegation revoked.');
      onChanged?.();
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  return <Dialog open={open} onClose={onClose} wide title="Out-of-office approval delegation" sub="Temporarily authorize another manager to view and approve your direct team's leave requests while you are away.">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    {d.loading?<Loading/>:d.error?<ErrorState error={d.error} retry={d.reload}/>:d.data&&<div className="stack">
      <form className="form-section" onSubmit={create}>
        <h4>Assign acting delegate</h4>
        <div className="sub-grid-3">
          <label>Delegate manager
            <select name="delegateEmployeeId" required defaultValue="">
              <option value="" disabled>Select manager</option>
              {d.data.eligibleManagers.map(m=><option key={m.id} value={m.id}>{m.displayName} ({m.employeeNumber})</option>)}
            </select>
          </label>
          <label>Start date<input type="date" name="startDate" required defaultValue={today}/></label>
          <label>End date<input type="date" name="endDate" required defaultValue={today}/></label>
        </div>
        <label>Note / reason (optional)<input name="reason" maxLength={400} placeholder="e.g. Annual leave coverage"/></label>
        <button className="button primary sm" disabled={busy||!d.data.eligibleManagers.length}><UserCheck size={14}/>{busy?'Saving…':'Save delegation'}</button>
      </form>

      {d.data.incoming.length>0&&<div className="form-section">
        <h4>Delegated to you (active)</h4>
        <ul className="timeline" style={{margin:0}}>
          {d.data.incoming.map(x=><li key={x.id}><b>Covering for {x.managerName}</b><small className="mono">{x.startDate} → {x.endDate}{x.reason?` · ${x.reason}`:''}</small></li>)}
        </ul>
      </div>}

      <div className="form-section" style={{marginBottom:0}}>
        <h4>Your outgoing delegations</h4>
        {d.data.outgoing.length===0?<p className="muted" style={{margin:0,fontSize:12}}>No delegations configured.</p>:
          <DataGrid
            label="Outgoing delegations"
            rows={d.data.outgoing}
            rowKey={x=>x.id}
            empty="None."
            columns={[
              {id:'del',label:'Delegate',render:x=><strong>{x.delegateName}</strong>},
              {id:'dt',label:'Window',render:x=><span className="mono">{x.startDate} → {x.endDate}</span>},
              {id:'st',label:'Status',render:x=><Pill tone={x.status==='Active'?'ok':'neutral'}>{x.status}</Pill>},
              {id:'act',label:'',render:x=>x.status==='Active'&&<button type="button" className="button sm danger" disabled={busy} onClick={()=>void revoke(x.id)}>Revoke</button>},
            ]}
          />}
      </div>
    </div>}
    <div className="dlg-foot" style={{padding:'8px 0 12px'}}>
      <button type="button" className="button" onClick={onClose}>Close</button>
    </div>
  </Dialog>;
}
