-- Migration 0089: Pre-auth discovery, tenant readiness audit, device credential revoke,
-- and additive sessions.company_id column (PostgreSQL pair).
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS company_id VARCHAR(64);
-- @batch
UPDATE public.sessions s SET company_id = u.company_id FROM public.users u WHERE u.id = s.user_id AND s.company_id IS NULL;
-- @batch
CREATE INDEX IF NOT EXISTS idx_sessions_company_expires ON public.sessions (company_id, expires_at);
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_login(p_username TEXT)
RETURNS TABLE(id VARCHAR, company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT u.id, u.company_id FROM public.users u WHERE u.username = p_username;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_login(TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_session(p_token_hash TEXT, p_now_iso TEXT)
RETURNS TABLE(id VARCHAR, company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT u.id, u.company_id FROM public.sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash AND s.expires_at > p_now_iso;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_session(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_logout(p_token_hash TEXT)
RETURNS TABLE(id VARCHAR, company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT u.id, u.company_id FROM public.sessions s JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_logout(TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_role_companies(p_user_id TEXT)
RETURNS TABLE(company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT DISTINCT r.company_id FROM public.role_assignments r WHERE r.user_id = p_user_id;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_role_companies(TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_revoke_device_credential(p_device_id TEXT, p_company_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.device_credentials WHERE device_id = p_device_id AND company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_device_credential(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_audit_tenant_readiness()
RETURNS TABLE(companies BIGINT, unassigned_companies BIGINT, inactive_tenant_companies BIGINT, legacy_shared_flags BIGINT, v2_flag_rows BIGINT, shared_code_mappings BIGINT, shared_integrations BIGINT, shared_flag_audits BIGINT, fk_tmf_tenant_target TEXT)
LANGUAGE sql SECURITY DEFINER AS $$
  SELECT
    (SELECT COUNT(*) FROM public.companies),
    (SELECT COUNT(*) FROM public.companies c LEFT JOIN public.inattend_company_tenants m ON m.company_id = c.id WHERE m.company_id IS NULL),
    (SELECT COUNT(*) FROM public.companies c JOIN public.inattend_company_tenants m ON m.company_id = c.id LEFT JOIN public.inattend_tenants t ON t.id = m.tenant_id WHERE t.id IS NULL OR t.status <> 'Active'),
    (SELECT COUNT(*) FROM public.tenant_module_flags WHERE company_id IS NULL),
    (SELECT COUNT(*) FROM public.tenant_module_flags_v2),
    (SELECT COUNT(*) FROM public.external_code_mappings WHERE company_id IS NULL),
    (SELECT COUNT(*) FROM public.integration_connections WHERE company_id IS NULL),
    (SELECT COUNT(*) FROM public.module_flag_audit WHERE company_id IS NULL),
    (SELECT rt.relname::TEXT FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class st ON st.oid = c.conrelid JOIN pg_catalog.pg_attribute sa ON sa.attrelid = st.oid AND sa.attnum = ANY(c.conkey) JOIN pg_catalog.pg_class rt ON rt.oid = c.confrelid WHERE c.contype = 'f' AND st.relname = 'tenant_module_flags' AND sa.attname = 'tenant_id' LIMIT 1);
$$;
REVOKE ALL ON FUNCTION public.inattend_audit_tenant_readiness() FROM PUBLIC;
