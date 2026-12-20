-- Migration 0060: Batch 3 Historical Backfill, Custom Fields (cf_01..cf_10) & Canonical Mapper (SQL Server / T-SQL)
-- Manual paired migration (zero runtime DDL in application code).

-- 1. Employee Custom Fields (cf_01..cf_10), HRIS External Master & Lineage Columns
IF COL_LENGTH(N'dbo.employees', N'cf_01') IS NULL ALTER TABLE dbo.employees ADD cf_01 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_02') IS NULL ALTER TABLE dbo.employees ADD cf_02 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_03') IS NULL ALTER TABLE dbo.employees ADD cf_03 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_04') IS NULL ALTER TABLE dbo.employees ADD cf_04 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_05') IS NULL ALTER TABLE dbo.employees ADD cf_05 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_06') IS NULL ALTER TABLE dbo.employees ADD cf_06 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_07') IS NULL ALTER TABLE dbo.employees ADD cf_07 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_08') IS NULL ALTER TABLE dbo.employees ADD cf_08 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_09') IS NULL ALTER TABLE dbo.employees ADD cf_09 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'cf_10') IS NULL ALTER TABLE dbo.employees ADD cf_10 NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'payroll_code') IS NULL ALTER TABLE dbo.employees ADD payroll_code NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.employees', N'worker_type') IS NULL ALTER TABLE dbo.employees ADD worker_type NVARCHAR(48) NULL;
IF COL_LENGTH(N'dbo.employees', N'base_site_code') IS NULL ALTER TABLE dbo.employees ADD base_site_code NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.employees', N'work_site_code') IS NULL ALTER TABLE dbo.employees ADD work_site_code NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.employees', N'cost_center_code') IS NULL ALTER TABLE dbo.employees ADD cost_center_code NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.employees', N'external_source') IS NULL ALTER TABLE dbo.employees ADD external_source NVARCHAR(32) NOT NULL CONSTRAINT df_emp_ext_src DEFAULT N'LOCAL';
IF COL_LENGTH(N'dbo.employees', N'external_id_type') IS NULL ALTER TABLE dbo.employees ADD external_id_type NVARCHAR(32) NULL;
IF COL_LENGTH(N'dbo.employees', N'external_person_id') IS NULL ALTER TABLE dbo.employees ADD external_person_id NVARCHAR(128) NULL;
IF COL_LENGTH(N'dbo.employees', N'external_synced_at') IS NULL ALTER TABLE dbo.employees ADD external_synced_at DATETIMEOFFSET(3) NULL;
IF COL_LENGTH(N'dbo.employees', N'sync_watermarks_json') IS NULL ALTER TABLE dbo.employees ADD sync_watermarks_json NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.employees', N'import_batch_id') IS NULL ALTER TABLE dbo.employees ADD import_batch_id NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.employees', N'data_origin') IS NULL ALTER TABLE dbo.employees ADD data_origin NVARCHAR(24) NOT NULL CONSTRAINT df_emp_data_origin DEFAULT N'LIVE';

-- 2. Custom Field Definitions
IF OBJECT_ID(N'dbo.custom_field_definitions', N'U') IS NULL
CREATE TABLE dbo.custom_field_definitions (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  tenant_id NVARCHAR(64) NOT NULL,
  slot_key NVARCHAR(10) NOT NULL,
  label NVARCHAR(120) NOT NULL,
  data_type NVARCHAR(16) NOT NULL CONSTRAINT df_cfd_dtype DEFAULT N'TEXT',
  select_options_json NVARCHAR(MAX) NULL,
  is_enabled BIT NOT NULL CONSTRAINT df_cfd_en DEFAULT 0,
  is_required BIT NOT NULL CONSTRAINT df_cfd_req DEFAULT 0,
  show_in_heatmap_filter BIT NOT NULL CONSTRAINT df_cfd_hm DEFAULT 0,
  show_in_manager_workspace BIT NOT NULL CONSTRAINT df_cfd_mgr DEFAULT 0,
  is_sensitive_masked BIT NOT NULL CONSTRAINT df_cfd_mask DEFAULT 0,
  include_in_export BIT NOT NULL CONSTRAINT df_cfd_exp DEFAULT 0,
  row_version INT NOT NULL CONSTRAINT df_cfd_rv DEFAULT 1,
  updated_by NVARCHAR(64) NULL,
  updated_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_cfd_upd DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_cfd_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT uq_cfd_company_slot UNIQUE (company_id, slot_key)
);

