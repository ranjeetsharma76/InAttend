# Disposable test only: registers a temporary InAttend service and runs synthetic recovery tests.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if(!([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
  throw 'Run this test in an elevated Windows PowerShell window.'
}
$root=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
foreach($file in 'tests\fixtures\RecoveryServiceHost.cs','tests\fixtures\org-recovery-certs.ps1','tests\windows-org-secret-store.test.js','tests\mssql-service-recovery.test.js','node_modules\express\package.json'){
  if(!(Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)){throw "Missing $file. Run npm ci --omit=dev in the extracted release first."}
}
if(Get-Service -Name InAttend -ErrorAction SilentlyContinue){throw 'An InAttend service already exists. The test will not replace or stop it.'}
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $compiler -PathType Leaf)){throw 'The .NET Framework service compiler is unavailable.'}
$runId=[guid]::NewGuid().ToString('N')
$fixture=Join-Path $env:ProgramData "InAttendRecoveryFixture-$runId"
if(Test-Path -LiteralPath $fixture){throw 'Fixture path collision.'}
New-Item -ItemType Directory -Path $fixture | Out-Null
$marker=Join-Path $fixture 'fixture-id.txt'
[IO.File]::WriteAllText($marker,$runId)
$hostPath=Join-Path $fixture 'RecoveryServiceHost.exe'
& $compiler /nologo /target:exe /reference:System.ServiceProcess.dll "/out:$hostPath" (Join-Path $root 'tests\fixtures\RecoveryServiceHost.cs')
if($LASTEXITCODE -ne 0){throw "Fixture compilation failed. Evidence: $fixture"}
$binary='"'+$hostPath+'" "'+$root+'" "'+$node+'" "'+$fixture+'"'
$created=$false
try {
  $create=Invoke-CimMethod -ClassName Win32_Service -MethodName Create -Arguments @{
    Name='InAttend';DisplayName='InAttend Recovery Fixture';PathName=$binary;ServiceType=[byte]16
    ErrorControl=[byte]1;StartMode='Manual';DesktopInteract=$false;StartName='NT SERVICE\InAttend'
  }
  if($create.ReturnValue -ne 0){throw "Could not create the disposable service (Windows code $($create.ReturnValue))."}
  $created=$true
  $account=New-Object Security.Principal.NTAccount('NT SERVICE','InAttend')
  $serviceSid=$account.Translate([Security.Principal.SecurityIdentifier]).Value
  & icacls.exe $fixture /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($serviceSid):(OI)(CI)M" | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Could not protect the fixture directory.'}
  $service=Get-CimInstance Win32_Service -Filter "Name='InAttend'"
  if(!$service -or $service.PathName -cne $binary -or $service.StartName -ine 'NT SERVICE\InAttend'){throw 'Service identity or executable did not match the fixture.'}
  Start-Service -Name InAttend
  $result=Join-Path $fixture 'result.txt'
  for($i=0;$i -lt 150 -and !(Test-Path -LiteralPath $result -PathType Leaf);$i++){
    if((Get-Service -Name InAttend).Status -eq 'Stopped'){throw 'Fixture service stopped before the test completed.'}
    Start-Sleep -Seconds 1
  }
  if(!(Test-Path -LiteralPath $result -PathType Leaf)){throw 'Fixture service timed out.'}
  $code=(Get-Content -LiteralPath $result -Raw).Trim()
  if($code -ne '0'){throw "Recovery tests failed (exit $code). Review $fixture\test-output.txt"}
  Write-Host "Recovery tests passed under NT SERVICE\InAttend. Evidence: $fixture\test-output.txt"
} finally {
  if($created){
    $service=Get-CimInstance Win32_Service -Filter "Name='InAttend'"
    if(!$service -or $service.PathName -cne $binary -or $service.StartName -ine 'NT SERVICE\InAttend' -or !(Test-Path -LiteralPath $marker) -or (Get-Content -LiteralPath $marker -Raw) -cne $runId){
      throw "Fixture ownership could not be verified; service was left for inspection. Evidence: $fixture"
    }
    if((Get-Service -Name InAttend).Status -ne 'Stopped'){Stop-Service -Name InAttend -ErrorAction Stop;(Get-Service -Name InAttend).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20))}
    & sc.exe delete InAttend | Out-Null
    if($LASTEXITCODE -ne 0){throw "Could not remove the fixture service. Evidence: $fixture"}
    Write-Host "Disposable service removed. Evidence retained: $fixture"
  }
}
