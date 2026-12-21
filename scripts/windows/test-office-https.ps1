# Run in an extracted, writable directory with InAttend-LAN.pem. No persistent trust changes.
[CmdletBinding()]
param([switch]$LocalSmoke)
$ErrorActionPreference='Stop'
$ip='10.35.24.144'
$server='DESKTOP-GATL549'
$pin='sha256//dAt/Y1LKPooer60mn2FoSenY9MqaR1e2HAlWF9WVArY='
$ca=Join-Path $PSScriptRoot 'InAttend-LAN.pem'
$curl=Join-Path $env:SystemRoot 'System32\curl.exe'
$report=Join-Path $PSScriptRoot ('https-'+[guid]::NewGuid().ToString('N')+'.json')
$results=[ordered]@{utc=[DateTime]::UtcNow.ToString('o');mode='LAN client';passed=$false;checks=@()}
if($LocalSmoke){$results.mode='Server smoke only'}
try {
  $isServer=($env:COMPUTERNAME -eq $server) -or ([Net.Dns]::GetHostAddresses([Net.Dns]::GetHostName()).IPAddressToString -contains $ip)
  if($isServer -and !$LocalSmoke){throw 'Run this check on a second PC. Use -LocalSmoke only for server diagnostics.'}
  if(!(Test-Path -LiteralPath $ca)){throw 'Missing InAttend-LAN.pem'}
  foreach($target in $ip,$server){
    if($target -eq $server){
      $addresses=@([Net.Dns]::GetHostAddresses($server) | Where-Object AddressFamily -eq InterNetwork)
      if($addresses.Count -ne 1 -or $addresses[0].IPAddressToString -ne $ip){throw "Expected $server to resolve to $ip. Check LAN name resolution."}
    }
    foreach($path in '/api/health','/'){
      $url="https://$target$path"
      $response=& $curl -q --noproxy '*' -4 --tlsv1.2 --cacert $ca --pinnedpubkey $pin --max-time 10 -sS -i -w '\n%{local_ip} %{remote_ip} %{http_code}' $url
      if($LASTEXITCODE){throw "curl failed for $url (code $LASTEXITCODE). Check connectivity and the certificate."}
      $source,$remote,$status=$response[-1].Split(' ')
      if($remote -ne $ip -or $status -ne '200'){throw "Unexpected endpoint or HTTP status at $url"}
      if($source -notmatch '^10\.35\.2[45]\.\d+$' -or (!$LocalSmoke -and $source -eq $ip)){throw 'Expected a separate client on 10.35.24.0/23.'}
      $headers,$body=($response[0..($response.Count-2)] -join "`n") -split "`n`n",2
      if($headers -notmatch '(?im)^Strict-Transport-Security: max-age=[1-9]' -or $headers -notmatch '(?im)^X-Frame-Options: DENY$'){throw "Missing HTTPS headers at $url"}
      if($path -eq '/'){
        if($body -notmatch '<title>inAttend</title>' -or $body -notmatch 'id="root"'){throw 'Unexpected UI'}
      }elseif(($body | ConvertFrom-Json).ok -ne $true){throw 'Health check failed'}
      $results.checks+=@{url=$url;source=$source;destination=$remote;status=$status}
      Write-Host "Passed $url"
    }
  }
  $results.passed=$true
  Write-Host "Passed ($($results.mode))"
} catch {
  $results.error=$_.Exception.Message
  throw
} finally {
  $results | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $report -Encoding UTF8
  Write-Host "Report saved to $report"
}
