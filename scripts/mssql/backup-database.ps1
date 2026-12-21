<#
.SYNOPSIS
  Full backup of the InAttend SQL Server database, verified, with old backups pruned.

.DESCRIPTION
  Run as a Windows account that is a SQL Server administrator (or holds db_backupoperator on
  the database). The .bak file is written by the SQL Server service, so -BackupDir must be a
  folder the SQL Server service account can write to. The default is SQL Server's own backup
  folder. Schedule it daily with Windows Task Scheduler and copy the files off this machine.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\mssql\backup-database.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\mssql\backup-database.ps1 -Server "localhost\SQLEXPRESS" -BackupDir "D:\Backups\InAttend" -KeepDays 30
#>
param(
  [string]$Server = 'localhost',
  [string]$Database = 'InAttend',
  [string]$BackupDir = '',
  [int]$KeepDays = 0,
  [switch]$CopyOnly
)

$ErrorActionPreference = 'Stop'
if ($Database -notmatch '^[A-Za-z][A-Za-z0-9_]{0,63}$') { Write-Host 'Invalid database name.' -ForegroundColor Red; exit 1 }
if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) { Write-Host 'sqlcmd was not found. Install it with: winget install sqlcmd' -ForegroundColor Red; exit 1 }

function Invoke-Admin([string]$query) {
  $ErrorActionPreference = 'Continue'
  $out = & sqlcmd -S $Server -d master -E -C -b -x -h -1 -W -Q $query 2>&1 | ForEach-Object { "$_" }
  return @{ Code = $LASTEXITCODE; Output = ($out | Out-String) }
}

$info = Invoke-Admin "SET NOCOUNT ON; SELECT 'dir|'+CONVERT(NVARCHAR(400),SERVERPROPERTY('InstanceDefaultBackupPath')); SELECT 'edition|'+CONVERT(NVARCHAR(10),SERVERPROPERTY('EngineEdition')); SELECT 'db|'+CASE WHEN DB_ID(N'$Database') IS NULL THEN '0' ELSE '1' END;"
if ($info.Code -ne 0) { Write-Host "Cannot connect to SQL Server '$Server':`n$($info.Output)" -ForegroundColor Red; exit 1 }
$values = @{}
foreach ($line in ($info.Output -split "`r?`n")) { if ($line -match '^(\w+)\|(.*)$') { $values[$Matches[1]] = $Matches[2].Trim() } }
if ($values['db'] -ne '1') { Write-Host "Database [$Database] was not found on '$Server'." -ForegroundColor Red; exit 1 }
if (-not $BackupDir) { $BackupDir = $values['dir'] }
if (-not $BackupDir) { Write-Host 'Pass -BackupDir (a folder the SQL Server service account can write to).' -ForegroundColor Red; exit 1 }
$BackupDir = $BackupDir.TrimEnd('\')
if ($BackupDir.Contains("'")) { Write-Host 'The backup folder must not contain an apostrophe.' -ForegroundColor Red; exit 1 }

$file = $BackupDir + '\' + ("{0}_inattend_managed_{1}_{2}.bak" -f $Database, (Get-Date -Format 'yyyyMMdd_HHmmss'), [Guid]::NewGuid().ToString('N'))
# EngineEdition 4 = Express, which does not support backup compression.
$compression = ''
if ($values['edition'] -ne '4') { $compression = ', COMPRESSION' }
if ($CopyOnly) { $compression += ', COPY_ONLY' }

Write-Host "Backing up [$Database] to $file ..."
$r = Invoke-Admin "BACKUP DATABASE [$Database] TO DISK = N'$file' WITH NOINIT, CHECKSUM$compression, NAME = N'InAttend full backup'; RESTORE VERIFYONLY FROM DISK = N'$file' WITH CHECKSUM;"
Write-Host $r.Output
if ($r.Code -ne 0) { Write-Host 'Backup FAILED. If the message mentions access denied, choose a -BackupDir the SQL Server service account can write to.' -ForegroundColor Red; exit 1 }
Write-Host 'Backup completed and verified.' -ForegroundColor Green

# Prune old backups when the folder is reachable from this PC (same machine or a share).
if ($KeepDays -gt 0 -and (Test-Path -LiteralPath $BackupDir)) {
  $cutoff = (Get-Date).AddDays(-$KeepDays)
  Get-ChildItem -LiteralPath $BackupDir -Filter "$($Database)_inattend_managed_*.bak" -File |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force; Write-Host "Removed old backup $($_.Name)" }
}
