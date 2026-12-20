-- Additive staged SQL Server rollback v6. Execution remains denied to public.
SET QUOTED_IDENTIFIER ON; SET XACT_ABORT ON;
IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 THROW 51120,'Database metadata visibility is required.',1;
IF OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback') IS NOT NULL OR CERT_ID(N'inattend_flag_maint_v6_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v6_signer') IS NOT NULL THROW 51120,'Candidate object collision.',1;
IF EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.permission_name=N'EXECUTE' AND p.state IN(N'G',N'W') AND (p.class=0 OR (p.class=3 AND SCHEMA_NAME(p.major_id)=N'dbo'))) THROW 51120,'Public execute is too broad for the operator entry point.',1;
DECLARE @source NVARCHAR(MAX)=OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback',N'P'));
IF @source IS NULL OR LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',@source),2))<>N'e6e04eb0cb4fa284614caa5875202448669ce2af5d371b31a6fdbcb0a7288e20' THROW 51120,'Staged v5 definition does not match the expected source.',1;
DECLARE @name NVARCHAR(MAX)=N'CREATE PROCEDURE dbo.inattend_fm_v5_execute_rollback',@marker NVARCHAR(MAX)=N'  -- Changed staged row MUST strictly advance row_version',@oldLength NVARCHAR(MAX)=N'LEN(v.id) > 64',@oldVisibility NVARCHAR(MAX)=N'IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1';
IF DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@name,N''))<>DATALENGTH(@name)
 OR DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@marker,N''))<>DATALENGTH(@marker)
 OR DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@oldLength,N''))<>DATALENGTH(@oldLength)
 OR DATALENGTH(@source)-DATALENGTH(REPLACE(@source,@oldVisibility,N''))<>DATALENGTH(@oldVisibility)
 THROW 51120,'Staged v5 source layout is unexpected.',1;
SET @source=REPLACE(@source,@name,N'CREATE PROCEDURE dbo.inattend_fm_v6_execute_rollback');
SET @source=REPLACE(@source,@oldLength,N'DATALENGTH(v.id) > 128');
SET @source=REPLACE(@source,@oldVisibility,@oldVisibility+N' OR ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N''DATABASE'',N''VIEW DEFINITION''),0)<>1');
SET @source=REPLACE(@source,@marker,N'  -- A version may remain equal only if the non-version fields are unchanged.
  IF EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v
    INNER JOIN @priorStaged p ON p.id = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(p.id) = DATALENGTH(v.id)
    WHERE v.row_version < p.row_version)
    THROW 51058, ''Staged flag row version regressed since the checkpoint.'', 1;

'+@marker);
EXEC sys.sp_executesql @source;
EXEC sys.sp_executesql N'CREATE PROCEDURE dbo.inattend_fm_v6_operator_rollback
  @event_id NVARCHAR(64), @checkpoint_id NVARCHAR(64), @reason NVARCHAR(500)
AS
BEGIN
  SET NOCOUNT ON;
  EXEC dbo.inattend_fm_v6_execute_rollback @event_id, @checkpoint_id, @reason;
END;';
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(64),CRYPT_GEN_RANDOM(32),2),@sql NVARCHAR(MAX);
SET @sql=N'CREATE CERTIFICATE inattend_flag_maint_v6_cert ENCRYPTION BY PASSWORD = '+QUOTENAME(@pw,N'''')+N' WITH SUBJECT = N''InAttend flag maintenance rollback v6 signer'';';
EXEC sys.sp_executesql @sql;
CREATE USER inattend_flag_maint_v6_signer FROM CERTIFICATE inattend_flag_maint_v6_cert;
REVOKE CONNECT FROM inattend_flag_maint_v6_signer;
GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_v6_signer;
GRANT VIEW DEFINITION TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_v6_signer;
GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v6_signer;
GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v6_signer;
GRANT INSERT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v6_signer;
GRANT INSERT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v6_signer;
GRANT UPDATE ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v6_signer;
GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v6_execute_rollback TO inattend_flag_maint_v6_signer;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v6_execute_rollback BY CERTIFICATE inattend_flag_maint_v6_cert WITH PASSWORD = '+QUOTENAME(@pw,N'''')+N';';
EXEC sys.sp_executesql @sql;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v6_operator_rollback BY CERTIFICATE inattend_flag_maint_v6_cert WITH PASSWORD = '+QUOTENAME(@pw,N'''')+N';';
EXEC sys.sp_executesql @sql;
ALTER CERTIFICATE inattend_flag_maint_v6_cert REMOVE PRIVATE KEY;
DENY EXECUTE ON OBJECT::dbo.inattend_fm_v6_execute_rollback TO public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v6_operator_rollback FROM public;
