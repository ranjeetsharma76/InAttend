-- Migration 0089: Pre-auth discovery procs, tenant readiness audit proc, device credential revoke proc,
-- and additive sessions.company_id column (SQL Server).
-- Does NOT weaken DENY ... TO public in 0071, 0073, or 0080. Zero automatic GRANTs issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF COL_LENGTH(N'dbo.sessions', N'company_id') IS NULL
BEGIN
  ALTER TABLE dbo.sessions ADD company_id NVARCHAR(64) NULL;
END;
GO
IF COL_LENGTH(N'dbo.sessions', N'company_id') IS NOT NULL
BEGIN
  EXEC(N'UPDATE s SET s.company_id = u.company_id FROM dbo.sessions s JOIN dbo.users u ON u.id = s.user_id WHERE s.company_id IS NULL;');
END;
GO
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_sessions_company_expires'
    AND object_id = OBJECT_ID(N'dbo.sessions')
)
BEGIN
  CREATE INDEX idx_sessions_company_expires ON dbo.sessions (company_id, expires_at);
END;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_login
  @username NVARCHAR(160)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT id, company_id FROM dbo.users WHERE username = @username;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_login FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_session
  @token_hash NVARCHAR(128),
  @now_iso NVARCHAR(40)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT u.id, u.company_id
  FROM dbo.sessions s
  JOIN dbo.users u ON u.id = s.user_id
  WHERE s.token_hash = @token_hash AND s.expires_at > @now_iso;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_session FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_logout
  @token_hash NVARCHAR(128)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT u.id, u.company_id
  FROM dbo.sessions s
  JOIN dbo.users u ON u.id = s.user_id
  WHERE s.token_hash = @token_hash;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_logout FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_role_companies
  @user_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT DISTINCT company_id FROM dbo.role_assignments WHERE user_id = @user_id;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_role_companies FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_device_credential
  @device_id NVARCHAR(64),
  @company_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.device_credentials WHERE device_id = @device_id AND company_id = @company_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_device_credential FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_audit_tenant_readiness
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT
    CAST((SELECT COUNT(*) FROM dbo.companies) AS BIGINT) AS companies,
    CAST((SELECT COUNT(*) FROM dbo.companies c LEFT JOIN dbo.inattend_company_tenants m ON m.company_id = c.id WHERE m.company_id IS NULL) AS BIGINT) AS unassigned_companies,
    CAST((SELECT COUNT(*) FROM dbo.companies c JOIN dbo.inattend_company_tenants m ON m.company_id = c.id LEFT JOIN dbo.inattend_tenants t ON t.id = m.tenant_id WHERE t.id IS NULL OR t.status <> N'Active') AS BIGINT) AS inactive_tenant_companies,
    CAST((SELECT COUNT(*) FROM dbo.tenant_module_flags WHERE company_id IS NULL) AS BIGINT) AS legacy_shared_flags,
    CAST((SELECT COUNT(*) FROM dbo.tenant_module_flags_v2) AS BIGINT) AS v2_flag_rows,
    CAST((SELECT COUNT(*) FROM dbo.external_code_mappings WHERE company_id IS NULL) AS BIGINT) AS shared_code_mappings,
    CAST((SELECT COUNT(*) FROM dbo.integration_connections WHERE company_id IS NULL) AS BIGINT) AS shared_integrations,
    CAST((SELECT COUNT(*) FROM dbo.module_flag_audit WHERE company_id IS NULL) AS BIGINT) AS shared_flag_audits,
    (SELECT TOP (1) rt.name
     FROM sys.foreign_keys fk
     JOIN sys.foreign_key_columns fc ON fc.constraint_object_id = fk.object_id
     JOIN sys.tables st ON st.object_id = fc.parent_object_id
     JOIN sys.columns sc ON sc.object_id = st.object_id AND sc.column_id = fc.parent_column_id
     JOIN sys.tables rt ON rt.object_id = fc.referenced_object_id
     WHERE SCHEMA_NAME(st.schema_id) = N'dbo' AND st.name = N'tenant_module_flags' AND sc.name = N'tenant_id') AS fk_tmf_tenant_target;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_audit_tenant_readiness FROM public;
GO
