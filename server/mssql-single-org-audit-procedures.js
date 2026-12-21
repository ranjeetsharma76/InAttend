// Fixed review candidates. These definitions are not deployed by application startup.
export const singleOrgAuditProcedureCandidates=Object.freeze({
 tenants:'CREATE PROCEDURE dbo.inattend_single_org_audit_tenants WITH EXECUTE AS OWNER AS BEGIN SET NOCOUNT ON; SELECT id,status FROM dbo.inattend_tenants; END',
 memberships:'CREATE PROCEDURE dbo.inattend_single_org_audit_memberships WITH EXECUTE AS OWNER AS BEGIN SET NOCOUNT ON; SELECT company_id,tenant_id FROM dbo.inattend_company_tenants; END'
});
export const auditProcedureCatalogSql=`SELECT o.name,m.definition,m.execute_as_principal_id,o.principal_id object_owner,s.principal_id schema_owner,DATABASE_PRINCIPAL_ID(N'dbo') dbo_id,
 HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') metadata_visible,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW SECURITY DEFINITION') security_visible,
 (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state IN (N'G',N'W') AND p.permission_name IN (N'EXECUTE',N'CONTROL') AND (p.class=0 OR (p.class=3 AND p.major_id=s.schema_id) OR (p.class=1 AND p.major_id=o.object_id))) public_grants
 FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id JOIN sys.sql_modules m ON m.object_id=o.object_id
 WHERE s.name=N'dbo' AND o.type=N'P' AND o.is_ms_shipped=0 AND o.name IN (N'inattend_single_org_audit_tenants',N'inattend_single_org_audit_memberships')`;

export function verifyAuditProcedures(rows){
 const expected=new Map(Object.entries(singleOrgAuditProcedureCandidates).map(([key,value])=>[`inattend_single_org_audit_${key}`,value]));
 if(!Array.isArray(rows)||rows.length!==expected.size)throw new Error('Single-organization audit procedure verification failed.');
 for(const r of rows){
  if(!expected.has(r.name)||r.definition!==expected.get(r.name)||r.execute_as_principal_id!==-2||!Number.isInteger(r.dbo_id)||r.dbo_id<=0||r.schema_owner!==r.dbo_id||(r.object_owner!==null&&r.object_owner!==r.dbo_id)||r.metadata_visible!==1||r.security_visible!==1||r.public_grants!==0)throw new Error('Single-organization audit procedure verification failed.');
  expected.delete(r.name);
 }
 if(expected.size)throw new Error('Single-organization audit procedure verification failed.');
}
