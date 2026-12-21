import {FLAG_OPERATOR_V8_HASHES} from '../../server/modules/attendance/flagOperatorV8Migration.js';

// Read-only evidence; does not grant access or approve a production cutover.
export async function inspectFlagV8Signer(q){
 const rows=await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
 JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_operator_v8_signer'
 WHERE c.name=N'inattend_flag_operator_v8_cert' AND c.pvt_key_encryption_type=N'NA'
 AND ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=0 AND p.permission_name=N'VIEW DEFINITION')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'EXECUTE' AND p.major_id IN(OBJECT_ID(N'dbo.inattend_fm_v7_record_checkpoint'),OBJECT_ID(N'dbo.inattend_fm_v7_execute_cutover'),OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback')))=3
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G')=4
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN(N'W',N'D'))
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)
 AND (SELECT COUNT(*) FROM sys.objects o JOIN sys.crypt_properties cp ON cp.major_id=o.object_id AND cp.class=1 AND cp.crypt_type = N'SPVC' AND cp.thumbprint=c.thumbprint WHERE o.schema_id=SCHEMA_ID(N'dbo') AND o.type=N'P' AND (
  (o.name=N'inattend_fm_v8_record_checkpoint' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(o.object_id)),2))=N'${FLAG_OPERATOR_V8_HASHES.inattend_fm_v8_record_checkpoint}') OR
  (o.name=N'inattend_fm_v8_execute_cutover' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(o.object_id)),2))=N'${FLAG_OPERATOR_V8_HASHES.inattend_fm_v8_execute_cutover}') OR
  (o.name=N'inattend_fm_v8_operator_rollback' AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(o.object_id)),2))=N'${FLAG_OPERATOR_V8_HASHES.inattend_fm_v8_operator_rollback}')))=3
 AND NOT EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id IN(OBJECT_ID(N'dbo.inattend_fm_v8_record_checkpoint'),OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover'),OBJECT_ID(N'dbo.inattend_fm_v8_operator_rollback')) AND (cp.crypt_type<>N'SPVC' OR cp.thumbprint<>c.thumbprint))
 AND (SELECT COUNT(DISTINCT p.major_id) FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state=N'D' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'EXECUTE' AND p.major_id IN(OBJECT_ID(N'dbo.inattend_fm_v7_record_checkpoint'),OBJECT_ID(N'dbo.inattend_fm_v7_execute_cutover'),OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback')))=3
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state IN(N'G',N'W') AND p.permission_name IN(N'EXECUTE',N'ALTER',N'CONTROL',N'TAKE OWNERSHIP',N'IMPERSONATE') AND (p.class=0 OR (p.class=3 AND SCHEMA_NAME(p.major_id)=N'dbo') OR (p.class=4 AND p.major_id=dp.principal_id) OR (p.class=1 AND p.major_id IN(OBJECT_ID(N'dbo.inattend_fm_v8_record_checkpoint'),OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover'),OBJECT_ID(N'dbo.inattend_fm_v8_operator_rollback')))))`);
 return Array.isArray(rows)&&rows.length===1&&(rows[0]?.cnt===1||rows[0]?.cnt===1n);
}
