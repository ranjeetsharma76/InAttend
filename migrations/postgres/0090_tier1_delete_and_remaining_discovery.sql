-- Migration 0090: Complete Tier 1 zero-DELETE auth cleanup (password_reset_tokens, user_mfa)
-- and remaining pre-auth discovery functions (PostgreSQL pair).
-- Zero automatic GRANTs issued.
CREATE OR REPLACE FUNCTION public.inattend_invalidate_password_resets(p_user_id TEXT, p_company_id TEXT, p_unused_only BOOLEAN DEFAULT TRUE)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.password_reset_tokens
  WHERE user_id = p_user_id
    AND company_id = p_company_id
    AND (NOT p_unused_only OR used_at IS NULL);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_invalidate_password_resets(TEXT, TEXT, BOOLEAN) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_user_mfa(p_user_id TEXT, p_company_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.user_mfa WHERE user_id = p_user_id AND company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_delete_user_mfa(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_reset(p_token_hash TEXT)
RETURNS TABLE(id VARCHAR, company_id VARCHAR, user_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT t.id, t.company_id, t.user_id FROM public.password_reset_tokens t WHERE t.token_hash = p_token_hash LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_reset(TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_device(p_token_hash TEXT)
RETURNS TABLE(device_id VARCHAR, company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT dc.device_id, dc.company_id FROM public.device_credentials dc WHERE dc.token_hash = p_token_hash;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_device(TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_recovery_username(p_username TEXT)
RETURNS TABLE(id VARCHAR, company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT u.id, u.company_id FROM public.users u WHERE LOWER(u.username) = LOWER(p_username) AND COALESCE(u.status, 'Active') = 'Active';
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_recovery_username(TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_discover_recovery_email(p_email TEXT)
RETURNS TABLE(id VARCHAR, company_id VARCHAR) LANGUAGE sql SECURITY DEFINER AS $$
  SELECT u.id, u.company_id
  FROM public.users u
  JOIN public.employee_accounts ea ON ea.user_id = u.id AND ea.company_id = u.company_id
  JOIN public.employees e ON e.id = ea.employee_id AND e.company_id = ea.company_id
  WHERE LOWER(e.email) = LOWER(p_email) AND COALESCE(u.status, 'Active') = 'Active'
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.inattend_discover_recovery_email(TEXT) FROM PUBLIC;
