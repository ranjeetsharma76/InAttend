-- Staged operator procedures for module-flags v2 tables protected by 0080 DENY ... TO public.
-- Does NOT weaken any DENY, does NOT cut over the application from tenant_module_flags, and
-- issues ZERO automatic GRANTs. Provision EXECUTE only to a reviewed operator role.
CREATE OR ALTER PROCEDURE dbo.inattend_operator_flag_diff_summary
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF OBJECT_ID(N'dbo.tenant_module_flags', N'U') IS NULL
     OR OBJECT_ID(N'dbo.tenant_module_flags_v2', N'U') IS NULL
     OR OBJECT_ID(N'dbo.inattend_company_tenants', N'U') IS NULL
    THROW 51000, 'Required module-flag tables are missing.', 1;

  DECLARE @legacy BIGINT = (SELECT COUNT(*) FROM dbo.tenant_module_flags);
  DECLARE @staged BIGINT = (SELECT COUNT(*) FROM dbo.tenant_module_flags_v2);
  DECLARE @missing_in_v2 BIGINT = (
    SELECT COUNT(*) FROM dbo.tenant_module_flags l
    WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags_v2 v WHERE v.id = l.id)
  );
  DECLARE @extra_in_v2 BIGINT = (
    SELECT COUNT(*) FROM dbo.tenant_module_flags_v2 v
    WHERE NOT EXISTS (SELECT 1 FROM dbo.tenant_module_flags l WHERE l.id = v.id)
  );
  DECLARE @value_diffs BIGINT = (
    SELECT COUNT(*)
    FROM dbo.tenant_module_flags l
    INNER JOIN dbo.tenant_module_flags_v2 v ON v.id = l.id
    WHERE l.tenant_id <> v.tenant_id
       OR COALESCE(l.company_id, N'') <> COALESCE(v.company_id, N'')
       OR l.module_key <> v.module_key
       OR l.is_entitled <> v.is_entitled
       OR l.is_enabled <> v.is_enabled
       OR COALESCE(l.mode_code, N'') <> COALESCE(v.mode_code, N'')
       OR COALESCE(l.effective_from, N'') <> COALESCE(v.effective_from, N'')
       OR COALESCE(l.disabled_reason, N'') <> COALESCE(v.disabled_reason, N'')
       OR l.row_version <> v.row_version
  );

  SELECT
    @legacy AS legacy_rows,
    @staged AS staged_rows,
    @missing_in_v2 AS missing_in_v2,
    @extra_in_v2 AS extra_in_v2,
    @value_diffs AS value_diffs,
    CASE WHEN @missing_in_v2 = 0 AND @extra_in_v2 = 0 AND @value_diffs = 0 THEN 1 ELSE 0 END AS in_sync;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_operator_flag_diff_summary FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_operator_record_flag_event
  @checkpoint_id NVARCHAR(64),
  @event_type NVARCHAR(24),
  @actor_id NVARCHAR(64),
  @reason NVARCHAR(500),
  @details_json NVARCHAR(MAX),
  @maintenance_confirmed INT
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF @maintenance_confirmed <> 1
    THROW 51000, 'A quiesced maintenance window confirmation is required.', 1;
  IF @event_type NOT IN (N'CUTOVER', N'ROLLBACK')
    THROW 51000, 'event_type must be CUTOVER or ROLLBACK.', 1;
  IF LEN(LTRIM(RTRIM(COALESCE(@actor_id, N'')))) = 0 OR LEN(@actor_id) > 64
    THROW 51000, 'A valid actor_id (1-64 chars) is required.', 1;
  IF LEN(LTRIM(RTRIM(COALESCE(@reason, N'')))) = 0 OR LEN(@reason) > 500
    THROW 51000, 'A valid reason (1-500 chars) is required.', 1;
  IF NOT EXISTS (SELECT 1 FROM dbo.module_flag_cutover_checkpoints WHERE id = @checkpoint_id)
    THROW 51000, 'Checkpoint not found.', 1;
  IF @event_type = N'ROLLBACK' AND NOT EXISTS (
    SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = N'CUTOVER'
  )
    THROW 51000, 'ROLLBACK requires an existing CUTOVER event for the same checkpoint.', 1;
  IF EXISTS (
    SELECT 1 FROM dbo.module_flag_cutover_events WHERE checkpoint_id = @checkpoint_id AND event_type = @event_type
  )
    THROW 51000, 'This event_type has already been recorded for the checkpoint.', 1;

  DECLARE @event_id NVARCHAR(64) = CONVERT(NVARCHAR(64), NEWID());
  DECLARE @now NVARCHAR(40) = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N'Z';
  INSERT INTO dbo.module_flag_cutover_events (id, checkpoint_id, event_type, actor_id, reason, details_json, created_at)
  VALUES (@event_id, @checkpoint_id, @event_type, @actor_id, @reason, COALESCE(@details_json, N'{}'), @now);

  SELECT @event_id AS event_id, @checkpoint_id AS checkpoint_id, @event_type AS event_type, @now AS created_at;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_operator_record_flag_event FROM public;
GO
