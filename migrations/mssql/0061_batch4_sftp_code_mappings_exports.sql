-- Migration 0061: Batch 4 Enterprise Edge (SFTP Connections, External Code Mappings, Sealed Outbound Exports) (SQL Server / T-SQL)
-- Manual paired migration (zero runtime DDL in application code).

-- 1. External Code Mappings
IF OBJECT_ID(N'dbo.external_code_mappings', N'U') IS NULL
CREATE TABLE dbo.external_code_mappings (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  tenant_id NVARCHAR(64) NOT NULL,
  company_id NVARCHAR(64) NULL,
  external_source NVARCHAR(32) NOT NULL,
  category NVARCHAR(32) NOT NULL,
  external_code NVARCHAR(128) NOT NULL,
  internal_code NVARCHAR(128) NOT NULL,
  is_active BIT NOT NULL CONSTRAINT df_ecm_act DEFAULT 1,
  row_version INT NOT NULL CONSTRAINT df_ecm_rv DEFAULT 1,
  updated_by NVARCHAR(64) NULL,
  updated_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_ecm_upd DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_ecm_tenant_company_code' AND object_id = OBJECT_ID(N'dbo.external_code_mappings'))
  CREATE UNIQUE INDEX uq_ecm_tenant_company_code
    ON dbo.external_code_mappings (tenant_id, company_id, external_source, category, external_code)
    WHERE company_id IS NOT NULL;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'uq_ecm_tenant_default_code' AND object_id = OBJECT_ID(N'dbo.external_code_mappings'))
  CREATE UNIQUE INDEX uq_ecm_tenant_default_code
    ON dbo.external_code_mappings (tenant_id, external_source, category, external_code)
    WHERE company_id IS NULL;
GO

-- 2. Integration Connections
IF OBJECT_ID(N'dbo.integration_connections', N'U') IS NULL
CREATE TABLE dbo.integration_connections (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  tenant_id NVARCHAR(64) NOT NULL,
  company_id NVARCHAR(64) NULL,
  name NVARCHAR(120) NOT NULL,
  external_source NVARCHAR(32) NOT NULL,
  direction NVARCHAR(24) NOT NULL CONSTRAINT df_ic_dir DEFAULT N'INBOUND',
  transport NVARCHAR(24) NOT NULL CONSTRAINT df_ic_trn DEFAULT N'SFTP',
  host NVARCHAR(255) NULL,
  port INT NOT NULL CONSTRAINT df_ic_port DEFAULT 22,
  username NVARCHAR(128) NULL,
  auth_method NVARCHAR(24) NOT NULL CONSTRAINT df_ic_auth DEFAULT N'SSH_KEY',
  secret_ciphertext NVARCHAR(MAX) NULL,
  known_host_fingerprint NVARCHAR(160) NULL,
  inbound_path NVARCHAR(255) NULL,
  outbound_path NVARCHAR(255) NULL,
  archive_path NVARCHAR(255) NULL,
  require_ready_marker BIT NOT NULL CONSTRAINT df_ic_rdy DEFAULT 1,
  pgp_enabled BIT NOT NULL CONSTRAINT df_ic_pgp DEFAULT 0,
  pgp_public_key_armored NVARCHAR(MAX) NULL,
  pgp_private_key_ref NVARCHAR(160) NULL,
  mapping_profile_id NVARCHAR(64) NULL,
  schedule_cron NVARCHAR(64) NULL,
  expected_interval_minutes INT NOT NULL CONSTRAINT df_ic_int DEFAULT 1440,
  is_enabled BIT NOT NULL CONSTRAINT df_ic_en DEFAULT 1,
  last_checked_at DATETIMEOFFSET(3) NULL,
  last_success_at DATETIMEOFFSET(3) NULL,
  last_missing_alert_at DATETIMEOFFSET(3) NULL,
  row_version INT NOT NULL CONSTRAINT df_ic_rv DEFAULT 1,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_ic_cr DEFAULT SYSUTCDATETIME(),
  updated_by NVARCHAR(64) NULL,
  updated_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_ic_upd DEFAULT SYSUTCDATETIME()
);
GO

