import {useState, type FormEvent} from 'react';
import {api} from '../api';

const steps=['Database','Organization','Administrator','Review'] as const;

export function SetupWizard({setupEnabled,dbProvider,setupProviderReady,onComplete}:{setupEnabled:boolean;dbProvider?:string;setupProviderReady?:boolean;onComplete:()=>void}){
  const [step,setStep]=useState(0);
  const [database,setDatabase]=useState(dbProvider==='mssql'?'mssql':'sqlite');
  const [companyName,setCompanyName]=useState('');
  const [displayName,setDisplayName]=useState('');
  const [username,setUsername]=useState('');
  const [password,setPassword]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [setupKey,setSetupKey]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  // Guided setup remains SQLite-only even if an older server advertises readiness.
  const mssqlReady=false;
  const serverReady=dbProvider==='sqlite';
  const selectedReady=database===dbProvider&&serverReady;
  const databaseLabel=dbProvider==='mssql'?'Microsoft SQL Server (server configured)':'SQLite (server configured)';
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setError('');
    if(step<steps.length-1){
      if(step===0&&!selectedReady)return;
      if(step===1&&!companyName.trim()){setError('Enter an organization name.');return}
      if(step===2&&(!displayName.trim()||username.trim().length<3)){setError('Enter an administrator name and a username of at least 3 characters.');return}
      if(step===2&&!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/.test(password)){setError('Choose a password that meets the requirements.');return}
      if(step===2&&password!==confirmation){setError('Passwords do not match.');return}
      setStep(step+1);return;
    }
    if(!selectedReady||!setupEnabled)return;
    setBusy(true);
    try{
      await api('/setup',{method:'POST',body:JSON.stringify({setupKey,companyName:companyName.trim(),displayName:displayName.trim(),username:username.trim(),password})});
      setPassword('');setConfirmation('');setSetupKey('');
      onComplete();
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  return <form className="auth-fields setup-wizard" onSubmit={submit}>
    <ol className="setup-steps" aria-label="Setup progress">
      {steps.map((name,index)=><li key={name} aria-current={index===step?'step':undefined} className={index===step?'active':''}><span>{index+1}</span>{name}</li>)}
    </ol>
    {step===0&&<>
      <h3>Choose a database</h3>
      <p>Database connections are configured on the server before setup. Choosing an option here does not change that configuration or migrate data.</p>
      <label>Database option<select value={database} onChange={e=>setDatabase(e.target.value)}>
        <option value="sqlite">SQLite — local setup</option>
        <option value="mssql">{mssqlReady?'Microsoft SQL Server — server configured':'Microsoft SQL Server — not yet available'}</option>
        <option value="postgres">PostgreSQL — not yet available</option>
      </select></label>
      {database==='mssql'&&mssqlReady?<p className="setup-note">The server is connected to Microsoft SQL Server in standalone mode and the database schema is in place. Use a new, empty database, keep the setup key on the server, and configure SQL Server backups before entering real data. Database passwords are never entered in the browser.</p>:database==='sqlite'&&dbProvider==='sqlite'?<p className="setup-note">The server is connected to SQLite. Use a new, empty database, configure its location and a setup key on the server, and keep backups in a protected location.</p>:<div className="setup-note" role="status">
        <p>This guided setup currently requires a server configured with SQLite. Network database setup requires additional bootstrap, least-privilege, and isolation verification. No database configuration will be changed here.</p>
        {database==='mssql'&&<ul>
          <li>Configure SQL Server credentials server-side only (SQL Login with <code>Encrypt=true</code> and a CA-trusted certificate in production). Never enter database passwords in the browser.</li>
          <li>Run <code>node scripts/migrate-database.js</code> out-of-band with the migration identity.</li>
          <li>Ensure the bootstrap identity has <code>EXECUTE</code> on <code>dbo.inattend_bootstrap_setup_state</code>.</li>
          <li>Sensitive workflows, multi-company RLS, and least-privilege verification remain closed pending live restricted-identity tests.</li>
        </ul>}
      </div>}
    </>}
    {step===1&&<>
      <h3>Your organization</h3>
      <p>Enter the legal entity name. You can configure sites, shifts, leave and employees after signing in.</p>
      <label>Organization name<input value={companyName} onChange={e=>setCompanyName(e.target.value)} required maxLength={160} autoComplete="organization"/></label>
    </>}
    {step===2&&<>
      <h3>First administrator</h3>
      <p>This account manages the initial setup. Use a unique account and store its password securely.</p>
      <label>Administrator name<input value={displayName} onChange={e=>setDisplayName(e.target.value)} required maxLength={150} autoComplete="name"/></label>
      <label>Username<input value={username} onChange={e=>setUsername(e.target.value)} required minLength={3} maxLength={100} autoComplete="username"/></label>
      <label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password" aria-describedby="setup-password-hint"/></label>
      <small id="setup-password-hint" className="hint">At least 12 characters, including uppercase, lowercase, a number and a special character.</small>
      <label>Confirm password<input type="password" value={confirmation} onChange={e=>setConfirmation(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password"/></label>
    </>}
    {step===3&&<>
      <h3>Review and create</h3>
      <p>Confirm the details, then enter the setup key configured on the server. A main site and administrator roles will be created with your organization.</p>
      <dl className="setup-summary"><div><dt>Database</dt><dd>{databaseLabel}</dd></div><div><dt>Organization</dt><dd>{companyName}</dd></div><div><dt>Administrator</dt><dd>{displayName} ({username})</dd></div></dl>
      <label>Setup key<input type="password" value={setupKey} onChange={e=>setSetupKey(e.target.value)} required autoComplete="off"/></label>
      <p className="setup-note">After setup, sign in and complete organization settings. Remove the setup key from the server environment and restart when appropriate.</p>
    </>}
    {!setupEnabled&&<div className="alert error" role="alert">Setup is disabled. Configure a setup key of at least 32 characters in the server environment and restart.</div>}
    {error&&<div className="alert error" role="alert">{error}</div>}
    <div className="setup-actions">
      {step>0&&<button type="button" className="auth-back-link" disabled={busy} onClick={()=>{setError('');setStep(step-1)}}>Back</button>}
      <button className="auth-submit" disabled={busy||(step===0&&!selectedReady)||(step===3&&!setupEnabled)}>{busy?'Creating organization…':step===3?'Create organization':'Continue'}</button>
    </div>
  </form>;
}
