-- Staged operator functions for module-flags v2 tables revoked from PUBLIC in 0080.
-- Does NOT cut over the application and issues ZERO automatic GRANTs.
CREATE OR REPLACE FUNCTION inattend_operator_flag_diff_summary()
RETURNS TABLE(
  legacy_rows bigint,
  staged_rows bigint,
  missing_in_v2 bigint,
  extra_in_v2 bigint,
  value_diffs bigint,
  in_sync integer
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH counts AS (
    SELECT
      (SELECT COUNT(*) FROM tenant_module_flags)::bigint AS legacy_rows,
      (SELECT COUNT(*) FROM tenant_module_flags_v2)::bigint AS staged_rows,
      (SELECT COUNT(*) FROM tenant_module_flags l WHERE NOT EXISTS (SELECT 1 FROM tenant_module_flags_v2 v WHERE v.id = l.id))::bigint AS missing_in_v2,
      (SELECT COUNT(*) FROM tenant_module_flags_v2 v WHERE NOT EXISTS (SELECT 1 FROM tenant_module_flags l WHERE l.id = v.id))::bigint AS extra_in_v2,
      (
        SELECT COUNT(*) FROM tenant_module_flags l
        JOIN tenant_module_flags_v2 v ON v.id = l.id
        WHERE l.tenant_id <> v.tenant_id
           OR COALESCE(l.company_id, '') <> COALESCE(v.company_id, '')
           OR l.module_key <> v.module_key
           OR l.is_entitled <> v.is_entitled
           OR l.is_enabled <> v.is_enabled
           OR COALESCE(l.mode_code, '') <> COALESCE(v.mode_code, '')
           OR COALESCE(l.effective_from, '') <> COALESCE(v.effective_from, '')
           OR COALESCE(l.disabled_reason, '') <> COALESCE(v.disabled_reason, '')
           OR l.row_version <> v.row_version
      )::bigint AS value_diffs
  )
  SELECT legacy_rows, staged_rows, missing_in_v2, extra_in_v2, value_diffs,
         CASE WHEN missing_in_v2 = 0 AND extra_in_v2 = 0 AND value_diffs = 0 THEN 1 ELSE 0 END
  FROM counts;
$$;
-- @batch
REVOKE ALL ON FUNCTION inattend_operator_flag_diff_summary() FROM PUBLIC;
