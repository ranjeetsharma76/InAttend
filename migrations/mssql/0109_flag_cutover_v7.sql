-- Additive v109. No application or operator grants. Legacy checkpoint execution is denied.
SET QUOTED_IDENTIFIER ON; SET XACT_ABORT ON;
IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 THROW 51240,'Database metadata visibility required.',1;
IF OBJECT_ID(N'dbo.inattend_fm_v7_record_checkpoint') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_fm_v7_execute_cutover') IS NOT NULL OR CERT_ID(N'inattend_flag_cutover_v7_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_flag_cutover_v7_signer') IS NOT NULL THROW 51240,'Cutover object collision.',1;
IF EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.permission_name=N'EXECUTE' AND p.state IN(N'G',N'W') AND (p.class=0 OR (p.class=3 AND SCHEMA_NAME(p.major_id)=N'dbo'))) THROW 51240,'Public execute is too broad.',1;
IF ISNULL(LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v2_record_checkpoint'))),2)),N'')<>N'03eba0aa96f2db7b3232476566e2b30cdc4d6ade3fa2f5f9741e54c8eef8a0c4' OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.class=1 AND p.crypt_type=N'SPVC' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v2_record_checkpoint') AND c.name=N'inattend_flag_maint_v2_cert' AND c.pvt_key_encryption_type=N'NA') THROW 51240,'Existing checkpoint writer is not trusted.',1;
EXEC sys.sp_executesql N'CREATE PROCEDURE dbo.inattend_fm_v7_record_checkpoint @checkpoint_id NVARCHAR(64),@reason NVARCHAR(500)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51220,''An active transaction is required.'',1;
 IF TRY_CONVERT(UNIQUEIDENTIFIER,@checkpoint_id) IS NULL OR NULLIF(LTRIM(RTRIM(@reason)),N'''') IS NULL THROW 51221,''Invalid checkpoint or reason.'',1;
 IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N''DATABASE'',N''VIEW DEFINITION''),0)<>1 THROW 51222,''Database metadata visibility is required.'',1;
 IF ISNULL(LOWER(CONVERT(VARCHAR(64),HASHBYTES(''SHA2_256'',OBJECT_DEFINITION(OBJECT_ID(N''dbo.inattend_fm_v2_record_checkpoint''))),2)),N'''')<>N''03eba0aa96f2db7b3232476566e2b30cdc4d6ade3fa2f5f9741e54c8eef8a0c4'' OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.class=1 AND p.crypt_type=N''SPVC'' AND p.major_id=OBJECT_ID(N''dbo.inattend_fm_v2_record_checkpoint'') AND c.name=N''inattend_flag_maint_v2_cert'' AND c.pvt_key_encryption_type=N''NA'') THROW 51226,''Checkpoint writer integrity cannot be verified.'',1;
 IF EXISTS(SELECT 1 FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id WHERE p.is_enabled=1 AND sp.target_object_id IN (
  OBJECT_ID(N''dbo.companies''),OBJECT_ID(N''dbo.inattend_company_tenants''),OBJECT_ID(N''dbo.inattend_tenants''),OBJECT_ID(N''dbo.module_flag_audit''),
  OBJECT_ID(N''dbo.tenant_module_flags''),OBJECT_ID(N''dbo.tenant_module_flags_v2''),OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),OBJECT_ID(N''dbo.module_flag_cutover_events''))) THROW 51223,''Active RLS blocks unfiltered verification.'',1;
 DECLARE @n BIGINT;
 SELECT @n=COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX,HOLDLOCK);
 IF NOT EXISTS(SELECT 1 FROM dbo.companies) OR EXISTS(SELECT 1 FROM dbo.companies c WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id AND t.status=N''Active'' WHERE m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) AND m.tenant_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(c.id))<>1)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m LEFT JOIN dbo.companies c ON m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) LEFT JOIN dbo.inattend_tenants t ON m.tenant_id COLLATE Latin1_General_100_BIN2=t.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(t.id) WHERE c.id IS NULL OR t.id IS NULL OR ISNULL(t.status,N'''') COLLATE Latin1_General_100_BIN2<>N''Active'' OR DATALENGTH(CONVERT(NVARCHAR(100),t.status))<>12)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants GROUP BY tenant_id HAVING COUNT(DISTINCT company_id)>1)
 THROW 51224,''Only complete identity mappings are supported.'',1;
 DECLARE @l NVARCHAR(MAX)=ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N''[]'');
 DECLARE @s NVARCHAR(MAX)=ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags_v2 ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N''[]'');
 IF @l COLLATE Latin1_General_100_BIN2<>@s COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@l)<>DATALENGTH(@s) THROW 51225,''Legacy and staged flags do not reconcile.'',1;
 EXEC dbo.inattend_fm_v2_record_checkpoint @checkpoint_id,@reason;
END;';
EXEC sys.sp_executesql N'CREATE PROCEDURE dbo.inattend_fm_v7_execute_cutover
 @event_id NVARCHAR(64), @checkpoint_id NVARCHAR(64), @reason NVARCHAR(500)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51200,''An active transaction is required.'',1;
 SET XACT_ABORT ON;
 BEGIN TRY
 IF TRY_CONVERT(UNIQUEIDENTIFIER,@event_id) IS NULL OR TRY_CONVERT(UNIQUEIDENTIFIER,@checkpoint_id) IS NULL OR NULLIF(LTRIM(RTRIM(@reason)),N'''') IS NULL THROW 51201,''Invalid event, checkpoint or reason.'',1;
 IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N''DATABASE'',N''VIEW DEFINITION''),0)<>1 THROW 51202,''Database metadata visibility is required.'',1;
 IF EXISTS(SELECT 1 FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id WHERE p.is_enabled=1 AND sp.target_object_id IN (
  OBJECT_ID(N''dbo.companies''),OBJECT_ID(N''dbo.inattend_company_tenants''),OBJECT_ID(N''dbo.inattend_tenants''),OBJECT_ID(N''dbo.module_flag_audit''),
  OBJECT_ID(N''dbo.tenant_module_flags''),OBJECT_ID(N''dbo.tenant_module_flags_v2''),OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),OBJECT_ID(N''dbo.module_flag_cutover_events''))) THROW 51203,''Active RLS blocks unfiltered verification.'',1;
 DECLARE @n BIGINT;
 SELECT @n=COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX,HOLDLOCK);
 IF (SELECT COUNT(*) FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N''dbo.tenant_module_flags'') AND c.name=N''tenant_id'')<>1
 OR NOT EXISTS(SELECT 1 FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id JOIN sys.columns rc ON rc.object_id=fc.referenced_object_id AND rc.column_id=fc.referenced_column_id WHERE fk.parent_object_id=OBJECT_ID(N''dbo.tenant_module_flags'') AND c.name=N''tenant_id'' AND fk.referenced_object_id=OBJECT_ID(N''dbo.companies'') AND rc.name=N''id'' AND fk.is_disabled=0 AND fk.is_not_trusted=0 AND (SELECT COUNT(*) FROM sys.foreign_key_columns x WHERE x.constraint_object_id=fk.object_id)=1)
 THROW 51204,''The trusted legacy company foreign key is required.'',1;
 DECLARE @legacy NVARCHAR(MAX),@staged NVARCHAR(MAX),@members NVARCHAR(MAX);
 SELECT @legacy=legacy_json,@staged=staged_json,@members=membership_json FROM dbo.module_flag_cutover_checkpoints WHERE id=@checkpoint_id;
 IF @legacy IS NULL OR @staged IS NULL OR @members IS NULL THROW 51205,''Checkpoint unavailable.'',1;
 IF EXISTS(SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id=@checkpoint_id AND event_type IN(N''CUTOVER'',N''ROLLBACK'')) THROW 51206,''Checkpoint already used.'',1;
 DECLARE @l NVARCHAR(MAX)=N''{"format":"lossless-flag-strings-v1","rows":''+ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N''[]'')+N''}'';
 DECLARE @s NVARCHAR(MAX)=N''{"format":"lossless-flag-strings-v1","rows":''+ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags_v2 ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N''[]'')+N''}'';
 DECLARE @m NVARCHAR(MAX)=ISNULL((SELECT m.company_id,m.tenant_id FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id WHERE t.status=N''Active'' ORDER BY m.company_id,m.tenant_id FOR JSON PATH),N''[]'');
 IF @legacy COLLATE Latin1_General_100_BIN2<>@l COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@legacy)<>DATALENGTH(@l)
 OR @staged COLLATE Latin1_General_100_BIN2<>@s COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@staged)<>DATALENGTH(@s)
 OR @members COLLATE Latin1_General_100_BIN2<>@m COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@members)<>DATALENGTH(@m)
 OR @l COLLATE Latin1_General_100_BIN2<>@s COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@l)<>DATALENGTH(@s)
 THROW 51207,''Checkpoint or staged data changed or does not reconcile.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.companies) OR EXISTS(SELECT 1 FROM dbo.companies c WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id AND t.status=N''Active'' WHERE m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) AND m.tenant_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(c.id))<>1)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m LEFT JOIN dbo.companies c ON m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) LEFT JOIN dbo.inattend_tenants t ON m.tenant_id COLLATE Latin1_General_100_BIN2=t.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(t.id) WHERE c.id IS NULL OR t.id IS NULL OR ISNULL(t.status,N'''') COLLATE Latin1_General_100_BIN2<>N''Active'' OR DATALENGTH(CONVERT(NVARCHAR(100),t.status))<>12)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants GROUP BY tenant_id HAVING COUNT(DISTINCT company_id)>1)
 THROW 51208,''Only complete identity mappings are supported.'',1;
 DECLARE @fk SYSNAME=(SELECT fk.name FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N''dbo.tenant_module_flags'') AND c.name=N''tenant_id'');
 DECLARE @ddl NVARCHAR(MAX)=N''ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT ''+QUOTENAME(@fk)+N''; ALTER TABLE dbo.tenant_module_flags WITH CHECK ADD CONSTRAINT fk_tmf_tenant FOREIGN KEY (tenant_id) REFERENCES dbo.inattend_tenants(id);'';
 EXEC sys.sp_executesql @ddl;
 INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at)
 VALUES(@event_id,@checkpoint_id,N''CUTOVER'',LEFT(ORIGINAL_LOGIN(),64),@reason,N''{}'',CONVERT(NVARCHAR(33),SYSUTCDATETIME(),127)+N''Z'');
 SELECT @checkpoint_id AS checkpoint_id;
 END TRY
 BEGIN CATCH
  IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
  THROW;
 END CATCH;
END;';
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(64),CRYPT_GEN_RANDOM(32),2),@sql NVARCHAR(MAX);
SET @sql=N'CREATE CERTIFICATE inattend_flag_cutover_v7_cert ENCRYPTION BY PASSWORD = '+QUOTENAME(@pw,N'''')+N' WITH SUBJECT = N''InAttend staged flag cutover signer'';'; EXEC sys.sp_executesql @sql;
CREATE USER inattend_flag_cutover_v7_signer FROM CERTIFICATE inattend_flag_cutover_v7_cert; REVOKE CONNECT FROM inattend_flag_cutover_v7_signer;
GRANT VIEW DEFINITION TO inattend_flag_cutover_v7_signer; GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.module_flag_audit TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_cutover_v7_signer;
GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_cutover_v7_signer;
GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_cutover_v7_signer;
GRANT ALTER ON OBJECT::dbo.tenant_module_flags TO inattend_flag_cutover_v7_signer;
GRANT REFERENCES ON OBJECT::dbo.inattend_tenants TO inattend_flag_cutover_v7_signer;
GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v2_record_checkpoint TO inattend_flag_cutover_v7_signer;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v7_record_checkpoint BY CERTIFICATE inattend_flag_cutover_v7_cert WITH PASSWORD = '+QUOTENAME(@pw,N'''')+N';'; EXEC sys.sp_executesql @sql;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v7_execute_cutover BY CERTIFICATE inattend_flag_cutover_v7_cert WITH PASSWORD = '+QUOTENAME(@pw,N'''')+N';'; EXEC sys.sp_executesql @sql;
ALTER CERTIFICATE inattend_flag_cutover_v7_cert REMOVE PRIVATE KEY;
DENY EXECUTE ON OBJECT::dbo.inattend_fm_v2_record_checkpoint TO public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v7_record_checkpoint FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v7_execute_cutover FROM public;
