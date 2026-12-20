-- Ensure external_code_mappings partial unique indexes exist when provisioned via database.js.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ecm_tenant_company_code
  ON external_code_mappings (tenant_id, company_id, external_source, category, external_code)
  WHERE company_id IS NOT NULL;
-- @batch
CREATE UNIQUE INDEX IF NOT EXISTS uq_ecm_tenant_default_code
  ON external_code_mappings (tenant_id, external_source, category, external_code)
  WHERE company_id IS NULL;
