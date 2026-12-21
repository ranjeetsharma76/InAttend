# Legacy cleanup procedures: no-RLS review

These 28 legacy procedures are blocked by the single-organization effective-permissions audit. Do not grant them for the no-RLS runtime. An existing installation needs its actual direct, role-inherited, schema and public grants inspected and revoked through an approved deployment. The production gate remains closed.

Source references below are textual leads only. A blank entry does not establish that a procedure is unused; dynamic SQL, signed modules and transitive dependencies need independent inspection. No real production identities were queried.

| Procedure | Server references requiring review |
| --- | --- |
| `dbo.inattend_revoke_device_credential` | `server/app.js` |
| `dbo.inattend_invalidate_password_resets` | No textual server match |
| `dbo.inattend_delete_user_mfa` | `server/security-governance.js` |
| `dbo.inattend_revoke_role_assignment` | No textual server match |
| `dbo.inattend_revoke_user_role_grant` | No textual server match |
| `dbo.inattend_delete_alert_deliveries` | `server/analytics-alerts.js` |
| `dbo.inattend_delete_asset_events` | `server/enterprise-ops.js` |
| `dbo.inattend_delete_alert_rules_by_channel` | `server/analytics-alerts.js` |
| `dbo.inattend_delete_alert_rule` | `server/analytics-alerts.js` |
| `dbo.inattend_delete_alert_channel` | `server/analytics-alerts.js` |
| `dbo.inattend_delete_leave_holiday` | `server/app.js` |
| `dbo.inattend_delete_company_asset` | `server/enterprise-ops.js` |
| `dbo.inattend_delete_leave_type` | `server/leave-balances.js` |
| `dbo.inattend_delete_device_employee_mappings` | No textual server match |
| `dbo.inattend_delete_site_time_zones` | `server/organization.js` |
| `dbo.inattend_delete_site` | `server/organization.js` |
| `dbo.inattend_delete_org_master` | `server/organization.js` |
| `dbo.inattend_delete_reporting_line` | `server/organization.js` |
| `dbo.inattend_delete_payroll_export_template` | `server/payroll-export-templates.js` |
| `dbo.inattend_delete_pt_state_slabs` | `server/payroll-leave-automation.js` |
| `dbo.inattend_delete_salary_component` | `server/salary-payroll.js` |
| `dbo.inattend_delete_salary_template` | `server/salary-payroll.js` |
| `dbo.inattend_delete_company_ip_allowlist` | `server/security-governance.js` |
| `dbo.inattend_delete_shift_master` | `server/shift-masters.js` |
| `dbo.inattend_delete_company_announcement` | `server/workplace-suite.js` |
| `dbo.inattend_delete_import_mapping_profile` | `server/modules/imports/mappingProfilesRoutes.js` |
| `dbo.inattend_delete_external_code_mapping` | `server/modules/integrations/codeMappingsRoutes.js` |
| `dbo.inattend_delete_integration_connection` | `server/modules/integrations/connectionsRoutes.js` |
