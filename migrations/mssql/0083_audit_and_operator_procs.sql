-- Staged read-only aggregate audit procedures for tables protected by DENY ... TO public
-- in migrations 0073 and 0080. Does NOT weaken any DENY; exposes aggregate counts only (no PII).
-- Grant EXECUTE explicitly only to reviewed audit/operator roles after verifying effective permissions.
CREATE PROCEDURE dbo.inattend_audit_tenant_registry_summary
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF OBJECT_ID(N'dbo.inattend_tenants', N'U') IS NULL
     OR OBJECT_ID(N'dbo.inattend_company_tenants', N'U') IS NULL
     OR OBJECT_ID(N'dbo.companies', N'U') IS NULL
    THROW 51000, 'Required tenant registry tables are missing.', 1;

  SELECT
    CAST((SELECT COUNT(*) FROM dbo.inattend_tenants) AS BIGINT) AS total_tenants,
    CAST((SELECT COUNT(*) FROM dbo.inattend_tenants WHERE status = N'Active') AS BIGINT) AS active_tenants,
    CAST((SELECT COUNT(*) FROM dbo.inattend_tenants WHERE status <> N'Active') AS BIGINT) AS non_active_tenants,
    CAST((SELECT COUNT(*) FROM dbo.inattend_company_tenants) AS BIGINT) AS company_mappings,
    CAST((
      SELECT COUNT(*) FROM dbo.companies c
      WHERE NOT EXISTS (SELECT 1 FROM dbo.inattend_company_tenants m WHERE m.company_id = c.id)
    ) AS BIGINT) AS unmapped_companies;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_audit_tenant_registry_summary FROM public;
GO
CREATE PROCEDURE dbo.inattend_audit_flag_staging_summary
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF OBJECT_ID(N'dbo.tenant_module_flags_v2', N'U') IS NULL
     OR OBJECT_ID(N'dbo.module_flag_cutover_checkpoints', N'U') IS NULL
     OR OBJECT_ID(N'dbo.module_flag_cutover_events', N'U') IS NULL
    THROW 51000, 'Required module-flag staging tables are missing.', 1;

  SELECT
    CAST((SELECT COUNT(*) FROM dbo.tenant_module_flags_v2) AS BIGINT) AS staged_flag_rows,
    CAST((SELECT COUNT(*) FROM dbo.module_flag_cutover_checkpoints) AS BIGINT) AS checkpoint_count,
    CAST((SELECT COUNT(*) FROM dbo.module_flag_cutover_events WHERE event_type = N'CUTOVER') AS BIGINT) AS cutover_events,
    CAST((SELECT COUNT(*) FROM dbo.module_flag_cutover_events WHERE event_type = N'ROLLBACK') AS BIGINT) AS rollback_events;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_audit_flag_staging_summary FROM public;
GO
