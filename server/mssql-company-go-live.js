import {inspectBootstrapColumns} from './mssql-company-bootstrap-columns.js';
import {inspectCompanyDiscoveryProcedures} from './mssql-company-discovery-audit.js';
import {inspectCompanyImpersonation} from './mssql-company-impersonation-audit.js';
import {inspectCompanyDiscoveryDependencies} from './mssql-company-discovery-dependencies.js';
import {inspectCompanyScopeFunction} from './mssql-company-scope-function-audit.js';
// Read-only evidence collection for the database-per-company architecture.
// It is not an authorization to deploy; evaluation intentionally stays closed.
const zero=value=>value===0||value===false;
const one=value=>value===1||value===true;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const required=Array.from({length:112},(_,i)=>i+1).filter(v=>v!==68);
const serverRoles=['securityadmin','serveradmin','setupadmin','dbcreator','processadmin','diskadmin','bulkadmin'];
const serverRights=['CONTROL SERVER','ALTER ANY LOGIN','ALTER ANY SERVER ROLE','IMPERSONATE ANY LOGIN','ALTER ANY DATABASE','CREATE ANY DATABASE'];
const databaseRights=['ALTER ANY USER','ALTER ANY ROLE','ALTER ANY SCHEMA','ALTER ANY SECURITY POLICY'];
const advanced=[...serverRoles.map((n,i)=>`IS_SRVROLEMEMBER(N'${n}') AS role_${i}`),...serverRights.map((n,i)=>`HAS_PERMS_BY_NAME(NULL,NULL,N'${n}') AS server_${i}`),...databaseRights.map((n,i)=>`HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'${n}') AS database_${i}`)];
const advancedKeys=[...serverRoles.map((_,i)=>`role_${i}`),...serverRights.map((_,i)=>`server_${i}`),...databaseRights.map((_,i)=>`database_${i}`)];

