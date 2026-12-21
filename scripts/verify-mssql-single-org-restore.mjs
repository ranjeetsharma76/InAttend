// Destructive restore is confined to a newly created, marker-verified P0 database.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {lstat,readdir,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const pattern=new RegExp(`^${names.database}_inattend_managed_[0-9]{8}_[0-9]{6}_[a-f0-9]{32}\\.bak$`);
const files=async()=>(await readdir(directory)).filter(x=>pattern.test(x));
const literal=x=>`N'${x.replaceAll("'","''")}'`;
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async fixture=>{
 await migrateP0Fixture({...fixture,driver:mssql});
 const {intent,observed,passwords}=fixture;
 const config={server:'127.0.0.1',database:names.database,user:names.migration,password:passwords.migration,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}};
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>${literal(server)} OR DB_NAME()<>${literal(names.database)} OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=${literal(intent.marker)}) THROW 51000,'Fixture identity mismatch',1;`;
 const use=async sql=>{const pool=await new mssql.ConnectionPool(config).connect();try{return (await pool.request().query(`${guard}\n${sql}`)).recordset||[]}finally{await pool.close()}};
 if((await files()).length)throw new Error('Disposable backup path collision.');
 let backup;
 try{
  await use("CREATE TABLE dbo.p0_restore_sentinel(id int NOT NULL PRIMARY KEY,value varchar(30) NOT NULL); INSERT dbo.p0_restore_sentinel VALUES(1,'before-backup');");
  const run=spawnSync('powershell',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/mssql/backup-database.ps1','-Server',server,'-Database',names.database,'-BackupDir',directory],{encoding:'utf8',windowsHide:true,timeout:120000});
  if(run.status!==0||!String(run.stdout).includes('Backup completed and verified.'))throw new Error('Disposable backup failed or VERIFYONLY was not confirmed.');
  const found=await files();assert.equal(found.length,1);backup=resolve(directory,found[0]);
  const stat=await lstat(backup);if(backup!==join(directory,found[0])||!stat.isFile()||stat.isSymbolicLink())throw new Error('Ambiguous backup ownership.');
  await use("UPDATE dbo.p0_restore_sentinel SET value='after-backup' WHERE id=1");
  assert.equal((await use('SELECT value FROM dbo.p0_restore_sentinel WHERE id=1'))[0].value,'after-backup');
  // Check exact server, DB id, both original paths, marker, creation time, login SIDs,
  // and absence of connections in the same master batch immediately before restore.
  const [dataFile,logFile]=intent.files;
  await runLocalP0Sqlcmd(`SET NOCOUNT ON;
IF DB_NAME()<>N'master' OR CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>${literal(server)} OR DB_ID(${literal(names.database)})<>${observed.databaseId} THROW 51000,'STOP_IDENTITY',1;
IF NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=${observed.databaseId} AND CONVERT(varchar(23),create_date,126)=${literal(observed.createdAt)}) THROW 51000,'STOP_CREATION_TIME',1;
IF NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=${literal(intent.marker)}) THROW 51000,'STOP_MARKER',1;
IF NOT EXISTS(SELECT 1 FROM sys.master_files WHERE database_id=${observed.databaseId} AND type=0 AND physical_name=${literal(dataFile)}) OR NOT EXISTS(SELECT 1 FROM sys.master_files WHERE database_id=${observed.databaseId} AND type=1 AND physical_name=${literal(logFile)}) THROW 51000,'STOP_FILES',1;
IF SUSER_SID(${literal(names.migration)})<>${intent.loginSids.migration} OR SUSER_SID(${literal(names.runtime)})<>${intent.loginSids.runtime} OR SUSER_SID(${literal(names.bootstrap)})<>${intent.loginSids.bootstrap} THROW 51000,'STOP_LOGINS',1;
IF EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND database_id=${observed.databaseId}) THROW 51000,'STOP_CONNECTIONS',1;
RESTORE DATABASE [${names.database}] FROM DISK=${literal(backup)} WITH REPLACE,RECOVERY,CHECKSUM;`);
  assert.equal((await use('SELECT value FROM dbo.p0_restore_sentinel WHERE id=1'))[0].value,'before-backup');
  assert.equal(Number((await use('SELECT COUNT(*) n FROM dbo.schema_migrations WHERE version=68'))[0].n),0);
  await use('DBCC CHECKDB WITH PHYSICAL_ONLY, NO_INFOMSGS');
  return {backupVerifyOnly:true,fullRestore:true,restoredPriorData:true,checkdbPhysicalOnly:true,deferred0068:true};
 }finally{
  if(backup){const stat=await lstat(backup);if(!stat.isFile()||stat.isSymbolicLink()||!pattern.test(backup.slice(directory.length+1)))throw new Error('Backup ownership changed; cleanup stopped.');await unlink(backup)}
 }
}});
await unlink(intentPath);console.log(JSON.stringify(result));
