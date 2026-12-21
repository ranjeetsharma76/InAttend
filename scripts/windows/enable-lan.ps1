# First-time activation on the installed InAttend Windows service.
param([Parameter(Mandatory)][ipaddress]$Address,[Parameter(Mandatory)][string]$ExpectedSubnet)
$ErrorActionPreference='Stop'
function Require-Success { if($LASTEXITCODE){throw 'InAttend configuration step failed'} }
if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Elevation required'}
$ip=$Address.IPAddressToString
$adapter=Get-NetIPAddress -IPAddress $ip -AddressFamily IPv4 -AddressState Preferred
$prefix=[int]$adapter.PrefixLength
if($adapter.Count -gt 1 -or $prefix -lt 8 -or (Get-NetConnectionProfile -InterfaceIndex $adapter.InterfaceIndex).NetworkCategory -ne 'Private'){throw 'Select a private Ethernet address'}
if(!(Get-NetFirewallProfile -Name Private).Enabled){throw 'Private firewall must be enabled'}
$bytes=$Address.GetAddressBytes()
for($i=0;$i -lt 4;$i++){
  $bits=[Math]::Max(0,[Math]::Min(8,$prefix-8*$i))
  $bytes[$i]=$bytes[$i] -band (256 - [Math]::Pow(2,8-$bits))
}
$network=$bytes -join '.'
if("$network/$prefix" -ne $ExpectedSubnet){throw 'Adapter subnet does not match approval'}
$hostname=$env:COMPUTERNAME
$root=Join-Path $env:ProgramFiles 'InAttend'
$private=Join-Path $root 'lan-private'
$service=Get-CimInstance Win32_Service -Filter "Name='InAttend'"
if($service.StartName -ne 'NT SERVICE\InAttend' -or $service.State -ne 'Running'){throw 'Expected running InAttend service'}
$node=(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($service.ProcessId) AND Name='node.exe'").ExecutablePath
if(!$node -or !(Test-Path $node)){throw 'Cannot identify service runtime'}
$source=(Resolve-Path "$PSScriptRoot\..\..").Path
$index="$root\server\index.js"
if((Get-FileHash $index).Hash -notin @('75907A67811F350498234CE2104D4C442F2AAC4684F06395FCB701C77CD5F242',(Get-FileHash "$source\server\index.js").Hash)){throw 'Check installed server version'}
if((Test-Path $private) -or (Get-NetFirewallRule -Name InAttendPrivateTLS -ErrorAction SilentlyContinue) -or
   (Get-NetTCPConnection -LocalPort 443 -State Listen -ErrorAction SilentlyContinue)){throw 'Conflicting configuration or listener'}
if((Get-Content "$root\.env.mssql") -match '^INATTEND_TLS_DIRECTORY='){throw 'TLS already configured'}
New-Item $private -ItemType Directory | Out-Null
& icacls.exe $private /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)(F)' '*S-1-5-32-544:(OI)(CI)(F)' 'NT SERVICE\InAttend:(OI)(CI)(RX)'
Require-Success
$cert=New-SelfSignedCertificate -Type SSLServerAuthentication -Subject "CN=$hostname" -TextExtension @("2.5.29.17={text}DNS=$hostname&IPAddress=$ip") -CertStoreLocation Cert:\LocalMachine\My -NotAfter (Get-Date).AddDays(365) -KeyExportPolicy Exportable -KeyLength 3072 -HashAlgorithm SHA256 -FriendlyName 'InAttend private HTTPS'
$random=New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($random)
$password=[Convert]::ToBase64String($random)
Export-PfxCertificate -Cert $cert -FilePath "$private\server.pfx" -Password (ConvertTo-SecureString $password -AsPlainText -Force) -CryptoAlgorithmOption AES256_SHA256 | Out-Null
Export-Certificate -Cert $cert -FilePath "$root\InAttend-LAN.cer" | Out-Null
@{network=$network;prefix=$prefix;address=$ip;hostname=$hostname;passphrase=$password} | ConvertTo-Json | Set-Content "$private\config.json" -Encoding ascii
Copy-Item $index "$private\index.previous"
Copy-Item "$root\.env.mssql" "$private\environment.previous"
if($source -ne $root){
  Copy-Item "$source\scripts\windows\check-lan.mjs" "$root\scripts\windows\check-lan.mjs"
  Copy-Item "$source\scripts\windows\monitor.ps1" "$root\scripts\windows\monitor.ps1"
  Copy-Item "$source\scripts\windows\renewal.ps1" "$root\scripts\windows\renewal.ps1"
  Copy-Item "$source\server\lan-https.js" "$root\server\lan-https.js"
  Copy-Item "$source\server\index.js" $index
}
[IO.File]::AppendAllText("$root\.env.mssql","`r`nINATTEND_TLS_DIRECTORY='lan-private'`r`n")
try {
  Restart-Service -Name InAttend -ErrorAction Stop
  for($i=0;$i -lt 25;$i++){
    Start-Sleep 1
    if(Get-NetTCPConnection -LocalAddress $ip -LocalPort 443 -State Listen -ErrorAction SilentlyContinue){break}
  }
  if($i -eq 25){throw 'TLS startup timeout'}
  & $node "$source\scripts\windows\check-lan.mjs" "$root\InAttend-LAN.cer"
  Require-Success
  New-NetFirewallRule -Name InAttendPrivateTLS -DisplayName 'InAttend private HTTPS' -Profile Private -Direction Inbound -Action Allow -Program $node -InterfaceAlias $adapter.InterfaceAlias -LocalAddress $ip -RemoteAddress "$network/$prefix" -Protocol TCP -LocalPort 443 -EdgeTraversalPolicy Block | Out-Null
} catch {
  Copy-Item "$private\index.previous" $index -Force
  [IO.File]::WriteAllBytes("$root\.env.mssql",[IO.File]::ReadAllBytes("$private\environment.previous"))
  Restart-Service -Name InAttend
  throw
}
