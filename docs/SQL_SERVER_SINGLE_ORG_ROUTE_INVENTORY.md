# Phase 1 Single-Organization SQL Server Route-to-Permission Inventory

> Generated statically by `node scripts/generate-single-org-route-inventory.mjs`. Textual dependency matches are review clues — **not** production authorization or grant approval. Do not grant runtime access to any unreviewed or legacy cleanup object without route-by-route verification.

## Summary

- **Total routes scanned:** 603
- **Covered by current grant candidate:** 245
- **With unreviewed dependencies:** 358
- **Referencing legacy cleanup procedures:** 0
- **Unique unreviewed tables/views:** 105
- **Unique unreviewed procedures:** 28

### Routes by Gate Classification

| Gate Classification | Count |
| --- | ---: |
| `gated_0068_deferred` | 2 |
| `gated_409_unverified` | 12 |
| `gated_site_only_write` | 57 |
| `gated_trusted_routing_409` | 1 |
| `needs_runtime_evidence_or_open` | 528 |
| `open_public_status` | 2 |
| `setup_only_bootstrap` | 1 |

### Unreviewed Tables / Views Referenced by Routes

- `dbo.alert_channels`
- `dbo.alert_deliveries`
- `dbo.alert_rules`
- `dbo.alert_scheduler_config`
- `dbo.approval_workflow_rules`
- `dbo.asset_events`
- `dbo.attendance_daily`
- `dbo.attendance_outcome_confirmation_voids`
- `dbo.attendance_outcome_confirmations`
- `dbo.attendance_policies`
- `dbo.attendance_reviews`
- `dbo.backup_schedules`
- `dbo.bulk_shift_change_batches`
- `dbo.company_announcements`
- `dbo.company_assets`
- `dbo.company_policies`
- `dbo.company_user_preferences`
- `dbo.compensation_arrears_queue`
- `dbo.compensation_revisions`
- `dbo.contractor_muster_logs`
- `dbo.contractor_vendors`
- `dbo.contractor_workers`
- `dbo.device_credential_revocations`
- `dbo.device_credentials`
- `dbo.device_employee_mappings`
- `dbo.device_event_log`
- `dbo.device_events`
- `dbo.device_heartbeats`
- `dbo.device_mapping_history`
- `dbo.device_mapping_reviews`
- `dbo.device_site_bindings`
- `dbo.devices`
- `dbo.digest_configs`
- `dbo.digest_delivery_logs`
- `dbo.email`
- `dbo.employee_documents`
- `dbo.employee_loans`
- `dbo.employee_salary_structures`
- `dbo.employee_shift_assignments`
- `dbo.expense_claim_items`
- `dbo.expense_claims`
- `dbo.external_code_mappings`
- `dbo.fnf_settlements`
- `dbo.helpdesk_comments`
- `dbo.helpdesk_tickets`
- `dbo.historical_payroll_summaries`
- `dbo.holiday_requests`
- `dbo.import_mapping_profiles`
- `dbo.inattend_tenants`
- `dbo.integration_connections`
- `dbo.integration_dlq`
- `dbo.integration_sync_runs`
- `dbo.kiosk_heartbeats`
- `dbo.leave_accrual_rules`
- `dbo.leave_accrual_runs`
- `dbo.lwf_state_configs`
- `dbo.manual_payroll_handoffs`
- `dbo.offboarding`
- `dbo.offboarding_cases`
- `dbo.offboarding_exit_interviews`
- `dbo.offboarding_separation_letters`
- `dbo.offboarding_tasks`
- `dbo.onboarding_progress`
- `dbo.optional_holidays`
- `dbo.ot_od_records`
- `dbo.overtime_policies`
- `dbo.payroll_arrears`
- `dbo.payroll_arrears_voids`
- `dbo.payroll_calculation_versions`
- `dbo.payroll_confirmed_absences`
- `dbo.payroll_evidence_reviews`
- `dbo.payroll_evidence_snapshots`
- `dbo.payroll_export_templates`
- `dbo.payroll_period_drafts`
- `dbo.payroll_policies`
- `dbo.payroll_reconciliation`
- `dbo.payroll_reconciliation_events`
- `dbo.payroll_runs`
- `dbo.payroll_sealed_snapshots`
- `dbo.payroll_site_signoff_policies`
- `dbo.payroll_site_signoff_withdrawals`
- `dbo.payroll_site_signoffs`
- `dbo.payslips`
- `dbo.person_relationships`
- `dbo.policy_acknowledgements`
- `dbo.preboarding_items`
- `dbo.previous`
- `dbo.pt_state_slabs`
- `dbo.qr_kiosk_nonces`
- `dbo.regularization_policies`
- `dbo.regularization_requests`
- `dbo.salary_components`
- `dbo.salary_templates`
- `dbo.sealed_export_runs`
- `dbo.setup_lock`
- `dbo.shift_masters`
- `dbo.shift_roster_revisions`
- `dbo.shift_rosters`
- `dbo.shift_rotation_rules`
- `dbo.shift_swap_requests`
- `dbo.site`
- `dbo.site_weekly_off_policies`
- `dbo.tax_declarations`
- `dbo.user_role_grants`
- `dbo.work_mode_requests`

### Unreviewed Procedures Referenced by Routes

- `dbo.inattend_bootstrap_setup_state`
- `dbo.inattend_prune_expired_sessions`
- `dbo.inattend_revoke_other_sessions`
- `dbo.inattend_revoke_session_by_id`
- `dbo.inattend_scoped_delete_alert_channel`
- `dbo.inattend_scoped_delete_alert_deliveries`
- `dbo.inattend_scoped_delete_alert_rule`
- `dbo.inattend_scoped_delete_alert_rules_by_channel`
- `dbo.inattend_scoped_delete_asset_events`
- `dbo.inattend_scoped_delete_company_announcement`
- `dbo.inattend_scoped_delete_company_asset`
- `dbo.inattend_scoped_delete_company_ip_allowlist`
- `dbo.inattend_scoped_delete_external_code_mapping`
- `dbo.inattend_scoped_delete_import_mapping_profile`
- `dbo.inattend_scoped_delete_integration_connection`
- `dbo.inattend_scoped_delete_leave_holiday`
- `dbo.inattend_scoped_delete_leave_type`
- `dbo.inattend_scoped_delete_org_master`
- `dbo.inattend_scoped_delete_payroll_export_template`
- `dbo.inattend_scoped_delete_pt_state_slabs`
- `dbo.inattend_scoped_delete_reporting_line`
- `dbo.inattend_scoped_delete_salary_component`
- `dbo.inattend_scoped_delete_salary_template`
- `dbo.inattend_scoped_delete_shift_master`
- `dbo.inattend_scoped_delete_site`
- `dbo.inattend_scoped_delete_site_time_zones`
- `dbo.inattend_scoped_delete_user_mfa`
- `dbo.inattend_scoped_revoke_device_credential`

### Complete Route Inventory (Sample / Full Machine-Readable JSON)

Full per-route machine-readable inventory: [single-org-route-inventory.json](single-org-route-inventory.json).

