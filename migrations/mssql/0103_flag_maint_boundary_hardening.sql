-- Additive migration 0103: server-authoritative SPVC-signed module-flags maintenance boundary.
-- Denies direct execution of the 3 unsafe caller-supplied 0102 write procedures to public.
-- All 0103 write procedures derive actor attribution from ORIGINAL_LOGIN(), acquire TABLOCKX/HOLDLOCK
-- inside SQL Server, enforce single-company tenants and active-RLS checks, and never trust caller JSON.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_fm_insert_staged_flag', N'P') IS NOT NULL
  DENY EXECUTE ON OBJECT::dbo.inattend_fm_insert_staged_flag TO public;
IF OBJECT_ID(N'dbo.inattend_fm_insert_checkpoint', N'P') IS NOT NULL
  DENY EXECUTE ON OBJECT::dbo.inattend_fm_insert_checkpoint TO public;
IF OBJECT_ID(N'dbo.inattend_fm_insert_cutover_event', N'P') IS NOT NULL
  DENY EXECUTE ON OBJECT::dbo.inattend_fm_insert_cutover_event TO public;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v2_backfill_copy', N'P') IS NULL
BEGIN
  DECLARE @b1 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_v2_backfill_copy
  @reason NVARCHAR(64)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51032, ''Active transaction required for module-flags maintenance.'', 1;
  IF NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL THROW 51033, ''A non-empty reason (<=64 chars) is required.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51030, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.companies''), OBJECT_ID(N''dbo.inattend_company_tenants''),
      OBJECT_ID(N''dbo.inattend_tenants''), OBJECT_ID(N''dbo.module_flag_audit''),
      OBJECT_ID(N''dbo.tenant_module_flags''), OBJECT_ID(N''dbo.tenant_module_flags_v2'')
    )
  ) THROW 51031, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;

  DECLARE @n BIGINT;
  SELECT @n = COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX, HOLDLOCK);

  IF NOT EXISTS (SELECT 1 FROM dbo.companies)
    THROW 51033, ''An empty company inventory cannot establish backfill readiness.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.companies c
    WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m
           INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
           WHERE m.company_id = c.id AND t.status = N''Active'') <> 1
  ) THROW 51033, ''Every company must have exactly one active approved tenant mapping before backfill.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.inattend_company_tenants m
    INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
    WHERE t.status = N''Active''
    GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id) > 1
  ) THROW 51033, ''A multi-company tenant requires explicit module flag reconciliation.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags f
    WHERE NOT EXISTS (
      SELECT 1 FROM dbo.inattend_company_tenants m
      INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
      WHERE m.company_id = f.tenant_id AND t.status = N''Active''
    ) OR (f.company_id IS NOT NULL AND f.company_id <> f.tenant_id)
      OR f.is_entitled NOT IN (0, 1) OR f.is_enabled NOT IN (0, 1) OR ISNULL(f.row_version, 0) < 1
  ) THROW 51033, ''Legacy flags failed mapping or value validation.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 v
    LEFT JOIN dbo.tenant_module_flags f ON f.id = v.id
    LEFT JOIN dbo.inattend_company_tenants m ON m.company_id = f.tenant_id
    WHERE f.id IS NULL OR v.tenant_id <> m.tenant_id
      OR ISNULL(v.company_id, N'''') <> ISNULL(f.company_id, N'''')
      OR v.module_key <> f.module_key
      OR v.is_entitled <> f.is_entitled OR v.is_enabled <> f.is_enabled
      OR v.row_version <> f.row_version
  ) THROW 51033, ''Staged flags differ from the legacy source; backfill is blocked.'', 1;

  DECLARE @actor NVARCHAR(64) = LEFT(ORIGINAL_LOGIN(), 64);
  DECLARE @now NVARCHAR(40) = CONVERT(NVARCHAR(33), SYSUTCDATETIME(), 127) + N''Z'';
  DECLARE @source_rows INT = (SELECT COUNT(*) FROM dbo.tenant_module_flags);
  DECLARE @already INT = (SELECT COUNT(*) FROM dbo.tenant_module_flags_v2);

  INSERT INTO dbo.tenant_module_flags_v2
    (id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at)
  SELECT f.id, m.tenant_id, f.company_id, f.module_key, f.is_entitled, f.is_enabled,
         f.mode_code, CONVERT(NVARCHAR(10), f.effective_from, 23), f.disabled_reason,
         f.row_version, f.updated_by, f.updated_at
  FROM dbo.tenant_module_flags f
  INNER JOIN dbo.inattend_company_tenants m ON m.company_id = f.tenant_id
  INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id AND t.status = N''Active''
  WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v WHERE v.id = f.id);
  DECLARE @copied INT = @@ROWCOUNT;

  IF @copied > 0
  BEGIN
    INSERT INTO dbo.audit_events (id, company_id, actor_id, action, target_id, occurred_at)
    SELECT CONVERT(NVARCHAR(64), NEWID()), f.tenant_id, @actor, N''module_flags.network_backfill'', @reason, @now
    FROM (SELECT DISTINCT tenant_id FROM dbo.tenant_module_flags) f;
  END;

  SELECT @source_rows AS source_rows, @already AS already_copied, @copied AS applied;
