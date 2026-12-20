# Batch 5 close-out and migration audit

## Paired physical migrations

| Version | PostgreSQL | SQL Server | SQLite application migration |
|---|---|---|---|
| 0062 | [0062_batch5_digest_onboarding.sql](../migrations/postgres/0062_batch5_digest_onboarding.sql) | [0062_batch5_digest_onboarding.sql](../migrations/mssql/0062_batch5_digest_onboarding.sql) | [server/modules/onboarding/migration.js](../server/modules/onboarding/migration.js) |
| 0063 | [0063_site_weekly_off_policies.sql](../migrations/postgres/0063_site_weekly_off_policies.sql) | [0063_site_weekly_off_policies.sql](../migrations/mssql/0063_site_weekly_off_policies.sql) | [server/modules/onboarding/siteMigration.js](../server/modules/onboarding/siteMigration.js) |
| 0064 | [0064_attendance_outcome_confirmations.sql](../migrations/postgres/0064_attendance_outcome_confirmations.sql) | [0064_attendance_outcome_confirmations.sql](../migrations/mssql/0064_attendance_outcome_confirmations.sql) | [server/modules/attendance/outcomeMigration.js](../server/modules/attendance/outcomeMigration.js) |
| 0065 | [0065_attendance_outcome_voids.sql](../migrations/postgres/0065_attendance_outcome_voids.sql) | [0065_attendance_outcome_voids.sql](../migrations/mssql/0065_attendance_outcome_voids.sql) | [server/modules/attendance/outcomeVoidMigration.js](../server/modules/attendance/outcomeVoidMigration.js) |
| 0066 | [0066_roster_cancellation_view.sql](../migrations/postgres/0066_roster_cancellation_view.sql) | [0066_roster_cancellation_view.sql](../migrations/mssql/0066_roster_cancellation_view.sql) | [server/modules/onboarding/rosterCancellationMigration.js](../server/modules/onboarding/rosterCancellationMigration.js) |
| 0067 | [0067_roster_identity_stage_one.sql](../migrations/postgres/0067_roster_identity_stage_one.sql) | [0067_roster_identity_stage_one.sql](../migrations/mssql/0067_roster_identity_stage_one.sql) | [server/modules/attendance/rosterIdentityMigration.js](../server/modules/attendance/rosterIdentityMigration.js) |

The migrations are registered in `server/database.js`. SQLite execution and guards have automated coverage. The additive [PostgreSQL 0069 guards](../migrations/postgres/0069_roster_sealed_guards.sql) and [SQL Server 0069 guards](../migrations/mssql/0069_roster_sealed_guards.sql) provide roster, identity, revision, sealed snapshot and punch/regularization protections; 0068 remains reserved. The application migration runner uses the same paired files.

On 17 December 2026, SQL Server 2022 Developer executed 0062–0067 and 0069 in a disposable database with minimal prerequisite tables. The smoke check covered identity backfill, cancellation immutability and exclusion, sealed roster rejection, an overnight punch, a site-local regularization and an allowed next-day punch. This was direct SQL, not an application-runtime, full-schema upgrade, concurrency or production parity test. The local Node SQL Server driver was not configured with a disposable application login, so runtime parity was not established. The cancellation API remains restricted to SQLite until its authorization and transaction behavior are verified against the other engines.

SQL Server resolves common IANA zones to Windows zones and uses an already-supported Windows zone when available. Unmapped/ambiguous site zones use the conservative two-day sealed-period boundary, which can reject otherwise valid writes. PostgreSQL was not listening locally; live PostgreSQL execution and timezone behavior remain pending. Static batch and SQL translation checks do not establish PostgreSQL runtime parity. The 0069 guards do not replace the broader SQLite-only leave, arrears and other protected-source guards.

## Deferred roster replacement

Creating a replacement roster on the same employee/date as an immutable cancelled roster remains blocked and is a post-v1 item. Stage 0067 preserves stable identities; dependent foreign keys and the old unique constraint have not yet been migrated.

## File-size inventory

No file newly created during this close-out exceeds 220 lines. The workspace contains pre-existing untracked files longer than 220 lines (line count includes blank lines); these are listed below for future cleanup. Untracked status does not imply they were created in this pass.

