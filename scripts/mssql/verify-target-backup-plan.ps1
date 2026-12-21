# Dry-run / preflight check for target SQL Server 2022 recovery model & backup history.
# Read-only: never takes backups, alters recovery model, or deletes files.
# Usage: .\scripts\mssql\verify-target-backup-plan.ps1 -Server "sql01.company.local,1433" -Database "inattend_org"
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [Parameter(Mandatory = $true)][string]$Database,
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
if (-not $Execute) {
  Write-Host "DRY-RUN: Would inspect recovery_model_desc and recent FULL/DIFF/LOG backup history for '$Database' on '$Server'."
  Write-Host "Checklist reminders: encrypted off-host backups, CHECKSUM enabled, periodic RESTORE ... WITH STOPAT + DBCC CHECKDB drill."
  Write-Host "Pass -Execute to run the read-only sqlcmd check."
  exit 0
}

$sql = @"
SET NOCOUNT ON;
SELECT name, recovery_model_desc FROM sys.databases WHERE name = DB_NAME();
SELECT TOP (10) type, CONVERT(varchar(23), backup_finish_date, 126) AS finished_at, is_copy_only, key_algorithm, encryptor_type
FROM msdb.dbo.backupset
WHERE database_name = DB_NAME()
ORDER BY backup_finish_date DESC;
"@
& sqlcmd -S $Server -d $Database -N -b -W -Q $sql
if ($LASTEXITCODE -ne 0) {
  Write-Error "Backup-plan verification failed (exit $LASTEXITCODE)."
  exit $LASTEXITCODE
}
Write-Host "Confirm recovery_model_desc=FULL, recent FULL+LOG backups exist, and encryption columns are populated."
