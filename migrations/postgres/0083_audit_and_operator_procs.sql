-- Staged read-only aggregate audit functions for tables revoked from PUBLIC in 0073 and 0080.
-- Does NOT grant access automatically; grant EXECUTE explicitly to reviewed audit/operator roles.
CREATE OR REPLACE FUNCTION inattend_audit_tenant_registry_summary()
RETURNS TABLE(
  total_tenants bigint,
  active_tenants bigint,
  non_active_tenants bigint,
  company_mappings bigint,
  unmapped_companies bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    (SELECT COUNT(*) FROM inattend_tenants)::bigint,
    (SELECT COUNT(*) FROM inattend_tenants WHERE status = 'Active')::bigint,
    (SELECT COUNT(*) FROM inattend_tenants WHERE status <> 'Active')::bigint,
    (SELECT COUNT(*) FROM inattend_company_tenants)::bigint,
    (SELECT COUNT(*) FROM companies c WHERE NOT EXISTS (SELECT 1 FROM inattend_company_tenants m WHERE m.company_id = c.id))::bigint;
$$;
-- @batch
REVOKE ALL ON FUNCTION inattend_audit_tenant_registry_summary() FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION inattend_audit_flag_staging_summary()
RETURNS TABLE(
  staged_flag_rows bigint,
  checkpoint_count bigint,
  cutover_events bigint,
  rollback_events bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    (SELECT COUNT(*) FROM tenant_module_flags_v2)::bigint,
    (SELECT COUNT(*) FROM module_flag_cutover_checkpoints)::bigint,
    (SELECT COUNT(*) FROM module_flag_cutover_events WHERE event_type = 'CUTOVER')::bigint,
    (SELECT COUNT(*) FROM module_flag_cutover_events WHERE event_type = 'ROLLBACK')::bigint;
$$;
-- @batch
REVOKE ALL ON FUNCTION inattend_audit_flag_staging_summary() FROM PUBLIC;
