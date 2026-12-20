-- Migration 0091: Zero-DELETE RBAC revocation functions (role_assignments, user_role_grants)
-- and Tier 5 cleanup functions (alert_deliveries, asset_events) (PostgreSQL pair).
-- Zero automatic GRANTs issued.
CREATE OR REPLACE FUNCTION public.inattend_revoke_role_assignment(p_user_id TEXT, p_company_id TEXT, p_role TEXT DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.role_assignments
  WHERE user_id = p_user_id
    AND company_id = p_company_id
    AND (p_role IS NULL OR role = p_role);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_role_assignment(TEXT, TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_revoke_user_role_grant(p_user_id TEXT, p_company_id TEXT, p_role TEXT DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.user_role_grants
  WHERE user_id = p_user_id
    AND company_id = p_company_id
    AND (p_role IS NULL OR role = p_role);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_revoke_user_role_grant(TEXT, TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_alert_deliveries(p_channel_id TEXT, p_company_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.alert_deliveries WHERE channel_id = p_channel_id AND company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_delete_alert_deliveries(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_asset_events(p_asset_id TEXT, p_company_id TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_count INTEGER;
BEGIN
  DELETE FROM public.asset_events WHERE asset_id = p_asset_id AND company_id = p_company_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.inattend_delete_asset_events(TEXT, TEXT) FROM PUBLIC;
