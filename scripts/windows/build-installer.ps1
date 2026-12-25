param([switch]$SkipBuild)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root
$revision=(& git rev-parse HEAD).Trim()
if($LASTEXITCODE -ne 0 -or $revision -notmatch '^[a-f0-9]{40}$'){throw 'Cannot identify source revision.'}
$dirty=@(& git status --porcelain --untracked-files=normal).Count -gt 0
$buildRoot=Join-Path $root ('.data\installer-build-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $buildRoot | Out-Null
$packageArgs=@();if($SkipBuild){$packageArgs+='-SkipBuild'}
$release=@(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\package-production.ps1') @packageArgs)
if($LASTEXITCODE -ne 0){throw 'Release packaging failed.'}
$archive=$release[-1]
$stage=Join-Path $buildRoot 'stage'
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$stage)
Push-Location $stage
try { & npm.cmd ci --omit=dev --no-audit --no-fund;if($LASTEXITCODE -ne 0){throw 'Production dependency installation failed.'} } finally { Pop-Location }
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$version=(& $node -p 'process.versions.node').Trim()
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid Node.js version.'}
$architecture=(& $node -p 'process.arch').Trim()
if($architecture -ne 'x64'){throw 'The self-contained installer requires an x64 Node.js runtime.'}
& $node -e "const [major,minor]=process.versions.node.split('.').map(Number);if(major<22||major===22&&minor<13)process.exit(1);require('node:sqlite')"
if($LASTEXITCODE -ne 0){throw 'Node.js 22.13 or newer with SQLite support is required.'}
New-Item -ItemType Directory -Path (Join-Path $stage 'runtime') | Out-Null
Copy-Item -LiteralPath $node -Destination (Join-Path $stage 'runtime\node.exe')
[IO.File]::WriteAllText((Join-Path $stage 'runtime\VERSION.txt'),"Node.js $version`r`n",[Text.Encoding]::ASCII)
$licensePath=Join-Path $stage 'runtime\NODE-LICENSE.txt'
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/v$version/LICENSE" -OutFile $licensePath -UseBasicParsing
if((Get-Item -LiteralPath $licensePath).Length -lt 10000 -or (Get-Content -LiteralPath $licensePath -TotalCount 1) -notmatch 'Node.js is licensed'){throw 'Node.js license is incomplete.'}
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $compiler)){throw '.NET Framework compiler not found.'}
$brandIcon=Join-Path $root 'public\favicon.ico'
if(!(Test-Path -LiteralPath $brandIcon)){throw 'Windows brand icon is missing. Run scripts/generate-brand-icons.ps1.'}
& $compiler /nologo /target:winexe /platform:x64 /reference:System.Windows.Forms.dll "/win32icon:$brandIcon" "/out:$(Join-Path $stage 'InAttend.exe')" (Join-Path $root 'scripts\windows\InAttendLauncher.cs')
if($LASTEXITCODE -ne 0){throw 'Application launcher compilation failed.'}
$stagePrefix=$stage.TrimEnd('\')+'\'
$uninstallManifest=Join-Path $buildRoot 'uninstall-manifest.txt'
$uninstallFiles=@(Get-ChildItem -LiteralPath $stage -File -Recurse -Force | ForEach-Object {
 if(!$_.FullName.StartsWith($stagePrefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected uninstall manifest path.'}
 $relative=$_.FullName.Substring($stagePrefix.Length).Replace('\','/')
 if($relative -match '[\r\n]' -or $relative -match '^\.env|(^|/)\.data(/|$)'){throw 'Unexpected protected file in uninstall manifest.'}
 $relative
})
[IO.File]::WriteAllLines($uninstallManifest,[string[]]$uninstallFiles,[Text.UTF8Encoding]::new($false))
& $compiler /nologo /target:winexe /platform:x64 /reference:System.Windows.Forms.dll /reference:Microsoft.CSharp.dll "/win32icon:$brandIcon" "/resource:$uninstallManifest,uninstall-manifest.txt" "/out:$(Join-Path $stage 'UninstallInAttend.exe')" (Join-Path $root 'scripts\windows\InAttendUninstaller.cs')
if($LASTEXITCODE -ne 0){throw 'Uninstaller compilation failed.'}
$payload=Join-Path $buildRoot 'payload.zip'
$out=[IO.File]::Open($payload,[IO.FileMode]::CreateNew)
try {
 $zip=[IO.Compression.ZipArchive]::new($out,[IO.Compression.ZipArchiveMode]::Create,$true)
 try {
  $prefix=$stage.TrimEnd('\')+'\'
  foreach($file in Get-ChildItem -LiteralPath $stage -File -Recurse -Force){
   if(!$file.FullName.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Unexpected staging path.'}
   $rel=$file.FullName.Substring($prefix.Length).Replace('\','/')
   if($file.Name -match '^\.env|\.(bak|trn|pem|cer|crt|pfx|p12|key|db|sqlite|map)$'){continue}
   $entry=$zip.CreateEntry($rel,[IO.Compression.CompressionLevel]::Optimal)
   $input=[IO.File]::OpenRead($file.FullName);$output=$entry.Open()
   try{$input.CopyTo($output)}finally{$output.Dispose();$input.Dispose()}
  }
 } finally {$zip.Dispose()}
} finally {$out.Dispose()}
$releaseDir=Join-Path $root '.data\releases';New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$suffix=if($dirty){'-development-'+[guid]::NewGuid().ToString('N').Substring(0,8)}else{''}
$installer=Join-Path $releaseDir ('InAttend-Setup-'+$revision.Substring(0,7)+$suffix+'.exe')
if(Test-Path -LiteralPath $installer){throw 'Installer already exists; refusing to overwrite it.'}
& $compiler /nologo /target:winexe /platform:x64 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:Microsoft.CSharp.dll "/win32icon:$brandIcon" "/resource:$payload,payload.zip" "/out:$installer" (Join-Path $root 'scripts\windows\InAttendInstaller.cs')
if($LASTEXITCODE -ne 0){throw 'Installer compilation failed.'}
$check=Start-Process -FilePath $installer -ArgumentList '--verify-payload' -WindowStyle Hidden -Wait -PassThru
if($check.ExitCode -ne 0){throw 'Installer payload verification failed.'}
$hash=(Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash
Set-Content -LiteralPath "$installer.sha256" -Value "$hash  $(Split-Path $installer -Leaf)" -Encoding ascii
Write-Output $installer
