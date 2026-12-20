-- Additive migration 0107: exact BIN2 + DATALENGTH + NULL-safe rollback validation.
-- Denies direct execution of superseded dbo.inattend_fm_v4_execute_rollback to public.
-- Fixes: (1) trailing-space blindness via DATALENGTH, (2) '__NULL__' sentinel collisions,
-- (3) omitted updated_by/updated_at in UPDATE/audit predicates, (4) non-array JSON guards.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v4_execute_rollback', N'P') IS NOT NULL
  DENY EXECUTE ON OBJECT::dbo.inattend_fm_v4_execute_rollback TO public;
GO
IF OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback', N'P') IS NULL
BEGIN
  DECLARE @s NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_v5_execute_rollback
  @event_id NVARCHAR(64),
  @checkpoint_id NVARCHAR(64),
  @reason NVARCHAR(500)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51052, ''Active transaction required for module-flags rollback.'', 1;
  IF TRY_CONVERT(UNIQUEIDENTIFIER, @event_id) IS NULL OR TRY_CONVERT(UNIQUEIDENTIFIER, @checkpoint_id) IS NULL
     OR NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL
    THROW 51053, ''Valid UUID event_id, checkpoint_id, and non-empty reason are required.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51050, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.companies''), OBJECT_ID(N''dbo.inattend_company_tenants''),
      OBJECT_ID(N''dbo.inattend_tenants''), OBJECT_ID(N''dbo.module_flag_audit''),
      OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''), OBJECT_ID(N''dbo.module_flag_cutover_events''),
      OBJECT_ID(N''dbo.tenant_module_flags''), OBJECT_ID(N''dbo.tenant_module_flags_v2'')
    )
  ) THROW 51051, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;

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
    THROW 51054, ''Flag checkpoint not found.'', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N''CUTOVER'')
    THROW 51055, ''A recorded cutover event is required before network rollback.'', 1;
  IF EXISTS (SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N''ROLLBACK'')
    THROW 51056, ''This checkpoint has already been rolled back.'', 1;

-- Pre-projection guard. Expects @legacy_json, @staged_json and @membership_json.
IF ISJSON(@legacy_json) <> 1 OR ISJSON(@staged_json) <> 1 OR ISJSON(@membership_json) <> 1
  THROW 51100, ''Malformed checkpoint JSON.'', 1;

