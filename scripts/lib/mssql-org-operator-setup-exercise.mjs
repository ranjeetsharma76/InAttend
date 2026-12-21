import assert from 'node:assert/strict';
import {withDisposableBootstrapLogins} from './mssql-single-org-extra-logins.mjs';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {buildOrgOperatorSetupSql} from './mssql-org-operator-setup.mjs';

export async function exerciseOrgOperatorSetup({fixture,directory,q,data}){
 return withDisposableBootstrapLogins({fixture,directory,q,labels:['audit'],beforeDrop:async e=>{await q(`IF USER_ID(N'${e.name}') IS NOT NULL BEGIN IF NOT EXISTS(SELECT 1 FROM sys.database_principals WHERE name=N'${e.name}' AND sid=${e.sid}) THROW 51000,'STOP_USER_SID',1; DROP USER [${e.name}]; END;`)},work:async([operator])=>{
  const {names,server,marker}=fixture.intent,{databaseId}=fixture.observed;
  const authorityText=await runLocalP0Sqlcmd("SET NOCOUNT ON; SELECT CONVERT(varchar(170),SUSER_SID(),2) authority_sid;");
  const authoritySid=authorityText.split(/\r?\n/).map(x=>x.trim()).find(x=>/^(?:[0-9a-f]{2}){1,85}$/i.test(x));
  const actorText=await runLocalP0Sqlcmd("SET NOCOUNT ON; SELECT N'ACTOR:'+ORIGINAL_LOGIN() actor;");
  const authorityLogin=actorText.split(/\r?\n/).map(x=>x.trim()).find(x=>x.startsWith('ACTOR:'))?.slice(6);
  const meta=(await q("SELECT CONVERT(varchar(128),thumbprint,2) thumb FROM sys.certificates WHERE name='inattend_org_status_cert'"))[0];
  const suffix=names.database.slice('inattend_p0_'.length),signer=`inattend_p0_setup_${suffix}`;
  const target={serverName:server,database:names.database,databaseId,authoritySid,authorityLogin,operatorLogin:operator.name,operatorSid:operator.sid.slice(2),statusSigner:signer,signerThumbprint:meta.thumb,tenant:data.tenant,company:data.companies[0],reason:'Fixture operator setup'};
  const setup=buildOrgOperatorSetupSql(target);
  const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_ID(N'${names.database}')<>${databaseId} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'STOP_FIXTURE_IDENTITY',1;`;
  for(const change of [{authoritySid:'00'},{operatorSid:'00'},{signerThumbprint:'0'.repeat(40)}])await assert.rejects(runLocalP0Sqlcmd(`${guard} ${buildOrgOperatorSetupSql({...target,...change})}`));
  await runLocalP0Sqlcmd(`${guard} BEGIN TRAN; ${setup}
   IF SUSER_ID(N'${signer}') IS NULL OR NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE role_principal_id=DATABASE_PRINCIPAL_ID(N'inattend_org_provisioners') AND member_principal_id=DATABASE_PRINCIPAL_ID(N'${operator.name}')) THROW 51000,'STOP_SETUP_FAILED',1;
   IF NOT EXISTS(SELECT 1 FROM dbo.audit_events WHERE action=N'organization.operator_configured' AND target_id=N'${operator.name}') THROW 51000,'STOP_AUDIT_MISSING',1;
   ROLLBACK;`);
  const check=await q('SELECT COUNT(*) n FROM sys.database_role_members WHERE role_principal_id=DATABASE_PRINCIPAL_ID(?)',['inattend_org_provisioners']);assert.equal(Number(check[0].n),0);
  return {certificateAndOperatorSetupRolledBack:true,auditWritten:true};
 }});
}
