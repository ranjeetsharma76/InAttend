import {SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP} from '../../server/mssql-single-org-legacy-cleanup.js';
import {RUN_SCOPED_LEGACY_CLEANUP_PROCS} from '../generate-mssql-grants.mjs';

const id=/^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const host=/^[A-Za-z0-9_.\\-]{1,128}$/;
const sid=/^(?:[a-f0-9]{2}){1,85}$/i;
const bad=()=>new Error('Invalid local target permission snapshot.');
const values=xs=>xs.map(x=>`(N'${x}')`).join(',');

// Read-only security metadata. EXECUTE AS is confined to this connection and
// always reverts; no application rows or credentials are read.
export function buildLocalPermissionSnapshot({serverName,database,databaseId,principals}){
 if(!host.test(serverName||'')||!id.test(database||'')||!Number.isSafeInteger(databaseId)||databaseId<=4||!Array.isArray(principals)||!principals.length||principals.length>20||principals.some(x=>!id.test(x?.name||'')||x.name.toLowerCase()==='dbo'||!sid.test(x?.sid||''))||new Set(principals.map(x=>x.name.toLowerCase())).size!==principals.length)throw bad();
 const objects=['audit_events','users','sessions','external_code_mappings','integration_connections','integration_sync_runs','integration_dlq'];
 const fixed=principals.map(p=>`IF SUSER_SID(N'${p.name}') IS NULL OR SUSER_SID(N'${p.name}')<>0x${p.sid} OR NOT EXISTS(SELECT 1 FROM sys.database_principals WHERE name=N'${p.name}' AND sid=0x${p.sid}) THROW 51000,'Snapshot identity mismatch.',1;`).join('\n');
 const targets=values([...principals.map(x=>x.name),'dbo']);
 const bodies=principals.map(({name})=>`BEGIN TRY EXECUTE AS LOGIN=N'${name}';
 INSERT @summary SELECT SUSER_SNAME(),USER_NAME(),IS_ROLEMEMBER(N'db_owner'),IS_SRVROLEMEMBER(N'sysadmin'),HAS_PERMS_BY_NAME(NULL,NULL,N'ALTER ANY LOGIN'),HAS_PERMS_BY_NAME(NULL,NULL,N'IMPERSONATE ANY LOGIN'),HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE'),HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER');
 INSERT @permissions SELECT SUSER_SNAME(),N'legacy',p.name,HAS_PERMS_BY_NAME(N'dbo.'+p.name,N'OBJECT',N'EXECUTE'),NULL,NULL,NULL FROM (VALUES ${values(SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP)}) p(name);
 INSERT @permissions SELECT SUSER_SNAME(),N'scoped',p.name,HAS_PERMS_BY_NAME(N'dbo.'+p.name,N'OBJECT',N'EXECUTE'),NULL,NULL,NULL FROM (VALUES ${values(RUN_SCOPED_LEGACY_CLEANUP_PROCS)}) p(name);
 INSERT @permissions SELECT SUSER_SNAME(),N'object',p.name,HAS_PERMS_BY_NAME(N'dbo.'+p.name,N'OBJECT',N'SELECT'),HAS_PERMS_BY_NAME(N'dbo.'+p.name,N'OBJECT',N'INSERT'),HAS_PERMS_BY_NAME(N'dbo.'+p.name,N'OBJECT',N'UPDATE'),HAS_PERMS_BY_NAME(N'dbo.'+p.name,N'OBJECT',N'DELETE') FROM (VALUES ${values(objects)}) p(name);
 INSERT @impersonation SELECT SUSER_SNAME(),p.name,HAS_PERMS_BY_NAME(p.name,N'LOGIN',N'IMPERSONATE'),HAS_PERMS_BY_NAME(p.name,N'USER',N'IMPERSONATE') FROM (VALUES ${targets}) p(name);
 REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH;`).join('\n');
 return `SET NOCOUNT ON; IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${serverName}' OR DB_NAME()<>N'${database}' OR DB_ID()<>${databaseId} OR ISNULL(IS_SRVROLEMEMBER(N'sysadmin'),0)<>1 THROW 51000,'Snapshot target or metadata authority mismatch.',1;
 ${fixed}
 DECLARE @summary TABLE(actor nvarchar(128),db_user nvarchar(128),db_owner int,sysadmin int,alter_login int,impersonate_any_login int,create_table int,schema_alter int);
 DECLARE @permissions TABLE(actor nvarchar(128),kind nvarchar(20),object_name nvarchar(128),p1 int,p2 int,p3 int,p4 int);
 DECLARE @impersonation TABLE(actor nvarchar(128),target nvarchar(128),login_impersonate int,user_impersonate int);
 ${bodies}
 SELECT (SELECT N'${serverName}' server_name,N'${database}' database_name,${databaseId} database_id,(SELECT MAX(version) FROM dbo.schema_migrations) schema_version,(SELECT COUNT(*) FROM sys.security_policies) policy_count,
 (SELECT COUNT(*) FROM sys.triggers t JOIN sys.trigger_events e ON e.object_id=t.object_id WHERE t.parent_id=OBJECT_ID(N'dbo.audit_events') AND t.is_disabled=0 AND e.type_desc=N'UPDATE') audit_update_triggers,
 (SELECT COUNT(*) FROM sys.triggers t JOIN sys.trigger_events e ON e.object_id=t.object_id WHERE t.parent_id=OBJECT_ID(N'dbo.audit_events') AND t.is_disabled=0 AND e.type_desc=N'DELETE') audit_delete_triggers,
 JSON_QUERY((SELECT * FROM @summary ORDER BY actor FOR JSON PATH)) identities,JSON_QUERY((SELECT * FROM @permissions ORDER BY actor,kind,object_name FOR JSON PATH,INCLUDE_NULL_VALUES)) permissions,JSON_QUERY((SELECT * FROM @impersonation ORDER BY actor,target FOR JSON PATH,INCLUDE_NULL_VALUES)) impersonation FOR JSON PATH,WITHOUT_ARRAY_WRAPPER) snapshot;`;
}
