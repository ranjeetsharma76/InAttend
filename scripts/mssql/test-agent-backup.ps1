# One-shot local SQL Agent rehearsal. No Windows task or permanent schedule.
param([switch]$CheckDemoPayroll)
$ErrorActionPreference='Stop'
$id=[guid]::NewGuid().ToString('N')
$name="InAttend rehearsal $id"
$file="InAttend_inattend_managed_$(Get-Date -Format yyyyMMdd_HHmmss)_$id.bak"
$sql=@"
SET NOCOUNT ON;
IF DB_NAME()<>N'InAttend' OR (SELECT compatibility_level FROM sys.databases WHERE database_id=DB_ID())<>160
 THROW 51000,'Expected InAttend at level 160.',1;
DECLARE @command nvarchar(max)=N'
DECLARE @dir nvarchar(4000)=CONVERT(nvarchar(4000),SERVERPROPERTY(''InstanceDefaultBackupPath''));
IF @dir IS NULL OR @dir NOT LIKE N''[A-Z]:\%'' THROW 51000,''Local backup directory required.'',1;
DECLARE @path nvarchar(4000)=@dir+CASE WHEN RIGHT(@dir,1)=N''\'' THEN N'''' ELSE N''\'' END+N''$file'';
BACKUP DATABASE [InAttend] TO DISK=@path WITH COPY_ONLY,CHECKSUM,NOINIT;
RESTORE VERIFYONLY FROM DISK=@path WITH CHECKSUM;';
DECLARE @job uniqueidentifier,@at datetime=DATEADD(second,40,GETDATE());
DECLARE @day int=CONVERT(char(8),@at,112),@time int=REPLACE(CONVERT(char(8),@at,108),':','');
BEGIN TRY
 EXEC msdb.dbo.sp_add_job @job_name=N'$name',@job_id=@job OUTPUT;
 EXEC msdb.dbo.sp_add_jobstep @job_id=@job,@step_name=N'Backup and verify InAttend',@subsystem=N'TSQL',@database_name=N'InAttend',@command=@command;
 EXEC msdb.dbo.sp_add_jobschedule @job_id=@job,@name=N'$name',@freq_type=1,@active_start_date=@day,@active_start_time=@time;
 EXEC msdb.dbo.sp_add_jobserver @job_id=@job;
 DECLARE @deadline datetime=DATEADD(minute,5,@at);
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
 EXEC msdb.dbo.sp_delete_job @job_id=@job;
END TRY
BEGIN CATCH
 IF EXISTS(SELECT 1 FROM msdb.dbo.sysjobs WHERE job_id=@job AND name=N'$name')
   EXEC msdb.dbo.sp_delete_job @job_id=@job;
 THROW;
END CATCH;
"@
$sql | & sqlcmd -S localhost -E -C -b -x -d InAttend
if($LASTEXITCODE -ne 0){throw "Check SQL Agent history for $name"}
& "$PSScriptRoot\test-recovery.ps1" -BackupName $file -CheckDemoPayroll:$CheckDemoPayroll
