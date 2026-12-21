# Restore only a verified InAttend backup recorded on this instance.
param([string]$BackupName)
$ErrorActionPreference = 'Stop'
if($BackupName -and $BackupName -notmatch '^InAttend_inattend_managed_\d{8}_\d{6}_[0-9a-f]{32}\.bak$'){throw 'Expected a managed InAttend backup filename.'}
$scratch='InAttend_Restore_'+[Guid]::NewGuid().ToString('N')
$sql=@"
SET NOCOUNT ON;
DECLARE @file nvarchar(4000), @data nvarchar(4000), @log nvarchar(4000);
SELECT TOP(1) @file=f.physical_device_name
FROM msdb.dbo.backupset b JOIN msdb.dbo.backupmediafamily f ON f.media_set_id=b.media_set_id
WHERE b.database_name=N'InAttend' AND b.type='D' AND b.has_backup_checksums=1 AND b.is_damaged=0
AND b.position=1 AND f.physical_device_name LIKE N'%\InAttend[_]inattend[_]managed[_]%.bak'
AND (N'$BackupName'=N'' OR RIGHT(f.physical_device_name,LEN(N'$BackupName'))=N'$BackupName')
ORDER BY b.backup_finish_date DESC;
IF @file IS NULL OR DB_ID(N'$scratch') IS NOT NULL THROW 51000,'Missing backup or scratch name collision.',1;
SELECT @file AS tested_backup;
SET @data=CONVERT(nvarchar(1000),SERVERPROPERTY('InstanceDefaultDataPath'))+N'$scratch.mdf';
SET @log=CONVERT(nvarchar(1000),SERVERPROPERTY('InstanceDefaultLogPath'))+N'${scratch}_log.ldf';
RESTORE VERIFYONLY FROM DISK=@file WITH CHECKSUM;
RESTORE DATABASE [$scratch] FROM DISK=@file WITH CHECKSUM, RESTRICTED_USER, RECOVERY,
  MOVE 'InAttend' TO @data, MOVE 'InAttend_log' TO @log;
DECLARE @id int=DB_ID(N'$scratch');
IF @id IS NULL OR @id<5 OR NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=@id AND compatibility_level=160 AND user_access_desc='RESTRICTED_USER')
  THROW 51000,'Unexpected restore state.',1;
DBCC CHECKDB ([$scratch]) WITH NO_INFOMSGS,ALL_ERRORMSGS;
IF EXISTS(SELECT version,name FROM InAttend.dbo.schema_migrations EXCEPT SELECT version,name FROM [$scratch].dbo.schema_migrations)
 OR EXISTS(SELECT version,name FROM [$scratch].dbo.schema_migrations EXCEPT SELECT version,name FROM InAttend.dbo.schema_migrations)
 OR NOT EXISTS(SELECT 1 FROM [$scratch].dbo.users)
 THROW 51000,'Check the recovered migration ledger and users.',1;
SELECT COUNT(*) AS restored_tables FROM [$scratch].sys.tables;
SELECT COUNT(*) AS migrations,MAX(version) AS schema_version FROM [$scratch].dbo.schema_migrations;
IF ISNULL(DB_ID(N'$scratch'),0)<>@id OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=@id)<>2
 OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=@id AND physical_name IN (@data,@log))<>2
 THROW 51000,'Scratch identity mismatch. Cleanup stopped.',1;
DROP DATABASE [$scratch];
IF DB_ID(N'$scratch') IS NOT NULL THROW 51000,'Cleanup incomplete.',1;
"@
Write-Host "Recovery target $scratch"
& sqlcmd -S localhost -d master -E -C -b -W -Q $sql
if($LASTEXITCODE){throw "Recovery drill failed. Inspect $scratch before cleanup."}
Write-Host 'Recovery verified and scratch copy removed.'
