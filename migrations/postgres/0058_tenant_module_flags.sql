-- Migration 0058: Tenant & Company Module Governance Flags (PostgreSQL)
-- Manual paired migration (no runtime DDL in application code).

CREATE TABLE IF NOT EXISTS tenant_module_flags (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  company_id VARCHAR(64) NULL,
  module_key VARCHAR(64) NOT NULL,
  is_entitled BOOLEAN NOT NULL DEFAULT TRUE,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  mode_code VARCHAR(32) NULL,
  effective_from DATE NULL,
  disabled_reason TEXT NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  updated_by VARCHAR(64) NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_tmf_tenant FOREIGN KEY (tenant_id) REFERENCES companies(id)
);

-- Enforce uniqueness separately for tenant defaults (company_id IS NULL) vs company overrides.
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_module_flags_default
  ON tenant_module_flags (tenant_id, module_key)
  WHERE company_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_module_flags_company
  ON tenant_module_flags (tenant_id, company_id, module_key)
  WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tmf_lookup
  ON tenant_module_flags (tenant_id, company_id, is_enabled);

CREATE TABLE IF NOT EXISTS module_flag_audit (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  company_id VARCHAR(64) NULL,
  actor_person_id VARCHAR(64) NOT NULL,
  actor_name VARCHAR(150) NOT NULL,
  actor_role VARCHAR(120) NOT NULL,
  ip_address VARCHAR(80) NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  idempotency_key VARCHAR(128) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_module_flag_audit_tenant
  ON module_flag_audit (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  endpoint VARCHAR(120) NOT NULL,
  idem_key VARCHAR(128) NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_api_idempotency_keys
  ON api_idempotency_keys (company_id, endpoint, idem_key);

-- Backfill safe tenant-level defaults for existing tenants without overwriting existing flags.
INSERT INTO tenant_module_flags (
  id, tenant_id, company_id, module_key, is_entitled, is_enabled, mode_code, row_version, updated_at
)
SELECT
  c.id || ':' || m.module_key,
  c.id,
  NULL,
  m.module_key,
  m.default_entitled,
  m.default_enabled,
  m.default_mode,
  1,
  NOW()
FROM companies c
CROSS JOIN (
  VALUES
    ('CORE_PEOPLE', TRUE, TRUE, NULL),
    ('CORE_ATTENDANCE_REG', TRUE, TRUE, NULL),
    ('MOD_SHIFTS_ROSTER', TRUE, TRUE, NULL),
    ('MOD_LEAVE', TRUE, TRUE, NULL),
    ('MOD_OVERTIME', TRUE, TRUE, NULL),
    ('MOD_ON_DUTY', TRUE, TRUE, NULL),
    ('MOD_PERIOD_CLOSE', TRUE, TRUE, NULL),
    ('MOD_PAYROLL', TRUE, FALSE, 'NONE'),
    ('MOD_EXPENSES_LOANS', TRUE, TRUE, NULL),
    ('MOD_BIOMETRIC_HW', TRUE, TRUE, NULL),
    ('MOD_QR_KIOSK', TRUE, FALSE, NULL),
    ('INT_PAYROLL_CONNECTOR', TRUE, TRUE, NULL),
    ('INT_HRIS_SYNC', FALSE, FALSE, NULL),
    ('AUTH_SSO_SAML', FALSE, FALSE, NULL),
    ('MOD_ALERTS_DIGEST', TRUE, TRUE, NULL),
    ('MOD_ANALYTICS', TRUE, TRUE, NULL),
    ('MOD_ORG_CHART', TRUE, TRUE, NULL),
    ('MOD_DOCUMENTS', TRUE, TRUE, NULL),
    ('MOD_NOTICEBOARD', TRUE, TRUE, NULL),
    ('MOD_HELPDESK', TRUE, TRUE, NULL),
    ('MOD_ESS_I18N', FALSE, FALSE, NULL),
    ('MOD_ASSETS', FALSE, FALSE, NULL)
) AS m(module_key, default_entitled, default_enabled, default_mode)
ON CONFLICT DO NOTHING;
