// Final guard only: a runner must execute this in the same physical connection
// and batch immediately before CREATE, after the full model, disk and file
// preflight. This function does not create any server resources.
import {assertFixtureNames} from './mssql-p0-harness.mjs';

export function buildP0CreationGuardSql(names,server,{allowIdleMasterSessions=false}={}){
 assertFixtureNames(names);
 if(typeof server!=='string'||!/^[-A-Za-z0-9_]+$/.test(server))throw new Error('Invalid fixture server.');
 const loginNames=[names.migration,names.bootstrap,names.runtime];
 return `IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR @@SERVICENAME<>N'MSSQLSERVER' OR DB_NAME()<>N'master' OR CONVERT(int,SERVERPROPERTY('ProductMajorVersion'))<>16 THROW 51000,'STOP_INSTANCE',1;
IF ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,'VIEW SERVER STATE'),0)<>1 OR ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,'CREATE ANY DATABASE'),0)<>1 OR ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,'ALTER ANY LOGIN'),0)<>1 THROW 51000,'STOP_PERMISSIONS',1;
IF DB_ID(N'${names.database}') IS NOT NULL THROW 51000,'STOP_DATABASE_COLLISION',1;
${loginNames.map(name=>`IF SUSER_ID(N'${name}') IS NOT NULL THROW 51000,'STOP_LOGIN_COLLISION',1;`).join('\n')}
${allowIdleMasterSessions?"IF (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE is_user_process=1 AND session_id<>@@SPID)>10 OR EXISTS (SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND session_id<>@@SPID AND ISNULL(DB_NAME(database_id),N'')<>N'master') THROW 51000,'STOP_OTHER_SESSIONS',1;":"IF (SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE is_user_process=1 AND session_id<>@@SPID)>1 THROW 51000,'STOP_OTHER_SESSIONS',1;"}
IF EXISTS (SELECT 1 FROM sys.dm_exec_requests r JOIN sys.dm_exec_sessions s ON s.session_id=r.session_id WHERE s.is_user_process=1 AND r.session_id<>@@SPID) THROW 51000,'STOP_OTHER_REQUESTS',1;
IF EXISTS (SELECT 1 FROM sys.dm_exec_requests WHERE command LIKE 'BACKUP%' OR command LIKE 'RESTORE%') THROW 51000,'STOP_BACKUP_RESTORE',1;`;
}
