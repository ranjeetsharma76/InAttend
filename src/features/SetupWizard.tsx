import {InAttendLogo} from '../components/brand/InAttendLogo';
import {Check, Database, HardDrive, ShieldCheck, Settings2} from 'lucide-react';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {api} from '../api';
import {isMssqlStartupReady} from '../../shared/setupStartup.js';

const sqliteSteps=['Database','Organization','Administrator','Review'] as const;
const mssqlSteps=['Database','Connection','Administrator','Organization','Review & Finish'] as const;

type LifecycleInfo={
  lifecycleState:string;
  locked:boolean;
  setupTokenConfigured:boolean;
  activeTokenSource:'env'|'local'|'none';
  canGenerateLocalToken:boolean;
  mssqlIdentityModel?:'single'|'legacy';
  managedSqlSetupAvailable?:boolean;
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
  identities?:{applicationLogin?:string;bootLogin?:string;runtimeLogin?:string;companyLogin?:string;tenantRoutingEnabled:boolean}|null;
  temporaryLogin?:{status:'removed'|'cleanup_pending';username:string}|null;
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
  const [sqlAuthMode,setSqlAuthMode]=useState<'sql'|'windows'>('sql');
  const [sqlUser,setSqlUser]=useState('');
  const [sqlPassword,setSqlPassword]=useState('');
  const [managedId,setManagedId]=useState('');
  const [managingLogin,setManagingLogin]=useState(false);
  const [sqlEncrypt,setSqlEncrypt]=useState(true);
  const [sqlTrustCert,setSqlTrustCert]=useState(false);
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
      setSetupKey(res.token);setProbe(null);
      setShowToken(false);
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
          {lifecycle.activeTokenSource==='env'?'Server token':lifecycle.activeTokenSource==='local'?'Generated locally':'Not set'}
        </span>
      </div>
      <div className="setup-token-row">
        <input
          type={showToken?'text':'password'}
          value={setupKey}
          onChange={e=>{setSetupKey(e.target.value);setProbe(null);setCopied(false);setError('')}}
          placeholder={lifecycle.canGenerateLocalToken?'Paste a token or choose Generate':'Paste your server setup token'}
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
      <li>Use an enabled SQL setup login with permissions to create the database and application login.</li>
    </ul></details>;
    if(step===2)return <details className="setup-help"><summary>Administrator account guidance</summary><ul>
      <li>This user receives <code>hr_admin</code>, <code>attendance_admin</code>, and <code>system_admin</code> roles so you can configure the whole system.</li>
      <li>Store the password in a password manager — there is no hardcoded default password.</li>
    </ul></details>;
    if(isMssql&&step===3)return <details className="setup-help"><summary>About optional organization setup</summary><ul>
      <li>You can enter your legal entity name now, or check <strong>Skip organization setup for now</strong> to rename it later under Organization settings.</li>
    </ul></details>;
    if(!isMssql)return <details className="setup-help" open><summary>What happens when you finish?</summary><ul>
      <li>InAttend creates the initial administrator and completes setup for the local database.</li>
      <li>The one-time setup token is locked after setup finishes.</li>
    </ul></details>;
    return <details className="setup-help" open><summary>What happens when you finish?</summary><ul>
      <li>InAttend configures the database connection and provisions the selected application access model.</li>
      <li>{lifecycle.mssqlIdentityModel==='single'?'The application SQL credential is protected in the configured Windows secret store; the configuration file contains its reference.':'Protect the generated configuration file and its database credentials.'} Keep the configuration and recovery materials in a secure backup.</li>
      <li>Setup then locks the one-time token. Existing databases with users are not overwritten.</li>
    </ul></details>;
  }

  function mssqlPayload(includeProvisioning=false){
    return {
      setupKey,
      server:sqlServer.trim(),
      port:sqlInstance.trim()?1433:Number(sqlPort||1433),
      instance:sqlInstance.trim(),
      database:sqlDatabase.trim(),
      authMode:sqlAuthMode,
      username:sqlAuthMode==='sql'?sqlUser.trim():'',
      password:sqlAuthMode==='sql'&&!managedId?sqlPassword:'',
      ...(managedId?{managedId}:{}),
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
    if(!sqlInstance.trim()&&(!Number.isInteger(Number(sqlPort))||Number(sqlPort)<1||Number(sqlPort)>65535)){
      setError('Enter a port from 1 to 65535 or specify a named instance.');return;
    }
    if(sqlAuthMode==='sql'&&!managedId&&!sqlPassword){setError('Enter the password for the SQL login.');return}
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

  async function prepareManagedLogin(){
    setError('');setProbe(null);
    if(!setupKey.trim()||!sqlServer.trim()||!sqlDatabase.trim()){setError('Enter the setup token, SQL Server host and new database name first.');return}
    if(!createDbIfMissing||(!sqlInstance.trim()&&(!Number.isInteger(Number(sqlPort))||Number(sqlPort)<1||Number(sqlPort)>65535))){setError('Choose a new database and a valid SQL Server port.');return}
    setManagingLogin(true);
    try{
      const result=await api<{managedId:string;username:string}>('/setup/mssql/managed-login',{method:'POST',headers:{'X-InAttend-Setup-Token':setupKey},body:JSON.stringify({...mssqlPayload(false),authMode:'sql',username:'',password:''})});
      setManagedId(result.managedId);setSqlUser(result.username);setSqlPassword('');setSqlAuthMode('sql');
    }catch(err){setError((err as Error).message)}finally{setManagingLogin(false)}
  }

  async function removeManagedLogin(){
    if(!managedId)return;
    setError('');setManagingLogin(true);
    try{
      await api('/setup/mssql/managed-login/remove',{method:'POST',headers:{'X-InAttend-Setup-Token':setupKey},body:JSON.stringify(mssqlPayload(false))});
      setManagedId('');setSqlUser('');setSqlPassword('');setProbe(null);
    }catch(err){setError((err as Error).message)}finally{setManagingLogin(false)}
  }

  function validateAdminFields(){
    if(!displayName.trim()||username.trim().length<3){setError('Enter an administrator name and a username of at least 3 characters.');return false}
    if(!pwChecks.len||!pwChecks.upper||!pwChecks.lower||!pwChecks.digit||!pwChecks.sym){setError('Password must meet all 5 requirements below.');return false}
    if(password!==confirmation){setError('Passwords do not match.');return false}
    return true;
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||testing||generating||managingLogin||lifecycle.locked)return;
    setError('');
    if(isMssql){
      if(step===0){if(!selectedReady)return;setStep(1);return}
      if(step===1){
        if(!sqlServer.trim()||!sqlDatabase.trim()){setError('Enter a SQL Server host and database name.');return}
        if(sqlAuthMode==='sql'&&(!sqlUser.trim()||(!managedId&&!sqlPassword))){setError('Enter SQL username and password.');return}
        if(!probe?.ok){setError('Test the SQL Server connection successfully before continuing.');return}
        setShowToken(false);setStep(2);return;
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
    let launchError='';
    try{
      await api('/setup/relaunch',{method:'POST'});
    }catch(err){launchError=(err as Error).message}
    for(let i=0;i<25;i++){
      await new Promise(r=>setTimeout(r,800));
      try{
        const st=await api<{setupRequired?:boolean;setupRecoveryRequired?:boolean;dbProvider?:string}>('/status');
        if(isMssqlStartupReady(st)){window.location.href='/';return}
      }catch{}
    }
    setSwitching(false);
    setError(launchError?`Could not confirm the switch to SQL Server: ${launchError}. Check the server and try again.`:'The server is taking longer than expected to switch to SQL Server. Check the server and try again.');
  }

  const formRef=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    const title=formRef.current?.querySelector('h1');
    title?.focus({preventScroll:true});
    window.scrollTo(0,0);
  },[step]);
  const pending=busy||testing||generating||managingLogin;
  function revisit(index:number){
    if(pending||index>=step)return;
    if(managedId&&index===0){setError('Remove the temporary SQL login on the connection step before switching databases.');return}
    setShowToken(false);setError('');setStep(index);
  }

  if(saved){
    return <main className="install-page"><div className="auth-fields setup-wizard install-complete"><InAttendLogo variant="full-light"/><h1>Configuration saved</h1>
      <div className="setup-hero-bar"><strong>Setup complete</strong><span>One final step</span></div>
      <p className="setup-note success">{saved.note}</p>
      <dl className="setup-summary">
        <div><dt>Database</dt><dd>{saved.databaseName} {saved.createdDatabase?'(newly created)':''}</dd></div>
        <div><dt>Schema version</dt><dd>{saved.schemaVersion??'Not initialized'}</dd></div>
        <div><dt>Administrator</dt><dd>{saved.initialAdminProvisioned?`${displayName} (${username})`:'Existing users preserved'}</dd></div>
        <div><dt>Organization</dt><dd>{saved.organizationProvisioned?(saved.organizationName||companyName):'Skipped / configure after sign-in'}</dd></div>
        {saved.identities&&<div><dt>Database access</dt><dd>Application connections configured</dd></div>}
        <div><dt>Saved config</dt><dd><code>{saved.configPath}</code></dd></div>
      </dl>
      {error&&<div className="alert error" role="alert">{error}</div>}
      {saved.temporaryLogin?.status==='removed'&&<div className="setup-note success" role="status">The temporary SQL setup login was removed automatically.</div>}
      {saved.temporaryLogin?.status==='cleanup_pending'&&<div className="alert error" role="alert">Setup succeeded, but automatic removal of temporary SQL login <strong>{saved.temporaryLogin.username}</strong> could not be confirmed. Ask your SQL administrator to inspect and remove it.</div>}
      <p className="setup-note">Select <strong>Start InAttend</strong> to restart the server with the saved configuration. Sign-in opens once the SQL Server connection is confirmed.</p>
      <div className="setup-actions">
        <button type="button" className="auth-submit" disabled={switching} onClick={launchMssqlAndSignIn}>{switching?'Starting InAttend…':'Start InAttend'}</button>
      </div>
    </div></main>;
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

  return <main className="install-page">
    <div className="install-frame">
      <aside className="install-rail">
        <InAttendLogo variant="full-dark"/>
        <div className="install-track">
          <div className="install-eyebrow">Installation · Step {step+1} of {steps.length}</div>
          <progress value={step+1} max={steps.length} aria-label="Installation progress"/>
          <ol aria-label="Setup progress">
            {steps.map((name,index)=><li key={name} aria-current={index===step?'step':undefined}>
              <button type="button" disabled={pending||index>=step} onClick={()=>revisit(index)}
                aria-label={index<step?'Edit '+name:name}>
                <span>{index<step?<Check size={16}/>:index+1}</span>{name}
              </button>
            </li>)}
          </ol>
        </div>
        <div className="install-foot"><ShieldCheck size={22}/><strong>One-time setup</strong>
          <p>Setup locks after completion. You can manage sites and employees after sign-in.</p>
        </div>
      </aside>
      <form ref={formRef} className="auth-fields setup-wizard" onSubmit={submit} aria-busy={pending}>
        <div className="install-eyebrow">{step===0?'Get started':databaseLabel} / {steps[step]}</div>
    {step===0&&<>
      <h1 tabIndex={-1}>Choose a database</h1>
      <p>Choose where InAttend will store your company records. You can review everything before setup makes changes.</p>
      <div className="setup-db-cards" role="radiogroup" aria-label="Database option">
        <button type="button" role="radio" aria-checked={database==='mssql'} className={`setup-db-card ${database==='mssql'?'selected':''}`} onClick={()=>{setDatabase('mssql');setProbe(null);setError('')}}>
          <Database/><div><strong>Microsoft SQL Server</strong><small>For shared office installations. Connect to a dedicated database or create one on SQL Server 2022 or 2025.</small></div>
          <span className="setup-badge teal">Enterprise</span>
        </button>
        <button type="button" role="radio" disabled={dbProvider!=='sqlite'} aria-checked={database==='sqlite'} className={`setup-db-card ${database==='sqlite'?'selected':''}`} onClick={()=>{setDatabase('sqlite');setProbe(null);setError('')}}>
          <HardDrive/><div><strong>SQLite</strong><small>{dbProvider==='sqlite'?'For evaluation on a single computer. No database server required.':'Unavailable with the current server configuration.'}</small></div>
          <span className="setup-badge">Local</span>
        </button>

      </div>
    </>}
    {isMssql&&step===1&&<>
      <h1 tabIndex={-1}>SQL Server connection</h1>
      <p>Enter your setup token and connection details. Test the connection before continuing.</p>
      <fieldset disabled={testing||generating||managingLogin} className="install-connection">
      {renderTokenBox()}
      <div className="setup-grid-2">
        <label>Server / host<input value={sqlServer} onChange={e=>{setSqlServer(e.target.value);setProbe(null)}} required maxLength={255} disabled={Boolean(managedId)}/></label>
        <label>Port<input type="number" value={sqlPort} onChange={e=>{setSqlPort(e.target.value);setProbe(null)}} min={1} max={65535} disabled={Boolean(sqlInstance.trim()||managedId)}/></label>
      </div>
      <div className="setup-grid-2">
        <label>Database name<input value={sqlDatabase} onChange={e=>{setSqlDatabase(e.target.value);setProbe(null)}} required maxLength={128} placeholder="e.g. inattendE" disabled={Boolean(managedId)}/></label>
        <label>Named instance (optional)<input value={sqlInstance} onChange={e=>{setSqlInstance(e.target.value);setProbe(null)}} maxLength={64} placeholder="e.g. SQLEXPRESS" disabled={Boolean(managedId)}/></label>
      </div>
      <label className="setup-toggle"><input type="checkbox" checked={createDbIfMissing} onChange={e=>{setCreateDbIfMissing(e.target.checked);setProbe(null)}} disabled={Boolean(managedId)}/><span><strong>Create database if it does not exist</strong><small>Creates the database and applies the current schema migrations during Finish.</small></span></label>
      <label>Authentication<select value={sqlAuthMode} onChange={e=>{setSqlAuthMode(e.target.value as 'sql'|'windows');setProbe(null)}} disabled={Boolean(managedId)}>
        <option value="windows">Windows Integrated Auth</option>
        <option value="sql">SQL Login</option>
      </select></label>
      {sqlAuthMode==='sql'&&!managedId&&<div className="setup-grid-2">
        <label>SQL username<input value={sqlUser} onChange={e=>{setSqlUser(e.target.value);setProbe(null)}} required maxLength={128} autoComplete="off"/></label>
        <label>SQL password<input type="password" value={sqlPassword} onChange={e=>{setSqlPassword(e.target.value);setProbe(null)}} required maxLength={256} autoComplete="new-password"/></label>
      </div>}
      <details className="install-security">
        <summary><Settings2 size={16}/>Connection security · {sqlEncrypt?(sqlTrustCert?'Certificate trusted manually':'TLS with certificate check'):'Encryption off'}</summary>
      <label className="setup-toggle"><input type="checkbox" checked={sqlEncrypt} onChange={e=>{setSqlEncrypt(e.target.checked);setProbe(null)}} disabled={Boolean(managedId)}/><span><strong>Encrypt connection (TLS)</strong><small>Recommended for all environments.</small></span></label>
      <label className="setup-toggle"><input type="checkbox" checked={sqlTrustCert} onChange={e=>{setSqlTrustCert(e.target.checked);setProbe(null)}} disabled={Boolean(managedId)}/><span><strong>Trust server certificate</strong><small>Local/dev self-signed certificates only. Keep off in production.</small></span></label>
      </details>
      {lifecycle.managedSqlSetupAvailable&&<div className="setup-note">
        {managedId?<><p>A dedicated temporary SQL login is prepared. It will be removed after successful setup; you will be warned if removal cannot be confirmed.</p><button type="button" className="setup-btn-ghost" onClick={()=>void removeManagedLogin()}>Remove temporary login and change settings</button></>:<><p>Alternatively, use your current Windows account with SQL Server administrator access to create a dedicated temporary SQL login. InAttend removes it after setup; existing SQL logins are never removed.</p><button type="button" className="setup-btn-ghost" onClick={()=>void prepareManagedLogin()}>Create temporary SQL login automatically</button></>}
      </div>}
      </fieldset>
      <div className="setup-test-row">
        <button type="button" className="setup-btn-ghost" disabled={pending||!setupKey.trim()||lifecycle.locked} onClick={testMssql}>{testing?'Testing connection…':'Test connection'}</button>
        {probe?.ok&&probe.willCreateDatabase&&<span className="setup-badge amber">Ready to create</span>}
        {probe?.ok&&!probe.willCreateDatabase&&<span className="setup-badge teal">Connected · v{probe.schemaVersion??'none'} · Users: {probe.userCount??'?'}</span>}
      </div>
      {probe?.ok&&probe.willCreateDatabase&&<div className="setup-note warn" role="status">SQL Server {probe.productVersion} reached. Database <strong>{probe.databaseName}</strong> does not exist yet — it will be created and migrated automatically when you click <strong>Complete &amp; lock setup</strong>.</div>}
      {probe?.ok&&!probe.willCreateDatabase&&<div className="setup-note success" role="status">Verified <strong>{probe.databaseName}</strong> on SQL Server {probe.productVersion} (schema v{probe.schemaVersion??'none'}, existing users: {probe.userCount??'unknown'}).</div>}
    </>}
    {isMssql&&step===2&&<>
      <h1 tabIndex={-1}>First administrator</h1>
      {mssqlNeedsAdmin?<>
        <p>Create the initial administrator account directly in <strong>{probe?.databaseName}</strong>.</p>
        {renderAdminInputs()}
      </>:<div className="setup-note" role="status">
        <strong>Existing accounts preserved:</strong> {probe?.databaseName} already has {probe?.userCount??'existing'} user record(s). You can continue without creating a duplicate administrator.
      </div>}
    </>}
    {isMssql&&step===3&&<>
      <h1 tabIndex={-1}>Organization (optional)</h1>
      {mssqlNeedsAdmin?<>
        <p>Optionally create your first legal entity now, or skip and configure it after signing in.</p>
        <label className="setup-toggle"><input type="checkbox" checked={skipOrg} onChange={e=>setSkipOrg(e.target.checked)}/><span><strong>Skip organization setup for now</strong><small>Creates a placeholder entity you can rename inside Organization settings.</small></span></label>
        {!skipOrg&&<label>Organization name<input value={companyName} onChange={e=>setCompanyName(e.target.value)} maxLength={160} autoComplete="organization" placeholder="e.g. Acme India Pvt Ltd"/></label>}
      </>:<div className="setup-note" role="status">
        <strong>Existing organization data preserved:</strong> {probe?.companyCount??'Existing'} organization record(s) will remain untouched.
      </div>}
    </>}
    {isMssql&&step===4&&<>
      <h1 tabIndex={-1}>Review and finish</h1>
      <p>Check the database and account details. Use the edit links to make changes before locking setup.</p>
      {(!sqlEncrypt||sqlTrustCert)&&<div className="setup-note warn" role="status">{!sqlEncrypt?'Connection encryption is off.':'Server certificate verification is off.'} For production, enable encryption and verify the server certificate.</div>}
      <dl className="setup-summary">
        <div><dt>Database</dt><dd>{sqlDatabase} on {sqlInstance?`${sqlServer}\\${sqlInstance}`:`${sqlServer}:${sqlPort}`} {probe?.willCreateDatabase?'(will create)':''}</dd></div>
        <div><dt>Application SQL accounts</dt><dd>{!probe?.willCreateDatabase?'Existing connection':lifecycle.mssqlIdentityModel==='single'?'One account (experimental)':lifecycle.mssqlIdentityModel==='legacy'?'Three accounts (existing setup)':'Checking configuration'}</dd></div>
        <div><dt>Auth mode</dt><dd>{sqlAuthMode==='windows'?'Windows Integrated':'SQL Login'}</dd></div>
        <div><dt>TLS</dt><dd>{sqlEncrypt?(sqlTrustCert?'Encrypted (trust cert — dev only)':'Encrypted (CA verified)'):'Disabled'}</dd></div>
        <div><dt>Administrator</dt><dd>{mssqlNeedsAdmin?`${displayName} (${username})`:'Keep existing users'}</dd></div>
        <div><dt>Organization</dt><dd>{mssqlNeedsAdmin?(skipOrg?'Skip for now (configure later)':companyName):'Keep existing orgs'}</dd></div>
      </dl>
    </>}
    {!isMssql&&step===1&&<>
      <h1 tabIndex={-1}>Your organization</h1>
      <p>Enter the legal entity name. You can configure sites, shifts, leave and employees after signing in.</p>
      <label>Organization name<input value={companyName} onChange={e=>setCompanyName(e.target.value)} required maxLength={160} autoComplete="organization"/></label>
    </>}
    {!isMssql&&step===2&&<>
      <h1 tabIndex={-1}>First administrator</h1>
      <p>This account manages the initial setup. Use a unique account and store its password securely.</p>
      {renderAdminInputs()}
    </>}
    {!isMssql&&step===3&&<>
      <h1 tabIndex={-1}>Review and create</h1>
      <p>Confirm the details, then enter or generate the one-time setup token.</p>
      <dl className="setup-summary"><div><dt>Database</dt><dd>{databaseLabel}</dd></div><div><dt>Organization</dt><dd>{companyName}</dd></div><div><dt>Administrator</dt><dd>{displayName} ({username})</dd></div></dl>
      {renderTokenBox()}
    </>}
    {step===steps.length-1&&<div className="install-edit">{steps.slice(0,step).map((label,i)=><button key={label} type="button" disabled={pending} onClick={()=>revisit(i)}>Edit {label}</button>)}</div>}
    {renderGuidedHelp()}
    {lifecycle.locked&&<div className="alert error" role="alert">Setup is already locked ({lifecycle.lifecycleState}). Contact your administrator for recovery.</div>}
    {!tokenReady&&!lifecycle.canGenerateLocalToken&&!lifecycle.locked&&<div className="alert error" role="alert">Setup is disabled. Configure INATTEND_SETUP_KEY (32+ characters) in the server environment and restart.</div>}
    {error&&<div className="alert error" role="alert">{error}</div>}
    <div className="setup-actions">
      {step>0&&<button type="button" className="auth-back-link" disabled={pending} onClick={()=>revisit(step-1)}>Back</button>}
      <button className="auth-submit" disabled={pending||lifecycle.locked||(step===0&&!selectedReady)||(isMssql&&step===1&&!probe?.ok)||(step===steps.length-1&&!tokenReady)}>{busy?(isMssql?(probe?.willCreateDatabase?'Creating database & finishing…':'Completing setup…'):'Creating organization…'):step===steps.length-1?(isMssql?'Complete & lock setup':'Create organization'):'Continue'}</button>
    </div>
      </form>
    </div>
  </main>;
}