| Method | Path | Identities | Gate | Evidence | Unreviewed Objects | Source |
| --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/api/access/accounts` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:22` |
| `GET` | `/api/access/assignments` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/access.js:95` |
| `POST` | `/api/access/assignments` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/access.js:103` |
| `POST` | `/api/access/assignments/revoke` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/access.js:117` |
| `GET` | `/api/access/directory` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:66` |
| `GET` | `/api/access/directory/meta` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:44` |
| `GET` | `/api/access/directory/options` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:52` |
| `GET` | `/api/access/directory/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:23` |
| `POST` | `/api/access/link` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:85` |
| `POST` | `/api/access/manager-revoke` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | user_role_grants | `server/self-service.js:87` |
| `POST` | `/api/access/manager-role` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:86` |
| `GET` | `/api/access/roles` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/access.js:94` |
| `GET` | `/api/access/sessions` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/access.js:165` |
| `DELETE` | `/api/access/sessions/:sessionId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_revoke_session_by_id | `server/access.js:206` |
| `POST` | `/api/access/users/:userId/reset-password` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/access.js:139` |
| `POST` | `/api/access/users/:userId/revoke-sessions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_revoke_other_sessions | `server/access.js:222` |
| `POST` | `/api/admin-users` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:286` |
| `GET` | `/api/admin/modules` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/flags/flagsRoutes.js:27` |
| `PUT` | `/api/admin/modules` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/flags/flagsRoutes.js:47` |
| `POST` | `/api/admin/modules/validate-changes` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/flags/flagsRoutes.js:34` |
| `GET` | `/api/alerts/channels` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels | `server/analytics-alerts.js:751` |
| `POST` | `/api/alerts/channels` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, email | `server/analytics-alerts.js:759` |
| `DELETE` | `/api/alerts/channels/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_deliveries, alert_rules, EXEC inattend_scoped_delete_alert_channel (+2) | `server/analytics-alerts.js:995` |
| `PUT` | `/api/alerts/channels/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, email | `server/analytics-alerts.js:829` |
| `PATCH` | `/api/alerts/channels/:id/status` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels | `server/analytics-alerts.js:921` |
| `GET` | `/api/alerts/deliveries` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_deliveries | `server/analytics-alerts.js:1230` |
| `POST` | `/api/alerts/deliveries/:id/retry` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_deliveries, alert_rules, alert_scheduler_config (+7) | `server/analytics-alerts.js:1249` |
| `GET` | `/api/alerts/rules` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_rules | `server/analytics-alerts.js:1015` |
| `POST` | `/api/alerts/rules` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_rules | `server/analytics-alerts.js:1034` |
| `DELETE` | `/api/alerts/rules/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_rules, EXEC inattend_scoped_delete_alert_rule | `server/analytics-alerts.js:1092` |
| `PATCH` | `/api/alerts/rules/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_rules | `server/analytics-alerts.js:1057` |
| `POST` | `/api/alerts/run-check` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/analytics-alerts.js:1141` |
| `POST` | `/api/alerts/run-device-check` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/analytics-alerts.js:1213` |
| `GET` | `/api/alerts/scheduler` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/analytics-alerts.js:1149` |
| `PUT` | `/api/alerts/scheduler` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_scheduler_config | `server/analytics-alerts.js:1163` |
| `GET` | `/api/alerts/sla-digest/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/analytics-alerts.js:1205` |
| `POST` | `/api/alerts/test/:channelId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels, alert_deliveries | `server/analytics-alerts.js:1100` |
| `POST` | `/api/alerts/verify-smtp` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | alert_channels | `server/analytics-alerts.js:936` |
| `GET` | `/api/analytics/workforce` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, regularization_requests | `server/analytics-alerts.js:496` |
| `GET` | `/api/announcements` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_announcements | `server/workplace-suite.js:117` |
| `POST` | `/api/announcements` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_announcements | `server/workplace-suite.js:149` |
| `DELETE` | `/api/announcements/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_announcements, company_policies, policy_acknowledgements, EXEC inattend_scoped_delete_company_announcement | `server/workplace-suite.js:206` |
| `PATCH` | `/api/announcements/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_announcements | `server/workplace-suite.js:177` |
| `GET` | `/api/assets` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_assets | `server/enterprise-ops.js:268` |
| `POST` | `/api/assets` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | asset_events, company_assets | `server/enterprise-ops.js:306` |
| `DELETE` | `/api/assets/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | asset_events, company_assets, EXEC inattend_scoped_delete_asset_events, EXEC inattend_scoped_delete_company_asset | `server/enterprise-ops.js:401` |
| `PATCH` | `/api/assets/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_assets | `server/enterprise-ops.js:351` |
| `POST` | `/api/assets/:id/assign` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | asset_events, company_assets | `server/enterprise-ops.js:419` |
| `GET` | `/api/assets/:id/events` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | asset_events | `server/enterprise-ops.js:479` |
| `POST` | `/api/assets/:id/return` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | asset_events, company_assets | `server/enterprise-ops.js:450` |
| `GET` | `/api/attendance-summary` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:378` |
| `GET` | `/api/attendance/outcomes` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | regularization_requests, shift_masters | `server/shift-masters.js:877` |
| `GET` | `/api/attendance/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_policies | `server/attendance-policy.js:34` |
| `POST` | `/api/attendance/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_policies | `server/attendance-policy.js:35` |
| `PATCH` | `/api/attendance/policies/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_policies | `server/attendance-policy.js:53` |
| `POST` | `/api/attendance/punches/:id/review` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_policies | `server/modules/attendance/punchReviewRoutes.js:111` |
| `GET` | `/api/attendance/punches/:id/selfie-url` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/selfieStorage.js:135` |
| `GET` | `/api/attendance/review-queue` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/punchReviewRoutes.js:34` |
| `GET` | `/api/attendance/rosters/:id/reviews` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_reviews | `server/attendance-policy.js:81` |
| `POST` | `/api/attendance/rosters/:id/reviews` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_reviews | `server/attendance-policy.js:82` |
| `GET` | `/api/attendance/selfies/signed` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/selfieStorage.js:163` |
| `POST` | `/api/attendance/shift-preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:446` |
| `GET` | `/api/compensation/revisions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_arrears_queue, compensation_revisions, salary_templates | `server/compensation-revisions.js:338` |
| `POST` | `/api/compensation/revisions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions | `server/compensation-revisions.js:469` |
| `PATCH` | `/api/compensation/revisions/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions | `server/compensation-revisions.js:583` |
| `POST` | `/api/compensation/revisions/:id/decide` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions | `server/compensation-revisions.js:664` |
| `GET` | `/api/compensation/revisions/:id/letter` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions | `server/compensation-revisions.js:964` |
| `POST` | `/api/compensation/revisions/:id/publish` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_arrears_queue, compensation_revisions, employee_documents, employee_salary_structures | `server/compensation-revisions.js:737` |
| `POST` | `/api/compensation/revisions/:id/submit` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions | `server/compensation-revisions.js:637` |
| `POST` | `/api/compensation/revisions/bulk` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions | `server/compensation-revisions.js:523` |
| `POST` | `/api/compensation/revisions/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/compensation-revisions.js:420` |
| `GET` | `/api/contractors/muster` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_muster_logs, contractor_vendors, contractor_workers | `server/plant-shift-contractors.js:330` |
| `POST` | `/api/contractors/muster` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_muster_logs, contractor_workers | `server/plant-shift-contractors.js:354` |
| `GET` | `/api/contractors/muster.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_muster_logs, contractor_vendors, contractor_workers | `server/plant-shift-contractors.js:389` |
| `GET` | `/api/contractors/vendors` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_vendors, contractor_workers | `server/plant-shift-contractors.js:230` |
| `POST` | `/api/contractors/vendors` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_vendors | `server/plant-shift-contractors.js:243` |
| `GET` | `/api/contractors/workers` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_vendors, contractor_workers | `server/plant-shift-contractors.js:267` |
| `POST` | `/api/contractors/workers` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_vendors, contractor_workers | `server/plant-shift-contractors.js:284` |
| `PATCH` | `/api/contractors/workers/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | contractor_workers | `server/plant-shift-contractors.js:310` |
| `GET` | `/api/custom-fields` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/customFields/customFieldsRoutes.js:50` |
| `PUT` | `/api/custom-fields/:slotKey` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/customFields/customFieldsRoutes.js:67` |
| `GET` | `/api/dashboard/operations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_credentials, device_employee_mappings, device_event_log, device_events (+2) | `server/dashboards.js:103` |
| `GET` | `/api/dashboard/setup-checklist` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_credentials, devices, payroll_period_drafts, shift_masters | `server/dashboards.js:298` |
| `POST` | `/api/device-events` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/device-events.js:328` |
| `POST` | `/api/device-heartbeat` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | devices | `server/device-events.js:313` |
| `GET` | `/api/devices` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_credentials, device_event_log, device_heartbeats, devices | `server/app.js:370` |
| `POST` | `/api/devices` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | devices | `server/app.js:371` |
| `PATCH` | `/api/devices/:id/connection` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | devices | `server/app.js:372` |
| `POST` | `/api/devices/:id/credential` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_credentials, EXEC inattend_scoped_revoke_device_credential | `server/app.js:374` |
| `GET` | `/api/devices/:id/credential/revocations` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_credential_revocations | `server/app.js:376` |
| `POST` | `/api/devices/:id/credential/revoke` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_credential_revocations, device_credentials, EXEC inattend_scoped_revoke_device_credential | `server/app.js:375` |
| `GET` | `/api/devices/:id/mapping-history` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_mapping_history | `server/device-mappings.js:7` |
| `GET` | `/api/devices/:id/mappings` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_employee_mappings | `server/device-mappings.js:5` |
| `PUT` | `/api/devices/:id/mappings` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_employee_mappings, device_mapping_history | `server/device-mappings.js:6` |
| `POST` | `/api/devices/:id/site` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_credentials, device_event_log, device_site_bindings, devices (+1) | `server/app.js:373` |
| `GET` | `/api/devices/adms/iclock/cdata` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/device-events.js:379` |
| `POST` | `/api/devices/adms/iclock/cdata` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/device-events.js:410` |
| `GET` | `/api/devices/directory` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/app.js:362` |
| `GET` | `/api/devices/events` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_event_log, device_mapping_reviews, devices | `server/device-events.js:456` |
| `POST` | `/api/devices/events/:id/dismiss` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_event_log | `server/device-events.js:563` |
| `GET` | `/api/devices/events/:id/mapping-review` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_event_log, device_mapping_reviews | `server/device-events.js:551` |
| `POST` | `/api/devices/events/:id/mapping-review` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_event_log, device_mapping_history, device_mapping_reviews | `server/device-events.js:511` |
| `POST` | `/api/devices/events/:id/reprocess` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_employee_mappings, device_event_log | `server/device-events.js:486` |
| `POST` | `/api/devices/events/reprocess-mapped` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | device_employee_mappings, device_event_log, devices | `server/device-events.js:464` |
| `POST` | `/api/devices/hikvision/event` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/device-events.js:441` |
| `POST` | `/api/devices/ingest` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/device-events.js:338` |
| `POST` | `/api/devices/matrix/preview` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/device-events.js:276` |
| `POST` | `/api/devices/protocol/simulate` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/device-events.js:282` |
| `GET` | `/api/digest/config` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/digest/configRoutes.js:18` |
| `PUT` | `/api/digest/config` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | digest_configs | `server/modules/digest/configRoutes.js:19` |
| `GET` | `/api/digest/history` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | digest_configs, digest_delivery_logs | `server/modules/digest/configRoutes.js:33` |
| `GET` | `/api/digest/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/digest/previewRoutes.js:56` |
| `POST` | `/api/digest/send-test` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | digest_configs, digest_delivery_logs | `server/modules/digest/testRoutes.js:9` |
| `GET` | `/api/digest/shift-outcomes` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_outcome_confirmation_voids, attendance_outcome_confirmations | `server/modules/attendance/outcomeRoutes.js:9` |
| `POST` | `/api/digest/shift-outcomes/:id/confirm` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_outcome_confirmation_voids, attendance_outcome_confirmations, payroll_period_drafts, payroll_reconciliation (+1) | `server/modules/attendance/outcomeRoutes.js:29` |
| `POST` | `/api/digest/shift-outcomes/confirmations/:id/void` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_outcome_confirmation_voids, attendance_outcome_confirmations, payroll_period_drafts, payroll_reconciliation | `server/modules/attendance/outcomeRoutes.js:20` |
| `GET` | `/api/digest/whatsapp` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | digest_configs | `server/modules/digest/whatsappRoutes.js:14` |
| `PUT` | `/api/digest/whatsapp` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | digest_configs, digest_delivery_logs | `server/modules/digest/whatsappRoutes.js:15` |
| `GET` | `/api/directory` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/directory/directoryRoutes.js:82` |
| `GET` | `/api/directory/export.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/directory/directoryRoutes.js:82` |
| `GET` | `/api/directory/facets` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/directory/directoryRoutes.js:82` |
| `GET` | `/api/directory/options` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/directory/directoryRoutes.js:82` |
| `GET` | `/api/directory/summary` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/directory/directoryRoutes.js:82` |
| `GET` | `/api/documents/:id/download` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:387` |
| `POST` | `/api/documents/:id/verify` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:372` |
| `GET` | `/api/documents/letter/:employeeId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, expense_claim_items | `server/workplace-suite.js:407` |
| `POST` | `/api/employee-accounts` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:88` |
| `GET` | `/api/employees` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:242` |
| `POST` | `/api/employees` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/app.js:256` |
| `GET` | `/api/employees/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:443` |
| `PATCH` | `/api/employees/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:828` |
| `GET` | `/api/employees/:id/asset-clearance` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/enterprise-ops.js:493` |
| `PUT` | `/api/employees/:id/birthday` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/milestones.js:6` |
| `PATCH` | `/api/employees/:id/custom-fields` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/customFields/customFieldsRoutes.js:134` |
| `POST` | `/api/employees/:id/custom-fields/reveal` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/customFields/customFieldsRoutes.js:174` |
| `GET` | `/api/employees/:id/documents` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:299` |
| `POST` | `/api/employees/:id/documents` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:327` |
| `POST` | `/api/employees/:id/documents/batch` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:346` |
| `GET` | `/api/employees/:id/exit-check` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_assets, employee_loans, offboarding_cases | `server/organization.js:947` |
| `PATCH` | `/api/employees/:id/placement` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_reporting_line | `server/organization.js:901` |
| `GET` | `/api/employees/:id/profile-360` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions, device_employee_mappings, devices, employee_documents (+5) | `server/organization.js:472` |
| `POST` | `/api/employees/:id/rehire` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1114` |
| `GET` | `/api/employees/:id/relationships` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | person_relationships | `server/modules/customFields/customFieldsRoutes.js:192` |
| `POST` | `/api/employees/:id/reset-device` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/punchReviewRoutes.js:185` |
| `POST` | `/api/employees/:id/separate` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1090` |
| `POST` | `/api/employees/:id/transfer` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1075` |
| `POST` | `/api/employees/import` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:972` |
| `GET` | `/api/employees/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1013` |
| `GET` | `/api/expenses` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claims | `server/workplace-suite.js:735` |
| `POST` | `/api/expenses/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claims | `server/workplace-suite.js:750` |
| `GET` | `/api/expenses/:id/items/:itemId/receipt` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans, employee_salary_structures, expense_claim_items, expense_claims | `server/workplace-suite.js:800` |
| `GET` | `/api/expenses/:id/receipt` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claims | `server/workplace-suite.js:790` |
| `GET` | `/api/expenses/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/workplace-suite.js:732` |
| `GET` | `/api/exports/employees.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1068` |
| `GET` | `/api/exports/punches.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1090` |
| `POST` | `/api/forgot-password` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_tickets | `server/app.js:200` |
| `GET` | `/api/health` | bootstrap | `open_public_status` | `covered_by_grant_candidate` | — | `server/app.js:196` |
| `GET` | `/api/heatmap/attendance` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/heatmap.js:806` |
| `GET` | `/api/heatmap/export.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/heatmap.js:827` |
| `POST` | `/api/heatmap/regularize-action` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, regularization_requests | `server/heatmap.js:872` |
| `GET` | `/api/helpdesk/tickets` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_comments, helpdesk_tickets | `server/workplace-suite.js:1071` |
| `GET` | `/api/helpdesk/tickets/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_comments, helpdesk_tickets | `server/workplace-suite.js:1085` |
| `PATCH` | `/api/helpdesk/tickets/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_tickets | `server/workplace-suite.js:1136` |
| `POST` | `/api/helpdesk/tickets/:id/comments` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_comments, helpdesk_tickets | `server/workplace-suite.js:1112` |
| `POST` | `/api/imports/:kind/apply` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_employee_mappings, device_mapping_history, employee_salary_structures, shift_rosters | `server/bulk-imports-backups.js:433` |
| `POST` | `/api/imports/:kind/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/bulk-imports-backups.js:407` |
| `GET` | `/api/imports/batches` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_sync_runs | `server/modules/imports/batchImportRoutes.js:154` |
| `GET` | `/api/imports/batches/:id/dlq` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq | `server/modules/imports/batchImportRoutes.js:167` |
| `GET` | `/api/imports/batches/:id/dlq.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq | `server/modules/imports/batchImportRoutes.js:176` |
| `POST` | `/api/imports/batches/:id/rollback` | runtime | `gated_409_unverified` | `unreviewed_dependencies` | attendance_daily, historical_payroll_summaries, integration_sync_runs, ot_od_records (+4) | `server/modules/imports/batchImportRoutes.js:191` |
| `POST` | `/api/imports/mapper/commit` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq, integration_sync_runs, onboarding_progress | `server/modules/imports/batchImportRoutes.js:88` |
| `POST` | `/api/imports/mapper/preview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_sync_runs | `server/modules/imports/batchImportRoutes.js:57` |
| `GET` | `/api/imports/mapper/template.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/imports/mappingProfilesRoutes.js:108` |
| `GET` | `/api/imports/profiles` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | import_mapping_profiles | `server/modules/imports/mappingProfilesRoutes.js:28` |
| `POST` | `/api/imports/profiles` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | import_mapping_profiles | `server/modules/imports/mappingProfilesRoutes.js:55` |
| `DELETE` | `/api/imports/profiles/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | import_mapping_profiles, EXEC inattend_scoped_delete_import_mapping_profile | `server/modules/imports/mappingProfilesRoutes.js:96` |
| `PUT` | `/api/imports/profiles/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | import_mapping_profiles | `server/modules/imports/mappingProfilesRoutes.js:72` |
| `GET` | `/api/imports/templates/:kind.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/bulk-imports-backups.js:395` |
| `GET` | `/api/integrations/code-mappings` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/integrations/codeMappingsRoutes.js:36` |
| `POST` | `/api/integrations/code-mappings` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/integrations/codeMappingsRoutes.js:59` |
| `DELETE` | `/api/integrations/code-mappings/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | external_code_mappings, EXEC inattend_scoped_delete_external_code_mapping | `server/modules/integrations/codeMappingsRoutes.js:96` |
| `PUT` | `/api/integrations/code-mappings/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | external_code_mappings | `server/modules/integrations/codeMappingsRoutes.js:69` |
| `GET` | `/api/integrations/code-mappings/unmapped` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/integrations/codeMappingsRoutes.js:30` |
| `GET` | `/api/integrations/connections` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections | `server/modules/integrations/connectionsRoutes.js:138` |
| `POST` | `/api/integrations/connections` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections | `server/modules/integrations/connectionsRoutes.js:147` |
| `DELETE` | `/api/integrations/connections/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections, EXEC inattend_scoped_delete_integration_connection | `server/modules/integrations/connectionsRoutes.js:223` |
| `PUT` | `/api/integrations/connections/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections | `server/modules/integrations/connectionsRoutes.js:181` |
| `POST` | `/api/integrations/connections/:id/run-sync` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections | `server/modules/integrations/connectionsRoutes.js:236` |
| `POST` | `/api/integrations/connections/check-missing` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/integrations/connectionsRoutes.js:111` |
| `POST` | `/api/integrations/connections/test` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections | `server/modules/integrations/connectionsRoutes.js:82` |
| `GET` | `/api/integrations/dlq` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq, integration_sync_runs | `server/modules/integrations/dlqRoutes.js:85` |
| `GET` | `/api/integrations/dlq.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq | `server/modules/integrations/dlqRoutes.js:111` |
| `POST` | `/api/integrations/dlq/:id/dismiss` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq, integration_sync_runs | `server/modules/integrations/dlqRoutes.js:147` |
| `POST` | `/api/integrations/dlq/retry-all` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq | `server/modules/integrations/dlqRoutes.js:126` |
| `POST` | `/api/integrations/dlq/retry-selected` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_dlq | `server/modules/integrations/dlqRoutes.js:138` |
| `POST` | `/api/integrations/exports/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/integrations/exportRoutes.js:32` |
| `POST` | `/api/integrations/exports/push` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_connections, sealed_export_runs | `server/modules/integrations/exportRoutes.js:55` |
| `GET` | `/api/integrations/exports/templates` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/integrations/exportRoutes.js:28` |
| `GET` | `/api/integrations/runs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | integration_sync_runs, sealed_export_runs | `server/modules/integrations/connectionsRoutes.js:116` |
| `POST` | `/api/kiosk/employees/:id/pin` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:126` |
| `POST` | `/api/kiosk/heartbeat` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | kiosk_heartbeats | `server/field-kiosk.js:210` |
| `GET` | `/api/kiosk/overview` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | kiosk_heartbeats | `server/field-kiosk.js:167` |
| `POST` | `/api/kiosk/punch` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:266` |
| `POST` | `/api/kiosk/punch/sync` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/plant-shift-contractors.js:419` |
| `GET` | `/api/kiosk/punches/:id/selfie` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:244` |
| `GET` | `/api/leave/accrual-rules` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | leave_accrual_rules, leave_accrual_runs | `server/payroll-leave-automation.js:152` |
| `PUT` | `/api/leave/accrual-rules/:leaveTypeId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | leave_accrual_rules | `server/payroll-leave-automation.js:193` |
| `POST` | `/api/leave/accrual-rules/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:224` |
| `POST` | `/api/leave/accrual-rules/run` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:233` |
| `POST` | `/api/leave/accrual/run` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:193` |
| `GET` | `/api/leave/accrual/status` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:204` |
| `GET` | `/api/leave/balances` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:154` |
| `POST` | `/api/leave/balances/adjust` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/leave-balances.js:189` |
| `POST` | `/api/leave/balances/credit` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/leave-balances.js:188` |
| `GET` | `/api/leave/balances/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:116` |
| `GET` | `/api/leave/calendar` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:287` |
| `PUT` | `/api/leave/calendar` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:288` |
| `GET` | `/api/leave/comp-off` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:109` |
| `GET` | `/api/leave/encashment` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:200` |
| `POST` | `/api/leave/encashment/:id/decision` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:207` |
| `POST` | `/api/leave/holidays` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:289` |
| `DELETE` | `/api/leave/holidays/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_leave_holiday | `server/app.js:306` |
| `POST` | `/api/leave/holidays/bulk` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:290` |
| `GET` | `/api/leave/requests` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:317` |
| `POST` | `/api/leave/requests` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/app.js:346` |
| `POST` | `/api/leave/requests/:id/cancel` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/leave-balances.js:244` |
| `POST` | `/api/leave/requests/:id/decision` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/app.js:347` |
| `GET` | `/api/leave/types` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:78` |
| `POST` | `/api/leave/types` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:79` |
| `DELETE` | `/api/leave/types/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_leave_type | `server/leave-balances.js:97` |
| `PATCH` | `/api/leave/types/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:85` |
| `GET` | `/api/leave/who-is-away` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/leave-enhancements.js:364` |
| `POST` | `/api/leave/year-end` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:226` |
| `GET` | `/api/leave/year-end/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:225` |
| `GET` | `/api/loans` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans | `server/workplace-suite.js:961` |
| `POST` | `/api/loans/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans | `server/workplace-suite.js:973` |
| `GET` | `/api/loans/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/workplace-suite.js:958` |
| `POST` | `/api/login` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:199` |
| `POST` | `/api/logout` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:241` |
| `GET` | `/api/me` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:239` |
| `GET` | `/api/notifications/summary` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, device_event_log, expense_claims, helpdesk_tickets (+4) | `server/app.js:447` |
| `GET` | `/api/offboarding` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | offboarding_cases | `server/lifecycle-compliance.js:311` |
| `POST` | `/api/offboarding` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/lifecycle-compliance.js:360` |
| `POST` | `/api/offboarding/:id/cancel` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | offboarding_cases | `server/lifecycle-compliance.js:1129` |
| `POST` | `/api/offboarding/:id/complete` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents, employee_loans, fnf_settlements, offboarding_cases | `server/lifecycle-compliance.js:1046` |
| `POST` | `/api/offboarding/:id/exit-interview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | fnf_settlements, offboarding_cases, offboarding_exit_interviews, offboarding_separation_letters (+1) | `server/lifecycle-compliance.js:545` |
| `POST` | `/api/offboarding/:id/foreclose-loans` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans, offboarding_cases, offboarding_tasks | `server/lifecycle-compliance.js:921` |
| `POST` | `/api/offboarding/:id/generate-fnf` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans, employee_salary_structures, fnf_settlements, offboarding (+2) | `server/lifecycle-compliance.js:956` |
| `GET` | `/api/offboarding/:id/letter` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/lifecycle-compliance.js:673` |
| `PUT` | `/api/offboarding/:id/letter` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | offboarding_cases, offboarding_separation_letters | `server/lifecycle-compliance.js:703` |
| `POST` | `/api/offboarding/:id/letter/publish` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents, offboarding_cases, offboarding_separation_letters | `server/lifecycle-compliance.js:732` |
| `POST` | `/api/offboarding/:id/revoke-access` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_employee_mappings, offboarding_cases, offboarding_tasks, user_role_grants | `server/lifecycle-compliance.js:818` |
| `POST` | `/api/offboarding/:id/tasks/:taskId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | offboarding_cases, offboarding_tasks | `server/lifecycle-compliance.js:494` |
| `POST` | `/api/onboarding/:employeeId/activate` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/lifecycle-compliance.js:1759` |
| `POST` | `/api/onboarding/:employeeId/quick-setup` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/lifecycle-compliance.js:1700` |
| `POST` | `/api/onboarding/apply-company` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | onboarding_progress | `server/modules/onboarding/progressRoutes.js:24` |
| `POST` | `/api/onboarding/apply-site-shift` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | onboarding_progress, shift_masters, site_weekly_off_policies | `server/modules/onboarding/setupApplyRoutes.js:19` |
| `POST` | `/api/onboarding/complete` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | onboarding_progress | `server/modules/onboarding/progressRoutes.js:39` |
| `POST` | `/api/onboarding/enable-qr` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | onboarding_progress | `server/modules/onboarding/setupApplyRoutes.js:9` |
| `GET` | `/api/onboarding/state` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | onboarding_progress | `server/modules/onboarding/progressRoutes.js:18` |
| `PUT` | `/api/onboarding/state` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | onboarding_progress | `server/modules/onboarding/progressRoutes.js:50` |
| `GET` | `/api/onboarding/upcoming-joiners` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, device_employee_mappings, employee_documents, policy_acknowledgements (+2) | `server/lifecycle-compliance.js:1499` |
| `GET` | `/api/optional-holidays` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | optional_holidays | `server/optional-holidays.js:11` |
| `POST` | `/api/optional-holidays` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | optional_holidays | `server/optional-holidays.js:12` |
| `GET` | `/api/org/chart` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1127` |
| `GET` | `/api/org/companies` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:168` |
| `POST` | `/api/org/companies` | runtime | `gated_trusted_routing_409` | `covered_by_grant_candidate` | — | `server/organization.js:180` |
| `PATCH` | `/api/org/companies/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:210` |
| `GET` | `/api/org/employee-code-series` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:422` |
| `PUT` | `/api/org/employee-code-series` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:426` |
| `GET` | `/api/org/features` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/flags/flagsRoutes.js:64` |
| `PUT` | `/api/org/features` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/flags/flagsRoutes.js:77` |
| `GET` | `/api/org/managers-options` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:813` |
| `GET` | `/api/org/masters` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:357` |
| `POST` | `/api/org/masters` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:371` |
| `DELETE` | `/api/org/masters/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_org_master | `server/organization.js:396` |
| `PATCH` | `/api/org/masters/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:379` |
| `GET` | `/api/org/settings` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1161` |
| `PUT` | `/api/org/settings/appearance` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1169` |
| `PUT` | `/api/org/settings/branding` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:1176` |
| `GET` | `/api/org/sites` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:258` |
| `POST` | `/api/org/sites` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:259` |
| `DELETE` | `/api/org/sites/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_site_bindings, devices, payroll_site_signoffs, shift_masters (+2) | `server/organization.js:324` |
| `PATCH` | `/api/org/sites/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/organization.js:280` |
| `GET` | `/api/org/sites/:id/weekly-offs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | site_weekly_off_policies | `server/modules/onboarding/siteWeeklyOff.js:23` |
| `POST` | `/api/org/sites/:id/weekly-offs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_shift_assignments, payroll_period_drafts, payroll_reconciliation, site_weekly_off_policies | `server/modules/onboarding/siteWeeklyOff.js:25` |
| `GET` | `/api/org/sites/:id/weekly-offs/impact` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/onboarding/siteWeeklyOff.js:24` |
| `GET` | `/api/overtime/approvals` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1217` |
| `POST` | `/api/overtime/approvals` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1256` |
| `POST` | `/api/overtime/approvals/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1313` |
| `GET` | `/api/overtime/policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/plant-shift-contractors.js:199` |
| `PUT` | `/api/overtime/policy` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | overtime_policies | `server/plant-shift-contractors.js:203` |
| `POST` | `/api/password/change` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:477` |
| `GET` | `/api/payroll-runs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_arrears_queue, employee_loans, employee_salary_structures, expense_claims (+6) | `server/salary-payroll.js:1206` |
| `POST` | `/api/payroll-runs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_runs | `server/salary-payroll.js:1470` |
| `GET` | `/api/payroll-runs/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_runs, payslips | `server/salary-payroll.js:1520` |
| `GET` | `/api/payroll-runs/:id/bank-file.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_runs, payslips | `server/salary-payroll.js:2064` |
| `GET` | `/api/payroll-runs/:id/bulk-payslips` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_runs, payslips | `server/statutory-finance.js:707` |
| `GET` | `/api/payroll-runs/:id/payslips/:payslipId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payslips | `server/salary-payroll.js:2022` |
| `PATCH` | `/api/payroll-runs/:id/payslips/:payslipId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, lwf_state_configs, payroll_period_drafts, payroll_reconciliation (+6) | `server/salary-payroll.js:1623` |
| `POST` | `/api/payroll-runs/:id/recalculate` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_runs | `server/salary-payroll.js:1601` |
| `GET` | `/api/payroll-runs/:id/register.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_runs, payslips | `server/salary-payroll.js:2034` |
| `POST` | `/api/payroll-runs/:id/status` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_arrears_queue, employee_loans, expense_claims, payroll_runs (+1) | `server/salary-payroll.js:1828` |
| `GET` | `/api/payroll-runs/:id/statutory.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_runs, payslips | `server/salary-payroll.js:2083` |
| `GET` | `/api/payroll-runs/:id/variance` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:713` |
| `GET` | `/api/payroll-runs/:id/variance.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:718` |
| `GET` | `/api/payroll/absences` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_confirmed_absences | `server/payroll-policy.js:51` |
| `POST` | `/api/payroll/absences` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | holiday_requests, optional_holidays, payroll_confirmed_absences | `server/payroll-policy.js:52` |
| `POST` | `/api/payroll/absences/:id/revoke` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_confirmed_absences | `server/payroll-policy.js:64` |
| `POST` | `/api/payroll/arrears` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_arrears, payroll_arrears_voids | `server/payroll-arrears.js:17` |
| `POST` | `/api/payroll/arrears/:id/decision` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_arrears | `server/payroll-arrears.js:18` |
| `POST` | `/api/payroll/arrears/:id/void` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_arrears, payroll_arrears_voids, payroll_reconciliation | `server/payroll-arrears.js:19` |
| `GET` | `/api/payroll/calculation-versions/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_calculation_versions | `server/payroll-reconciliation.js:34` |
| `GET` | `/api/payroll/calculation-versions/:id/export.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_calculation_versions | `server/payroll-reconciliation.js:46` |
| `GET` | `/api/payroll/drafts` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts | `server/payroll-drafts.js:9` |
| `POST` | `/api/payroll/drafts` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts | `server/payroll-drafts.js:236` |
| `GET` | `/api/payroll/drafts/:draftId/export-template/:templateId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, payroll_arrears, payroll_arrears_voids, payroll_confirmed_absences (+3) | `server/payroll-export-templates.js:244` |
| `GET` | `/api/payroll/drafts/:id/arrears` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_arrears, payroll_arrears_voids, payroll_period_drafts | `server/payroll-arrears.js:16` |
| `GET` | `/api/payroll/drafts/:id/attendance-exceptions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_reviews, payroll_confirmed_absences, payroll_period_drafts, shift_masters | `server/payroll-drafts.js:99` |
| `POST` | `/api/payroll/drafts/:id/calculation-versions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_calculation_versions, payroll_evidence_snapshots, payroll_period_drafts, payroll_reconciliation | `server/payroll-reconciliation.js:33` |
| `POST` | `/api/payroll/drafts/:id/confirm-exceptions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_confirmed_absences, payroll_period_drafts, payroll_reconciliation | `server/payroll-drafts.js:201` |
| `GET` | `/api/payroll/drafts/:id/coverage` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts | `server/payroll-drafts.js:10` |
| `GET` | `/api/payroll/drafts/:id/employees` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_arrears, payroll_arrears_voids, payroll_confirmed_absences, payroll_period_drafts | `server/leave-enhancements.js:285` |
| `GET` | `/api/payroll/drafts/:id/manual` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | manual_payroll_handoffs, payroll_period_drafts | `server/payroll-manual.js:46` |
| `POST` | `/api/payroll/drafts/:id/manual` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | manual_payroll_handoffs, payroll_period_drafts | `server/payroll-manual.js:51` |
| `GET` | `/api/payroll/drafts/:id/readiness` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_event_log, payroll_period_drafts, regularization_requests | `server/payroll-drafts.js:84` |
| `GET` | `/api/payroll/drafts/:id/reconciliation` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_calculation_versions, payroll_period_drafts, payroll_reconciliation, payroll_reconciliation_events | `server/payroll-reconciliation.js:31` |
| `POST` | `/api/payroll/drafts/:id/reconciliation` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_arrears, payroll_arrears_voids, payroll_period_drafts, payroll_reconciliation (+1) | `server/payroll-reconciliation.js:32` |
| `POST` | `/api/payroll/drafts/:id/seal` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_calculation_versions, payroll_period_drafts, payroll_reconciliation, payroll_reconciliation_events (+2) | `server/payroll-reconciliation.js:35` |
| `GET` | `/api/payroll/drafts/:id/sealed` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_sealed_snapshots | `server/payroll-reconciliation.js:43` |
| `GET` | `/api/payroll/drafts/:id/site-signoff-policy` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, payroll_site_signoff_policies | `server/payroll-site-signoff.js:37` |
| `GET` | `/api/payroll/drafts/:id/site-signoffs` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_site_signoff_policies | `server/payroll-site-signoff.js:39` |
| `POST` | `/api/payroll/drafts/:id/site-signoffs` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_site_signoff_policies, payroll_site_signoffs | `server/payroll-site-signoff.js:40` |
| `POST` | `/api/payroll/drafts/:id/site-signoffs/require` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, payroll_site_signoff_policies | `server/payroll-site-signoff.js:38` |
| `GET` | `/api/payroll/drafts/:id/snapshots` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_snapshots | `server/payroll-drafts.js:14` |
| `POST` | `/api/payroll/drafts/:id/snapshots` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_snapshots, payroll_period_drafts | `server/payroll-drafts.js:17` |
| `GET` | `/api/payroll/drafts/:id/summary.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_arrears, payroll_arrears_voids, payroll_confirmed_absences, payroll_period_drafts | `server/leave-enhancements.js:334` |
| `GET` | `/api/payroll/export-templates` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_export_templates | `server/payroll-export-templates.js:171` |
| `POST` | `/api/payroll/export-templates` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_export_templates | `server/payroll-export-templates.js:193` |
| `DELETE` | `/api/payroll/export-templates/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_export_templates, EXEC inattend_scoped_delete_payroll_export_template | `server/payroll-export-templates.js:232` |
| `PATCH` | `/api/payroll/export-templates/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_export_templates | `server/payroll-export-templates.js:207` |
| `GET` | `/api/payroll/fnf` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_assets, employee_salary_structures, fnf_settlements | `server/statutory-finance.js:269` |
| `POST` | `/api/payroll/fnf/:id/approve` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | fnf_settlements | `server/statutory-finance.js:355` |
| `GET` | `/api/payroll/fnf/:id/bank-advice/:bank.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, fnf_settlements | `server/statutory-finance.js:424` |
| `POST` | `/api/payroll/fnf/calculate` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, fnf_settlements | `server/statutory-finance.js:302` |
| `GET` | `/api/payroll/form16/:employeeId` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/statutory-finance.js:702` |
| `POST` | `/api/payroll/manual/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | manual_payroll_handoffs, payroll_period_drafts | `server/payroll-manual.js:62` |
| `GET` | `/api/payroll/manual/:id/export` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | manual_payroll_handoffs | `server/payroll-manual.js:75` |
| `GET` | `/api/payroll/manual/:id/export.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | manual_payroll_handoffs | `server/payroll-manual.js:79` |
| `POST` | `/api/payroll/manual/:id/reopen` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | manual_payroll_handoffs | `server/payroll-manual.js:69` |
| `GET` | `/api/payroll/periods/overview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | device_event_log, payroll_calculation_versions, payroll_evidence_snapshots, payroll_period_drafts (+6) | `server/leave-enhancements.js:235` |
| `GET` | `/api/payroll/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_policies | `server/payroll-policy.js:49` |
| `POST` | `/api/payroll/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_policies | `server/payroll-policy.js:50` |
| `GET` | `/api/payroll/runs/:runId/bank-advice/:bank.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/statutory-finance.js:229` |
| `GET` | `/api/payroll/runs/:runId/statutory/epf-ecr.txt` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/statutory-finance.js:140` |
| `GET` | `/api/payroll/runs/:runId/statutory/esic.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/statutory-finance.js:178` |
| `GET` | `/api/payroll/runs/:runId/statutory/pt.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/statutory-finance.js:206` |
| `GET` | `/api/payroll/sealed/:id/arrears.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_reconciliation, payroll_sealed_snapshots | `server/payroll-reconciliation.js:44` |
| `GET` | `/api/payroll/sealed/:id/export.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_reconciliation, payroll_sealed_snapshots | `server/payroll-reconciliation.js:45` |
| `GET` | `/api/payroll/site-calculation` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-policy.js:47` |
| `GET` | `/api/payroll/site-calculation-versions` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_calculation_versions, payroll_period_drafts | `server/payroll-reconciliation.js:16` |
| `GET` | `/api/payroll/site-calculation-versions/:id` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, payroll_sealed_snapshots | `server/payroll-reconciliation.js:19` |
| `GET` | `/api/payroll/site-calculation-versions/:id.csv` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-reconciliation.js:18` |
| `GET` | `/api/payroll/site-calculation.csv` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-policy.js:48` |
| `GET` | `/api/payroll/site-manual` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-manual.js:44` |
| `GET` | `/api/payroll/site-manual.csv` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-manual.js:45` |
| `GET` | `/api/payroll/site-periods` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation | `server/payroll-reconciliation.js:14` |
| `GET` | `/api/payroll/site-sealed` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-reconciliation.js:28` |
| `GET` | `/api/payroll/site-sealed.csv` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-reconciliation.js:29` |
| `GET` | `/api/payroll/site-sealed/arrears.csv` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/payroll-reconciliation.js:30` |
| `POST` | `/api/payroll/site-signoffs/:id/withdraw` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | payroll_site_signoff_withdrawals, payroll_site_signoffs | `server/payroll-site-signoff.js:41` |
| `GET` | `/api/payroll/snapshots/:id/acknowledgements` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_reviews, payroll_evidence_snapshots | `server/payroll-drafts.js:51` |
| `POST` | `/api/payroll/snapshots/:id/acknowledgements` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_reviews, payroll_evidence_snapshots | `server/payroll-drafts.js:55` |
| `GET` | `/api/payroll/snapshots/:id/calculation` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-policy.js:65` |
| `GET` | `/api/payroll/snapshots/:id/drift` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_snapshots | `server/payroll-drafts.js:68` |
| `GET` | `/api/payroll/snapshots/:id/evidence.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_snapshots | `server/payroll-drafts.js:36` |
| `GET` | `/api/payroll/snapshots/:id/export` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_snapshots | `server/payroll-drafts.js:31` |
| `GET` | `/api/payroll/snapshots/:id/review` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_evidence_snapshots | `server/payroll-drafts.js:44` |
| `GET` | `/api/payroll/statutory/bonus` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:589` |
| `GET` | `/api/payroll/statutory/bonus.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, payroll_runs, payslips | `server/payroll-leave-automation.js:593` |
| `GET` | `/api/payroll/statutory/form24q` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:517` |
| `GET` | `/api/payroll/statutory/form24q.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:521` |
| `GET` | `/api/payroll/statutory/gratuity` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:532` |
| `GET` | `/api/payroll/statutory/gratuity.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures | `server/payroll-leave-automation.js:536` |
| `GET` | `/api/payroll/statutory/lwf` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:438` |
| `GET` | `/api/payroll/statutory/lwf-config` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/payroll-leave-automation.js:333` |
| `PUT` | `/api/payroll/statutory/lwf-config` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, lwf_state_configs | `server/payroll-leave-automation.js:337` |
| `GET` | `/api/payroll/statutory/lwf.csv` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, payroll_runs, payslips | `server/payroll-leave-automation.js:442` |
| `GET` | `/api/payroll/statutory/pt-slabs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | pt_state_slabs | `server/payroll-leave-automation.js:259` |
| `PUT` | `/api/payroll/statutory/pt-slabs` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | lwf_state_configs, pt_state_slabs, EXEC inattend_scoped_delete_pt_state_slabs | `server/payroll-leave-automation.js:277` |
| `GET` | `/api/payroll/statutory/summary` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | fnf_settlements, payroll_runs, tax_declarations | `server/statutory-finance.js:122` |
| `GET` | `/api/payroll/tax-declarations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, tax_declarations | `server/statutory-finance.js:531` |
| `POST` | `/api/payroll/tax-declarations/:id/review` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, payslips, tax_declarations | `server/statutory-finance.js:549` |
| `PUT` | `/api/platform/tenants/:tenantId/entitlements` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/flags/flagsRoutes.js:56` |
| `GET` | `/api/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, policy_acknowledgements | `server/lifecycle-compliance.js:1144` |
| `POST` | `/api/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies | `server/lifecycle-compliance.js:1191` |
| `PATCH` | `/api/policies/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies | `server/lifecycle-compliance.js:1216` |
| `GET` | `/api/policies/:id/acknowledgements` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, policy_acknowledgements | `server/lifecycle-compliance.js:1257` |
| `POST` | `/api/policies/:id/remind` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, policy_acknowledgements | `server/lifecycle-compliance.js:1287` |
| `GET` | `/api/preboarding` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_assets, company_policies, employee_documents, policy_acknowledgements (+1) | `server/lifecycle-compliance.js:1391` |
| `POST` | `/api/preboarding/:employeeId/initialize` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/lifecycle-compliance.js:1450` |
| `PATCH` | `/api/preboarding/items/:itemId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | preboarding_items | `server/lifecycle-compliance.js:1462` |
| `GET` | `/api/preferences` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_user_preferences | `server/preferences.js:27` |
| `PUT` | `/api/preferences/:scope` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_user_preferences | `server/preferences.js:33` |
| `GET` | `/api/punches` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:348` |
| `POST` | `/api/punches` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/app.js:361` |
| `GET` | `/api/punches/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:1044` |
| `POST` | `/api/qr-kiosk/scan` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | qr_kiosk_nonces | `server/modules/attendance/qrKioskRoutes.js:97` |
| `GET` | `/api/qr-kiosk/token` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/qrKioskRoutes.js:64` |
| `GET` | `/api/regularization/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_policies, regularization_requests | `server/regularization-policy.js:411` |
| `POST` | `/api/regularization/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, regularization_policies | `server/regularization-policy.js:437` |
| `POST` | `/api/regularization/policies/:id/status` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_policies | `server/regularization-policy.js:491` |
| `POST` | `/api/regularizations/bulk-apply` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/regularization.js:661` |
| `GET` | `/api/regularizations/bulk-context` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, regularization_requests | `server/regularization.js:281` |
| `POST` | `/api/regularizations/bulk-preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/regularization.js:655` |
| `PUT` | `/api/reporting-lines` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:183` |
| `PUT` | `/api/reporting-lines/bulk` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:392` |
| `POST` | `/api/reset-password` | bootstrap, runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/bulk-imports-backups.js:569` |
| `GET` | `/api/rosters` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/rosters.js:62` |
| `POST` | `/api/rosters` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/rosters.js:45` |
| `PUT` | `/api/rosters/:id` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/rosters.js:49` |
| `GET` | `/api/rosters/:id/revisions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_roster_revisions | `server/shift-masters.js:693` |
| `POST` | `/api/rosters/:id/weekly-off-cancel` | runtime | `gated_0068_deferred` | `covered_by_grant_candidate` | — | `server/modules/onboarding/weeklyOffResolutionRoutes.js:11` |
| `POST` | `/api/rosters/:id/weekly-off-keep` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | employee_shift_assignments, payroll_period_drafts, payroll_reconciliation, shift_roster_revisions (+2) | `server/modules/onboarding/weeklyOffResolutionRoutes.js:31` |
| `POST` | `/api/rosters/:id/weekly-off-reschedule` | runtime | `gated_0068_deferred` | `covered_by_grant_candidate` | — | `server/modules/onboarding/weeklyOffResolutionRoutes.js:16` |
| `POST` | `/api/rosters/apply-rotation` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_rotation_rules | `server/shift-masters.js:1157` |
| `POST` | `/api/rosters/batch` | runtime | `gated_site_only_write` | `covered_by_grant_candidate` | — | `server/rosters.js:48` |
| `POST` | `/api/rosters/bulk-shift-change/commit` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | bulk_shift_change_batches, employee_shift_assignments, shift_masters, shift_rosters | `server/modules/attendance/bulkShiftRoutes.js:151` |
| `POST` | `/api/rosters/bulk-shift-change/preview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/modules/attendance/bulkShiftRoutes.js:122` |
| `POST` | `/api/rosters/copy-month` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_rosters | `server/shift-masters.js:640` |
| `POST` | `/api/rosters/copy-week` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_rosters | `server/shift-masters.js:595` |
| `GET` | `/api/rosters/employees-picker` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/bulkShiftRoutes.js:89` |
| `GET` | `/api/rosters/export.csv` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:413` |
| `GET` | `/api/rosters/export.xls` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:441` |
| `POST` | `/api/rosters/from-master` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:520` |
| `POST` | `/api/rosters/publish` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | previous, shift_masters, shift_rosters | `server/shift-masters.js:548` |
| `GET` | `/api/rosters/team-grid` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/shift-masters.js:408` |
| `GET` | `/api/rosters/weekly-off-conflicts` | runtime | `gated_site_only_write` | `unreviewed_dependencies` | site_weekly_off_policies | `server/modules/onboarding/weeklyOffResolutionRoutes.js:22` |
| `GET` | `/api/salary/components` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_components | `server/salary-payroll.js:771` |
| `POST` | `/api/salary/components` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_components | `server/salary-payroll.js:780` |
| `DELETE` | `/api/salary/components/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_components, salary_templates, EXEC inattend_scoped_delete_salary_component | `server/salary-payroll.js:834` |
| `PATCH` | `/api/salary/components/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_components | `server/salary-payroll.js:804` |
| `GET` | `/api/salary/employees` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, salary_templates | `server/salary-payroll.js:987` |
| `POST` | `/api/salary/employees/:employeeId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, salary_templates | `server/salary-payroll.js:1115` |
| `GET` | `/api/salary/employees/:employeeId/history` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, salary_templates | `server/salary-payroll.js:1092` |
| `GET` | `/api/salary/pf-policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/salary-payroll.js:751` |
| `PUT` | `/api/salary/pf-policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/salary-payroll.js:755` |
| `POST` | `/api/salary/preview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_templates | `server/salary-payroll.js:945` |
| `GET` | `/api/salary/templates` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, salary_templates | `server/salary-payroll.js:863` |
| `POST` | `/api/salary/templates` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_templates | `server/salary-payroll.js:879` |
| `DELETE` | `/api/salary/templates/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, salary_templates, EXEC inattend_scoped_delete_salary_template | `server/salary-payroll.js:929` |
| `PUT` | `/api/salary/templates/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | salary_templates | `server/salary-payroll.js:904` |
| `GET` | `/api/security/ip-allowlist` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:437` |
| `POST` | `/api/security/ip-allowlist` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:454` |
| `DELETE` | `/api/security/ip-allowlist/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_company_ip_allowlist | `server/security-governance.js:474` |
| `GET` | `/api/security/policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:396` |
| `PUT` | `/api/security/policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:412` |
| `PUT` | `/api/security/users/:userId/mfa-policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:356` |
| `POST` | `/api/security/users/:userId/mfa-reset` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_user_mfa | `server/security-governance.js:376` |
| `GET` | `/api/self` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:184` |
| `GET` | `/api/self/assets` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_assets | `server/enterprise-ops.js:504` |
| `GET` | `/api/self/calendar` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays, work_mode_requests | `server/dashboards.js:61` |
| `GET` | `/api/self/comp-off` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:43` |
| `POST` | `/api/self/comp-off` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:48` |
| `GET` | `/api/self/compensation` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | compensation_revisions, employee_salary_structures, salary_templates | `server/salary-payroll.js:2110` |
| `GET` | `/api/self/compensation/letter/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/compensation-revisions.js:957` |
| `GET` | `/api/self/days` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/dashboards.js:55` |
| `GET` | `/api/self/documents` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:241` |
| `POST` | `/api/self/documents` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:258` |
| `POST` | `/api/self/documents/batch` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_documents | `server/workplace-suite.js:275` |
| `GET` | `/api/self/encashment` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:160` |
| `POST` | `/api/self/encashment` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:168` |
| `GET` | `/api/self/expenses` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claims | `server/workplace-suite.js:573` |
| `POST` | `/api/self/expenses` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claim_items, expense_claims | `server/workplace-suite.js:586` |
| `GET` | `/api/self/expenses/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/workplace-suite.js:569` |
| `GET` | `/api/self/field-trail` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:406` |
| `GET` | `/api/self/form16` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/statutory-finance.js:697` |
| `GET` | `/api/self/holidays` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/optional-holidays.js:13` |
| `POST` | `/api/self/holidays/:id/request` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/optional-holidays.js:14` |
| `GET` | `/api/self/kiosk-pin` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:107` |
| `POST` | `/api/self/kiosk-pin` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:115` |
| `GET` | `/api/self/leave` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:187` |
| `POST` | `/api/self/leave` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/self-service.js:188` |
| `GET` | `/api/self/leave-balance` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:258` |
| `GET` | `/api/self/leave-ledger` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:275` |
| `POST` | `/api/self/leave/:id/cancel` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:230` |
| `GET` | `/api/self/loans` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans | `server/workplace-suite.js:864` |
| `POST` | `/api/self/loans` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans, employee_salary_structures | `server/workplace-suite.js:873` |
| `GET` | `/api/self/loans/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/workplace-suite.js:860` |
| `GET` | `/api/self/mfa` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:273` |
| `POST` | `/api/self/mfa/disable` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_scoped_delete_user_mfa | `server/security-governance.js:326` |
| `POST` | `/api/self/mfa/enable` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:301` |
| `POST` | `/api/self/mfa/setup` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:277` |
| `GET` | `/api/self/overtime` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/attendance-policy.js:83` |
| `POST` | `/api/self/overtime` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | attendance_policies | `server/attendance-policy.js:84` |
| `GET` | `/api/self/payslips` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_runs, payslips | `server/salary-payroll.js:2200` |
| `GET` | `/api/self/payslips/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payslips | `server/salary-payroll.js:2246` |
| `GET` | `/api/self/policies` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, policy_acknowledgements | `server/lifecycle-compliance.js:1316` |
| `POST` | `/api/self/policies/:id/acknowledge` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | company_policies, policy_acknowledgements, preboarding_items | `server/lifecycle-compliance.js:1341` |
| `GET` | `/api/self/preboarding` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | preboarding_items | `server/lifecycle-compliance.js:1772` |
| `POST` | `/api/self/preboarding/:itemId/submit` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | preboarding_items | `server/lifecycle-compliance.js:1788` |
| `GET` | `/api/self/published-rosters` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/shift-masters.js:704` |
| `GET` | `/api/self/punches` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:185` |
| `POST` | `/api/self/punches` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:186` |
| `POST` | `/api/self/punches/sync` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:351` |
| `GET` | `/api/self/regularizations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_requests | `server/regularization.js:169` |
| `POST` | `/api/self/regularizations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_requests | `server/regularization.js:177` |
| `POST` | `/api/self/regularizations/evaluate` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/regularization-policy.js:513` |
| `GET` | `/api/self/regularizations/policy` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/regularization-policy.js:504` |
| `GET` | `/api/self/resignation` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | offboarding_cases | `server/lifecycle-compliance.js:390` |
| `POST` | `/api/self/resignation` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/lifecycle-compliance.js:453` |
| `POST` | `/api/self/resignation/exit-interview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | offboarding_cases, offboarding_exit_interviews, offboarding_tasks | `server/lifecycle-compliance.js:403` |
| `GET` | `/api/self/rosters` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/rosters.js:50` |
| `GET` | `/api/self/sessions` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:437` |
| `DELETE` | `/api/self/sessions/:sessionId` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_revoke_session_by_id | `server/self-service.js:455` |
| `POST` | `/api/self/sessions/revoke-others` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_revoke_other_sessions | `server/self-service.js:466` |
| `GET` | `/api/self/site-days` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/site-attendance.js:29` |
| `GET` | `/api/self/swaps` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_swap_requests | `server/shift-masters.js:720` |
| `POST` | `/api/self/swaps` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_swap_requests | `server/shift-masters.js:738` |
| `POST` | `/api/self/swaps/:id/colleague` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_swap_requests | `server/shift-masters.js:762` |
| `GET` | `/api/self/tax-declarations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_salary_structures, tax_declarations | `server/statutory-finance.js:487` |
| `POST` | `/api/self/tax-declarations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | tax_declarations | `server/statutory-finance.js:505` |
| `GET` | `/api/self/team-milestones` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/milestones.js:7` |
| `GET` | `/api/self/tickets` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_comments, helpdesk_tickets | `server/workplace-suite.js:1033` |
| `POST` | `/api/self/tickets` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | helpdesk_tickets | `server/workplace-suite.js:1047` |
| `GET` | `/api/self/today` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/dashboards.js:49` |
| `GET` | `/api/self/upcoming-holidays` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/dashboards.js:75` |
| `GET` | `/api/self/work-modes` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/regularization.js:726` |
| `POST` | `/api/self/work-modes` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/regularization.js:730` |
| `POST` | `/api/self/work-modes/:id/cancel` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/regularization.js:753` |
| `GET` | `/api/session/bootstrap` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/app.js:240` |
| `POST` | `/api/setup` | bootstrap, runtime | `setup_only_bootstrap` | `unreviewed_dependencies` | inattend_tenants, setup_lock, EXEC inattend_bootstrap_setup_state | `server/app.js:198` |
| `PATCH` | `/api/shift-masters/:id/auto-detect` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/plant-shift-contractors.js:74` |
| `POST` | `/api/shifts/auto-detect/apply` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_rosters | `server/plant-shift-contractors.js:177` |
| `POST` | `/api/shifts/auto-detect/preview` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/plant-shift-contractors.js:170` |
| `GET` | `/api/shifts/masters` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/shift-masters.js:179` |
| `POST` | `/api/shifts/masters` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/shift-masters.js:189` |
| `DELETE` | `/api/shifts/masters/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters, EXEC inattend_scoped_delete_shift_master | `server/shift-masters.js:223` |
| `PATCH` | `/api/shifts/masters/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/shift-masters.js:212` |
| `GET` | `/api/shifts/rotations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters, shift_rotation_rules | `server/shift-masters.js:1102` |
| `POST` | `/api/shifts/rotations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters, shift_rotation_rules | `server/shift-masters.js:1125` |
| `PATCH` | `/api/shifts/rotations/:id` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_rotation_rules | `server/shift-masters.js:1146` |
| `GET` | `/api/status` | bootstrap, runtime | `open_public_status` | `covered_by_grant_candidate` | — | `server/app.js:197` |
| `GET` | `/api/system/audit-events` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/dashboards.js:241` |
| `GET` | `/api/system/health` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | backup_schedules, device_event_log, devices | `server/dashboards.js:151` |
| `GET` | `/api/system/maintenance/backup` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/dashboards.js:210` |
| `GET` | `/api/system/maintenance/backup-schedule` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | backup_schedules | `server/bulk-imports-backups.js:600` |
| `PUT` | `/api/system/maintenance/backup-schedule` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | backup_schedules | `server/bulk-imports-backups.js:615` |
| `GET` | `/api/system/maintenance/export-json` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | backup_schedules, company_policies, devices, shift_masters | `server/bulk-imports-backups.js:685` |
| `POST` | `/api/system/maintenance/prune-sessions` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | EXEC inattend_prune_expired_sessions | `server/dashboards.js:192` |
| `POST` | `/api/system/maintenance/verify-restore` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | backup_schedules, payroll_runs | `server/bulk-imports-backups.js:641` |
| `GET` | `/api/team/${kind}/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/regularization.js:671` |
| `GET` | `/api/team/action-context` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/modules/attendance/managerTeamActions.js:36` |
| `GET` | `/api/team/comp-off` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:95` |
| `POST` | `/api/team/comp-off/:id/decision` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:113` |
| `GET` | `/api/team/comp-off/paged` | runtime | `gated_409_unverified` | `covered_by_grant_candidate` | — | `server/leave-enhancements.js:90` |
| `GET` | `/api/team/days` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/dashboards.js:94` |
| `GET` | `/api/team/delegations` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:487` |
| `POST` | `/api/team/delegations` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:540` |
| `DELETE` | `/api/team/delegations/:id` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/security-governance.js:574` |
| `GET` | `/api/team/expenses` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claims | `server/workplace-suite.js:667` |
| `POST` | `/api/team/expenses/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | expense_claims | `server/workplace-suite.js:685` |
| `GET` | `/api/team/expenses/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/workplace-suite.js:663` |
| `GET` | `/api/team/field-trail` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/field-kiosk.js:433` |
| `GET` | `/api/team/holidays` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/optional-holidays.js:16` |
| `POST` | `/api/team/holidays/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/optional-holidays.js:17` |
| `GET` | `/api/team/holidays/paged` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays | `server/optional-holidays.js:15` |
| `GET` | `/api/team/leave` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:202` |
| `GET` | `/api/team/leave-balances` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:221` |
| `GET` | `/api/team/leave/:id/context` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/leave-balances.js:280` |
| `POST` | `/api/team/leave/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:318` |
| `POST` | `/api/team/leave/bulk-decision` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:356` |
| `GET` | `/api/team/leave/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:189` |
| `GET` | `/api/team/loans` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans | `server/workplace-suite.js:912` |
| `POST` | `/api/team/loans/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans | `server/workplace-suite.js:927` |
| `GET` | `/api/team/loans/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/workplace-suite.js:908` |
| `GET` | `/api/team/on-behalf/options` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/modules/attendance/managerOnBehalf.js:16` |
| `GET` | `/api/team/overtime` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/attendance-policy.js:86` |
| `POST` | `/api/team/overtime/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/attendance-policy.js:87` |
| `GET` | `/api/team/overtime/paged` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/attendance-policy.js:85` |
| `GET` | `/api/team/overview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests | `server/dashboards.js:81` |
| `GET` | `/api/team/presence` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_masters | `server/self-service.js:259` |
| `GET` | `/api/team/punches` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/self-service.js:258` |
| `GET` | `/api/team/regularizations` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_requests | `server/regularization.js:692` |
| `POST` | `/api/team/regularizations/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_requests | `server/regularization.js:702` |
| `POST` | `/api/team/regularizations/bulk-decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | regularization_requests | `server/regularization.js:796` |
| `POST` | `/api/team/regularizations/on-behalf` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | payroll_period_drafts, payroll_reconciliation, regularization_requests | `server/modules/attendance/onBehalfPunch.js:34` |
| `POST` | `/api/team/requests/on-behalf` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests, optional_holidays, payroll_period_drafts, payroll_reconciliation (+1) | `server/modules/attendance/managerOnBehalf.js:21` |
| `GET` | `/api/team/rosters` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/rosters.js:51` |
| `GET` | `/api/team/site-days` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/site-attendance.js:30` |
| `GET` | `/api/team/site-overview` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | holiday_requests | `server/site-attendance.js:31` |
| `GET` | `/api/team/swaps` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_swap_requests | `server/shift-masters.js:782` |
| `POST` | `/api/team/swaps/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_roster_revisions, shift_rosters, shift_swap_requests | `server/shift-masters.js:820` |
| `POST` | `/api/team/swaps/direct` | runtime | `gated_409_unverified` | `unreviewed_dependencies` | shift_roster_revisions, shift_rosters | `server/modules/attendance/managerTeamActions.js:70` |
| `GET` | `/api/team/swaps/paged` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | shift_swap_requests | `server/shift-masters.js:776` |
| `GET` | `/api/team/upcoming-leave` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | optional_holidays | `server/self-service.js:203` |
| `GET` | `/api/team/work-modes` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/regularization.js:768` |
| `POST` | `/api/team/work-modes/:id/decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/regularization.js:778` |
| `POST` | `/api/team/work-modes/bulk-decision` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | work_mode_requests | `server/regularization.js:828` |
| `POST` | `/api/workflows/escalate` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans, expense_claims | `server/enterprise-ops.js:190` |
| `GET` | `/api/workflows/pending-l2` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | employee_loans, expense_claims | `server/enterprise-ops.js:155` |
| `GET` | `/api/workflows/rules` | runtime | `needs_runtime_evidence_or_open` | `covered_by_grant_candidate` | — | `server/enterprise-ops.js:112` |
| `PUT` | `/api/workflows/rules/:domain` | runtime | `needs_runtime_evidence_or_open` | `unreviewed_dependencies` | approval_workflow_rules | `server/enterprise-ops.js:117` |
