param([Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference='Stop'
try {
 if($Path -notmatch '\A[A-Za-z]:[\\/]'){throw 'Invalid path'}
 $file=Get-Item -LiteralPath $Path -Force
 $parent=Get-Item -LiteralPath $file.DirectoryName -Force
 if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 65536){throw 'Invalid file'}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $allowed=@($sid,'S-1-5-18','S-1-5-32-544')
 $rights=[Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::Delete -bor [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership
 foreach($item in @($parent,$file)){
  foreach($entry in $item.GetAccessControl().GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
   if($entry.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and $entry.IdentityReference.Value -notin $allowed -and ($entry.FileSystemRights -band $rights)){throw 'Untrusted write access'}
  }
 }
 [Console]::Out.Write('ok')
} catch { [Console]::Error.Write('Recovery configuration is unavailable or unprotected.');exit 1 }