-- 3. Multi-Manager Person Relationships
IF OBJECT_ID(N'dbo.person_relationships', N'U') IS NULL
CREATE TABLE dbo.person_relationships (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  employee_id NVARCHAR(64) NOT NULL,
  manager_employee_id NVARCHAR(64) NOT NULL,
  relationship_type NVARCHAR(32) NOT NULL,
  source NVARCHAR(32) NOT NULL CONSTRAINT df_pr_src DEFAULT N'CSV_IMPORT',
  import_batch_id NVARCHAR(64) NULL,
  effective_from NVARCHAR(10) NOT NULL,
  effective_to NVARCHAR(10) NULL,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_pr_cr DEFAULT SYSUTCDATETIME(),
  updated_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_pr_up DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_pr_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT fk_pr_emp FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
  CONSTRAINT fk_pr_mgr FOREIGN KEY (manager_employee_id) REFERENCES dbo.employees(id),
  CONSTRAINT uq_pr_emp_mgr_type UNIQUE (company_id, employee_id, manager_employee_id, relationship_type)
);

-- 4. Saved Declarative CSV Mapping Profiles
IF OBJECT_ID(N'dbo.import_mapping_profiles', N'U') IS NULL
CREATE TABLE dbo.import_mapping_profiles (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  name NVARCHAR(120) NOT NULL,
  dataset_type NVARCHAR(40) NOT NULL,
  source_system NVARCHAR(32) NOT NULL CONSTRAINT df_imp_src DEFAULT N'CSV',
  date_format NVARCHAR(16) NOT NULL CONSTRAINT df_imp_dfmt DEFAULT N'YYYY-MM-DD',
  mapping_json NVARCHAR(MAX) NOT NULL,
  is_system_template BIT NOT NULL CONSTRAINT df_imp_sys DEFAULT 0,
  row_version INT NOT NULL CONSTRAINT df_imp_rv DEFAULT 1,
  created_by NVARCHAR(64) NOT NULL,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_imp_cr DEFAULT SYSUTCDATETIME(),
  updated_by NVARCHAR(64) NULL,
  updated_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_imp_up DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_imp_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT uq_imp_company_name_ds UNIQUE (company_id, name, dataset_type)
);

-- 5. Integration Sync Runs & Quarantine Dead-Letter Queue (DLQ)
IF OBJECT_ID(N'dbo.integration_sync_runs', N'U') IS NULL
CREATE TABLE dbo.integration_sync_runs (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  tenant_id NVARCHAR(64) NOT NULL,
  dataset_type NVARCHAR(40) NOT NULL,
  import_mode NVARCHAR(32) NOT NULL,
  source_system NVARCHAR(32) NOT NULL CONSTRAINT df_isr_src DEFAULT N'CSV',
  source_filename NVARCHAR(200) NULL,
  source_checksum_sha256 NVARCHAR(64) NOT NULL,
  cutover_date NVARCHAR(10) NULL,
  date_format NVARCHAR(16) NOT NULL CONSTRAINT df_isr_dfmt DEFAULT N'YYYY-MM-DD',
  attendance_mode NVARCHAR(24) NULL,
  purge_mode BIT NOT NULL CONSTRAINT df_isr_purge DEFAULT 0,
  status NVARCHAR(24) NOT NULL CONSTRAINT df_isr_status DEFAULT N'COMMITTED',
  total_rows INT NOT NULL CONSTRAINT df_isr_tot DEFAULT 0,
  created_count INT NOT NULL CONSTRAINT df_isr_cre DEFAULT 0,
  updated_count INT NOT NULL CONSTRAINT df_isr_upd DEFAULT 0,
  skipped_count INT NOT NULL CONSTRAINT df_isr_skp DEFAULT 0,
  dlq_count INT NOT NULL CONSTRAINT df_isr_dlq DEFAULT 0,
  audit_note NVARCHAR(500) NOT NULL,
  rollback_note NVARCHAR(500) NULL,
  rolled_back_by NVARCHAR(64) NULL,
  rolled_back_at DATETIMEOFFSET(3) NULL,
  idempotency_key NVARCHAR(128) NULL,
  payload_hash NVARCHAR(64) NULL,
  created_by NVARCHAR(64) NOT NULL,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_isr_cr DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_isr_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id)
);

