-- Migration 0058: Tenant & Company Module Governance Flags (SQL Server / T-SQL)
-- Manual paired migration (no runtime DDL in application code).

IF OBJECT_ID(N'dbo.tenant_module_flags', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.tenant_module_flags (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    tenant_id NVARCHAR(64) NOT NULL,
    company_id NVARCHAR(64) NULL,
    module_key NVARCHAR(64) NOT NULL,
    is_entitled BIT NOT NULL CONSTRAINT df_tmf_entitled DEFAULT 1,
    is_enabled BIT NOT NULL CONSTRAINT df_tmf_enabled DEFAULT 1,
    mode_code NVARCHAR(32) NULL,
    effective_from DATE NULL,
    disabled_reason NVARCHAR(MAX) NULL,
    row_version INT NOT NULL CONSTRAINT df_tmf_row_version DEFAULT 1,
    updated_by NVARCHAR(64) NULL,
    updated_at NVARCHAR(40) NOT NULL,
    CONSTRAINT fk_tmf_tenant FOREIGN KEY (tenant_id) REFERENCES dbo.companies(id)
  );
END;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'uq_tenant_module_flags_default' AND object_id = OBJECT_ID(N'dbo.tenant_module_flags')
)
BEGIN
  CREATE UNIQUE INDEX uq_tenant_module_flags_default
    ON dbo.tenant_module_flags (tenant_id, module_key)
    WHERE company_id IS NULL;
END;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'uq_tenant_module_flags_company' AND object_id = OBJECT_ID(N'dbo.tenant_module_flags')
)
BEGIN
  CREATE UNIQUE INDEX uq_tenant_module_flags_company
    ON dbo.tenant_module_flags (tenant_id, company_id, module_key)
    WHERE company_id IS NOT NULL;
END;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_tmf_lookup' AND object_id = OBJECT_ID(N'dbo.tenant_module_flags')
)
BEGIN
  CREATE INDEX idx_tmf_lookup
    ON dbo.tenant_module_flags (tenant_id, company_id, is_enabled);
END;

IF OBJECT_ID(N'dbo.module_flag_audit', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.module_flag_audit (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    tenant_id NVARCHAR(64) NOT NULL,
    company_id NVARCHAR(64) NULL,
    actor_person_id NVARCHAR(64) NOT NULL,
    actor_name NVARCHAR(150) NOT NULL,
    actor_role NVARCHAR(120) NOT NULL,
    ip_address NVARCHAR(80) NULL,
    before_json NVARCHAR(MAX) NOT NULL,
    after_json NVARCHAR(MAX) NOT NULL,
    reason NVARCHAR(MAX) NOT NULL,
    idempotency_key NVARCHAR(128) NULL,
    created_at NVARCHAR(40) NOT NULL
  );
END;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_module_flag_audit_tenant' AND object_id = OBJECT_ID(N'dbo.module_flag_audit')
)
BEGIN
  CREATE INDEX idx_module_flag_audit_tenant
    ON dbo.module_flag_audit (tenant_id, created_at DESC);
END;

IF OBJECT_ID(N'dbo.api_idempotency_keys', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.api_idempotency_keys (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    company_id NVARCHAR(64) NOT NULL,
    endpoint NVARCHAR(120) NOT NULL,
    idem_key NVARCHAR(128) NOT NULL,
    response_status INT NOT NULL,
    response_json NVARCHAR(MAX) NOT NULL,
    created_at NVARCHAR(40) NOT NULL
  );
END;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'uq_api_idempotency_keys' AND object_id = OBJECT_ID(N'dbo.api_idempotency_keys')
)
BEGIN
  CREATE UNIQUE INDEX uq_api_idempotency_keys
    ON dbo.api_idempotency_keys (company_id, endpoint, idem_key);
END;

-- Safe idempotent backfill for existing tenants.
;WITH SeedModules AS (
  SELECT * FROM (VALUES
    (N'CORE_PEOPLE', 1, 1, CAST(NULL AS NVARCHAR(32))),
    (N'CORE_ATTENDANCE_REG', 1, 1, NULL),
    (N'MOD_SHIFTS_ROSTER', 1, 1, NULL),
    (N'MOD_LEAVE', 1, 1, NULL),
    (N'MOD_OVERTIME', 1, 1, NULL),
    (N'MOD_ON_DUTY', 1, 1, NULL),
    (N'MOD_PERIOD_CLOSE', 1, 1, NULL),
    (N'MOD_PAYROLL', 1, 0, N'NONE'),
    (N'MOD_EXPENSES_LOANS', 1, 1, NULL),
    (N'MOD_BIOMETRIC_HW', 1, 1, NULL),
    (N'MOD_QR_KIOSK', 1, 0, NULL),
    (N'INT_PAYROLL_CONNECTOR', 1, 1, NULL),
    (N'INT_HRIS_SYNC', 0, 0, NULL),
    (N'AUTH_SSO_SAML', 0, 0, NULL),
    (N'MOD_ALERTS_DIGEST', 1, 1, NULL),
    (N'MOD_ANALYTICS', 1, 1, NULL),
    (N'MOD_ORG_CHART', 1, 1, NULL),
    (N'MOD_DOCUMENTS', 1, 1, NULL),
    (N'MOD_NOTICEBOARD', 1, 1, NULL),
    (N'MOD_HELPDESK', 1, 1, NULL),
    (N'MOD_ESS_I18N', 0, 0, NULL),
    (N'MOD_ASSETS', 0, 0, NULL)
  ) AS v(module_key, default_entitled, default_enabled, default_mode)
)
INSERT INTO dbo.tenant_module_flags (
  id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, row_version, updated_at
)
SELECT
  CONCAT(c.id, N':', s.module_key),
  c.id,
  NULL,
  s.module_key,
  s.default_entitled,
  s.default_enabled,
  s.default_mode,
  1,
  CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127)
FROM dbo.companies c
CROSS JOIN SeedModules s
WHERE NOT EXISTS (
  SELECT 1 FROM dbo.tenant_module_flags f
  WHERE f.tenant_id = c.id AND f.company_id IS NULL AND f.module_key = s.module_key
);
GO
