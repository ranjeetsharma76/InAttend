param([Parameter(Mandatory=$true)][ValidateSet('put','get','check')][string]$Operation,
      [Parameter(Mandatory=$true)][string]$Directory,
      [Parameter(Mandatory=$true)][string]$Reference)
$ErrorActionPreference='Stop'
try {
  if ($Reference -cnotmatch '\A[a-z0-9][a-z0-9-]{0,79}\z' -or $Directory -notmatch '\A[A-Za-z]:[\\/]') { throw 'Invalid input' }
  $dir=Get-Item -LiteralPath $Directory -Force
  if (-not $dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid directory' }
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
  $allowed=@($sid.Value,'S-1-5-18','S-1-5-32-544')
  $writeRights=[Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::Delete -bor [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership
  foreach($entry in [IO.Directory]::GetAccessControl($dir.FullName).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
    if ($entry.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and $entry.IdentityReference.Value -notin $allowed -and ($entry.FileSystemRights -band $writeRights)) { throw 'Secret directory is writable by another identity' }
  }
  if ($Operation -eq 'check') { [Console]::Out.Write('ok');exit 0 }
  $path=Join-Path $dir.FullName ($Reference+'.dpapi')
  $entropy=[Text.Encoding]::UTF8.GetBytes('InAttend/org-admin/'+$Reference)
  Add-Type -AssemblyName System.Security
  if ($Operation -eq 'put') {
    $encoded=[Console]::In.ReadToEnd()
    if ($encoded.Length -gt 8192) { throw 'Invalid secret' }
    $clear=[Convert]::FromBase64String($encoded)
    try {
      if ($clear.Length -lt 1 -or $clear.Length -gt 4096) { throw 'Invalid secret' }
      $cipher=[Security.Cryptography.ProtectedData]::Protect($clear,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
      $stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
      $stream.Dispose()
      $acl=New-Object Security.AccessControl.FileSecurity
      $acl.SetAccessRuleProtection($true,$false)
      $rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','Allow')
      $acl.AddAccessRule($rule)
      [IO.File]::SetAccessControl($path,$acl)
      $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Write,[IO.FileShare]::None)
      try {
        $stream.Write($cipher,0,$cipher.Length);$stream.Flush($true)
      } finally { $stream.Dispose() }
    } finally { if ($clear) { [Array]::Clear($clear,0,$clear.Length) } }
    [Console]::Out.Write('ok')
  } else {
    $file=Get-Item -LiteralPath $path -Force
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 16384) { throw 'Invalid file' }
    $cipher=[IO.File]::ReadAllBytes($path)
    $clear=[Security.Cryptography.ProtectedData]::Unprotect($cipher,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    try { if ($clear.Length -lt 1 -or $clear.Length -gt 4096) { throw 'Invalid secret' };[Console]::Out.Write([Convert]::ToBase64String($clear)) }
    finally { [Array]::Clear($clear,0,$clear.Length) }
  }
} catch { [Console]::Error.Write('Windows protected secret operation failed.');exit 1 }
