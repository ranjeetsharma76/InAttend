// Local-only adapter for runP0Attempt. It never prints SQL or credentials.
import {stat} from 'node:fs/promises';
import {win32} from 'node:path';
import {validateP0Intent} from './mssql-p0-intent.mjs';
import {collectP0Preflight} from './mssql-p0-live-preflight.mjs';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {buildPartialP0Cleanup} from './mssql-p0-partial-cleanup.mjs';
import {assertFileProbe} from './mssql-p0-harness.mjs';

const lit=value=>`N'${value.replaceAll("'","''")}'`;
const parse=output=>{const rows=String(output).split(/\r?\n/).filter(line=>line.startsWith('P0JSON:'));if(rows.length!==1)throw new Error('Fixture metadata is incomplete.');try{return JSON.parse(rows[0].slice(7))}catch{throw new Error('Fixture metadata is invalid.')}};
const serverGuard=server=>`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>${lit(server)} OR @@SERVICENAME<>N'MSSQLSERVER' OR DB_NAME()<>N'master' OR ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,N'VIEW ANY DEFINITION'),0)<>1 THROW 51000,'Fixture metadata unavailable',1;`;

async function checkedProbe(candidatePath,knownPath,statPath){
 const parentPath=win32.dirname(knownPath),known=await statPath(knownPath),parent=await statPath(parentPath);
 if(!known.isFile()||!parent.isDirectory())throw new Error('Fixture file visibility cannot be calibrated.');
 let absentExists;try{await statPath(candidatePath);absentExists=true}catch(error){if(error.code!=='ENOENT')throw new Error('Fixture file absence cannot be verified.');absentExists=false}
 return {candidatePath,knownPath,parentPath,knownExists:true,absentExists,parentExists:true};
}

export function createLocalP0Adapter({execute=runLocalP0Sqlcmd,statPath=stat,collect=collectP0Preflight,scratch}={}){
 let preflight;
 return {
  async preflight(names,options){
   const facts=await collect(names,{...options,execute,scratch});
   for(const probe of [facts.dataFileProbe,facts.logFileProbe])assertFileProbe(await checkedProbe(probe.candidatePath,probe.knownPath,statPath));
   preflight=facts;return facts;
  },
  async create(batch){await execute(batch)},
  async observe(intent){
   validateP0Intent(intent);const {database,migration,bootstrap,runtime}=intent.names;
   const inner=`SELECT 'P0JSON:'+(SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server,DB_NAME() [database],DB_ID() databaseId,CONVERT(varchar(23),(SELECT create_date FROM sys.databases WHERE database_id=DB_ID()),126) createdAt,CONVERT(nvarchar(128),(SELECT value FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_owner')) owner,CONVERT(nvarchar(128),(SELECT value FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_run_id')) runId,CONVERT(nvarchar(128),(SELECT value FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker')) marker,(SELECT physical_name FROM sys.master_files WHERE database_id=DB_ID() AND type=0) dataFile,(SELECT physical_name FROM sys.master_files WHERE database_id=DB_ID() AND type=1) logFile,CONVERT(varchar(100),SUSER_SID(N'${migration}'),1) migrationSid,CONVERT(varchar(100),SUSER_SID(N'${bootstrap}'),1) bootstrapSid,CONVERT(varchar(100),SUSER_SID(N'${runtime}'),1) runtimeSid FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES);`;
   const sql=`SET NOCOUNT ON; ${serverGuard(intent.server)} IF DB_ID(N'${database}') IS NULL SELECT 'P0JSON:null'; ELSE EXEC [${database}].sys.sp_executesql ${lit(inner)};`;
   const row=parse(await execute(sql));if(row===null)return null;
   return {metadataVisible:true,server:row.server,database:row.database,databaseId:row.databaseId,createdAt:row.createdAt,owner:row.owner,runId:row.runId,marker:row.marker,files:[row.dataFile,row.logFile],loginSids:{migration:row.migrationSid,bootstrap:row.bootstrapSid,runtime:row.runtimeSid}};
  },
  async cleanup({intent,observed}){
   const plan=buildPartialP0Cleanup(intent,observed);
   const p=plan?.params;if(!p||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(p.createdAt)||typeof p.dataFile!=='string'||typeof p.logFile!=='string')throw new Error('Invalid cleanup parameters.');
   await execute(`DECLARE @p0_created_at datetime2(3)=${lit(p.createdAt)},@p0_data_file nvarchar(4000)=${lit(p.dataFile)},@p0_log_file nvarchar(4000)=${lit(p.logFile)};\n${plan.sql}`);
  },
  async verifyCleanup(intent){
   validateP0Intent(intent);if(!preflight)throw new Error('Fixture preflight evidence is unavailable.');
   const {database,migration,bootstrap,runtime}=intent.names;
   const sql=`SET NOCOUNT ON; ${serverGuard(intent.server)} SELECT 'P0JSON:'+(SELECT (SELECT COUNT(*) FROM sys.databases WHERE name=N'${database}') databases,(SELECT COUNT(*) FROM sys.server_principals WHERE name IN (N'${migration}',N'${bootstrap}',N'${runtime}')) logins,(SELECT COUNT(*) FROM sys.master_files WHERE physical_name IN (${lit(intent.files[0])},${lit(intent.files[1])})) registeredFiles FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);`;
   const counts=parse(await execute(sql));
   return {server:intent.server,metadataVisible:true,...counts,dataFileProbe:await checkedProbe(intent.files[0],preflight.dataFileProbe.knownPath,statPath),logFileProbe:await checkedProbe(intent.files[1],preflight.logFileProbe.knownPath,statPath)};
  },
 };
}
