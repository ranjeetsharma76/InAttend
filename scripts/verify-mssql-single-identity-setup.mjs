// Isolated setup/startup exercise. Only marker-owned fixtures are modified.
import assert from 'node:assert/strict';
import {unlink,mkdtemp,readFile,readdir,rmdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {parseEnv} from 'node:util';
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
 let created,db,http,loginSid,child,setupHttp,secretRef;
 try{
  const setupApp=express();setupApp.use(express.json());
  const setupToken='f'.repeat(40);
  registerMssqlSetupRoutes(setupApp,{db:{provider:'sqlite'},setupKey:setupToken,limit:(_req,_res,next)=>next(),wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),statePath:join(temp,'state.json'),envOutputPath:envPath,singleIdentitySetup:true,singleIdentitySecretDirectory:temp,
   ...(realCreate?{}:{probe:async()=>({ok:true,databaseName:names.database,willCreateDatabase:true,rlsPolicies:0,userCount:0,companyCount:0}),createAndMigrate:async()=>({createdDatabase:true,schemaVersion:138})})});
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
  db=await openDatabase({provider:'mssql',url,schemaMode:'verify',trustedTenantRouting:true,singleIdentityCompanyIds:companies});
  await assertMssqlRuntimeIdentity(db.query);
  const permissions=await db.query("SELECT HAS_PERMS_BY_NAME(N'dbo.schema_migrations',N'OBJECT',N'UPDATE') schema_update,HAS_PERMS_BY_NAME(N'dbo.inattend_company_mapping_write',N'OBJECT',N'EXECUTE') unsafe_mapping_execute,HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'UPDATE') audit_update,HAS_PERMS_BY_NAME(N'dbo.integration_archive_events',N'OBJECT',N'UPDATE') archive_update,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') create_table,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'ALTER ANY USER') alter_users,HAS_PERMS_BY_NAME(NULL,NULL,N'ALTER ANY LOGIN') alter_logins,(SELECT COUNT(*) FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(t.name),N'OBJECT',N'DELETE')=1) delete_tables");
  for(const name of ['schema_update','unsafe_mapping_execute','audit_update','archive_update','create_table','alter_users','alter_logins','delete_tables'])assert.equal(permissions[0][name],0,name);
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
  const env={...process.env,...secretEnv,NODE_ENV:'production',DATABASE_URL:'',INATTEND_TRUSTED_TENANT_ROUTING:'1',INATTEND_SINGLE_SQL_COMPANIES:JSON.stringify(companies),INATTEND_BOOTSTRAP_DATABASE_URL:'',INATTEND_COMPANY_DB_URLS:'',INATTEND_MSSQL_SINGLE_ORG:'',INATTEND_SECRET_KEY:'a'.repeat(64),PORT:String(port),HOST:'127.0.0.1'};
  child=spawn(process.execPath,['server/index.js'],{cwd:process.cwd(),env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',chunk=>{output+=chunk.toString()});child.stderr.on('data',chunk=>{output+=chunk.toString()});
  const target=`http://127.0.0.1:${port}`,deadline=Date.now()+20000;let ready=false;
  while(Date.now()<deadline&&child.exitCode===null){try{const r=await fetch(`${target}/api/status`);if(r.ok){ready=true;break}}catch{}await new Promise(resolve=>setTimeout(resolve,200))}
  if(!ready)throw new Error(`Production entry point did not start: ${output.slice(-800)}`);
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
  const revokeRole=async role=>fetch(`${target}/api/access/assignments/revoke`,{method:'POST',headers:{'content-type':'application/json',origin:target,cookie:prodCookie},body:JSON.stringify({userId:prodUser.user.id,role})});
  assert.equal((await revokeRole('system_admin')).status,409);
  const roleResult=await revokeRole('hr_admin');if(roleResult.status!==204)throw new Error(`Role revocation returned HTTP ${roleResult.status}: ${(await roleResult.text()).slice(0,250)}`);
  return {installerCreatedAndMigratedDatabase:realCreate,installerSavedSingleIdentity:true,dpapiProtectedConnection:true,freshAdministratorCreated:true,oneApplicationLoginCreated:true,runtimeIsRestricted:true,noDirectDeleteOrSchemaWrite:true,schemaVerified:true,productionStartupStateVerified:true,administratorSignedIn:true,authenticatedSessionLoaded:true,logoutAndOtherSessionsRevoked:true,roleRevokedAndLastAdminProtected:true,productionEntryPointSignedIn:true,companyEnrolledAndSwitched:true};
 }finally{
  if(child&&child.exitCode===null){child.kill();await once(child,'exit').catch(()=>{})}
  if(http)await new Promise(resolve=>http.close(resolve));
  if(setupHttp)await new Promise(resolve=>setupHttp.close(resolve));
  if(db)await db.close();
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
  for(const file of [envPath,join(temp,'state.json'),...protectedFiles])await unlink(file).catch(error=>{if(error.code!=='ENOENT')throw error});
  await rmdir(temp);
 }
}});
await unlink(intentPath);console.log(JSON.stringify(result,null,2));
