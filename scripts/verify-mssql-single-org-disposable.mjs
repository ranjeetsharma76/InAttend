// One marker-guarded disposable SQL Server database; never opens InAttend.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {inspectSingleOrganization,evaluateSingleOrganizationGate} from '../server/mssql-single-org-evidence.js';
import {assessSingleOrgStartup} from '../server/mssql-single-org-startup-evidence.js';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {exerciseFlagReconciliation} from './lib/mssql-single-org-flag-reconciliation-exercise.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async fixture=>{
 const {intent,observed,passwords}=fixture;
 await migrateP0Fixture({...fixture,driver:mssql});
 const pool=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.migration,password:passwords.migration,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const run=async(connection,sql,args=[])=>{
  const request=connection instanceof mssql.Transaction?new mssql.Request(connection):connection.request();
  args.forEach((v,i)=>request.input(`p${i}`,v));
  return (await request.query(`${guard}\nEXECUTE AS USER=N'dbo';\n${translateSqlForProvider('mssql',sql)};\nREVERT;`)).recordset||[];
 };
 const auditTransaction=async fn=>{
  const tx=new mssql.Transaction(pool);await tx.begin(mssql.ISOLATION_LEVEL.SERIALIZABLE);
  try{const value=await fn((sql,args)=>run(tx,sql,args));await tx.commit();return value}
  catch(error){try{await tx.rollback()}catch{}throw error}
 };
 const q=(sql,args=[])=>run(pool,sql,args);
 try{
  const organizationId=randomUUID(),companies=[randomUUID(),randomUUID()],now=new Date().toISOString();
  await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?),(?,?,?)',[companies[0],'Entity A',now,companies[1],'Entity B',now]);
  await q('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[organizationId,'Fixture organization','Active',now]);
  for(let i=0;i<2;i++){
   await q('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[companies[i],organizationId,'fixture',now]);
   await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),companies[i],`S${i}`,`Site ${i}`,'UTC','Active',now]);
  }
  const expected={organizationId,server,database:names.database,databaseId:observed.databaseId};
  const clean=await inspectSingleOrganization({auditTransaction,expected});
  assert.deepEqual(clean,{metadataVerified:true,schemaVerified:true,rlsAbsent:true,oneOrganization:true,validCompanies:true,validMemberships:true,companyCount:2});
  assert.equal(Number((await q('SELECT COUNT(*) AS n FROM sites'))[0].n),2);
  assert.equal(evaluateSingleOrganizationGate(clean).ok,false);
  const startup=await assessSingleOrgStartup({auditTransaction,expected,companyIds:companies});
  assert.equal(startup.checks.organizationEvidence,true);assert.equal(startup.checks.routingInventoryMatches,true);assert.equal(startup.ok,false);
  assert.equal((await assessSingleOrgStartup({auditTransaction,expected,companyIds:[companies[0]]})).checks.routingInventoryMatches,false);
  await q('DELETE FROM inattend_company_tenants WHERE company_id=?',[companies[1]]);
  assert.equal((await inspectSingleOrganization({auditTransaction,expected})).validMemberships,false);
  await q('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[companies[1],organizationId,'fixture',now]);
  const reconciliation=await exerciseFlagReconciliation({q,auditTransaction,organizationId,companies,now});
  await q('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[randomUUID(),'Unexpected organization','Active',now]);
  assert.equal((await inspectSingleOrganization({auditTransaction,expected})).oneOrganization,false);
  assert.equal((await inspectSingleOrganization({auditTransaction,expected:{...expected,databaseId:expected.databaseId+1}})).metadataVerified,false);
  return {databases:1,organizations:1,legalEntities:2,sites:2,rlsPolicies:0,deferred0068:true,missingMembershipDetected:true,extraOrganizationDetected:true,wrongDatabaseDetected:true,startupInventoryVerified:true,reconciliation,productionGateClosed:true};
 }finally{await pool.close()}
}});
await unlink(intentPath);console.log(JSON.stringify(result));
