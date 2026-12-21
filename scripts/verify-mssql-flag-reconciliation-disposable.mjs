// Full synthetic reconciliation: all mutations are confined to an owned disposable database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';
import {buildMssqlFkCutoverSql} from './generate-mssql-flags-cutover.mjs';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {backfillNetworkModuleFlags} from '../server/modules/flags/networkFlagBackfill.js';
import {rollbackNetworkFlags} from '../server/modules/flags/networkFlagCheckpoint.js';
import {setupCutoverCandidates,fixtureCheckpoint,testCutoverCandidate} from './lib/mssql-flag-cutover-candidate.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async({intent,observed,passwords})=>{
 await migrateP0Fixture({intent,observed,passwords,driver:mssql});
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const admin=sql=>runLocalP0Sqlcmd(`USE [${names.database}]; ${guard}\nSET QUOTED_IDENTIFIER ON; ${sql}`);
 const pool=new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:2}});
 try{
  await admin(`INSERT dbo.companies(id,name,created_at) VALUES(N'ca',N'A',N'2026-01-01T00:00:00Z'),(N'cb',N'B',N'2026-01-01T00:00:00Z');
   INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'ca',N'A',N'Active',N'2026-01-01T00:00:00Z'),(N'cb',N'B',N'Active',N'2026-01-01T00:00:00Z');
   INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'ca',N'ca',N'fixture',N'2026-01-01T00:00:00Z'),(N'cb',N'cb',N'fixture',N'2026-01-01T00:00:00Z');
   INSERT dbo.tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(N'fa',N'ca',NULL,N'MOD_A',1,1,1,N'2026-01-01T00:00:00.123456Z'),(N'fb',N'cb',NULL,N'MOD_B',1,1,1,N'2026-01-01T00:00:00.654321Z');
   GRANT EXECUTE ON dbo.inattend_fm_v2_backfill_copy TO [${names.bootstrap}];
   GRANT EXECUTE ON dbo.inattend_fm_v8_operator_rollback TO [${names.bootstrap}];`);
  await pool.connect();
  const db={provider:'mssql',transaction:async fn=>{
   const tx=new mssql.Transaction(pool);await tx.begin();
   try{const q=async(sql,args=[])=>{const req=new mssql.Request(tx);args.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset;};
    const value=await fn(q);await tx.commit();return value;
   }catch(error){try{await tx.rollback()}catch{}throw error;}
  }};
  const p=(await pool.request().query(`${guard} SELECT IS_ROLEMEMBER(N'db_owner') owner,HAS_PERMS_BY_NAME(N'dbo.inattend_company_tenants',N'OBJECT',N'SELECT') registry_read,HAS_PERMS_BY_NAME(N'dbo.tenant_module_flags',N'OBJECT',N'DELETE') can_delete,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') can_create`)).recordset[0];
  assert.deepEqual(p,{owner:0,registry_read:0,can_delete:0,can_create:0});
  await setupCutoverCandidates({admin,pool,guard,operator:names.bootstrap});
  await assert.rejects(pool.request().query(`${guard} ALTER TABLE dbo.tenant_module_flags ADD p0_probe INT`),e=>e.number===229||e.number===1088);
  await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v6_execute_rollback N'1',N'2',N'test'`),e=>e.number===229);
  await assert.rejects(backfillNetworkModuleFlags(db,{apply:true,reason:'fixture'}),/maintenance window/);
  const first=await backfillNetworkModuleFlags(db,{apply:true,reason:'fixture',maintenanceConfirmed:true});
  const retry=await backfillNetworkModuleFlags(db,{apply:true,reason:'fixture',maintenanceConfirmed:true});
  assert.equal(first.applied,2);assert.equal(retry.applied,0);
  const checkpoint=await fixtureCheckpoint(db);
  assert.equal(checkpoint.flags,2);assert.equal(checkpoint.companies,2);
  const generator=mode=>buildMssqlFkCutoverSql({mode}).replace(/^\s*GO\s*$/gim,'');
  const cutover=await testCutoverCandidate({admin,pool,db,guard,operator:names.bootstrap,checkpoint:checkpoint.checkpointId});
  await admin(`UPDATE dbo.tenant_module_flags_v2 SET is_enabled=0,row_version=2,updated_at=N'2026-01-02T00:00:00.123456Z' WHERE id=N'fa';`);
  const invalid=[randomUUID()+'x',randomUUID()+' ', '{'+randomUUID()+'}',randomUUID().slice(0,35),'not-a-uuid'];
  for(const id of invalid){
   await assert.rejects(db.transaction(q=>q('EXEC dbo.inattend_fm_v8_operator_rollback ?,?,?',[id,checkpoint.checkpointId,'fixture'])),e=>e.number===51300);
   await assert.rejects(db.transaction(q=>q('EXEC dbo.inattend_fm_v8_operator_rollback ?,?,?',[randomUUID(),id,'fixture'])),e=>e.number===51300);
  }
  await admin("CREATE CERTIFICATE p0_rollback_delegate_cert ENCRYPTION BY PASSWORD='P0-Delegate-Only-42!' WITH SUBJECT='fixture signature'; ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v6_operator_rollback BY CERTIFICATE p0_rollback_delegate_cert WITH PASSWORD='P0-Delegate-Only-42!'");
  try{await assert.rejects(db.transaction(q=>q('EXEC dbo.inattend_fm_v8_operator_rollback ?,?,?',[randomUUID(),checkpoint.checkpointId,'fixture'])),e=>e.number===51301)}
  finally{await admin('DROP SIGNATURE FROM OBJECT::dbo.inattend_fm_v6_operator_rollback BY CERTIFICATE p0_rollback_delegate_cert; DROP CERTIFICATE p0_rollback_delegate_cert')}
  const out=await db.transaction(q=>q('EXEC dbo.inattend_fm_v8_operator_rollback ?,?,?',[randomUUID(),checkpoint.checkpointId,'fixture']));
  assert.equal(out[0].flags_restored,1);
  await assert.rejects(db.transaction(q=>q('EXEC dbo.inattend_fm_v8_operator_rollback ?,?,?',[randomUUID(),checkpoint.checkpointId,'fixture'])),e=>e.number===51056);
  await assert.rejects(rollbackNetworkFlags(db,{actorId:'fixture',reason:'fixture',maintenanceConfirmed:true,checkpointId:checkpoint.checkpointId}),/disabled/);
  await admin(generator('rollback'));
  const state=await admin(`SET NOCOUNT ON; SELECT 'A='+CONVERT(VARCHAR(5),COUNT(*)) FROM dbo.tenant_module_flags WHERE id=N'fa' AND is_enabled=0 AND row_version=2; SELECT 'B='+CONVERT(VARCHAR(5),COUNT(*)) FROM dbo.tenant_module_flags WHERE id=N'fb' AND is_enabled=1 AND row_version=1 AND updated_at=N'2026-01-01T00:00:00.654321Z'; SELECT 'EVENTS='+CONVERT(VARCHAR(5),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE checkpoint_id=N'${checkpoint.checkpointId}' AND event_type=N'ROLLBACK' AND actor_id=N'${names.bootstrap}';`);
  assert.ok(state.includes('A=1')&&state.includes('B=1')&&state.includes('EVENTS=1'));
  return {restrictedOperator:true,backfilled:2,idempotentRetry:true,checkpointRows:2,fkForwardAndRollback:true,cutover,malformedRollbackIdsRejected:invalid.length*2,unexpectedRollbackDelegateSignatureRejected:true,restored:1,otherCompanyUnchanged:true,duplicateRejected:true,applicationRollbackGateClosed:true};
 }finally{await pool.close()}
}});
await unlink(intentPath);console.log(JSON.stringify(result));
