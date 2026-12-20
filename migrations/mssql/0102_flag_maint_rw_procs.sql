-- Additive migration 0102: narrowly scoped SPVC-signed module-flags maintenance R/W procedures.
-- Preserves all DENY ... TO public guards from 0073/0080 and never weakens runtime restrictions.
-- Grant EXECUTE ONLY to an explicitly approved maintenance operator identity (never runtime/public).
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_fm_read_memberships', N'P') IS NULL
BEGIN
  DECLARE @s1 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_read_memberships
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  SELECT m.company_id, m.tenant_id
  FROM dbo.inattend_company_tenants m
  INNER JOIN dbo.inattend_tenants t ON t.id = m.tenant_id
  WHERE t.status = N''Active''
  ORDER BY m.company_id;
END;';
  EXEC sp_executesql @s1;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_read_staged_flags', N'P') IS NULL
BEGIN
  DECLARE @s2 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_read_staged_flags
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  SELECT id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code,
         CONVERT(NVARCHAR(10), effective_from, 23) AS effective_from,
         disabled_reason, row_version, updated_by, updated_at
  FROM dbo.tenant_module_flags_v2
  ORDER BY id;
END;';
  EXEC sp_executesql @s2;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_insert_staged_flag', N'P') IS NULL
BEGIN
  DECLARE @s3 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_insert_staged_flag
  @id NVARCHAR(128),
  @tenant_id NVARCHAR(64),
  @company_id NVARCHAR(64) = NULL,
  @module_key NVARCHAR(64),
  @is_entitled INT,
  @is_enabled INT,
  @mode_code NVARCHAR(32) = NULL,
  @effective_from NVARCHAR(10) = NULL,
  @disabled_reason NVARCHAR(MAX) = NULL,
  @row_version INT,
  @updated_by NVARCHAR(64) = NULL,
  @updated_at NVARCHAR(40)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  IF NULLIF(LTRIM(RTRIM(@id)), N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@tenant_id)), N'''') IS NULL
     OR NULLIF(LTRIM(RTRIM(@module_key)), N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@updated_at)), N'''') IS NULL
     OR @is_entitled NOT IN (0, 1) OR @is_enabled NOT IN (0, 1) OR ISNULL(@row_version, 0) < 1
    THROW 51023, ''Invalid staged module flag payload.'', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.inattend_tenants WHERE id = @tenant_id AND status = N''Active'')
    THROW 51024, ''Target tenant does not exist or is not Active.'', 1;
  INSERT INTO dbo.tenant_module_flags_v2
    (id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at)
  VALUES
    (@id, @tenant_id, @company_id, @module_key, @is_entitled, @is_enabled, @mode_code, @effective_from, @disabled_reason, @row_version, @updated_by, @updated_at);
  IF @@ROWCOUNT <> 1 THROW 51025, ''Expected exactly one staged flag row inserted.'', 1;
END;';
  EXEC sp_executesql @s3;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_insert_checkpoint', N'P') IS NULL
BEGIN
  DECLARE @s4 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_insert_checkpoint
  @id NVARCHAR(64),
  @actor_id NVARCHAR(64),
  @reason NVARCHAR(500),
  @legacy_json NVARCHAR(MAX),
  @staged_json NVARCHAR(MAX),
  @membership_json NVARCHAR(MAX),
  @created_at NVARCHAR(40)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  IF NULLIF(LTRIM(RTRIM(@id)), N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@actor_id)), N'''') IS NULL
     OR NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@created_at)), N'''') IS NULL
     OR @legacy_json IS NULL OR @staged_json IS NULL OR @membership_json IS NULL
    THROW 51023, ''Invalid checkpoint payload.'', 1;
  INSERT INTO dbo.module_flag_cutover_checkpoints
    (id, actor_id, reason, legacy_json, staged_json, membership_json, created_at)
  VALUES
    (@id, @actor_id, @reason, @legacy_json, @staged_json, @membership_json, @created_at);
  IF @@ROWCOUNT <> 1 THROW 51025, ''Expected exactly one checkpoint row inserted.'', 1;
END;';
  EXEC sp_executesql @s4;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_read_checkpoint', N'P') IS NULL
BEGIN
  DECLARE @s5 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_read_checkpoint
  @id NVARCHAR(64)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  SELECT legacy_json, staged_json, membership_json
  FROM dbo.module_flag_cutover_checkpoints
  WHERE id = @id;
END;';
  EXEC sp_executesql @s5;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_has_cutover_event', N'P') IS NULL