IF OBJECT_ID(N'dbo.integration_dlq', N'U') IS NULL
CREATE TABLE dbo.integration_dlq (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  sync_run_id NVARCHAR(64) NOT NULL,
  row_number INT NOT NULL,
  error_code NVARCHAR(64) NOT NULL,
  error_message NVARCHAR(500) NOT NULL,
  identifier NVARCHAR(190) NULL,
  raw_row_json NVARCHAR(MAX) NOT NULL,
  resolved BIT NOT NULL CONSTRAINT df_dlq_res DEFAULT 0,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_dlq_cr DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_dlq_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT fk_dlq_run FOREIGN KEY (sync_run_id) REFERENCES dbo.integration_sync_runs(id)
);

-- 6. Historical Backfill Target Tables & Lineage Tags
IF COL_LENGTH(N'dbo.punches', N'import_batch_id') IS NULL ALTER TABLE dbo.punches ADD import_batch_id NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.punches', N'data_origin') IS NULL ALTER TABLE dbo.punches ADD data_origin NVARCHAR(24) NOT NULL CONSTRAINT df_pun_origin DEFAULT N'LIVE';
IF COL_LENGTH(N'dbo.leave_ledger', N'import_batch_id') IS NULL ALTER TABLE dbo.leave_ledger ADD import_batch_id NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.leave_ledger', N'data_origin') IS NULL ALTER TABLE dbo.leave_ledger ADD data_origin NVARCHAR(24) NOT NULL CONSTRAINT df_ll_origin DEFAULT N'LIVE';

IF OBJECT_ID(N'dbo.attendance_daily', N'U') IS NULL
CREATE TABLE dbo.attendance_daily (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  employee_id NVARCHAR(64) NOT NULL,
  attendance_date NVARCHAR(10) NOT NULL,
  status_code NVARCHAR(24) NOT NULL,
  in_time NVARCHAR(40) NULL,
  out_time NVARCHAR(40) NULL,
  worked_minutes INT NOT NULL CONSTRAINT df_ad_wm DEFAULT 0,
  overtime_minutes INT NOT NULL CONSTRAINT df_ad_ot DEFAULT 0,
  late_minutes INT NOT NULL CONSTRAINT df_ad_lt DEFAULT 0,
  shift_code NVARCHAR(32) NULL,
  is_sealed BIT NOT NULL CONSTRAINT df_ad_seal DEFAULT 0,
  sealed_mode NVARCHAR(24) NOT NULL CONSTRAINT df_ad_sm DEFAULT N'RECALCULATE_OPEN',
  data_origin NVARCHAR(24) NOT NULL CONSTRAINT df_ad_orig DEFAULT N'LIVE',
  import_batch_id NVARCHAR(64) NULL,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_ad_cr DEFAULT SYSUTCDATETIME(),
  updated_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_ad_up DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_ad_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT fk_ad_emp FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
  CONSTRAINT uq_ad_emp_date UNIQUE (company_id, employee_id, attendance_date)
);

