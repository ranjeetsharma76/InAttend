# Dry-run / preflight check for target SQL Server 2022 TLS & version.
# Read-only: never alters server settings, certificates, logins, or databases.
# Usage: .\scripts\mssql\verify-target-tls.ps1 -Server "sql01.company.local,1433" -Database "inattend_org"
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [Parameter(Mandatory = $true)][string]$Database,
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
if (-not $Execute) {
  Write-Host "DRY-RUN: Would verify CA-trusted TLS (Encrypt=true;TrustServerCertificate=false) and SQL Server >= 2022 on '$Server' / '$Database'."
  Write-Host "Pass -Execute to run the read-only sqlcmd check."
  exit 0
}

$sql = "SET NOCOUNT ON; SELECT CONVERT(nvarchar(128), SERVERPROPERTY('ProductVersion')) AS version, CONVERT(nvarchar(128), SERVERPROPERTY('Edition')) AS edition, encrypt_option FROM sys.dm_exec_connections WHERE session_id = @@SPID;"
# -N enforces encryption; omits -C so self-signed/untrusted certificates are rejected.
& sqlcmd -S $Server -d $Database -N -b -h -1 -W -s "|" -Q $sql
if ($LASTEXITCODE -ne 0) {
  Write-Error "TLS/version verification failed (exit $LASTEXITCODE). Verify CA-trusted certificate and SQL Server 2022+."
  exit $LASTEXITCODE
}
Write-Host "OK: TLS connection established without TrustServerCertificate override. Confirm ProductVersion starts with 16.x+ and encrypt_option=TRUE."
