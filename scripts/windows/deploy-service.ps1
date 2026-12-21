# First installation only. Run from an extracted release with npm ci --omit=dev already completed.
param([Parameter(Mandatory)][string]$Configuration,[int]$ReplaceProcessId=0)
$ErrorActionPreference='Stop'
if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Elevated Windows PowerShell required.'}
$source=(Resolve-Path "$PSScriptRoot\..\..").Path
$destination=Join-Path $env:ProgramFiles 'InAttend'
if((Test-Path $destination) -or (Get-Service InAttend -ErrorAction SilentlyContinue)){throw 'InAttend already installed or directory occupied'}
$cfg=Get-Item -LiteralPath $Configuration
if($cfg.Name -ne '.env.mssql' -or !$cfg.Length){throw 'Provide the protected .env.mssql configuration'}
function Confirm-InAttendPort {
  $listener=Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
  if(!$listener){return}
  if(!$ReplaceProcessId -or $listener.OwningProcess -ne $ReplaceProcessId){throw 'Unexpected port owner'}
  $app=Get-CimInstance Win32_Process -Filter "ProcessId=$ReplaceProcessId"
  if($app.Name -ne 'node.exe' -or $app.CommandLine -notmatch '^node\s+--env-file=\.env\.mssql scripts/start-prod\.mjs$'){throw 'Expected InAttend foreground instance'}
  return $app
}
$null=Confirm-InAttendPort
New-Item -ItemType Directory -Path $destination | Out-Null
foreach($part in 'scripts','dist','migrations','node_modules','server','shared','package.json','package-lock.json'){
  Copy-Item -LiteralPath (Join-Path $source $part) -Destination $destination -Recurse
}
$target=Join-Path $destination '.env.mssql'
New-Item -ItemType File -Path $target | Out-Null
& icacls.exe $target /inheritance:r /grant:r '*S-1-5-18:(F)' '*S-1-5-32-544:(F)'
if($LASTEXITCODE){throw 'Cannot protect configuration'}
[IO.File]::WriteAllBytes($target,[IO.File]::ReadAllBytes($cfg.FullName))
& "$destination\scripts\windows\install-service.ps1" -Mode Install
$app=Confirm-InAttendPort
if($app){Stop-Process -Id $app.ProcessId -ErrorAction Stop}
Start-Service InAttend
for($i=0;$i -lt 30;$i++){
  Start-Sleep -Seconds 1
  try {if((Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 2).ok){break}}catch{}
}
if($i -eq 30){throw 'Service failed its startup check'}
& "$destination\scripts\windows\register-monitor.ps1"
