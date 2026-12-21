# Phase 1 Single-Organization SQL Server — Module-by-Module Grant Matrix

> Generated from [single-org-route-inventory.json](single-org-route-inventory.json). Review-only aid for DBA sign-off; **do not** grant any listed object automatically.

| Module | Routes | Covered | Unreviewed Deps | Legacy Cleanup Refs | Gated (`409`) | Unreviewed Tables | Unreviewed Procs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Attendance & Shifts** | 63 | 28 | 35 | 0 | 10 | 16 | 1 |
| **Devices & Kiosk** | 31 | 12 | 19 | 0 | 23 | 11 | 1 |
| **Imports & Integrations** | 37 | 11 | 26 | 0 | 1 | 18 | 3 |
| **Leave & Holidays** | 54 | 40 | 14 | 0 | 15 | 5 | 2 |
| **Lifecycle & Offboarding** | 34 | 4 | 30 | 0 | 0 | 20 | 2 |
| **Org, Auth & Admin** | 129 | 61 | 68 | 0 | 1 | 44 | 12 |
| **Other** | 141 | 65 | 76 | 0 | 0 | 38 | 4 |
| **Payroll & Statutory** | 114 | 24 | 90 | 0 | 22 | 36 | 4 |

## Legacy Cleanup Procedures Requiring Scoped Replacements

## Unreviewed Tables by Module

### Attendance & Shifts (16)
`attendance_policies`, `attendance_reviews`, `bulk_shift_change_batches`, `employee_shift_assignments`, `overtime_policies`, `payroll_period_drafts`, `payroll_reconciliation`, `previous`, `regularization_policies`, `regularization_requests`, `shift_masters`, `shift_roster_revisions`, `shift_rosters`, `shift_rotation_rules`, `shift_swap_requests`, `site_weekly_off_policies`

### Devices & Kiosk (11)
`device_credential_revocations`, `device_credentials`, `device_employee_mappings`, `device_event_log`, `device_heartbeats`, `device_mapping_history`, `device_mapping_reviews`, `device_site_bindings`, `devices`, `kiosk_heartbeats`, `qr_kiosk_nonces`

### Imports & Integrations (18)
`attendance_daily`, `device_employee_mappings`, `device_mapping_history`, `employee_salary_structures`, `external_code_mappings`, `historical_payroll_summaries`, `import_mapping_profiles`, `integration_connections`, `integration_dlq`, `integration_sync_runs`, `onboarding_progress`, `ot_od_records`, `payroll_period_drafts`, `payroll_reconciliation`, `person_relationships`, `preboarding_items`, `sealed_export_runs`, `shift_rosters`

### Leave & Holidays (5)
`holiday_requests`, `leave_accrual_rules`, `leave_accrual_runs`, `optional_holidays`, `work_mode_requests`

### Lifecycle & Offboarding (20)
`asset_events`, `company_assets`, `company_policies`, `device_employee_mappings`, `employee_documents`, `employee_loans`, `employee_salary_structures`, `expense_claim_items`, `fnf_settlements`, `offboarding`, `offboarding_cases`, `offboarding_exit_interviews`, `offboarding_separation_letters`, `offboarding_tasks`, `onboarding_progress`, `policy_acknowledgements`, `preboarding_items`, `shift_masters`, `site_weekly_off_policies`, `user_role_grants`

### Org, Auth & Admin (44)
`alert_channels`, `alert_deliveries`, `alert_rules`, `alert_scheduler_config`, `approval_workflow_rules`, `attendance_outcome_confirmation_voids`, `attendance_outcome_confirmations`, `company_announcements`, `company_assets`, `company_policies`, `compensation_revisions`, `contractor_muster_logs`, `contractor_vendors`, `contractor_workers`, `device_employee_mappings`, `device_heartbeats`, `device_site_bindings`, `devices`, `digest_configs`, `digest_delivery_logs`, `email`, `employee_documents`, `employee_loans`, `employee_salary_structures`, `employee_shift_assignments`, `expense_claim_items`, `expense_claims`, `helpdesk_comments`, `helpdesk_tickets`, `inattend_tenants`, `kiosk_heartbeats`, `offboarding_cases`, `payroll_period_drafts`, `payroll_reconciliation`, `payroll_runs`, `payroll_site_signoffs`, `payslips`, `person_relationships`, `policy_acknowledgements`, `regularization_requests`, `setup_lock`, `shift_masters`, `site_weekly_off_policies`, `work_mode_requests`

### Other (38)
`attendance_policies`, `backup_schedules`, `company_assets`, `company_policies`, `company_user_preferences`, `compensation_arrears_queue`, `compensation_revisions`, `device_credentials`, `device_employee_mappings`, `device_event_log`, `device_events`, `devices`, `employee_documents`, `employee_loans`, `employee_salary_structures`, `expense_claim_items`, `expense_claims`, `helpdesk_comments`, `helpdesk_tickets`, `holiday_requests`, `integration_connections`, `offboarding_cases`, `offboarding_exit_interviews`, `offboarding_tasks`, `optional_holidays`, `payroll_period_drafts`, `payroll_reconciliation`, `payroll_runs`, `payslips`, `policy_acknowledgements`, `preboarding_items`, `regularization_requests`, `salary_templates`, `shift_masters`, `shift_swap_requests`, `tax_declarations`, `user_role_grants`, `work_mode_requests`

### Payroll & Statutory (36)
`attendance_reviews`, `company_assets`, `compensation_arrears_queue`, `device_event_log`, `employee_loans`, `employee_salary_structures`, `expense_claims`, `fnf_settlements`, `holiday_requests`, `lwf_state_configs`, `manual_payroll_handoffs`, `optional_holidays`, `payroll_arrears`, `payroll_arrears_voids`, `payroll_calculation_versions`, `payroll_confirmed_absences`, `payroll_evidence_reviews`, `payroll_evidence_snapshots`, `payroll_export_templates`, `payroll_period_drafts`, `payroll_policies`, `payroll_reconciliation`, `payroll_reconciliation_events`, `payroll_runs`, `payroll_sealed_snapshots`, `payroll_site_signoff_policies`, `payroll_site_signoff_withdrawals`, `payroll_site_signoffs`, `payslips`, `pt_state_slabs`, `regularization_requests`, `salary_components`, `salary_templates`, `shift_masters`, `site`, `tax_declarations`

