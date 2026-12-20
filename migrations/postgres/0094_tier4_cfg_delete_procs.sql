-- Migration 0094: Tier 4 config/master/integration zero-DELETE functions (PostgreSQL pair).
-- Zero automatic GRANTs issued.
CREATE OR REPLACE FUNCTION public.inattend_delete_alert_rules_by_channel(p_channel_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.alert_rules WHERE channel_id=p_channel_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_alert_rules_by_channel(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_alert_rule(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.alert_rules WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_alert_rule(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_alert_channel(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.alert_channels WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_alert_channel(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_leave_holiday(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.leave_holidays WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_leave_holiday(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_company_asset(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.company_assets WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_company_asset(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_leave_type(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.leave_types WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_leave_type(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_device_employee_mappings(p_employee_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.device_employee_mappings WHERE employee_id=p_employee_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_device_employee_mappings(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_site_time_zones(p_site_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.site_time_zones WHERE site_id=p_site_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_site_time_zones(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_site(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.sites WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_site(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_org_master(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.org_masters WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_org_master(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_reporting_line(p_employee_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.reporting_lines WHERE employee_id=p_employee_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_reporting_line(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_payroll_export_template(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.payroll_export_templates WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_payroll_export_template(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_pt_state_slabs(p_state_code TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.pt_state_slabs WHERE state_code=p_state_code AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_pt_state_slabs(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_salary_component(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.salary_components WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_salary_component(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_salary_template(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.salary_templates WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_salary_template(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_company_ip_allowlist(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.company_ip_allowlist WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_company_ip_allowlist(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_shift_master(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.shift_masters WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_shift_master(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_company_announcement(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.company_announcements WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_company_announcement(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_import_mapping_profile(p_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.import_mapping_profiles WHERE id=p_id AND company_id=p_company_id; GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_import_mapping_profile(TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_external_code_mapping(p_id TEXT, p_tenant_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.external_code_mappings WHERE id=p_id AND tenant_id=p_tenant_id AND (company_id IS NULL OR company_id=p_company_id); GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_external_code_mapping(TEXT, TEXT, TEXT) FROM PUBLIC;
-- @batch
CREATE OR REPLACE FUNCTION public.inattend_delete_integration_connection(p_id TEXT, p_tenant_id TEXT, p_company_id TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v_c INTEGER; BEGIN DELETE FROM public.integration_connections WHERE id=p_id AND tenant_id=p_tenant_id AND (company_id IS NULL OR company_id=p_company_id); GET DIAGNOSTICS v_c=ROW_COUNT; RETURN v_c; END; $$;
REVOKE ALL ON FUNCTION public.inattend_delete_integration_connection(TEXT, TEXT, TEXT) FROM PUBLIC;
