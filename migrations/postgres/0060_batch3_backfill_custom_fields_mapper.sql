-- Migration 0060: Batch 3 Historical Backfill, Custom Fields (cf_01..cf_10) & Canonical Mapper (PostgreSQL)
-- Manual paired migration (zero runtime DDL in application code).

-- 1. Employee Custom Fields (cf_01..cf_10), HRIS External Master & Lineage Columns
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS cf_01 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_02 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_03 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_04 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_05 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_06 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_07 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_08 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_09 TEXT NULL,
  ADD COLUMN IF NOT EXISTS cf_10 TEXT NULL,
  ADD COLUMN IF NOT EXISTS payroll_code VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS worker_type VARCHAR(48) NULL,
  ADD COLUMN IF NOT EXISTS base_site_code VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS work_site_code VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS cost_center_code VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS external_source VARCHAR(32) NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN IF NOT EXISTS external_id_type VARCHAR(32) NULL,
  ADD COLUMN IF NOT EXISTS external_person_id VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS external_synced_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS sync_watermarks_json TEXT NULL,
  ADD COLUMN IF NOT EXISTS import_batch_id VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE';

-- 2. Custom Field Definitions (app-layer typed metadata for cf_01..cf_10)
CREATE TABLE IF NOT EXISTS custom_field_definitions (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  slot_key VARCHAR(10) NOT NULL,
  label VARCHAR(120) NOT NULL,
  data_type VARCHAR(16) NOT NULL DEFAULT 'TEXT',
  select_options_json TEXT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  show_in_heatmap_filter BOOLEAN NOT NULL DEFAULT FALSE,
  show_in_manager_workspace BOOLEAN NOT NULL DEFAULT FALSE,
  is_sensitive_masked BOOLEAN NOT NULL DEFAULT FALSE,
  include_in_export BOOLEAN NOT NULL DEFAULT FALSE,
  row_version INTEGER NOT NULL DEFAULT 1,
  updated_by VARCHAR(64) NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_cfd_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT uq_cfd_company_slot UNIQUE (company_id, slot_key)
);

-- 3. Multi-Manager Person Relationships (PRIMARY, LOCAL_SITE, PR_ESCALATION, MATRIX)
CREATE TABLE IF NOT EXISTS person_relationships (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  manager_employee_id VARCHAR(64) NOT NULL,
  relationship_type VARCHAR(32) NOT NULL,
  source VARCHAR(32) NOT NULL DEFAULT 'CSV_IMPORT',
  import_batch_id VARCHAR(64) NULL,
  effective_from VARCHAR(10) NOT NULL,
  effective_to VARCHAR(10) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_pr_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_pr_emp FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT fk_pr_mgr FOREIGN KEY (manager_employee_id) REFERENCES employees(id),
  CONSTRAINT uq_pr_emp_mgr_type UNIQUE (company_id, employee_id, manager_employee_id, relationship_type)
);

-- 4. Saved Declarative CSV Mapping Profiles
CREATE TABLE IF NOT EXISTS import_mapping_profiles (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  dataset_type VARCHAR(40) NOT NULL,
  source_system VARCHAR(32) NOT NULL DEFAULT 'CSV',
  date_format VARCHAR(16) NOT NULL DEFAULT 'YYYY-MM-DD',
  mapping_json TEXT NOT NULL,
  is_system_template BOOLEAN NOT NULL DEFAULT FALSE,
  row_version INTEGER NOT NULL DEFAULT 1,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by VARCHAR(64) NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_imp_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT uq_imp_company_name_ds UNIQUE (company_id, name, dataset_type)
);

