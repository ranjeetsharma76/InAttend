param([Parameter(Mandatory=$true)][ValidateSet('export','restore')][string]$Operation,
 [Parameter(Mandatory=$true)][string]$Reference,[Parameter(Mandatory=$true)][string]$Recipient,
 [Parameter(Mandatory=$true)][string]$RecipientHash,[Parameter(Mandatory=$true)][string]$SignerHash)
$ErrorActionPreference='Stop'
try {
 if($Reference -cnotmatch '\A[a-z0-9][a-z0-9-]{0,79}\z' -or $RecipientHash -cnotmatch '\A[0-9a-fA-F]{64}\z' -or $SignerHash -cnotmatch '\A[0-9a-fA-F]{64}\z') { throw 'Invalid configuration' }
 Add-Type -AssemblyName System.Security
 function HashCert($cert) { $h=[Security.Cryptography.SHA256]::Create();try { return [BitConverter]::ToString($h.ComputeHash($cert.RawData)).Replace('-','') } finally { $h.Dispose() } }
 function PrivateCert($hash) {
  $store=New-Object Security.Cryptography.X509Certificates.X509Store('My','CurrentUser');$store.Open('ReadOnly')
  try { $matches=@($store.Certificates | Where-Object { $_.HasPrivateKey -and (HashCert $_) -eq $hash });if($matches.Count -ne 1){throw 'Certificate unavailable'};return $matches[0] } finally { $store.Close() }
 }
 $inputText=[Console]::In.ReadToEnd();if($inputText.Length -gt 131072){throw 'Input too large'}
 if($Operation -eq 'export') {
  if($Recipient -notmatch '\A[A-Za-z]:[\\/]'){throw 'Invalid certificate path'}
  $recipientCert=New-Object Security.Cryptography.X509Certificates.X509Certificate2($Recipient)
  if($recipientCert.HasPrivateKey -or (HashCert $recipientCert) -ne $RecipientHash){throw 'Certificate mismatch'}
  $signingCert=PrivateCert $SignerHash
  $payload=[Convert]::FromBase64String($inputText)
  try {
   if($payload.Length -lt 1 -or $payload.Length -gt 8192){throw 'Invalid content'}
   $signed=New-Object Security.Cryptography.Pkcs.SignedCms((New-Object Security.Cryptography.Pkcs.ContentInfo(,$payload)),$false)
   $signer=New-Object Security.Cryptography.Pkcs.CmsSigner($signingCert)
   $signer.IncludeOption=[Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
   $signer.DigestAlgorithm=New-Object Security.Cryptography.Oid('2.16.840.1.101.3.4.2.1')
   $signed.ComputeSignature($signer)
   $content=New-Object Security.Cryptography.Pkcs.ContentInfo(,$signed.Encode())
   $algorithm=New-Object Security.Cryptography.Pkcs.AlgorithmIdentifier((New-Object Security.Cryptography.Oid('2.16.840.1.101.3.4.1.42')))
   $envelope=New-Object Security.Cryptography.Pkcs.EnvelopedCms($content,$algorithm)
   $envelope.Encrypt((New-Object Security.Cryptography.Pkcs.CmsRecipient($recipientCert)))
   [Console]::Out.Write([Convert]::ToBase64String($envelope.Encode()))
  } finally { [Array]::Clear($payload,0,$payload.Length) }
 } else {
  $cert=PrivateCert $RecipientHash
  $encoded=[Convert]::FromBase64String($inputText);if($encoded.Length -lt 1 -or $encoded.Length -gt 65536){throw 'Invalid content'}
  $envelope=New-Object Security.Cryptography.Pkcs.EnvelopedCms;$envelope.Decode($encoded)
  $collection=New-Object Security.Cryptography.X509Certificates.X509Certificate2Collection;[void]$collection.Add($cert);$envelope.Decrypt($collection)
  $signed=New-Object Security.Cryptography.Pkcs.SignedCms;$signed.Decode($envelope.ContentInfo.Content);$signed.CheckSignature($true)
  if($signed.SignerInfos.Count -ne 1 -or (HashCert $signed.SignerInfos[0].Certificate) -ne $SignerHash){throw 'Signer mismatch'}
  $payload=$signed.ContentInfo.Content
  try {
   $record=[Text.Encoding]::UTF8.GetString($payload) | ConvertFrom-Json
   if($record.reference -cne $Reference -or $record.secret -isnot [string] -or $record.secret.Length -lt 1 -or [Text.Encoding]::UTF8.GetByteCount($record.secret) -gt 4096){throw 'Invalid record'}
   [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($record.secret)))
  } finally { [Array]::Clear($payload,0,$payload.Length) }
 }
} catch { [Console]::Error.Write('Windows secret recovery operation failed.');exit 1 }
