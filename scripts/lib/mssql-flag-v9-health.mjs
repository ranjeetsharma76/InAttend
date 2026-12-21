import {FLAG_CUTOVER_V9_HASH} from '../../server/modules/attendance/flagCutoverV9Migration.js';

export async function inspectFlagV9Signer(q){
 const rows=await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
 JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_cutover_v9_signer'
 WHERE c.name=N'inattend_flag_cutover_v9_cert' AND c.pvt_key_encryption_type=N'NA'
 AND ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=0 AND p.permission_name=N'VIEW DEFINITION')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND ((p.major_id=OBJECT_ID(N'dbo.tenant_module_flags') AND p.permission_name=N'SELECT') OR (p.major_id=OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover') AND p.permission_name=N'EXECUTE')))=2
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G')=3
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN(N'W',N'D'))
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)
 AND (SELECT COUNT(*) FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.crypt_type = N'SPVC' AND cp.major_id=OBJECT_ID(N'dbo.inattend_fm_v9_execute_cutover') AND cp.thumbprint=c.thumbprint)=1
 AND NOT EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=OBJECT_ID(N'dbo.inattend_fm_v9_execute_cutover') AND (cp.crypt_type<>N'SPVC' OR cp.thumbprint<>c.thumbprint))
 AND LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v9_execute_cutover'))),2))=N'${FLAG_CUTOVER_V9_HASH}'
 AND EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state=N'D' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'EXECUTE' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v8_execute_cutover'))
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state IN(N'G',N'W') AND p.permission_name IN(N'EXECUTE',N'ALTER',N'CONTROL',N'TAKE OWNERSHIP',N'IMPERSONATE') AND (p.class=0 OR (p.class=3 AND SCHEMA_NAME(p.major_id)=N'dbo') OR (p.class=4 AND p.major_id=dp.principal_id) OR (p.class=1 AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v9_execute_cutover'))))`);
 return Array.isArray(rows)&&rows.length===1&&(rows[0]?.cnt===1||rows[0]?.cnt===1n);
}