END;';
  EXEC sp_executesql @b1;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v2_record_checkpoint', N'P') IS NULL
BEGIN
  DECLARE @b2 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_v2_record_checkpoint
  @checkpoint_id NVARCHAR(64),
  @reason NVARCHAR(500)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51032, ''Active transaction required for module-flags maintenance.'', 1;
  IF TRY_CONVERT(UNIQUEIDENTIFIER, @checkpoint_id) IS NULL OR NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL
    THROW 51033, ''Valid UUID checkpoint_id and non-empty reason are required.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51030, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.companies''), OBJECT_ID(N''dbo.inattend_company_tenants''),
      OBJECT_ID(N''dbo.inattend_tenants''), OBJECT_ID(N''dbo.module_flag_audit''),
      OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''), OBJECT_ID(N''dbo.module_flag_cutover_events''),
      OBJECT_ID(N''dbo.tenant_module_flags''), OBJECT_ID(N''dbo.tenant_module_flags_v2'')
    )
  ) THROW 51031, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;

  DECLARE @n BIGINT;
  SELECT @n = COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX, HOLDLOCK);

  IF NOT EXISTS (SELECT 1 FROM dbo.companies)
    THROW 51033, ''An empty company inventory cannot create a checkpoint.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.companies c
    WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m
           INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
           WHERE m.company_id = c.id AND t.status = N''Active'') <> 1
  ) THROW 51033, ''Every company must have exactly one active approved tenant mapping.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.inattend_company_tenants m
    INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
    WHERE t.status = N''Active''
    GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id) > 1
  ) THROW 51033, ''A multi-company tenant requires explicit module flag reconciliation.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags f
    WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v WHERE v.id = f.id)
  ) OR EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 v
    WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags f WHERE f.id = v.id)
  ) THROW 51033, ''Complete the staged backfill before creating a checkpoint.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 WHERE LEN(id) < 1 OR LEN(id) > 64
  ) THROW 51033, ''Flag ID cannot be represented safely in the legacy schema.'', 1;

  DECLARE @legacy_rows NVARCHAR(MAX) = ISNULL((
    SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code,
           CONVERT(NVARCHAR(10), effective_from, 23) AS effective_from,
           disabled_reason, row_version, updated_by, updated_at
    FROM dbo.tenant_module_flags ORDER BY id
    FOR JSON PATH, INCLUDE_NULL_VALUES
  ), N''[]'');
  DECLARE @staged_rows NVARCHAR(MAX) = ISNULL((
    SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code,
           CONVERT(NVARCHAR(10), effective_from, 23) AS effective_from,
           disabled_reason, row_version, updated_by, updated_at
    FROM dbo.tenant_module_flags_v2 ORDER BY id
    FOR JSON PATH, INCLUDE_NULL_VALUES
  ), N''[]'');
  DECLARE @member_rows NVARCHAR(MAX) = ISNULL((
    SELECT m.company_id, m.tenant_id
    FROM dbo.inattend_company_tenants m
    INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
    WHERE t.status = N''Active'' ORDER BY m.company_id, m.tenant_id
    FOR JSON PATH
  ), N''[]'');

  DECLARE @actor NVARCHAR(64) = LEFT(ORIGINAL_LOGIN(), 64);
  DECLARE @now NVARCHAR(40) = CONVERT(NVARCHAR(33), SYSUTCDATETIME(), 127) + N''Z'';
  INSERT INTO dbo.module_flag_cutover_checkpoints
    (id, actor_id, reason, legacy_json, staged_json, membership_json, created_at)
  VALUES
    (@checkpoint_id, @actor, @reason,
     N''{"format":"lossless-flag-strings-v1","rows":'' + @legacy_rows + N''}'',
     N''{"format":"lossless-flag-strings-v1","rows":'' + @staged_rows + N''}'',
     @member_rows, @now);

  SELECT @checkpoint_id AS checkpoint_id,
         (SELECT COUNT(*) FROM dbo.tenant_module_flags) AS flags,
         (SELECT COUNT(*) FROM dbo.inattend_company_tenants) AS companies;
