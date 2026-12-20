-- Migration 0093: Complete zero-DELETE session lifecycle variants (PostgreSQL pair).
-- Zero automatic GRANTs issued.
CREATE OR REPLACE FUNCTION public.inattend_revoke_session_by_id(p_session_id TEXT, p_company_id TEXT, p_user_id TEXT DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.sessions s
  USING public.users u
  WHERE s.user_id = u.id
    AND s.session_id = p_session_id
    AND u.company_id = p_company_id
    AND (p_user_id IS NULL OR s.user_id = p_user_id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_session_by_id(TEXT, TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_revoke_other_sessions(p_user_id TEXT, p_company_id TEXT, p_keep_token_hash TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.sessions s
  USING public.users u
  WHERE s.user_id = u.id
    AND s.user_id = p_user_id
    AND u.company_id = p_company_id
    AND s.token_hash <> p_keep_token_hash;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_other_sessions(TEXT, TEXT, TEXT) FROM PUBLIC;
