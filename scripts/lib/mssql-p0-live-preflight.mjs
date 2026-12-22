// Read-only local metadata collector. Its output must be rechecked in the same
// SQL batch as creation; a successful earlier sample is not authorization.
import {win32} from 'node:path';
import {assertFixtureNames,assertP0Preflight} from './mssql-p0-harness.mjs';
import {buildP0CreationGuardSql} from './mssql-p0-create-guard.mjs';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {lstat,readFile,realpath,statfs} from 'node:fs/promises';
import {resolve} from 'node:path';

const sqlString=value=>`N'${value.replaceAll("'","''")}'`;
function parseOutput(output){
 const matches=String(output).split(/\r?\n/).filter(line=>line.startsWith('P0JSON:'));
 if(matches.length!==1)throw new Error('Incomplete fixture preflight metadata.');
 try{return JSON.parse(matches[0].slice(7))}catch{throw new Error('Invalid fixture preflight metadata.')}
}

export async function collectP0Preflight(names,{server,minFreeBytes,execute=runLocalP0Sqlcmd,scratch,allowIdleMasterSessions=false}){
 assertFixtureNames(names);
 const guard=buildP0CreationGuardSql(names,server,{allowIdleMasterSessions});
 let scratchInfo;
 if(scratch){
  const root=resolve('.inattend-p0-fixtures'),directory=win32.resolve(scratch.directory||''),sentinel=win32.resolve(scratch.sentinel||'');
  if(win32.dirname(directory).toLowerCase()!==root.toLowerCase()||!/^probe-[a-f0-9]{16}$/.test(win32.basename(directory))||sentinel.toLowerCase()!==win32.join(directory,'sentinel.txt').toLowerCase())throw new Error('Fixture scratch location is invalid.');
  const [dirStat,fileStat,actual,content,volume]=await Promise.all([lstat(directory),lstat(sentinel),realpath(directory),readFile(sentinel,'utf8'),statfs(directory,{bigint:true})]);
  if(!dirStat.isDirectory()||dirStat.isSymbolicLink()||!fileStat.isFile()||fileStat.isSymbolicLink()||actual.toLowerCase()!==directory.toLowerCase()||content!=='synthetic fixture visibility probe\n')throw new Error('Fixture scratch ownership or location is ambiguous.');
  const available=volume.bavail*volume.bsize;if(available>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('Fixture free-space value is invalid.');
  scratchInfo={directory,sentinel,freeBytes:Number(available),drive:win32.parse(directory).root};
 }
 const metaSql=`SET NOCOUNT ON;\n${guard}
SELECT 'P0JSON:'+(SELECT
 CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server,@@SERVICENAME service,DB_NAME() [database],CONVERT(int,SERVERPROPERTY('ProductMajorVersion')) majorVersion,
 ISNULL(HAS_PERMS_BY_NAME(N'model',N'DATABASE',N'VIEW SECURITY DEFINITION'),0) modelSecurity,
 ISNULL(HAS_PERMS_BY_NAME(N'model',N'DATABASE',N'VIEW DEFINITION'),0) modelDefinition,
 ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,'CREATE ANY DATABASE'),0) canCreateDatabase,ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,'ALTER ANY LOGIN'),0) canManageLogins,
 CASE WHEN CONVERT(int,SERVERPROPERTY('IsIntegratedSecurityOnly'))=0 THEN 1 ELSE 0 END sqlAuthenticationEnabled,
 (SELECT COUNT(*) FROM model.sys.objects WHERE is_ms_shipped=0 AND type IN ('U','V','P','TR','FN','IF','TF','SN')) customModelObjects,
 (SELECT COUNT(*) FROM model.sys.database_principals WHERE type IN ('S','U','G','E','X','R') AND name NOT IN ('dbo','guest','INFORMATION_SCHEMA','sys','public','db_owner','db_accessadmin','db_securityadmin','db_ddladmin','db_backupoperator','db_datareader','db_datawriter','db_denydatareader','db_denydatawriter')) customModelPrincipals,
 (SELECT COUNT(*) FROM model.sys.schemas WHERE name NOT IN ('dbo','guest','INFORMATION_SCHEMA','sys','db_owner','db_accessadmin','db_securityadmin','db_ddladmin','db_backupoperator','db_datareader','db_datawriter','db_denydatareader','db_denydatawriter')) customModelSchemas,
 (SELECT COUNT(*) FROM model.sys.database_permissions p LEFT JOIN model.sys.all_objects o ON p.class=1 AND p.major_id=o.object_id WHERE p.class=1 AND o.object_id IS NULL AND (p.major_id>=0 OR OBJECT_NAME(p.major_id,DB_ID(N'model')) IS NULL OR p.minor_id<>0 OR p.grantee_principal_id<>0 OR p.permission_name<>N'SELECT' OR p.state<>N'G')) unresolvedModelPermissions,
 (SELECT COUNT(*) FROM sys.databases WHERE name=N'${names.database}') databaseNameCollisions,
 (SELECT COUNT(*) FROM sys.server_principals WHERE name IN (N'${names.migration}',N'${names.bootstrap}',N'${names.runtime}')) loginNameCollisions,
 (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE is_user_process=1 AND session_id<>@@SPID) otherUserSessions,
 (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE is_user_process=1 AND session_id<>@@SPID AND ISNULL(DB_NAME(database_id),N'')<>N'master') otherNonMasterSessions,
 (SELECT COUNT(*) FROM sys.dm_exec_requests r JOIN sys.dm_exec_sessions s ON s.session_id=r.session_id WHERE s.is_user_process=1 AND r.session_id<>@@SPID) otherActiveUserRequests,
 (SELECT COUNT(*) FROM sys.dm_exec_requests WHERE command LIKE 'BACKUP%' OR command LIKE 'RESTORE%') backupRestoreRequests,
 (SELECT physical_name FROM sys.master_files WHERE database_id=DB_ID(N'model') AND file_id=1) dataKnown,
 (SELECT physical_name FROM sys.master_files WHERE database_id=DB_ID(N'model') AND file_id=2) logKnown,
 (SELECT MIN(vs.available_bytes) FROM sys.master_files mf CROSS APPLY sys.dm_os_volume_stats(mf.database_id,mf.file_id) vs WHERE mf.database_id=DB_ID(N'model') AND mf.file_id IN (1,2)) freeBytes
 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES);`;
 const m=parseOutput(await execute(metaSql));
 if(scratchInfo){m.dataKnown=scratchInfo.sentinel;m.logKnown=scratchInfo.sentinel;m.freeBytes=Math.min(m.freeBytes,scratchInfo.freeBytes);m.locationKind='scratch';m.scratchDrive=scratchInfo.drive}
 if(!m||typeof m.dataKnown!=='string'||typeof m.logKnown!=='string')throw new Error('Model database paths are unavailable.');
 const probe=async(knownPath,suffix)=>{
  const parentPath=win32.dirname(knownPath),candidatePath=win32.join(parentPath,names.database+suffix);
  const sql=`SET NOCOUNT ON;\n${guard}
DECLARE @known TABLE(file_exists int,is_directory int,parent_exists int);
DECLARE @candidate TABLE(file_exists int,is_directory int,parent_exists int);
INSERT @known EXEC master.dbo.xp_fileexist ${sqlString(knownPath)};
INSERT @candidate EXEC master.dbo.xp_fileexist ${sqlString(candidatePath)};
SELECT 'P0JSON:'+(SELECT (SELECT TOP 1 file_exists FROM @known) knownExists,(SELECT TOP 1 file_exists FROM @candidate) candidateExists,(SELECT TOP 1 parent_exists FROM @candidate) parentExists FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES);`;
  const p=parseOutput(await execute(sql));
  if(![0,1].includes(p.knownExists)||![0,1].includes(p.candidateExists)||![0,1].includes(p.parentExists))throw new Error('File probe is incomplete.');
  return {knownExists:p.knownExists===1,absentExists:p.candidateExists===1,parentExists:p.parentExists===1,knownPath,candidatePath,parentPath};
 };
 const facts={...m,metadataVisible:m.modelSecurity===1&&m.modelDefinition===1,canCreateDatabase:m.canCreateDatabase===1,canManageLogins:m.canManageLogins===1,sqlAuthenticationEnabled:m.sqlAuthenticationEnabled===1,dataFileProbe:await probe(m.dataKnown,'.mdf'),logFileProbe:await probe(m.logKnown,'_log.ldf')};
 assertP0Preflight(facts,{expectedServer:server,minFreeBytes,allowIdleMasterSessions});return facts;
}
