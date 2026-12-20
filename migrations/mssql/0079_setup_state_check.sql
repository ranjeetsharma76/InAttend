-- Staged SQL Server bootstrap setup-state check (Day-1 single-company, non-RLS).
-- Returns aggregate counts/flags only; never exposes IDs, names, or credentials.
-- Grant EXECUTE explicitly to the dedicated bootstrap user after review.
CREATE PROCEDURE dbo.inattend_bootstrap_setup_state
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF OBJECT_ID(N'dbo.users', N'U') IS NULL
     OR OBJECT_ID(N'dbo.role_assignments', N'U') IS NULL
     OR OBJECT_ID(N'dbo.companies', N'U') IS NULL
     OR OBJECT_ID(N'dbo.inattend_tenants', N'U') IS NULL
     OR OBJECT_ID(N'dbo.setup_lock', N'U') IS NULL
  BEGIN
    THROW 51000, 'Required bootstrap tables are missing.', 1;
  END;

  DECLARE @has_view_def INT = CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') = 1 THEN 1 ELSE 0 END;
  DECLARE @rls_count INT = 0;

  IF @has_view_def = 1
  BEGIN
    SELECT @rls_count = COUNT(*)
    FROM sys.security_predicates AS sp
    INNER JOIN sys.security_policies AS p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N'dbo.users'),
        OBJECT_ID(N'dbo.role_assignments'),
        OBJECT_ID(N'dbo.companies'),
        OBJECT_ID(N'dbo.inattend_tenants'),
        OBJECT_ID(N'dbo.setup_lock')
      );
  END;

  SELECT
    CAST((SELECT COUNT(*) FROM dbo.users) AS BIGINT) AS user_count,
    CAST((
      SELECT COUNT(r.user_id)
      FROM dbo.role_assignments AS r
      INNER JOIN dbo.users AS u ON u.id = r.user_id
      WHERE r.role = N'system_admin'
        AND r.site_id IS NULL
        AND COALESCE(u.status, N'Active') = N'Active'
    ) AS BIGINT) AS active_system_admin_count,
    CASE WHEN EXISTS (SELECT 1 FROM dbo.companies) THEN 1 ELSE 0 END AS has_companies,
    CASE WHEN EXISTS (SELECT 1 FROM dbo.inattend_tenants) THEN 1 ELSE 0 END AS has_tenants,
    CASE WHEN EXISTS (SELECT 1 FROM dbo.setup_lock) THEN 1 ELSE 0 END AS has_setup_lock,
    @rls_count AS enabled_rls_policies,
    @has_view_def AS has_view_definition;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_bootstrap_setup_state FROM public;
GO
