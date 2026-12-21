# SQL Server v116 cleanup review

Status: **fixture checks passed; runtime grants remain withheld pending workflow review**. This is not a production release approval.

## Disposable verification

`node scripts/verify-mssql-v116-cleanup.mjs <server> <owned-scratch-directory>` creates and removes only the marker-guarded P0 fixture. On the local SQL Server 2022 instance, the exercise migrated a fresh database through v116 and reported zero leftovers. Under a separate restricted SQL login it verified:

- All 24 procedures have one expected certificate signature, caller execution context, and a certificate without a private key. Public has no execute grants.
- All 24 runtime grants were absent before the fixture explicitly granted them. All 28 legacy cleanup procedures were unavailable to the runtime.
- Each procedure rejects missing company context and a different company; each accepts a correctly scoped call against a nonexistent record and returns zero. Both tenant-aware procedures also reject an unrelated tenant.
- All 24 procedures were exercised against real synthetic rows. For each of the other 23 procedures, a company-A principal could delete its own record, could not delete company B's record while claiming company A, and rollback restored the deleted record. A company-A holiday was deleted and the company-B holiday remained unchanged. The runtime had no direct DELETE on the holiday table, no db_owner role, and no CREATE TABLE permission.
- The certificate user had no database role membership or grants outside the migration's declared table-level permission set.

The fixture also created an organization-wide (`company_id IS NULL`) external mapping and integration connection. The company-A principal was able to delete both through the tenant-aware procedures; the transaction rollback restored them. It did not exercise failure midway through a multi-step route, every site-level authorization path, or real deployment identities.

## Grant decision

The review-only grant generators deliberately withhold all 24 v116 EXECUTE grants. Add a procedure to a role-specific candidate only after its corresponding API authorization, real-row behavior, rollback, company and applicable site boundaries have been tested with restricted identities. Several existing routes hard-delete data; review their lifecycle requirements and dependencies before approving those operations. Avoid a blanket grant merely because the company-scope guard passed.

| Group | Procedures | Additional review before grant |
| --- | --- | --- |
| Device and identity | `inattend_scoped_revoke_device_credential`, `inattend_scoped_delete_user_mfa` | Credential rotation/revocation and MFA recovery; ownership and user/site authorization. |
| Alerts and assets | `inattend_scoped_delete_alert_deliveries`, `inattend_scoped_delete_alert_rules_by_channel`, `inattend_scoped_delete_alert_rule`, `inattend_scoped_delete_alert_channel`, `inattend_scoped_delete_asset_events`, `inattend_scoped_delete_company_asset` | Dependent-row handling, audit retention, and atomic rollback. |
| Leave | `inattend_scoped_delete_leave_holiday`, `inattend_scoped_delete_leave_type` | Holiday behavior has one live-row check; test linked requests, history, sealed periods and route-level permission. |
| Organization | `inattend_scoped_delete_site_time_zones`, `inattend_scoped_delete_site`, `inattend_scoped_delete_org_master`, `inattend_scoped_delete_reporting_line`, `inattend_scoped_delete_company_ip_allowlist`, `inattend_scoped_delete_company_announcement`, `inattend_scoped_delete_shift_master` | Historical references, site scope, dependency checks and protected periods. |
| Payroll | `inattend_scoped_delete_payroll_export_template`, `inattend_scoped_delete_pt_state_slabs`, `inattend_scoped_delete_salary_component`, `inattend_scoped_delete_salary_template` | Effective dates, payroll history, sealed periods and atomic replacement. |
| Imports and integrations | `inattend_scoped_delete_import_mapping_profile`, `inattend_scoped_delete_external_code_mapping`, `inattend_scoped_delete_integration_connection` | Retention and rollback; verify permissions for tenant-wide rows whose `company_id` is null. |

The registry table has a public SELECT DENY. Both tenant-aware procedures passed same-tenant, wrong-tenant and real-row checks under the signed caller context. **Grant review finding:** a company principal with EXECUTE can delete tenant-wide rows, so those two grants require an independently verified organization-level authorization boundary; a company-scoped grant alone is insufficient. Their HTTP routes currently permit selecting tenant-wide rows, so this is a real decision, not a hypothetical limitation.

All 24 v116 procedures perform hard deletes. The requested archive-only lifecycle and production least-privilege design are not established by signing these procedures. Consequently the review recommends **withholding all 24 from production grant candidates** until each workflow has an approved lifecycle, dependency and authorization decision. This is the conclusion of the current grant review, not evidence that all workflows have been independently certified.

Migration 0116 has already been applied to the local disposable database. Do not edit it; use a new additive migration for changes. No grants were added to the local application database by this exercise.
