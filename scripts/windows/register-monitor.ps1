param([switch]$Interactive)
$ErrorActionPreference='Stop'
$name='InAttend - Health monitor'
$script=Join-Path $PSScriptRoot 'monitor.ps1'
$owner=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$mode='Interactive'
$flags=''
if(!$Interactive){
  if(!$script.StartsWith("$env:ProgramFiles\",[StringComparison]::OrdinalIgnoreCase)){throw 'Use the installed copy for unattended monitoring.'}
  if(![Diagnostics.EventLog]::SourceExists('InAttendMonitor')){New-EventLog -LogName Application -Source InAttendMonitor}
  $mode='S4U'
  $flags=' -RequireService -EventLog'
}
$existing=Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue
if($existing -and $existing.Description -ne 'InAttend local monitoring v1'){throw 'Unrecognized task collision'}
$principal=New-ScheduledTaskPrincipal -UserId $owner -LogonType $mode -RunLevel Limited
$action=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NonInteractive -WindowStyle Hidden -NoProfile -File "'+$script+'"'+$flags)
$trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Description 'InAttend local monitoring v1' -Principal $principal -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $name