IF OBJECT_ID(N'dbo.ot_od_records', N'U') IS NULL
CREATE TABLE dbo.ot_od_records (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  employee_id NVARCHAR(64) NOT NULL,
  record_date NVARCHAR(10) NOT NULL,
  record_type NVARCHAR(16) NOT NULL,
  minutes INT NOT NULL CONSTRAINT df_otod_min DEFAULT 0,
  status NVARCHAR(24) NOT NULL CONSTRAINT df_otod_st DEFAULT N'Approved',
  remarks NVARCHAR(500) NULL,
  data_origin NVARCHAR(24) NOT NULL CONSTRAINT df_otod_orig DEFAULT N'LIVE',
  import_batch_id NVARCHAR(64) NULL,
  created_by NVARCHAR(64) NOT NULL,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_otod_cr DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_otod_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT fk_otod_emp FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
  CONSTRAINT uq_otod_emp_date_type UNIQUE (company_id, employee_id, record_date, record_type)
);

IF OBJECT_ID(N'dbo.historical_payroll_summaries', N'U') IS NULL
CREATE TABLE dbo.historical_payroll_summaries (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL,
  employee_id NVARCHAR(64) NOT NULL,
  period NVARCHAR(7) NOT NULL,
  payable_days DECIMAL(6,2) NOT NULL CONSTRAINT df_hps_pd DEFAULT 0,
  lop_days DECIMAL(6,2) NOT NULL CONSTRAINT df_hps_lop DEFAULT 0,
  ot_minutes INT NOT NULL CONSTRAINT df_hps_ot DEFAULT 0,
  gross_amount DECIMAL(14,2) NOT NULL CONSTRAINT df_hps_gr DEFAULT 0,
  net_amount DECIMAL(14,2) NOT NULL CONSTRAINT df_hps_net DEFAULT 0,
  currency NVARCHAR(12) NOT NULL CONSTRAINT df_hps_cur DEFAULT N'INR',
  data_origin NVARCHAR(24) NOT NULL CONSTRAINT df_hps_orig DEFAULT N'HISTORICAL_IMPORT',
  import_batch_id NVARCHAR(64) NULL,
  created_by NVARCHAR(64) NOT NULL,
  created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_hps_cr DEFAULT SYSUTCDATETIME(),
  CONSTRAINT fk_hps_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
  CONSTRAINT fk_hps_emp FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
  CONSTRAINT uq_hps_emp_period UNIQUE (company_id, employee_id, period)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_emp_ext_person' AND object_id = OBJECT_ID(N'dbo.employees'))
  CREATE INDEX idx_emp_ext_person ON dbo.employees (company_id, external_source, external_person_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_emp_import_batch' AND object_id = OBJECT_ID(N'dbo.employees'))
  CREATE INDEX idx_emp_import_batch ON dbo.employees (company_id, import_batch_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_pr_company_emp' AND object_id = OBJECT_ID(N'dbo.person_relationships'))
  CREATE INDEX idx_pr_company_emp ON dbo.person_relationships (company_id, employee_id, relationship_type);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_isr_company_created' AND object_id = OBJECT_ID(N'dbo.integration_sync_runs'))
  CREATE INDEX idx_isr_company_created ON dbo.integration_sync_runs (company_id, created_at DESC);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_isr_company_checksum' AND object_id = OBJECT_ID(N'dbo.integration_sync_runs'))
  CREATE INDEX idx_isr_company_checksum ON dbo.integration_sync_runs (company_id, source_checksum_sha256, status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_dlq_run' AND object_id = OBJECT_ID(N'dbo.integration_dlq'))
  CREATE INDEX idx_dlq_run ON dbo.integration_dlq (company_id, sync_run_id, row_number);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_ad_company_date' AND object_id = OBJECT_ID(N'dbo.attendance_daily'))
  CREATE INDEX idx_ad_company_date ON dbo.attendance_daily (company_id, attendance_date);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'idx_ad_batch' AND object_id = OBJECT_ID(N'dbo.attendance_daily'))
  CREATE INDEX idx_ad_batch ON dbo.attendance_daily (company_id, import_batch_id);
GO
