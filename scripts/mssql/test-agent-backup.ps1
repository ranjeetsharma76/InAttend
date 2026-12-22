# Default is a one-shot local SQL Agent rehearsal with a real restore.
[CmdletBinding(DefaultParameterSetName='Local')]
param(
 [ValidateSet('InAttend','InAttendProduction')][string]$Database='InAttend',
 [Parameter(ParameterSetName='Local')][switch]$CheckDemoPayroll,
 [Parameter(ParameterSetName='Local')][switch]$RehearseDaily,
 [Parameter(Mandatory,ParameterSetName='Remote')][switch]$InstallOffsite,
 [Parameter(Mandatory,ParameterSetName='Remote')][ValidatePattern('\A\\\\[a-zA-Z0-9][a-zA-Z0-9.-]*(\\[a-zA-Z0-9_][a-zA-Z0-9_ -]*)+\z')][ValidateLength(5,150)][string]$Share
)
$ErrorActionPreference='Stop'
if($Database -eq 'InAttendProduction' -and $CheckDemoPayroll){throw 'Demo fixtures cannot run against production.'}
$id=[guid]::NewGuid().ToString('N')
$name="$Database rehearsal $id"
$file="${Database}_inattend_managed_$(Get-Date -Format yyyyMMdd_HHmmss)_$id.bak"
$directory="CONVERT(nvarchar(4000),SERVERPROPERTY(''InstanceDefaultBackupPath''))"
$check="IF @dir IS NULL OR @dir NOT LIKE N''[A-Z]:\%'' THROW 51000,''Local backup directory required.'',1;"
$leaf="N''$file''"
$frequency=1
$start='DATEADD(second,40,GETDATE())'
$finish=''
if($InstallOffsite){
  if($Share.Split('\')[2] -in @('localhost','127.0.0.1',$env:COMPUTERNAME)){throw 'Use a separate backup server.'}
  $name="$Database - Offsite full"
  $directory="N''$Share''"
  $check=''
  $leaf="N''${Database}_offsite_''+CONVERT(nvarchar(8),GETDATE(),112)+N''_''+CONVERT(nvarchar(36),NEWID())+N''.bak''"
}
if($InstallOffsite -or $RehearseDaily){
  $frequency=4
  $start='DATEADD(hour,19,CONVERT(datetime,CONVERT(date,GETDATE())))'
  $finish='EXEC msdb.dbo.sp_start_job @job_id=@job;'
}
$keep=if($InstallOffsite){1}else{0}
$sql=@"
SET NOCOUNT ON;
IF DB_NAME()<>N'$Database' OR (SELECT compatibility_level FROM sys.databases WHERE database_id=DB_ID())<>160
 THROW 51000,'Expected InAttend at level 160.',1;
DECLARE @command nvarchar(max)=N'
IF DB_NAME()<>N''$Database'' THROW 51000,''Unexpected database'',1;
DECLARE @dir nvarchar(4000)=$directory;
$check
DECLARE @path nvarchar(4000)=@dir+CASE WHEN RIGHT(@dir,1)=N''\'' THEN N'''' ELSE N''\'' END+$leaf;
BACKUP DATABASE [$Database] TO DISK=@path WITH COPY_ONLY,CHECKSUM,NOINIT;
RESTORE VERIFYONLY FROM DISK=@path WITH CHECKSUM;';
DECLARE @job uniqueidentifier,@at datetime=$start;
DECLARE @day int=CONVERT(char(8),@at,112),@time int=REPLACE(CONVERT(char(8),@at,108),':','');
BEGIN TRY
 EXEC msdb.dbo.sp_add_job @job_name=N'$name',@description=N'InAttend verified copy v1',@notify_level_eventlog=2,@job_id=@job OUTPUT;
 EXEC msdb.dbo.sp_add_jobstep @job_id=@job,@step_name=N'Backup and verify InAttend',@subsystem=N'TSQL',@database_name=N'$Database',@command=@command;
 EXEC msdb.dbo.sp_add_jobschedule @job_id=@job,@name=N'$name',@freq_type=$frequency,@freq_interval=1,@active_start_date=@day,@active_start_time=@time;
 EXEC msdb.dbo.sp_add_jobserver @job_id=@job;
 $finish
 DECLARE @deadline datetime=DATEADD(minute,30,GETDATE());
 WHILE NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobhistory WHERE job_id=@job AND step_id=0)
 BEGIN
   IF GETDATE()>@deadline THROW 51000,'SQL Agent timed out.',1;
   WAITFOR DELAY '00:00:02';
 END;
 IF NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobhistory WHERE job_id=@job AND step_id=0 AND run_status=1)
 BEGIN
   SELECT LEFT(message,300) AS outcome FROM msdb.dbo.sysjobhistory WHERE job_id=@job;
   THROW 51000,'SQL Agent backup failed.',1;
 END;
 SELECT LEFT(message,300) AS outcome FROM msdb.dbo.sysjobhistory WHERE job_id=@job AND step_id=0;
 IF $keep=0 EXEC msdb.dbo.sp_delete_job @job_id=@job;
END TRY
BEGIN CATCH
 IF EXISTS(SELECT 1 FROM msdb.dbo.sysjobs WHERE job_id=@job AND name=N'$name')
   EXEC msdb.dbo.sp_delete_job @job_id=@job;
 THROW;
END CATCH;
"@
$sql | & sqlcmd -S localhost -E -C -b -x -d $Database
if($LASTEXITCODE -ne 0){throw "Check SQL Agent history for $name"}
if($InstallOffsite){Write-Output 'Offsite job registered daily at 19:00. Initial run verified.';return}
& "$PSScriptRoot\test-recovery.ps1" -Database $Database -BackupName $file -CheckDemoPayroll:$CheckDemoPayroll
