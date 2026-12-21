import {withMssqlCompanyScope} from '../../db-tenant-scope.js';
import {translateSqlForProvider} from '../../db-dialect.js';
import {resolveOrgArchiveCredentials,resolveOrgArchiveCredentialsFromStore} from './orgArchiveCredentials.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rejected=()=>Object.assign(new Error('Verified organization archive identity is unavailable.'),{status:409,code:'ORGANIZATION_IDENTITY_UNAVAILABLE'});
const normalize=x=>String(x||'').toLowerCase();
const zero=x=>x===0||x===false;
const noPrivilege={
 schema_alter:"HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER')",
 security_admin:"IS_SRVROLEMEMBER(N'securityadmin')",datawriter:"IS_ROLEMEMBER(N'db_datawriter')",
 alter_login:"HAS_PERMS_BY_NAME(NULL,NULL,N'ALTER ANY LOGIN')",impersonate_login:"HAS_PERMS_BY_NAME(NULL,NULL,N'IMPERSONATE ANY LOGIN')",
 users_select:"HAS_PERMS_BY_NAME(N'dbo.users',N'OBJECT',N'SELECT')",
 password_select:"HAS_PERMS_BY_NAME(N'dbo.users',N'OBJECT',N'SELECT',N'password_hash',N'COLUMN')",
 session_hash_select:"HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'SELECT',N'token_hash',N'COLUMN')",
 mappings_select:"HAS_PERMS_BY_NAME(N'dbo.external_code_mappings',N'OBJECT',N'SELECT')",
 connections_select:"HAS_PERMS_BY_NAME(N'dbo.integration_connections',N'OBJECT',N'SELECT')",
 mappings_delete:"HAS_PERMS_BY_NAME(N'dbo.external_code_mappings',N'OBJECT',N'DELETE')",
 connections_delete:"HAS_PERMS_BY_NAME(N'dbo.integration_connections',N'OBJECT',N'DELETE')",
 inner_archive:"HAS_PERMS_BY_NAME(N'dbo.inattend_org_integration_archive',N'OBJECT',N'EXECUTE')",
 lock_archive:"HAS_PERMS_BY_NAME(N'dbo.inattend_org_integration_archive_locked',N'OBJECT',N'EXECUTE')",
 provisioning:"HAS_PERMS_BY_NAME(N'dbo.inattend_provision_org_admin',N'OBJECT',N'EXECUTE')"
};

export function createOrgArchiveSqlIdentityFromEnv({entries,env,driver}){
 return createOrgArchiveSqlIdentity({entries:resolveOrgArchiveCredentials(entries,env),driver});
}
export async function createOrgArchiveSqlIdentityFromStore({entries,store,driver}){
 return createOrgArchiveSqlIdentity({entries:await resolveOrgArchiveCredentialsFromStore(entries,store),driver});
}

