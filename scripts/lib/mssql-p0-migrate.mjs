// Migrate only a marker-verified disposable fixture, never a configured app DB.
import {baselineStatements,migrations} from '../../server/database.js';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {assertPartialP0Identity} from './mssql-p0-intent.mjs';
import {inspectMssqlSchemaHealth} from '../verify-mssql-schema-health.mjs';

export async function migrateP0Fixture({intent,observed,passwords,driver,baseline=baselineStatements,steps=migrations,inspect=inspectMssqlSchemaHealth}){
 assertPartialP0Identity(intent,observed);
 if(!driver?.ConnectionPool||!driver?.Transaction||!driver?.Request||typeof passwords?.migration!=='string'||!/^T[a-f0-9]{40}!a9$/.test(passwords.migration))throw new Error('Invalid fixture migration connection.');
 if(!Array.isArray(baseline)||!Array.isArray(steps)||steps.some(x=>x.version===68)||Math.max(...steps.map(x=>x.version))!==142)throw new Error('Fixture migration set is invalid or includes deferred 0068.');
 const pool=new driver.ConnectionPool({server:'127.0.0.1',database:intent.names.database,user:intent.names.migration,password:passwords.migration,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}});
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
 const transaction=async fn=>{
  const tx=new driver.Transaction(pool);await tx.begin();
  try{
   await new driver.Request(tx).query(guard);
   const q=async(text,args=[])=>{const request=new driver.Request(tx);args.forEach((value,index)=>request.input(`p${index}`,value===undefined?null:value));const result=await request.query(translateSqlForProvider('mssql',text));return result.recordset||[]};
   const result=await fn(q);await tx.commit();return result;
  }catch(error){try{await tx.rollback()}catch{}throw error}
 };
 try{
  await pool.connect();
  for(const statement of baseline)await transaction(q=>q(statement));
  await transaction(q=>q('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL, applied_at VARCHAR(40) NOT NULL)'));
  const applied=new Set((await transaction(q=>q('SELECT version FROM schema_migrations'))).map(row=>Number(row.version)));
  for(const step of steps){
   if(applied.has(step.version))continue;
   await transaction(async q=>{for(const statement of step.statements)await q(statement);if(step.run)await step.run(q,'mssql');await q('INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)',[step.version,step.name,new Date().toISOString()])});
  }
  const health=await inspect((text,args=[])=>transaction(q=>q(text,args)));
  if(!health.ok||health.checks?.length!==45)throw new Error('Fixture schema health verification did not pass all 45 checks.');
  return {schemaVersion:142,schemaHealthChecks:45};
 }finally{await pool.close()}
}
