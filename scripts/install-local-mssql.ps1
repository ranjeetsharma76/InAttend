<#
.SYNOPSIS
  One-command install of InAttend on your own SQL Server (standalone mode, one organization).

.DESCRIPTION
  Run from an elevated or normal PowerShell window as a Windows account that is a
  SQL Server administrator (sysadmin). The script:
    1. checks Node.js, npm and sqlcmd;
    2. installs npm packages if needed;
    3. creates the database and the application login (scripts\mssql\create-local-database.sql),
       unless the database already exists;
    4. writes .env.mssql with a generated password and secrets (never overwrites an existing one);
    5. runs the connection preflight, the migrations, the schema health check and the web build.
  It is safe to run again: an existing database and .env.mssql are reused, and migrations
  that are already applied are skipped.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-local-mssql.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install-local-mssql.ps1 -Server "localhost\SQLEXPRESS"
#>
param(
  [string]$Server = 'localhost',
  [string]$Database = 'InAttend',
  [string]$AppLogin = 'inattend_app',
  [int]$Port = 3000,
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot
$envFile = Join-Path $repoRoot '.env.mssql'
$template = Join-Path $repoRoot 'scripts\mssql\env.mssql.template'
$createSql = Join-Path $repoRoot 'scripts\mssql\create-local-database.sql'

function Step([string]$text) { Write-Host ''; Write-Host "=== $text ===" -ForegroundColor Cyan }
function Fail([string]$text) { Write-Host ''; Write-Host "INSTALL STOPPED: $text" -ForegroundColor Red; exit 1 }
function New-RandomBytes([int]$count) { $b = New-Object byte[] $count; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); return ,$b }
function New-Base64Secret { return [Convert]::ToBase64String((New-RandomBytes 32)) }
function New-DbPassword {
  # Letters, digits, '-' and '_' only: safe in connection strings, .env files and T-SQL literals.
  $core = [Convert]::ToBase64String((New-RandomBytes 24)).Replace('+', '-').Replace('/', '_').TrimEnd('=')
  return "In$core" + '9a-Z'
}
function Invoke-Sqlcmd-Admin([string[]]$extra) {
  # Windows PowerShell 5.1 turns redirected native stderr into errors; keep going and use the exit code.
  $ErrorActionPreference = 'Continue'
  $sqlArgs = @('-S', $Server, '-E', '-C', '-b') + $extra
  $out = & sqlcmd @sqlArgs 2>&1 | ForEach-Object { "$_" }
  return @{ Code = $LASTEXITCODE; Output = ($out | Out-String) }
}
function Invoke-Npm([string]$script) {
  Write-Host "> npm run $script"
  & npm.cmd run $script
  if ($LASTEXITCODE -ne 0) { Fail "npm run $script failed (exit code $LASTEXITCODE). See the messages above and docs\SQL_SERVER_LOCAL_INSTALL.md (Troubleshooting)." }
}

# The standalone installer provisions a db_owner runtime and bypasses the
# approved production isolation model. Keep it unavailable pending redesign.
Fail 'The standalone SQL Server installer is not production-approved. It would provision a db_owner runtime without database tenant isolation. No changes were made. See docs\SQL_SERVER_PRODUCTION_CHECKLIST.md.'

if ($Database -notmatch '^[A-Za-z][A-Za-z0-9_]{0,63}$') { Fail "Database name '$Database' must start with a letter and use only letters, digits and underscores." }
if ($AppLogin -notmatch '^[A-Za-z][A-Za-z0-9_]{0,63}$') { Fail "Login name '$AppLogin' must start with a letter and use only letters, digits and underscores." }

Step 'Checking prerequisites'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed. Install Node.js 22.13 or newer from https://nodejs.org and reopen PowerShell.' }
$nodeVersion = (& node -p "process.versions.node").Trim()
$parts = $nodeVersion.Split('.') | ForEach-Object { [int]$_ }
if ($parts[0] -lt 22 -or ($parts[0] -eq 22 -and $parts[1] -lt 13)) { Fail "Node.js $nodeVersion found; 22.13 or newer is required." }
Write-Host "Node.js $nodeVersion"
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { Fail 'npm was not found next to Node.js.' }
if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) { Fail 'sqlcmd was not found. Install it with: winget install sqlcmd   (then reopen PowerShell).' }
if (-not (Test-Path $createSql)) { Fail "Missing $createSql." }
if (-not (Test-Path $template)) { Fail "Missing $template." }

