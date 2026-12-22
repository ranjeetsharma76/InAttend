// Batch construction only. Do not execute without a caller that has verified
// capacity, model isolation and cleanup ownership, including partial failures.
import {win32} from 'node:path';
import {assertFixtureNames,assertP0Preflight} from './mssql-p0-harness.mjs';
import {buildP0CreationGuardSql} from './mssql-p0-create-guard.mjs';

const sqlString=value=>`N'${value.replaceAll("'","''")}'`;
export function buildP0ProvisionSql({names,server,facts,minFreeBytes,marker,passwords,loginSids,allowIdleMasterSessions=false}){
 assertFixtureNames(names);assertP0Preflight(facts,{expectedServer:server,minFreeBytes,allowIdleMasterSessions});
 if(minFreeBytes<192*1024*1024)throw new Error('Fixture capacity threshold must cover the configured maximum file sizes.');
 if(typeof marker!=='string'||!/^[a-f0-9]{48}$/.test(marker))throw new Error('Invalid fixture marker.');
 const paths=[facts.dataFileProbe,facts.logFileProbe];
 for(const [i,probe] of paths.entries()){
  const suffix=i===0?`${names.database}.mdf`:`${names.database}_log.ldf`;
  if(win32.basename(probe.candidatePath).toLowerCase()!==suffix.toLowerCase())throw new Error('Fixture file name mismatch.');
 }
 const pass=['migration','bootstrap','runtime'].map(key=>passwords?.[key]);
 if(pass.some(v=>typeof v!=='string'||!/^T[a-f0-9]{40}!a9$/.test(v))||new Set(pass).size!==3)throw new Error('Invalid fixture credentials.');
 const sids=['migration','bootstrap','runtime'].map(key=>loginSids?.[key]);
 if(sids.some(v=>typeof v!=='string'||!/^0x[0-9a-f]{32}$/i.test(v))||new Set(sids.map(v=>v.toLowerCase())).size!==3)throw new Error('Invalid fixture login SIDs.');
 const [data,log]=paths,db=names.database,runId=db.slice('inattend_p0_'.length);
 const dataPath=sqlString(data.candidatePath),logPath=sqlString(log.candidatePath);
 let volumeGuard;
 if(facts.locationKind==='scratch'){
  if(data.knownPath!==log.knownPath||win32.basename(data.knownPath)!=='sentinel.txt'||typeof facts.scratchDrive!=='string'||! /^[A-Za-z]:\\$/.test(facts.scratchDrive)||win32.parse(data.candidatePath).root.toLowerCase()!==facts.scratchDrive.toLowerCase()||win32.parse(log.candidatePath).root.toLowerCase()!==facts.scratchDrive.toLowerCase())throw new Error('Scratch volume evidence is invalid.');
  volumeGuard=`IF ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,N'VIEW SERVER PERFORMANCE STATE'),0)<>1 OR NOT EXISTS (SELECT 1 FROM sys.dm_os_enumerate_fixed_drives WHERE fixed_drive_path=${sqlString(facts.scratchDrive)} AND free_space_in_bytes>=${minFreeBytes}) THROW 51000,'STOP_CAPACITY',1;`;
 }else{
  volumeGuard=`IF NOT EXISTS (SELECT 1 FROM sys.master_files WHERE database_id=DB_ID(N'model') AND type=0 AND physical_name=${sqlString(data.knownPath)}) OR NOT EXISTS (SELECT 1 FROM sys.master_files WHERE database_id=DB_ID(N'model') AND type=1 AND physical_name=${sqlString(log.knownPath)}) THROW 51000,'STOP_MODEL_FILE_IDENTITY',1;
IF (SELECT COUNT(*) FROM sys.master_files mf CROSS APPLY sys.dm_os_volume_stats(mf.database_id,mf.file_id) vs WHERE mf.database_id=DB_ID(N'model') AND ((mf.type=0 AND mf.physical_name=${sqlString(data.knownPath)}) OR (mf.type=1 AND mf.physical_name=${sqlString(log.knownPath)})) AND vs.available_bytes>=${minFreeBytes})<>2 THROW 51000,'STOP_CAPACITY',1;`;
 }
 const create=`CREATE DATABASE [${db}] ON PRIMARY (NAME=N'${db}_data',FILENAME=${dataPath},SIZE=16MB,MAXSIZE=128MB,FILEGROWTH=8MB) LOG ON (NAME=N'${db}_log',FILENAME=${logPath},SIZE=8MB,MAXSIZE=64MB,FILEGROWTH=8MB)`;
 const loginKeys=['migration','bootstrap','runtime'];
 return `${buildP0CreationGuardSql(names,server,{allowIdleMasterSessions})}
IF ISNULL(HAS_PERMS_BY_NAME(N'model',N'DATABASE',N'VIEW SECURITY DEFINITION'),0)<>1 OR ISNULL(HAS_PERMS_BY_NAME(N'model',N'DATABASE',N'VIEW DEFINITION'),0)<>1 THROW 51000,'STOP_MODEL_VISIBILITY',1;
IF CONVERT(int,SERVERPROPERTY('IsIntegratedSecurityOnly'))<>0 THROW 51000,'STOP_SQL_AUTH',1;
IF EXISTS (SELECT 1 FROM model.sys.objects WHERE is_ms_shipped=0 AND type IN ('U','V','P','TR','FN','IF','TF','SN')) THROW 51000,'STOP_MODEL_OBJECTS',1;
IF EXISTS (SELECT 1 FROM model.sys.database_principals WHERE type IN ('S','U','G','E','X','R') AND name NOT IN ('dbo','guest','INFORMATION_SCHEMA','sys','public','db_owner','db_accessadmin','db_securityadmin','db_ddladmin','db_backupoperator','db_datareader','db_datawriter','db_denydatareader','db_denydatawriter')) THROW 51000,'STOP_MODEL_PRINCIPALS',1;
IF EXISTS (SELECT 1 FROM model.sys.schemas WHERE name NOT IN ('dbo','guest','INFORMATION_SCHEMA','sys','db_owner','db_accessadmin','db_securityadmin','db_ddladmin','db_backupoperator','db_datareader','db_datawriter','db_denydatareader','db_denydatawriter')) THROW 51000,'STOP_MODEL_SCHEMAS',1;
IF EXISTS (SELECT 1 FROM model.sys.database_permissions p LEFT JOIN model.sys.all_objects o ON p.class=1 AND p.major_id=o.object_id WHERE p.class=1 AND o.object_id IS NULL AND (p.major_id>=0 OR OBJECT_NAME(p.major_id,DB_ID(N'model')) IS NULL OR p.minor_id<>0 OR p.grantee_principal_id<>0 OR p.permission_name<>N'SELECT' OR p.state<>N'G')) THROW 51000,'STOP_MODEL_PERMISSIONS',1;
${volumeGuard}
DECLARE @p0_probe TABLE (file_exists int,is_directory int,parent_exists int);
INSERT @p0_probe EXEC master.dbo.xp_fileexist ${sqlString(data.knownPath)};
IF NOT EXISTS (SELECT 1 FROM @p0_probe WHERE file_exists=1 AND parent_exists=1) THROW 51000,'STOP_DATA_VISIBILITY',1;
DELETE FROM @p0_probe;
INSERT @p0_probe EXEC master.dbo.xp_fileexist ${sqlString(log.knownPath)};
IF NOT EXISTS (SELECT 1 FROM @p0_probe WHERE file_exists=1 AND parent_exists=1) THROW 51000,'STOP_LOG_VISIBILITY',1;
DELETE FROM @p0_probe;
INSERT @p0_probe EXEC master.dbo.xp_fileexist ${dataPath};
IF NOT EXISTS (SELECT 1 FROM @p0_probe WHERE file_exists=0 AND parent_exists=1) THROW 51000,'STOP_DATA_FILE',1;
DELETE FROM @p0_probe;
INSERT @p0_probe EXEC master.dbo.xp_fileexist ${logPath};
IF NOT EXISTS (SELECT 1 FROM @p0_probe WHERE file_exists=0 AND parent_exists=1) THROW 51000,'STOP_LOG_FILE',1;
EXEC(${sqlString(create)});
EXEC [${db}].sys.sp_addextendedproperty @name=N'inattend_p0_owner',@value=N'mssql-p0-harness';
EXEC [${db}].sys.sp_addextendedproperty @name=N'inattend_p0_run_id',@value=N'${runId}';
EXEC [${db}].sys.sp_addextendedproperty @name=N'inattend_p0_marker',@value=N'${marker}';
${loginKeys.map((key,i)=>`CREATE LOGIN [${names[key]}] WITH PASSWORD=${sqlString(pass[i])},SID=${sids[i]},CHECK_POLICY=ON;`).join('\n')}
${loginKeys.map(key=>`EXEC [${db}].sys.sp_executesql N'CREATE USER [${names[key]}] FOR LOGIN [${names[key]}]';`).join('\n')}
EXEC [${db}].sys.sp_executesql N'ALTER ROLE db_owner ADD MEMBER [${names.migration}]';`;
}
