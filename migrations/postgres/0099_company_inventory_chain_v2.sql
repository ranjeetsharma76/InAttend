-- Migration 0099: Versioned v2 company inventory attestation chain (PostgreSQL pair).
-- Note: Live PostgreSQL trigger/privilege verification awaits a live PostgreSQL server.
CREATE TABLE IF NOT EXISTS inattend_company_inventory_chain_v2 (
  attestation_id VARCHAR(64) PRIMARY KEY REFERENCES inattend_company_inventory_attestations(id),
  format_version INTEGER NOT NULL CHECK (format_version = 2),
  sequence_no BIGINT NOT NULL UNIQUE CHECK (sequence_no >= 1),
  change_version_at BIGINT NOT NULL CHECK (change_version_at >= 0),
  inv_cert_thumbprint VARCHAR(64) NOT NULL,
  previous_entry_hash VARCHAR(64) NULL,
  entry_hash VARCHAR(64) NOT NULL
);

DROP TRIGGER IF EXISTS tr_inattend_cic2_append_only ON inattend_company_inventory_chain_v2;
CREATE TRIGGER tr_inattend_cic2_append_only
  BEFORE UPDATE OR DELETE ON inattend_company_inventory_chain_v2
  FOR EACH ROW EXECUTE FUNCTION inattend_block_attestation_mutation();