$probe = Invoke-Sqlcmd-Admin @('-h', '-1', '-W', '-Q', "SET NOCOUNT ON; SELECT CONVERT(VARCHAR(10),SERVERPROPERTY('ProductMajorVersion'))+'|'+CONVERT(VARCHAR(1),SERVERPROPERTY('IsIntegratedSecurityOnly'))+'|'+CONVERT(VARCHAR(1),IS_SRVROLEMEMBER('sysadmin'))+'|'+CASE WHEN DB_ID(N'$Database') IS NULL THEN '0' ELSE '1' END+'|'+CASE WHEN SUSER_ID(N'$AppLogin') IS NULL THEN '0' ELSE '1' END")
if ($probe.Code -ne 0) { Fail "Cannot connect to SQL Server '$Server' with your Windows account.`n$($probe.Output)`nCheck the server name (SQL Server Express is usually localhost\SQLEXPRESS), that the SQL Server service is running, and that your Windows account is a SQL Server administrator." }
$line = ($probe.Output -split "`r?`n" | Where-Object { $_ -match '^\d+\|' } | Select-Object -Last 1)
if (-not $line) { Fail "Unexpected answer from SQL Server:`n$($probe.Output)" }
$major, $winOnly, $isAdmin, $dbExists, $loginExists = $line.Trim().Split('|')
Write-Host "SQL Server major version $major on '$Server'"
if ([int]$major -lt 14) { Fail 'SQL Server 2017 or newer is required (2022 recommended).' }
if ($winOnly -eq '1') { Fail 'This SQL Server accepts Windows logins only. In SSMS: right-click the server > Properties > Security > "SQL Server and Windows Authentication mode", then restart the SQL Server service and run this script again.' }

if (-not (Test-Path (Join-Path $repoRoot 'node_modules\mssql'))) {
  Step 'Installing npm packages'
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { Fail 'npm install failed.' }
}

# Reuse the password from an existing .env.mssql, otherwise generate one.
$password = $null
if (Test-Path $envFile) {
  $existing = Get-Content -Raw $envFile
  $m = [regex]::Match($existing, '(?m)^DATABASE_URL="?[^\r\n]*?Password=([^;"\r\n]+)')
  if ($m.Success) { $password = $m.Groups[1].Value }
  if (-not $password -or $password -eq 'CHANGE_ME') { Fail ".env.mssql exists but has no usable DATABASE_URL password. Fix it, or delete .env.mssql to let this script create a new one." }
  Write-Host 'Using the existing .env.mssql.'
}

if ($dbExists -eq '0') {
  if ($isAdmin -ne '1') { Fail 'Creating the database needs a SQL Server administrator (sysadmin). Run PowerShell as a Windows account that administers SQL Server.' }
  if ($loginExists -eq '1' -and -not $password) { Fail "Login '$AppLogin' already exists but its password is unknown. Use -AppLogin <new name>, or put its connection string into .env.mssql first." }
  if (-not $password) { $password = New-DbPassword }
  Step "Creating database $Database and login $AppLogin"
  $create = Invoke-Sqlcmd-Admin @('-i', $createSql, '-v', "DatabaseName=$Database", '-v', "AppLogin=$AppLogin", '-v', "AppPassword=$password")
  Write-Host $create.Output
  if ($create.Code -ne 0) { Fail 'Database creation failed (see the SQL Server message above).' }
} else {
  Write-Host "Database $Database already exists; it will be reused (migrations skip what is already applied)."
  if (-not $password) { Fail "Database $Database exists but there is no .env.mssql with its login. Create .env.mssql from scripts\mssql\env.mssql.template, or choose a new -Database name." }
}

if (-not (Test-Path $envFile)) {
  Step 'Writing .env.mssql'
  $connection = "Server=$Server;Database=$Database;User Id=$AppLogin;Password=$password;Encrypt=true;TrustServerCertificate=true"
  $setupKey = New-Base64Secret
  $text = Get-Content -Raw $template
  $text = [regex]::Replace($text, '(?m)^DATABASE_URL=.*$', ('DATABASE_URL="' + $connection + '"'))
  $text = [regex]::Replace($text, '(?m)^INATTEND_MIGRATION_DATABASE_URL=.*$', ('INATTEND_MIGRATION_DATABASE_URL="' + $connection + '"'))
  foreach ($name in @('INATTEND_SECRET_KEY', 'QR_KIOSK_SECRET', 'SELFIE_SIGNING_SECRET')) {
    $text = [regex]::Replace($text, "(?m)^$name=.*$", ($name + '=' + (New-Base64Secret)))
  }
  $text = [regex]::Replace($text, '(?m)^INATTEND_SETUP_KEY=.*$', ('INATTEND_SETUP_KEY=' + $setupKey))
  $text = [regex]::Replace($text, '(?m)^PORT=.*$', ('PORT=' + $Port))
  [IO.File]::WriteAllText($envFile, $text, (New-Object Text.UTF8Encoding $false))
  Write-Host "Created $envFile (keep it private; it holds the database password and secrets)."
}

Step 'Checking the connection (preflight)'
Invoke-Npm 'preflight:mssql'
Step 'Creating / upgrading the schema (migrations)'
Invoke-Npm 'migrate:mssql'
Step 'Verifying the schema'
Invoke-Npm 'verify:mssql'
if (-not $SkipBuild) {
  Step 'Building the web interface'
  Invoke-Npm 'build'
}

$envText = Get-Content -Raw $envFile
$key = [regex]::Match($envText, '(?m)^INATTEND_SETUP_KEY=(.*)$').Groups[1].Value.Trim()
Write-Host ''
Write-Host 'InAttend is installed on SQL Server.' -ForegroundColor Green
Write-Host "  Start it:   npm run start:mssql"
Write-Host "  Open:       http://localhost:$Port"
if ($key) {
  Write-Host "  Setup key:  $key"
  Write-Host '  After creating your organization, delete the INATTEND_SETUP_KEY value in .env.mssql and restart.'
}
Write-Host '  Backups:    powershell -ExecutionPolicy Bypass -File scripts\mssql\backup-database.ps1'
