// Evidence is read-only; one temporary unsafe grant is tested and revoked only in a marker-owned disposable fixture.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import mssql from 'mssql';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {collectCompanyDatabaseEvidence,evaluateNoRlsCompanyGoLive} from '../../server/mssql-company-go-live.js';
import {config} from './mssql-company-app-fixture.mjs';
import {fixtureDiscoveryManifest} from './mssql-company-fixture-discovery.mjs';
import {verifyExternalCompanyInventory} from '../../server/mssql-company-inventory-anchor.js';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {guardBatches} from '../../server/modules/attendance/crossEngineGuards.js';

export async function verifyCompanyGateFixture(fixtures,companies){
 const evidence=[];
 for(let i=0;i<fixtures.length;i++){
  const fixture=fixtures[i],pools=['migration','runtime','bootstrap'].map(k=>new mssql.ConnectionPool(config(fixture,k)));
  const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${fixture.intent.server}' OR DB_NAME()<>N'${fixture.intent.names.database}' OR DB_ID()<>${fixture.observed.databaseId} OR SUSER_SID(N'${fixture.intent.names.migration}')<>${fixture.intent.loginSids.migration} OR SUSER_SID(N'${fixture.intent.names.runtime}')<>${fixture.intent.loginSids.runtime} OR SUSER_SID(N'${fixture.intent.names.bootstrap}')<>${fixture.intent.loginSids.bootstrap} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${fixture.intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
  const serverOp=statement=>runLocalP0Sqlcmd(`USE [${fixture.intent.names.database}]; ${guard} USE [master]; ${statement}`);
  let viewGranted=false;
  try{
   await serverOp(`GRANT VIEW ANY DEFINITION TO [${fixture.intent.names.migration}]`);viewGranted=true;
   for(const pool of pools)await pool.connect();
   const q=pool=>async(sql,args=[])=>{const request=pool.request();args.forEach((v,n)=>request.input(`p${n}`,v));return (await request.query(translateSqlForProvider('mssql',sql))).recordset||[]};
   const expected={companyId:companies[i].companyId,server:fixture.intent.server,database:fixture.intent.names.database,databaseId:fixture.observed.databaseId,runtimeLogin:fixture.intent.names.runtime,bootstrapLogin:fixture.intent.names.bootstrap};
   const scopeDefinition=guardBatches('mssql',71).find(x=>/^CREATE FUNCTION dbo\.inattend_company_scope_authorized\(/i.test(x));
   if(!scopeDefinition)throw new Error('Fixture scope function definition is unavailable.');
   const scopeFunctionHash=createHash('sha256').update(Buffer.from(scopeDefinition,'utf16le')).digest('hex');
   const params={expected,adminQuery:q(pools[0]),runtimeQuery:q(pools[1]),bootstrapQuery:q(pools[2]),otherDatabases:fixtures.filter((_,n)=>n!==i).map(f=>f.intent.names.database),procedureManifest:fixtureDiscoveryManifest(),scopeFunctionHash};
   const result=await collectCompanyDatabaseEvidence(params);
   assert.equal(result.metadata,true);assert.equal(result.oneCompany,true);assert.equal(result.marker,true);assert.equal(result.schema,true);assert.equal(result.rlsAbsent,true);assert.equal(result.databaseOptionsSafe,true);
   assert.equal(result.runtime.identity,true);assert.equal(result.bootstrap.identity,true);assert.ok(result.tablesChecked>0);
   assert.equal(result.runtime.impersonation,true);assert.equal(result.bootstrap.impersonation,true);
   assert.equal(result.bootstrap.columnPermissions,true,`bootstrap column permissions: ${result.bootstrap.columnsChecked} checked`);
   assert.equal(result.bootstrap.discoveryProcedures,true,`bootstrap procedure permissions: ${result.bootstrap.proceduresChecked} checked`);
   assert.equal(result.bootstrap.discoveryDependencies,true,`bootstrap procedure dependencies: ${result.bootstrap.dependenciesChecked} checked`);
   assert.equal(result.bootstrap.scopeFunction,true,'company scope function must match pinned fixture definition');
   if(i===0){
    await q(pools[0])(`${guard} GRANT DELETE ON dbo.employees TO [${fixture.intent.names.runtime}]`);
    try{
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.runtime.tablePermissions,false,'runtime DELETE grant must block evidence');
    }finally{await q(pools[0])(`${guard} REVOKE DELETE ON dbo.employees FROM [${fixture.intent.names.runtime}]`)}
    await q(pools[0])(`${guard} GRANT SELECT (username) ON dbo.users TO [${fixture.intent.names.bootstrap}]`);
    try{
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.bootstrap.columnPermissions,false,'bootstrap column grant must be detected');
    }finally{await q(pools[0])(`${guard} REVOKE SELECT (username) ON dbo.users FROM [${fixture.intent.names.bootstrap}]`)}
    await q(pools[0])(`${guard} GRANT EXECUTE ON dbo.inattend_revoke_session TO [${fixture.intent.names.bootstrap}]`);
    try{
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.bootstrap.discoveryProcedures,false,'extra bootstrap procedure execute must be detected');
    }finally{await q(pools[0])(`${guard} REVOKE EXECUTE ON dbo.inattend_revoke_session FROM [${fixture.intent.names.bootstrap}]`)}
    await q(pools[0])(`${guard} GRANT ALTER ON dbo.inattend_company_discover_login TO [${fixture.intent.names.bootstrap}]`);
    try{
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.bootstrap.discoveryProcedures,false,'bootstrap procedure alteration must be detected');
    }finally{await q(pools[0])(`${guard} REVOKE ALTER ON dbo.inattend_company_discover_login FROM [${fixture.intent.names.bootstrap}]`)}
    const certPassword=`T${randomBytes(20).toString('hex')}!a9`;
    await q(pools[0])(`${guard} CREATE CERTIFICATE p0_extra_signature ENCRYPTION BY PASSWORD='${certPassword}' WITH SUBJECT='Disposable verification only'`);
    let signed=false;
    try{
     await q(pools[0])(`${guard} ADD SIGNATURE TO OBJECT::dbo.inattend_company_discover_login BY CERTIFICATE p0_extra_signature WITH PASSWORD='${certPassword}'`);signed=true;
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.bootstrap.discoveryProcedures,false,'unexpected module signature must be detected');
    }finally{
     if(signed)await q(pools[0])(`${guard} DROP SIGNATURE FROM OBJECT::dbo.inattend_company_discover_login BY CERTIFICATE p0_extra_signature`);
     await q(pools[0])(`${guard} DROP CERTIFICATE p0_extra_signature`);
    }
    await q(pools[0])(`${guard} GRANT IMPERSONATE ON USER::[${fixture.intent.names.runtime}] TO [${fixture.intent.names.bootstrap}]`);
    try{
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.bootstrap.impersonation,false,'bootstrap user impersonation must be detected');
    }finally{await q(pools[0])(`${guard} REVOKE IMPERSONATE ON USER::[${fixture.intent.names.runtime}] FROM [${fixture.intent.names.bootstrap}]`)}
    await serverOp(`GRANT IMPERSONATE ON LOGIN::[${fixture.intent.names.runtime}] TO [${fixture.intent.names.bootstrap}]`);
    try{
     const unsafe=await collectCompanyDatabaseEvidence(params);
     assert.equal(unsafe.bootstrap.impersonation,false,'bootstrap login impersonation must be detected');
    }finally{await serverOp(`REVOKE IMPERSONATE ON LOGIN::[${fixture.intent.names.runtime}] FROM [${fixture.intent.names.bootstrap}]`)}
   }
   evidence.push(result);
  }finally{try{for(const pool of pools)await pool.close()}finally{if(viewGranted)await serverOp(`REVOKE VIEW ANY DEFINITION FROM [${fixture.intent.names.migration}]`)}}
 }
 const installationId=randomUUID(),observed=evidence.map(e=>e.binding);
 const record={version:1,installationId,sequence:1,updatedAt:new Date().toISOString(),companies:observed};
 const inventoryAssessment=await verifyExternalCompanyInventory({adapter:{fetchVerifiedCompanyInventory:async()=>({authenticated:true,record})},installationId,observed});
 assert.equal(inventoryAssessment.ok,true,'synthetic external inventory adapter contract');
 const mismatch=await verifyExternalCompanyInventory({adapter:{fetchVerifiedCompanyInventory:async()=>({authenticated:true,record:{...record,companies:record.companies.slice(0,1)}})},installationId,observed});
 assert.equal(mismatch.ok,false,'missing company must fail inventory comparison');
 const gate=evaluateNoRlsCompanyGoLive(evidence,{inventoryAssessment});
 assert.equal(gate.ok,false);assert.equal(gate.checks.independentInventory,false);
 return {databasesChecked:evidence.length,tableCounts:evidence.map(e=>e.tablesChecked),runtime:evidence.map(e=>e.runtime),bootstrap:evidence.map(e=>e.bootstrap),unsafeDeleteGrantBlocked:true,unsafeBootstrapColumnBlocked:true,unsafeBootstrapExecuteBlocked:true,unsafeBootstrapAlterBlocked:true,unexpectedProcedureSignatureBlocked:true,userAndLoginImpersonationBlocked:true,syntheticInventoryAdapterMatched:true,inventoryMismatchBlocked:true,productionGateClosed:!gate.ok};
}