DECLARE @snapshots TABLE (body NVARCHAR(MAX) NOT NULL);
INSERT @snapshots(body) VALUES (@legacy_json), (@staged_json);
IF EXISTS (
  SELECT 1 FROM @snapshots s
  WHERE LEFT(LTRIM(s.body), 1) <> N''{'' OR (SELECT COUNT(*) FROM OPENJSON(s.body)) <> 2
     OR (SELECT COUNT(*) FROM OPENJSON(s.body) WHERE [key] COLLATE Latin1_General_100_BIN2 = N''format'' AND DATALENGTH([key]) = 12 AND [type] = 1 AND [value] COLLATE Latin1_General_100_BIN2 = N''lossless-flag-strings-v1'' AND DATALENGTH([value]) = 48) <> 1
     OR (SELECT COUNT(*) FROM OPENJSON(s.body) WHERE [key] COLLATE Latin1_General_100_BIN2 = N''rows'' AND DATALENGTH([key]) = 8 AND [type] = 4) <> 1
)
  THROW 51101, ''Checkpoint envelope is ambiguous or unsupported.'', 1;

DECLARE @flagRows TABLE (body NVARCHAR(MAX) NOT NULL);
IF EXISTS (SELECT 1 FROM @snapshots s CROSS APPLY OPENJSON(s.body, N''$.rows'') r WHERE r.[type] <> 5)
  THROW 51102, ''Checkpoint flag rows must be objects.'', 1;
INSERT @flagRows(body) SELECT r.[value] FROM @snapshots s CROSS APPLY OPENJSON(s.body, N''$.rows'') r;
IF EXISTS (
  SELECT 1 FROM @flagRows r
  WHERE (SELECT COUNT(*) FROM OPENJSON(r.body)) <> 12
     OR EXISTS (SELECT 1 FROM OPENJSON(r.body) GROUP BY [key] COLLATE Latin1_General_100_BIN2 HAVING COUNT(*) <> 1)
     OR EXISTS (
       SELECT 1 FROM OPENJSON(r.body) p
       WHERE NOT EXISTS (
         SELECT 1 FROM (VALUES
           (N''id'',128,0), (N''tenant_id'',128,0), (N''company_id'',128,1),
           (N''module_key'',128,0), (N''is_entitled'',0,2), (N''is_enabled'',0,2),
           (N''mode_code'',64,1), (N''effective_from'',20,1), (N''disabled_reason'',-1,1),
           (N''row_version'',0,2), (N''updated_by'',128,1), (N''updated_at'',80,0)
         ) AS expected(name,max_bytes,kind)
         WHERE p.[key] COLLATE Latin1_General_100_BIN2 = expected.name
           AND DATALENGTH(p.[key]) = DATALENGTH(expected.name)
           AND ((expected.kind = 2 AND p.[type] = 2) OR (expected.kind = 1 AND p.[type] IN (0,1)) OR (expected.kind = 0 AND p.[type] = 1))
           AND (p.[type] <> 1 OR expected.max_bytes = -1 OR DATALENGTH(p.[value]) <= expected.max_bytes)
       )
       OR (p.[key] IN (N''is_entitled'', N''is_enabled'') AND p.[value] NOT IN (N''0'', N''1''))
       OR (p.[key] = N''row_version'' AND (TRY_CONVERT(INT, p.[value]) IS NULL OR TRY_CONVERT(INT, p.[value]) < 1 OR p.[value] <> CONVERT(NVARCHAR(20), TRY_CONVERT(INT, p.[value]))))
     )
)
  THROW 51103, ''Checkpoint flag row is ambiguous or exceeds the lossless boundary.'', 1;

IF LEFT(LTRIM(@membership_json), 1) <> N''[''
   OR EXISTS (SELECT 1 FROM OPENJSON(@membership_json) r WHERE r.[type] <> 5)
  THROW 51104, ''Checkpoint memberships must be an array of objects.'', 1;
IF EXISTS (
  SELECT 1 FROM OPENJSON(@membership_json) r
  WHERE (SELECT COUNT(*) FROM OPENJSON(r.[value])) <> 2
     OR EXISTS (SELECT 1 FROM OPENJSON(r.[value]) GROUP BY [key] COLLATE Latin1_General_100_BIN2 HAVING COUNT(*) <> 1)
     OR EXISTS (
       SELECT 1 FROM OPENJSON(r.[value]) p
       WHERE NOT ((p.[key] COLLATE Latin1_General_100_BIN2 = N''company_id'' AND DATALENGTH(p.[key]) = 20)
               OR (p.[key] COLLATE Latin1_General_100_BIN2 = N''tenant_id'' AND DATALENGTH(p.[key]) = 18))
          OR p.[type] <> 1 OR DATALENGTH(p.[value]) > 128 OR NULLIF(LTRIM(RTRIM(p.[value])), N'''') IS NULL
     )
)
  THROW 51105, ''Checkpoint membership is ambiguous or exceeds the lossless boundary.'', 1;


  DECLARE @legacy_rows NVARCHAR(MAX) = JSON_QUERY(@legacy_json, N''$.rows'');
  DECLARE @staged_rows NVARCHAR(MAX) = JSON_QUERY(@staged_json, N''$.rows'');
  IF ISJSON(@legacy_json) <> 1 OR ISJSON(@staged_json) <> 1 OR ISJSON(@membership_json) <> 1
     OR ISNULL(JSON_VALUE(@legacy_json, N''$.format''), N'''') COLLATE Latin1_General_100_BIN2 <> N''lossless-flag-strings-v1''
     OR ISNULL(JSON_VALUE(@staged_json, N''$.format''), N'''') COLLATE Latin1_General_100_BIN2 <> N''lossless-flag-strings-v1''
     OR @legacy_rows IS NULL OR LEFT(LTRIM(@legacy_rows), 1) <> N''[''
     OR @staged_rows IS NULL OR LEFT(LTRIM(@staged_rows), 1) <> N''[''
     OR LEFT(LTRIM(@membership_json), 1) <> N''[''
    THROW 51057, ''Legacy, malformed, or non-array checkpoint snapshot format; rollback is blocked.'', 1;

  IF NOT EXISTS (SELECT 1 FROM dbo.companies)
    THROW 51053, ''An empty company inventory cannot be rolled back.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.companies c
    WHERE (SELECT COUNT(*) FROM dbo.inattend_company_tenants m
           INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
           WHERE m.company_id = c.id AND t.status = N''Active'') <> 1
  ) THROW 51053, ''Every company must have exactly one active approved tenant mapping.'', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.inattend_company_tenants m
    INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
    WHERE t.status = N''Active''
    GROUP BY m.tenant_id HAVING COUNT(DISTINCT m.company_id) > 1
  ) THROW 51053, ''A multi-company tenant requires explicit module flag reconciliation.'', 1;

  DECLARE @priorLegacy TABLE (
    id NVARCHAR(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    tenant_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    company_id NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    module_key NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    is_entitled INT NOT NULL, is_enabled INT NOT NULL,
    mode_code NVARCHAR(32) COLLATE Latin1_General_100_BIN2 NULL,
    effective_from NVARCHAR(10) COLLATE Latin1_General_100_BIN2 NULL,
    disabled_reason NVARCHAR(MAX) COLLATE Latin1_General_100_BIN2 NULL,
    row_version INT NOT NULL,
    updated_by NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    updated_at NVARCHAR(40) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @priorLegacy
  SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at
  FROM OPENJSON(@legacy_rows) WITH (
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
    is_entitled INT NOT NULL, is_enabled INT NOT NULL,
    mode_code NVARCHAR(32) COLLATE Latin1_General_100_BIN2 NULL,
    effective_from NVARCHAR(10) COLLATE Latin1_General_100_BIN2 NULL,
    disabled_reason NVARCHAR(MAX) COLLATE Latin1_General_100_BIN2 NULL,
    row_version INT NOT NULL,
    updated_by NVARCHAR(64) COLLATE Latin1_General_100_BIN2 NULL,
    updated_at NVARCHAR(40) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  INSERT INTO @priorStaged
  SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at
  FROM OPENJSON(@staged_rows) WITH (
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

  IF EXISTS (SELECT 1 FROM @priorLegacy GROUP BY id HAVING COUNT(*) > 1)
     OR EXISTS (SELECT 1 FROM @priorStaged GROUP BY id HAVING COUNT(*) > 1)
     OR EXISTS (SELECT 1 FROM @priorMember GROUP BY company_id HAVING COUNT(*) > 1)
    THROW 51057, ''Duplicate identity in checkpoint snapshot; rollback is blocked.'', 1;

  -- Exact active membership match (including byte-length/trailing spaces via DATALENGTH)
  IF (SELECT COUNT(*) FROM dbo.inattend_company_tenants m INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id WHERE t.status = N''Active'')
       <> (SELECT COUNT(*) FROM @priorMember)
     OR EXISTS (
       SELECT 1 FROM @priorMember p
       LEFT JOIN (
         SELECT m.company_id COLLATE Latin1_General_100_BIN2 AS company_id, m.tenant_id COLLATE Latin1_General_100_BIN2 AS tenant_id
         FROM dbo.inattend_company_tenants m INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id WHERE t.status = N''Active''
       ) cur ON cur.company_id = p.company_id AND DATALENGTH(cur.company_id) = DATALENGTH(p.company_id)
       WHERE cur.tenant_id IS NULL OR cur.tenant_id <> p.tenant_id OR DATALENGTH(cur.tenant_id) <> DATALENGTH(p.tenant_id)
     ) THROW 51058, ''Company or tenant membership changed since the checkpoint.'', 1;

  -- Exact legacy flag match (all 12 columns, NULL-safe, BIN2 + DATALENGTH)
  IF (SELECT COUNT(*) FROM dbo.tenant_module_flags) <> (SELECT COUNT(*) FROM @priorLegacy)
     OR EXISTS (
       SELECT 1 FROM @priorLegacy p
       LEFT JOIN dbo.tenant_module_flags f ON f.id COLLATE Latin1_General_100_BIN2 = p.id AND DATALENGTH(f.id) = DATALENGTH(p.id)
       WHERE f.id IS NULL
          OR f.tenant_id COLLATE Latin1_General_100_BIN2 <> p.tenant_id OR DATALENGTH(f.tenant_id) <> DATALENGTH(p.tenant_id)
          OR (CASE WHEN f.company_id IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN p.company_id IS NULL THEN 1 ELSE 0 END)
          OR (f.company_id IS NOT NULL AND (f.company_id COLLATE Latin1_General_100_BIN2 <> p.company_id OR DATALENGTH(f.company_id) <> DATALENGTH(p.company_id)))
          OR f.module_key COLLATE Latin1_General_100_BIN2 <> p.module_key OR DATALENGTH(f.module_key) <> DATALENGTH(p.module_key)
          OR f.is_entitled <> p.is_entitled OR f.is_enabled <> p.is_enabled OR f.row_version <> p.row_version
          OR (CASE WHEN f.mode_code IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN p.mode_code IS NULL THEN 1 ELSE 0 END)
          OR (f.mode_code IS NOT NULL AND (f.mode_code COLLATE Latin1_General_100_BIN2 <> p.mode_code OR DATALENGTH(f.mode_code) <> DATALENGTH(p.mode_code)))
          OR (CASE WHEN f.effective_from IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN p.effective_from IS NULL THEN 1 ELSE 0 END)
          OR (f.effective_from IS NOT NULL AND (CONVERT(NVARCHAR(10), f.effective_from, 23) COLLATE Latin1_General_100_BIN2 <> p.effective_from OR DATALENGTH(CONVERT(NVARCHAR(10), f.effective_from, 23)) <> DATALENGTH(p.effective_from)))
          OR (CASE WHEN f.disabled_reason IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN p.disabled_reason IS NULL THEN 1 ELSE 0 END)
          OR (f.disabled_reason IS NOT NULL AND (f.disabled_reason COLLATE Latin1_General_100_BIN2 <> p.disabled_reason OR DATALENGTH(f.disabled_reason) <> DATALENGTH(p.disabled_reason)))
          OR (CASE WHEN f.updated_by IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN p.updated_by IS NULL THEN 1 ELSE 0 END)
          OR (f.updated_by IS NOT NULL AND (f.updated_by COLLATE Latin1_General_100_BIN2 <> p.updated_by OR DATALENGTH(f.updated_by) <> DATALENGTH(p.updated_by)))
          OR f.updated_at COLLATE Latin1_General_100_BIN2 <> p.updated_at OR DATALENGTH(f.updated_at) <> DATALENGTH(p.updated_at)
     ) THROW 51058, ''Legacy flags changed since the checkpoint; rollback is blocked.'', 1;

  -- Staged deletions blocked
  IF EXISTS (SELECT 1 FROM @priorStaged p WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v WHERE v.id COLLATE Latin1_General_100_BIN2 = p.id AND DATALENGTH(v.id) = DATALENGTH(p.id)))
    THROW 51058, ''Staged flag deletion cannot be rolled back automatically.'', 1;

  -- Representability, identity, mapping, conflict & value checks (BIN2 + DATALENGTH + NULL-safe)
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 v
    LEFT JOIN dbo.inattend_company_tenants m ON m.tenant_id COLLATE Latin1_General_100_BIN2 = v.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id) = DATALENGTH(v.tenant_id)
    LEFT JOIN @priorStaged p ON p.id = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(p.id) = DATALENGTH(v.id)
    LEFT JOIN dbo.tenant_module_flags f ON f.id COLLATE Latin1_General_100_BIN2 = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(f.id) = DATALENGTH(v.id)
    WHERE LEN(v.id) < 1 OR LEN(v.id) > 64 OR NULLIF(LTRIM(RTRIM(v.updated_at)), N'''') IS NULL
       OR m.company_id IS NULL
       OR (v.company_id IS NOT NULL AND (v.company_id COLLATE Latin1_General_100_BIN2 <> m.company_id COLLATE Latin1_General_100_BIN2 OR DATALENGTH(v.company_id) <> DATALENGTH(m.company_id)))
       OR v.is_entitled NOT IN (0, 1) OR v.is_enabled NOT IN (0, 1) OR ISNULL(v.row_version, 0) < 1
       OR (p.id IS NOT NULL AND (
            p.tenant_id <> v.tenant_id COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.tenant_id) <> DATALENGTH(v.tenant_id)
            OR (CASE WHEN p.company_id IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.company_id IS NULL THEN 1 ELSE 0 END)
            OR (p.company_id IS NOT NULL AND (p.company_id <> v.company_id COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.company_id) <> DATALENGTH(v.company_id)))
            OR p.module_key <> v.module_key COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.module_key) <> DATALENGTH(v.module_key)
          ))
       OR (p.id IS NULL AND f.id IS NOT NULL)
  ) THROW 51058, ''Staged flag identity, mapping, ID length, or value check failed.'', 1;

  -- Changed staged row MUST strictly advance row_version (NULL-safe + BIN2 + DATALENGTH)
  IF EXISTS (
    SELECT 1 FROM dbo.tenant_module_flags_v2 v
    INNER JOIN @priorStaged p ON p.id = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(p.id) = DATALENGTH(v.id)
    WHERE (p.is_entitled <> v.is_entitled OR p.is_enabled <> v.is_enabled
           OR (CASE WHEN p.mode_code IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.mode_code IS NULL THEN 1 ELSE 0 END)
           OR (p.mode_code IS NOT NULL AND (p.mode_code <> v.mode_code COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.mode_code) <> DATALENGTH(v.mode_code)))
           OR (CASE WHEN p.effective_from IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.effective_from IS NULL THEN 1 ELSE 0 END)
           OR (p.effective_from IS NOT NULL AND (p.effective_from <> CONVERT(NVARCHAR(10), v.effective_from, 23) COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.effective_from) <> DATALENGTH(CONVERT(NVARCHAR(10), v.effective_from, 23))))
           OR (CASE WHEN p.disabled_reason IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.disabled_reason IS NULL THEN 1 ELSE 0 END)
           OR (p.disabled_reason IS NOT NULL AND (p.disabled_reason <> v.disabled_reason COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.disabled_reason) <> DATALENGTH(v.disabled_reason)))
           OR (CASE WHEN p.updated_by IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.updated_by IS NULL THEN 1 ELSE 0 END)
           OR (p.updated_by IS NOT NULL AND (p.updated_by <> v.updated_by COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.updated_by) <> DATALENGTH(v.updated_by)))
           OR p.updated_at <> v.updated_at COLLATE Latin1_General_100_BIN2 OR DATALENGTH(p.updated_at) <> DATALENGTH(v.updated_at))
      AND v.row_version <= p.row_version
  ) THROW 51058, ''Staged flag changes require a newer row version.'', 1;

  DECLARE @actor NVARCHAR(64) = LEFT(ORIGINAL_LOGIN(), 64);
  DECLARE @now NVARCHAR(40) = CONVERT(NVARCHAR(33), SYSUTCDATETIME(), 127) + N''Z'';

  -- Exact diff predicate including updated_by, updated_at, case, trailing spaces, and NULL vs literal strings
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
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id COLLATE Latin1_General_100_BIN2 = v.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id) = DATALENGTH(v.tenant_id)
  LEFT JOIN dbo.tenant_module_flags f ON f.id COLLATE Latin1_General_100_BIN2 = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(f.id) = DATALENGTH(v.id)
  WHERE f.id IS NULL OR f.is_entitled <> v.is_entitled OR f.is_enabled <> v.is_enabled OR f.row_version <> v.row_version
     OR (CASE WHEN f.mode_code IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.mode_code IS NULL THEN 1 ELSE 0 END)
     OR (f.mode_code IS NOT NULL AND (f.mode_code COLLATE Latin1_General_100_BIN2 <> v.mode_code COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.mode_code) <> DATALENGTH(v.mode_code)))
     OR (CASE WHEN f.effective_from IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.effective_from IS NULL THEN 1 ELSE 0 END)
     OR (f.effective_from IS NOT NULL AND (CONVERT(NVARCHAR(10), f.effective_from, 23) COLLATE Latin1_General_100_BIN2 <> CONVERT(NVARCHAR(10), v.effective_from, 23) COLLATE Latin1_General_100_BIN2 OR DATALENGTH(CONVERT(NVARCHAR(10), f.effective_from, 23)) <> DATALENGTH(CONVERT(NVARCHAR(10), v.effective_from, 23))))
     OR (CASE WHEN f.disabled_reason IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.disabled_reason IS NULL THEN 1 ELSE 0 END)
     OR (f.disabled_reason IS NOT NULL AND (f.disabled_reason COLLATE Latin1_General_100_BIN2 <> v.disabled_reason COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.disabled_reason) <> DATALENGTH(v.disabled_reason)))
     OR (CASE WHEN f.updated_by IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.updated_by IS NULL THEN 1 ELSE 0 END)
     OR (f.updated_by IS NOT NULL AND (f.updated_by COLLATE Latin1_General_100_BIN2 <> v.updated_by COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.updated_by) <> DATALENGTH(v.updated_by)))
     OR f.updated_at COLLATE Latin1_General_100_BIN2 <> v.updated_at COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.updated_at) <> DATALENGTH(v.updated_at);

  DECLARE @updated INT = 0, @inserted INT = 0;
  UPDATE f
  SET f.tenant_id = m.company_id, f.company_id = v.company_id, f.module_key = v.module_key,
      f.is_entitled = v.is_entitled, f.is_enabled = v.is_enabled, f.mode_code = v.mode_code,
      f.effective_from = v.effective_from, f.disabled_reason = v.disabled_reason,
      f.row_version = v.row_version, f.updated_by = v.updated_by, f.updated_at = v.updated_at
  FROM dbo.tenant_module_flags f
  INNER JOIN dbo.tenant_module_flags_v2 v ON v.id COLLATE Latin1_General_100_BIN2 = f.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(v.id) = DATALENGTH(f.id)
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id COLLATE Latin1_General_100_BIN2 = v.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id) = DATALENGTH(v.tenant_id)
  WHERE f.is_entitled <> v.is_entitled OR f.is_enabled <> v.is_enabled OR f.row_version <> v.row_version
     OR (CASE WHEN f.mode_code IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.mode_code IS NULL THEN 1 ELSE 0 END)
     OR (f.mode_code IS NOT NULL AND (f.mode_code COLLATE Latin1_General_100_BIN2 <> v.mode_code COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.mode_code) <> DATALENGTH(v.mode_code)))
     OR (CASE WHEN f.effective_from IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.effective_from IS NULL THEN 1 ELSE 0 END)
     OR (f.effective_from IS NOT NULL AND (CONVERT(NVARCHAR(10), f.effective_from, 23) COLLATE Latin1_General_100_BIN2 <> CONVERT(NVARCHAR(10), v.effective_from, 23) COLLATE Latin1_General_100_BIN2 OR DATALENGTH(CONVERT(NVARCHAR(10), f.effective_from, 23)) <> DATALENGTH(CONVERT(NVARCHAR(10), v.effective_from, 23))))
     OR (CASE WHEN f.disabled_reason IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.disabled_reason IS NULL THEN 1 ELSE 0 END)
     OR (f.disabled_reason IS NOT NULL AND (f.disabled_reason COLLATE Latin1_General_100_BIN2 <> v.disabled_reason COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.disabled_reason) <> DATALENGTH(v.disabled_reason)))
     OR (CASE WHEN f.updated_by IS NULL THEN 1 ELSE 0 END) <> (CASE WHEN v.updated_by IS NULL THEN 1 ELSE 0 END)
     OR (f.updated_by IS NOT NULL AND (f.updated_by COLLATE Latin1_General_100_BIN2 <> v.updated_by COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.updated_by) <> DATALENGTH(v.updated_by)))
     OR f.updated_at COLLATE Latin1_General_100_BIN2 <> v.updated_at COLLATE Latin1_General_100_BIN2 OR DATALENGTH(f.updated_at) <> DATALENGTH(v.updated_at);
  SET @updated = @@ROWCOUNT;

  INSERT INTO dbo.tenant_module_flags
    (id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at)
  SELECT v.id, m.company_id, v.company_id, v.module_key, v.is_entitled, v.is_enabled,
         v.mode_code, v.effective_from, v.disabled_reason, v.row_version, v.updated_by, v.updated_at
  FROM dbo.tenant_module_flags_v2 v
  INNER JOIN dbo.inattend_company_tenants m ON m.tenant_id COLLATE Latin1_General_100_BIN2 = v.tenant_id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(m.tenant_id) = DATALENGTH(v.tenant_id)
  WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags f WHERE f.id COLLATE Latin1_General_100_BIN2 = v.id COLLATE Latin1_General_100_BIN2 AND DATALENGTH(f.id) = DATALENGTH(v.id));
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
IF CERT_ID(N'inattend_flag_maint_v5_cert') IS NULL
BEGIN
  DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(64), CRYPT_GEN_RANDOM(32), 2);
  DECLARE @createCert NVARCHAR(MAX) =
    N'CREATE CERTIFICATE inattend_flag_maint_v5_cert ENCRYPTION BY PASSWORD = ' + QUOTENAME(@pw, N'''') +
    N' WITH SUBJECT = N''InAttend flag maintenance rollback v5 signer'';';
  EXEC sp_executesql @createCert;
  IF DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v5_signer') IS NULL
    CREATE USER inattend_flag_maint_v5_signer FROM CERTIFICATE inattend_flag_maint_v5_cert;
  REVOKE CONNECT FROM inattend_flag_maint_v5_signer;
  GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_v5_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v5_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_v5_signer;
  GRANT INSERT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v5_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_v5_signer;
  GRANT UPDATE ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_v5_signer;
  DECLARE @signSql NVARCHAR(MAX) =
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v5_execute_rollback BY CERTIFICATE inattend_flag_maint_v5_cert WITH PASSWORD = ' + QUOTENAME(@pw, N'''') + N';';
  EXEC sp_executesql @signSql;
  ALTER CERTIFICATE inattend_flag_maint_v5_cert REMOVE PRIVATE KEY;
END;
GO
-- Staged only: no maintenance or inherited schema grant may invoke it yet.
DENY EXECUTE ON OBJECT::dbo.inattend_fm_v5_execute_rollback TO public;
GO
