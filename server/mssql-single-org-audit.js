// Restricted startup inventory reader. The procedures are candidates only;
// their integrity and deployment are not approved for production.
import {auditProcedureCatalogSql,verifyAuditProcedures} from './mssql-single-org-audit-procedures.js';
export {singleOrgAuditProcedureCandidates} from './mssql-single-org-audit-procedures.js';

const metadata = "SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') metadata_visible,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW SECURITY DEFINITION') security_visible";
const statements = new Map([
 [metadata,metadata],
 ['SELECT COUNT(*) AS n FROM sys.security_policies','SELECT COUNT(*) AS n FROM sys.security_policies'],
 ['SELECT version FROM dbo.schema_migrations','SELECT version FROM dbo.schema_migrations'],
 ['SELECT id FROM dbo.companies','SELECT id FROM dbo.companies'],
 ['SELECT id,status FROM dbo.inattend_tenants','EXEC dbo.inattend_single_org_audit_tenants'],
 ['SELECT company_id,tenant_id FROM dbo.inattend_company_tenants','EXEC dbo.inattend_single_org_audit_memberships']
]);
const denied=()=>new Error('Invalid or insufficiently restricted single-organization audit identity.');
const zero=x=>x===0||x===false;
const serverRoles=['securityadmin','serveradmin','setupadmin','dbcreator','processadmin','diskadmin','bulkadmin'];
const serverRights=['CONTROL SERVER','ALTER ANY LOGIN','ALTER ANY SERVER ROLE','IMPERSONATE ANY LOGIN','ALTER ANY DATABASE','CREATE ANY DATABASE'];
const databaseRights=['ALTER ANY USER','ALTER ANY ROLE','ALTER ANY SCHEMA','ALTER ANY SECURITY POLICY'];
const identityFlags=[...serverRoles.map((_,i)=>`role_${i}`),...serverRights.map((_,i)=>`server_${i}`),...databaseRights.map((_,i)=>`database_${i}`)];
const identitySql=[...serverRoles.map((n,i)=>`IS_SRVROLEMEMBER(N'${n}') role_${i}`),...serverRights.map((n,i)=>`HAS_PERMS_BY_NAME(NULL,NULL,N'${n}') server_${i}`),...databaseRights.map((n,i)=>`HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'${n}') database_${i}`)].join(',');

export function createSingleOrgAudit({driver,config,expected}) {
 if(!driver?.ConnectionPool||!driver?.Transaction||!driver?.Request||!config||!expected||typeof config.user!=='string'||!config.user||typeof config.password!=='string'||!config.password||typeof config.server!=='string'||!config.server||typeof config.database!=='string'||typeof expected.database!=='string'||config.database.toLowerCase()!==expected.database.toLowerCase()||typeof expected.server!=='string'||!Number.isSafeInteger(expected.databaseId)||expected.databaseId<=4||config.options?.encrypt!==true||config.options?.trustServerCertificate!==false)throw denied();
 let pool,closed=false;
 async function auditTransaction(work) {
  if(closed||typeof work!=='function')throw denied();
  if(!pool){pool=new driver.ConnectionPool(config);try{await pool.connect()}catch(error){try{await pool.close()}catch{}pool=undefined;throw error}}
  const tx=new driver.Transaction(pool);await tx.begin(driver.ISOLATION_LEVEL.SERIALIZABLE);
  try{
   const result=await new driver.Request(tx).query(`SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,USER_NAME() user_name,IS_ROLEMEMBER(N'db_owner') db_owner,IS_SRVROLEMEMBER(N'sysadmin') sysadmin,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') db_control,HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER') schema_alter,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') create_table,${identitySql}`);
   const r=result.recordset?.[0];
   if(result.recordset?.length!==1||!['server_name','database_name','login_name','user_name'].every(k=>typeof r[k]==='string'&&r[k])||r.server_name.toLowerCase()!==expected.server.toLowerCase()||r.database_name.toLowerCase()!==expected.database.toLowerCase()||Number(r.database_id)!==expected.databaseId||r.login_name.toLowerCase()!==config.user.toLowerCase()||r.user_name.toLowerCase()!==config.user.toLowerCase()||!['db_owner','sysadmin','db_control','schema_alter','create_table',...identityFlags].every(k=>zero(r[k])))throw denied();
   const verify=async()=>verifyAuditProcedures((await new driver.Request(tx).query(auditProcedureCatalogSql)).recordset);
   await verify();
   const q=async(sql,args=[])=>{if(!statements.has(sql)||!Array.isArray(args)||args.length)throw denied();return (await new driver.Request(tx).query(statements.get(sql))).recordset||[]};
   const value=await work(q);await verify();await tx.commit();return value;
  }catch(error){try{await tx.rollback()}catch{}throw error}
 }
 return {auditTransaction,close:async()=>{closed=true;if(pool){const p=pool;pool=undefined;await p.close()}}};
}