- 1506 — [server/analytics-alerts.js](../server/analytics-alerts.js)
- 728 — [server/bulk-imports-backups.js](../server/bulk-imports-backups.js)
- 967 — [server/compensation-revisions.js](../server/compensation-revisions.js)
- 513 — [server/enterprise-ops.js](../server/enterprise-ops.js)
- 470 — [server/field-kiosk.js](../server/field-kiosk.js)
- 784 — [server/heatmap.js](../server/heatmap.js)
- 498 — [server/leave-accrual-service.js](../server/leave-accrual-service.js)
- 473 — [server/leave-enhancements.js](../server/leave-enhancements.js)
- 1804 — [server/lifecycle-compliance.js](../server/lifecycle-compliance.js)
- 239 — [server/modules/attendance/bulkShiftRoutes.js](../server/modules/attendance/bulkShiftRoutes.js)
- 224 — [server/modules/attendance/punchReviewRoutes.js](../server/modules/attendance/punchReviewRoutes.js)
- 236 — [server/modules/attendance/punchService.js](../server/modules/attendance/punchService.js)
- 352 — [server/modules/flags/flagsStore.js](../server/modules/flags/flagsStore.js)
- 246 — [server/modules/imports/batchImportRoutes.js](../server/modules/imports/batchImportRoutes.js)
- 252 — [server/modules/integrations/connectionsRoutes.js](../server/modules/integrations/connectionsRoutes.js)
- 234 — [server/modules/integrations/exportTemplates.js](../server/modules/integrations/exportTemplates.js)
- 381 — [server/payroll-export-templates.js](../server/payroll-export-templates.js)
- 686 — [server/payroll-leave-automation.js](../server/payroll-leave-automation.js)
- 490 — [server/plant-shift-contractors.js](../server/plant-shift-contractors.js)
- 522 — [server/regularization-policy.js](../server/regularization-policy.js)
- 2261 — [server/salary-payroll.js](../server/salary-payroll.js)
- 246 — [server/scheduler.js](../server/scheduler.js)
- 565 — [server/security-governance.js](../server/security-governance.js)
- 942 — [server/seed-realistic.js](../server/seed-realistic.js)
- 1337 — [server/shift-masters.js](../server/shift-masters.js)
- 763 — [server/statutory-finance.js](../server/statutory-finance.js)
- 329 — [server/statutory-helpers.js](../server/statutory-helpers.js)
- 1144 — [server/workplace-suite.js](../server/workplace-suite.js)
- 236 — [shared/attendance/punchCalculator.js](../shared/attendance/punchCalculator.js)
- 436 — [shared/modules/catalogData.js](../shared/modules/catalogData.js)
- 348 — [src/components/DayQuickActionDialog.tsx](../src/components/DayQuickActionDialog.tsx)
- 919 — [src/components/EmployeeOnboardingWizard.tsx](../src/components/EmployeeOnboardingWizard.tsx)
- 333 — [src/components/OrgChart.tsx](../src/components/OrgChart.tsx)
- 277 — [src/components/PayslipModal.tsx](../src/components/PayslipModal.tsx)
- 471 — [src/components/SiteGeofenceCard.tsx](../src/components/SiteGeofenceCard.tsx)
- 268 — [src/components/WhoIsAwayCalendar.tsx](../src/components/WhoIsAwayCalendar.tsx)
- 273 — [src/features/ActiveSessionsPanel.tsx](../src/features/ActiveSessionsPanel.tsx)
- 2296 — [src/features/AlertsManager.tsx](../src/features/AlertsManager.tsx)
- 430 — [src/features/AssetsManager.tsx](../src/features/AssetsManager.tsx)
- 234 — [src/features/AttendanceOutcomes.tsx](../src/features/AttendanceOutcomes.tsx)
- 605 — [src/features/BulkRegularizationModal.tsx](../src/features/BulkRegularizationModal.tsx)
- 687 — [src/features/CompensationRevisions.tsx](../src/features/CompensationRevisions.tsx)
- 302 — [src/features/ContractorsPage.tsx](../src/features/ContractorsPage.tsx)
- 739 — [src/features/DocumentsLetters.tsx](../src/features/DocumentsLetters.tsx)
- 671 — [src/features/ExpensesLoans.tsx](../src/features/ExpensesLoans.tsx)
- 553 — [src/features/ExtendedTeamHeatmap.tsx](../src/features/ExtendedTeamHeatmap.tsx)
- 326 — [src/features/HardwareIntegrations.tsx](../src/features/HardwareIntegrations.tsx)
- 382 — [src/features/JoinerReadinessDrawer.tsx](../src/features/JoinerReadinessDrawer.tsx)
- 462 — [src/features/MyPayslips.tsx](../src/features/MyPayslips.tsx)
- 521 — [src/features/OffboardingManager.tsx](../src/features/OffboardingManager.tsx)
- 452 — [src/features/PayrollExportTemplates.tsx](../src/features/PayrollExportTemplates.tsx)
- 541 — [src/features/PayrollRuns.tsx](../src/features/PayrollRuns.tsx)
- 937 — [src/features/PoliciesPreboarding.tsx](../src/features/PoliciesPreboarding.tsx)
- 375 — [src/features/RegularizationPolicyPanel.tsx](../src/features/RegularizationPolicyPanel.tsx)
- 867 — [src/features/SalaryStructures.tsx](../src/features/SalaryStructures.tsx)
- 420 — [src/features/SecurityGovernance.tsx](../src/features/SecurityGovernance.tsx)
- 1400 — [src/features/ShiftManagement.tsx](../src/features/ShiftManagement.tsx)
- 404 — [src/features/SiteKiosk.tsx](../src/features/SiteKiosk.tsx)
- 303 — [src/features/StatutoryComplianceSuite.tsx](../src/features/StatutoryComplianceSuite.tsx)
- 328 — [src/features/StatutoryFinance.tsx](../src/features/StatutoryFinance.tsx)
- 355 — [src/features/TeamLeavePage.tsx](../src/features/TeamLeavePage.tsx)
- 270 — [src/features/WorkflowsManager.tsx](../src/features/WorkflowsManager.tsx)
- 247 — [src/features/admin/imports/BulkImportWizard.tsx](../src/features/admin/imports/BulkImportWizard.tsx)
- 239 — [src/features/admin/imports/ImportStep4History.tsx](../src/features/admin/imports/ImportStep4History.tsx)
- 258 — [src/features/admin/integrations/ConnectionEditorModal.tsx](../src/features/admin/integrations/ConnectionEditorModal.tsx)
- 224 — [src/features/admin/integrations/DlqQuarantineTab.tsx](../src/features/admin/integrations/DlqQuarantineTab.tsx)
- 226 — [src/features/admin/integrations/SealedExportsPanel.tsx](../src/features/admin/integrations/SealedExportsPanel.tsx)
- 454 — [src/features/admin/modules/ModulesPage.tsx](../src/features/admin/modules/ModulesPage.tsx)
- 257 — [src/features/attendance/BulkShiftChangeModal.tsx](../src/features/attendance/BulkShiftChangeModal.tsx)
- 227 — [src/features/attendance/QrKioskScreen.tsx](../src/features/attendance/QrKioskScreen.tsx)
- 239 — [src/features/employee360/types.ts](../src/features/employee360/types.ts)
- 246 — [src/features/employees/profile360/Employee360Shell.tsx](../src/features/employees/profile360/Employee360Shell.tsx)
- 221 — [src/features/employees/profile360/IdentityLeftRail.tsx](../src/features/employees/profile360/IdentityLeftRail.tsx)
- 268 — [src/features/employees/profile360/SectionQuickEditCard.tsx](../src/features/employees/profile360/SectionQuickEditCard.tsx)
- 322 — [src/features/heatmap/HeatmapMatrixTable.tsx](../src/features/heatmap/HeatmapMatrixTable.tsx)
- 275 — [src/features/offboarding/DepartmentClearanceFormModal.tsx](../src/features/offboarding/DepartmentClearanceFormModal.tsx)
- 282 — [src/features/offboarding/ExitInterviewModal.tsx](../src/features/offboarding/ExitInterviewModal.tsx)
- 671 — [src/features/offboarding/OffboardingClearanceModal.tsx](../src/features/offboarding/OffboardingClearanceModal.tsx)
- 706 — [src/features/offboarding/SeparationLetterModal.tsx](../src/features/offboarding/SeparationLetterModal.tsx)
- 392 — [src/lib/payslipPdf.ts](../src/lib/payslipPdf.ts)
- 241 — [src/lib/tableExport.ts](../src/lib/tableExport.ts)
- 749 — [src/pages/HelpGuidePage.tsx](../src/pages/HelpGuidePage.tsx)
- 818 — [src/pages/OrganizationPage.tsx](../src/pages/OrganizationPage.tsx)
- 666 — [src/pages/PayrollWorkspace.tsx](../src/pages/PayrollWorkspace.tsx)
- 432 — [tests/batch2-attendance-parity.test.js](../tests/batch2-attendance-parity.test.js)
- 411 — [tests/batch4-integrations-sftp.test.js](../tests/batch4-integrations-sftp.test.js)
- 268 — [tests/bulk-regularization.test.js](../tests/bulk-regularization.test.js)
- 302 — [tests/compensation-revisions-and-expenses.test.js](../tests/compensation-revisions-and-expenses.test.js)
- 228 — [tests/employee360-rbac.test.js](../tests/employee360-rbac.test.js)
- 235 — [tests/enterprise-finish.test.js](../tests/enterprise-finish.test.js)
- 346 — [tests/enterprise-suite-heatmap.test.js](../tests/enterprise-suite-heatmap.test.js)
- 587 — [tests/enterprise-wave2.test.js](../tests/enterprise-wave2.test.js)
- 336 — [tests/hardware-integrations.test.js](../tests/hardware-integrations.test.js)
- 364 — [tests/lifecycle-policies-alerts.test.js](../tests/lifecycle-policies-alerts.test.js)
- 379 — [tests/module-governance-v2.test.js](../tests/module-governance-v2.test.js)
- 678 — [tests/phase1-hardening.test.js](../tests/phase1-hardening.test.js)
- 235 — [tests/phase6-enterprise.test.js](../tests/phase6-enterprise.test.js)
- 332 — [tests/phase7-enterprise.test.js](../tests/phase7-enterprise.test.js)
- 400 — [tests/points-1-2-3.test.js](../tests/points-1-2-3.test.js)
- 280 — [tests/priority1-modular-mfa.test.js](../tests/priority1-modular-mfa.test.js)
- 389 — [tests/regularization-policy.test.js](../tests/regularization-policy.test.js)

