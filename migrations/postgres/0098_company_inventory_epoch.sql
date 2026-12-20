-- Migration 0098: Monotonic company inventory epoch counter + genuine hash-chained attestation (PostgreSQL pair).
-- Note: PostgreSQL trigger/privilege enforcement awaits live PostgreSQL verification.
CREATE TABLE IF NOT EXISTS inattend_company_inventory_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  change_version BIGINT NOT NULL CHECK (change_version >= 0),
  company_count BIGINT NOT NULL CHECK (company_count >= 0),
  updated_at VARCHAR(40) NOT NULL
);

INSERT INTO inattend_company_inventory_state (id, change_version, company_count, updated_at)
SELECT 1, 0, COUNT(*), TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM companies
WHERE NOT EXISTS (SELECT 1 FROM inattend_company_inventory_state WHERE id = 1);

CREATE TABLE IF NOT EXISTS inattend_company_inventory_chain (
  attestation_id VARCHAR(64) PRIMARY KEY REFERENCES inattend_company_inventory_attestations(id),
  sequence_no BIGINT NOT NULL UNIQUE CHECK (sequence_no >= 1),
  change_version_at BIGINT NOT NULL CHECK (change_version_at >= 0),
  previous_entry_hash VARCHAR(64) NULL,
  entry_hash VARCHAR(64) NOT NULL
);

CREATE OR REPLACE FUNCTION inattend_block_attestation_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Company inventory attestations are append-only.';
END;
$$;

DROP TRIGGER IF EXISTS tr_inattend_cia_append_only ON inattend_company_inventory_attestations;
CREATE TRIGGER tr_inattend_cia_append_only
  BEFORE UPDATE OR DELETE ON inattend_company_inventory_attestations
  FOR EACH ROW EXECUTE FUNCTION inattend_block_attestation_mutation();

DROP TRIGGER IF EXISTS tr_inattend_cic_append_only ON inattend_company_inventory_chain;
CREATE TRIGGER tr_inattend_cic_append_only
  BEFORE UPDATE OR DELETE ON inattend_company_inventory_chain
  FOR EACH ROW EXECUTE FUNCTION inattend_block_attestation_mutation();
