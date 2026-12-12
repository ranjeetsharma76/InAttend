import {ArrowRight,CalendarCheck2,Fingerprint,ShieldCheck,Users} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
// Split sign-in layout following the supplied enterprise reference (form left, product panel right).
export function Auth({setupRequired,setupEnabled,onLogin}:{setupRequired:boolean;setupEnabled:boolean;onLogin:()=>void}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError('');const form=e.currentTarget;const values=Object.fromEntries(new FormData(form));try{await api(setupRequired?'/setup':'/login',{method:'POST',body:JSON.stringify(values)});if(setupRequired)form.reset();onLogin()}catch(err){setError((err as Error).message)}finally{setBusy(false)}}
 return <div className="auth">
  <section className="auth-form"><div className="auth-card">
   <div className="brand" style={{color:'var(--text)',marginBottom:28}}><span className="brand-mark"><Fingerprint size={16}/></span><span><b>InAttend</b><small style={{color:'var(--muted)'}}>Workforce Management</small></span></div>
   <h2>{setupRequired?'Set up InAttend':'Welcome back'}</h2><p>{setupRequired?'Create the first organization and administrator account.':'Sign in to your InAttend workspace.'}</p>
   {setupRequired&&!setupEnabled&&<div className="alert error">Setup is disabled. Set INATTEND_SETUP_KEY in the API environment and restart the API.</div>}
   <form onSubmit={submit}>
    {setupRequired&&<><label>Setup key<input name="setupKey" type="password" required autoComplete="off"/></label><label>Organization name<input name="companyName" required maxLength={160}/></label><label>Administrator name<input name="displayName" required maxLength={150}/></label></>}
    <label>Username<input name="username" required minLength={3} maxLength={100} autoComplete="username" autoFocus/></label>
    <label>Password<input name="password" type="password" required minLength={setupRequired?12:1} autoComplete={setupRequired?'new-password':'current-password'}/></label>
    {setupRequired&&<small className="hint">At least 12 characters with uppercase, lowercase, a number and a special character.</small>}
    {error&&<div className="alert error" role="alert">{error}</div>}
    <button className="button primary full" disabled={busy||(setupRequired&&!setupEnabled)}>{busy?'Please wait…':setupRequired?'Create organization':'Sign in to InAttend'}<ArrowRight size={16}/></button>
   </form>
   <div className="fine"><ShieldCheck size={14}/><span>Organization-scoped access. Password recovery is not yet available.</span></div>
  </div></section>
  <section className="auth-hero" aria-hidden>
   <div style={{position:'relative',zIndex:1,display:'flex',alignItems:'center',gap:10}}><span className="brand-mark"><Fingerprint size={16}/></span><b>InAttend</b><span style={{color:'#8f9cb8',fontSize:12,letterSpacing:'.2em'}}>STANDALONE</span></div>
   <div style={{position:'relative',zIndex:1}}><h1>Every punch. Every shift.<br/>One clear workspace.</h1><p>Attendance-first workforce management: raw punch evidence, leave requests and approvals, device ingestion and role-based dashboards for employees, managers and administrators.</p>
    <div className="hero-chips"><span><Fingerprint size={14}/>Device & web punches</span><span><CalendarCheck2 size={14}/>Leave & holidays</span><span><Users size={14}/>Role workspaces</span></div></div>
   <footer><span>InAttend · Workforce Management</span><span>Standalone installation</span></footer>
  </section>
 </div>;
}
