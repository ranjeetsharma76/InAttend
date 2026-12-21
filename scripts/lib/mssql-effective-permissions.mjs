// Read-only evidence from the actual runtime login, not grant catalog alone.
import { isExpectedCompanyRootFilter } from './mssql-rls-coverage.mjs';
import {parseCompanyConnectionConfig} from '../../shared/companyConnectionConfig.js';
const zero = value => value === 0 || value === false;
const one = value => value === 1 || value === true;
const roleNames = ['sysadmin','securityadmin','serveradmin','setupadmin','dbcreator','processadmin','diskadmin','bulkadmin'];
const serverPermissions = ['CONTROL SERVER','ALTER ANY LOGIN','ALTER ANY SERVER ROLE','IMPERSONATE ANY LOGIN','ALTER ANY DATABASE','CREATE ANY DATABASE'];
const databasePermissions = ['CONTROL','ALTER ANY USER','ALTER ANY ROLE','ALTER ANY SCHEMA','ALTER ANY SECURITY POLICY','CREATE TABLE'];

export async function inspectMssqlEffectivePermissions(adminQuery, runtimeQuery, expectedPrincipal) {
 if(typeof adminQuery!=='function'||typeof runtimeQuery!=='function'||typeof expectedPrincipal!=='string'||!expectedPrincipal.trim())
  return {ok:false,problems:['Runtime connection or principal was not supplied.'],tablesChecked:0};
 const problems=[];
 const [admin]=await adminQuery("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS server_name,DB_NAME() AS db_name,DB_ID() AS db_id,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') AS visible,HAS_PERMS_BY_NAME(NULL,NULL,N'VIEW ANY DEFINITION') AS server_visible");
 const [runtime]=await runtimeQuery("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS server_name,DB_NAME() AS db_name,DB_ID() AS db_id,USER_NAME() AS principal_name,ORIGINAL_LOGIN() AS login_name");
 if(!admin||!runtime||!one(admin.visible)||!one(admin.server_visible)||!admin.server_name||!admin.db_name||!Number.isInteger(admin.db_id)||admin.db_id<=0||
    admin.server_name!==runtime.server_name||admin.db_name!==runtime.db_name||admin.db_id!==runtime.db_id||
    typeof runtime.login_name!=='string'||!runtime.login_name||typeof runtime.principal_name!=='string'||runtime.principal_name.toLowerCase()!==expectedPrincipal.toLowerCase())
  return {ok:false,problems:['Runtime identity, target database, or database/server catalog visibility could not be verified.'],tablesChecked:0};
 const expressions=[...roleNames.map((name,i)=>`IS_SRVROLEMEMBER(N'${name}') AS role_${i}`),
  ...serverPermissions.map((name,i)=>`HAS_PERMS_BY_NAME(NULL,NULL,N'${name}') AS srv_${i}`),
  ...databasePermissions.map((name,i)=>`HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'${name}') AS db_${i}`),
  "IS_ROLEMEMBER(N'db_owner') AS db_owner", "HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'CONTROL') AS schema_control",
  "HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER') AS schema_alter",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v6_operator_rollback',N'OBJECT',N'EXECUTE') AS flag_rollback_execute",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v7_record_checkpoint',N'OBJECT',N'EXECUTE') AS flag_checkpoint_execute",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v7_execute_cutover',N'OBJECT',N'EXECUTE') AS flag_cutover_execute",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v8_record_checkpoint',N'OBJECT',N'EXECUTE') AS flag_v8_checkpoint_execute",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v8_execute_cutover',N'OBJECT',N'EXECUTE') AS flag_v8_cutover_execute",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v8_operator_rollback',N'OBJECT',N'EXECUTE') AS flag_v8_rollback_execute",
  "HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v9_execute_cutover',N'OBJECT',N'EXECUTE') AS flag_v9_cutover_execute"];
 const perms=await runtimeQuery(`SELECT ${expressions.join(', ')}`);
 if(perms.length!==1||!perms[0])return {ok:false,problems:['Runtime privilege response is missing.'],tablesChecked:0};
 for(const key of expressions.map(x=>x.match(/ AS (\w+)$/)?.[1]))if(!key||!zero(perms[0][key]))problems.push(`${key||'permission'}: granted or unknown`);
 const principals=await adminQuery("SELECT p.name AS principal_name FROM sys.database_principals p WHERE p.type IN(N'S',N'U',N'G',N'E',N'X') ORDER BY p.name");
 if(!Array.isArray(principals)||!principals.length||principals.some(p=>typeof p.principal_name!=='string'||!p.principal_name||p.principal_name.length>128)||
    new Set(principals.map(p=>p.principal_name.toLowerCase())).size!==principals.length||!principals.some(p=>p.principal_name.toLowerCase()===expectedPrincipal.toLowerCase())||
    !['dbo','guest','sys','information_schema'].every(name=>principals.some(p=>p.principal_name.toLowerCase()===name)))
  return {ok:false,problems:[...problems,'Database principal inventory is missing or invalid.'],tablesChecked:0};
 const otherPrincipals=principals.map(p=>p.principal_name).filter(name=>name.toLowerCase()!==expectedPrincipal.toLowerCase());
 for(let i=0;i<otherPrincipals.length;i+=200){
  const names=otherPrincipals.slice(i,i+200);
  const sql=`SELECT v.principal_name,HAS_PERMS_BY_NAME(QUOTENAME(v.principal_name),N'USER',N'IMPERSONATE') AS can_impersonate FROM (VALUES ${names.map(()=>'(?)').join(',')}) AS v(principal_name)`;
  const found=await runtimeQuery(sql,names);
  if(!Array.isArray(found)||found.length!==names.length||new Set(found.map(r=>r.principal_name)).size!==names.length||names.some(n=>!found.some(r=>r.principal_name===n))||found.some(r=>!zero(r.can_impersonate)))
   problems.push('Database-user impersonation granted, unknown, or incompletely checked.');
 }
 const logins=await adminQuery("SELECT p.name AS login_name FROM sys.server_principals p WHERE p.type IN(N'S',N'U',N'G',N'E',N'X') ORDER BY p.name");
 if(!Array.isArray(logins)||!logins.length||logins.some(p=>typeof p.login_name!=='string'||!p.login_name||p.login_name.length>128)||
    new Set(logins.map(p=>p.login_name.toLowerCase())).size!==logins.length||!logins.some(p=>p.login_name.toLowerCase()===runtime.login_name.toLowerCase()))
  return {ok:false,problems:[...problems,'Server login inventory is missing or invalid.'],tablesChecked:0};
 const otherLogins=logins.map(p=>p.login_name).filter(name=>name.toLowerCase()!==runtime.login_name.toLowerCase());
 for(let i=0;i<otherLogins.length;i+=200){
  const names=otherLogins.slice(i,i+200);
  const sql=`SELECT v.login_name,HAS_PERMS_BY_NAME(QUOTENAME(v.login_name),N'LOGIN',N'IMPERSONATE') AS can_impersonate_login FROM (VALUES ${names.map(()=>'(?)').join(',')}) AS v(login_name)`;
  const found=await runtimeQuery(sql,names);
  if(!Array.isArray(found)||found.length!==names.length||new Set(found.map(r=>r.login_name)).size!==names.length||names.some(n=>!found.some(r=>r.login_name===n))||found.some(r=>!zero(r.can_impersonate_login)))
   problems.push('Server-login impersonation granted, unknown, or incompletely checked.');
 }
 const tables=await adminQuery("SELECT s.name AS schema_name,t.name AS table_name,CONVERT(int,CASE WHEN EXISTS(SELECT 1 FROM sys.columns c WHERE c.object_id=t.object_id AND c.name IN (N'company_id',N'tenant_id')) THEN 1 ELSE 0 END) AS has_scope,(SELECT TOP(1) sp.predicate_definition FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id WHERE sp.target_object_id=t.object_id AND sp.predicate_type_desc=N'FILTER' AND p.is_enabled=1) AS root_filter FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name=N'dbo' AND t.is_ms_shipped=0 ORDER BY t.name");
 if(!Array.isArray(tables)||!tables.length||tables.some(t=>t.schema_name!=='dbo'||typeof t.table_name!=='string'||!t.table_name||t.table_name.length>128||![0,1,false,true].includes(t.has_scope)))
  return {ok:false,problems:[...problems,'Runtime table inventory is missing or invalid.'],tablesChecked:0};
 let checked=0;
 for(let i=0;i<tables.length;i+=200){
  const chunk=tables.slice(i,i+200), names=chunk.map(t=>`[dbo].[${t.table_name.replaceAll(']',']]')}]`);
  const sql=`SELECT v.object_name,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'DELETE') AS can_delete,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'ALTER') AS can_alter,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'CONTROL') AS can_control,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'SELECT') AS can_select,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'INSERT') AS can_insert,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'UPDATE') AS can_update FROM (VALUES ${names.map(()=>'(?)').join(',')}) AS v(object_name)`;
  const found=await runtimeQuery(sql,names);
  if(!Array.isArray(found)||found.length!==names.length||new Set(found.map(r=>r.object_name)).size!==names.length||names.some(n=>!found.some(r=>r.object_name===n))){problems.push('Runtime table permission response is incomplete.');continue}
  for(const row of found){
   checked++;for(const key of ['can_delete','can_alter','can_control'])if(!zero(row[key]))problems.push(`${row.object_name}: ${key} granted or unknown`);
   const index=names.indexOf(row.object_name),table=chunk[index];
   const scopedRoot=table.table_name==='companies'&&isExpectedCompanyRootFilter(table.root_filter);
   if(!table.has_scope&&!scopedRoot){
    if(table.table_name!=='schema_migrations'&&!zero(row.can_select))problems.push(`${row.object_name}: unscoped SELECT granted or unknown`);
    for(const key of ['can_insert','can_update'])if(!zero(row[key]))problems.push(`${row.object_name}: unscoped ${key} granted or unknown`);
   }
  }
 }
 return {ok:problems.length===0,tablesChecked:checked,problems};
}

// Company URLs are never included in the returned evidence or error messages.
export async function inspectMssqlConfiguredPrincipals(adminQuery,rawConfig,openRuntime,parseMssql) {
 let mapping;
 try{mapping=parseCompanyConnectionConfig(rawConfig)}catch{return {ok:false,checked:0,failed:0}}
 if(!mapping||typeof mapping!=='object'||Array.isArray(mapping)||!Object.keys(mapping).length||Object.keys(mapping).length>1000||typeof openRuntime!=='function'||typeof parseMssql!=='function')return {ok:false,checked:0,failed:0};
 let checked=0,failed=0;
 for(const url of Object.values(mapping)){
  let db;
  try{
   const principal=parseMssql(url)?.user;
   if(typeof principal!=='string'||!principal)throw Error('Invalid principal');
   db=await openRuntime(url);
   const report=await inspectMssqlEffectivePermissions(adminQuery,db.query,principal);
   checked++;if(!report.ok)failed++;
  }catch{checked++;failed++}
  finally{if(db)try{await db.close()}catch{failed++}}
 }
 return {ok:checked>0&&failed===0,checked,failed};
}
