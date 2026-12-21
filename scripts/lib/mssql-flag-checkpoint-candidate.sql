-- Disposable-fixture candidate; never an application entry point.
CREATE PROCEDURE dbo.inattend_fixture_flag_checkpoint @checkpoint_id NVARCHAR(64),@reason NVARCHAR(500)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51220,'An active transaction is required.',1;
 IF TRY_CONVERT(UNIQUEIDENTIFIER,@checkpoint_id) IS NULL OR NULLIF(LTRIM(RTRIM(@reason)),N'') IS NULL THROW 51221,'Invalid checkpoint or reason.',1;
 IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 THROW 51222,'Database metadata visibility is required.',1;
 IF ISNULL(LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v2_record_checkpoint'))),2)),N'')<>N'03eba0aa96f2db7b3232476566e2b30cdc4d6ade3fa2f5f9741e54c8eef8a0c4' OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.class=1 AND p.crypt_type=N'SPVC' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v2_record_checkpoint') AND c.name=N'inattend_flag_maint_v2_cert' AND c.pvt_key_encryption_type=N'NA') THROW 51226,'Checkpoint writer integrity cannot be verified.',1;
 IF EXISTS(SELECT 1 FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id WHERE p.is_enabled=1 AND sp.target_object_id IN (
  OBJECT_ID(N'dbo.companies'),OBJECT_ID(N'dbo.inattend_company_tenants'),OBJECT_ID(N'dbo.inattend_tenants'),OBJECT_ID(N'dbo.module_flag_audit'),
  OBJECT_ID(N'dbo.tenant_module_flags'),OBJECT_ID(N'dbo.tenant_module_flags_v2'),OBJECT_ID(N'dbo.module_flag_cutover_checkpoints'),OBJECT_ID(N'dbo.module_flag_cutover_events'))) THROW 51223,'Active RLS blocks unfiltered verification.',1;
 DECLARE @n BIGINT;
 SELECT @n=COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX,HOLDLOCK);
 IF NOT EXISTS(SELECT 1 FROM dbo.companies) OR EXISTS(SELECT 1 FROM dbo.companies c WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id AND t.status=N'Active' WHERE m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) AND m.tenant_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(c.id))<>1)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m LEFT JOIN dbo.companies c ON m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) LEFT JOIN dbo.inattend_tenants t ON m.tenant_id COLLATE Latin1_General_100_BIN2=t.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(t.id) WHERE c.id IS NULL OR t.id IS NULL OR ISNULL(t.status,N'') COLLATE Latin1_General_100_BIN2<>N'Active' OR DATALENGTH(CONVERT(NVARCHAR(100),t.status))<>12)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants GROUP BY tenant_id HAVING COUNT(DISTINCT company_id)>1)
 THROW 51224,'Only complete identity mappings are supported.',1;
 DECLARE @l NVARCHAR(MAX)=ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N'[]');
 DECLARE @s NVARCHAR(MAX)=ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags_v2 ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N'[]');
 IF @l COLLATE Latin1_General_100_BIN2<>@s COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@l)<>DATALENGTH(@s) THROW 51225,'Legacy and staged flags do not reconcile.',1;
 EXEC dbo.inattend_fm_v2_record_checkpoint @checkpoint_id,@reason;
END;
