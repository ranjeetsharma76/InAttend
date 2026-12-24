# Run from an extracted, trusted release, never the live scripts directory.
[CmdletBinding()]
param([ValidateSet('Check','Upgrade','Rollback')][string]$Mode='Check',
      [switch]$Upgrade142,
      [ValidatePattern('^[0-9a-f]{32}$')][string]$Snapshot,
      [ValidateSet('InAttend','InAttendProduction')][string]$Database='InAttend')
$ErrorActionPreference='Stop'
$root=Join-Path $env:ProgramFiles 'InAttend'
$release=(Resolve-Path "$PSScriptRoot\..\..").Path
$history=Join-Path $root 'versions'
# The first production build used an explicitly targeted monitor. New releases
# store just the database name alongside it, readable by the scheduled task.
$marker=Join-Path $root 'scripts\windows\monitor.database'
$installedMonitor=Join-Path $root 'scripts\windows\monitor.ps1'
if(Test-Path -LiteralPath $marker){
  $installed=([IO.File]::ReadAllText($marker)).Trim()
}elseif([IO.File]::ReadAllText($installedMonitor).Contains('-d InAttendProduction ')){
  $installed='InAttendProduction'
}else{
  $installed='InAttend'
}
if($installed -cnotin @('InAttend','InAttendProduction')){throw 'Unexpected installed monitor target'}
if(!$PSBoundParameters.ContainsKey('Database')){$Database=$installed}
if($Database -cne $installed){throw 'The requested database differs from the installed monitor target.'}
$parts='dist','server','shared','scripts'
if($release.StartsWith("$root\",[StringComparison]::OrdinalIgnoreCase) -or $release -eq $root){throw 'Use an extracted release outside the installed tree.'}
if(($Mode -eq 'Rollback') -ne [bool]$Snapshot){throw 'Specify -Snapshot only for rollback.'}
$service=Get-CimInstance Win32_Service -Filter "Name='InAttend'"
if($service.StartName -ne 'NT SERVICE\InAttend' -or !$service.PathName.StartsWith(('"{0}\InAttendService.exe" "{0}" ' -f $root))){throw 'Unrecognized service'}
function Get-InAttendBoundary([string]$Folder){
  foreach($file in 'package.json','package-lock.json','scripts\windows\InAttendService.cs'){
    "$file $((Get-FileHash -LiteralPath "$Folder\$file").Hash)"
  }
  Get-ChildItem -LiteralPath "$Folder\migrations" -Recurse -File | Sort-Object FullName | ForEach-Object {
    "$($_.FullName.Substring($Folder.Length)) $((Get-FileHash -LiteralPath $_.FullName).Hash)"
  }
}
function Confirm-InAttendTree([string]$Folder){
  foreach($part in $parts){
    $dir=Get-Item -LiteralPath "$Folder\$part"
    if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Invalid $part"}
    foreach($item in Get-ChildItem -LiteralPath $dir.FullName -Force -Recurse){
      if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Name -match '^\.env|\.(pfx|pem|bak|trn|key|db|sqlite)$'){throw "Unexpected file in $part"}
    }
  }
  foreach($file in 'dist\index.html','server\index.js','scripts\start-prod.mjs','scripts\windows\monitor.ps1','scripts\windows\check-lan.mjs'){
    if(!(Test-Path -LiteralPath "$Folder\$file" -PathType Leaf)){throw "Missing $file"}
  }
}
function Confirm-InAttendRunning([string]$Checker=$release) {
  for($i=0;$i -lt 30;$i++){
    Start-Sleep -Seconds 1
    if((Get-Service InAttend).Status -ne 'Running'){throw 'InAttend stopped'}
    try{if((Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 2 -MaximumRedirection 0).ok){break}}catch{}
  }
  if($i -eq 30){throw 'Startup timeout'}
  & node.exe "$Checker\scripts\mssql\check-local.mjs" $Database
  if($LASTEXITCODE){throw 'Schema or API validation failed'}
  if(Test-Path "$root\lan-private"){
    & node.exe "$release\scripts\windows\check-lan.mjs" "$root\InAttend-LAN.cer" --allow-renewal-window
    if($LASTEXITCODE){throw 'LAN validation failed'}
  }
}
$lock=$null
try{
  if($Mode -ne 'Check'){
    if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Elevation required'}
    $lock=[IO.File]::Open("$root\update.lock",'OpenOrCreate','ReadWrite','None')
    # The office service reads this protected file. Never print connection details.
    try {
      $lines=@([IO.File]::ReadAllLines("$root\.env.mssql") | Where-Object {$_ -match '^\s*DATABASE_URL\s*='})
      if($lines.Count -ne 1){throw 'Ambiguous configuration'}
      $value=($lines[0] -split '=',2)[1].Trim().Trim([char]39,[char]34)
      $connection=[System.Data.SqlClient.SqlConnectionStringBuilder]::new($value)
      if($connection.InitialCatalog -cne $Database -or $connection.DataSource -notin @('127.0.0.1,1433','localhost','localhost,1433','127.0.0.1')){throw 'Target mismatch'}
    } catch {throw 'Cannot confirm the selected local database against the service configuration. No files changed.'}
  }
  $boundary=Get-InAttendBoundary $root
  $source=$release
  if($Snapshot){
    $source=Join-Path $history $Snapshot
    $candidate=Get-Content -LiteralPath "$source\boundary.txt"
  }else{$candidate=Get-InAttendBoundary $release}
  $delta=@(Compare-Object $boundary $candidate)
  if($Upgrade142){
    if($Mode -eq 'Rollback' -or $Database -cne 'InAttendProduction'){throw '142 requires production Check or Upgrade'}
    # Permit only the two reviewed additions. All old files and dependencies must match.
    $extra=@(foreach($engine in 'mssql','postgres'){
      $relative="\migrations\$engine\0142_self_overtime_multiplier.sql"
      "$relative $((Get-FileHash -LiteralPath ($release+$relative)).Hash)"
    })
    if($delta.Count -ne 2 -or ($delta | Where-Object SideIndicator -ne '=>') -or
       (Compare-Object $extra $delta.InputObject)){throw 'Only the 141 to 142 migration is supported'}
    . "$release\scripts\mssql\upgrade-142.ps1"
    $parts+='migrations'
  }elseif($delta.Count){throw 'Dependencies, service host or migrations differ. Separate upgrade plan required.'}
  Confirm-InAttendTree $root
  Confirm-InAttendTree $source
  if($Upgrade142){Confirm-InAttendRunning $root}
  elseif($Mode -ne 'Rollback'){Confirm-InAttendRunning}
  if($Mode -eq 'Check'){Write-Output 'Compatible application release';return}
  $id=[guid]::NewGuid().ToString('N')
  $stage="$history\stage-$id"
  $old="$history\$id"
  $failed="$history\failed-$id"
  foreach($path in $stage,$old){New-Item -ItemType Directory -Path $path -Force | Out-Null}
  foreach($part in $parts){Copy-Item -LiteralPath "$source\$part" -Destination $stage -Recurse -Force}
  $monitor=Join-Path $stage 'scripts\windows\monitor.ps1'
  if([IO.File]::ReadAllText($monitor).Contains('monitor.database')){
    [IO.File]::WriteAllText("$stage\scripts\windows\monitor.database",$Database)
  }elseif($Database -eq 'InAttendProduction' -and !([IO.File]::ReadAllText($monitor).Contains('-d InAttendProduction '))){
    throw 'Snapshot monitor does not support the production database.'
  }
  Confirm-InAttendTree $stage
  if($Mode -eq 'Upgrade'){
    & powershell.exe -NoProfile -File "$release\scripts\mssql\backup-database.ps1" -Database $Database -CopyOnly
    if($LASTEXITCODE){throw 'Verified backup required'}
  }
  Write-Output "Previous application snapshot $id"
  if((Get-Service InAttend).Status -ne 'Stopped'){Stop-Service InAttend -ErrorAction Stop}
  $migrated=$false
  try{
    if($Upgrade142){
      Invoke-InAttend142 -Target $Database
      $migrated=$true
    }
    foreach($part in $parts){
      [IO.Directory]::Move("$root\$part","$old\$part")
      [IO.Directory]::Move("$stage\$part","$root\$part")
    }
    $boundary | Set-Content -LiteralPath "$old\boundary.txt" -Encoding UTF8
    Start-Service InAttend
    Confirm-InAttendRunning
    Write-Output "$Mode verified. Snapshot $id"
  }catch{
    $reason=$_.Exception.Message
    if((Get-Service InAttend).Status -ne 'Stopped'){Stop-Service InAttend -ErrorAction Stop}
    if($migrated){Invoke-InAttend142 -Target $Database -Undo}
    New-Item -ItemType Directory -Path $failed | Out-Null
    foreach($part in $parts){
      if(Test-Path -LiteralPath "$old\$part"){
        if(Test-Path -LiteralPath "$root\$part"){[IO.Directory]::Move("$root\$part","$failed\$part")}
        [IO.Directory]::Move("$old\$part","$root\$part")
      }
    }
    Start-Service InAttend
    Confirm-InAttendRunning $root
    throw "Previous application restored after failure: $reason"
  }
}finally{if($lock){$lock.Dispose()}}
