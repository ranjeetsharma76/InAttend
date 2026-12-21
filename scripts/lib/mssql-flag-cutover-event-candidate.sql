-- Disposable-fixture candidate only. It grants no production authority.
CREATE PROCEDURE dbo.inattend_fixture_record_flag_cutover
 @event_id NVARCHAR(64), @checkpoint_id NVARCHAR(64), @reason NVARCHAR(500)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51200,'An active transaction is required.',1;
 SET XACT_ABORT ON;
 BEGIN TRY
 IF TRY_CONVERT(UNIQUEIDENTIFIER,@event_id) IS NULL OR TRY_CONVERT(UNIQUEIDENTIFIER,@checkpoint_id) IS NULL OR NULLIF(LTRIM(RTRIM(@reason)),N'') IS NULL THROW 51201,'Invalid event, checkpoint or reason.',1;
 IF ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1 THROW 51202,'Database metadata visibility is required.',1;
 IF EXISTS(SELECT 1 FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id WHERE p.is_enabled=1 AND sp.target_object_id IN (
  OBJECT_ID(N'dbo.companies'),OBJECT_ID(N'dbo.inattend_company_tenants'),OBJECT_ID(N'dbo.inattend_tenants'),OBJECT_ID(N'dbo.module_flag_audit'),
  OBJECT_ID(N'dbo.tenant_module_flags'),OBJECT_ID(N'dbo.tenant_module_flags_v2'),OBJECT_ID(N'dbo.module_flag_cutover_checkpoints'),OBJECT_ID(N'dbo.module_flag_cutover_events'))) THROW 51203,'Active RLS blocks unfiltered verification.',1;
 DECLARE @n BIGINT;
 SELECT @n=COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX,HOLDLOCK);
 SELECT @n=COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX,HOLDLOCK);
 IF (SELECT COUNT(*) FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id')<>1
 OR NOT EXISTS(SELECT 1 FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id JOIN sys.columns rc ON rc.object_id=fc.referenced_object_id AND rc.column_id=fc.referenced_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id' AND fk.referenced_object_id=OBJECT_ID(N'dbo.companies') AND rc.name=N'id' AND fk.is_disabled=0 AND fk.is_not_trusted=0 AND (SELECT COUNT(*) FROM sys.foreign_key_columns x WHERE x.constraint_object_id=fk.object_id)=1)
 THROW 51204,'The trusted legacy company foreign key is required.',1;
 DECLARE @legacy NVARCHAR(MAX),@staged NVARCHAR(MAX),@members NVARCHAR(MAX);
 SELECT @legacy=legacy_json,@staged=staged_json,@members=membership_json FROM dbo.module_flag_cutover_checkpoints WHERE id=@checkpoint_id;
 IF @legacy IS NULL OR @staged IS NULL OR @members IS NULL THROW 51205,'Checkpoint unavailable.',1;
 IF EXISTS(SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id=@checkpoint_id AND event_type IN(N'CUTOVER',N'ROLLBACK')) THROW 51206,'Checkpoint already used.',1;
 DECLARE @l NVARCHAR(MAX)=N'{"format":"lossless-flag-strings-v1","rows":'+ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N'[]')+N'}';
 DECLARE @s NVARCHAR(MAX)=N'{"format":"lossless-flag-strings-v1","rows":'+ISNULL((SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,CONVERT(NVARCHAR(10),effective_from,23) AS effective_from,disabled_reason,row_version,updated_by,updated_at FROM dbo.tenant_module_flags_v2 ORDER BY id FOR JSON PATH,INCLUDE_NULL_VALUES),N'[]')+N'}';
 DECLARE @m NVARCHAR(MAX)=ISNULL((SELECT m.company_id,m.tenant_id FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id WHERE t.status=N'Active' ORDER BY m.company_id,m.tenant_id FOR JSON PATH),N'[]');
 IF @legacy COLLATE Latin1_General_100_BIN2<>@l COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@legacy)<>DATALENGTH(@l)
 OR @staged COLLATE Latin1_General_100_BIN2<>@s COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@staged)<>DATALENGTH(@s)
 OR @members COLLATE Latin1_General_100_BIN2<>@m COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@members)<>DATALENGTH(@m)
 OR @l COLLATE Latin1_General_100_BIN2<>@s COLLATE Latin1_General_100_BIN2 OR DATALENGTH(@l)<>DATALENGTH(@s)
 THROW 51207,'Checkpoint or staged data changed or does not reconcile.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.companies) OR EXISTS(SELECT 1 FROM dbo.companies c WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id AND t.status=N'Active' WHERE m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) AND m.tenant_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(c.id))<>1)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m LEFT JOIN dbo.companies c ON m.company_id COLLATE Latin1_General_100_BIN2=c.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.company_id)=DATALENGTH(c.id) LEFT JOIN dbo.inattend_tenants t ON m.tenant_id COLLATE Latin1_General_100_BIN2=t.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id)=DATALENGTH(t.id) WHERE c.id IS NULL OR t.id IS NULL OR ISNULL(t.status,N'') COLLATE Latin1_General_100_BIN2<>N'Active' OR DATALENGTH(CONVERT(NVARCHAR(100),t.status))<>12)
 OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants GROUP BY tenant_id HAVING COUNT(DISTINCT company_id)>1)
 THROW 51208,'Only complete identity mappings are supported.',1;
 DECLARE @fk SYSNAME=(SELECT fk.name FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id');
 DECLARE @ddl NVARCHAR(MAX)=N'ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT '+QUOTENAME(@fk)+N'; ALTER TABLE dbo.tenant_module_flags WITH CHECK ADD CONSTRAINT fk_tmf_tenant FOREIGN KEY (tenant_id) REFERENCES dbo.inattend_tenants(id);';
 EXEC sys.sp_executesql @ddl;
 INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at)
 VALUES(@event_id,@checkpoint_id,N'CUTOVER',LEFT(ORIGINAL_LOGIN(),64),@reason,N'{}',CONVERT(NVARCHAR(33),SYSUTCDATETIME(),127)+N'Z');
 SELECT @checkpoint_id AS checkpoint_id;
 END TRY
 BEGIN CATCH
  IF XACT_STATE()<>0 ROLLBACK TRANSACTION;
  THROW;
 END CATCH;
END;
