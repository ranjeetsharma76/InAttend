// Read-only evidence, not a production authorization. Unknown permissions fail closed.
import {SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP} from './mssql-single-org-legacy-cleanup.js';
const zero=x=>x===0||x===false;
const one=x=>x===1||x===true;
const key=x=>`${x.schema_name}.${x.object_name}`.toLowerCase();
const allowedName=x=>typeof x==='string'&&/^[A-Za-z0-9_]{1,128}$/.test(x);
const unscopedLegacy=new Set(SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP);
const roles=['securityadmin','serveradmin','setupadmin','dbcreator','processadmin','diskadmin','bulkadmin'];
const dbRoles=['db_datawriter','db_ddladmin','db_securityadmin','db_accessadmin','db_backupoperator'];
const serverRights=['CONTROL SERVER','ALTER ANY LOGIN','ALTER ANY SERVER ROLE','IMPERSONATE ANY LOGIN','ALTER ANY DATABASE','CREATE ANY DATABASE'];
const databaseRights=['ALTER ANY USER','ALTER ANY ROLE','ALTER ANY SCHEMA','ALTER ANY SECURITY POLICY'];
const extra=[...roles.map((n,i)=>`IS_SRVROLEMEMBER(N'${n}') role_${i}`),...dbRoles.map((n,i)=>`IS_ROLEMEMBER(N'${n}') dbrole_${i}`),...serverRights.map((n,i)=>`HAS_PERMS_BY_NAME(NULL,NULL,N'${n}') server_${i}`),...databaseRights.map((n,i)=>`HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'${n}') database_${i}`)];
const flags=['db_owner','sysadmin','db_control','schema_alter','create_table',...roles.map((_,i)=>`role_${i}`),...dbRoles.map((_,i)=>`dbrole_${i}`),...serverRights.map((_,i)=>`server_${i}`),...databaseRights.map((_,i)=>`database_${i}`)];

export async function inspectSingleOrgPermissions({auditQuery,principalQuery,expected,kind,bootstrapObjects=[],approvedObjects=null}){
 if(![auditQuery,principalQuery].every(x=>typeof x==='function')||!expected||
  !['server','database','login'].every(k=>typeof expected[k]==='string'&&expected[k].length>0)||
  !Number.isSafeInteger(expected.databaseId)||expected.databaseId<=4||!['runtime','bootstrap'].includes(kind)||
  !Array.isArray(bootstrapObjects)||bootstrapObjects.some(x=>!allowedName(x))||new Set(bootstrapObjects.map(x=>x.toLowerCase())).size!==bootstrapObjects.length||
  (approvedObjects!==null&&(!Array.isArray(approvedObjects)||approvedObjects.some(x=>!allowedName(x)))))
  throw new Error('Invalid single-organization permission audit request.');
 const target=row=>row&&typeof row.server_name==='string'&&row.server_name.toLowerCase()===expected.server.toLowerCase()&&
  typeof row.database_name==='string'&&row.database_name.toLowerCase()===expected.database.toLowerCase()&&Number(row.database_id)===expected.databaseId;
 const admin=await auditQuery("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') metadata_visible,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW SECURITY DEFINITION') security_visible");
 const actor=await principalQuery(`SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,USER_NAME() user_name,IS_ROLEMEMBER(N'db_owner') db_owner,IS_SRVROLEMEMBER(N'sysadmin') sysadmin,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') db_control,HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER') schema_alter,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') create_table,${extra.join(',')}`);
 const row=actor?.[0],metadataVerified=admin?.length===1&&target(admin[0])&&one(admin[0].metadata_visible)&&one(admin[0].security_visible);
 const identityVerified=actor?.length===1&&target(row)&&typeof row.login_name==='string'&&row.login_name.toLowerCase()===expected.login.toLowerCase()&&typeof row.user_name==='string'&&row.user_name.toLowerCase()===expected.login.toLowerCase();
 const restricted=identityVerified&&flags.every(k=>zero(row[k]));
 const result={ok:false,metadataVerified,identityVerified,restricted,objectsChecked:0,legacyProceduresChecked:0,inventoryStable:false,objectPermissionsClean:false,problems:[]};
 if(!metadataVerified||!identityVerified)return result;
 const catalogSql="SELECT s.name schema_name,o.name object_name,RTRIM(o.type) object_type FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE o.is_ms_shipped=0 AND o.type IN (N'U',N'V',N'P',N'FN',N'IF',N'TF') ORDER BY s.name,o.name,o.type";
 const before=await auditQuery(catalogSql);
 if(!Array.isArray(before)||!before.length||before.some(x=>!allowedName(x.schema_name)||!allowedName(x.object_name)||!['U','V','P','FN','IF','TF'].includes(x.object_type))||new Set(before.map(key)).size!==before.length)return result;
 const allow=new Set(bootstrapObjects.map(x=>x.toLowerCase()));
 const approved=approvedObjects===null?null:new Set(approvedObjects.map(x=>x.toLowerCase()));
 for(const object of before){
  const name=`[${object.schema_name}].[${object.object_name}]`;
  const p=await principalQuery("SELECT HAS_PERMS_BY_NAME(?,N'OBJECT',N'ALTER') can_alter,HAS_PERMS_BY_NAME(?,N'OBJECT',N'CONTROL') can_control,HAS_PERMS_BY_NAME(?,N'OBJECT',N'SELECT') can_select,HAS_PERMS_BY_NAME(?,N'OBJECT',N'INSERT') can_insert,HAS_PERMS_BY_NAME(?,N'OBJECT',N'UPDATE') can_update,HAS_PERMS_BY_NAME(?,N'OBJECT',N'DELETE') can_delete,HAS_PERMS_BY_NAME(?,N'OBJECT',N'EXECUTE') can_execute",Array(7).fill(name));
  result.objectsChecked++;
  if(p?.length!==1){result.problems.push(`${name}: incomplete permissions`);continue}
  const denied=['can_alter','can_control'];
  if(['U','V'].includes(object.object_type))denied.push('can_delete');
  if(kind==='runtime'&&object.schema_name.toLowerCase()==='dbo'&&unscopedLegacy.has(object.object_name.toLowerCase())){denied.push('can_execute');result.legacyProceduresChecked++}
  if(kind==='runtime'&&approved!==null&&!(object.schema_name.toLowerCase()==='dbo'&&approved.has(object.object_name.toLowerCase()))){
   if(['U','V'].includes(object.object_type))denied.push('can_select','can_insert','can_update');
   if(['P','FN'].includes(object.object_type))denied.push('can_execute');
   if(['IF','TF'].includes(object.object_type))denied.push('can_select');
  }
  if(kind==='bootstrap'){
   const permitted=object.schema_name.toLowerCase()==='dbo'&&allow.has(object.object_name.toLowerCase());
   if(['U','V'].includes(object.object_type))denied.push('can_select','can_insert','can_update');
   if(['P','FN'].includes(object.object_type)&&!permitted)denied.push('can_execute');
   if(['IF','TF'].includes(object.object_type)&&!permitted)denied.push('can_select');
  }
  for(const permission of denied)if(!zero(p[0][permission]))result.problems.push(`${name}: ${permission} granted or unknown`);
 }
 const after=await auditQuery(catalogSql);
 result.inventoryStable=Array.isArray(after)&&JSON.stringify(before)===JSON.stringify(after);
 result.objectPermissionsClean=metadataVerified&&identityVerified&&restricted&&result.inventoryStable&&result.objectsChecked===before.length&&result.problems.length===0;
 // Global server privileges, impersonation and procedure dependencies must be
 // independently checked before this evidence can ever authorize a release.
 return result;
}
