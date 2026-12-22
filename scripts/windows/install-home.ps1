# Fresh home PC installation only. The default is an isolated native 2022 rehearsal.
[CmdletBinding()]
param([switch]$Install,[switch]$SingleLogin,[switch]$Allow2025)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $root
function Assert-InAttendStep([string]$Action) {
  if($LASTEXITCODE -ne 0){throw "Failed during $Action. Check the output before continuing."}
}
foreach($item in 'node.exe','sqlcmd.exe'){Get-Command $item -ErrorAction Stop | Out-Null}
if(!(Test-Path -LiteralPath 'node_modules') -and (Test-Path -LiteralPath 'package-lock.json')){
  & npm.cmd ci --omit=dev --no-audit --no-fund
  Assert-InAttendStep 'production dependencies'
}
foreach($file in 'node_modules\express\package.json','dist\index.html','scripts\mssql\demo-grants.sql'){
  if(!(Test-Path -LiteralPath $file)){throw "Missing $file. Extract the package and run npm ci --omit=dev."}
}
$options=@()
if(!$Allow2025){$options+='--require-2022'}
if($SingleLogin){$options+='--single-login'}
$result=& node.exe scripts/mssql/install-demo.mjs --rehearse @options
Assert-InAttendStep 'SQL Server rehearsal'
$result
$report=Join-Path $root ('home-rehearsal-'+[guid]::NewGuid().ToString('N')+'.json')
@{utc=[DateTime]::UtcNow.ToString('o');test='Local SQL Server rehearsal';singleLogin=$SingleLogin.IsPresent;passed=$true;checks=$result} |
  ConvertTo-Json | Set-Content -LiteralPath $report -Encoding UTF8
Write-Host "Rehearsal only. Results saved to $report"
if(!$Install){return}
if(!([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Install from elevated Windows PowerShell.'}
if((Get-Service SQLSERVERAGENT).Status -ne 'Running'){throw 'Start SQL Server Agent on the local default instance first.'}
if((Test-Path "$env:ProgramFiles\InAttend") -or (Get-Service InAttend -ErrorAction SilentlyContinue) -or
   (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)){throw 'Existing installation, folder or listener. No upgrade attempted.'}
$versions=if($Allow2025){'16,17'}else{'16'}
& sqlcmd.exe -S localhost -d master -E -C -b -x -Q "IF CONVERT(int,SERVERPROPERTY('ProductMajorVersion')) NOT IN ($versions) OR SERVERPROPERTY('InstanceName') IS NOT NULL OR DB_ID(N'InAttend') IS NOT NULL OR EXISTS(SELECT 1 FROM msdb.dbo.sysjobs WHERE name LIKE 'InAttend - %') THROW 51000,'Expected a fresh local default target.',1;"
Assert-InAttendStep 'fresh instance check'
& node.exe scripts/mssql/install-demo.mjs --install @options
Assert-InAttendStep 'fresh database setup'
& sqlcmd.exe -S localhost -d InAttend -E -C -b -x -Q "IF DB_NAME()<>N'InAttend' THROW 51000,'Unexpected target.',1; ALTER DATABASE [InAttend] SET RECOVERY FULL;"
Assert-InAttendStep 'full recovery setup'
& sqlcmd.exe -S localhost -d InAttend -E -C -b -x -i scripts/mssql/install-agent.sql
Assert-InAttendStep 'backup schedule setup'
function Start-InAttendBackup([ValidateSet('Nightly full','Hourly log','Local retention')][string]$Job) {
  $query=@"
SET NOCOUNT ON;
DECLARE @id uniqueidentifier=(SELECT job_id FROM msdb.dbo.sysjobs WHERE name=N'InAttend - $Job');
IF @id IS NULL THROW 51000,'Expected managed job.',1;
DECLARE @last int=ISNULL((SELECT MAX(instance_id) FROM msdb.dbo.sysjobhistory WHERE job_id=@id),0),
 @deadline datetime=DATEADD(minute,5,GETDATE());
EXEC msdb.dbo.sp_start_job @job_id=@id;
WHILE NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobhistory WHERE job_id=@id AND instance_id>@last AND step_id=0)
BEGIN
 IF GETDATE()>@deadline THROW 51000,'Timed out waiting for SQL Agent.',1;
 WAITFOR DELAY '00:00:02';
END;
IF NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobhistory WHERE job_id=@id AND instance_id>@last AND step_id=0 AND run_status=1)
 THROW 51000,'Job failed. Check SQL Agent history.',1;
"@
  & sqlcmd.exe -S localhost -d InAttend -E -C -b -x -Q $query
  Assert-InAttendStep $Job
}
Start-InAttendBackup 'Nightly full'
Start-InAttendBackup 'Nightly full'
Start-InAttendBackup 'Hourly log'
& "$root\scripts\mssql\configure-retention.ps1" -Install
Start-InAttendBackup 'Local retention'
& "$root\scripts\mssql\test-recovery.ps1" -WithAllLogs
& "$root\scripts\windows\deploy-service.ps1" -Configuration "$root\.env.mssql"
& node.exe scripts/mssql/check-local.mjs
Assert-InAttendStep 'application startup'
Write-Host 'Local instance ready. Use localadmin and the protected .data\localadmin.txt file.'
