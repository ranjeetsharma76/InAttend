import {useEffect, useState, type FormEvent} from 'react';
import {api} from '../api';

const sqliteSteps=['Database','Organization','Administrator','Review'] as const;
const mssqlSteps=['Database','Connection','Administrator','Organization','Review & Finish'] as const;

type LifecycleInfo={
  lifecycleState:string;
  locked:boolean;
  setupTokenConfigured:boolean;
  activeTokenSource:'env'|'local'|'none';
  canGenerateLocalToken:boolean;
};

type MssqlProbeResult={
  ok:boolean;
  productVersion?:string;
  databaseName?:string;
  databaseId?:number|null;
  databaseExists?:boolean;
  willCreateDatabase?:boolean;
  schemaVersion?:number|null;
  rlsPolicies?:number;
  userCount?:number|null;
  companyCount?:number|null;
};

type MssqlSaveResult={
  ok:boolean;
  restartRequired:boolean;
  createdDatabase?:boolean;
  configPath:string;
  databaseName:string;
  schemaVersion:number|null;
  rlsPolicies:number;
  initialAdminProvisioned?:boolean;
  organizationProvisioned?:boolean;
  organizationName?:string|null;
  identities?:{bootLogin:string;runtimeLogin:string;companyLogin:string;tenantRoutingEnabled:boolean}|null;
  note:string;
};

