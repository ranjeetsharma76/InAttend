param(
  [string]$Source = 'C:\InAttend',
  [string]$Destination = 'C:\InAttend-AI-Studio-Review',
  [string]$ZipPath = 'D:\Development\InAttend-AI-Studio-Review.zip'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$files = @(
  'package.json',
  'docs/SQL_SERVER_PRODUCTION_CHECKLIST.md',
  'docs/SQL_SERVER_ARCHITECTURE_REMEDIATION.md',
  'docs/INSTALLATION_GUIDE.md',
  'docs/TENANT_ISOLATION_ROLLOUT.md',
  'migrations/mssql/0079_setup_state_check.sql',
  'migrations/mssql/0080_flag_staging_grants.sql',
  'migrations/mssql/0081_mssql_nullable_unique_indexes.sql',
  'migrations/mssql/0082_external_code_mappings_indexes.sql',
  'migrations/mssql/0083_audit_and_operator_procs.sql',
  'migrations/mssql/0084_bootstrap_counters.sql',
  'migrations/mssql/0085_bootstrap_trigger_health.sql',
  'migrations/mssql/0086_flag_operator_procs.sql',
  'migrations/postgres/0079_setup_state_check.sql',
  'migrations/postgres/0080_flag_staging_grants.sql',
  'migrations/postgres/0082_external_code_mappings_indexes.sql',
  'migrations/postgres/0083_audit_and_operator_procs.sql',
  'migrations/postgres/0084_bootstrap_counters.sql',
  'migrations/postgres/0086_flag_operator_procs.sql',
  'server/modules/attendance/setupStateCheckMigration.js',
  'server/modules/attendance/flagStagingGrantsMigration.js',
  'server/modules/attendance/mssqlNullableUniqueMigration.js',
  'server/modules/attendance/externalCodeMappingsIndexesMigration.js',
  'server/modules/attendance/auditOperatorProcsMigration.js',
  'server/modules/attendance/bootstrapCountersMigration.js',
  'server/modules/attendance/bootstrapTriggerHealthMigration.js',
  'server/modules/attendance/flagOperatorProcsMigration.js',
  'server/bootstrap-discovery.js',
  'server/database.js',
  'server/db-dialect.js',
  'server/db-tenant-scope.js',
  'server/site-scope.js',
  'server/sealed-time.js',
  'server/app.js',
  'server/index.js',
  'server/access.js',
  'server/leave-balances.js',
  'server/leave-accrual-service.js',
  'server/payroll-drafts.js',
  'server/payroll-manual.js',
  'server/payroll-policy.js',
  'server/payroll-reconciliation.js',
  'server/payroll-site-signoff.js',
  'server/payroll-arrears.js',
  'server/attendance-policy.js',
  'server/device-events.js',
  'server/salary-payroll.js',
  'server/bulk-imports-backups.js',
  'server/compensation-revisions.js',
  'server/statutory-finance.js',
  'server/plant-shift-contractors.js',
  'server/workplace-suite.js',
  'server/lifecycle-compliance.js',
  'server/heatmap.js',
  'server/modules/directory/directoryRoutes.js',
  'server/modules/attendance/managerOnBehalf.js',
  'server/modules/attendance/onBehalfPunch.js',
  'server/modules/onboarding/weeklyOffResolutionRoutes.js',
  'server/modules/customFields/employeeCustomFieldsHelper.js',
  'server/modules/imports/backfillDatasetsEngine.js',
  'server/modules/imports/employeeMapperEngine.js',
  'src/features/SetupWizard.tsx',
  'scripts/migrate-database.js',
  'scripts/verify-mssql-schema-health.mjs',
  'scripts/verify-mssql-onbehalf.mjs',
  'tests/mssql-fixes-regression.test.js',
  'tests/bootstrap-setup-state.test.js',
  'tests/on-behalf-cross-engine-gate.test.js',
  'tests/setup-recovery-ui.test.js',
  'tests/db-dialect.test.js'
)

if (Test-Path $Destination) { Remove-Item -Recurse -Force $Destination }
New-Item -ItemType Directory -Force -Path $Destination | Out-Null

$manifest = @()
foreach ($rel in $files) {
  $from = Join-Path $Source $rel
  if (-not (Test-Path $from)) { Write-Warning "Missing: $rel"; continue }
  $to = Join-Path $Destination $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
  Copy-Item -Path $from -Destination $to -Force
  $item = Get-Item $from
  $manifest += '{0,-68} {1,8} B  {2}' -f $rel, $item.Length, $item.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
}
$manifest | Out-File -FilePath (Join-Path $Destination 'MANIFEST.txt') -Encoding utf8

if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Compress-Archive -Path "$Destination\*" -DestinationPath $ZipPath -Force
Write-Host "Copied $($manifest.Count) files to $Destination and created $ZipPath"