## Cross-engine runtime verification and source guards (17 December 2026)

- Added paired additive migration 0070 for sealed leave requests, confirmed absences, holidays, optional-holiday requests, overtime, arrears and arrear voids, plus immutable leave-ledger entries, calculation versions and sealed evidence. The SQLite migration number is reserved as a no-op because the existing SQLite guards remain authoritative.
- A disposable SQL Server 2022 database was initialized through the application Node driver and migration runner through schema version 70. Setup, login, session bootstrap and health returned successful responses. Live SQL writes confirmed that sealed-period leave, confirmed absence, holiday and roster edits are rejected and an open-period holiday is accepted. This is a focused smoke check, not a full end-to-end parity certification.
- PostgreSQL remains **pending live execution**: no local disposable server or connection was available. The paired SQL was statically checked only; no service was installed.
- Effective-dated employment, assignments, site time-zone versions, attendance/payroll policies and leave-type protections still require complete PostgreSQL and SQL Server parity and live checks. Existing non-SQLite fail-closed route restrictions remain in place; do not treat migration 0070 as certification of all source paths. RLS and least-privilege runtime grants also remain to be verified separately.
- 0068 same-date roster replacement remains deferred until after v1. Hindi / MOD_ESS_I18N remains unimplemented.
- Verification: TypeScript, Vite production build, 86 automated tests, and `npm audit --omit=dev` passed. The build still emits legacy Inter `.woff` assets, a pre-existing asset-hygiene exception to the current preference.
