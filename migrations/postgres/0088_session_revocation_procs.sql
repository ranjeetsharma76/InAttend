-- Migration 0088: Narrow SECURITY DEFINER session revocation & pruning functions (PostgreSQL pair).
CREATE OR REPLACE FUNCTION public.inattend_revoke_session(p_token_hash TEXT, p_user_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.sessions WHERE token_hash = p_token_hash AND user_id = p_user_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_session(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_revoke_user_sessions(p_user_id TEXT, p_company_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.sessions s USING public.users u
  WHERE s.user_id = u.id AND s.user_id = p_user_id AND u.company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_user_sessions(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_prune_expired_sessions(p_cutoff TEXT, p_company_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.sessions s USING public.users u
  WHERE s.user_id = u.id AND s.expires_at <= p_cutoff AND u.company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_prune_expired_sessions(TEXT, TEXT) FROM PUBLIC;
