-- Migration 0059: Batch 2 P0 Competitive Parity (SQL Server / T-SQL)
-- Covers: Punch Modes, Auto-Break Engine, Anti-Spoofing & Device Binding,
-- Private Selfies, Bulk Shift Changes, and 45s Rotating QR Kiosk.
-- Manual paired migration (zero runtime DDL in application code).

-- 1. Attendance Policy columns
IF COL_LENGTH(N'dbo.attendance_policies', N'punch_mode') IS NULL
  ALTER TABLE dbo.attendance_policies ADD punch_mode NVARCHAR(24) NOT NULL CONSTRAINT df_ap_punch_mode DEFAULT N'FIRST_LAST';
IF COL_LENGTH(N'dbo.attendance_policies', N'auto_break_minutes') IS NULL
  ALTER TABLE dbo.attendance_policies ADD auto_break_minutes INT NOT NULL CONSTRAINT df_ap_auto_break DEFAULT 0;
IF COL_LENGTH(N'dbo.attendance_policies', N'break_threshold_minutes') IS NULL
  ALTER TABLE dbo.attendance_policies ADD break_threshold_minutes INT NOT NULL CONSTRAINT df_ap_break_thresh DEFAULT 360;
IF COL_LENGTH(N'dbo.attendance_policies', N'geofence_max_accuracy_m') IS NULL
  ALTER TABLE dbo.attendance_policies ADD geofence_max_accuracy_m INT NOT NULL CONSTRAINT df_ap_geo_acc DEFAULT 100;
IF COL_LENGTH(N'dbo.attendance_policies', N'row_version') IS NULL
  ALTER TABLE dbo.attendance_policies ADD row_version INT NOT NULL CONSTRAINT df_ap_row_version DEFAULT 1;

-- 2. Shift Masters columns
IF COL_LENGTH(N'dbo.shift_masters', N'punch_mode') IS NULL
  ALTER TABLE dbo.shift_masters ADD punch_mode NVARCHAR(24) NOT NULL CONSTRAINT df_sm_punch_mode DEFAULT N'FIRST_LAST';
IF COL_LENGTH(N'dbo.shift_masters', N'auto_break_minutes') IS NULL
  ALTER TABLE dbo.shift_masters ADD auto_break_minutes INT NOT NULL CONSTRAINT df_sm_auto_break DEFAULT 0;
IF COL_LENGTH(N'dbo.shift_masters', N'break_threshold_minutes') IS NULL
  ALTER TABLE dbo.shift_masters ADD break_threshold_minutes INT NOT NULL CONSTRAINT df_sm_break_thresh DEFAULT 360;
IF COL_LENGTH(N'dbo.shift_masters', N'geofence_max_accuracy_m') IS NULL
  ALTER TABLE dbo.shift_masters ADD geofence_max_accuracy_m INT NOT NULL CONSTRAINT df_sm_geo_acc DEFAULT 100;
IF COL_LENGTH(N'dbo.shift_masters', N'row_version') IS NULL
  ALTER TABLE dbo.shift_masters ADD row_version INT NOT NULL CONSTRAINT df_sm_row_version DEFAULT 1;

-- 3. Employee device binding columns (employees.row_version added in 0057)
IF COL_LENGTH(N'dbo.employees', N'primary_device_id') IS NULL
  ALTER TABLE dbo.employees ADD primary_device_id NVARCHAR(128) NULL;
IF COL_LENGTH(N'dbo.employees', N'device_bound_at') IS NULL
  ALTER TABLE dbo.employees ADD device_bound_at DATETIMEOFFSET(3) NULL;
IF COL_LENGTH(N'dbo.employees', N'device_reset_count') IS NULL
  ALTER TABLE dbo.employees ADD device_reset_count INT NOT NULL CONSTRAINT df_emp_dev_reset_cnt DEFAULT 0;
IF COL_LENGTH(N'dbo.employees', N'device_last_reset_by') IS NULL
  ALTER TABLE dbo.employees ADD device_last_reset_by NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.employees', N'device_last_reset_at') IS NULL
  ALTER TABLE dbo.employees ADD device_last_reset_at DATETIMEOFFSET(3) NULL;

-- 4. Punch telemetry, geofence anti-spoofing, private selfie key & review queue
IF COL_LENGTH(N'dbo.punches', N'attendance_date') IS NULL
  ALTER TABLE dbo.punches ADD attendance_date NVARCHAR(10) NULL;
IF COL_LENGTH(N'dbo.punches', N'capture_method') IS NULL
  ALTER TABLE dbo.punches ADD capture_method NVARCHAR(32) NOT NULL CONSTRAINT df_pun_capture_method DEFAULT N'WEB';
IF COL_LENGTH(N'dbo.punches', N'device_id') IS NULL
  ALTER TABLE dbo.punches ADD device_id NVARCHAR(128) NULL;
IF COL_LENGTH(N'dbo.punches', N'is_mock_location') IS NULL
  ALTER TABLE dbo.punches ADD is_mock_location BIT NOT NULL CONSTRAINT df_pun_mock_loc DEFAULT 0;
IF COL_LENGTH(N'dbo.punches', N'gps_accuracy_m') IS NULL
  ALTER TABLE dbo.punches ADD gps_accuracy_m INT NULL;
