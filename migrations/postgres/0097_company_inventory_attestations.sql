-- Migration 0097: Append-only company inventory & counter reconciliation attestation log (PostgreSQL pair).
CREATE TABLE IF NOT EXISTS inattend_company_inventory_attestations (
  id VARCHAR(64) PRIMARY KEY,
  company_count BIGINT NOT NULL CHECK (company_count >= 0),
  counter_before BIGINT NOT NULL CHECK (counter_before >= 0),
  counter_after BIGINT NOT NULL CHECK (counter_after >= 0),
  inventory_hash VARCHAR(64) NOT NULL,
  actor_name VARCHAR(260) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  trigger_cert_thumbprint VARCHAR(64) NOT NULL,
  reconciled_at VARCHAR(40) NOT NULL,
  previous_attestation_id VARCHAR(64) NULL
);
