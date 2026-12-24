# Restore only a verified InAttend backup recorded on this instance.
param([string]$BackupName,[switch]$CheckDemoPayroll,[switch]$WithFirstLog,[switch]$Rehearse115,[switch]$Rehearse142,[switch]$WithAllLogs,[switch]$CloseDemo,[switch]$CorrectionsDemo,[switch]$ExportsDemo,[switch]$BeneficiariesDemo,[switch]$RevisionsDemo,[switch]$TaxDemo,[switch]$QuarterDemo,[ValidateSet('InAttend','InAttendProduction')][string]$Database='InAttend')
$ErrorActionPreference='Stop'
$rehearsals=@($CloseDemo,$CorrectionsDemo,$ExportsDemo,$BeneficiariesDemo,$RevisionsDemo,$TaxDemo,$QuarterDemo | Where-Object {$_})
if($rehearsals.Count -gt 1){throw 'Select one payroll rehearsal.'}
if($rehearsals.Count -eq 1){$CloseDemo=$true}
if($Database -eq 'InAttendProduction' -and ($CloseDemo -or $CheckDemoPayroll -or $Rehearse115)){
  throw 'Production recovery cannot use demo fixtures or legacy schema checks.'
}
if($CloseDemo){
  if($Rehearse115){throw 'Use a current demo backup for closing.'}
  $CheckDemoPayroll=$true
  $root=(Resolve-Path "$PSScriptRoot\..\..").Path
  foreach($file in 'scripts\mssql\close-demo.mjs','.data\p8-accounts.json','.data\p19\node_modules\playwright-core\package.json','dist\index.html'){
    if(!(Test-Path -LiteralPath "$root\$file")){throw "Missing demo prerequisite $file"}
  }
}
if($WithAllLogs -and $WithFirstLog){throw 'Choose one log replay mode.'}
if($Rehearse115 -and (!$BackupName -or $WithFirstLog -or $WithAllLogs)){throw 'Choose a specific pre-upgrade full backup without forward replay.'}
if($Rehearse142 -and ($Database -ne 'InAttendProduction' -or !$BackupName -or $WithFirstLog -or $WithAllLogs)){
  throw 'Rehearse 142 only on a specific production full backup.'
}
$limit=if($Rehearse115){115}else{2147483647}
if($BackupName -and $BackupName -notmatch ('^'+$Database+'_inattend_managed_\d{8}_\d{6}_[0-9a-f]{32}\.bak$')){throw 'Expected a managed InAttend backup filename.'}
$scratch=$Database+'_Restore_'+[Guid]::NewGuid().ToString('N')
$sql=@"
SET NOCOUNT ON;
DECLARE @file nvarchar(4000), @data nvarchar(4000), @log nvarchar(4000);
DECLARE @lsn numeric(25,0),@fork uniqueidentifier,@trn nvarchar(4000);
SELECT TOP(1) @file=f.physical_device_name,@lsn=b.last_lsn,@fork=b.last_recovery_fork_guid
FROM msdb.dbo.backupset b JOIN msdb.dbo.backupmediafamily f ON f.media_set_id=b.media_set_id
WHERE b.database_name=N'$Database' AND b.type='D' AND b.has_backup_checksums=1 AND b.is_damaged=0
AND b.position=1 AND f.device_type=2 AND f.physical_device_name LIKE N'[A-Z]:\%\$Database[_]inattend[_]managed[_]%.bak'
AND ($([int]$WithAllLogs.IsPresent)=0 OR b.is_copy_only=0 OR N'$BackupName'<>N'')
AND (N'$BackupName'=N'' OR RIGHT(f.physical_device_name,LEN(N'$BackupName'))=N'$BackupName')
ORDER BY b.backup_finish_date DESC;
IF @file IS NULL OR DB_ID(N'$scratch') IS NOT NULL THROW 51000,'Missing backup or scratch name collision.',1;
SELECT @file AS tested_backup;
SET @data=CONVERT(nvarchar(1000),SERVERPROPERTY('InstanceDefaultDataPath'))+N'$scratch.mdf';
SET @log=CONVERT(nvarchar(1000),SERVERPROPERTY('InstanceDefaultLogPath'))+N'${scratch}_log.ldf';
RESTORE VERIFYONLY FROM DISK=@file WITH CHECKSUM;
IF $([int]($WithFirstLog -or $WithAllLogs))=1
BEGIN
 DECLARE @chain TABLE (seq int IDENTITY PRIMARY KEY, path nvarchar(4000));
 DECLARE @target numeric(25,0),@next numeric(25,0),@i int=1;
 SELECT @target=MAX(last_lsn) FROM msdb.dbo.backupset WHERE database_name=N'$Database'
 AND type='L' AND last_recovery_fork_guid=@fork AND last_lsn>@lsn;
 IF @target IS NULL THROW 51000,'No newer InAttend log backup found.',1;
 WHILE @lsn<@target
 BEGIN
 SET @trn=NULL;
 SELECT TOP(1) @trn=f.physical_device_name,@next=b.last_lsn
 FROM msdb.dbo.backupset b JOIN msdb.dbo.backupmediafamily f ON f.media_set_id=b.media_set_id
 WHERE b.database_name=N'$Database' AND b.type='L' AND b.has_backup_checksums=1 AND b.is_damaged=0
 AND b.first_recovery_fork_guid=@fork AND b.first_lsn<=@lsn AND b.last_lsn>@lsn
 AND b.last_recovery_fork_guid=@fork AND b.last_lsn<=@target
 AND b.position=1 AND f.device_type=2 AND f.physical_device_name LIKE N'[A-Z]:\%\$Database[_]inattend[_]log[_]%.trn'
 ORDER BY b.last_lsn;
 IF @trn IS NULL THROW 51000,'No contiguous local InAttend log backup found.',1;
 RESTORE VERIFYONLY FROM DISK=@trn WITH CHECKSUM;
 INSERT @chain(path) VALUES(@trn);
 SET @lsn=@next;
 IF $([int]$WithFirstLog.IsPresent)=1 BREAK;
 END;
 RESTORE DATABASE [$scratch] FROM DISK=@file WITH CHECKSUM,NORECOVERY,
   MOVE '$Database' TO @data, MOVE '${Database}_log' TO @log;
 DECLARE @count int=(SELECT COUNT(*) FROM @chain);
 WHILE @i<=@count
 BEGIN
   SELECT @trn=path FROM @chain WHERE seq=@i;
   SELECT @trn AS tested_log;
   IF @i<@count RESTORE LOG [$scratch] FROM DISK=@trn WITH CHECKSUM,NORECOVERY;
   ELSE RESTORE LOG [$scratch] FROM DISK=@trn WITH CHECKSUM,RESTRICTED_USER,RECOVERY;
   SET @i+=1;
 END;
 SELECT @count AS logs_restored,@lsn AS recovered_last_lsn;
