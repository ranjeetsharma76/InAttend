# Install after the two P10 jobs exist and at least two local full backups are available.
param([switch]$Install,[string]$EmailOperator,[ValidateSet('InAttend','InAttendProduction')][string]$Database='InAttend')
$ErrorActionPreference='Stop'
if($EmailOperator -and $EmailOperator -notmatch '\A[A-Za-z0-9_ -]{1,100}\z'){throw 'Invalid SQL Agent operator name.'}
function Invoke-InAttendSql([string]$Sql) {
  $Sql | & sqlcmd -S localhost -d $Database -E -C -b -x -W
  if($LASTEXITCODE){throw 'InAttend maintenance command failed.'}
}
$step=Get-Content -Raw -LiteralPath "$PSScriptRoot\retain-local.sql"
$step=$step.Replace('InAttend',$Database)
Invoke-InAttendSql $step
if($Install){
  $step=$step.Replace('DECLARE @apply bit=0;', 'DECLARE @apply bit=1;').Replace("'","''")
  Invoke-InAttendSql @"
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRAN;
DECLARE @id uniqueidentifier,@rc int,@job sysname=N'$Database - Local retention',@marker nvarchar(128)=N'$Database managed retention v1',
 @cmd nvarchar(max)=N'$step';
IF (SELECT COUNT(*) FROM msdb.dbo.sysjobs WHERE name IN ('$Database - Nightly full','$Database - Hourly log')
 AND description='$Database managed local backup v1' AND enabled=1)<>2 THROW 51000,'Expected managed backup jobs.',1;
SELECT @id=job_id FROM msdb.dbo.sysjobs WHERE name=@job;
IF @id IS NULL
BEGIN
 EXEC @rc=msdb.dbo.sp_add_job @job_name=@job,@description=@marker,@job_id=@id OUTPUT,@notify_level_eventlog=2;
 IF @rc<>0 THROW 51000,'Create job failed.',1;
 EXEC @rc=msdb.dbo.sp_add_jobstep @job_id=@id,@step_name=N'Protect full backups and expire older files',@subsystem='TSQL',@database_name='$Database',@command=@cmd;
 IF @rc<>0 THROW 51000,'Create step failed.',1;
 EXEC @rc=msdb.dbo.sp_add_jobschedule @job_id=@id,@name=@job,@freq_type=4,@freq_interval=1,@active_start_time=210000;
 IF @rc<>0 THROW 51000,'Create schedule failed.',1;
 EXEC @rc=msdb.dbo.sp_add_jobserver @job_id=@id;
 IF @rc<>0 THROW 51000,'Register job failed.',1;
END;
IF NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobs j JOIN msdb.dbo.sysjobsteps s ON j.job_id=s.job_id
 WHERE j.job_id=@id AND j.description=@marker AND j.enabled=1 AND s.command=@cmd)
 THROW 51000,'Unexpected existing retention job.',1;
DECLARE jobs CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM msdb.dbo.sysjobs
 WHERE name IN ('$Database - Nightly full','$Database - Hourly log','$Database - Local retention');
OPEN jobs;
FETCH NEXT FROM jobs INTO @job;
WHILE @@FETCH_STATUS=0
BEGIN
 IF N'$EmailOperator'=N''
  EXEC @rc=msdb.dbo.sp_update_job @job_name=@job,@notify_level_eventlog=2;
 ELSE
  EXEC @rc=msdb.dbo.sp_update_job @job_name=@job,@notify_level_eventlog=2,@notify_level_email=2,@notify_email_operator_name=N'$EmailOperator';
 IF @rc<>0 THROW 51000,'Alert configuration failed.',1;
 FETCH NEXT FROM jobs INTO @job;
END;
CLOSE jobs;
DEALLOCATE jobs;
COMMIT;
"@
}
Invoke-InAttendSql @"
SET NOCOUNT ON;
SELECT j.name,j.enabled,j.notify_level_eventlog AS eventlog,j.notify_level_email AS email,
 h.run_date,h.run_time,h.run_status AS last_result
FROM msdb.dbo.sysjobs j OUTER APPLY
 (SELECT TOP(1) * FROM msdb.dbo.sysjobhistory WHERE job_id=j.job_id AND step_id=0 ORDER BY instance_id DESC) h
WHERE j.name IN ('$Database - Nightly full','$Database - Hourly log','$Database - Local retention');
"@
