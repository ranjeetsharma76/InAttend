// SQL construction only. The caller must execute on a verified local control
// connection, bind @p0_created_at and the two file parameters from the receipt,
// and independently verify post-drop catalog and filesystem state.
import {assertFixtureNames} from './mssql-p0-harness.mjs';

export function buildGuardedTeardownSql({names,server,databaseId,marker,loginSids,allowMissingLogins=false}){
 assertFixtureNames(names);
 if(typeof server!=='string'||!/^[-A-Za-z0-9_]+$/.test(server)||!Number.isSafeInteger(databaseId)||databaseId<=4)throw new Error('Invalid fixture server or database ID.');
 if(typeof marker!=='string'||!/^[a-f0-9]{48}$/.test(marker))throw new Error('Invalid fixture marker.');
 if(typeof allowMissingLogins!=='boolean')throw new Error('Invalid partial cleanup mode.');
 const runId=names.database.slice('inattend_p0_'.length);
 const logins=['migration','bootstrap','runtime'].map(key=>{
  const sid=loginSids?.[key];
  if(typeof sid!=='string'||!/^0x(?:[0-9a-f]{2})+$/i.test(sid))throw new Error(`Invalid ${key} login SID.`);
  return {name:names[key],sid};
 });
 if(new Set(logins.map(x=>x.sid.toLowerCase())).size!==3)throw new Error('Fixture login SIDs must be distinct.');
 const db=names.database;
 return `SET NOCOUNT ON;
IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR @@SERVICENAME<>N'MSSQLSERVER' OR DB_NAME()<>N'master' THROW 51000,'Fixture server mismatch',1;
IF ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,N'VIEW ANY DEFINITION'),0)<>1 OR ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,N'ALTER ANY LOGIN'),0)<>1 THROW 51000,'Fixture metadata visibility mismatch',1;
IF DB_ID(N'${db}')<>${databaseId} OR DB_ID(N'${db}') IS NULL THROW 51000,'Fixture database identity mismatch',1;
IF @p0_created_at IS NULL OR NOT EXISTS (SELECT 1 FROM sys.databases WHERE database_id=${databaseId} AND CONVERT(datetime2(3),create_date)=@p0_created_at) THROW 51000,'Fixture creation time mismatch',1;
IF NOT EXISTS (SELECT 1 FROM [${db}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_owner' AND CONVERT(nvarchar(128),value)=N'mssql-p0-harness') THROW 51000,'Fixture owner mismatch',1;
IF NOT EXISTS (SELECT 1 FROM [${db}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_run_id' AND CONVERT(nvarchar(128),value)=N'${runId}') THROW 51000,'Fixture run identity mismatch',1;
IF NOT EXISTS (SELECT 1 FROM [${db}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'Fixture marker mismatch',1;
IF @p0_data_file IS NULL OR @p0_log_file IS NULL OR @p0_data_file=@p0_log_file OR (SELECT COUNT(*) FROM sys.master_files WHERE database_id=${databaseId})<>2 OR NOT EXISTS (SELECT 1 FROM sys.master_files WHERE database_id=${databaseId} AND type=0 AND physical_name=@p0_data_file) OR NOT EXISTS (SELECT 1 FROM sys.master_files WHERE database_id=${databaseId} AND type=1 AND physical_name=@p0_log_file) THROW 51000,'Fixture file identity mismatch',1;
${logins.map(x=>allowMissingLogins?`IF SUSER_SID(N'${x.name}') IS NOT NULL AND SUSER_SID(N'${x.name}')<>${x.sid} THROW 51000,'Fixture login identity mismatch',1;`:`IF SUSER_SID(N'${x.name}') IS NULL OR SUSER_SID(N'${x.name}')<>${x.sid} THROW 51000,'Fixture login identity mismatch',1;`).join('\n')}
ALTER DATABASE [${db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
DROP DATABASE [${db}];
${logins.map(x=>allowMissingLogins?`IF SUSER_SID(N'${x.name}') IS NOT NULL DROP LOGIN [${x.name}];`:`DROP LOGIN [${x.name}];`).join('\n')}`;
}
