-- Additive migration 0104: full server-side checkpoint-snapshot validation for SQL Server rollback.
-- Denies direct execution of superseded dbo.inattend_fm_v2_execute_rollback to public.
-- Uses OPENJSON + binary collation (Latin1_General_100_BIN2) + symmetric EXCEPT checks before ANY write.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v2_execute_rollback', N'P') IS NOT NULL
  DENY EXECUTE ON OBJECT::dbo.inattend_fm_v2_execute_rollback TO public;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback', N'P') IS NULL
BEGIN
  DECLARE @s NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_v3_execute_rollback
  @event_id NVARCHAR(64),
  @checkpoint_id NVARCHAR(64),
  @reason NVARCHAR(500)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51042, ''Active transaction required for module-flags rollback.'', 1;
  IF TRY_CONVERT(UNIQUEIDENTIFIER, @event_id) IS NULL OR TRY_CONVERT(UNIQUEIDENTIFIER, @checkpoint_id) IS NULL
     OR NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL
    THROW 51043, ''Valid UUID event_id, checkpoint_id, and non-empty reason are required.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51040, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.companies''), OBJECT_ID(N''dbo.inattend_company_tenants''),
      OBJECT_ID(N''dbo.inattend_tenants''), OBJECT_ID(N''dbo.module_flag_audit''),
      OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''), OBJECT_ID(N''dbo.module_flag_cutover_events''),
      OBJECT_ID(N''dbo.tenant_module_flags''), OBJECT_ID(N''dbo.tenant_module_flags_v2'')
    )
  ) THROW 51041, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;

  DECLARE @n BIGINT;
  SELECT @n = COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX, HOLDLOCK);
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX, HOLDLOCK);

  DECLARE @legacy_json NVARCHAR(MAX), @staged_json NVARCHAR(MAX), @membership_json NVARCHAR(MAX);
  SELECT @legacy_json = legacy_json, @staged_json = staged_json, @membership_json = membership_json
  FROM dbo.module_flag_cutover_checkpoints WHERE id = @checkpoint_id;
  IF @legacy_json IS NULL OR @staged_json IS NULL OR @membership_json IS NULL
    THROW 51044, ''Flag checkpoint not found.'', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N''CUTOVER'')
    THROW 51045, ''A recorded cutover event is required before network rollback.'', 1;
  IF EXISTS (SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N''ROLLBACK'')
    THROW 51046, ''This checkpoint has already been rolled back.'', 1;

  IF ISJSON(@legacy_json) <> 1 OR ISJSON(@staged_json) <> 1 OR ISJSON(@membership_json) <> 1
     OR ISNULL(JSON_VALUE(@legacy_json, N''$.format''), N'''') <> N''lossless-flag-strings-v1''
     OR ISNULL(JSON_VALUE(@staged_json, N''$.format''), N'''') <> N''lossless-flag-strings-v1''
     OR JSON_QUERY(@legacy_json, N''$.rows'') IS NULL
     OR JSON_QUERY(@staged_json, N''$.rows'') IS NULL
    THROW 51047, ''Legacy or unknown checkpoint snapshot format; rollback is blocked.'', 1;

  -- Company inventory & single-company tenant guard
  IF NOT EXISTS (SELECT 1 FROM dbo.companies)
    THROW 51043, ''An empty company inventory cannot be rolled back.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.companies c
    WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m
           INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
           WHERE m.company_id = c.id AND t.status = N''Active'') <> 1
  ) THROW 51043, ''Every company must have exactly one active approved tenant mapping.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.inattend_company_tenants m
    INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
    WHERE t.status = N''Active''
    GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id) > 1
  ) THROW 51043, ''A multi-company tenant requires explicit module flag reconciliation.'', 1;

  -- Parse snapshots into table variables
  DECLARE @priorLegacy TABLE (
    id NVARCHAR(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    tenant_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    company_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    module_key NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    is_entitled INT NOT NULL,
    is_enabled INT NOT NULL,
    mode_code NVARCHAR(32) COLLATE Latin1_General_100_BIN2 NULL,
    effective_from NVARCHAR(10) COLLATE Latin1_General_100_BIN2 NULL,
    disabled_reason NVARCHAR(MAX) COLLATE Latin1_General_100_BIN2 NULL,
    row_version INT NOT NULL,
    updated_by NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    updated_at NVARCHAR(40) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @priorLegacy
  SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at
  FROM OPENJSON(@legacy_json, N''$.rows'') WITH (
    id NVARCHAR(128) N''$.id'', tenant_id NVARCHAR(64) N''$.tenant_id'', company_id NVARCHAR(64) N''$.company_id'',
    module_key NVARCHAR(64) N''$.module_key'', is_entitled INT N''$.is_entitled'', is_enabled INT N''$.is_enabled'',
    mode_code NVARCHAR(32) N''$.mode_code'', effective_from NVARCHAR(10) N''$.effective_from'',
    disabled_reason NVARCHAR(MAX) N''$.disabled_reason'', row_version INT N''$.row_version'',
    updated_by NVARCHAR(64) N''$.updated_by'', updated_at NVARCHAR(40) N''$.updated_at''
  );

  DECLARE @priorStaged TABLE (
    id NVARCHAR(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    tenant_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    company_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    module_key NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    is_entitled INT NOT NULL,
    is_enabled INT NOT NULL,
    mode_code NVARCHAR(32) COLLATE Latin1_General_100_BIN2 NULL,
    effective_from NVARCHAR(10) COLLATE Latin1_General_100_BIN2 NULL,
    disabled_reason NVARCHAR(MAX) COLLATE Latin1_General_100_BIN2 NULL,
    row_version INT NOT NULL,
    updated_by NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    updated_at NVARCHAR(40) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @priorStaged
  SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at
  FROM OPENJSON(@staged_json, N''$.rows'') WITH (
    id NVARCHAR(128) N''$.id'', tenant_id NVARCHAR(64) N''$.tenant_id'', company_id NVARCHAR(64) N''$.company_id'',
    module_key NVARCHAR(64) N''$.module_key'', is_entitled INT N''$.is_entitled'', is_enabled INT N''$.is_enabled'',
    mode_code NVARCHAR(32) N''$.mode_code'', effective_from NVARCHAR(10) N''$.effective_from'',
    disabled_reason NVARCHAR(MAX) N''$.disabled_reason'', row_version INT N''$.row_version'',
    updated_by NVARCHAR(64) N''$.updated_by'', updated_at NVARCHAR(40) N''$.updated_at''
  );

  DECLARE @priorMember TABLE (
    company_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    tenant_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @priorMember
  SELECT company_id, tenant_id FROM OPENJSON(@membership_json) WITH (
    company_id NVARCHAR(64) N''$.company_id'', tenant_id NVARCHAR(64) N''$.tenant_id''
  );

  -- 1. Reject duplicate IDs in snapshots
  IF EXISTS (SELECT 1 FROM @priorLegacy GROUP BY id HAVING COUNT(*) > 1)
     OR EXISTS (SELECT 1 FROM @priorStaged GROUP BY id HAVING COUNT(*) > 1)
     OR EXISTS (SELECT 1 FROM @priorMember GROUP BY company_id HAVING COUNT(*) > 1)
    THROW 51047, ''Duplicate identity in checkpoint snapshot; rollback is blocked.'', 1;

  -- 2. Current active memberships MUST match checkpoint membership_json EXACTLY
  IF EXISTS (
    SELECT m.company_id COLLATE Latin1_General_100_BIN2, m.tenant_id COLLATE Latin1_General_100_BIN2
    FROM dbo.inattend_company_tenants m INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id WHERE t.status = N''Active''
    EXCEPT SELECT company_id, tenant_id FROM @priorMember
  ) OR EXISTS (
    SELECT company_id, tenant_id FROM @priorMember
    EXCEPT SELECT m.company_id COLLATE Latin1_General_100_BIN2, m.tenant_id COLLATE Latin1_General_100_BIN2
    FROM dbo.inattend_company_tenants m INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id WHERE t.status = N''Active''
  ) THROW 51048, ''Company or tenant membership changed since the checkpoint.'', 1;

  -- 3. Current legacy rows MUST match checkpoint legacy_json EXACTLY (all 12 columns, binary collation)
  IF (SELECT COUNT(*) FROM dbo.tenant_module_flags) <> (SELECT COUNT(*) FROM @priorLegacy)
     OR EXISTS (
       SELECT f.id COLLATE Latin1_General_100_BIN2, f.tenant_id COLLATE Latin1_General_100_BIN2,
              f.company_id COLLATE Latin1_General_100_BIN2, f.module_key COLLATE Latin1_General_100_BIN2,
              f.is_entitled, f.is_enabled, f.mode_code COLLATE Latin1_General_100_BIN2,
              CONVERT(NVARCHAR(10), f.effective_from, 23) COLLATE Latin1_General_100_BIN2,
              f.disabled_reason COLLATE Latin1_General_100_BIN2, f.row_version,
              f.updated_by COLLATE Latin1_General_100_BIN2, f.updated_at COLLATE Latin1_General_100_BIN2
       FROM dbo.tenant_module_flags f
       EXCEPT SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at FROM @priorLegacy
     ) OR EXISTS (
       SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at FROM @priorLegacy
       EXCEPT SELECT f.id COLLATE Latin1_General_100_BIN2, f.tenant_id COLLATE Latin1_General_100_BIN2,
                     f.company_id COLLATE Latin1_General_100_BIN2, f.module_key COLLATE Latin1_General_100_BIN2,
                     f.is_entitled, f.is_enabled, f.mode_code COLLATE Latin1_General_100_BIN2,
                     CONVERT(NVARCHAR(10), f.effective_from, 23) COLLATE Latin1_General_100_BIN2,
                     f.disabled_reason COLLATE Latin1_General_100_BIN2, f.row_version,
                     f.updated_by COLLATE Latin1_General_100_BIN2, f.updated_at COLLATE Latin1_General_100_BIN2
       FROM dbo.tenant_module_flags f
     ) THROW 51048, ''Legacy flags changed since the checkpoint; rollback is blocked.'', 1;

  -- 4. Staged deletions blocked
  IF EXISTS (SELECT 1 FROM @priorStaged p WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v WHERE v.id COLLATE Latin1_General_100_BIN2 = p.id))
    THROW 51048, ''Staged flag deletion cannot be rolled back automatically.'', 1;

  -- 5. Representability, identity, conflict & version progression checks on ALL staged rows
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 v
    LEFT JOIN dbo.inattend_company_tenants m ON m.tenant_id = v.tenant_id
    LEFT JOIN @priorStaged p ON p.id = v.id COLLATE Latin1_General_100_BIN2
    LEFT JOIN dbo.tenant_module_flags f ON f.id = v.id
    WHERE LEN(v.id) < 1 OR LEN(v.id) > 64
       OR m.company_id IS NULL
       OR (v.company_id IS NOT NULL AND v.company_id <> m.company_id)
       OR v.is_entitled NOT IN (0, 1) OR v.is_enabled NOT IN (0, 1) OR ISNULL(v.row_version, 0) < 1
       OR (p.id IS NOT NULL AND (
            p.tenant_id <> v.tenant_id COLLATE Latin1_General_100_BIN2
            OR ISNULL(p.company_id, N''__NULL__'') <> ISNULL(v.company_id COLLATE Latin1_General_100_BIN2, N''__NULL__'')
            OR p.module_key <> v.module_key COLLATE Latin1_General_100_BIN2
          ))
       OR (p.id IS NULL AND f.id IS NOT NULL)
  ) THROW 51048, ''Staged flag identity, mapping, ID length, or value check failed.'', 1;

  -- 6. Any staged row differing from its prior snapshot MUST advance row_version strictly
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 v
    INNER JOIN @priorStaged p ON p.id = v.id COLLATE Latin1_General_100_BIN2
    WHERE (p.is_entitled <> v.is_entitled OR p.is_enabled <> v.is_enabled
           OR ISNULL(p.mode_code, N''__NULL__'') <> ISNULL(v.mode_code COLLATE Latin1_General_100_BIN2, N''__NULL__'')
           OR ISNULL(p.effective_from, N''__NULL__'') <> ISNULL(CONVERT(NVARCHAR(10), v.effective_from, 23) COLLATE Latin1_General_100_BIN2, N''__NULL__'')
           OR ISNULL(p.disabled_reason, N''__NULL__'') <> ISNULL(v.disabled_reason COLLATE Latin1_General_100_BIN2, N''__NULL__'')
           OR ISNULL(p.updated_by, N''__NULL__'') <> ISNULL(v.updated_by COLLATE Latin1_General_100_BIN2, N''__NULL__'')
           OR p.updated_at <> v.updated_at COLLATE Latin1_General_100_BIN2)
      AND v.row_version <= p.row_version
  ) THROW 51048, ''Staged flag changes require a newer row version.'', 1;

  DECLARE @actor NVARCHAR(64) = LEFT(ORIGINAL_LOGIN(), 64);
  DECLARE @now NVARCHAR(40) = CONVERT(NVARCHAR(33), SYSUTCDATETIME(), 127) + N''Z'';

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
     OR ISNULL(f.mode_code, N''__NULL__'') <> ISNULL(v.mode_code, N''__NULL__'')
     OR ISNULL(CONVERT(NVARCHAR(10), f.effective_from, 23), N''__NULL__'') <> ISNULL(CONVERT(NVARCHAR(10), v.effective_from, 23), N''__NULL__'')
     OR ISNULL(f.disabled_reason, N''__NULL__'') <> ISNULL(v.disabled_reason, N''__NULL__'')
     OR f.row_version <> v.row_version;

  DECLARE @updated INT = 0, @inserted INT = 0;
  UPDATE f
  SET f.tenant_id = m.company_id, f.company_id = v.company_id, f.module_key = v.module_key,
      f.is_entitled = v.is_entitled, f.is_enabled = v.is_enabled, f.mode_code = v.mode_code,
      f.effective_from = v.effective_from, f.disabled_reason = v.disabled_reason,
      f.row_version = v.row_version, f.updated_by = v.updated_by, f.updated_at = v.updated_at
  FROM dbo.tenant_module_flags f
  INNER JOIN dbo.tenant_module_flags_v2 v ON v.id = f.id
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id = v.tenant_id
  WHERE f.is_entitled <> v.is_entitled OR f.is_enabled <> v.is_enabled
     OR ISNULL(f.mode_code, N''__NULL__'') <> ISNULL(v.mode_code, N''__NULL__'')
     OR ISNULL(CONVERT(NVARCHAR(10), f.effective_from, 23), N''__NULL__'') <> ISNULL(CONVERT(NVARCHAR(10), v.effective_from, 23), N''__NULL__'')
     OR ISNULL(f.disabled_reason, N''__NULL__'') <> ISNULL(v.disabled_reason, N''__NULL__'')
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
  EXEC sp_executesql @s;
END;
GO
IF CERT_ID(N'inattend_flag_maint_v3_cert') IS NULL
BEGIN
  DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(64), CRYPT_GEN_RANDOM(32), 2);
  DECLARE @createCert NVARCHAR(MAX) =
    N'CREATE CERTIFICATE inattend_flag_maint_v3_cert ENCRYPTION BY PASSWORD = ' + QUOTENAME(@pw, N'''') +
    N' WITH SUBJECT = N''InAttend flag maintenance rollback v3 signer'';';
  EXEC sp_executesql @createCert;
  IF DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v3_signer') IS NULL
    CREATE USER inattend_flag_maint_v3_signer FROM CERTIFICATE inattend_flag_maint_v3_cert;
  REVOKE CONNECT FROM inattend_flag_maint_v3_signer;
  GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_v3_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v3_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v3_signer;
  GRANT INSERT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v3_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v3_signer;
  GRANT UPDATE ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v3_signer;
  DECLARE @signSql NVARCHAR(MAX) =
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v3_execute_rollback BY CERTIFICATE inattend_flag_maint_v3_cert WITH PASSWORD = ' + QUOTENAME(@pw, N'''') + N';';
  EXEC sp_executesql @signSql;
  ALTER CERTIFICATE inattend_flag_maint_v3_cert REMOVE PRIVATE KEY;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v3_execute_rollback FROM public;
GO