-- 3. Extend integration_sync_runs & integration_dlq
IF COL_LENGTH(N'dbo.integration_sync_runs', N'connection_id') IS NULL ALTER TABLE dbo.integration_sync_runs ADD connection_id NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'transport') IS NULL ALTER TABLE dbo.integration_sync_runs ADD transport NVARCHAR(24) NOT NULL CONSTRAINT df_isr_trn DEFAULT N'MANUAL_UPLOAD';
IF COL_LENGTH(N'dbo.integration_sync_runs', N'remote_filename') IS NULL ALTER TABLE dbo.integration_sync_runs ADD remote_filename NVARCHAR(255) NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'pgp_encrypted') IS NULL ALTER TABLE dbo.integration_sync_runs ADD pgp_encrypted BIT NOT NULL CONSTRAINT df_isr_pgp DEFAULT 0;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'file_size_bytes') IS NULL ALTER TABLE dbo.integration_sync_runs ADD file_size_bytes INT NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'error_summary') IS NULL ALTER TABLE dbo.integration_sync_runs ADD error_summary NVARCHAR(500) NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'retry_of_run_id') IS NULL ALTER TABLE dbo.integration_sync_runs ADD retry_of_run_id NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'started_at') IS NULL ALTER TABLE dbo.integration_sync_runs ADD started_at DATETIMEOFFSET(3) NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'finished_at') IS NULL ALTER TABLE dbo.integration_sync_runs ADD finished_at DATETIMEOFFSET(3) NULL;
IF COL_LENGTH(N'dbo.integration_sync_runs', N'missing_file_alert_sent_at') IS NULL ALTER TABLE dbo.integration_sync_runs ADD missing_file_alert_sent_at DATETIMEOFFSET(3) NULL;

IF COL_LENGTH(N'dbo.integration_dlq', N'resolution_status') IS NULL ALTER TABLE dbo.integration_dlq ADD resolution_status NVARCHAR(24) NOT NULL CONSTRAINT df_dlq_rst DEFAULT N'OPEN';
IF COL_LENGTH(N'dbo.integration_dlq', N'resolution_reason') IS NULL ALTER TABLE dbo.integration_dlq ADD resolution_reason NVARCHAR(500) NULL;
IF COL_LENGTH(N'dbo.integration_dlq', N'resolved_by') IS NULL ALTER TABLE dbo.integration_dlq ADD resolved_by NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.integration_dlq', N'resolved_at') IS NULL ALTER TABLE dbo.integration_dlq ADD resolved_at DATETIMEOFFSET(3) NULL;
IF COL_LENGTH(N'dbo.integration_dlq', N'retry_count') IS NULL ALTER TABLE dbo.integration_dlq ADD retry_count INT NOT NULL CONSTRAINT df_dlq_rc DEFAULT 0;
GO

-- 4. Sealed Outbound Export Runs
IF OBJECT_ID(N'dbo.sealed_export_runs', N'U') IS NULL
CREATE TABLE dbo.sealed_export_runs (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  tenant_id NVARCHAR(64) NOT NULL,
  company_id NVARCHAR(64) NOT NULL,
  connection_id NVARCHAR(64) NULL,
  period_key NVARCHAR(16) NOT NULL,
  template_type NVARCHAR(40) NOT NULL,
  snapshot_version INT NOT NULL,
  previous_snapshot_version INT NULL,
  is_retro_delta BIT NOT NULL CONSTRAINT df_ser_rd DEFAULT 0,
  row_count INT NOT NULL CONSTRAINT df_ser_rc DEFAULT 0,
  unmapped_warning_count INT NOT NULL CONSTRAINT df_ser_uw DEFAULT 0,
  checksum_sha256 NVARCHAR(64) NOT NULL,
  delivered_transport NVARCHAR(24) NOT NULL CONSTRAINT df_ser_dt DEFAULT N'MANUAL_DOWNLOAD',
  delivery_status NVARCHAR(24) NOT NULL CONSTRAINT df_ser_ds DEFAULT N'READY',
  exported_by NVARCHAR(64) NOT NULL,
  exported_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_ser_ex DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_ser_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_ecm_lookup' AND object_id = OBJECT_ID(N'dbo.external_code_mappings'))
  CREATE INDEX idx_ecm_lookup ON dbo.external_code_mappings (tenant_id, external_source, category, is_active);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_ic_tenant_enabled' AND object_id = OBJECT_ID(N'dbo.integration_connections'))
  CREATE INDEX idx_ic_tenant_enabled ON dbo.integration_connections (tenant_id, company_id, is_enabled);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_isr_conn_status' AND object_id = OBJECT_ID(N'dbo.integration_sync_runs'))
  CREATE INDEX idx_isr_conn_status ON dbo.integration_sync_runs (company_id, connection_id, status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_ser_company_period' AND object_id = OBJECT_ID(N'dbo.sealed_export_runs'))
  CREATE INDEX idx_ser_company_period ON dbo.sealed_export_runs (company_id, period_key, template_type, exported_at DESC);
GO
