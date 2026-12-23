# Starts the first-run wizard on loopback. Run under the Windows identity that will run InAttend.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$SecretDirectory,[ValidateRange(1,65535)][int]$Port=3000)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root
if(-not [IO.Path]::IsPathRooted($SecretDirectory) -or $SecretDirectory.StartsWith('\\')){throw 'Provide an absolute local secret directory.'}
$secret=(Get-Item -LiteralPath $SecretDirectory -Force)
if(!$secret.PSIsContainer -or ($secret.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'The secret directory must be an existing local directory, not a link.'}
foreach($file in 'dist\index.html','node_modules\express\package.json','scripts\windows\org-secret-store.ps1'){
  if(!(Test-Path -LiteralPath $file)){throw "Missing $file. Extract the release and run npm ci --omit=dev first."}
}
Get-Command node.exe -ErrorAction Stop | Out-Null
& node.exe -e "const [major,minor]=process.versions.node.split('.').map(Number);if(major<22||major===22&&minor<13)process.exit(1);require('node:sqlite')"
if($LASTEXITCODE -ne 0){throw 'Node.js 22.13 or newer with SQLite support is required.'}
if(@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $Port }).Count){throw "Port $Port is already in use. Stop the existing listener or select another port."}
$setupDir=Join-Path $root '.data\production-setup'
$config=Join-Path $root '.env.mssql'
if((Test-Path -LiteralPath $setupDir) -or (Test-Path -LiteralPath $config)){throw 'Existing setup state or SQL configuration found. Inspect it before attempting a new installation.'}
$preflight=& powershell.exe -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'org-secret-store.ps1') check $secret.FullName preflight
if($LASTEXITCODE -ne 0 -or $preflight -ne 'ok'){throw 'The secret directory failed its permission check.'}
$secureToken=Read-Host 'Choose a one-time setup token (at least 32 characters)' -AsSecureString
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try {$setupToken=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)} finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
if($setupToken.Length -lt 32 -or $setupToken.Length -gt 256){throw 'The setup token must contain 32 to 256 characters.'}
New-Item -ItemType Directory -Path $setupDir | Out-Null
$random=[byte[]]::new(32)
$rng=[Security.Cryptography.RandomNumberGenerator]::Create()
try {$rng.GetBytes($random)} finally {$rng.Dispose()}
$vaultKey=([BitConverter]::ToString($random)).Replace('-','').ToLowerInvariant()
[Array]::Clear($random,0,$random.Length)
foreach($name in 'DATABASE_URL','INATTEND_BOOTSTRAP_DATABASE_URL','INATTEND_COMPANY_DB_URLS','INATTEND_SINGLE_SQL_IDENTITY','INATTEND_SINGLE_SQL_COMPANIES','INATTEND_SQL_SECRET_REF','INATTEND_SQL_SECRET_DIR_B64','INATTEND_TRUSTED_TENANT_ROUTING','INATTEND_MSSQL_SINGLE_ORG','INATTEND_MSSQL_FLAG_STORAGE','INATTEND_SERVICE_HOST'){
  Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
}
$env:NODE_ENV='production'
$env:DB_PROVIDER='sqlite'
$env:HOST='127.0.0.1'
$env:PORT=[string]$Port
$env:SQLITE_PATH=Join-Path $setupDir 'bootstrap.db'
$env:INATTEND_INSTALL_STATE_PATH=Join-Path $setupDir 'installation-state.json'
$env:INATTEND_MSSQL_ENV_OUTPUT=$config
$env:INATTEND_EXPERIMENTAL_SINGLE_SQL_SETUP='1'
$env:INATTEND_SQL_SECRET_DIR=$secret.FullName
$env:INATTEND_SETUP_KEY=$setupToken
$env:INATTEND_SECRET_KEY=$vaultKey
Write-Host "Open http://127.0.0.1:$Port and follow the setup steps. Keep this window open until configuration is saved."
Write-Host 'Enter the same one-time setup token in the wizard. If setup fails, inspect the database and setup state before retrying.'
& node.exe scripts/start-prod.mjs
if($LASTEXITCODE -ne 0){throw 'Setup server stopped with an error. Inspect its output before retrying.'}