export async function collectCompanyDatabaseEvidence({expected,adminQuery,runtimeQuery,bootstrapQuery,otherDatabases,procedureManifest,scopeFunctionHash}){
 if(!expected||!uuid.test(expected.companyId||'')||typeof expected.server!=='string'||!expected.server||
    typeof expected.database!=='string'||!expected.database||!Number.isSafeInteger(expected.databaseId)||expected.databaseId<=4||
    !['runtimeLogin','bootstrapLogin'].every(k=>typeof expected[k]==='string'&&expected[k].length>0)||
    expected.runtimeLogin.toLowerCase()===expected.bootstrapLogin.toLowerCase()||
    ![adminQuery,runtimeQuery,bootstrapQuery].every(q=>typeof q==='function')||!Array.isArray(otherDatabases)||
    otherDatabases.some(x=>typeof x!=='string'||!x||x.toLowerCase()===expected.database.toLowerCase()))throw new Error('Invalid company evidence request.');
 const metadata=await adminQuery("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') metadata_visible,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW SECURITY DEFINITION') security_visible");
 const root=await adminQuery('SELECT id FROM dbo.companies');
 const marker=await adminQuery('SELECT company_id FROM dbo.inattend_database_identity');
 const versions=await adminQuery('SELECT version FROM dbo.schema_migrations');
 const policies=await adminQuery('SELECT COUNT(*) AS n FROM sys.security_policies');
 const options=await adminQuery('SELECT is_trustworthy_on,is_db_chaining_on FROM sys.databases WHERE database_id=DB_ID()');
 const tables=await adminQuery("SELECT s.name AS schema_name,t.name AS table_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE t.is_ms_shipped=0 ORDER BY s.name,t.name");
 const target=r=>r&&typeof r.server_name==='string'&&r.server_name.toLowerCase()===expected.server.toLowerCase()&&
   typeof r.database_name==='string'&&r.database_name.toLowerCase()===expected.database.toLowerCase()&&Number(r.database_id)===expected.databaseId;
 const validTables=Array.isArray(tables)&&tables.length>0&&tables.every(t=>typeof t.schema_name==='string'&&typeof t.table_name==='string'&&
   /^[A-Za-z0-9_]+$/.test(t.schema_name)&&/^[A-Za-z0-9_]+$/.test(t.table_name));
 const versionList=Array.isArray(versions)?versions.map(x=>Number(x.version)):[];
 const schema=versionList.length===required.length&&new Set(versionList).size===required.length&&required.every(v=>versionList.includes(v));
 const base={metadata:metadata?.length===1&&target(metadata[0])&&one(metadata[0].metadata_visible)&&one(metadata[0].security_visible),
   oneCompany:Array.isArray(root)&&root.length===1&&typeof root[0].id==='string'&&root[0].id.toLowerCase()===expected.companyId.toLowerCase(),
   marker:Array.isArray(marker)&&marker.length===1&&typeof marker[0].company_id==='string'&&marker[0].company_id.toLowerCase()===expected.companyId.toLowerCase(),
   schema,rlsAbsent:policies?.length===1&&Number(policies[0].n)===0,
   databaseOptionsSafe:options?.length===1&&zero(options[0].is_trustworthy_on)&&zero(options[0].is_db_chaining_on),tableInventory:validTables};
 async function inspect(query,login,bootstrap){
  const rows=await query(`SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,USER_NAME() user_name,IS_ROLEMEMBER(N'db_owner') db_owner,IS_SRVROLEMEMBER(N'sysadmin') sysadmin,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') db_control,HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER') schema_alter,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') create_table,${advanced.join(',')}`);
  const row=rows?.[0],identity=rows?.length===1&&target(row)&&typeof row.login_name==='string'&&row.login_name.toLowerCase()===login.toLowerCase()&&typeof row.user_name==='string'&&row.user_name.toLowerCase()===login.toLowerCase();
  const restricted=identity&&['db_owner','sysadmin','db_control','schema_alter','create_table',...advancedKeys].every(k=>zero(row[k]));
  let tablePermissions=validTables;
  if(validTables)for(const table of tables){
   const object=`[${table.schema_name}].[${table.table_name}]`;
   const p=await query("SELECT HAS_PERMS_BY_NAME(?,N'OBJECT',N'DELETE') can_delete,HAS_PERMS_BY_NAME(?,N'OBJECT',N'ALTER') can_alter,HAS_PERMS_BY_NAME(?,N'OBJECT',N'CONTROL') can_control,HAS_PERMS_BY_NAME(?,N'OBJECT',N'INSERT') can_insert,HAS_PERMS_BY_NAME(?,N'OBJECT',N'UPDATE') can_update,HAS_PERMS_BY_NAME(?,N'OBJECT',N'SELECT') can_select",[object,object,object,object,object,object]);
   if(p?.length!==1||!['can_delete','can_alter','can_control',...(bootstrap?['can_insert','can_update']:[])].every(k=>zero(p[0][k])))tablePermissions=false;
   if(bootstrap&&!(table.schema_name==='dbo'&&table.table_name==='inattend_database_identity')&&!zero(p?.[0]?.can_select))tablePermissions=false;
  }
  let otherDatabasesDenied=otherDatabases.length>0;
  for(const name of otherDatabases){const p=await query('SELECT HAS_DBACCESS(?) AS allowed',[name]);if(p?.length!==1||!zero(p[0].allowed))otherDatabasesDenied=false}
  return {identity,restricted,tablePermissions,otherDatabasesDenied};
 }
 const runtime=await inspect(runtimeQuery,expected.runtimeLogin,false);
 const bootstrap=await inspect(bootstrapQuery,expected.bootstrapLogin,true);
 for(const [result,query,login] of [[runtime,runtimeQuery,expected.runtimeLogin],[bootstrap,bootstrapQuery,expected.bootstrapLogin]]){
  const inspection=base.metadata?await inspectCompanyImpersonation(adminQuery,query,{server:expected.server,database:expected.database,databaseId:expected.databaseId,login}):{ok:false,usersChecked:0,loginsChecked:0};
  result.impersonation=inspection.ok;result.usersChecked=inspection.usersChecked;result.loginsChecked=inspection.loginsChecked;
 }
 const columns=validTables&&base.metadata?await inspectBootstrapColumns(adminQuery,bootstrapQuery,tables):{ok:false,columnsChecked:0};
 bootstrap.columnPermissions=columns.ok;bootstrap.columnsChecked=columns.columnsChecked;
 const procedures=base.metadata?await inspectCompanyDiscoveryProcedures(adminQuery,bootstrapQuery,procedureManifest,runtimeQuery):{ok:false,proceduresChecked:0};
 bootstrap.discoveryProcedures=procedures.ok;bootstrap.proceduresChecked=procedures.proceduresChecked;
 const dependencies=base.metadata&&procedures.ok?await inspectCompanyDiscoveryDependencies(adminQuery):{ok:false,dependenciesChecked:0};
 bootstrap.discoveryDependencies=dependencies.ok;bootstrap.dependenciesChecked=dependencies.dependenciesChecked;
 const scope=base.metadata?await inspectCompanyScopeFunction(adminQuery,runtimeQuery,bootstrapQuery,scopeFunctionHash):{ok:false};
 bootstrap.scopeFunction=scope.ok;
 const binding=base.metadata&&base.oneCompany&&base.marker&&runtime.identity&&bootstrap.identity?
  Object.fromEntries(['companyId','server','database','databaseId','runtimeLogin','bootstrapLogin'].map(k=>[k,expected[k]])):null;
 return {...base,runtime,bootstrap,binding,tablesChecked:validTables?tables.length:0};
}

// Deliberately unconditionally blocking until the missing independent checks are implemented.
export function evaluateNoRlsCompanyGoLive(evidence,{inventoryAssessment}={}){
 const companies=Array.isArray(evidence)?evidence:[];
 const complete=companies.length>0&&companies.every(e=>e&&['metadata','oneCompany','marker','schema','rlsAbsent','databaseOptionsSafe','tableInventory'].every(k=>e[k]===true)&&
  ['runtime','bootstrap'].every(k=>e[k]&&['identity','restricted','tablePermissions','otherDatabasesDenied'].every(p=>e[k][p]===true)));
 return {ok:false,checks:{basicCompanyEvidence:complete,impersonationPermissions:companies.length>0&&companies.every(e=>e?.runtime?.impersonation===true&&e?.bootstrap?.impersonation===true),bootstrapColumnPermissions:companies.length>0&&companies.every(e=>e?.bootstrap?.columnPermissions===true),procedureManifestMatches:companies.length>0&&companies.every(e=>e?.bootstrap?.discoveryProcedures===true&&e?.bootstrap?.discoveryDependencies===true&&e?.bootstrap?.scopeFunction===true),inventoryAdapterClaimMatches:inventoryAssessment?.ok===true,independentInventory:false,procedureAndFullPrivilegeAudit:false,operationalReadiness:false},
  reason:'No-RLS production gate remains closed: authoritative inventory, full permissions and procedure verification, and operational readiness are not implemented.'};
}