END
ELSE RESTORE DATABASE [$scratch] FROM DISK=@file WITH CHECKSUM, RESTRICTED_USER, RECOVERY,
  MOVE '$Database' TO @data, MOVE '${Database}_log' TO @log;
DECLARE @id int=DB_ID(N'$scratch');
IF @id IS NULL OR @id<5 OR NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=@id AND compatibility_level=160 AND user_access_desc='RESTRICTED_USER')
  THROW 51000,'Unexpected restore state.',1;
DBCC CHECKDB ([$scratch]) WITH NO_INFOMSGS,ALL_ERRORMSGS;
DECLARE @failure nvarchar(2048);
IF ($limit=115 AND ((SELECT MAX(version) FROM [$scratch].dbo.schema_migrations)<>115 OR (SELECT COUNT(*) FROM [$scratch].dbo.schema_migrations)<>114))
 OR EXISTS(SELECT version,name FROM [$Database].dbo.schema_migrations WHERE version<=$limit EXCEPT SELECT version,name FROM [$scratch].dbo.schema_migrations)
 OR EXISTS(SELECT version,name FROM [$scratch].dbo.schema_migrations EXCEPT SELECT version,name FROM [$Database].dbo.schema_migrations WHERE version<=$limit)
 OR NOT EXISTS(SELECT 1 FROM [$scratch].dbo.users)
 SET @failure=N'Check the recovered migration ledger and users.';
