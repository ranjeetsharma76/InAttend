param(
  [switch]$PreflightOnly,
  [switch]$ApplyMigrations,
  [switch]$GoLiveCheck,
  [switch]$RequireRlsOn,
  [switch]$AllowRlsOffSetup,
  [string]$RuntimePrincipal = '',
  [string]$ConnectionEnvVar = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$modeCount = @($PreflightOnly, $ApplyMigrations, $GoLiveCheck | Where-Object { $_ }).Count
if ($modeCount -eq 0) {
  $PreflightOnly = $true
}
if ($modeCount -gt 1) {
  Write-Error 'Specify only one of -PreflightOnly, -ApplyMigrations, or -GoLiveCheck.'
  exit 1
}

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot

function Read-SecretEnv {
  param([string]$Name)
  $existing = [Environment]::GetEnvironmentVariable($Name, 'Process')
  if (-not [string]::IsNullOrWhiteSpace($existing)) {
    return @{ Value = $existing; Prompted = $false }
  }
  $secure = Read-Host -Prompt "Enter value for $Name (input hidden)" -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    if ([string]::IsNullOrWhiteSpace($plain)) {
      throw "Value for $Name cannot be empty."
    }
    return @{ Value = $plain; Prompted = $true }
  } finally {
    if ($bstr -ne [IntPtr]::Zero) {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
  }
}

$targetVar = if ($ConnectionEnvVar) {
  $ConnectionEnvVar
} elseif ($ApplyMigrations -or $GoLiveCheck) {
  'INATTEND_MIGRATION_DATABASE_URL'
} else {
  if ($env:INATTEND_MIGRATION_DATABASE_URL) { 'INATTEND_MIGRATION_DATABASE_URL' } else { 'DATABASE_URL' }
}

$secretObj = $null
try {
  $secretObj = Read-SecretEnv -Name $targetVar
  [Environment]::SetEnvironmentVariable($targetVar, $secretObj.Value, 'Process')
  $env:DB_PROVIDER = 'mssql'

  Write-Host "=== Step 1: SQL Server 2022 Preflight ($targetVar) ==="
  & node scripts/mssql-preflight.mjs $targetVar
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Preflight failed with exit code $LASTEXITCODE. No migrations were executed."
    exit $LASTEXITCODE
  }

  if ($GoLiveCheck) {
    Write-Host ''
    Write-Host '=== Go-Live Gate (node scripts/mssql-go-live-gate.mjs) ==='
    if (-not $AllowRlsOffSetup) {
      Write-Host 'Production checks require INATTEND_RUNTIME_AUDIT_DATABASE_URL, DATABASE_URL, INATTEND_BOOTSTRAP_DATABASE_URL and INATTEND_COMPANY_DB_URLS in the process environment.'
      Write-Host 'The runtime audit connection must use the principal named by -RuntimePrincipal; connection values are not printed.'
    }
    if ($targetVar -ne 'INATTEND_MIGRATION_DATABASE_URL') {
      $env:INATTEND_MIGRATION_DATABASE_URL = $secretObj.Value
    }
    $gateArgs = @('scripts/mssql-go-live-gate.mjs')
    if ($AllowRlsOffSetup) { $gateArgs += '--allow-rls-off-setup' }
    if ($RuntimePrincipal) {
      $gateArgs += '--check-runtime-grants'
      $gateArgs += $RuntimePrincipal
    }
    & node @gateArgs
    if ($LASTEXITCODE -ne 0) {
      Write-Error "Go-live gate failed with exit code $LASTEXITCODE."
      exit $LASTEXITCODE
    }
    Write-Host 'Go-live gate passed.'
    exit 0
  }

  if ($PreflightOnly) {
    Write-Host ''
    Write-Host 'Preflight complete (-PreflightOnly). No schema changes were made.'
    exit 0
  }

  if ($targetVar -ne 'INATTEND_MIGRATION_DATABASE_URL') {
    $env:INATTEND_MIGRATION_DATABASE_URL = $secretObj.Value
  }

  Write-Host ''
  Write-Host '=== Step 2: Running migrations (node scripts/migrate-database.js) ==='
  & node scripts/migrate-database.js
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Migration failed with exit code $LASTEXITCODE."
    exit $LASTEXITCODE
  }

  Write-Host ''
  Write-Host '=== Step 3: Verifying schema health (node scripts/verify-mssql-schema-health.mjs) ==='
  $prevDbUrl = $env:DATABASE_URL
  try {
    $env:DATABASE_URL = $env:INATTEND_MIGRATION_DATABASE_URL
    & node scripts/verify-mssql-schema-health.mjs
    if ($LASTEXITCODE -ne 0) {
      Write-Error "Schema health check failed with exit code $LASTEXITCODE."
      exit $LASTEXITCODE
    }
  } finally {
    $env:DATABASE_URL = $prevDbUrl
  }

  Write-Host ''
  Write-Host '=== Remaining Manual Post-Install Steps (Operator-Owned) ==='
  Write-Host '1. Ensure CA-trusted TLS cert is installed and use Encrypt=true;TrustServerCertificate=false.'
  Write-Host '2. Provision separate least-privilege bootLogin and runLogin (NO db_owner, NO DDL).'
  Write-Host '3. Generate reviewed least-privilege grants via: node scripts/generate-mssql-grants.mjs --boot <boot> --run <run> --audit <audit> [--sftp] [--setup]'
  Write-Host '4. (Includes 9 boot discovery procs, 5 session procs, 7 0092-signed procs, 21 0094-signed Tier 4 procs, and 3 audit procs — zero DELETE, zero db_owner.)'
  Write-Host '5. Stage 3-policy RLS (STATE=OFF), run POST /api/setup, insert principal grants, REVOKE setup_state, turn RLS ON, then run: .\scripts\install-mssql.ps1 -GoLiveCheck -RequireRlsOn -RuntimePrincipal <run>'
  Write-Host '5. Start with: npm start (uses scripts/start-prod.mjs; defaults NODE_ENV=production).'
  Write-Host '6. Bootstrap initial Admin via POST /api/setup (SetupWizard UI stays SQLite-only).'
  Write-Host '7. Remove INATTEND_SETUP_KEY, restart, and run: SET QUOTED_IDENTIFIER ON; REVOKE EXECUTE ON OBJECT::dbo.inattend_bootstrap_setup_state FROM [<run_login>];'
  Write-Host '8. Enable INATTEND_TRUSTED_TENANT_ROUTING=1 with reviewed RLS (scripts/generate-mssql-rls-policy.mjs); run node scripts/inspect-runtime-isolation.js and review docs/SQL_SERVER_MASTER_AUDIT.md before go-live.'
  Write-Host '9. Note: manual sqlcmd writes on filtered-index tables require -I; direct SQL flag updates do not bust in-process cache. Do NOT weaken 0071/0073/0080 DENY ... TO public.'
} finally {
  if ($secretObj -and $secretObj.Prompted) {
    [Environment]::SetEnvironmentVariable($targetVar, $null, 'Process')
    if ($env:INATTEND_MIGRATION_DATABASE_URL -eq $secretObj.Value) {
      $env:INATTEND_MIGRATION_DATABASE_URL = $null
    }
  }
  Pop-Location
}
