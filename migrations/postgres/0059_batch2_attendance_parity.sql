-- Migration 0059: Batch 2 P0 Competitive Parity (PostgreSQL)
-- Covers: Punch Modes, Auto-Break Engine, Anti-Spoofing & Device Binding,
-- Private Selfies, Bulk Shift Changes, and 45s Rotating QR Kiosk.
-- Manual paired migration (zero runtime DDL in application code).

-- 1. Attendance Policy & Shift Master columns
ALTER TABLE attendance_policies
  ADD COLUMN IF NOT EXISTS punch_mode VARCHAR(24) NOT NULL DEFAULT 'FIRST_LAST',
  ADD COLUMN IF NOT EXISTS auto_break_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS break_threshold_minutes INTEGER NOT NULL DEFAULT 360,
  ADD COLUMN IF NOT EXISTS geofence_max_accuracy_m INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE shift_masters
  ADD COLUMN IF NOT EXISTS punch_mode VARCHAR(24) NOT NULL DEFAULT 'FIRST_LAST',
  ADD COLUMN IF NOT EXISTS auto_break_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS break_threshold_minutes INTEGER NOT NULL DEFAULT 360,
  ADD COLUMN IF NOT EXISTS geofence_max_accuracy_m INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

-- 2. Employee device binding columns (employees.row_version added in 0057)
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS primary_device_id VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS device_bound_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS device_reset_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS device_last_reset_by VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS device_last_reset_at TIMESTAMPTZ NULL;

-- 3. Punch telemetry, geofence anti-spoofing, private selfie key & review queue
ALTER TABLE punches
  ADD COLUMN IF NOT EXISTS attendance_date VARCHAR(10) NULL,
  ADD COLUMN IF NOT EXISTS capture_method VARCHAR(32) NOT NULL DEFAULT 'WEB',
  ADD COLUMN IF NOT EXISTS device_id VARCHAR(128) NULL,
  ADD COLUMN IF NOT EXISTS is_mock_location BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS gps_accuracy_m INTEGER NULL,
  ADD COLUMN IF NOT EXISTS outside_geofence_m INTEGER NULL,
  ADD COLUMN IF NOT EXISTS selfie_object_key VARCHAR(255) NULL,
  ADD COLUMN IF NOT EXISTS review_status VARCHAR(24) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS review_flags_json TEXT NULL,
  ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS review_note VARCHAR(500) NULL,
  ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;

UPDATE punches
SET attendance_date = SUBSTR(occurred_at, 1, 10)
WHERE attendance_date IS NULL;

-- 4. Bulk shift change batches & effective-dated employee shift assignments
CREATE TABLE IF NOT EXISTS bulk_shift_change_batches (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  effective_from VARCHAR(10) NOT NULL,
  target_shift_id VARCHAR(64) NOT NULL,
  target_weekly_off_json TEXT NULL,
  affected_count INTEGER NOT NULL DEFAULT 0,
  reason VARCHAR(500) NOT NULL,
  idempotency_key VARCHAR(128) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_bscb_company FOREIGN KEY (company_id) REFERENCES companies(id)
);

CREATE TABLE IF NOT EXISTS employee_shift_assignments (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  effective_from VARCHAR(10) NOT NULL,
  effective_to VARCHAR(10) NULL,
  shift_master_id VARCHAR(64) NOT NULL,
  weekly_off_json TEXT NULL,
  batch_id VARCHAR(64) NULL,
  reason VARCHAR(500) NOT NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_esa_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_esa_employee FOREIGN KEY (employee_id) REFERENCES employees(id)
);

-- 5. Rotating QR kiosk anti-replay nonces
CREATE TABLE IF NOT EXISTS qr_kiosk_nonces (
  id VARCHAR(64) PRIMARY KEY,
  company_id VARCHAR(64) NOT NULL,
  site_id VARCHAR(64) NOT NULL,
  employee_id VARCHAR(64) NOT NULL,
  nonce VARCHAR(128) NOT NULL,
  window_bucket BIGINT NOT NULL,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_qkn_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_qkn_employee FOREIGN KEY (employee_id) REFERENCES employees(id),
  CONSTRAINT uq_qr_kiosk_nonce_emp UNIQUE (company_id, employee_id, nonce)
);

-- 6. Composite indexes
CREATE INDEX IF NOT EXISTS idx_punches_company_att_date_review
  ON punches (company_id, attendance_date, review_status);

CREATE INDEX IF NOT EXISTS idx_punches_company_emp_occurred
  ON punches (company_id, employee_id, occurred_at);

CREATE INDEX IF NOT EXISTS idx_esa_company_emp_eff
  ON employee_shift_assignments (company_id, employee_id, effective_from, effective_to);

CREATE INDEX IF NOT EXISTS idx_bscb_company_created
  ON bulk_shift_change_batches (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_qkn_site_bucket
  ON qr_kiosk_nonces (company_id, site_id, window_bucket);
