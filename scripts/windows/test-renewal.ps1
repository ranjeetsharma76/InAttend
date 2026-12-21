$ErrorActionPreference='Stop'
. "$PSScriptRoot\renewal.ps1"
$now=[datetime]::UtcNow
if($null -ne (Get-InAttendRenewal $now.AddDays(61) $now)){throw 'Premature notice'}
$events=[Collections.Generic.List[string]]::new()
function Write-EventLog($LogName,$Source,$EventId,$EntryType,$Message){
  if($EventId -ne 1202 -or $Source -ne 'InAttendMonitor'){throw 'Incorrect event'}
  $events.Add($Message)
}
$previous=$env:LOCALAPPDATA
$env:LOCALAPPDATA=Join-Path $env:TEMP ('renewal-'+[guid]::NewGuid().ToString('N'))
try {
  foreach($days in 60,30,14,7,0){
    $notice=Get-InAttendRenewal $now.AddDays($days) $now
    if($notice.window -ne $days){throw "Incorrect reminder at $days"}
    Send-InAttendRenewal $notice 'test'
    Send-InAttendRenewal $notice 'test'
  }
  if($events.Count -ne 5){throw 'Duplicate or missing event'}
  Send-InAttendRenewal $notice 'replacement'
  if($events.Count -ne 6){throw 'New certificate notice suppressed'}
  Write-Output 'Renewal thresholds, duplicate suppression and replacement passed'
}finally{$env:LOCALAPPDATA=$previous}
