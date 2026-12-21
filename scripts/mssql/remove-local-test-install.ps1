<#
.SYNOPSIS
  Removes the earlier InAttend SQL Server rehearsal install: database inattend_local, its three
  logins, any InAttend server started from it, and the credential files in .data\local-mssql.

.DESCRIPTION
  Permanent and cannot be undone. The script lists everything it will remove and asks you to
  type the database name before doing anything. Run it as a Windows account that is a
  SQL Server administrator. It never touches any other database or login.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\mssql\remove-local-test-install.ps1
#>
param(
  [string]$Server = '127.0.0.1',
  [string]$Database = 'inattend_local',
  [string[]]$Logins = @('inattend_local_mig', 'inattend_local_boot', 'inattend_local_run'),
  [switch]$KeepFiles
)

$ErrorActionPreference = 'Stop'
# Names alone do not prove resource ownership. This legacy script can stop
# unrelated processes and forcibly disconnect sessions, so it stays disabled.
Write-Host 'Cleanup is paused until database, login, process and file ownership can be verified. No changes were made.' -ForegroundColor Red
exit 1
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$folder = Join-Path $repoRoot '.data\local-mssql'

if ($Database -notmatch '^[A-Za-z][A-Za-z0-9_]{0,63}$') { Write-Host 'Invalid database name.' -ForegroundColor Red; exit 1 }
foreach ($l in $Logins) { if ($l -notmatch '^[A-Za-z][A-Za-z0-9_]{0,63}$') { Write-Host "Invalid login name $l." -ForegroundColor Red; exit 1 } }
if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) { Write-Host 'sqlcmd was not found. Install it with: winget install sqlcmd' -ForegroundColor Red; exit 1 }

function Invoke-Admin([string]$query) {
  $ErrorActionPreference = 'Continue'
  $out = & sqlcmd -S $Server -E -C -b -h -1 -W -Q $query 2>&1 | ForEach-Object { "$_" }
  return @{ Code = $LASTEXITCODE; Output = ($out | Out-String) }
}

# What exists now?
$loginList = ($Logins | ForEach-Object { "N'$_'" }) -join ','
$state = Invoke-Admin "SET NOCOUNT ON; SELECT CASE WHEN DB_ID(N'$Database') IS NULL THEN 'db:none' ELSE 'db:present' END; SELECT 'login:'+name FROM sys.server_principals WHERE name IN ($loginList);"
if ($state.Code -ne 0) { Write-Host "Cannot connect to SQL Server '$Server' with your Windows account:`n$($state.Output)" -ForegroundColor Red; exit 1 }
$dbPresent = $state.Output -match 'db:present'
$presentLogins = @([regex]::Matches($state.Output, 'login:(\S+)') | ForEach-Object { $_.Groups[1].Value })

$servers = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'server[\\/]index\.js' -or $_.CommandLine -match 'start-prod\.mjs' })

Write-Host 'This will permanently remove:' -ForegroundColor Yellow
if ($dbPresent) { Write-Host "  - database [$Database] on $Server" } else { Write-Host "  - (database [$Database] not found, nothing to drop)" }
foreach ($l in $presentLogins) { Write-Host "  - SQL Server login [$l]" }
foreach ($p in $servers) { Write-Host "  - running InAttend server process $($p.ProcessId): $($p.CommandLine)" }
if (-not $KeepFiles -and (Test-Path $folder)) { Write-Host "  - folder $folder (contains the rehearsal passwords)" }
if (-not $dbPresent -and -not $presentLogins.Count -and -not $servers.Count -and ($KeepFiles -or -not (Test-Path $folder))) { Write-Host 'Nothing to remove.' -ForegroundColor Green; exit 0 }
if ($servers.Count) { Write-Host '  Note: stop any InAttend server you still need BEFORE confirming; all listed processes will be stopped.' }

$answer = Read-Host "Type the database name ($Database) to confirm, or press Enter to cancel"
if ($answer -cne $Database) { Write-Host 'Cancelled. Nothing was changed.'; exit 0 }

foreach ($p in $servers) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  Write-Host "Stopped process $($p.ProcessId)."
}

if ($dbPresent) {
  $r = Invoke-Admin "ALTER DATABASE [$Database] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$Database];"
  if ($r.Code -ne 0) { Write-Host "Dropping [$Database] failed:`n$($r.Output)" -ForegroundColor Red; exit 1 }
  Write-Host "Dropped database [$Database]."
}

foreach ($l in $presentLogins) {
  # Close any remaining sessions of the login, then drop it.
  $r = Invoke-Admin "DECLARE @s NVARCHAR(MAX)=N''; SELECT @s=@s+N'KILL '+CONVERT(NVARCHAR(10),session_id)+N';' FROM sys.dm_exec_sessions WHERE login_name=N'$l' AND session_id<>@@SPID; EXEC(@s); DROP LOGIN [$l];"
  if ($r.Code -ne 0) { Write-Host "Dropping login [$l] failed:`n$($r.Output)" -ForegroundColor Red; exit 1 }
  Write-Host "Dropped login [$l]."
}

if (-not $KeepFiles -and (Test-Path $folder)) {
  Remove-Item -LiteralPath $folder -Recurse -Force
  Write-Host "Deleted $folder."
}
Write-Host 'Old rehearsal install removed.' -ForegroundColor Green
