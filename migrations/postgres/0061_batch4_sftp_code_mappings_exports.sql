-- Migration 0061: Batch 4 Enterprise Edge (SFTP Connections, External Code Mappings, Sealed Outbound Exports) (PostgreSQL)
-- Manual paired migration (zero runtime DDL in application code).

-- 1. External Code Mappings (SF / Workday / Tally / Zoho / greytHR code crosswalk)
CREATE TABLE IF NOT EXISTS external_code_mappings (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  company_id VARCHAR(64) NULL,
  external_source VARCHAR(32) NOT NULL,
  category VARCHAR(32) NOT NULL,
  external_code VARCHAR(128) NOT NULL,
  internal_code VARCHAR(128) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  row_version INTEGER NOT NULL DEFAULT 1,
  updated_by VARCHAR(64) NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ecm_tenant_company_code
  ON external_code_mappings (tenant_id, company_id, external_source, category, external_code)
  WHERE company_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ecm_tenant_default_code
  ON external_code_mappings (tenant_id, external_source, category, external_code)
  WHERE company_id IS NULL;

-- 2. SFTP / Integration Connections (AES-256-GCM ciphertext; never exposed in API)
CREATE TABLE IF NOT EXISTS integration_connections (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  company_id VARCHAR(64) NULL,
  name VARCHAR(120) NOT NULL,
  external_source VARCHAR(32) NOT NULL,
  direction VARCHAR(24) NOT NULL DEFAULT 'INBOUND',
  transport VARCHAR(24) NOT NULL DEFAULT 'SFTP',
  host VARCHAR(255) NULL,
  port INTEGER NOT NULL DEFAULT 22,
  username VARCHAR(128) NULL,
  auth_method VARCHAR(24) NOT NULL DEFAULT 'SSH_KEY',
  secret_ciphertext TEXT NULL,
  known_host_fingerprint VARCHAR(160) NULL,
  inbound_path VARCHAR(255) NULL,
  outbound_path VARCHAR(255) NULL,
  archive_path VARCHAR(255) NULL,
  require_ready_marker BOOLEAN NOT NULL DEFAULT TRUE,
  pgp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  pgp_public_key_armored TEXT NULL,
  pgp_private_key_ref VARCHAR(160) NULL,
  mapping_profile_id VARCHAR(64) NULL,
  schedule_cron VARCHAR(64) NULL,
  expected_interval_minutes INTEGER NOT NULL DEFAULT 1440,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_checked_at TIMESTAMPTZ NULL,
  last_success_at TIMESTAMPTZ NULL,
  last_missing_alert_at TIMESTAMPTZ NULL,
  row_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by VARCHAR(64) NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Extend integration_sync_runs & integration_dlq from v60
ALTER TABLE integration_sync_runs
  ADD COLUMN IF NOT EXISTS connection_id VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS transport VARCHAR(24) NOT NULL DEFAULT 'MANUAL_UPLOAD',
  ADD COLUMN IF NOT EXISTS remote_filename VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS pgp_encrypted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS file_size_bytes INTEGER NULL,
  ADD COLUMN IF NOT EXISTS error_summary VARCHAR(500) NULL,
  ADD COLUMN IF NOT EXISTS retry_of_run_id VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS missing_file_alert_sent_at TIMESTAMPTZ NULL;

ALTER TABLE integration_dlq
  ADD COLUMN IF NOT EXISTS resolution_status VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  ADD COLUMN IF NOT EXISTS resolution_reason VARCHAR(500) NULL,
  ADD COLUMN IF NOT EXISTS resolved_by VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;

-- 4. Sealed Outbound Export Runs & Retro Delta Lineage
CREATE TABLE IF NOT EXISTS sealed_export_runs (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  company_id VARCHAR(64) NOT NULL,
  connection_id VARCHAR(64) NULL,
  period_key VARCHAR(16) NOT NULL,
  template_type VARCHAR(40) NOT NULL,
  snapshot_version INTEGER NOT NULL,
  previous_snapshot_version INTEGER NULL,
  is_retro_delta BOOLEAN NOT NULL DEFAULT FALSE,
  row_count INTEGER NOT NULL DEFAULT 0,
  unmapped_warning_count INTEGER NOT NULL DEFAULT 0,
  checksum_sha256 VARCHAR(64) NOT NULL,
  delivered_transport VARCHAR(24) NOT NULL DEFAULT 'MANUAL_DOWNLOAD',
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'READY',
  exported_by VARCHAR(64) NOT NULL,
  exported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_ser_company FOREIGN KEY (company_id) REFERENCES companies(id)
);

CREATE INDEX IF NOT EXISTS idx_ecm_lookup ON external_code_mappings (tenant_id, external_source, category, is_active);
CREATE INDEX IF NOT EXISTS idx_ic_tenant_enabled ON integration_connections (tenant_id, company_id, is_enabled);
CREATE INDEX IF NOT EXISTS idx_isr_conn_status ON integration_sync_runs (company_id, connection_id, status);
CREATE INDEX IF NOT EXISTS idx_ser_company_period ON sealed_export_runs (company_id, period_key, template_type, exported_at DESC);
