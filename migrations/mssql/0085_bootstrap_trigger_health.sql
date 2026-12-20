-- Additive upgrade to dbo.inattend_bootstrap_setup_state (preserves existing EXECUTE grants).
-- Verifies that all 5 Option A bootstrap counter triggers exist on the exact expected parent tables,
-- are enabled (is_disabled = 0), and carry a valid signature from inattend_bc_cert.
-- Fails closed on missing, disabled, detached, or unsigned triggers.
ALTER PROCEDURE dbo.inattend_bootstrap_setup_state
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF OBJECT_ID(N'dbo.inattend_bootstrap_counters', N'U') IS NULL
     OR OBJECT_ID(N'dbo.inattend_bootstrap_admin_state', N'U') IS NULL
  BEGIN
    THROW 51000, 'Required bootstrap counter tables are missing.', 1;
  END;

  DECLARE @has_view_def INT = CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') = 1 THEN 1 ELSE 0 END;
  IF @has_view_def = 0
  BEGIN
    SELECT
      CAST(0 AS BIGINT) AS user_count,
      CAST(0 AS BIGINT) AS active_system_admin_count,
      0 AS has_companies,
      0 AS has_tenants,
      0 AS has_setup_lock,
      0 AS enabled_rls_policies,
      0 AS source_rls_policies,
      0 AS expected_triggers,
      0 AS healthy_triggers,
      0 AS has_view_definition;
    RETURN;
  END;

  DECLARE @counter_rls_count INT = (
    SELECT COUNT(*)
    FROM sys.security_predicates AS sp
    INNER JOIN sys.security_policies AS p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N'dbo.inattend_bootstrap_counters'),
        OBJECT_ID(N'dbo.inattend_bootstrap_admin_state')
      )
  );
  IF @counter_rls_count > 0
    THROW 51000, 'Authoritative bootstrap setup state is blocked while RLS policies target bootstrap tables.', 1;

  DECLARE @source_rls_count INT = (
    SELECT COUNT(*)
    FROM sys.security_predicates AS sp
    INNER JOIN sys.security_policies AS p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N'dbo.users'),
        OBJECT_ID(N'dbo.role_assignments'),
        OBJECT_ID(N'dbo.companies'),
        OBJECT_ID(N'dbo.inattend_tenants'),
        OBJECT_ID(N'dbo.setup_lock')
      )
  );

  DECLARE @certThumb VARBINARY(32) = (SELECT thumbprint FROM sys.certificates WHERE name = N'inattend_bc_cert');
  DECLARE @signerExists INT = CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_bc_signer') IS NOT NULL THEN 1 ELSE 0 END;
  DECLARE @healthy_triggers INT = 0;

  IF @certThumb IS NOT NULL AND @signerExists = 1
  BEGIN
    SELECT @healthy_triggers = COUNT(*)
    FROM (VALUES
      (N'tr_inattend_companies_bc', N'companies'),
      (N'tr_inattend_tenants_bc', N'inattend_tenants'),
      (N'tr_inattend_setup_lock_bc', N'setup_lock'),
      (N'tr_inattend_users_bc', N'users'),
      (N'tr_inattend_role_assignments_bc', N'role_assignments')
    ) AS req(tr_name, tbl_name)
    INNER JOIN sys.triggers t
      ON t.object_id = OBJECT_ID(N'dbo.' + req.tr_name, N'TR')
      AND t.parent_id = OBJECT_ID(N'dbo.' + req.tbl_name, N'U')
      AND t.is_disabled = 0
    INNER JOIN sys.crypt_properties cp
      ON cp.major_id = t.object_id
      AND cp.class = 1
      AND cp.crypt_type = N'SPVC'
      AND cp.thumbprint = @certThumb;
  END;

  IF @healthy_triggers <> 5
    THROW 51000, 'Bootstrap counter triggers are missing, disabled, or unsigned; setup state cannot be trusted.', 1;

  SELECT
    c.user_count,
    c.active_system_admin_count,
    CASE WHEN c.company_count > 0 THEN 1 ELSE 0 END AS has_companies,
    CASE WHEN c.tenant_count > 0 THEN 1 ELSE 0 END AS has_tenants,
    CASE WHEN c.setup_lock_count > 0 THEN 1 ELSE 0 END AS has_setup_lock,
    @counter_rls_count AS enabled_rls_policies,
    @source_rls_count AS source_rls_policies,
    5 AS expected_triggers,
    @healthy_triggers AS healthy_triggers,
    @has_view_def AS has_view_definition
  FROM dbo.inattend_bootstrap_counters c
  WHERE c.id = 1;
END;
GO
