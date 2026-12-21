[CmdletBinding(DefaultParameterSetName='Local')]
param(
  [Parameter(Mandatory,ParameterSetName='Local')][switch]$RehearseLocal,
  [Parameter(ParameterSetName='Local')][switch]$Interactive,
  [Parameter(Mandatory,ParameterSetName='Remote')][switch]$Install,
  [Parameter(Mandatory,ParameterSetName='Remote')][string]$Share,
  [string]$Account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
)
$ErrorActionPreference='Stop'
$scriptPath = Join-Path $PSScriptRoot 'backup-database.ps1'
$arguments = "-NoProfile -NonInteractive -File ""$scriptPath"" -CopyOnly"
if ($Install) {
  if ($Share -notmatch '\A\\\\[a-zA-Z0-9][a-zA-Z0-9.-]*(\\[a-zA-Z0-9_][a-zA-Z0-9_ -]*)+\z') {
    throw 'Supply a UNC server, share and optional subfolders without trailing slash.'
  }
  $arguments += " -BackupDir ""$Share"""
  $name='InAttend - Offsite copy'
  $trigger=New-ScheduledTaskTrigger -Daily -At '19:00'
} elseif ($RehearseLocal) {
  $name='InAttend - Local rehearsal '+[guid]::NewGuid().ToString('N')
  $trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(20)
} else { throw 'Choose a rehearsal or installation.' }
$action=New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument $arguments
$logon = if ($Interactive) { 'Interactive' } else { 'S4U' }
$principal=New-ScheduledTaskPrincipal -UserId $Account -LogonType $logon -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3)
Register-ScheduledTask -TaskName $name -Principal $principal -Action $action -Trigger $trigger -Settings $settings | Out-Null
if ($Install) { Write-Output "Registered $name for 19:00"; return }
try {
  # Exercise the scheduler trigger itself, with no manual start.
  $deadline=(Get-Date).AddMinutes(3)
  do {
    Start-Sleep -Seconds 2
    $info=Get-ScheduledTaskInfo -TaskName $name
    if ((Get-Date) -gt $deadline) { throw 'Local task timed out.' }
  } while ($info.LastRunTime.Year -lt 2000 -or (Get-ScheduledTask -TaskName $name).State -in 'Running','Queued')
  if ($info.LastTaskResult -ne 0) { throw "Local task failed with result $($info.LastTaskResult)" }
  Write-Output "Local $logon backup and verification succeeded."
} finally {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