export function SetupWizard({setupEnabled,dbProvider,onComplete}:{setupEnabled:boolean;dbProvider?:string;setupProviderReady?:boolean;onComplete:()=>void}){
  const [step,setStep]=useState(0);
  const [database,setDatabase]=useState(dbProvider==='mssql'?'mssql':'sqlite');
  const [companyName,setCompanyName]=useState('');
  const [skipOrg,setSkipOrg]=useState(false);
  const [displayName,setDisplayName]=useState('');
  const [username,setUsername]=useState('');
  const [password,setPassword]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [setupKey,setSetupKey]=useState('');
  const [showToken,setShowToken]=useState(false);
  const [copied,setCopied]=useState(false);
  const [generating,setGenerating]=useState(false);
  const [lifecycle,setLifecycle]=useState<LifecycleInfo>({
    lifecycleState:'UNINITIALIZED',
    locked:false,
    setupTokenConfigured:setupEnabled,
    activeTokenSource:setupEnabled?'env':'none',
    canGenerateLocalToken:false,
  });

  // SQL Server fields (AssetPlus-style guided setup)
  const [sqlServer,setSqlServer]=useState('localhost');
  const [sqlPort,setSqlPort]=useState('1433');
  const [sqlInstance,setSqlInstance]=useState('');
  const [sqlDatabase,setSqlDatabase]=useState('inattend_local');
  const [sqlAuthMode,setSqlAuthMode]=useState<'sql'|'windows'>('windows');
  const [sqlUser,setSqlUser]=useState('');
  const [sqlPassword,setSqlPassword]=useState('');
  const [sqlEncrypt,setSqlEncrypt]=useState(true);
  const [sqlTrustCert,setSqlTrustCert]=useState(true);
  const [createDbIfMissing,setCreateDbIfMissing]=useState(true);
  const [probe,setProbe]=useState<MssqlProbeResult|null>(null);
  const [saved,setSaved]=useState<MssqlSaveResult|null>(null);
  const [testing,setTesting]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    api<LifecycleInfo>('/setup/lifecycle').then(info=>setLifecycle(info)).catch(()=>{});
  },[]);

  const tokenReady=setupEnabled||lifecycle.setupTokenConfigured||setupKey.trim().length>=32;
  const isMssql=database==='mssql';
  const steps=isMssql?mssqlSteps:sqliteSteps;
  const selectedReady=database==='mssql'||(database==='sqlite'&&dbProvider==='sqlite');
  const mssqlNeedsAdmin=isMssql&&(probe?.userCount===0||Boolean(probe?.willCreateDatabase));
  const databaseLabel=isMssql?'Microsoft SQL Server':dbProvider==='mssql'?'Microsoft SQL Server (server configured)':'SQLite (local)';

  const pwChecks={
    len:password.length>=12,
    upper:/[A-Z]/.test(password),
    lower:/[a-z]/.test(password),
    digit:/\d/.test(password),
    sym:/[^A-Za-z0-9]/.test(password),
  };

  async function generateToken(){
    setError('');setCopied(false);setGenerating(true);
    try{
      const res=await api<{token:string;source:'local'}>('/setup/generate-token',{method:'POST'});
      setSetupKey(res.token);
      setShowToken(true);
      setLifecycle(prev=>({...prev,setupTokenConfigured:true,activeTokenSource:'local'}));
    }catch(err){setError((err as Error).message)}finally{setGenerating(false)}
  }

  async function copyToken(){
    if(!setupKey)return;
    try{
      await navigator.clipboard.writeText(setupKey);
      setCopied(true);
      setTimeout(()=>setCopied(false),2000);
    }catch{
      setError('Could not copy automatically. Select the token field and press Ctrl+C.');
    }
  }

  function renderTokenBox(){
    return <div className="setup-token-box">
      <div className="setup-token-head">
        <span>One-time setup token</span>
        <span className={`setup-badge ${tokenReady?'teal':''}`}>
          {lifecycle.activeTokenSource==='env'?'Server env':lifecycle.activeTokenSource==='local'?'Generated locally':'Not set'}
        </span>
      </div>
      <div className="setup-token-row">
        <input
          type={showToken?'text':'password'}
          value={setupKey}
          onChange={e=>setSetupKey(e.target.value)}
          placeholder="Paste 32+ char token or click Generate"
          autoComplete="off"
          required
          aria-label="One-time setup token"
        />
        <button type="button" className="setup-btn-ghost" onClick={()=>setShowToken(v=>!v)}>{showToken?'Hide':'Show'}</button>
        <button type="button" className="setup-btn-ghost" disabled={!setupKey} onClick={copyToken}>{copied?'Copied!':'Copy'}</button>
        {lifecycle.canGenerateLocalToken&&<button type="button" className="setup-btn-ghost" disabled={generating} onClick={generateToken}>{generating?'Generating…':'Generate'}</button>}
      </div>
    </div>;
  }

  function renderGuidedHelp(){
    if(step===0)return <details className="setup-help"><summary>Need help choosing a database?</summary><ul>
      <li><strong>Microsoft SQL Server:</strong> Best for multi-user office/enterprise deployments. Supports creating a new database automatically during setup.</li>
      <li><strong>SQLite:</strong> Best for quick single-machine evaluation or small local installs.</li>
    </ul></details>;
    if(isMssql&&step===1)return <details className="setup-help"><summary>Connection &amp; troubleshooting guide</summary><ul>
      <li>Click <strong>Generate</strong> on localhost to create a secure one-time token (no manual env restart needed).</li>
      <li>Check <strong>Create database if it does not exist</strong> to enter a brand-new database name (requires <code>CREATE DATABASE</code> permission on SQL Server).</li>
      <li>If using a local self-signed SQL Server certificate, keep <strong>Trust server certificate</strong> checked. Uncheck it in production with a CA-trusted cert.</li>
      <li>On this local instance, <code>sa</code> is disabled. Use <strong>Windows Integrated Auth</strong> or an enabled SQL login.</li>
    </ul></details>;
    if((isMssql&&step===2)||(!isMssql&&step===2))return <details className="setup-help"><summary>Administrator account guidance</summary><ul>
      <li>This user receives <code>hr_admin</code>, <code>attendance_admin</code>, and <code>system_admin</code> roles so you can configure the whole system.</li>
      <li>Store the password in a password manager — there is no hardcoded default password.</li>
    </ul></details>;
    if(isMssql&&step===3)return <details className="setup-help"><summary>About optional organization setup</summary><ul>
      <li>You can enter your legal entity name now, or check <strong>Skip organization setup for now</strong> to rename it later under Organization settings.</li>
    </ul></details>;
    return <details className="setup-help" open><summary>What happens when you finish? (3 SQL accounts &amp; passwords)</summary><ul>
      <li><strong>Creates 3 restricted SQL logins automatically:</strong> when creating a new SQL Server database, InAttend creates <code>_boot</code>, <code>_run</code>, and <code>_co1</code> with least-privilege <code>EXECUTE</code> grants only — no <code>db_owner</code>, DDL, or legacy cleanup permissions.</li>
      <li><strong>Why 3 accounts?</strong> Separation of duties for security: <code>_boot</code> (startup checks only), <code>_run</code> (restricted runtime routing), and <code>_co1</code> (scoped strictly to your company's approved procedures).</li>
      <li><strong>Do you need to maintain their passwords? No.</strong> InAttend generates strong random passwords automatically and stores them inside protected <code>.env.mssql</code> (<code>0600</code>). You never type or memorize them — just keep <code>.env.mssql</code> backed up securely.</li>
      <li><strong>Locks setup:</strong> writes <code>INATTEND_TRUSTED_TENANT_ROUTING=1</code> into <code>.env.mssql</code> and permanently locks the one-time token in external <code>installation-state.json</code>. Existing databases with users are never overwritten.</li>
    </ul></details>;
  }

  function mssqlPayload(includeProvisioning=false){
    return {
      setupKey,
      server:sqlServer.trim(),
      port:Number(sqlPort||1433),
      instance:sqlInstance.trim(),
      database:sqlDatabase.trim(),
      authMode:sqlAuthMode,
      username:sqlAuthMode==='sql'?sqlUser.trim():'',
      password:sqlAuthMode==='sql'?sqlPassword:'',
      encrypt:sqlEncrypt,
      trustServerCertificate:sqlTrustCert,
      createDatabaseIfMissing:createDbIfMissing,
      ...(includeProvisioning?{
        companyName:skipOrg?'':companyName.trim(),
        skipOrganization:skipOrg,
        ...(mssqlNeedsAdmin?{admin:{displayName:displayName.trim(),username:username.trim(),password}}:{}),
      }:{}),
    };
  }

  async function testMssql(){
    setError('');setProbe(null);
    if(!tokenReady){setError('Click Generate to create a local setup token, or configure INATTEND_SETUP_KEY (32+ chars) on the server.');return}
    if(!setupKey.trim()){setError('Enter or generate the setup token before testing SQL Server.');return}
    if(!sqlServer.trim()||!sqlDatabase.trim()){setError('Enter a SQL Server host and database name.');return}
    if(sqlAuthMode==='sql'&&!sqlUser.trim()){setError('Enter a SQL username.');return}
    setTesting(true);
    try{
      const res=await api<MssqlProbeResult>('/setup/mssql/test',{
        method:'POST',
        headers:{'X-InAttend-Setup-Token':setupKey},
        body:JSON.stringify(mssqlPayload(false)),
      });
      setProbe(res);
    }catch(err){setError((err as Error).message)}finally{setTesting(false)}
  }

  function validateAdminFields(){
    if(!displayName.trim()||username.trim().length<3){setError('Enter an administrator name and a username of at least 3 characters.');return false}
    if(!pwChecks.len||!pwChecks.upper||!pwChecks.lower||!pwChecks.digit||!pwChecks.sym){setError('Password must meet all 5 requirements below.');return false}
    if(password!==confirmation){setError('Passwords do not match.');return false}
    return true;
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setError('');
    if(isMssql){
      if(step===0){if(!selectedReady)return;setStep(1);return}
      if(step===1){
        if(!sqlServer.trim()||!sqlDatabase.trim()){setError('Enter a SQL Server host and database name.');return}
        if(sqlAuthMode==='sql'&&(!sqlUser.trim()||!sqlPassword)){setError('Enter SQL username and password.');return}
        if(!probe?.ok){setError('Test the SQL Server connection successfully before continuing.');return}
        setStep(2);return;
      }
      if(step===2){
        if(mssqlNeedsAdmin&&!validateAdminFields())return;
        setStep(3);return;
      }
      if(step===3){
        if(mssqlNeedsAdmin&&!skipOrg&&!companyName.trim()){setError('Enter an organization name or check "Skip organization setup for now".');return}
        setStep(4);return;
      }
      if(!tokenReady||!setupKey.trim()){setError('Enter or generate the setup token.');return}
      setBusy(true);
      try{
        const res=await api<MssqlSaveResult>('/setup/mssql/save',{
          method:'POST',
          headers:{'X-InAttend-Setup-Token':setupKey},
          body:JSON.stringify(mssqlPayload(true)),
        });
        setSqlPassword('');setPassword('');setConfirmation('');setSetupKey('');
        setSaved(res);
      }catch(err){setError((err as Error).message)}finally{setBusy(false)}
      return;
    }

    if(step<sqliteSteps.length-1){
      if(step===0&&!selectedReady)return;
      if(step===1&&!companyName.trim()){setError('Enter an organization name.');return}
      if(step===2&&!validateAdminFields())return;
      setStep(step+1);return;
    }
    if(!selectedReady||!tokenReady)return;
    setBusy(true);
    try{
      await api('/setup',{method:'POST',body:JSON.stringify({setupKey,companyName:companyName.trim(),displayName:displayName.trim(),username:username.trim(),password})});
      setPassword('');setConfirmation('');setSetupKey('');
      onComplete();
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  const [switching,setSwitching]=useState(false);

  async function launchMssqlAndSignIn(){
    setError('');setSwitching(true);
    try{
      await api('/setup/relaunch',{method:'POST'});
    }catch{
      setSwitching(false);
      onComplete();
      return;
    }
    for(let i=0;i<25;i++){
      await new Promise(r=>setTimeout(r,800));
      try{
        const st=await api<{setupRequired?:boolean;dbProvider?:string}>('/status');
        if(st&&st.setupRequired===false){window.location.href='/';return}
      }catch{}
    }
    setSwitching(false);
    setError('The server is taking longer than expected to switch to SQL Server. Check the terminal and refresh.');
  }

  if(saved){
    return <div className="auth-fields setup-wizard">
      <div className="setup-hero-bar"><strong>Setup Complete</strong><span>Locked &amp; Verified</span></div>
      <p className="setup-note success">{saved.note}</p>
      <dl className="setup-summary">
        <div><dt>Database</dt><dd>{saved.databaseName} {saved.createdDatabase?'(newly created)':''}</dd></div>
        <div><dt>Schema version</dt><dd>{saved.schemaVersion??'Not initialized'}</dd></div>
        <div><dt>RLS policies</dt><dd>{saved.rlsPolicies}</dd></div>
        <div><dt>Administrator</dt><dd>{saved.initialAdminProvisioned?`${displayName} (${username})`:'Existing users preserved'}</dd></div>
        <div><dt>Organization</dt><dd>{saved.organizationProvisioned?(saved.organizationName||companyName):'Skipped / configure after sign-in'}</dd></div>
        {saved.identities&&<div><dt>Restricted SQL logins</dt><dd><code>{saved.identities.bootLogin}</code>, <code>{saved.identities.runtimeLogin}</code>, <code>{saved.identities.companyLogin}</code> <small>(passwords auto-managed in .env.mssql)</small></dd></div>}
        <div><dt>Saved config</dt><dd><code>{saved.configPath}</code></dd></div>
      </dl>
      {error&&<div className="alert error" role="alert">{error}</div>}
      <p className="setup-note">Click <strong>Switch to SQL Server &amp; Sign In</strong> to automatically restart this server on <code>.env.mssql</code> and open Sign In.</p>
      <div className="setup-actions">
        <button type="button" className="auth-submit" disabled={switching} onClick={launchMssqlAndSignIn}>{switching?'Switching server to SQL Server…':'Switch to SQL Server & Sign In'}</button>
      </div>
    </div>;
  }

  const renderAdminInputs=()=> <>
    <label>Administrator name<input value={displayName} onChange={e=>setDisplayName(e.target.value)} required maxLength={150} autoComplete="name" placeholder="e.g. Ranjeet Kumar"/></label>
    <label>Username<input value={username} onChange={e=>setUsername(e.target.value)} required minLength={3} maxLength={100} autoComplete="username" placeholder="e.g. admin"/></label>
    <label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password"/></label>
    <ul className="setup-pw-checks" aria-label="Password requirements">
      <li className={pwChecks.len?'ok':''}>12+ chars</li>
      <li className={pwChecks.upper?'ok':''}>Uppercase</li>
      <li className={pwChecks.lower?'ok':''}>Lowercase</li>
      <li className={pwChecks.digit?'ok':''}>Number</li>
      <li className={pwChecks.sym?'ok':''}>Symbol</li>
    </ul>
    <label>Confirm password<input type="password" value={confirmation} onChange={e=>setConfirmation(e.target.value)} required minLength={12} maxLength={256} autoComplete="new-password"/></label>
  </>;

  return <form className="auth-fields setup-wizard" onSubmit={submit}>
    <div className="setup-hero-bar"><strong>InAttend Enterprise Setup</strong><span>Step {step+1} of {steps.length}</span></div>
    <ol className="setup-steps" aria-label="Setup progress">
      {steps.map((name,index)=><li key={name} aria-current={index===step?'step':undefined} className={index===step?'active':index<step?'done':''}><span>{index<step?'✓':index+1}</span>{name}</li>)}
    </ol>
    {step===0&&<>
      <h3>Choose a database</h3>
      <p>Select how you want to initialize InAttend. SQL Server setup follows the AssetPlus-style token-gated wizard and locks automatically on finish.</p>
      <div className="setup-db-cards" role="radiogroup" aria-label="Database option">
        <button type="button" role="radio" aria-checked={database==='mssql'} className={`setup-db-card ${database==='mssql'?'selected':''}`} onClick={()=>{setDatabase('mssql');setProbe(null);setError('')}}>
          <div><strong>Microsoft SQL Server</strong><small>Create or connect a database, provision admin &amp; optional org, save protected <code>.env.mssql</code>.</small></div>
          <span className="setup-badge teal">Enterprise</span>
        </button>
        <button type="button" role="radio" aria-checked={database==='sqlite'} className={`setup-db-card ${database==='sqlite'?'selected':''}`} onClick={()=>{setDatabase('sqlite');setProbe(null);setError('')}}>
          <div><strong>SQLite</strong><small>Fast single-machine local database initialized directly in this wizard.</small></div>
          <span className="setup-badge">Local</span>
        </button>
        <button type="button" role="radio" aria-checked={false} disabled className="setup-db-card">
          <div><strong>PostgreSQL</strong><small>Guided setup is not yet available in this build.</small></div>
          <span className="setup-badge">Planned</span>
        </button>
      </div>
    </>}
    {isMssql&&step===1&&<>
      <h3>SQL Server connection</h3>
      <p>Generate or enter the one-time setup token, configure your SQL Server target, and test connectivity.</p>
      {renderTokenBox()}
      <div className="setup-grid-2">
        <label>Server / host<input value={sqlServer} onChange={e=>{setSqlServer(e.target.value);setProbe(null)}} required maxLength={255}/></label>
        <label>Port<input type="number" value={sqlPort} onChange={e=>{setSqlPort(e.target.value);setProbe(null)}} min={1} max={65535} disabled={Boolean(sqlInstance.trim())}/></label>
      </div>
      <div className="setup-grid-2" style={{gridTemplateColumns:'1fr 1fr'}}>
        <label>Database name<input value={sqlDatabase} onChange={e=>{setSqlDatabase(e.target.value);setProbe(null)}} required maxLength={128} placeholder="e.g. inattendE"/></label>
        <label>Named instance (optional)<input value={sqlInstance} onChange={e=>{setSqlInstance(e.target.value);setProbe(null)}} maxLength={64} placeholder="e.g. SQLEXPRESS"/></label>
      </div>
      <label className="setup-toggle"><input type="checkbox" checked={createDbIfMissing} onChange={e=>{setCreateDbIfMissing(e.target.checked);setProbe(null)}}/><span><strong>Create database if it does not exist</strong><small>Creates the database and applies schema migrations (v135, 0068 deferred) during Finish.</small></span></label>
      <label>Authentication<select value={sqlAuthMode} onChange={e=>{setSqlAuthMode(e.target.value as 'sql'|'windows');setProbe(null)}}>
        <option value="windows">Windows Integrated Auth</option>
        <option value="sql">SQL Login</option>
      </select></label>
      {sqlAuthMode==='sql'&&<div className="setup-grid-2" style={{gridTemplateColumns:'1fr 1fr'}}>
        <label>SQL username<input value={sqlUser} onChange={e=>{setSqlUser(e.target.value);setProbe(null)}} required maxLength={128} autoComplete="off"/></label>
        <label>SQL password<input type="password" value={sqlPassword} onChange={e=>{setSqlPassword(e.target.value);setProbe(null)}} required maxLength={256} autoComplete="new-password"/></label>
      </div>}
      <label className="setup-toggle"><input type="checkbox" checked={sqlEncrypt} onChange={e=>{setSqlEncrypt(e.target.checked);setProbe(null)}}/><span><strong>Encrypt connection (TLS)</strong><small>Recommended for all environments.</small></span></label>
      <label className="setup-toggle"><input type="checkbox" checked={sqlTrustCert} onChange={e=>{setSqlTrustCert(e.target.checked);setProbe(null)}}/><span><strong>Trust server certificate</strong><small>Local/dev self-signed certificates only. Keep off in production.</small></span></label>
      <div className="setup-test-row">
        <button type="button" className="setup-btn-ghost" disabled={testing||!setupKey.trim()} onClick={testMssql}>{testing?'Testing connection…':'Test connection'}</button>
        {probe?.ok&&probe.willCreateDatabase&&<span className="setup-badge amber">Ready · Will create DB</span>}
        {probe?.ok&&!probe.willCreateDatabase&&<span className="setup-badge teal">Connected · v{probe.schemaVersion??'none'} · Users: {probe.userCount??'?'}</span>}
      </div>
      {probe?.ok&&probe.willCreateDatabase&&<div className="setup-note warn" role="status">SQL Server {probe.productVersion} reached. Database <strong>{probe.databaseName}</strong> does not exist yet — it will be created and migrated automatically when you click <strong>Complete &amp; lock setup</strong>.</div>}
      {probe?.ok&&!probe.willCreateDatabase&&<div className="setup-note success" role="status">Verified <strong>{probe.databaseName}</strong> on SQL Server {probe.productVersion} (schema v{probe.schemaVersion??'none'}, RLS: {probe.rlsPolicies}, existing users: {probe.userCount??'unknown'}).</div>}
    </>}
    {isMssql&&step===2&&<>
      <h3>First administrator</h3>
      {mssqlNeedsAdmin?<>
        <p>Create the initial administrator account directly in <strong>{probe?.databaseName}</strong>.</p>
        {renderAdminInputs()}
      </>:<div className="setup-note" role="status">
        <strong>Existing accounts preserved:</strong> {probe?.databaseName} already has {probe?.userCount??'existing'} user record(s). You can continue without creating a duplicate administrator.
      </div>}
    </>}
    {isMssql&&step===3&&<>
      <h3>Organization (optional)</h3>
      {mssqlNeedsAdmin?<>
        <p>Optionally create your first legal entity now, or skip and configure it after signing in.</p>
        <label className="setup-toggle"><input type="checkbox" checked={skipOrg} onChange={e=>setSkipOrg(e.target.checked)}/><span><strong>Skip organization setup for now</strong><small>Creates a placeholder entity you can rename inside Organization settings.</small></span></label>
        {!skipOrg&&<label>Organization name<input value={companyName} onChange={e=>setCompanyName(e.target.value)} maxLength={160} autoComplete="organization" placeholder="e.g. Acme India Pvt Ltd"/></label>}
      </>:<div className="setup-note" role="status">
        <strong>Existing organization data preserved:</strong> {probe?.companyCount??'Existing'} organization record(s) will remain untouched.
      </div>}
    </>}
    {isMssql&&step===4&&<>
      <h3>Review and finish</h3>
      <p>Confirm the details below. Finishing {probe?.willCreateDatabase?'creates and migrates the database, ':'saves protected .env.mssql, '}provisions any new admin/org atomically, and locks the setup token.</p>
      <dl className="setup-summary">
        <div><dt>Database</dt><dd>{sqlDatabase} on {sqlInstance?`${sqlServer}\\${sqlInstance}`:`${sqlServer}:${sqlPort}`} {probe?.willCreateDatabase?'(will create)':''}</dd></div>
        <div><dt>Auth mode</dt><dd>{sqlAuthMode==='windows'?'Windows Integrated':'SQL Login'}</dd></div>
        <div><dt>TLS</dt><dd>{sqlEncrypt?(sqlTrustCert?'Encrypted (trust cert — dev only)':'Encrypted (CA verified)'):'Disabled'}</dd></div>
        <div><dt>Administrator</dt><dd>{mssqlNeedsAdmin?`${displayName} (${username})`:'Keep existing users'}</dd></div>
        <div><dt>Organization</dt><dd>{mssqlNeedsAdmin?(skipOrg?'Skip for now (configure later)':companyName):'Keep existing orgs'}</dd></div>
      </dl>
    </>}
    {!isMssql&&step===1&&<>
      <h3>Your organization</h3>
      <p>Enter the legal entity name. You can configure sites, shifts, leave and employees after signing in.</p>
      <label>Organization name<input value={companyName} onChange={e=>setCompanyName(e.target.value)} required maxLength={160} autoComplete="organization"/></label>
    </>}
    {!isMssql&&step===2&&<>
      <h3>First administrator</h3>
      <p>This account manages the initial setup. Use a unique account and store its password securely.</p>
      {renderAdminInputs()}
    </>}
    {!isMssql&&step===3&&<>
      <h3>Review and create</h3>
      <p>Confirm the details, then enter or generate the one-time setup token.</p>
      <dl className="setup-summary"><div><dt>Database</dt><dd>{databaseLabel}</dd></div><div><dt>Organization</dt><dd>{companyName}</dd></div><div><dt>Administrator</dt><dd>{displayName} ({username})</dd></div></dl>
      {renderTokenBox()}
    </>}
    {renderGuidedHelp()}
    {lifecycle.locked&&<div className="alert error" role="alert">Setup is already locked ({lifecycle.lifecycleState}). Remove the external lifecycle file only during authorized recovery.</div>}
    {!tokenReady&&!lifecycle.canGenerateLocalToken&&!lifecycle.locked&&<div className="alert error" role="alert">Setup is disabled. Configure INATTEND_SETUP_KEY (32+ characters) in the server environment and restart.</div>}
    {error&&<div className="alert error" role="alert">{error}</div>}
    <div className="setup-actions">
      {step>0&&<button type="button" className="auth-back-link" disabled={busy} onClick={()=>{setError('');setStep(step-1)}}>Back</button>}
      <button className="auth-submit" disabled={busy||lifecycle.locked||(step===0&&!selectedReady)||(isMssql&&step===1&&!probe?.ok)||(step===steps.length-1&&!tokenReady)}>{busy?(isMssql?(probe?.willCreateDatabase?'Creating database & finishing…':'Completing setup…'):'Creating organization…'):step===steps.length-1?(isMssql?'Complete & lock setup':'Create organization'):'Continue'}</button>
    </div>
  </form>;
}
