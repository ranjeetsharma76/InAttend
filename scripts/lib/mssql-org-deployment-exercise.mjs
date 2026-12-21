import assert from 'node:assert/strict';
import {writeFile,unlink,mkdtemp,rmdir} from 'node:fs/promises';
import {join,resolve,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {createOrgAdminLoginDeployment} from '../../server/modules/integrations/orgAdminLoginDeployment.js';
import {createWindowsOrgSecretStore} from '../../server/modules/integrations/windowsOrgSecretStore.js';

export async function exerciseOrgDeployment({q,execute,operatorPool,operator,fixture,data,directory,signer,oldPrincipal,oldPool}){
 await q(`ALTER ROLE db_owner ADD MEMBER [${operator.name}]`);
 const meta=(await q("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_ID() database_id,CONVERT(varchar(128),thumbprint,2) thumb FROM sys.certificates WHERE name='inattend_org_status_cert'"))[0];
 const signerSid=(await q('SELECT CONVERT(varchar(256),SUSER_SID(?),2) sid',[signer.name]))[0].sid;
 const target={serverName:meta.server_name,database:fixture.intent.names.database,databaseId:Number(meta.database_id),organizationId:data.tenant,companyIds:data.companies,operatorLogin:operator.name,statusSigner:signer.name,signerThumbprint:meta.thumb,statusSignerSid:signerSid};
 const secretDir=await mkdtemp(join(directory,'org-deploy-secret-'));
 const pathPrefix=resolve(directory)+sep+'org-deploy-secret-';if(!resolve(secretDir).startsWith(pathPrefix))throw Error('Fixture secret directory mismatch.');
 const windowsSid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
 execFileSync('icacls.exe',[secretDir,'/inheritance:r','/grant:r',`*${windowsSid}:(OI)(CI)F`],{stdio:'ignore'});
 const secretStore=createWindowsOrgSecretStore({directory:secretDir});
 const transaction=async fn=>{const tx=new mssql.Transaction(operatorPool);await tx.begin();try{const result=await fn((sql,args)=>execute(tx,sql,args));await tx.commit();return result}catch(e){try{await tx.rollback()}catch{}throw e}};
 const sidecar=join(directory,`${fixture.intent.names.database}.deployment-intent.json`);let intent,done=false,pool;
 try{
  const grantStatusVisibility=async x=>{if(!/^inattend_org_[a-f0-9]{32}$/.test(x.principal)||!/^[a-f0-9]{32}$/.test(x.sid))throw Error('Fixture deployment identity mismatch.');await runLocalP0Sqlcmd(`${signer.guard} ${signer.check} IF SUSER_SID(N'${x.principal}')<>0x${x.sid} THROW 51000,'STOP_DEPLOY_SID',1; GRANT VIEW DEFINITION ON LOGIN::[${x.principal}] TO [${signer.name}];`)};
  const deploy=createOrgAdminLoginDeployment({target,transaction,secretStore,grantStatusVisibility,recordIntent:async x=>{intent=x;await writeFile(sidecar,JSON.stringify(x),{flag:'wx'})}});
  const created=await deploy({tenant:data.tenant,company:data.companies[1],user:data.users[2],reason:'Fixture recovery deployment',oldPrincipal,oldVersion:2});
  const password=await secretStore.get(created.reference);
  assert.equal(created.rowVersion,2);assert.equal(created.oldRowVersion,3);assert.ok(!JSON.stringify(intent).includes(password));
  pool=await new mssql.ConnectionPool({server:'127.0.0.1',database:target.database,user:created.principal,password,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
  await execute(pool,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[data.companies[1]]);
  assert.equal((await execute(pool,'SELECT permitted FROM dbo.inattend_org_admin_authorized(?,?)',[data.tenant,data.users[2]])).length,1);
  await assert.rejects(execute(pool,'SELECT * FROM dbo.inattend_org_admin_principals'),/permission was denied/i);
  for(const table of ['sessions','users','integration_connections','external_code_mappings','integration_archive_events'])await assert.rejects(execute(pool,`SELECT * FROM dbo.[${table}]`),/permission was denied/i,`direct ${table} read denied`);
  for(const proc of ['inattend_org_integration_archive','inattend_org_integration_archive_locked','inattend_provision_org_admin','inattend_bind_org_admin_sid'])assert.equal((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${proc}','OBJECT','EXECUTE') allowed`))[0].allowed,0,`direct ${proc} denied`);
  const rights=(await execute(pool,"SELECT IS_ROLEMEMBER('db_owner') owner_role,IS_SRVROLEMEMBER('sysadmin') sysadmin,HAS_PERMS_BY_NAME(NULL,NULL,'ALTER ANY LOGIN') alter_login,HAS_PERMS_BY_NAME('dbo.external_code_mappings','OBJECT','DELETE') del"))[0];assert.deepEqual([rights.owner_role,rights.sysadmin,rights.alter_login,rights.del],[0,0,0,0]);
  assert.equal((await execute(pool,"SELECT HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') ddl"))[0].ddl,0);
  const hash='e'.repeat(64),id=randomUUID();
  await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)',[hash,data.users[2],data.companies[1],'2099-01-01T00:00:00.000Z']);
  await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[id,data.tenant,'GENERIC','SITE',id,id,data.now]);
  const foreignTenant=randomUUID(),foreignMapping=randomUUID();
  await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?); REVERT",[foreignTenant,'Other organization','Active',data.now]);
  await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[foreignMapping,foreignTenant,'GENERIC','SITE',foreignMapping,foreignMapping,data.now]);
  const tx=new mssql.Transaction(pool);await tx.begin();try{const rows=await execute(tx,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[hash,data.tenant,data.companies[1],data.users[2],id,'mapping',0,1,'Deployment fixture']);assert.equal(Number(rows[0].rowVersion),2);await tx.commit()}catch(e){try{await tx.rollback()}catch{}throw e}
  const foreignTx=new mssql.Transaction(pool);await foreignTx.begin();try{await assert.rejects(execute(foreignTx,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[hash,foreignTenant,data.companies[1],data.users[2],foreignMapping,'mapping',0,1,'Wrong organization']),/Verified organization administrator required/i)}finally{try{await foreignTx.rollback()}catch{}}
  const foreign=(await q('SELECT row_version,archived_at FROM external_code_mappings WHERE id=?',[foreignMapping]))[0];assert.equal(Number(foreign.row_version),1);assert.equal(foreign.archived_at,null);
  const oldTx=new mssql.Transaction(oldPool);await oldTx.begin();try{await assert.rejects(execute(oldTx,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[hash,data.tenant,data.companies[1],data.users[2],id,'mapping',1,2,'Old identity']),/enabled SQL login required|Verified organization administrator required/i)}finally{try{await oldTx.rollback()}catch{}}
  done=true;return {loginCreatedAndBound:true,windowsDpapiStoreUsed:true,scopedLoginArchiveVerified:true,directTableAndInnerProcedureAccessDenied:true,crossTenantArchiveDenied:true,passwordExcludedFromIntent:true,lostSecretReplacedAndOldLoginDisabled:true};
 }finally{
  if(pool)await pool.close();
  if(intent){
   if(!/^inattend_org_[a-f0-9]{32}$/.test(intent.principal)||!/^[a-f0-9]{32}$/.test(intent.sid))throw Error('Fixture deployment identity mismatch.');
   await runLocalP0Sqlcmd(`${signer.guard} ${signer.check} IF SUSER_ID(N'${intent.principal}') IS NOT NULL BEGIN IF SUSER_SID(N'${intent.principal}')<>0x${intent.sid} THROW 51000,'STOP_DEPLOY_SID',1; IF EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND security_id=0x${intent.sid}) THROW 51000,'STOP_ACTIVE_LOGIN',1; REVOKE VIEW DEFINITION ON LOGIN::[${intent.principal}] FROM [${signer.name}]; DROP LOGIN [${intent.principal}]; END;`);
   if(done)await unlink(sidecar);
   if(done)await unlink(join(secretDir,`${intent.reference}.dpapi`));
  }
  if(done)await rmdir(secretDir);
 }
}
