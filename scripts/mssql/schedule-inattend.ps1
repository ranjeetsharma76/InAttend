param([string]$At='18:00',[switch]$RunNow)
$ErrorActionPreference='Stop'
$name='InAttend - Daily verified backup'
$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$time=[datetime]::ParseExact($At,'HH:mm',[cultureinfo]::InvariantCulture)
$script=Join-Path $PSScriptRoot 'backup-database.ps1'
$action=New-ScheduledTaskAction -Execute (Get-Command powershell.exe).Source -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -File "'+$script+'" -Server localhost -Database InAttend')
$trigger=New-ScheduledTaskTrigger -Daily -At $time
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$existing=Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
if($existing -and $existing.Description -ne 'InAttend managed local SQL backup v1'){throw 'Unrecognized task name collision.'}
Register-ScheduledTask -TaskName $name -Description 'InAttend managed local SQL backup v1' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
if($RunNow){Start-ScheduledTask -TaskName $name}
Get-ScheduledTaskInfo -TaskName $name