BEGIN
  DECLARE @s6 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_has_cutover_event
  @checkpoint_id NVARCHAR(64),
  @event_type NVARCHAR(24)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  IF @event_type NOT IN (N''CUTOVER'', N''ROLLBACK'')
    THROW 51023, ''Unsupported cutover event type.'', 1;
  SELECT id FROM dbo.module_flag_cutover_events
  WHERE checkpoint_id = @checkpoint_id AND event_type = @event_type;
END;';
  EXEC sp_executesql @s6;
END;
GO
IF OBJECT_ID(N'dbo.inattend_fm_insert_cutover_event', N'P') IS NULL
BEGIN
  DECLARE @s7 NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_fm_insert_cutover_event
  @id NVARCHAR(64),
  @checkpoint_id NVARCHAR(64),
  @event_type NVARCHAR(24),
  @actor_id NVARCHAR(64),
  @reason NVARCHAR(500),
  @details_json NVARCHAR(MAX),
  @created_at NVARCHAR(40)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0 THROW 51022, ''Active transaction required for module-flags maintenance.'', 1;
  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51020, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check.'', 1;
  IF EXISTS (
    SELECT 1 FROM sys.security_predicates sp INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (
      OBJECT_ID(N''dbo.inattend_company_tenants''), OBJECT_ID(N''dbo.inattend_tenants''),
      OBJECT_ID(N''dbo.tenant_module_flags_v2''), OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
      OBJECT_ID(N''dbo.module_flag_cutover_events'')
    )
  ) THROW 51021, ''Active RLS policy detected on module-flags maintenance table(s).'', 1;
  IF @event_type <> N''ROLLBACK''
    THROW 51026, ''Signed maintenance procedure may only record ROLLBACK events; CUTOVER requires authorized DDL operator.'', 1;
  IF NULLIF(LTRIM(RTRIM(@id)), N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@checkpoint_id)), N'''') IS NULL
     OR NULLIF(LTRIM(RTRIM(@actor_id)), N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@reason)), N'''') IS NULL
     OR @details_json IS NULL OR NULLIF(LTRIM(RTRIM(@created_at)), N'''') IS NULL
    THROW 51023, ''Invalid cutover event payload.'', 1;
  INSERT INTO dbo.module_flag_cutover_events
    (id, checkpoint_id, event_type, actor_id, reason, details_json, created_at)
  VALUES
    (@id, @checkpoint_id, @event_type, @actor_id, @reason, @details_json, @created_at);
  IF @@ROWCOUNT <> 1 THROW 51025, ''Expected exactly one cutover event row inserted.'', 1;
END;';
  EXEC sp_executesql @s7;
END;
GO
IF CERT_ID(N'inattend_flag_maint_rw_cert') IS NULL
BEGIN
  DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(64), CRYPT_GEN_RANDOM(32), 2);
  DECLARE @createCert NVARCHAR(MAX) =
    N'CREATE CERTIFICATE inattend_flag_maint_rw_cert ENCRYPTION BY PASSWORD = ' + QUOTENAME(@pw, N'''') +
    N' WITH SUBJECT = N''InAttend flag maintenance RW signer'';';
  EXEC sp_executesql @createCert;
  IF DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_rw_signer') IS NULL
    CREATE USER inattend_flag_maint_rw_signer FROM CERTIFICATE inattend_flag_maint_rw_cert;
  REVOKE CONNECT FROM inattend_flag_maint_rw_signer;
  GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_rw_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_maint_rw_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_maint_rw_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_rw_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_rw_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_rw_signer;
  GRANT INSERT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_rw_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_rw_signer;
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_rw_signer;
  DECLARE @qpw NVARCHAR(132) = QUOTENAME(@pw, N'''');
  DECLARE @signSql NVARCHAR(MAX) =
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_read_memberships BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_read_staged_flags BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_insert_staged_flag BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_insert_checkpoint BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_read_checkpoint BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_has_cutover_event BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';' +
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_fm_insert_cutover_event BY CERTIFICATE inattend_flag_maint_rw_cert WITH PASSWORD = ' + @qpw + N';';
  EXEC sp_executesql @signSql;
  ALTER CERTIFICATE inattend_flag_maint_rw_cert REMOVE PRIVATE KEY;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_read_memberships FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_read_staged_flags FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_insert_staged_flag FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_insert_checkpoint FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_read_checkpoint FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_has_cutover_event FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_insert_cutover_event FROM public;
GO