// Staged adapter: entries are trusted deployment configuration, never HTTP input.
// Each call creates and closes a dedicated pool; no person shares a SQL session.
export function createOrgArchiveSqlIdentity({entries,driver,operation='archive'}){
 if(!['archive','mapping'].includes(operation)||!Array.isArray(entries)||!entries.length||!driver?.ConnectionPool||!driver?.Request||!driver?.Transaction)throw rejected();
 const byPerson=new Map(),logins=new Set();let target;
 for(const e of entries){
  const c=e?.connection,key=normalize(e?.userId),binding=JSON.stringify([normalize(e?.serverName),normalize(e?.database),e?.databaseId]);
  if(!uuid.test(e?.userId||'')||!uuid.test(e?.companyId||'')||!uuid.test(e?.tenantId||'')||!e.serverName||!e.database||!Number.isSafeInteger(e.databaseId)||e.databaseId<=4||!c?.user||!c.password||!c.server||normalize(c.database)!==normalize(e.database)||c.options?.encrypt!==true||c.options?.trustServerCertificate!==false||!/^[0-9a-f]+$/i.test(e.sid||'')||e.sid.length%2||byPerson.has(key)||logins.has(normalize(c.user))||(target&&target!==binding))throw rejected();
  target=binding;logins.add(normalize(c.user));byPerson.set(key,{...e,connection:{...c,options:{...c.options}}});
 }
 return async function change({user,sessionTokenHash,id,kind,restore,rowVersion,reason,input,version}){
  const entry=byPerson.get(normalize(user?.id));
  if(!entry||normalize(user?.home_company_id)!==normalize(entry.companyId)||normalize(user?.company_id)!==normalize(entry.companyId)||normalize(user?.tenant_id)!==normalize(entry.tenantId)||!Array.isArray(user?.companies)||!user.companies.includes(user.company_id)||!/^[0-9a-f]{64}$/.test(sessionTokenHash||'')||!uuid.test(id||''))throw rejected();
  if(operation==='archive'&&(!['mapping','connection'].includes(kind)||typeof restore!=='boolean'||!Number.isSafeInteger(rowVersion)||rowVersion<1||typeof reason!=='string'||!reason.trim()||reason.length>400))throw rejected();
  if(operation==='mapping'&&(!Number.isSafeInteger(version)||version<0||!input||typeof input.externalSource!=='string'||typeof input.category!=='string'||typeof input.externalCode!=='string'||typeof input.internalCode!=='string'||typeof input.isActive!=='boolean'))throw rejected();
  const identity={company_id:entry.companyId,companies:[entry.companyId]};
  return withMssqlCompanyScope(entry.connection,identity,async tx=>{
   const checks=Object.entries(noPrivilege).map(([key,sql])=>`${sql} ${key}`).join(',');
   const r=(await new driver.Request(tx).query(`SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,USER_NAME() user_name,CONVERT(varchar(256),p.sid,2) principal_sid,IS_ROLEMEMBER(N'db_owner') owner_role,IS_SRVROLEMEMBER(N'sysadmin') sysadmin,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') db_control,HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'SELECT') sessions_select,HAS_PERMS_BY_NAME(N'dbo.inattend_org_admin_principals',N'OBJECT',N'UPDATE') grants_update,${checks} FROM sys.database_principals p WHERE p.principal_id=DATABASE_PRINCIPAL_ID()`)).recordset;
   const x=r?.[0];if(r?.length!==1||normalize(x.server_name)!==normalize(entry.serverName)||normalize(x.database_name)!==normalize(entry.database)||Number(x.database_id)!==entry.databaseId||normalize(x.login_name)!==normalize(entry.connection.user)||normalize(x.user_name)!==normalize(entry.connection.user)||normalize(x.principal_sid)!==normalize(entry.sid)||!['owner_role','sysadmin','db_control','sessions_select','grants_update',...Object.keys(noPrivilege)].every(k=>zero(x[k])))throw rejected();
   if(operation==='mapping'){
    const columns=['id','tenant_id','company_id','external_source','category','external_code','internal_code','is_active','row_version','updated_by','updated_at','archived_at','archive_previous_active'];
    const columnChecks=columns.flatMap((column,i)=>['SELECT','UPDATE'].map(permission=>`HAS_PERMS_BY_NAME(N'dbo.external_code_mappings',N'OBJECT',N'${permission}',N'${column}',N'COLUMN') c${i}_${permission.toLowerCase()}`));
    const auditColumns=['id','company_id','actor_id','action','target_id','occurred_at'].map((column,i)=>`HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'UPDATE',N'${column}',N'COLUMN') audit_c${i}`);
    const p=(await new driver.Request(tx).query(`SELECT HAS_PERMS_BY_NAME(N'dbo.inattend_company_mapping_write',N'OBJECT',N'EXECUTE') inner_write,HAS_PERMS_BY_NAME(N'dbo.external_code_mappings',N'OBJECT',N'INSERT') mapping_insert,HAS_PERMS_BY_NAME(N'dbo.external_code_mappings',N'OBJECT',N'UPDATE') mapping_update,HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'INSERT') audit_insert,HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'UPDATE') audit_update,HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'DELETE') audit_delete,${columnChecks.join(',')},${auditColumns.join(',')}`)).recordset;
    if(p?.length!==1||!Object.values(p[0]).every(zero))throw rejected();
    const req=new driver.Request(tx);[sessionTokenHash,entry.tenantId,entry.companyId,entry.userId,id,version,input.externalSource,input.category,input.externalCode,input.internalCode,input.isActive?1:0].forEach((v,i)=>req.input(`p${i}`,v));
    return (await req.query(translateSqlForProvider('mssql','EXEC dbo.inattend_person_mapping_write ?,?,?,?,?,?,?,?,?,?,?'))).recordset;
   }
   const req=new driver.Request(tx);[sessionTokenHash,entry.tenantId,entry.companyId,entry.userId,id,kind,restore?1:0,rowVersion,reason.trim()].forEach((v,i)=>req.input(`p${i}`,v));
   const rows=(await req.query(translateSqlForProvider('mssql','EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?'))).recordset;
   if(rows?.length!==1||Number(rows[0].rowVersion)!==rowVersion+1)throw rejected();
   return {id,rowVersion:Number(rows[0].rowVersion),archivedAt:rows[0].archivedAt||null};
  },driver);
 };
}
