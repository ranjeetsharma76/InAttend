-- Migration 0100: Immutable checkpoint table for transitioning v1-only attestation history to v2 (PostgreSQL pair).
-- Note: Live PostgreSQL trigger/privilege verification awaits a live PostgreSQL server.
CREATE TABLE IF NOT EXISTS inattend_company_inventory_v2_checkpoints (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  v1_head_sequence_no BIGINT NOT NULL CHECK (v1_head_sequence_no >= 1),
  v1_head_attestation_id VARCHAR(64) NOT NULL REFERENCES inattend_company_inventory_attestations(id),
  v1_head_entry_hash VARCHAR(64) NOT NULL,
  v2_genesis_attestation_id VARCHAR(64) NOT NULL REFERENCES inattend_company_inventory_attestations(id),
  v2_genesis_sequence_no BIGINT NOT NULL,
  recorded_at VARCHAR(40) NOT NULL,
  CONSTRAINT ck_cic2cp_seq CHECK (v2_genesis_sequence_no = v1_head_sequence_no + 1)
);

DROP TRIGGER IF EXISTS tr_inattend_cic2cp_append_only ON inattend_company_inventory_v2_checkpoints;
CREATE TRIGGER tr_inattend_cic2cp_append_only
  BEFORE UPDATE OR DELETE ON inattend_company_inventory_v2_checkpoints
  FOR EACH ROW EXECUTE FUNCTION inattend_block_attestation_mutation();