END;';
  EXEC sp_executesql @b2;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v2_execute_rollback', N'P') IS NULL
BEGIN
  DECLARE @b3 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_v2_execute_rollback
  @event_id NVARCHAR(64),
  @checkpoint_id NVARCHAR(64),
  @reason NVARCHAR(500)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51032, ''Active transaction required for module-flags maintenance.'', 1;
  IF TRY_CONVERT(UNIQUEIDENTIFIER, @event_id) IS NULL OR TRY_CONVERT(UNIQUEIDENTIFIER, @checkpoint_id) IS NULL
     OR NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL
    THROW 51033, ''Valid UUID event_id, checkpoint_id, and non-empty reason are required.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51030, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.companies''), OBJECT_ID(N''dbo.inattend_company_tenants''),
      OBJECT_ID(N''dbo.inattend_tenants''), OBJECT_ID(N''dbo.module_flag_audit''),
      OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''), OBJECT_ID(N''dbo.module_flag_cutover_events''),
      OBJECT_ID(N''dbo.tenant_module_flags''), OBJECT_ID(N''dbo.tenant_module_flags_v2'')
    )
  ) THROW 51031, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;

  DECLARE @n BIGINT;
  SELECT @n = COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX, HOLDLOCK);

  IF NOT EXISTS (SELECT 1 FROM dbo.module_flag_cutover_checkpoints WHERE id = @checkpoint_id)
    THROW 51034, ''Flag checkpoint not found.'', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N''CUTOVER'')
    THROW 51035, ''A recorded cutover event is required before network rollback.'', 1;
  IF EXISTS (SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N''ROLLBACK'')
    THROW 51036, ''This checkpoint has already been rolled back.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.inattend_company_tenants m
    INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
    WHERE t.status = N''Active''
    GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id) > 1
  ) THROW 51033, ''A multi-company tenant requires explicit module flag reconciliation.'', 1;

  DECLARE @actor NVARCHAR(64) = LEFT(ORIGINAL_LOGIN(), 64);
  DECLARE @now NVARCHAR(40) = CONVERT(NVARCHAR(33), SYSUTCDATETIME(), 127) + N''Z'';

  -- Restore modified rows from staged v2 into legacy atomically.
  DECLARE @updated INT = 0, @inserted INT = 0;
  INSERT INTO dbo.module_flag_audit
    (id, tenant_id, company_id, actor_person_id, actor_name, actor_role, before_json, after_json, reason, created_at)
  SELECT CONVERT(NVARCHAR(64), NEWID()), m.company_id, v.company_id, @actor, @actor, N''maintenance_operator'',
         (SELECT f.id, f.tenant_id, f.company_id, f.module_key, f.is_entitled, f.is_enabled,
                 f.mode_code, CONVERT(NVARCHAR(10), f.effective_from, 23) AS effective_from,
                 f.disabled_reason, f.row_version, f.updated_by, f.updated_at FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
         (SELECT v.id, m.company_id AS tenant_id, v.company_id, v.module_key, v.is_entitled, v.is_enabled,
                 v.mode_code, CONVERT(NVARCHAR(10), v.effective_from, 23) AS effective_from,
                 v.disabled_reason, v.row_version, v.updated_by, v.updated_at FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
         @reason, @now
  FROM dbo.tenant_module_flags_v2 v
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id = v.tenant_id
  LEFT JOIN dbo.tenant_module_flags f ON f.id = v.id
  WHERE f.id IS NULL OR f.is_entitled <> v.is_entitled OR f.is_enabled <> v.is_enabled
     OR ISNULL(f.mode_code, N'''') <> ISNULL(v.mode_code, N'''')
     OR ISNULL(CONVERT(NVARCHAR(10), f.effective_from, 23), N'''') <> ISNULL(CONVERT(NVARCHAR(10), v.effective_from, 23), N'''')
     OR ISNULL(f.disabled_reason, N'''') <> ISNULL(v.disabled_reason, N'''')
     OR f.row_version <> v.row_version;

  UPDATE f
  SET f.tenant_id = m.company_id, f.company_id = v.company_id, f.module_key = v.module_key,
      f.is_entitled = v.is_entitled, f.is_enabled = v.is_enabled, f.mode_code = v.mode_code,
      f.effective_from = v.effective_from, f.disabled_reason = v.disabled_reason,
      f.row_version = v.row_version, f.updated_by = v.updated_by, f.updated_at = v.updated_at
  FROM dbo.tenant_module_flags f
  INNER JOIN dbo.tenant_module_flags_v2 v ON v.id = f.id
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id = v.tenant_id
  WHERE f.is_entitled <> v.is_entitled OR f.is_enabled <> v.is_enabled
     OR ISNULL(f.mode_code, N'''') <> ISNULL(v.mode_code, N'''')
     OR ISNULL(CONVERT(NVARCHAR(10), f.effective_from, 23), N'''') <> ISNULL(CONVERT(NVARCHAR(10), v.effective_from, 23), N'''')
     OR ISNULL(f.disabled_reason, N'''') <> ISNULL(v.disabled_reason, N'''')
     OR f.row_version <> v.row_version;
  SET @updated = @@ROWCOUNT;

  INSERT INTO dbo.tenant_module_flags
    (id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at)
  SELECT v.id, m.company_id, v.company_id, v.module_key, v.is_entitled, v.is_enabled,
         v.mode_code, v.effective_from, v.disabled_reason, v.row_version, v.updated_by, v.updated_at
  FROM dbo.tenant_module_flags_v2 v
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id = v.tenant_id
  WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags f WHERE f.id = v.id);
  SET @inserted = @@ROWCOUNT;

  DECLARE @restored INT = @updated + @inserted;
  INSERT INTO dbo.module_flag_cutover_events
    (id, checkpoint_id, event_type, actor_id, reason, details_json, created_at)
  VALUES
    (@event_id, @checkpoint_id, N''ROLLBACK'', @actor, @reason,
     N''{"flagsRestored":'' + CAST(@restored AS NVARCHAR(16)) + N''}'', @now);

  SELECT @checkpoint_id AS checkpoint_id, @restored AS flags_restored;
END;';
  EXEC sp_executesql @b3;
END;
GO
IF CERT_ID(N'inattend_flag_maint_v2_cert') IS NULL
BEGIN
  DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(64), CRYPT_GEN_RANDOM(32), 2);
  DECLARE @createCert NVARCHAR(MAX) =
    N'CREATE CERTIFICATE inattend_flag_maint_v2_cert ENCRYPTION BY PASSWORD = ' + QUOTENAME(@pw, N'''') +
    N' WITH SUBJECT = N''InAttend flag maintenance v2 signer'';';
  EXEC sp_executesql @createCert;
  IF DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v2_signer') IS NULL
    CREATE USER inattend_flag_maint_v2_signer FROM CERTIFICATE inattend_flag_maint_v2_cert;
  REVOKE CONNECT FROM inattend_flag_maint_v2_signer;
  GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_v2_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v2_signer;
  GRANT INSERT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_v2_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_v2_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v2_signer;
  GRANT INSERT ON OBJECT::dbo.audit_events TO inattend_flag_maint_v2_signer;
  GRANT INSERT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v2_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v2_signer;
  GRANT UPDATE ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v2_signer;
  DECLARE @qpw NVARCHAR(132) = QUOTENAME(@pw, N'''');
  DECLARE @signSql NVARCHAR(MAX) =
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v2_backfill_copy BY CERTIFICATE inattend_flag_maint_v2_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v2_record_checkpoint BY CERTIFICATE inattend_flag_maint_v2_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v2_execute_rollback BY CERTIFICATE inattend_flag_maint_v2_cert WITH PASSWORD = ' + @qpw + N';';
  EXEC sp_executesql @signSql;
  ALTER CERTIFICATE inattend_flag_maint_v2_cert REMOVE PRIVATE KEY;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v2_backfill_copy FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v2_record_checkpoint FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v2_execute_rollback FROM public;
GO
