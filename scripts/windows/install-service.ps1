[CmdletBinding()]
param([ValidateSet('Build','Smoke','Install')][string]$Mode='Build')
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$exe=Join-Path $root 'InAttendService.exe'
$node=(Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if(Get-Service -Name InAttend -ErrorAction SilentlyContinue){throw 'An InAttend service already exists. Refusing to replace it.'}
if($Mode -eq 'Install'){
  $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
  if(!([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Service registration requires elevated Windows PowerShell.'}
  if(!$root.StartsWith("$env:ProgramFiles\",[StringComparison]::OrdinalIgnoreCase)){throw 'Install from a protected application folder beneath Program Files.'}
}
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /reference:System.ServiceProcess.dll "/out:$exe" "$PSScriptRoot\InAttendService.cs"
if($LASTEXITCODE){throw 'Service compilation failed.'}
Write-Host "Built $exe"
if($Mode -eq 'Build'){return}
foreach($file in '.env.mssql','dist\index.html','scripts\start-prod.mjs','node_modules\express\package.json'){
  if(!(Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)){throw "Missing $file"}
}
if($Mode -eq 'Smoke'){
  if(Get-NetTCPConnection -LocalPort 3198 -State Listen -ErrorAction SilentlyContinue){throw 'Test port in use.'}
  & $exe $root $node --smoke
  if($LASTEXITCODE){throw 'Service host smoke test failed.'}
  Write-Host 'Loopback health and stop completed.'
  return
}
$binary='"'+$exe+'" "'+$root+'" "'+$node+'"'
# Use WMI for the quoted command line and virtual account without a password.
$result=Invoke-CimMethod -ClassName Win32_Service -MethodName Create -Arguments @{
 Name='InAttend';DisplayName='InAttend';PathName=$binary;ServiceType=[byte]16
 ErrorControl=[byte]1;StartMode='Automatic';DesktopInteract=$false;StartName='NT SERVICE\InAttend'
}
if($result.ReturnValue -ne 0){throw "Service registration failed: $($result.ReturnValue)"}
& icacls.exe "$root\.env.mssql" /inheritance:r /grant:r '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' 'NT SERVICE\InAttend:(R)'
if($LASTEXITCODE){throw 'Check the service account configuration ACL before startup.'}
& sc.exe failure InAttend reset= 86400 actions= restart/30000/restart/60000/restart/120000
if($LASTEXITCODE){throw 'Service recovery configuration failed.'}
Write-Host 'Registered InAttend. Check port availability and SQL configuration before Start-Service InAttend.'
