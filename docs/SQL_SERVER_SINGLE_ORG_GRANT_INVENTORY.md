# SQL Server single-organization grant review inventory

Disposable SQL Server catalog snapshot taken before migration 0113. This is triage, not an approved grant list; the scoped reset grant candidate has since changed. Source matches are textual and can include comments or indirect references; missing matches do not prove an object is unused. Evaluate enabled routes, SQL module dependencies and effective permissions before granting anything. Production and workflow gates remain closed; 0068 is deferred.

Catalog objects: 229. Outside the candidate: 189; 175 have textual server references and 14 have none.

| Object | Type | Server source references |
| --- | --- | --- |
| `dbo.alert_channels` | U | `server/analytics-alerts.js`, `server/database.js` |
| `dbo.alert_deliveries` | U | `server/analytics-alerts.js`, `server/database.js` |
| `dbo.alert_rules` | U | `server/analytics-alerts.js`, `server/database.js` |
| `dbo.alert_scheduler_config` | U | `server/analytics-alerts.js`, `server/bootstrap-discovery.js`, `server/database.js`, `server/mssql-single-org-discovery.js`, `server/scoped-auth-discovery.js` |
| `dbo.approval_workflow_rules` | U | `server/database.js`, `server/enterprise-ops.js` |
| `dbo.asset_events` | U | `server/database.js`, `server/enterprise-ops.js` |
| `dbo.attendance_daily` | U | `server/database.js`, `server/modules/digest/previewRoutes.js`, `server/modules/imports/backfillDatasetsEngine.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/integrations/exportTemplates.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js` |
| `dbo.attendance_outcome_confirmation_voids` | U | `server/modules/attendance/outcomeRoutes.js`, `server/modules/attendance/outcomeVoidMigration.js`, `server/modules/attendance/payrollOutcomes.js`, `server/modules/digest/previewRoutes.js` |
| `dbo.attendance_outcome_confirmations` | U | `server/modules/attendance/outcomeMigration.js`, `server/modules/attendance/outcomeRoutes.js`, `server/modules/attendance/outcomeVoidMigration.js`, `server/modules/attendance/payrollOutcomes.js`, `server/modules/digest/previewRoutes.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js` |
| `dbo.attendance_policies` | U | `server/attendance-policy.js`, `server/database.js`, `server/modules/attendance/punchReviewRoutes.js`, `server/modules/attendance/punchService.js`, `server/seed-realistic.js` |
| `dbo.attendance_reviews` | U | `server/attendance-policy.js`, `server/database.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/payroll-drafts.js` |
| `dbo.backup_schedules` | U | `server/bulk-imports-backups.js`, `server/dashboards.js`, `server/database.js`, `server/scheduler.js` |
| `dbo.bulk_shift_change_batches` | U | `server/database.js`, `server/modules/attendance/bulkShiftRoutes.js`, `server/modules/attendance/tenantDataReadiness.js` |
| `dbo.company_announcements` | U | `server/database.js`, `server/workplace-suite.js` |
| `dbo.company_assets` | U | `server/database.js`, `server/enterprise-ops.js`, `server/lifecycle-compliance.js`, `server/modules/flags/flagsValidation.js`, `server/organization.js`, `server/statutory-finance.js` |
| `dbo.company_policies` | U | `server/app.js`, `server/bulk-imports-backups.js`, `server/database.js`, `server/lifecycle-compliance.js`, `server/workplace-suite.js` |
| `dbo.company_user_preferences` | U | `server/modules/attendance/companyPreferencesMigration.js`, `server/preferences.js` |
| `dbo.compensation_arrears_queue` | U | `server/compensation-revisions.js`, `server/database.js`, `server/salary-payroll.js` |
| `dbo.compensation_revisions` | U | `server/analytics-alerts.js`, `server/compensation-revisions.js`, `server/database.js`, `server/modules/flags/flagsValidation.js`, `server/organization.js`, `server/salary-payroll.js` |
| `dbo.contractor_muster_logs` | U | `server/database.js`, `server/plant-shift-contractors.js` |
| `dbo.contractor_vendors` | U | `server/database.js`, `server/plant-shift-contractors.js` |
| `dbo.contractor_workers` | U | `server/database.js`, `server/plant-shift-contractors.js` |
| `dbo.device_credential_revocations` | U | `server/app.js`, `server/database.js` |
| `dbo.device_credentials` | U | `server/app.js`, `server/bootstrap-discovery.js`, `server/dashboards.js`, `server/database.js`, `server/device-events.js`, `server/mssql-single-org-discovery.js`, `server/scoped-auth-discovery.js`, `server/seed-realistic.js` |
| `dbo.device_employee_mappings` | U | `server/bulk-imports-backups.js`, `server/dashboards.js`, `server/database.js`, `server/device-events.js`, `server/device-mappings.js`, `server/lifecycle-compliance.js`, `server/organization.js`, `server/seed-realistic.js` |
| `dbo.device_event_log` | U | `server/app.js`, `server/dashboards.js`, `server/database.js`, `server/device-events.js`, `server/leave-enhancements.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/payroll-drafts.js`, `server/payroll-manual.js` |
| `dbo.device_events` | U | `server/dashboards.js`, `server/database.js`, `server/device-events.js` |
| `dbo.device_heartbeats` | U | `server/analytics-alerts.js`, `server/app.js`, `server/database.js`, `server/device-events.js`, `server/seed-realistic.js` |
| `dbo.device_mapping_history` | U | `server/bulk-imports-backups.js`, `server/database.js`, `server/device-events.js`, `server/device-mappings.js`, `server/site-scope.js` |
| `dbo.device_mapping_reviews` | U | `server/database.js`, `server/device-events.js` |
| `dbo.device_site_bindings` | U | `server/app.js`, `server/database.js`, `server/organization.js`, `server/seed-realistic.js` |
| `dbo.devices` | U | `server/access.js`, `server/analytics-alerts.js`, `server/app.js`, `server/bulk-imports-backups.js`, `server/company-settings.js`, `server/dashboards.js`, `server/database.js`, `server/device-events.js`, `server/device-mappings.js`, `server/field-kiosk.js`, `server/modules/attendance/qrKioskRoutes.js`, `server/modules/flags/requireModule.js`, `server/organization.js`, `server/plant-shift-contractors.js`, `server/seed-realistic.js`, `server/site-scope.js` |
| `dbo.digest_configs` | U | `server/bootstrap-discovery.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/digest/configRoutes.js`, `server/modules/digest/testRoutes.js`, `server/modules/digest/whatsappRoutes.js`, `server/modules/onboarding/migration.js`, `server/mssql-single-org-discovery.js`, `server/scoped-auth-discovery.js` |
| `dbo.digest_delivery_logs` | U | `server/modules/attendance/tenantDataReadiness.js`, `server/modules/digest/configRoutes.js`, `server/modules/digest/testRoutes.js`, `server/modules/digest/whatsappRoutes.js`, `server/modules/onboarding/migration.js` |
| `dbo.employee_documents` | U | `server/compensation-revisions.js`, `server/database.js`, `server/lifecycle-compliance.js`, `server/organization.js`, `server/workplace-suite.js` |
| `dbo.employee_loans` | U | `server/database.js`, `server/enterprise-ops.js`, `server/lifecycle-compliance.js`, `server/modules/attendance/financeApprovalPages.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerApprovalSummary.js`, `server/modules/flags/flagsValidation.js`, `server/organization.js`, `server/salary-payroll.js`, `server/workplace-suite.js` |
| `dbo.employee_salary_structures` | U | `server/analytics-alerts.js`, `server/bulk-imports-backups.js`, `server/compensation-revisions.js`, `server/database.js`, `server/lifecycle-compliance.js`, `server/organization.js`, `server/payroll-export-templates.js`, `server/payroll-leave-automation.js`, `server/salary-payroll.js`, `server/seed-realistic.js`, `server/statutory-finance.js`, `server/workplace-suite.js` |
| `dbo.employee_shift_assignments` | U | `server/database.js`, `server/modules/attendance/bulkShiftRoutes.js`, `server/modules/onboarding/siteWeeklyOff.js`, `server/modules/onboarding/starterShifts.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffImpact.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js` |
| `dbo.expense_claim_items` | U | `server/database.js`, `server/workplace-suite.js` |
| `dbo.expense_claims` | U | `server/analytics-alerts.js`, `server/app.js`, `server/database.js`, `server/enterprise-ops.js`, `server/modules/attendance/financeApprovalPages.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerApprovalSummary.js`, `server/modules/flags/flagsValidation.js`, `server/salary-payroll.js`, `server/workplace-suite.js` |
| `dbo.external_code_mappings` | U | `server/database.js`, `server/modules/attendance/externalCodeMappingsIndexesMigration.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/attendance/tenantReadinessProc.js`, `server/modules/integrations/codeMappingsHelper.js`, `server/modules/integrations/codeMappingsRoutes.js` |
| `dbo.fnf_settlements` | U | `server/database.js`, `server/lifecycle-compliance.js`, `server/modules/flags/flagsValidation.js`, `server/statutory-finance.js` |
| `dbo.helpdesk_comments` | U | `server/database.js`, `server/workplace-suite.js` |
| `dbo.helpdesk_tickets` | U | `server/app.js`, `server/database.js`, `server/workplace-suite.js` |
| `dbo.historical_payroll_summaries` | U | `server/database.js`, `server/modules/imports/backfillDatasetsEngine.js`, `server/modules/imports/batchImportRoutes.js` |
| `dbo.holiday_requests` | U | `server/app.js`, `server/dashboards.js`, `server/database.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerApprovalSummary.js`, `server/modules/attendance/managerOnBehalf.js`, `server/modules/flags/flagsValidation.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/optional-holidays.js`, `server/payroll-manual.js`, `server/payroll-policy.js`, `server/rosters.js`, `server/seed-realistic.js`, `server/self-service.js`, `server/site-attendance.js` |
| `dbo.import_mapping_profiles` | U | `server/database.js`, `server/modules/imports/mappingProfilesRoutes.js`, `server/modules/integrations/sftpSyncEngine.js` |
| `dbo.inattend_audit_flag_staging_summary` | P | No textual match |
| `dbo.inattend_audit_tenant_readiness` | P | `server/modules/attendance/tenantReadinessProc.js` |
| `dbo.inattend_audit_tenant_registry_summary` | P | No textual match |
| `dbo.inattend_bootstrap_admin_state` | U | No textual match |
| `dbo.inattend_bootstrap_counters` | U | No textual match |
| `dbo.inattend_bootstrap_counters_reconcile` | P | No textual match |
| `dbo.inattend_bootstrap_setup_state` | P | `server/app.js`, `server/bootstrap-discovery.js`, `server/database.js`, `server/mssql-single-org-routing.js` |
| `dbo.inattend_company_inventory_attestations` | U | No textual match |
| `dbo.inattend_company_inventory_chain` | U | No textual match |
| `dbo.inattend_company_inventory_chain_v2` | U | No textual match |
| `dbo.inattend_company_inventory_state` | U | No textual match |
| `dbo.inattend_company_inventory_v2_checkpoints` | U | No textual match |
| `dbo.inattend_company_principal_grants` | U | `server/modules/attendance/tenantDataReadiness.js` |
| `dbo.inattend_company_tenants` | U | `server/bootstrap-discovery.js`, `server/modules/attendance/moduleFlagsV2Migration.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/attendance/tenantReadinessProc.js`, `server/modules/attendance/trustedTenantMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js`, `server/modules/flags/networkFlagBackfill.js`, `server/modules/flags/sqliteFlagBackfill.js`, `server/modules/flags/sqliteFlagCheckpoint.js`, `server/mssql-single-org-audit-procedures.js`, `server/mssql-single-org-audit.js`, `server/mssql-single-org-evidence.js` |
| `dbo.inattend_delete_alert_channel` | P | `server/analytics-alerts.js` |
| `dbo.inattend_delete_alert_deliveries` | P | `server/analytics-alerts.js` |
| `dbo.inattend_delete_alert_rule` | P | `server/analytics-alerts.js` |
| `dbo.inattend_delete_alert_rules_by_channel` | P | `server/analytics-alerts.js` |
| `dbo.inattend_delete_asset_events` | P | `server/enterprise-ops.js` |
| `dbo.inattend_delete_company_announcement` | P | `server/workplace-suite.js` |
| `dbo.inattend_delete_company_asset` | P | `server/enterprise-ops.js` |
| `dbo.inattend_delete_company_ip_allowlist` | P | `server/security-governance.js` |
| `dbo.inattend_delete_device_employee_mappings` | P | `server/lifecycle-compliance.js` |
| `dbo.inattend_delete_external_code_mapping` | P | `server/modules/integrations/codeMappingsRoutes.js` |
| `dbo.inattend_delete_import_mapping_profile` | P | `server/modules/imports/mappingProfilesRoutes.js` |
| `dbo.inattend_delete_integration_connection` | P | `server/modules/integrations/connectionsRoutes.js` |
| `dbo.inattend_delete_leave_holiday` | P | `server/app.js` |
| `dbo.inattend_delete_leave_type` | P | `server/leave-balances.js` |
| `dbo.inattend_delete_org_master` | P | `server/organization.js` |
| `dbo.inattend_delete_payroll_export_template` | P | `server/payroll-export-templates.js` |
| `dbo.inattend_delete_pt_state_slabs` | P | `server/payroll-leave-automation.js` |
| `dbo.inattend_delete_reporting_line` | P | `server/organization.js` |
| `dbo.inattend_delete_salary_component` | P | `server/salary-payroll.js` |
| `dbo.inattend_delete_salary_template` | P | `server/salary-payroll.js` |
| `dbo.inattend_delete_shift_master` | P | `server/shift-masters.js` |
| `dbo.inattend_delete_site` | P | `server/organization.js` |
| `dbo.inattend_delete_site_time_zones` | P | `server/organization.js` |
| `dbo.inattend_delete_user_mfa` | P | `server/security-governance.js` |
| `dbo.inattend_discover_device` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_login` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_logout` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_recovery_email` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_recovery_username` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_reset` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_role_companies` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_discover_session` | P | `server/bootstrap-discovery.js` |
| `dbo.inattend_fm_has_cutover_event` | P | `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_insert_checkpoint` | P | `server/modules/attendance/flagMaintBoundaryMigration.js`, `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_insert_cutover_event` | P | `server/modules/attendance/flagMaintBoundaryMigration.js`, `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_insert_staged_flag` | P | `server/modules/attendance/flagMaintBoundaryMigration.js`, `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_read_checkpoint` | P | `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_read_memberships` | P | `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_read_staged_flags` | P | `server/modules/attendance/flagMaintRwProcsMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js` |
| `dbo.inattend_fm_v2_backfill_copy` | P | `server/modules/attendance/flagMaintBoundaryMigration.js`, `server/modules/flags/networkFlagBackfill.js` |
| `dbo.inattend_fm_v2_execute_rollback` | P | `server/modules/attendance/flagMaintBoundaryMigration.js`, `server/modules/attendance/flagMaintRollbackV3Migration.js` |
| `dbo.inattend_fm_v2_record_checkpoint` | P | `server/modules/attendance/flagMaintBoundaryMigration.js` |
| `dbo.inattend_fm_v3_execute_rollback` | P | `server/modules/attendance/flagMaintRollbackV3Migration.js`, `server/modules/attendance/flagMaintRollbackV4Migration.js` |
| `dbo.inattend_fm_v4_execute_rollback` | P | `server/modules/attendance/flagMaintRollbackV4Migration.js` |
| `dbo.inattend_fm_v5_execute_rollback` | P | `server/modules/attendance/flagMaintRollbackV5Migration.js` |
| `dbo.inattend_fm_v6_execute_rollback` | P | `server/modules/attendance/flagMaintRollbackV6Migration.js` |
| `dbo.inattend_fm_v6_operator_rollback` | P | `server/modules/attendance/flagMaintRollbackV6Migration.js` |
| `dbo.inattend_fm_v7_execute_cutover` | P | `server/modules/attendance/flagMaintCutoverV7Migration.js` |
| `dbo.inattend_fm_v7_record_checkpoint` | P | `server/modules/attendance/flagMaintCutoverV7Migration.js` |
| `dbo.inattend_fm_v8_execute_cutover` | P | `server/modules/attendance/flagOperatorV8Migration.js` |
| `dbo.inattend_fm_v8_operator_rollback` | P | `server/modules/attendance/flagOperatorV8Migration.js` |
| `dbo.inattend_fm_v8_record_checkpoint` | P | `server/modules/attendance/flagOperatorV8Migration.js`, `server/modules/flags/networkFlagCheckpoint.js` |
| `dbo.inattend_fm_v9_execute_cutover` | P | `server/modules/attendance/flagCutoverV9Migration.js` |
| `dbo.inattend_lock_flag_tables` | P | `server/modules/attendance/flagMaintLockProcMigration.js`, `server/modules/flags/networkFlagBackfill.js` |
| `dbo.inattend_operator_flag_diff_summary` | P | No textual match |
| `dbo.inattend_operator_record_flag_event` | P | No textual match |
| `dbo.inattend_period_overlap` | FN | No textual match |
| `dbo.inattend_prune_expired_sessions` | P | `server/auth-session-scope.js`, `server/dashboards.js` |
| `dbo.inattend_revoke_device_credential` | P | `server/app.js` |
| `dbo.inattend_revoke_other_sessions` | P | `server/access.js`, `server/self-service.js` |
| `dbo.inattend_revoke_role_assignment` | P | `server/access.js`, `server/lifecycle-compliance.js`, `server/organization.js`, `server/self-service.js` |
| `dbo.inattend_revoke_session_by_id` | P | `server/access.js`, `server/self-service.js` |
| `dbo.inattend_revoke_user_role_grant` | P | `server/lifecycle-compliance.js`, `server/self-service.js` |
| `dbo.inattend_sealed_time_match` | FN | No textual match |
| `dbo.inattend_sftp_tenant_members` | IF | `server/bootstrap-discovery.js` |
| `dbo.inattend_tenants` | U | `server/app.js`, `server/bootstrap-discovery.js`, `server/modules/attendance/moduleFlagsV2Migration.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/attendance/tenantFkCatalog.js`, `server/modules/attendance/tenantReadinessProc.js`, `server/modules/attendance/trustedTenantMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js`, `server/modules/flags/networkFlagBackfill.js`, `server/modules/flags/sqliteFlagBackfill.js`, `server/modules/flags/sqliteFlagCheckpoint.js`, `server/mssql-single-org-audit-procedures.js`, `server/mssql-single-org-audit.js`, `server/mssql-single-org-evidence.js`, `server/seed-realistic.js` |
| `dbo.integration_connections` | U | `server/app.js`, `server/bootstrap-discovery.js`, `server/database.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/attendance/tenantReadinessProc.js`, `server/modules/integrations/connectionsRoutes.js`, `server/modules/integrations/exportRoutes.js`, `server/modules/integrations/sftpSyncEngine.js`, `server/scoped-sftp-discovery.js` |
| `dbo.integration_dlq` | U | `server/database.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/integrations/codeMappingsHelper.js`, `server/modules/integrations/dlqRoutes.js`, `server/modules/integrations/sftpSyncEngine.js` |
| `dbo.integration_sync_runs` | U | `server/database.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/flags/flagsValidation.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/imports/importHelpers.js`, `server/modules/integrations/codeMappingsHelper.js`, `server/modules/integrations/connectionsRoutes.js`, `server/modules/integrations/dlqRoutes.js`, `server/modules/integrations/sftpSyncEngine.js` |
| `dbo.kiosk_heartbeats` | U | `server/analytics-alerts.js`, `server/database.js`, `server/field-kiosk.js` |
| `dbo.leave_accrual_rules` | U | `server/database.js`, `server/leave-accrual-service.js`, `server/payroll-leave-automation.js`, `server/scheduler.js` |
| `dbo.leave_accrual_runs` | U | `server/database.js`, `server/leave-accrual-service.js`, `server/payroll-leave-automation.js` |
| `dbo.leave_balance_entries` | U | `server/database.js` |
| `dbo.leave_balances` | U | `server/bulk-imports-backups.js`, `server/database.js` |
| `dbo.lwf_state_configs` | U | `server/database.js`, `server/payroll-leave-automation.js`, `server/salary-payroll.js` |
| `dbo.manual_payroll_handoffs` | U | `server/database.js`, `server/payroll-manual.js` |
| `dbo.module_flag_audit` | U | `server/database.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/attendance/tenantReadinessProc.js`, `server/modules/flags/flagsStore.js`, `server/modules/flags/mssqlFlagRwAdapter.js`, `server/modules/flags/networkFlagBackfill.js`, `server/modules/flags/sqliteFlagBackfill.js`, `server/modules/flags/sqliteFlagCheckpoint.js` |
| `dbo.module_flag_cutover_checkpoints` | U | `server/modules/attendance/flagCheckpointMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js`, `server/modules/flags/networkFlagBackfill.js`, `server/modules/flags/sqliteFlagCheckpoint.js` |
| `dbo.module_flag_cutover_events` | U | `server/modules/attendance/flagCheckpointMigration.js`, `server/modules/flags/mssqlFlagRwAdapter.js`, `server/modules/flags/networkFlagBackfill.js`, `server/modules/flags/sqliteFlagCheckpoint.js` |
| `dbo.offboarding_cases` | U | `server/database.js`, `server/lifecycle-compliance.js`, `server/organization.js` |
| `dbo.offboarding_exit_interviews` | U | `server/database.js`, `server/lifecycle-compliance.js` |
| `dbo.offboarding_separation_letters` | U | `server/database.js`, `server/lifecycle-compliance.js` |
| `dbo.offboarding_tasks` | U | `server/database.js`, `server/lifecycle-compliance.js` |
| `dbo.onboarding_progress` | U | `server/modules/attendance/tenantDataReadiness.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/onboarding/migration.js`, `server/modules/onboarding/progressRoutes.js`, `server/modules/onboarding/setupApplyRoutes.js` |
| `dbo.optional_holidays` | U | `server/app.js`, `server/dashboards.js`, `server/database.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerOnBehalf.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/optional-holidays.js`, `server/payroll-manual.js`, `server/payroll-policy.js`, `server/rosters.js`, `server/seed-realistic.js`, `server/self-service.js` |
| `dbo.ot_od_records` | U | `server/database.js`, `server/modules/digest/previewRoutes.js`, `server/modules/imports/backfillDatasetsEngine.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/integrations/exportTemplates.js` |
| `dbo.overtime_policies` | U | `server/database.js`, `server/plant-shift-contractors.js` |
| `dbo.payroll_arrears` | U | `server/database.js`, `server/leave-enhancements.js`, `server/payroll-arrears.js`, `server/payroll-export-templates.js`, `server/payroll-manual.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js`, `server/salary-payroll.js` |
| `dbo.payroll_arrears_voids` | U | `server/database.js`, `server/leave-enhancements.js`, `server/payroll-arrears.js`, `server/payroll-export-templates.js`, `server/payroll-manual.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js`, `server/salary-payroll.js` |
| `dbo.payroll_calculation_versions` | U | `server/database.js`, `server/leave-enhancements.js`, `server/payroll-arrears.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js`, `server/payroll-site-signoff.js` |
| `dbo.payroll_confirmed_absences` | U | `server/database.js`, `server/leave-enhancements.js`, `server/modules/digest/previewRoutes.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/payroll-drafts.js`, `server/payroll-export-templates.js`, `server/payroll-policy.js`, `server/salary-payroll.js` |
| `dbo.payroll_evidence_reviews` | U | `server/database.js`, `server/payroll-drafts.js` |
| `dbo.payroll_evidence_snapshots` | U | `server/database.js`, `server/leave-enhancements.js`, `server/modules/integrations/exportTemplates.js`, `server/payroll-drafts.js`, `server/payroll-manual.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js` |
| `dbo.payroll_export_templates` | U | `server/database.js`, `server/payroll-export-templates.js` |
| `dbo.payroll_period_drafts` | U | `server/app.js`, `server/attendance-policy.js`, `server/dashboards.js`, `server/database.js`, `server/heatmap.js`, `server/leave-enhancements.js`, `server/modules/attendance/bulkShiftRoutes.js`, `server/modules/attendance/managerOnBehalf.js`, `server/modules/attendance/managerTeamActions.js`, `server/modules/attendance/onBehalfPeriodGuard.js`, `server/modules/attendance/onBehalfPunch.js`, `server/modules/attendance/outcomeRoutes.js`, `server/modules/flags/flagsValidation.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/integrations/exportTemplates.js`, `server/modules/onboarding/initialRoster.js`, `server/modules/onboarding/rosterCancellationMigration.js`, `server/modules/onboarding/siteWeeklyOff.js`, `server/modules/onboarding/starterShifts.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js`, `server/payroll-arrears.js`, `server/payroll-drafts.js`, `server/payroll-export-templates.js`, `server/payroll-manual.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js`, `server/payroll-site-signoff.js`, `server/regularization-policy.js`, `server/regularization.js`, `server/rosters.js`, `server/salary-payroll.js`, `server/sealed-time.js`, `server/seed-realistic.js`, `server/shift-masters.js` |
| `dbo.payroll_policies` | U | `server/database.js`, `server/payroll-policy.js`, `server/seed-realistic.js` |
| `dbo.payroll_reconciliation` | U | `server/attendance-policy.js`, `server/database.js`, `server/heatmap.js`, `server/leave-enhancements.js`, `server/modules/attendance/bulkShiftRoutes.js`, `server/modules/attendance/managerOnBehalf.js`, `server/modules/attendance/managerTeamActions.js`, `server/modules/attendance/onBehalfPeriodGuard.js`, `server/modules/attendance/onBehalfPunch.js`, `server/modules/attendance/outcomeRoutes.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/integrations/exportTemplates.js`, `server/modules/onboarding/initialRoster.js`, `server/modules/onboarding/rosterCancellationMigration.js`, `server/modules/onboarding/siteWeeklyOff.js`, `server/modules/onboarding/starterShifts.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js`, `server/payroll-arrears.js`, `server/payroll-drafts.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js`, `server/payroll-site-signoff.js`, `server/regularization-policy.js`, `server/regularization.js`, `server/rosters.js`, `server/salary-payroll.js`, `server/sealed-time.js`, `server/shift-masters.js` |
| `dbo.payroll_reconciliation_events` | U | `server/database.js`, `server/payroll-reconciliation.js`, `server/payroll-site-signoff.js` |
| `dbo.payroll_runs` | U | `server/analytics-alerts.js`, `server/app.js`, `server/bulk-imports-backups.js`, `server/database.js`, `server/modules/flags/flagsValidation.js`, `server/payroll-leave-automation.js`, `server/salary-payroll.js`, `server/scheduler.js`, `server/seed-realistic.js`, `server/statutory-finance.js` |
| `dbo.payroll_sealed_snapshots` | U | `server/database.js`, `server/leave-enhancements.js`, `server/modules/integrations/exportTemplates.js`, `server/payroll-arrears.js`, `server/payroll-policy.js`, `server/payroll-reconciliation.js` |
| `dbo.payroll_site_signoff_policies` | U | `server/database.js`, `server/leave-enhancements.js`, `server/payroll-site-signoff.js`, `server/salary-payroll.js` |
| `dbo.payroll_site_signoff_withdrawals` | U | `server/database.js`, `server/leave-enhancements.js`, `server/payroll-site-signoff.js`, `server/salary-payroll.js` |
| `dbo.payroll_site_signoffs` | U | `server/database.js`, `server/leave-enhancements.js`, `server/organization.js`, `server/payroll-site-signoff.js`, `server/salary-payroll.js` |
| `dbo.payslips` | U | `server/analytics-alerts.js`, `server/compensation-revisions.js`, `server/database.js`, `server/modules/flags/requireModule.js`, `server/organization.js`, `server/payroll-export-templates.js`, `server/payroll-leave-automation.js`, `server/salary-payroll.js`, `server/seed-realistic.js`, `server/statutory-finance.js` |
| `dbo.person_relationships` | U | `server/database.js`, `server/modules/customFields/customFieldsRoutes.js`, `server/modules/customFields/employeeCustomFieldsHelper.js`, `server/modules/imports/batchImportRoutes.js`, `server/modules/imports/employeeMapperEngine.js` |
| `dbo.policy_acknowledgements` | U | `server/app.js`, `server/database.js`, `server/lifecycle-compliance.js`, `server/workplace-suite.js` |
| `dbo.preboarding_items` | U | `server/database.js`, `server/lifecycle-compliance.js`, `server/modules/imports/batchImportRoutes.js` |
| `dbo.pt_state_slabs` | U | `server/database.js`, `server/payroll-leave-automation.js`, `server/salary-payroll.js`, `server/statutory-helpers.js` |
| `dbo.qr_kiosk_nonces` | U | `server/database.js`, `server/modules/attendance/qrKioskRoutes.js` |
| `dbo.regularization_policies` | U | `server/database.js`, `server/regularization-policy.js` |
| `dbo.regularization_requests` | U | `server/analytics-alerts.js`, `server/database.js`, `server/heatmap.js`, `server/leave-enhancements.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerApprovalSummary.js`, `server/modules/attendance/onBehalfPunch.js`, `server/modules/onboarding/rosterCancellationMigration.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/organization.js`, `server/payroll-drafts.js`, `server/payroll-manual.js`, `server/regularization-policy.js`, `server/regularization.js`, `server/seed-realistic.js`, `server/shift-masters.js` |
| `dbo.roster_identities` | U | `server/modules/attendance/rosterIdentityMigration.js` |
| `dbo.salary_components` | U | `server/database.js`, `server/salary-payroll.js`, `server/seed-realistic.js` |
| `dbo.salary_templates` | U | `server/compensation-revisions.js`, `server/database.js`, `server/salary-payroll.js`, `server/seed-realistic.js` |
| `dbo.scheduler_runs` | U | `server/database.js`, `server/scheduler.js` |
| `dbo.sealed_export_runs` | U | `server/database.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/integrations/connectionsRoutes.js`, `server/modules/integrations/exportRoutes.js` |
| `dbo.setup_lock` | U | `server/app.js`, `server/bootstrap-discovery.js`, `server/database.js`, `server/seed-realistic.js` |
| `dbo.shift_masters` | U | `server/app.js`, `server/bulk-imports-backups.js`, `server/dashboards.js`, `server/database.js`, `server/heatmap.js`, `server/lifecycle-compliance.js`, `server/modules/attendance/bulkShiftRoutes.js`, `server/modules/attendance/managerTeamActions.js`, `server/modules/attendance/outcomeRoutes.js`, `server/modules/attendance/payrollOutcomes.js`, `server/modules/attendance/punchService.js`, `server/modules/attendance/swapGuards.js`, `server/modules/digest/rosterMetrics.js`, `server/modules/onboarding/initialRoster.js`, `server/modules/onboarding/setupApplyRoutes.js`, `server/modules/onboarding/starterShifts.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/organization.js`, `server/payroll-drafts.js`, `server/plant-shift-contractors.js`, `server/regularization-policy.js`, `server/regularization.js`, `server/rosters.js`, `server/salary-payroll.js`, `server/seed-realistic.js`, `server/self-service.js`, `server/shift-masters.js` |
| `dbo.shift_roster_revisions` | U | `server/database.js`, `server/modules/attendance/managerTeamActions.js`, `server/modules/onboarding/rosterCancellationMigration.js`, `server/modules/onboarding/rosterKeep.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js`, `server/rosters.js`, `server/shift-masters.js` |
| `dbo.shift_rosters` | U | `server/add-demo-rosters.js`, `server/bulk-imports-backups.js`, `server/database.js`, `server/modules/attendance/bulkShiftRoutes.js`, `server/modules/attendance/managerTeamActions.js`, `server/modules/attendance/outcomeMigration.js`, `server/modules/attendance/rosterIdentityMigration.js`, `server/modules/attendance/rosterSlot.js`, `server/modules/onboarding/initialRoster.js`, `server/modules/onboarding/rosterCancellationMigration.js`, `server/modules/onboarding/starterShifts.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js`, `server/plant-shift-contractors.js`, `server/rosters.js`, `server/sealed-time.js`, `server/seed-realistic.js`, `server/shift-masters.js` |
| `dbo.shift_rotation_rules` | U | `server/database.js`, `server/shift-masters.js` |
| `dbo.shift_swap_requests` | U | `server/database.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerApprovalSummary.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/seed-realistic.js`, `server/shift-masters.js` |
| `dbo.site_weekly_off_policies` | U | `server/modules/onboarding/setupApplyRoutes.js`, `server/modules/onboarding/siteMigration.js`, `server/modules/onboarding/siteWeeklyOff.js`, `server/modules/onboarding/weeklyOffCancel.js`, `server/modules/onboarding/weeklyOffReschedule.js`, `server/modules/onboarding/weeklyOffResolutionRoutes.js` |
| `dbo.tax_declarations` | U | `server/database.js`, `server/salary-payroll.js`, `server/statutory-finance.js` |
| `dbo.tenant_module_flags_v2` | U | `server/modules/attendance/moduleFlagsV2Migration.js`, `server/modules/attendance/tenantDataReadiness.js`, `server/modules/attendance/tenantReadinessProc.js`, `server/modules/flags/mssqlFlagReads.js`, `server/modules/flags/mssqlFlagRwAdapter.js`, `server/modules/flags/networkFlagBackfill.js`, `server/modules/flags/sqliteFlagBackfill.js`, `server/modules/flags/sqliteFlagCheckpoint.js` |
| `dbo.user_preferences` | U | `server/database.js`, `server/modules/attendance/companyPreferencesMigration.js` |
| `dbo.user_role_grants` | U | `server/database.js`, `server/lifecycle-compliance.js`, `server/self-service.js` |
| `dbo.work_mode_requests` | U | `server/dashboards.js`, `server/database.js`, `server/leave-enhancements.js`, `server/modules/attendance/managerApprovalItems.js`, `server/modules/attendance/managerApprovalSummary.js`, `server/modules/attendance/managerOnBehalf.js`, `server/modules/digest/previewRoutes.js`, `server/modules/flags/flagsValidation.js`, `server/organization.js`, `server/regularization.js`, `server/seed-realistic.js` |
