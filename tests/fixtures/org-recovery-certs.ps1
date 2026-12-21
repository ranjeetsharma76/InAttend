param([string]$Operation,[string]$Directory,[string]$Signer,[string]$Recipient)
$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Security
if($Operation -eq 'create') {
 $id=[Guid]::NewGuid().ToString('N')
 $a=New-SelfSignedCertificate -Subject "CN=InAttend-Test-Sign-$id" -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 2048 -KeyUsage DigitalSignature -NotAfter (Get-Date).AddDays(1)
 try {
  $b=New-SelfSignedCertificate -Subject "CN=InAttend-Test-Recovery-$id" -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 2048 -KeyUsage KeyEncipherment -KeySpec KeyExchange -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(1)
  $h=[Security.Cryptography.SHA256]::Create()
  try { $ah=[BitConverter]::ToString($h.ComputeHash($a.RawData)).Replace('-','');$bh=[BitConverter]::ToString($h.ComputeHash($b.RawData)).Replace('-','') } finally { $h.Dispose() }
  [IO.File]::WriteAllBytes((Join-Path $Directory 'recovery.cer'),$b.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
  [IO.File]::WriteAllBytes((Join-Path $Directory 'synthetic-recovery.pfx'),$b.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,'Fixture-Only-Recovery-Password#1'))
  @{signerThumb=$a.Thumbprint;recipientThumb=$b.Thumbprint;signerHash=$ah;recipientHash=$bh;id=$id}|ConvertTo-Json -Compress
 } catch { if($b){Remove-Item -LiteralPath ("Cert:\CurrentUser\My\"+$b.Thumbprint) -DeleteKey -ErrorAction SilentlyContinue};Remove-Item -LiteralPath ("Cert:\CurrentUser\My\"+$a.Thumbprint) -DeleteKey -ErrorAction SilentlyContinue;throw }
} elseif($Operation -eq 'remove-recipient') {
 if($Recipient -notmatch '\A[0-9A-F]{40}\z'){throw 'Invalid test certificate'}
 $c=Get-Item -LiteralPath ("Cert:\CurrentUser\My\"+$Recipient);if($c.Subject -notmatch '\ACN=InAttend-Test-Recovery-[0-9a-f]{32}\z'){throw 'Unexpected test certificate'}
 Remove-Item -LiteralPath ("Cert:\CurrentUser\My\"+$Recipient) -DeleteKey
} elseif($Operation -eq 'import-recipient') {
 $c=New-Object Security.Cryptography.X509Certificates.X509Certificate2((Join-Path $Directory 'synthetic-recovery.pfx'),'Fixture-Only-Recovery-Password#1',([Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet -bor [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::PersistKeySet))
 if($c.Thumbprint -ne $Recipient -or $c.Subject -notmatch '\ACN=InAttend-Test-Recovery-[0-9a-f]{32}\z'){throw 'Unexpected test certificate'}
 $store=New-Object Security.Cryptography.X509Certificates.X509Store('My','CurrentUser');$store.Open('ReadWrite');try{$store.Add($c)}finally{$store.Close();$c.Dispose()}
} elseif($Operation -eq 'cleanup') {
 foreach($thumb in @($Signer,$Recipient)) { if($thumb -notmatch '\A[0-9A-F]{40}\z'){throw 'Invalid test certificate'};$c=Get-Item -LiteralPath ("Cert:\CurrentUser\My\"+$thumb);if($c.Subject -notmatch '\ACN=InAttend-Test-(Sign|Recovery)-[0-9a-f]{32}\z'){throw 'Unexpected test certificate'};Remove-Item -LiteralPath ("Cert:\CurrentUser\My\"+$thumb) -DeleteKey }
}
