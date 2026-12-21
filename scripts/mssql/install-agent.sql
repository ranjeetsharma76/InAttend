-- Run using sqlcmd -S localhost -E -C -b -x -d InAttend -i scripts/mssql/install-agent.sql
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF DB_NAME()<>N'InAttend' OR NOT EXISTS(SELECT 1 FROM sys.databases
 WHERE database_id=DB_ID() AND compatibility_level=160 AND recovery_model_desc='FULL')
 THROW 51000,'Expected InAttend, FULL recovery and level 160.',1;
IF NOT EXISTS(SELECT 1 FROM sys.dm_server_services WHERE servicename LIKE 'SQL Server Agent%' AND status_desc='Running')
 THROW 51000,'Start SQL Agent before installing.',1;

DECLARE @kind int=0,@job uniqueidentifier,@name sysname,@cmd nvarchar(max),
 @marker nvarchar(128)=N'InAttend managed local backup v1',@rc int,@time int,@freq int;
BEGIN TRANSACTION;
WHILE @kind<2
BEGIN
 SET @name=CASE @kind WHEN 0 THEN N'InAttend - Nightly full' ELSE N'InAttend - Hourly log' END;
 SET @time=CASE @kind WHEN 0 THEN 200000 ELSE 001500 END;
 SET @freq=CASE @kind WHEN 0 THEN 1 ELSE 8 END;
 SET @cmd=N'SET NOCOUNT ON;
IF DB_NAME()<>N''InAttend'' THROW 51000,''Unexpected target.'',1;
DECLARE @dir nvarchar(4000)=CONVERT(nvarchar(4000),SERVERPROPERTY(''InstanceDefaultBackupPath''));
IF @dir IS NULL OR @dir NOT LIKE N''[A-Z]:\%'' THROW 51000,''Local backup directory required.'',1;
DECLARE @now datetime=GETDATE(),@path nvarchar(4000);
SET @path=@dir+CASE WHEN RIGHT(@dir,1)=N''\'' THEN N'''' ELSE N''\'' END+
 N''InAttend_inattend_'+CASE @kind WHEN 0 THEN 'managed' ELSE 'log' END+N'_''
 +CONVERT(char(8),@now,112)+N''_''+REPLACE(CONVERT(char(8),@now,108),'':'','''')+N''_''
 +REPLACE(CONVERT(char(36),NEWID()),''-'','''')+N''.'+CASE @kind WHEN 0 THEN 'bak' ELSE 'trn' END+N''';
BACKUP '+CASE @kind WHEN 0 THEN 'DATABASE' ELSE 'LOG' END+N' [InAttend] TO DISK=@path WITH NOINIT,CHECKSUM;
RESTORE VERIFYONLY FROM DISK=@path WITH CHECKSUM;
PRINT @path;';
 SET @job=NULL;
 SELECT @job=job_id FROM msdb.dbo.sysjobs WHERE name=@name;
 IF @job IS NULL
 BEGIN
  EXEC @rc=msdb.dbo.sp_add_job @job_name=@name,@description=@marker,@job_id=@job OUTPUT;
  IF @rc<>0 THROW 51000,'Job creation failed.',1;
  EXEC @rc=msdb.dbo.sp_add_jobstep @job_id=@job,@step_name=N'Backup and verify',@subsystem=N'TSQL',
    @database_name=N'InAttend',@command=@cmd,@retry_attempts=2,@retry_interval=5;
  IF @rc<>0 THROW 51000,'Step creation failed.',1;
  EXEC @rc=msdb.dbo.sp_add_jobschedule @job_id=@job,@name=@name,@freq_type=4,@freq_interval=1,
    @freq_subday_type=@freq,@freq_subday_interval=1,@active_start_time=@time;
  IF @rc<>0 THROW 51000,'Schedule creation failed.',1;
  EXEC @rc=msdb.dbo.sp_add_jobserver @job_id=@job;
  IF @rc<>0 THROW 51000,'Agent registration failed.',1;
 END;
 IF NOT EXISTS(SELECT 1 FROM msdb.dbo.sysjobs j
  JOIN msdb.dbo.sysjobsteps t ON j.job_id=t.job_id
  JOIN msdb.dbo.sysjobschedules js ON j.job_id=js.job_id
  JOIN msdb.dbo.sysschedules s ON js.schedule_id=s.schedule_id
  WHERE j.job_id=@job AND j.description=@marker AND j.enabled=1 AND t.command=@cmd
    AND t.database_name=N'InAttend' AND t.subsystem='TSQL' AND s.enabled=1 AND s.freq_type=4
    AND s.freq_interval=1 AND s.active_start_time=@time AND s.freq_subday_type=@freq AND s.freq_subday_interval=1)
  THROW 51000,'Existing job differs. Review it before proceeding.',1;
 PRINT @name+N' verified';
 SET @kind+=1;
END;
COMMIT;