-- 5. Integration Sync Runs & Quarantine Dead-Letter Queue (DLQ)
CREATE TABLE IF NOT EXISTS integration_sync_runs (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  dataset_type VARCHAR(40) NOT NULL,
  import_mode VARCHAR(32) NOT NULL,
  source_system VARCHAR(32) NOT NULL DEFAULT 'CSV',
  source_filename VARCHAR(200) NULL,
  source_checksum_sha256 VARCHAR(64) NOT NULL,
  cutover_date VARCHAR(10) NULL,
  date_format VARCHAR(16) NOT NULL DEFAULT 'YYYY-MM-DD',
  attendance_mode VARCHAR(24) NULL,
  purge_mode BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(24) NOT NULL DEFAULT 'COMMITTED',
  total_rows INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  dlq_count INTEGER NOT NULL DEFAULT 0,
  audit_note VARCHAR(500) NOT NULL,
  rollback_note VARCHAR(500) NULL,
  rolled_back_by VARCHAR(64) NULL,
  rolled_back_at TIMESTAMPTZ NULL,
  idempotency_key VARCHAR(128) NULL,
  payload_hash VARCHAR(64) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_isr_company FOREIGN KEY (company_id) REFERENCES companies(id)
);

CREATE TABLE IF NOT EXISTS integration_dlq (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  sync_run_id VARCHAR(64) NOT NULL,
  row_number INTEGER NOT NULL,
  error_code VARCHAR(64) NOT NULL,
  error_message VARCHAR(500) NOT NULL,
  identifier VARCHAR(190) NULL,
  raw_row_json TEXT NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_dlq_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_dlq_run FOREIGN KEY (sync_run_id) REFERENCES integration_sync_runs(id)
);

-- 6. Historical Backfill Target Tables & Lineage Tags
ALTER TABLE punches
  ADD COLUMN IF NOT EXISTS import_batch_id VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE';

ALTER TABLE leave_ledger
  ADD COLUMN IF NOT EXISTS import_batch_id VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE';

CREATE TABLE IF NOT EXISTS attendance_daily (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  attendance_date VARCHAR(10) NOT NULL,
  status_code VARCHAR(24) NOT NULL,
  in_time VARCHAR(40) NULL,
  out_time VARCHAR(40) NULL,
  worked_minutes INTEGER NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  shift_code VARCHAR(32) NULL,
  is_sealed BOOLEAN NOT NULL DEFAULT FALSE,
  sealed_mode VARCHAR(24) NOT NULL DEFAULT 'RECALCULATE_OPEN',
  data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE',
  import_batch_id VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_ad_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_ad_emp FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT uq_ad_emp_date UNIQUE (company_id, employee_id, attendance_date)
);

CREATE TABLE IF NOT EXISTS ot_od_records (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  record_date VARCHAR(10) NOT NULL,
  record_type VARCHAR(16) NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'Approved',
  remarks VARCHAR(500) NULL,
  data_origin VARCHAR(24) NOT NULL DEFAULT 'LIVE',
  import_batch_id VARCHAR(64) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_otod_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_otod_emp FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT uq_otod_emp_date_type UNIQUE (company_id, employee_id, record_date, record_type)
);

CREATE TABLE IF NOT EXISTS historical_payroll_summaries (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  period VARCHAR(7) NOT NULL,
  payable_days DECIMAL(6,2) NOT NULL DEFAULT 0,
  lop_days DECIMAL(6,2) NOT NULL DEFAULT 0,
  ot_minutes INTEGER NOT NULL DEFAULT 0,
  gross_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  net_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  currency VARCHAR(12) NOT NULL DEFAULT 'INR',
  data_origin VARCHAR(24) NOT NULL DEFAULT 'HISTORICAL_IMPORT',
  import_batch_id VARCHAR(64) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_hps_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_hps_emp FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT uq_hps_emp_period UNIQUE (company_id, employee_id, period)
);

CREATE INDEX IF NOT EXISTS idx_emp_ext_person ON employees (company_id, external_source, external_person_id);
CREATE INDEX IF NOT EXISTS idx_emp_import_batch ON employees (company_id, import_batch_id);
CREATE INDEX IF NOT EXISTS idx_pr_company_emp ON person_relationships (company_id, employee_id, relationship_type);
CREATE INDEX IF NOT EXISTS idx_isr_company_created ON integration_sync_runs (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_isr_company_checksum ON integration_sync_runs (company_id, source_checksum_sha256, status);
CREATE INDEX IF NOT EXISTS idx_dlq_run ON integration_dlq (company_id, sync_run_id, row_number);
CREATE INDEX IF NOT EXISTS idx_ad_company_date ON attendance_daily (company_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_ad_batch ON attendance_daily (company_id, import_batch_id);