SELECT COUNT(*) AS restored_tables FROM [$scratch].sys.tables;
SELECT COUNT(*) AS migrations,MAX(version) AS schema_version FROM [$scratch].dbo.schema_migrations;
IF $([int]$CheckDemoPayroll.IsPresent)=1 AND @failure IS NULL
BEGIN
  DECLARE @slips int, @net decimal(19,2);
  SELECT @slips=COUNT(DISTINCT p.employee_id),@net=SUM(p.net_pay)
  FROM [$scratch].dbo.payroll_runs r
  JOIN [$scratch].dbo.payslips p ON p.payroll_run_id=r.id AND p.company_id=r.company_id
  JOIN [$scratch].dbo.employees e ON p.employee_id=e.id AND e.company_id=r.company_id
  WHERE r.period='2026-11' AND r.status='Published' AND p.status='Published'
    AND e.employee_number LIKE 'P8-00[1-6]';
  IF @slips<>6 OR @net<>234934 OR NOT EXISTS(
    SELECT 1 FROM [$scratch].dbo.payroll_sealed_snapshots s
    JOIN [$scratch].dbo.payroll_calculation_versions v ON s.calculation_version_id=v.id
    JOIN [$scratch].dbo.payroll_period_drafts d ON s.draft_id=d.id
    WHERE d.period='2026-11' AND v.created_by<>s.sealed_by)
    SET @failure=N'Demo payroll or independent seal missing from recovery.';
  SELECT @slips AS published_employees,@net AS recovered_net;
END;
IF ISNULL(DB_ID(N'$scratch'),0)<>@id OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=@id)<>2
 OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=@id AND physical_name IN (@data,@log))<>2
 THROW 51000,'Scratch identity mismatch. Cleanup stopped.',1;
IF $([int]($CloseDemo -or $Rehearse142))=1 AND @failure IS NULL
BEGIN
 IF $([int]$CloseDemo.IsPresent)=1 ALTER DATABASE [$scratch] SET MULTI_USER;
 RETURN;
END;
DROP DATABASE [$scratch];
IF DB_ID(N'$scratch') IS NOT NULL THROW 51000,'Cleanup incomplete.',1;
IF @failure IS NOT NULL THROW 51000,@failure,1;
"@
Write-Host "Recovery target $scratch"
& sqlcmd -S localhost -d master -E -C -b -W -Q $sql
if($LASTEXITCODE){throw "Recovery drill failed. Inspect $scratch before cleanup."}
if($CloseDemo -or $Rehearse142){
  Push-Location "$PSScriptRoot\..\.."
  try{
    if($Rehearse142){
      . "$PSScriptRoot\upgrade-142.ps1"
      Invoke-InAttend142 -Target $scratch
      Invoke-InAttend142 -Target $scratch -Undo
      Invoke-InAttend142 -Target $scratch
      & sqlcmd.exe -S localhost -E -C -b -d $scratch -Q 'DBCC CHECKDB WITH NO_INFOMSGS,ALL_ERRORMSGS;'
      if($LASTEXITCODE){throw 'Post-upgrade integrity check failed'}
    }else{
      $options=@()
      if($QuarterDemo){$options+='--quarter'}
      if($TaxDemo){$options+='--tax'}
      if($RevisionsDemo){$options+='--revisions'}
      if($BeneficiariesDemo){
        foreach($pass in 1,2){
          & sqlcmd -S localhost -d $scratch -E -C -b -W -v "Target=$scratch" -i scripts/mssql/demo-beneficiaries.sql
          if($LASTEXITCODE){throw 'Demo beneficiary update failed.'}
        }
        $options+='--beneficiaries'
      }
      if($CorrectionsDemo){$options+='--corrections'}
      if($ExportsDemo){$options+='--exports'}
      & node.exe scripts/mssql/close-demo.mjs $scratch @options
      if($LASTEXITCODE){throw 'Demo closing checks failed.'}
    }
  }finally{
    Pop-Location
    $cleanup=@"
DECLARE @id int=DB_ID(N'$scratch');
IF @id IS NULL OR @id<5 OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=@id)<>2
 OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=@id AND physical_name IN
 (CONVERT(nvarchar(1000),SERVERPROPERTY('InstanceDefaultDataPath'))+N'$scratch.mdf',
  CONVERT(nvarchar(1000),SERVERPROPERTY('InstanceDefaultLogPath'))+N'${scratch}_log.ldf'))<>2
 THROW 51000,'Scratch file ownership check failed.',1;
DROP DATABASE [$scratch];
IF DB_ID(N'$scratch') IS NOT NULL THROW 51000,'Cleanup incomplete.',1;
"@
    & sqlcmd -S localhost -d master -E -C -x -b -Q $cleanup
    if($LASTEXITCODE){throw "Inspect $scratch before cleanup."}
    Write-Host "Removed $scratch"
  }
}
Write-Host 'Recovery verified and scratch copy removed.'
