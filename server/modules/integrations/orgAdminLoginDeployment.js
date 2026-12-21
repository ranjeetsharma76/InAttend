import {randomBytes,randomUUID} from 'node:crypto';
import {createOrgAdminProvisionService} from './orgAdminProvisionService.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const name=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const fail=()=>new Error('Organization login deployment failed; inspect the recorded intent.');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();

// This is a staged privileged-operator workflow, not an HTTP endpoint. The
// transaction adapter must use one pinned connection for its entire callback.
export function createOrgAdminLoginDeployment({target,transaction,secretStore,recordIntent,grantStatusVisibility}){
 if(!target||!name.test(target.database||'')||typeof target.serverName!=='string'||!target.serverName||!Number.isSafeInteger(target.databaseId)||target.databaseId<=4||!uuid.test(target.organizationId||'')||!Array.isArray(target.companyIds)||!target.companyIds.length||target.companyIds.some(x=>!uuid.test(x||''))||new Set(target.companyIds.map(x=>x.toLowerCase())).size!==target.companyIds.length||!name.test(target.operatorLogin||'')||!name.test(target.statusSigner||'')||!/^[a-f0-9]{40}$/i.test(target.signerThumbprint||'')||!/^(?:[a-f0-9]{2}){1,85}$/i.test(target.statusSignerSid||'')||typeof transaction!=='function'||typeof secretStore?.put!=='function'||typeof secretStore?.get!=='function'||typeof recordIntent!=='function'||typeof grantStatusVisibility!=='function')throw fail();
 target=Object.freeze({...target,companyIds:Object.freeze([...target.companyIds])});
 return async function deploy({tenant,company,user,reason,oldPrincipal,oldVersion}){
  const rotate=oldPrincipal!==undefined||oldVersion!==undefined;
  if(![tenant,company,user].every(x=>uuid.test(x||''))||!same(tenant,target.organizationId)||!target.companyIds.some(x=>same(x,company))||typeof reason!=='string'||!reason.trim()||reason.length>400||(rotate&&(!/^[-A-Za-z0-9_]{1,64}$/.test(oldPrincipal||'')||!Number.isSafeInteger(oldVersion)||oldVersion<1)))throw fail();
  const principal=`inattend_org_${randomUUID().replaceAll('-','')}`,reference=principal.replaceAll('_','-'),sid=randomBytes(16),password=`T${randomBytes(30).toString('hex')}!a9`;
  const intent={serverName:target.serverName,database:target.database,databaseId:target.databaseId,tenant,company,user,principal,reference,sid:sid.toString('hex'),...(rotate?{oldPrincipal,oldVersion}:{})};
  let phase='preflight';
  try{
   const verify=async q=>{
    const rows=await q("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,IS_ROLEMEMBER(N'db_owner') owner_role,HAS_PERMS_BY_NAME(NULL,NULL,N'ALTER ANY LOGIN') login_admin,(SELECT CONVERT(varchar(128),thumbprint,2) FROM sys.certificates WHERE name=N'inattend_org_status_cert' AND pvt_key_encryption_type='NA') signer_thumb,(SELECT CONVERT(varchar(256),sid,2) FROM sys.certificates WHERE name=N'inattend_org_status_cert') cert_sid,CONVERT(varchar(256),SUSER_SID(?),2) signer_sid,(SELECT type FROM sys.server_principals WHERE name=?) signer_type,(SELECT COUNT(DISTINCT p.major_id) FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE c.name=N'inattend_org_status_cert' AND p.class=1 AND p.major_id IN (OBJECT_ID(N'dbo.inattend_provision_org_admin'),OBJECT_ID(N'dbo.inattend_bind_org_admin_sid'),OBJECT_ID(N'dbo.inattend_org_integration_archive_locked'))) signed_count",[target.statusSigner,target.statusSigner]);
    const r=rows?.[0];
    if(rows?.length!==1||!same(r.server_name,target.serverName)||!same(r.database_name,target.database)||Number(r.database_id)!==target.databaseId||!same(r.login_name,target.operatorLogin)||Number(r.owner_role)!==1||Number(r.login_admin)!==1||!same(r.signer_thumb,target.signerThumbprint)||!same(r.signer_sid,target.statusSignerSid)||!same(r.cert_sid,r.signer_sid)||r.signer_type!=='C'||Number(r.signed_count)!==3)throw fail();
    const verified=await q("BEGIN TRY EXECUTE AS USER=N'dbo'; SELECT COUNT(*) n FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id JOIN dbo.users u ON u.company_id=m.company_id WHERE m.company_id=? AND m.tenant_id=? AND t.status=N'Active' AND u.id=? AND COALESCE(u.status,N'Active')=N'Active'; REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH",[company,tenant,user]);
    if(verified.length!==1||Number(verified[0].n)!==1)throw fail();
   };
   await transaction(verify);
   // The durable intent contains no password and exists before any mutation.
   phase='intent';await recordIntent(Object.freeze({...intent}));
   phase='secret';
   await secretStore.put(reference,password);
   if(await secretStore.get(reference)!==password)throw fail();
   await transaction(async q=>{
    phase='transaction preflight';
    await verify(q);
    phase='collision check';
    const collision=await q('SELECT SUSER_ID(?) existing_login,USER_ID(?) existing_user',[principal,principal]);
    if(collision.length!==1||collision[0].existing_login||collision[0].existing_user)throw fail();
    // Identifiers are generated locally and strictly constrained. The password
    // travels as an SQL parameter, never as a process argument or log field.
    phase='create login';await q("DECLARE @cmd nvarchar(max)=N'CREATE LOGIN '+QUOTENAME(?)+N' WITH PASSWORD='+QUOTENAME(?,NCHAR(39))+N',SID=0x'+CONVERT(varchar(170),CONVERT(varbinary(85),?),2)+N',CHECK_POLICY=ON'; EXEC(@cmd)",[principal,password,sid]);
    phase='create user and grants';
    await q(`CREATE USER [${principal}] FOR LOGIN [${principal}]; GRANT EXECUTE ON dbo.inattend_org_archive_session_bound TO [${principal}]; GRANT SELECT ON dbo.inattend_company_scope_authorized TO [${principal}]; GRANT SELECT ON dbo.inattend_org_admin_authorized TO [${principal}]`);
    phase='company binding';await q("BEGIN TRY EXECUTE AS USER=N'dbo'; INSERT INTO dbo.inattend_company_principal_grants(principal_name,company_id) VALUES(?,?); REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH",[principal,company]);
   });
   // A separately privileged operator grants metadata visibility after the
   // login exists. Until the next transaction commits it has no org authority.
   phase='server visibility grant';await grantStatusVisibility(Object.freeze({...intent}),Object.freeze({...target}));
   await transaction(async q=>{
    phase='binding preflight';await verify(q);
    const sidRows=await q('SELECT CONVERT(varchar(170),SUSER_SID(?),2) sid',[principal]);
    if(sidRows.length!==1||!same(sidRows[0].sid,sid.toString('hex')))throw fail();
    phase='administrator binding';
    const service=createOrgAdminProvisionService({transaction:fn=>fn(q)});
    await service.create({principal,sid,tenant,company,user,reason});
    if(rotate)await service.revokeAndDisable({oldPrincipal,oldVersion,tenant,company,user,reason});
   });
   return {principal,reference,sid:sid.toString('hex'),rowVersion:2,...(rotate?{oldRowVersion:oldVersion+1}:{})};
  }catch(cause){const error=fail();error.intent=intent;error.phase=phase;if(Number.isSafeInteger(cause?.number))error.sqlNumber=cause.number;throw error}
 };
}
