function Get-InAttendRenewal([datetime]$Expiry,[datetime]$Now){
  $remaining=($Expiry-$Now).TotalDays
  if($remaining -gt 60){return $null}
  $window=60
  foreach($limit in 30,14,7,0){if($remaining -le $limit){$window=$limit}}
  return @{expiresUtc=$Expiry.ToUniversalTime().ToString('o');days=[math]::Ceiling($remaining);window=$window}
}

function Send-InAttendRenewal($Notice,[string]$Thumbprint){
  $directory=Join-Path $env:LOCALAPPDATA 'InAttend'
  [IO.Directory]::CreateDirectory($directory) | Out-Null
  $path=Join-Path $directory 'renewal.txt'
  $key="$Thumbprint-$($Notice.window)"
  if($Notice.window -le 7){$key+='-'+[datetime]::UtcNow.ToString('yyyyMMdd')}
  if((Test-Path -LiteralPath $path) -and ([string](Get-Content -LiteralPath $path -Raw)).Trim() -eq $key){return}
  $message="InAttend HTTPS certificate expiry $($Notice.expiresUtc) ($($Notice.days) days remaining). Schedule replacement and update approved client trust and verification kit. Certificate $Thumbprint"
  Write-EventLog -LogName Application -Source InAttendMonitor -EventId 1202 -EntryType Warning -Message $message
  Set-Content -LiteralPath $path -Value $key -Encoding ascii
}
