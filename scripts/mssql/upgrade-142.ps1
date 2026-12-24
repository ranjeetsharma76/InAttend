# Called by the stopped-service updater or an owned recovery rehearsal.
function Invoke-InAttend142 {
  param([Parameter(Mandatory)][ValidatePattern('^InAttendProduction(_Restore_[a-f0-9]{32})?$')][string]$Target,
        [switch]$Undo)
  if($Target -eq 'InAttendProduction' -and (Get-Service InAttend -ErrorAction Stop).Status -ne 'Stopped'){
    throw 'Stop InAttend through the production updater before migration.'
  }
  $ddl=[IO.File]::ReadAllText("$PSScriptRoot\..\..\migrations\mssql\0142_self_overtime_multiplier.sql").Trim()
  if($ddl -cne 'ALTER TABLE dbo.overtime_requests ADD pay_multiplier DECIMAL(9,4) NULL;'){throw 'Unexpected 142 migration'}
  $columnCheck=@"
EXISTS (SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID('dbo.overtime_requests')
 AND name='pay_multiplier' AND TYPE_NAME(user_type_id)='decimal' AND precision=9 AND scale=4 AND is_nullable=1)
"@
  $change=if($Undo){
@"
IF (SELECT MAX(version) FROM dbo.schema_migrations)<>142 OR NOT $columnCheck
 OR NOT EXISTS(SELECT 1 FROM dbo.schema_migrations WHERE version=142 AND name='self_overtime_multiplier')
 THROW 51000,'Unexpected rollback state.',1;
IF EXISTS(SELECT 1 FROM dbo.overtime_requests WITH(TABLOCKX,HOLDLOCK) WHERE pay_multiplier IS NOT NULL)
 THROW 51000,'Rollback blocked because overtime multipliers have been recorded.',1;
ALTER TABLE dbo.overtime_requests DROP COLUMN pay_multiplier;
DELETE FROM dbo.schema_migrations WHERE version=142;
IF COL_LENGTH('dbo.overtime_requests','pay_multiplier') IS NOT NULL THROW 51000,'Undo failed.',1;
"@
  }else{
@"
IF (SELECT MAX(version) FROM dbo.schema_migrations)<>141 OR COL_LENGTH('dbo.overtime_requests','pay_multiplier') IS NOT NULL
 THROW 51000,'Expected schema 141 without a multiplier.',1;
$ddl
INSERT INTO dbo.schema_migrations(version,name,applied_at)
 VALUES(142,'self_overtime_multiplier',CONVERT(varchar(23),SYSUTCDATETIME(),126)+'Z');
IF NOT $columnCheck THROW 51000,'Unexpected overtime column.',1;
"@
  }
  $sql=@"
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 15000;
IF DB_NAME()<>N'$Target' OR NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=DB_ID() AND compatibility_level=160)
 THROW 51000,'Wrong database or compatibility level.',1;
BEGIN TRANSACTION;
IF (SELECT COUNT(*) FROM dbo.schema_migrations WITH(TABLOCKX,HOLDLOCK) WHERE version BETWEEN 1 AND 141 AND version<>68)<>140
 OR NOT EXISTS(SELECT 1 FROM dbo.schema_migrations WHERE version=141 AND name='single_identity_manager_revocation')
 OR EXISTS(SELECT 1 FROM dbo.schema_migrations WHERE version=68)
 THROW 51000,'Unexpected migration ledger.',1;
$change
SELECT DB_NAME() AS target,MAX(version) AS schema_version FROM dbo.schema_migrations;
COMMIT;
"@
  & sqlcmd.exe -S localhost -d $Target -E -C -b -x -W -Q $sql
  if($LASTEXITCODE){throw "Migration failed on $Target"}
}