IF COL_LENGTH(N'dbo.punches', N'outside_geofence_m') IS NULL
  ALTER TABLE dbo.punches ADD outside_geofence_m INT NULL;
IF COL_LENGTH(N'dbo.punches', N'selfie_object_key') IS NULL
  ALTER TABLE dbo.punches ADD selfie_object_key NVARCHAR(255) NULL;
IF COL_LENGTH(N'dbo.punches', N'review_status') IS NULL
  ALTER TABLE dbo.punches ADD review_status NVARCHAR(24) NOT NULL CONSTRAINT df_pun_review_status DEFAULT N'NONE';
IF COL_LENGTH(N'dbo.punches', N'review_flags_json') IS NULL
  ALTER TABLE dbo.punches ADD review_flags_json NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.punches', N'reviewed_by') IS NULL
  ALTER TABLE dbo.punches ADD reviewed_by NVARCHAR(64) NULL;
IF COL_LENGTH(N'dbo.punches', N'reviewed_at') IS NULL
  ALTER TABLE dbo.punches ADD reviewed_at DATETIMEOFFSET(3) NULL;
IF COL_LENGTH(N'dbo.punches', N'review_note') IS NULL
  ALTER TABLE dbo.punches ADD review_note NVARCHAR(500) NULL;
IF COL_LENGTH(N'dbo.punches', N'row_version') IS NULL
  ALTER TABLE dbo.punches ADD row_version INT NOT NULL CONSTRAINT df_pun_row_version DEFAULT 1;
GO

UPDATE dbo.punches
SET attendance_date = LEFT(occurred_at, 10)
WHERE attendance_date IS NULL;

-- 5. Bulk shift change batches & effective-dated employee shift assignments
IF OBJECT_ID(N'dbo.bulk_shift_change_batches', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.bulk_shift_change_batches (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    company_id NVARCHAR(64) NOT NULL,
    tenant_id NVARCHAR(64) NOT NULL,
    effective_from NVARCHAR(10) NOT NULL,
    target_shift_id NVARCHAR(64) NOT NULL,
    target_weekly_off_json NVARCHAR(MAX) NULL,
    affected_count INT NOT NULL CONSTRAINT df_bscb_count DEFAULT 0,
    reason NVARCHAR(500) NOT NULL,
    idempotency_key NVARCHAR(128) NULL,
    created_by NVARCHAR(64) NOT NULL,
    created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_bscb_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT fk_bscb_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id)
  );
END;

IF OBJECT_ID(N'dbo.employee_shift_assignments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.employee_shift_assignments (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    company_id NVARCHAR(64) NOT NULL,
    employee_id NVARCHAR(64) NOT NULL,
    effective_from NVARCHAR(10) NOT NULL,
    effective_to NVARCHAR(10) NULL,
    shift_master_id NVARCHAR(64) NOT NULL,
    weekly_off_json NVARCHAR(MAX) NULL,
    batch_id NVARCHAR(64) NULL,
    reason NVARCHAR(500) NOT NULL,
    created_by NVARCHAR(64) NOT NULL,
    created_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_esa_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT fk_esa_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
    CONSTRAINT fk_esa_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id)
  );
END;

IF OBJECT_ID(N'dbo.qr_kiosk_nonces', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.qr_kiosk_nonces (
    id NVARCHAR(64) NOT NULL PRIMARY KEY,
    company_id NVARCHAR(64) NOT NULL,
    site_id NVARCHAR(64) NOT NULL,
    employee_id NVARCHAR(64) NOT NULL,
    nonce NVARCHAR(128) NOT NULL,
    window_bucket BIGINT NOT NULL,
    used_at DATETIMEOFFSET(3) NOT NULL CONSTRAINT df_qkn_used DEFAULT SYSUTCDATETIME(),
    CONSTRAINT fk_qkn_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id),
    CONSTRAINT fk_qkn_employee FOREIGN KEY (employee_id) REFERENCES dbo.employees(id),
    CONSTRAINT uq_qr_kiosk_nonce_emp UNIQUE (company_id, employee_id, nonce)
  );
END;

-- 6. Composite indexes
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_punches_company_att_date_review' AND object_id = OBJECT_ID(N'dbo.punches')
)
  CREATE INDEX idx_punches_company_att_date_review ON dbo.punches (company_id, attendance_date, review_status);

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_punches_company_emp_occurred' AND object_id = OBJECT_ID(N'dbo.punches')
)
  CREATE INDEX idx_punches_company_emp_occurred ON dbo.punches (company_id, employee_id, occurred_at);

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_esa_company_emp_eff' AND object_id = OBJECT_ID(N'dbo.employee_shift_assignments')
)
  CREATE INDEX idx_esa_company_emp_eff ON dbo.employee_shift_assignments (company_id, employee_id, effective_from, effective_to);

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_bscb_company_created' AND object_id = OBJECT_ID(N'dbo.bulk_shift_change_batches')
)
  CREATE INDEX idx_bscb_company_created ON dbo.bulk_shift_change_batches (company_id, created_at DESC);

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = N'idx_qkn_site_bucket' AND object_id = OBJECT_ID(N'dbo.qr_kiosk_nonces')
)
  CREATE INDEX idx_qkn_site_bucket ON dbo.qr_kiosk_nonces (company_id, site_id, window_bucket);
GO
