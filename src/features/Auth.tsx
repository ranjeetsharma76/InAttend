import {ArrowLeft,ArrowRight,CalendarRange,CheckCircle2,Eye,EyeOff,KeyRound,MailCheck,Radio,ShieldCheck,UserCog,UserRound,Users,Wallet} from 'lucide-react';
import {InAttendLogo} from '../components/brand/InAttendLogo';
import {CompanyBrandMark,type CompanyBranding} from '../components/brand/CompanyBrandMark';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../api';
import {SetupWizard} from './SetupWizard';
import loginBackdrop from '../assets/images/login_corporate_backdrop_1797171275545.jpg';

const REMEMBER_KEY='inattend.remember.username';

const DEMO_ACCOUNTS=[
  {username:'rajesh.kulkarni',role:'MD / Admin',hint:'Full HR, Ops & System',icon:UserCog},
  {username:'meera.deshmukh',role:'VP Engineering',hint:'Department Manager',icon:UserRound},
  {username:'ananya.sharma',role:'Team Lead',hint:'Direct Approvals',icon:UserRound},
  {username:'rahul.mehta',role:'Employee',hint:'Self-Service & Punch',icon:UserRound},
] as const;

const CAPABILITIES=[
  {
    index:'01.',
    icon:Users,
    title:'People & Org Directory',
    copy:'Employee 360 profiles, multi-site hierarchy, lifecycle events, and self-service documents.',
  },
  {
    index:'02.',
    icon:CalendarRange,
    title:'Attendance, Shifts & Leave',
    copy:'Multi-site rosters, overnight rules, team heatmaps, and automated leave ledgers.',
  },
  {
    index:'03.',
    icon:Wallet,
    title:'Sealed Payroll & Expenses',
    copy:'Guided pay runs, salary revisions, arrears, reimbursements, and statutory exports.',
  },
  {
    index:'04.',
    icon:Radio,
    title:'Biometric & Kiosk Gateway',
    copy:'Multi-vendor device sync, offline queue recovery, and geo-fenced mobile check-ins.',
  },
] as const;

function readRememberedUsername(){
  try{return localStorage.getItem(REMEMBER_KEY)||''}catch{return ''}
}

