// Isolated setup/startup exercise. Only marker-owned fixtures are modified.
import assert from 'node:assert/strict';
import {unlink,mkdtemp,readFile,readdir,rmdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {parseEnv} from 'node:util';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import mssql from 'mssql';
import express from 'express';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {registerMssqlSetupRoutes} from '../server/setup-mssql-routes.js';
import {openDatabase} from '../server/database.js';
import {assertMssqlRuntimeIdentity} from '../server/db-runtime-security.js';
import {readMssqlStartupState} from '../server/mssql-startup-state.js';
import {createApp} from '../server/app.js';
import {resolveSingleIdentityConnection} from '../server/mssql-single-identity-secret.js';
import {hashPassword} from '../server/security.js';
import {generateTotp} from '../server/security-governance.js';
import {buildSingleIdentityGrantPlan} from '../server/setup-mssql-single-identity.js';
import {reviewSingleIdentityGrants} from './lib/mssql-single-identity-grant-review.mjs';
import {createWindowsOrgSecretStore} from '../server/modules/integrations/windowsOrgSecretStore.js';
import {createWindowsOrgSecretRecovery} from '../server/modules/integrations/windowsOrgSecretRecovery.js';

const [server,scratch,mode]=process.argv.slice(2);if(!server||!scratch||(mode&&mode!=='--real-create'))throw Error('Verified server and fixture directory required.');
const realCreate=mode==='--real-create';
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,allowIdleMasterSessions:true,exercise:async fixture=>{
 await migrateP0Fixture({...fixture,driver:mssql});
 const marker=fixture.intent.marker,dbId=fixture.observed.databaseId;
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_ID(N'${names.database}')<>${dbId} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const freshDatabase=`${names.database}_fresh`,freshLogin=`${freshDatabase}_app`;
 await runLocalP0Sqlcmd(`${guard} ${realCreate?`IF DB_ID(N'${freshDatabase}') IS NOT NULL OR SUSER_ID(N'${freshLogin}') IS NOT NULL THROW 51000,'Fresh fixture name collision',1; ALTER SERVER ROLE dbcreator ADD MEMBER [${names.migration}];`:''} GRANT ALTER ANY LOGIN TO [${names.migration}];`);
 const cfg={server:'127.0.0.1',port:1433,instance:'',database:realCreate?freshDatabase:names.database,authMode:'sql',username:names.migration,password:fixture.passwords.migration,encrypt:true,trustServerCertificate:true};
 const admin={displayName:'Fixture Administrator',username:'fixture_admin',password:'Fixture-Password#842'};
 const temp=await mkdtemp(join(tmpdir(),'inattend-single-setup-')),envPath=join(temp,'.env.mssql');
 const sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
 execFileSync('icacls.exe',[temp,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{stdio:'ignore'});
 let created,db,http,loginSid,child,setupHttp,secretRef,certs,restoredDirectory;
 const certHelper=fileURLToPath(new URL('../tests/fixtures/org-recovery-certs.ps1',import.meta.url));
 const certEnv={...process.env,PSModulePath:join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','Modules')};
 try{
  const setupApp=express();setupApp.use(express.json());
  const setupToken='f'.repeat(40);
  registerMssqlSetupRoutes(setupApp,{db:{provider:'sqlite'},setupKey:setupToken,limit:(_req,_res,next)=>next(),wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),statePath:join(temp,'state.json'),envOutputPath:envPath,singleIdentitySetup:true,singleIdentitySecretDirectory:temp,
   ...(realCreate?{}:{probe:async()=>({ok:true,databaseName:names.database,willCreateDatabase:true,rlsPolicies:0,userCount:0,companyCount:0}),createAndMigrate:async()=>({createdDatabase:true,schemaVersion:141})})});
  setupHttp=setupApp.listen(0,'127.0.0.1');await once(setupHttp,'listening');
  const saved=await fetch(`http://127.0.0.1:${setupHttp.address().port}/api/setup/mssql/save`,{method:'POST',headers:{'content-type':'application/json','X-InAttend-Setup-Token':setupToken},body:JSON.stringify({...cfg,createDatabaseIfMissing:true,companyName:'Fixture Company',admin})});
  if(saved.status!==201)throw new Error(`Fresh installer returned HTTP ${saved.status}: ${(await saved.text()).slice(0,300)}`);
  const setupBody=await saved.json();created=setupBody.identities;assert.match(created.applicationLogin,/_app$/);assert.match(setupBody.note,/one application SQL login/);
  const content=await readFile(envPath,'utf8');
  const getEnv=key=>content.split(/\r?\n/).find(line=>line.startsWith(`${key}=`))?.slice(key.length+1);
  const companies=JSON.parse(getEnv('INATTEND_SINGLE_SQL_COMPANIES'));assert.equal(companies.length,1);
  assert.deepEqual(JSON.parse(parseEnv(content).INATTEND_SINGLE_SQL_COMPANIES),companies);
  const sqlAdmin=await new mssql.ConnectionPool({server:cfg.server,database:'master',user:cfg.username,password:cfg.password,options:{encrypt:true,trustServerCertificate:true}}).connect();
  try{loginSid=(await sqlAdmin.request().input('name',created.applicationLogin).query("SELECT CONVERT(varchar(256),SUSER_SID(@name),1) AS sid")).recordset[0].sid}finally{await sqlAdmin.close()}
  if(!/^0x[0-9a-f]+$/i.test(loginSid))throw new Error('Created fixture login identity was not visible.');
  assert.equal(getEnv('DATABASE_URL'),undefined);assert.equal(getEnv('INATTEND_BOOTSTRAP_DATABASE_URL'),undefined);
  secretRef=getEnv('INATTEND_SQL_SECRET_REF');assert.match(secretRef,/^sql-app-[a-f0-9]{32}$/);
  const secretEnv={DB_PROVIDER:'mssql',INATTEND_SINGLE_SQL_IDENTITY:'1',INATTEND_SQL_SECRET_DIR_B64:getEnv('INATTEND_SQL_SECRET_DIR_B64'),INATTEND_SQL_SECRET_REF:secretRef};
  const url=await resolveSingleIdentityConnection(secretEnv);assert.ok(url);
  assert.equal((await readFile(join(temp,`${secretRef}.dpapi`))).includes(Buffer.from(url)),false);
  certs=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',certHelper,'create',temp],{encoding:'utf8',env:certEnv}));
  const store=createWindowsOrgSecretStore({directory:temp});
  const recovery=createWindowsOrgSecretRecovery({store,recipientFingerprint:certs.recipientHash,signerFingerprint:certs.signerHash});
  const capsule=await recovery.exportSecret(secretRef,join(temp,'recovery.cer'));
  assert.equal(capsule.includes(Buffer.from(url)),false);
  restoredDirectory=join(temp,'service-secrets');await mkdir(restoredDirectory);
  const backupPath=join(temp,'service-recovery.cms'),recoveryConfig=join(temp,'service-recovery.json');
  await writeFile(backupPath,capsule);
  await writeFile(recoveryConfig,JSON.stringify({reference:secretRef,secretDirectory:restoredDirectory,backupPath,recipientFingerprint:certs.recipientHash,signerFingerprint:certs.signerHash}));
  db=await openDatabase({provider:'mssql',url,schemaMode:'verify',trustedTenantRouting:true,singleIdentityCompanyIds:companies});
  await assertMssqlRuntimeIdentity(db.query);
  const reviewPool=await new mssql.ConnectionPool({server:cfg.server,database:cfg.database,user:cfg.username,password:cfg.password,options:{encrypt:true,trustServerCertificate:true}}).connect();
  let grantReview;
  try{
   const visibility=await reviewPool.request().query("SELECT IS_ROLEMEMBER(N'db_owner') AS owner_role,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') AS visible");
   assert.equal(visibility.recordset[0].owner_role,1);assert.equal(visibility.recordset[0].visible,1);
   const objects=(await reviewPool.request().query("SELECT s.name schema_name,o.name object_name FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE s.name=N'dbo' AND o.is_ms_shipped=0")).recordset;
   const grants=(await reviewPool.request().input('principal',created.applicationLogin).query("SELECT p.class_desc,p.permission_name,p.state,OBJECT_SCHEMA_NAME(p.major_id) schema_name,OBJECT_NAME(p.major_id) object_name,c.name column_name FROM sys.database_permissions p LEFT JOIN sys.columns c ON c.object_id=p.major_id AND c.column_id=p.minor_id AND p.minor_id>0 WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(@principal)")).recordset;
   const roles=(await reviewPool.request().input('principal',created.applicationLogin).query("SELECT r.name role_name FROM sys.database_role_members m JOIN sys.database_principals r ON r.principal_id=m.role_principal_id WHERE m.member_principal_id=DATABASE_PRINCIPAL_ID(@principal)")).recordset;
   grantReview=reviewSingleIdentityGrants({plan:buildSingleIdentityGrantPlan(),objects,directGrants:grants,roles});assert.ok(grantReview.directGrants>0);
  }finally{await reviewPool.close()}
  const permissions=await db.query("SELECT HAS_PERMS_BY_NAME(N'dbo.schema_migrations',N'OBJECT',N'UPDATE') schema_update,HAS_PERMS_BY_NAME(N'dbo.inattend_company_mapping_write',N'OBJECT',N'EXECUTE') unsafe_mapping_execute,HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'UPDATE') audit_update,HAS_PERMS_BY_NAME(N'dbo.integration_archive_events',N'OBJECT',N'UPDATE') archive_update,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') create_table,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'ALTER ANY USER') alter_users,HAS_PERMS_BY_NAME(NULL,NULL,N'ALTER ANY LOGIN') alter_logins,(SELECT COUNT(*) FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(t.name),N'OBJECT',N'DELETE')=1) delete_tables");
  for(const name of ['schema_update','unsafe_mapping_execute','audit_update','archive_update','create_table','alter_users','alter_logins','delete_tables'])assert.equal(permissions[0][name],0,name);
  for(const table of ['device_credential_revocations','device_mapping_history','device_site_bindings','module_flag_audit','payroll_reconciliation_events','payroll_site_signoff_withdrawals','payroll_arrears_voids','shift_roster_revisions','payroll_calculation_versions','payroll_sealed_snapshots','sealed_export_runs']){
   const rows=await db.query(`SELECT HAS_PERMS_BY_NAME(N'dbo.${table}',N'OBJECT',N'UPDATE') AS allowed`);assert.equal(rows[0].allowed,0,table);
  }
  const setup=await readMssqlStartupState(db,{production:true,setupKey:''});assert.equal(setup.userCount,1);assert.equal(setup.activeSystemAdminCount,1);
  http=createApp(db).listen(0,'127.0.0.1');await once(http,'listening');
  const origin=`http://127.0.0.1:${http.address().port}`;
  const response=await fetch(`${origin}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({username:admin.username,password:admin.password})});
  if(response.status!==200)throw new Error(`Fresh setup login returned HTTP ${response.status}.`);
  const body=await response.json();assert.equal(body.user?.displayName,admin.displayName);assert.ok(response.headers.get('set-cookie'));
  const cookie=response.headers.get('set-cookie').split(';')[0];
  const bootstrap=await fetch(`${origin}/api/session/bootstrap`,{headers:{cookie}});
  if(bootstrap.status!==200)throw new Error(`Fresh setup session bootstrap returned HTTP ${bootstrap.status}.`);
  const session=await bootstrap.json();assert.ok(session.user);
  const logout=await fetch(`${origin}/api/logout`,{method:'POST',headers:{origin,cookie}});assert.equal(logout.status,204);
  assert.equal((await fetch(`${origin}/api/session/bootstrap`,{headers:{cookie}})).status,401);
  const probe=createServer();await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const env={...process.env,...secretEnv,NODE_ENV:'production',DATABASE_URL:'',INATTEND_SERVICE_HOST:'1',INATTEND_SQL_SECRET_DIR_B64:Buffer.from(restoredDirectory).toString('base64'),INATTEND_SQL_RECOVERY_CONFIG:recoveryConfig,INATTEND_TRUSTED_TENANT_ROUTING:'1',INATTEND_SINGLE_SQL_COMPANIES:JSON.stringify(companies),INATTEND_BOOTSTRAP_DATABASE_URL:'',INATTEND_COMPANY_DB_URLS:'',INATTEND_MSSQL_SINGLE_ORG:'',INATTEND_SECRET_KEY:'a'.repeat(64),PORT:String(port),HOST:'127.0.0.1'};
  child=spawn(process.execPath,['scripts/start-prod.mjs'],{cwd:process.cwd(),env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  let output='';child.stdout.on('data',chunk=>{output+=chunk.toString()});child.stderr.on('data',chunk=>{output+=chunk.toString()});
  const target=`http://127.0.0.1:${port}`,deadline=Date.now()+20000;let ready=false;
  while(Date.now()<deadline&&child.exitCode===null){try{const r=await fetch(`${target}/api/status`);if(r.ok){ready=true;break}}catch{}await new Promise(resolve=>setTimeout(resolve,200))}
  if(!ready)throw new Error(`Production entry point did not start: ${output.slice(-800)}`);
  assert.equal(await resolveSingleIdentityConnection(env),url);
  assert.equal((await readFile(join(restoredDirectory,`${secretRef}.dpapi`))).includes(Buffer.from(url)),false);
  const prodLogin=await fetch(`${target}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:target},body:JSON.stringify({username:admin.username,password:admin.password})});assert.equal(prodLogin.status,200);
  const prodUser=await prodLogin.json();assert.ok(prodUser.user?.id);
  const prodCookie=prodLogin.headers.get('set-cookie').split(';')[0];
  const secondLogin=await fetch(`${target}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:target},body:JSON.stringify({username:admin.username,password:admin.password})});assert.equal(secondLogin.status,200);
  const secondCookie=secondLogin.headers.get('set-cookie').split(';')[0];
  const revokeOthers=await fetch(`${target}/api/self/sessions/revoke-others`,{method:'POST',headers:{origin:target,cookie:prodCookie}});assert.equal(revokeOthers.status,200);assert.ok((await revokeOthers.json()).revoked>=1);
  assert.equal((await fetch(`${target}/api/session/bootstrap`,{headers:{cookie:secondCookie}})).status,401);
  const companyResponse=await fetch(`${target}/api/org/companies`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({name:'Second Fixture Company'})});
  if(companyResponse.status!==201)throw new Error(`Company enrollment returned HTTP ${companyResponse.status}: ${(await companyResponse.text()).slice(0,250)}`);
  const createdCompany=await companyResponse.json();assert.ok(createdCompany.id);
  const switched=await fetch(`${target}/api/session/bootstrap`,{headers:{cookie:prodCookie,'X-Company-Id':createdCompany.id}});assert.equal(switched.status,200);
  const companyList=await fetch(`${target}/api/org/companies`,{headers:{cookie:prodCookie}});assert.equal(companyList.status,200);assert.equal((await companyList.json()).length,2);
  const targetUser=randomUUID(),employee=randomUUID(),offboardCase=randomUUID(),deviceForMapping=randomUUID(),date=new Date().toISOString();
  const seed=await new mssql.ConnectionPool({server:cfg.server,database:cfg.database,user:cfg.username,password:cfg.password,options:{encrypt:true,trustServerCertificate:true}}).connect();
  try{
   await seed.request().input('company',companies[0]).input('actor',prodUser.user.id).input('user',targetUser).input('employee',employee).input('case',offboardCase).input('device',deviceForMapping).input('role',randomUUID()).input('manager_role',randomUUID()).input('now',date).input('hash',hashPassword('Fixture-Password#849')).query(`
    INSERT INTO dbo.employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(@employee,@company,N'OFF100',N'Offboard Fixture',N'offboard@example.invalid',N'Active',@now);
    INSERT INTO dbo.users(id,company_id,username,display_name,password_hash,role) VALUES(@user,@company,N'offboard_fixture',N'Offboard Fixture',@hash,N'employee');
    INSERT INTO dbo.employee_accounts(user_id,company_id,employee_id) VALUES(@user,@company,@employee);
    INSERT INTO dbo.role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(@role,@user,@company,N'attendance_admin',@now,@actor);
    INSERT INTO dbo.role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(@manager_role,@user,@company,N'manager',@now,@actor);
    INSERT INTO dbo.user_role_grants(user_id,company_id,role) VALUES(@user,@company,N'manager');
    INSERT INTO dbo.devices(id,company_id,code,name,vendor,created_at) VALUES(@device,@company,N'OFF001',N'Offboard Device',N'Fixture',@now);
    INSERT INTO dbo.device_employee_mappings(device_id,company_id,device_employee_code,employee_id) VALUES(@device,@company,N'OFF100',@employee);
    INSERT INTO dbo.offboarding_cases(id,company_id,employee_id,resignation_date,last_working_day,created_by,created_at,updated_at) VALUES(@case,@company,@employee,N'2020-01-01',N'2020-01-31',@actor,@now,@now);`);
   const targetLogin=await fetch(`${target}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:target},body:JSON.stringify({username:'offboard_fixture',password:'Fixture-Password#849'})});assert.equal(targetLogin.status,200);
   const targetCookie=targetLogin.headers.get('set-cookie').split(';')[0];
   const jsonPost=(path,cookie,body)=>fetch(`${target}${path}`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie},body:JSON.stringify(body)});
   const enroll=async()=>{const setup=await jsonPost('/api/self/mfa/setup',targetCookie,{});if(setup.status!==200)throw new Error(`MFA setup returned HTTP ${setup.status}`);const secret=(await setup.json()).secret;assert.equal((await jsonPost('/api/self/mfa/enable',targetCookie,{code:generateTotp(secret)})).status,200);return secret};
   const mfaSecret=await enroll();
   const disable=await jsonPost('/api/self/mfa/disable',targetCookie,{currentPassword:'Fixture-Password#849',code:generateTotp(mfaSecret)});assert.equal(disable.status,204);
   let mfaState=await seed.request().input('user',targetUser).query('SELECT enabled,secret_base32 FROM dbo.user_mfa WHERE user_id=@user');assert.equal(mfaState.recordset[0].enabled,0);assert.equal(mfaState.recordset[0].secret_base32,'');
   await enroll();const reset=await jsonPost(`/api/security/users/${targetUser}/mfa-reset`,prodCookie,{reason:'Fixture MFA recovery'});assert.equal(reset.status,204);
   mfaState=await seed.request().input('user',targetUser).query('SELECT enabled,secret_base32 FROM dbo.user_mfa WHERE user_id=@user');assert.equal(mfaState.recordset[0].enabled,0);assert.equal(mfaState.recordset[0].secret_base32,'');
   const managerRevoke=await fetch(`${target}/api/access/manager-revoke`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({userId:targetUser})});
   if(managerRevoke.status!==204)throw new Error(`Manager revocation returned HTTP ${managerRevoke.status}: ${(await managerRevoke.text()).slice(0,250)}`);
   const managerCount=await seed.request().input('user',targetUser).input('company',companies[0]).query("SELECT (SELECT COUNT(*) FROM dbo.role_assignments WHERE user_id=@user AND company_id=@company AND role=N'manager')+(SELECT COUNT(*) FROM dbo.user_role_grants WHERE user_id=@user AND company_id=@company AND role=N'manager') AS n");assert.equal(managerCount.recordset[0].n,0);
   const offboard=await fetch(`${target}/api/offboarding/${offboardCase}/revoke-access`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({clearDeviceMappings:true,note:'Fixture offboarding'})});
   if(offboard.status!==200)throw new Error(`Offboarding returned HTTP ${offboard.status}: ${(await offboard.text()).slice(0,250)}`);
   const offboardResult=await offboard.json();assert.equal(offboardResult.userDisabled,true);assert.equal(offboardResult.mappingsRemoved,1);
   assert.equal((await fetch(`${target}/api/session/bootstrap`,{headers:{cookie:targetCookie}})).status,401);
   const checked=await seed.request().input('user',targetUser).input('employee',employee).input('company',companies[0]).query("SELECT (SELECT COUNT(*) FROM dbo.role_assignments WHERE user_id=@user AND company_id=@company) AS roles_n,(SELECT COUNT(*) FROM dbo.device_employee_mappings WHERE employee_id=@employee AND company_id=@company) AS mappings_n,(SELECT status FROM dbo.users WHERE id=@user) AS user_status");
   assert.equal(checked.recordset[0].roles_n,0);assert.equal(checked.recordset[0].mappings_n,0);assert.equal(checked.recordset[0].user_status,'Disabled');
  }finally{await seed.close()}
  const revokeRole=async role=>fetch(`${target}/api/access/assignments/revoke`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({userId:prodUser.user.id,role})});
  assert.equal((await revokeRole('system_admin')).status,409);
  const roleResult=await revokeRole('hr_admin');if(roleResult.status!==204)throw new Error(`Role revocation returned HTTP ${roleResult.status}: ${(await roleResult.text()).slice(0,250)}`);
  const device=await fetch(`${target}/api/devices`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({code:'DEV001',name:'Fixture Device',vendor:'Fixture'})});assert.equal(device.status,201);
  const deviceId=(await device.json()).id;
  const issue=()=>fetch(`${target}/api/devices/${deviceId}/credential`,{method:'POST',headers:{origin:target,cookie:prodCookie}});
  const heartbeat=token=>fetch(`${target}/api/device-heartbeat`,{method:'POST',headers:{authorization:`Bearer ${token}`}});
  const first=await issue();assert.equal(first.status,201);const firstToken=(await first.json()).token;assert.equal((await heartbeat(firstToken)).status,200);
  const second=await issue();assert.equal(second.status,201);const secondToken=(await second.json()).token;assert.equal((await heartbeat(firstToken)).status,401);assert.equal((await heartbeat(secondToken)).status,200);
  const revoked=await fetch(`${target}/api/devices/${deviceId}/credential/revoke`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({reason:'Fixture revocation'})});assert.equal(revoked.status,204);assert.equal((await heartbeat(secondToken)).status,401);
  const devices=await fetch(`${target}/api/devices`,{headers:{cookie:prodCookie}});assert.equal(Number((await devices.json()).find(d=>d.id===deviceId).has_credential),0);
  const reissued=await issue();assert.equal(reissued.status,201);assert.equal((await heartbeat((await reissued.json()).token)).status,200);
  return {installerCreatedAndMigratedDatabase:realCreate,installerSavedSingleIdentity:true,dpapiProtectedConnection:true,localServiceStartupRecoveredCredential:true,freshAdministratorCreated:true,oneApplicationLoginCreated:true,runtimeIsRestricted:true,directGrantsMatchedPlan:grantReview.directGrants,noDirectDeleteOrSchemaWrite:true,schemaVerified:true,productionStartupStateVerified:true,administratorSignedIn:true,authenticatedSessionLoaded:true,logoutAndOtherSessionsRevoked:true,roleRevokedAndLastAdminProtected:true,managerRoleRevoked:true,mfaDisableAndReset:true,productionEntryPointSignedIn:true,companyEnrolledAndSwitched:true,deviceCredentialsRotatedAndRevoked:true,offboardingRevokedAccess:true};
 }finally{
  if(child&&child.exitCode===null){child.kill();await once(child,'exit').catch(()=>{})}
  if(http)await new Promise(resolve=>http.close(resolve));
  if(setupHttp)await new Promise(resolve=>setupHttp.close(resolve));
  if(db)await db.close();
  if(certs)execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',certHelper,'cleanup',temp,certs.signerThumb,certs.recipientThumb],{stdio:'ignore',env:certEnv});
  if(realCreate){
   await runLocalP0Sqlcmd(`${guard} IF DB_ID(N'${freshDatabase}') IS NOT NULL BEGIN
    IF NOT EXISTS(SELECT 1 FROM sys.databases WHERE name=N'${freshDatabase}' AND database_id>4 AND owner_sid=SUSER_SID(N'${names.migration}') AND create_date>=DATEADD(minute,-30,GETDATE())) THROW 51000,'Fresh database ownership could not be verified',1;
    ${created?'':`IF SUSER_ID(N'${freshLogin}') IS NOT NULL THROW 51000,'Unverified fresh login requires inspection',1;`}
    IF EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND database_id=DB_ID(N'${freshDatabase}')) THROW 51000,'Fresh database still has active sessions',1;
    DROP DATABASE [${freshDatabase}];
   END; IF DB_ID(N'${freshDatabase}') IS NOT NULL THROW 51000,'Fresh database remains',1;`);
  }
  if(created){
   if(!/^0x[0-9a-f]+$/i.test(loginSid||''))throw new Error('Fixture login cleanup requires the verified SID.');
   await runLocalP0Sqlcmd(`${guard} IF SUSER_SID(N'${created.applicationLogin}')<>CONVERT(varbinary(85),'${loginSid}',1) THROW 51000,'Fixture login identity changed',1; DROP LOGIN [${created.applicationLogin}]; IF SUSER_ID(N'${created.applicationLogin}') IS NOT NULL THROW 51000,'Fixture login remains',1;`);
  }
  const protectedFiles=(await readdir(temp)).filter(file=>/^sql-app-[a-f0-9]{32}\.dpapi$/.test(file)).map(file=>join(temp,file));
  if(restoredDirectory){if(secretRef)await unlink(join(restoredDirectory,`${secretRef}.dpapi`)).catch(error=>{if(error.code!=='ENOENT')throw error});await rmdir(restoredDirectory)}
  for(const file of [envPath,join(temp,'state.json'),join(temp,'recovery.cer'),join(temp,'synthetic-recovery.pfx'),join(temp,'service-recovery.cms'),join(temp,'service-recovery.json'),...protectedFiles])await unlink(file).catch(error=>{if(error.code!=='ENOENT')throw error});
  await rmdir(temp);
 }
}});
await unlink(intentPath);console.log(JSON.stringify(result,null,2));
