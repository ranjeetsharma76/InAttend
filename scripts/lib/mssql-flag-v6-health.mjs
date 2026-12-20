import {EXPECTED_FLAG_MAINT_V6_PROC_SHA256,EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256} from '../../server/modules/attendance/flagMaintRollbackV6Migration.js';

// Read-only catalog check; it does not authorize an operator or enable rollback.
export async function inspectFlagV6Signer(q){
 const rows=await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
 JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_maint_v6_signer'
 WHERE c.name=N'inattend_flag_maint_v6_cert' AND c.pvt_key_encryption_type=N'NA'
 AND ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=0 AND p.permission_name=N'VIEW DEFINITION')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'companies',N'inattend_company_tenants',N'inattend_tenants',N'module_flag_audit',N'tenant_module_flags',N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))=8
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'INSERT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'module_flag_cutover_events',N'tenant_module_flags',N'module_flag_audit'))=3
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'UPDATE' AND p.major_id=OBJECT_ID(N'dbo.tenant_module_flags'))=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'EXECUTE' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback'))=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G')=15
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN(N'W',N'D'))
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)
 AND (SELECT COUNT(*) FROM sys.objects o JOIN sys.crypt_properties cp ON cp.major_id=o.object_id AND cp.class=1 AND cp.crypt_type = N'SPVC' AND cp.thumbprint=c.thumbprint
  WHERE o.schema_id=SCHEMA_ID(N'dbo') AND o.type=N'P' AND ((o.name=N'inattend_fm_v6_execute_rollback' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(o.object_id)),2))=N'${EXPECTED_FLAG_MAINT_V6_PROC_SHA256}') OR (o.name=N'inattend_fm_v6_operator_rollback' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(o.object_id)),2))=N'${EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256}')))=2
 AND (SELECT COUNT(DISTINCT p.major_id) FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state=N'D' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'EXECUTE' AND p.major_id IN(OBJECT_ID(N'dbo.inattend_fm_v4_execute_rollback'),OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback'),OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback')))=3
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state IN(N'G',N'W') AND p.permission_name=N'EXECUTE' AND (p.class=0 OR (p.class=3 AND SCHEMA_NAME(p.major_id)=N'dbo') OR (p.class=1 AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback'))))`);
 return Array.isArray(rows)&&rows.length===1&&(rows[0]?.cnt===1||rows[0]?.cnt===1n);
}