export function Auth({setupRequired,setupRecoveryRequired=false,setupEnabled,dbProvider,setupProviderReady,previewData,activeCompany,notice,onLogin}:{setupRequired:boolean;setupRecoveryRequired?:boolean;setupEnabled:boolean;dbProvider?:string;setupProviderReady?:boolean;previewData?:boolean;activeCompany?:{id:string;name:string;branding?:CompanyBranding}|null;notice?:string;onLogin:()=>void}){
  const initialRemembered=readRememberedUsername();
  const [username,setUsername]=useState(initialRemembered);
  const [password,setPassword]=useState('');
  const [rememberMe,setRememberMe]=useState(Boolean(initialRemembered));
  const [totpCode,setTotpCode]=useState('');
  const [mfaStep,setMfaStep]=useState(false);
  const [forgotMode,setForgotMode]=useState(false);
  const [resetMode,setResetMode]=useState(false);
  const [resetToken,setResetToken]=useState('');
  const [newPassword,setNewPassword]=useState('');
  const [confirmPassword,setConfirmPassword]=useState('');
  const [resetDone,setResetDone]=useState('');
  const [forgotId,setForgotId]=useState(initialRemembered);
  const [forgotNote,setForgotNote]=useState('');
  const [forgotDone,setForgotDone]=useState('');
  const [showPw,setShowPw]=useState(false);
  const [imgFailed,setImgFailed]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    const rawHash=window.location.hash||'';
    const match=rawHash.match(/reset-token=([^&]+)/i);
    if(match&&match[1]){
      setResetToken(decodeURIComponent(match[1]));
      setResetMode(true);
      setForgotMode(false);
      try{history.replaceState(null,'','#/');}catch{}
    }
  },[]);

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setBusy(true);
    setError('');
    const form=e.currentTarget;
    const values=setupRequired
      ?Object.fromEntries(new FormData(form))
      :{username,password,rememberMe,...(mfaStep?{totpCode}:{})};
    try{
      const resp=await api<{mfaRequired?:boolean}>(setupRequired?'/setup':'/login',{method:'POST',body:JSON.stringify(values)});
      if(!setupRequired&&resp?.mfaRequired){
        setMfaStep(true);
        setTotpCode('');
        return;
      }
      if(!setupRequired){
        try{
          if(rememberMe)localStorage.setItem(REMEMBER_KEY,username.trim());
          else localStorage.removeItem(REMEMBER_KEY);
        }catch{}
      }
      if(setupRequired){form.reset();setUsername('');setPassword('');}
      setMfaStep(false);setTotpCode('');
      onLogin();
    }catch(err){
      setError((err as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function submitForgot(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    setBusy(true);
    setError('');
    setForgotDone('');
    try{
      const resp=await api<{message?:string}>('/forgot-password',{
        method:'POST',
        body:JSON.stringify({identifier:forgotId.trim(),note:forgotNote.trim()})
      });
      setForgotDone(resp?.message||'Your password reset request has been logged for HR / IT Administration.');
      setForgotNote('');
    }catch(err){
      setError((err as Error).message);
    }finally{
      setBusy(false);
    }
  }

  async function submitResetPassword(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(newPassword!==confirmPassword){
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    setError('');
    setResetDone('');
    try{
      const resp=await api<{message?:string}>('/reset-password',{
        method:'POST',
        body:JSON.stringify({token:resetToken.trim(),newPassword})
      });
      setResetDone(resp?.message||'Your password has been updated. You can sign in now.');
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
    }catch(err){
      setError((err as Error).message);
    }finally{
      setBusy(false);
    }
  }

  function fillAccount(user:string){
    setUsername(user);
    setPassword('InAttend#2026');
    setMfaStep(false);
    setForgotMode(false);
    setResetMode(false);
    setForgotDone('');
    setResetDone('');
    setTotpCode('');
    setError('');
  }

  function openForgot(){
    setForgotId(username.trim()||forgotId);
    setForgotMode(true);
    setResetMode(false);
    setForgotDone('');
    setResetDone('');
    setError('');
    setMfaStep(false);
  }

  if(setupRequired&&!setupRecoveryRequired){
    return <SetupWizard setupEnabled={setupEnabled} dbProvider={dbProvider} setupProviderReady={setupProviderReady} onComplete={onLogin}/>;
  }

  return <div className="auth">
    <section className="auth-form">
      <div className="auth-card">
        <div className="auth-heading">
          <h2>{setupRecoveryRequired?'Setup needs attention':setupRequired?'Set up InAttend':resetMode?'Set a new password':forgotMode?'Reset your password':mfaStep?'Two-factor check':'Welcome back'}</h2>
          <p>{setupRecoveryRequired?'An administrator needs to review this installation before continuing.':setupRequired
            ?'Create your first legal entity and administrator account.'
            :resetMode
              ?'Paste the single-use reset token sent to your email and choose a strong new password.'
              :forgotMode
                ?'Enter your username or work email to receive a 30-minute self-service reset link or log an IT reset ticket.'
                :mfaStep
                  ?'Enter the 6-digit code from your authenticator app or a recovery code.'
                  :'Use your work account to continue'}</p>
        </div>

        {notice&&!error&&!forgotMode&&!resetMode&&<div className="alert warn" role="status">{notice}</div>}

        {setupRecoveryRequired?<div className="alert warn" role="alert">Contact your system administrator to recover the existing installation.</div>:resetMode?<form onSubmit={submitResetPassword} className="auth-fields">
          <label>
            Reset token
            <input
              name="token"
              value={resetToken}
              onChange={e=>setResetToken(e.target.value)}
              required
              minLength={16}
              maxLength={200}
              autoComplete="off"
              autoFocus
              placeholder="Paste the token from your reset email"
            />
          </label>
          <label>
            New password
            <input
              name="newPassword"
              type={showPw?'text':'password'}
              value={newPassword}
              onChange={e=>setNewPassword(e.target.value)}
              required
              minLength={12}
              autoComplete="new-password"
              placeholder="Min 12 chars with upper, lower, digit & symbol"
            />
          </label>
          <label>
            Confirm new password
            <input
              name="confirmPassword"
              type={showPw?'text':'password'}
              value={confirmPassword}
              onChange={e=>setConfirmPassword(e.target.value)}
              required
              minLength={12}
              autoComplete="new-password"
              placeholder="Re-enter your new password"
            />
          </label>
          {error&&<div className="alert error" role="alert">{error}</div>}
          {resetDone&&<div className="alert auth-ok" role="status"><CheckCircle2 size={15}/><span>{resetDone}</span></div>}
          <button className="auth-submit" disabled={busy}>
            <KeyRound size={16}/>
            <span>{busy?'Updating password…':'Update password'}</span>
          </button>
          <button
            type="button"
            className="auth-back-link"
            onClick={()=>{setResetMode(false);setForgotMode(false);setError('');setResetDone('')}}
          >
            <ArrowLeft size={14}/>Back to sign in
          </button>
        </form>
        :forgotMode?<form onSubmit={submitForgot} className="auth-fields">
          <label>
            Username or work email
            <input
              name="identifier"
              value={forgotId}
              onChange={e=>setForgotId(e.target.value)}
              required
              minLength={3}
              maxLength={160}
              autoComplete="username"
              autoFocus
              placeholder="e.g. rajesh.kulkarni or name@company.com"
            />
          </label>
          <label>
            Additional note (optional)
            <input
              name="note"
              value={forgotNote}
              onChange={e=>setForgotNote(e.target.value)}
              maxLength={300}
              placeholder="e.g. Locked out after device change"
            />
          </label>
          {error&&<div className="alert error" role="alert">{error}</div>}
          {forgotDone&&<div className="alert auth-ok" role="status"><CheckCircle2 size={15}/><span>{forgotDone}</span></div>}
          <button className="auth-submit" disabled={busy}>
            <MailCheck size={16}/>
            <span>{busy?'Submitting request…':'Request password reset'}</span>
          </button>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}>
            <button
              type="button"
              className="auth-back-link"
              onClick={()=>{setForgotMode(false);setError('');setForgotDone('')}}
            >
              <ArrowLeft size={14}/>Back to sign in
            </button>
            <button
              type="button"
              className="auth-forgot-btn"
              onClick={()=>{setResetMode(true);setForgotMode(false);setError('');setResetDone('')}}
            >
              Have a reset token?
            </button>
          </div>
        </form>
        :<form onSubmit={submit} className="auth-fields">
          {setupRequired&&<>
            <label>Setup key<input name="setupKey" type="password" required autoComplete="off"/></label>
            <label>Organization name<input name="companyName" required maxLength={160}/></label>
            <label>Administrator name<input name="displayName" required maxLength={150}/></label>
          </>}
          {!mfaStep?<>
            <label>
              Username
              <input
                name="username"
                value={username}
                onChange={e=>setUsername(e.target.value)}
                required
                minLength={3}
                maxLength={100}
                autoComplete="username"
                autoFocus
                placeholder="e.g. rajesh.kulkarni"
              />
            </label>
            <label>
              Password
              <div className="auth-pw-wrap">
                <input
                  name="password"
                  type={showPw?'text':'password'}
                  value={password}
                  onChange={e=>setPassword(e.target.value)}
                  required
                  minLength={setupRequired?12:1}
                  autoComplete={setupRequired?'new-password':'current-password'}
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  className="auth-pw-toggle"
                  onClick={()=>setShowPw(v=>!v)}
                  aria-label={showPw?'Hide password':'Show password'}
                >
                  {showPw?<EyeOff size={15}/>:<Eye size={15}/>}
                </button>
              </div>
            </label>
            {!setupRequired&&<div className="auth-row">
              <label className="auth-remember">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={e=>setRememberMe(e.target.checked)}
                />
                <span>Remember me (30 days)</span>
              </label>
              <button type="button" className="auth-forgot-btn" onClick={openForgot}>
                Forgot password?
              </button>
            </div>}
          </>:<>
            <label>
              Authenticator or recovery code
              <input
                name="totpCode"
                value={totpCode}
                onChange={e=>setTotpCode(e.target.value)}
                required
                maxLength={32}
                autoComplete="one-time-code"
                autoFocus
                placeholder="123456 or XXXX-XXXX"
              />
            </label>
            <button
              type="button"
              className="link"
              style={{marginBottom:6,display:'inline-flex',alignItems:'center',gap:6}}
              onClick={()=>{setMfaStep(false);setTotpCode('');setError('')}}
            >
              <KeyRound size={13}/>Use a different account
            </button>
          </>}
          {setupRequired&&<small className="hint">At least 12 characters with uppercase, lowercase, a number and a special character.</small>}
          {error&&<div className="alert error" role="alert">{error}</div>}
          <button className="auth-submit" disabled={busy||(setupRequired&&!setupEnabled)}>
            <span>{busy?'Verifying…':setupRequired?'Create organization':mfaStep?'Verify & sign in':'Sign in to inAttend'}</span>
            <ArrowRight size={16} className="auth-submit-arrow"/>
          </button>
          {!setupRequired&&!activeCompany?.branding?.whiteLabel&&<div className="auth-powered-by">Powered by <strong>inAttend</strong></div>}
        </form>}

        {!setupRecoveryRequired&&!setupRequired&&!forgotMode&&previewData&&<div className="auth-demo">
          <div className="auth-demo-head">
            <span>Quick workspace sign-in</span>
            <code>InAttend#2026</code>
          </div>
          <div className="auth-demo-btns">
            {DEMO_ACCOUNTS.map(acc=>{
              const Icon=acc.icon;
              const selected=username===acc.username;
              return <button
                key={acc.username}
                type="button"
                className={selected?'is-selected':''}
                onClick={()=>fillAccount(acc.username)}
              >
                <span className="auth-demo-row"><Icon size={13}/><strong>{acc.role}</strong></span>
                <small>{acc.hint}</small>
              </button>;
            })}
          </div>
        </div>}

        <div className="fine">
          <ShieldCheck size={15}/>
          <span>Organization- and site-scoped access with auditable sessions. Powered by enterprise security controls.</span>
        </div>
      </div>
    </section>

    <section className="auth-hero" aria-label="inAttend capabilities">
      {!imgFailed&&<img
        src={loginBackdrop}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="auth-hero-img"
        onError={()=>setImgFailed(true)}
      />}
      <div className="auth-hero-scrim" aria-hidden="true"/>

      <div className="auth-hero-top">
        <div className="auth-hero-brand">
          <InAttendLogo variant="full-dark" size={260}/>
        </div>
        <div className="auth-hero-meta">
          <span>Attendance</span>
          <span aria-hidden="true">·</span>
          <span>Rosters</span>
          <span aria-hidden="true">·</span>
          <span>Payroll</span>
          <span aria-hidden="true">·</span>
          <span>Lifecycle</span>
        </div>
      </div>

      <div className="auth-hero-body">
        {!setupRequired&&activeCompany?.name&&(
          <div className="auth-hero-co-pill">
            <span className="auth-company-dot" aria-hidden="true"/>
            {activeCompany.branding?.logoDataUrl
              ?<CompanyBrandMark companyName={activeCompany.name} logoDataUrl={activeCompany.branding.logoDataUrl} variant="wide"/>
              :<span className="auth-company-name">{activeCompany.name}</span>}
          </div>
        )}
        <h1>
          People, attendance, and{' '}
          <br className="auth-hero-br"/>
          <span className="auth-hero-line2">
            <span className="auth-hero-em">
              sealed payroll
              <svg className="auth-hero-curve" viewBox="0 0 240 22" fill="none" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <linearGradient id="sealedPayrollCurve" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#10b981"/>
                    <stop offset="55%" stopColor="#2dd4bf"/>
                    <stop offset="100%" stopColor="#38bdf8"/>
                  </linearGradient>
                </defs>
                <path d="M3 16.5C58 4.2 152 2.4 237 13.8" stroke="url(#sealedPayrollCurve)" strokeWidth="4.2" strokeLinecap="round"/>
                <path d="M36 19.6C98 11.4 166 11.1 224 17.5" stroke="#5eead4" strokeOpacity="0.42" strokeWidth="1.6" strokeLinecap="round"/>
              </svg>
            </span>
            {' '}— built for speed.
          </span>
        </h1>
        <p className="auth-hero-lead">One standalone workforce platform uniting employee records, multi-site attendance, shift rosters, leave, and compliant payroll.</p>

        <div className="auth-pillars">
          {CAPABILITIES.map(item=>{
            const Icon=item.icon;
            return <article key={item.index} className="auth-pillar">
              <div className="auth-pillar-top">
                <span className="auth-pillar-num mono">{item.index}</span>
                <span className="auth-pillar-icon"><Icon size={16}/></span>
              </div>
              <h3>{item.title}</h3>
              <p>{item.copy}</p>
            </article>;
          })}
        </div>
      </div>

      <footer>
        <span>inAttend · Multi-Site Workforce Operations</span>
        <span>Site-timezone accuracy · Immutable audit trail</span>
      </footer>
    </section>
  </div>;
}
