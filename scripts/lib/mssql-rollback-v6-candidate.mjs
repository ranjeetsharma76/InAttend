// Disposable-fixture candidate only. Never enables a runtime or production gate.
import {EXPECTED_FLAG_MAINT_V5_PROC_SHA256} from '../../server/modules/attendance/flagMaintRollbackV5Migration.js';

const literal=value=>`N'${value.replaceAll("'","''")}'`;
const createName='CREATE PROCEDURE dbo.inattend_fm_v5_execute_rollback';
const marker='  -- Changed staged row MUST strictly advance row_version';
const oldLength='LEN(v.id) > 64';
const oldVisibility="IF ISNULL(HAS_PERMS_BY_NAME(N'dbo', N'SCHEMA', N'VIEW DEFINITION'), 0) <> 1";
const regressionGuard=`  -- A version may remain equal only if the non-version fields are unchanged.
  IF EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v
    INNER JOIN @priorStaged p ON p.id = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(p.id) = DATALENGTH(v.id)
    WHERE v.row_version < p.row_version)
    THROW 51058, 'Staged flag row version regressed since the checkpoint.', 1;

`;

export function buildRollbackV6CandidateSql(){
 const tables=['companies','inattend_company_tenants','inattend_tenants','module_flag_audit','tenant_module_flags','tenant_module_flags_v2','module_flag_cutover_checkpoints','module_flag_cutover_events'];
 return `SET QUOTED_IDENTIFIER ON; SET XACT_ABORT ON;
IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 THROW 51120,'Database metadata visibility is required.',1;
IF OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback') IS NOT NULL OR CERT_ID(N'inattend_flag_maint_v6_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v6_signer') IS NOT NULL THROW 51120,'Candidate object collision.',1;
DECLARE @source NVARCHAR(MAX)=OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback',N'P'));
IF @source IS NULL OR LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',@source),2))<>N'${EXPECTED_FLAG_MAINT_V5_PROC_SHA256}' THROW 51120,'Staged v5 definition does not match the expected source.',1;
DECLARE @name NVARCHAR(MAX)=${literal(createName)},@marker NVARCHAR(MAX)=${literal(marker)},@oldLength NVARCHAR(MAX)=${literal(oldLength)},@oldVisibility NVARCHAR(MAX)=${literal(oldVisibility)};
IF DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@name,N''))<>DATALENGTH(@name)
 OR DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@marker,N''))<>DATALENGTH(@marker)
 OR DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@oldLength,N''))<>DATALENGTH(@oldLength)
 OR DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@oldVisibility,N''))<>DATALENGTH(@oldVisibility)
 THROW 51120,'Staged v5 source layout is unexpected.',1;
SET @source=REPLACE(@source,@name,N'CREATE PROCEDURE dbo.inattend_fm_v6_execute_rollback');
SET @source=REPLACE(@source,@oldLength,N'DATALENGTH(v.id) > 128');
SET @source=REPLACE(@source,@oldVisibility,@oldVisibility+N' OR ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N''DATABASE'',N''VIEW DEFINITION''),0)<>1');
SET @source=REPLACE(@source,@marker,${literal(regressionGuard)}+@marker);
EXEC sys.sp_executesql @source;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(64),CRYPT_GEN_RANDOM(32),2),@sql NVARCHAR(MAX);
SET @sql=N'CREATE CERTIFICATE inattend_flag_maint_v6_cert ENCRYPTION BY PASSWORD = '+QUOTENAME(@pw,N'''')+N' WITH SUBJECT = N''Fixture rollback v6 signer'';';
EXEC sys.sp_executesql @sql;
CREATE USER inattend_flag_maint_v6_signer FROM CERTIFICATE inattend_flag_maint_v6_cert;
REVOKE CONNECT FROM inattend_flag_maint_v6_signer;
GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_v6_signer;
GRANT VIEW DEFINITION TO inattend_flag_maint_v6_signer;
${tables.map(table=>`GRANT SELECT ON OBJECT::dbo.${table} TO inattend_flag_maint_v6_signer;`).join('\n')}
GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v6_signer;
GRANT INSERT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v6_signer;
GRANT INSERT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v6_signer;
GRANT UPDATE ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v6_signer;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v6_execute_rollback BY CERTIFICATE inattend_flag_maint_v6_cert WITH PASSWORD = '+QUOTENAME(@pw,N'''')+N';';
EXEC sys.sp_executesql @sql;
ALTER CERTIFICATE inattend_flag_maint_v6_cert REMOVE PRIVATE KEY;
DENY EXECUTE ON OBJECT::dbo.inattend_fm_v6_execute_rollback TO public;`;
}
