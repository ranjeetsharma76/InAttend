# Local default instance only. Use after restoring or commissioning InAttendProduction.
[CmdletBinding()]
param([switch]$Install)
$ErrorActionPreference='Stop'
$database='InAttendProduction'
function Invoke-ProductionSql([string]$Statement) {
  $Statement | & sqlcmd -S localhost -E -C -b -x -W -d $database
  if($LASTEXITCODE){throw 'Production backup check failed.'}
}
Invoke-ProductionSql @'
SET NOCOUNT ON;
IF DB_NAME()<>N'InAttendProduction' OR NOT EXISTS(
 SELECT 1 FROM sys.databases WHERE database_id=DB_ID() AND compatibility_level=160 AND recovery_model_desc='FULL' AND state=0)
 THROW 51000,'Expected InAttendProduction online with FULL recovery and compatibility 160.',1;
IF NOT EXISTS(SELECT 1 FROM dbo.schema_migrations WHERE version=141)
 THROW 51000,'Expected InAttend schema.',1;
SELECT DB_NAME() AS database_name,MAX(version) AS schema_version FROM dbo.schema_migrations;
'@
if($Install){
  # Same schedule and names as the original office installation.
  $plan=[IO.File]::ReadAllText("$PSScriptRoot\install-agent.sql")
  if(!$plan.Contains('200000 ELSE 001500')){throw 'Review the SQL Agent schedule template.'}
  Invoke-ProductionSql ($plan.Replace('InAttend',$database).Replace('200000 ELSE 001500','203000 ELSE 003000'))
}
& "$PSScriptRoot\configure-retention.ps1" -Database $database -Install:$Install
Invoke-ProductionSql @'
SET NOCOUNT ON;
IF (SELECT COUNT(*) FROM msdb.dbo.sysjobs j
 JOIN msdb.dbo.sysjobsteps t ON j.job_id=t.job_id AND t.step_id=1
 WHERE j.name IN('InAttendProduction - Nightly full','InAttendProduction - Hourly log','InAttendProduction - Local retention')
 AND j.enabled=1 AND j.notify_level_eventlog IN(2,3) AND t.database_name=DB_NAME()
 AND EXISTS(SELECT 1 FROM msdb.dbo.sysjobschedules js JOIN msdb.dbo.sysschedules s ON s.schedule_id=js.schedule_id
 WHERE js.job_id=j.job_id AND s.enabled=1))<>3 THROW 51000,'Check production backup and retention jobs.',1;
PRINT 'Production SQL Agent targets and schedules verified.';
'@
