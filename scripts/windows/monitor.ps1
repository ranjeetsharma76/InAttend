param([switch]$RequireService,[switch]$EventLog,[switch]$TestFailure)
$ErrorActionPreference='Stop'
$issues=@()
$timer=[Diagnostics.Stopwatch]::StartNew()
try {
  $status=Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 8 -MaximumRedirection 0
  if($status.ok -ne $true){$issues+='Unhealthy API'}
  $page=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/' -TimeoutSec 8 -MaximumRedirection 0
  if($page.Content -notmatch 'id="root"'){$issues+='Missing application shell'}
} catch {$issues+='InAttend API or UI unavailable'}
$ms=$timer.ElapsedMilliseconds
if($ms -gt 5000){$issues+='Slow health response'}
$renewal=$null
if(Test-Path "$env:ProgramFiles\InAttend\lan-private"){
  try{
    $file="$env:ProgramFiles\InAttend\InAttend-LAN.cer"
    $certificate=[Security.Cryptography.X509Certificates.X509Certificate2]::new($file)
    . "$PSScriptRoot\renewal.ps1"
    $renewal=Get-InAttendRenewal $certificate.NotAfter.ToUniversalTime() ([datetime]::UtcNow)
    if($renewal -and $EventLog -and !$TestFailure){
      Send-InAttendRenewal $renewal $certificate.Thumbprint
    }
  }catch{$issues+='Cannot check or report certificate renewal'}
  try{
    & node.exe "$PSScriptRoot\check-lan.mjs" "$file" --allow-renewal-window *> $null
    if($LASTEXITCODE){throw 'LAN check failed'}
  }catch{$issues+='HTTPS or certificate validation failed'}
}
if($RequireService -and (Get-Service InAttend -ErrorAction SilentlyContinue).Status -ne 'Running'){$issues+='InAttend service stopped'}
if((Get-Service SQLSERVERAGENT -ErrorAction SilentlyContinue).Status -ne 'Running'){$issues+='SQL Agent unavailable'}
if((Get-PSDrive C).Free -lt 10GB){$issues+='Less than 10 GiB free on C'}
$sql=@'
SET NOCOUNT ON;
IF DB_NAME()<>N'InAttend' OR NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=DB_ID() AND compatibility_level=160 AND state=0)
 THROW 51000,'Unexpected database state',1;
SELECT 'Check job '+expected.name FROM (VALUES ('InAttend - Nightly full'),('InAttend - Hourly log'),('InAttend - Local retention')) expected(name)
LEFT JOIN msdb.dbo.sysjobs j ON j.name=expected.name
OUTER APPLY (SELECT TOP(1) run_status FROM msdb.dbo.sysjobhistory WHERE job_id=j.job_id AND step_id=0 ORDER BY instance_id DESC) h
WHERE ISNULL(j.enabled,0)=0 OR j.notify_level_eventlog NOT IN (2,3) OR ISNULL(h.run_status,0)<>1
 OR NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobschedules a JOIN msdb.dbo.sysschedules s ON s.schedule_id=a.schedule_id WHERE a.job_id=j.job_id AND s.enabled=1);
SELECT 'Stale backup '+b.kind FROM (VALUES('D',1560),('L',90)) b(kind,minutes)
WHERE NOT EXISTS(SELECT 1 FROM msdb.dbo.backupset WHERE database_name=N'InAttend' AND type=b.kind
 AND has_backup_checksums=1 AND is_damaged=0 AND backup_finish_date>=DATEADD(minute,-b.minutes,GETDATE()));
'@
try {
  $result=& sqlcmd -S localhost -d InAttend -E -C -x -b -W -h -1 -l 5 -t 10 -Q $sql
  if($LASTEXITCODE){throw 'SQL check failed'}
  $issues+=@($result | Where-Object {$_ -match '^(Check job|Stale backup)'})
} catch {$issues+='SQL monitoring unavailable'}
if($TestFailure){$issues+='Synthetic monitoring test'}
$line=@{checked=(Get-Date).ToString('o');healthy=($issues.Count -eq 0);httpMs=$ms;issues=$issues;renewal=$renewal} | ConvertTo-Json -Compress
Write-Output $line
if(!$TestFailure){
  $folder=Join-Path $env:LOCALAPPDATA 'InAttend'
  [IO.Directory]::CreateDirectory($folder) | Out-Null
  $path=Join-Path $folder 'monitor.jsonl'
  if((Test-Path $path) -and (Get-Item $path).Length -gt 5MB){Move-Item -LiteralPath $path -Destination "$path.1" -Force}
  Add-Content -LiteralPath $path -Value $line -Encoding utf8
}
if($issues.Count){
  if($EventLog){Write-EventLog -LogName Application -Source InAttendMonitor -EventId 1201 -EntryType Warning -Message $line}
  exit 1
}
