-- SQL Agent T-SQL step. Default to preview for manual invocation.
SET NOCOUNT ON;
DECLARE @apply bit=0;
IF DB_NAME()<>N'InAttend' THROW 51000,'Unexpected target.',1;
DECLARE @base nvarchar(4000)=CONVERT(nvarchar(4000),SERVERPROPERTY('InstanceDefaultBackupPath')),
 @cut datetime=DATEADD(day,-30,GETDATE()),@file nvarchar(4000),@oldest datetime,@rc int;
IF @base IS NULL OR @base NOT LIKE N'[A-Z]:\%' OR CHARINDEX('*',@base)>0 OR CHARINDEX('?',@base)>0
 THROW 51000,'Local SQL backup directory required.',1;
IF RIGHT(@base,1)<>N'\' SET @base+=N'\';
DECLARE @files TABLE(path nvarchar(4000),kind char(1),started datetime,finished datetime,keep bit DEFAULT 0);
INSERT @files(path,kind,started,finished)
SELECT f.physical_device_name,b.type,b.backup_start_date,b.backup_finish_date
FROM msdb.dbo.backupset b JOIN msdb.dbo.backupmediafamily f ON b.media_set_id=f.media_set_id
CROSS APPLY (SELECT CASE b.type WHEN 'D' THEN N'InAttend_inattend_managed_' ELSE N'InAttend_inattend_log_' END prefix,
 CASE b.type WHEN 'D' THEN N'.bak' ELSE N'.trn' END ext) p
CROSS APPLY (SELECT SUBSTRING(f.physical_device_name,LEN(@base+p.prefix)+1,48) stamp) n
WHERE b.database_name=N'InAttend' AND b.type IN ('D','L') AND f.device_type=2
 AND b.has_backup_checksums=1 AND b.is_damaged=0 AND b.position=1
 AND LEFT(f.physical_device_name,LEN(@base+p.prefix))=@base+p.prefix
 AND f.physical_device_name=@base+p.prefix+n.stamp+p.ext
 AND LEN(n.stamp)=48 AND SUBSTRING(n.stamp,9,1)='_' AND SUBSTRING(n.stamp,16,1)='_'
 AND LEFT(n.stamp,8) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%'
 AND SUBSTRING(n.stamp,10,6) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%'
 AND RIGHT(n.stamp,32) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-fA-F]%'
 AND NOT EXISTS(SELECT 1 FROM msdb.dbo.backupmediafamily m WHERE m.physical_device_name=f.physical_device_name AND m.media_set_id<>f.media_set_id);
DELETE candidate FROM @files candidate CROSS APPLY sys.dm_os_file_exists(candidate.path) os WHERE os.file_exists=0;
IF (SELECT COUNT(*) FROM @files WHERE kind='D')<2 THROW 51000,'Need two local full backups. Nothing deleted.',1;
-- Retain the newest two plus the last full preceding the cutoff.
UPDATE @files SET keep=1 WHERE path IN (SELECT TOP(2) path FROM @files WHERE kind='D' ORDER BY finished DESC,path);
UPDATE @files SET keep=1 WHERE path IN (SELECT TOP(1) path FROM @files WHERE kind='D' AND finished<=@cut ORDER BY finished DESC,path);
DECLARE verifyFiles CURSOR LOCAL FAST_FORWARD FOR SELECT path FROM @files WHERE keep=1;
OPEN verifyFiles;
FETCH NEXT FROM verifyFiles INTO @file;
WHILE @@FETCH_STATUS=0
BEGIN
 RESTORE VERIFYONLY FROM DISK=@file WITH CHECKSUM;
 FETCH NEXT FROM verifyFiles INTO @file;
END;
CLOSE verifyFiles;
DEALLOCATE verifyFiles;
SELECT @oldest=MIN(started) FROM @files WHERE keep=1;
IF @oldest>@cut SET @oldest=@cut;
SELECT kind,COUNT(*) AS existing,SUM(CASE WHEN finished<@oldest AND keep=0 THEN 1 ELSE 0 END) AS eligible
FROM @files GROUP BY kind;
DECLARE expired CURSOR LOCAL FAST_FORWARD FOR SELECT path FROM @files WHERE finished<@oldest AND keep=0;
OPEN expired;
FETCH NEXT FROM expired INTO @file;
WHILE @@FETCH_STATUS=0
BEGIN
 PRINT @file;
 IF @apply=1
 BEGIN
  EXEC @rc=sys.xp_delete_files @file;
  IF @rc<>0 OR EXISTS(SELECT 1 FROM sys.dm_os_file_exists(@file) WHERE file_exists=1)
   THROW 51000,'InAttend expiry failed.',1;
 END;
 FETCH NEXT FROM expired INTO @file;
END;
CLOSE expired;
DEALLOCATE expired;
