param([switch]$SkipBuild)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Set-Location (Resolve-Path "$PSScriptRoot\..")
if(!$SkipBuild){
  & npm.cmd run build
  if($LASTEXITCODE){throw 'Build failed'}
}
if(!(Test-Path dist/index.html)){throw 'Missing compiled UI'}
[IO.Directory]::CreateDirectory((Join-Path $PWD '.data')) | Out-Null
$dir=New-Item -ItemType Directory -Path (Join-Path '.data' ('release-'+[guid]::NewGuid().ToString('N')))
$files=@('dist','package.json','package-lock.json','docs/DEPLOY.md','docs/PRODUCTION_RELEASE_GUIDE.md','docs/SINGLE_SQL_IDENTITY_MIGRATION.md','docs/SINGLE_SQL_SERVICE_RECOVERY.md','docs/P28.md','docs/P28-STATUTORY.md','scripts/mssql/production-backups.ps1','scripts/start-prod.mjs','scripts/windows/start-setup.ps1',
  'scripts/mssql/install-agent.sql','scripts/mssql/test-recovery.ps1','scripts/mssql/check-local.mjs',
  'scripts/mssql/test-agent-backup.ps1','scripts/windows/health-mail.mjs','docs/P18.md',
  'scripts/verify-mssql-schema-health.mjs','scripts/rest-gateway.mjs',
  'scripts/windows/install-service.ps1','scripts/windows/InAttendService.cs',
  'scripts/windows/deploy-service.ps1','scripts/windows/monitor.ps1','scripts/windows/register-monitor.ps1',
  'scripts/windows/enable-lan.ps1','scripts/windows/check-lan.mjs',
  'scripts/windows/org-secret-store.ps1','scripts/windows/org-secret-recovery.ps1','scripts/windows/managed-sql-setup-login.ps1','scripts/windows/recover-managed-setup.mjs','scripts/windows/test-service-identity.ps1',
  'tests/fixtures/RecoveryServiceHost.cs','tests/fixtures/org-recovery-certs.ps1','tests/windows-org-secret-store.test.js','tests/mssql-service-recovery.test.js',
  'scripts/windows/verify-recovery-config.ps1','scripts/windows/recover-org-secret.mjs',
  'scripts/windows/renewal.ps1','scripts/windows/update-service.ps1','docs/UPGRADE.md',
  'scripts/windows/install-home.ps1','scripts/mssql/install-demo.mjs','scripts/mssql/demo-grants.sql',
  'scripts/mssql/exercise-companies.mjs','scripts/mssql/check-demo-grants.mjs',
  'scripts/mssql/upgrade-142.ps1','scripts/mssql/backup-database.ps1','docs/HOME.md',
  'scripts/mssql/retain-local.sql','scripts/mssql/configure-retention.ps1')
$files+=git ls-files -- server shared migrations
if($LASTEXITCODE){throw 'Unable to enumerate source'}
foreach($file in $files){
  if($file -ne 'dist' -and $file -notmatch '\.(js|ts|mjs|md|json|sql|ps1|cs)$'){throw "Unexpected source $file"}
  $target=Join-Path $dir.FullName $file
  [IO.Directory]::CreateDirectory((Split-Path $target)) | Out-Null
  Copy-Item -LiteralPath $file -Destination $target -Recurse
}
$revision=(& git rev-parse HEAD).Trim()
if($LASTEXITCODE -ne 0 -or $revision -notmatch '^[a-f0-9]{40}$'){throw 'Unable to identify source revision'}
$trackedChanges=@(& git status --porcelain --untracked-files=no)
if($LASTEXITCODE -ne 0){throw 'Unable to inspect source status'}
$manifest=@{sourceRevision=$revision;trackedChangesPresent=($trackedChanges.Count -gt 0);packagedAtUtc=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $dir.FullName 'release-manifest.json'),$manifest,[Text.UTF8Encoding]::new($false))
$unsafe=Get-ChildItem -LiteralPath $dir.FullName -File -Recurse -Force |
  Where-Object { $_.Name -match '^\.env|\.(bak|trn|pem|cer|crt|pfx|p12|key|db|sqlite|map)$' }
if($unsafe){throw 'Check release contents before packaging'}
$archive=Join-Path $dir.Parent.FullName ($dir.Name+'.zip')
[System.IO.Compression.ZipFile]::CreateFromDirectory($dir.FullName,$archive)
$hash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
Set-Content -LiteralPath "$archive.sha256" -Value "$hash  $(Split-Path $archive -Leaf)" -Encoding ascii
Write-Output $archive
