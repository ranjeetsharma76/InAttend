// These legacy signed cleanup procedures have not been approved for the no-RLS
// single-organization runtime. Do not infer safety from this list alone.
export const SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP=Object.freeze([
 'inattend_revoke_device_credential','inattend_invalidate_password_resets','inattend_delete_user_mfa',
 'inattend_revoke_role_assignment','inattend_revoke_user_role_grant','inattend_delete_alert_deliveries','inattend_delete_asset_events',
 'inattend_delete_alert_rules_by_channel','inattend_delete_alert_rule','inattend_delete_alert_channel','inattend_delete_leave_holiday',
 'inattend_delete_company_asset','inattend_delete_leave_type','inattend_delete_device_employee_mappings','inattend_delete_site_time_zones',
 'inattend_delete_site','inattend_delete_org_master','inattend_delete_reporting_line','inattend_delete_payroll_export_template',
 'inattend_delete_pt_state_slabs','inattend_delete_salary_component','inattend_delete_salary_template','inattend_delete_company_ip_allowlist',
 'inattend_delete_shift_master','inattend_delete_company_announcement','inattend_delete_import_mapping_profile',
 'inattend_delete_external_code_mapping','inattend_delete_integration_connection'
]);
