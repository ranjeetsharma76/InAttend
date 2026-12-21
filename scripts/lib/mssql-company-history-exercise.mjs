import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import express from 'express';
import {loadCompanyIntegrationHistory} from '../../server/modules/integrations/companyIntegrationHistoryService.js';
import {registerConnectionsRoutes} from '../../server/modules/integrations/connectionsRoutes.js';
import {registerDlqRoutes} from '../../server/modules/integrations/dlqRoutes.js';
import {readCompanyDlq} from '../../server/modules/integrations/companyDlqReadService.js';

export async function exerciseCompanyHistory({q,execute,fixture,data}){
 const {names}=fixture.intent,tenant=data.tenant,company=data.companies[1],other=data.companies[0],actor=data.users[2];
 const seedRun=async c=>{const id=randomUUID();await q('INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_checksum_sha256,audit_note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,c,tenant,'EMPLOYEES','LIVE','GENERIC',randomUUID(),'fixture',actor,data.now]);return id};
 let ownRun;for(let i=0;i<102;i++)ownRun=await seedRun(company);const otherRun=await seedRun(other);
 for(const [c,run] of [[company,ownRun],[other,otherRun]])await q('INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,raw_row_json,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),c,run,1,'UNMAPPED_SITE','=danger','{}',data.now]);
 for(const c of [company,other])await q('INSERT INTO sealed_export_runs(id,tenant_id,company_id,period_key,template_type,snapshot_version,checksum_sha256,delivered_transport,delivery_status,exported_by,exported_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),tenant,c,'2026-01','GENERIC_CA_MUSTER',1,'fixture','MANUAL_DOWNLOAD','READY',actor,data.now]);
 const pool=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 try{
  for(const table of ['integration_sync_runs','sealed_export_runs','integration_dlq'])assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${table}','OBJECT','SELECT') permitted`))[0].permitted),0);
  for(const [proc,cert,signer,table] of [['inattend_company_sync_history','inattend_sync_history_cert','inattend_sync_history_signer','integration_sync_runs'],['inattend_company_export_history','inattend_export_history_cert','inattend_export_history_signer','sealed_export_runs']]){
   assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${proc}','OBJECT','EXECUTE') permitted`))[0].permitted),0);
   const check=(await q(`SELECT c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties p WHERE p.class=1 AND p.major_id=OBJECT_ID(N'dbo.${proc}') AND p.thumbprint=c.thumbprint) signatures,(SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'${signer}') AND p.state IN ('G','W') AND NOT(p.class=1 AND p.major_id=OBJECT_ID(N'dbo.${table}') AND p.permission_name=N'SELECT')) extra,(SELECT COUNT(*) FROM sys.database_permissions p WHERE p.class=1 AND p.major_id=OBJECT_ID(N'dbo.${proc}') AND p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND p.state IN ('G','W')) public_grants FROM sys.certificates c WHERE c.name=N'${cert}'`))[0];
   assert.equal(check.pvt_key_encryption_type,'NA');assert.deepEqual([Number(check.signatures),Number(check.extra),Number(check.public_grants)],[1,0,0]);
  }
  for(const [proc,cert,signer,tables] of [['inattend_company_dlq_list','inattend_dlq_list_cert','inattend_dlq_list_signer',['integration_dlq','integration_sync_runs']],['inattend_company_dlq_export','inattend_dlq_export_cert','inattend_dlq_export_signer',['integration_dlq']]]){
   assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${proc}','OBJECT','EXECUTE') permitted`))[0].permitted),0);
   assert.equal(Number((await q(`SELECT COUNT(*) n FROM sys.database_permissions WHERE class=1 AND major_id=OBJECT_ID(N'dbo.${proc}') AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND state IN ('G','W')`))[0].n),0);
   const signature=(await q(`SELECT c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties p WHERE p.class=1 AND p.major_id=OBJECT_ID(N'dbo.${proc}') AND p.thumbprint=c.thumbprint) signatures FROM sys.certificates c WHERE c.name=N'${cert}'`))[0];
   assert.equal(signature.pvt_key_encryption_type,'NA');assert.equal(Number(signature.signatures),1);
   const grants=await q("SELECT OBJECT_NAME(major_id) name,permission_name FROM sys.database_permissions WHERE grantee_principal_id=DATABASE_PRINCIPAL_ID(?) AND state IN ('G','W')",[signer]);
   assert.deepEqual(grants.map(x=>`${x.name}:${x.permission_name}`).sort(),tables.map(x=>`${x}:SELECT`).sort());
  }
  await q(`GRANT EXECUTE ON dbo.inattend_company_sync_history TO [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_company_export_history TO [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_company_dlq_list TO [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_company_dlq_export TO [${names.bootstrap}]`);
  await execute(pool,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);
  const scoped=async fn=>{const tx=new mssql.Transaction(pool);await tx.begin();try{const result=await fn((sql,args)=>execute(tx,sql,args));await tx.commit();return result}catch(e){try{await tx.rollback()}catch{}throw e}};
  for(const proc of ['inattend_company_sync_history','inattend_company_export_history']){
   await assert.rejects(scoped(q=>q(`EXEC dbo.${proc} ?,?`,[tenant,other])),/scope required/i);
   await assert.rejects(scoped(q=>q(`EXEC dbo.${proc} ?,?`,[randomUUID(),company])),/scope required/i);
  }
  await assert.rejects(scoped(q=>q('EXEC dbo.inattend_company_dlq_list ?,?,?,?,?',[tenant,other,'ALL','',''])),/scope required/i);
  await assert.rejects(scoped(q=>q('EXEC dbo.inattend_company_dlq_export ?,?',[randomUUID(),company])),/scope required/i);
  const user={id:actor,tenant_id:tenant,company_id:company,companies:[company]};
  const db={provider:'mssql',schemaVersion:132,scopedTransaction:(_user,fn)=>scoped(fn)};
  const rows=await loadCompanyIntegrationHistory({db,user});assert.equal(rows.inbound.length,100);assert.equal(rows.outbound.length,1);
  assert.equal((await readCompanyDlq({db,user,status:'OPEN',syncRunId:ownRun})).length,1);
  assert.equal((await readCompanyDlq({db,user,status:'DISMISSED'})).length,0);
  assert.equal((await readCompanyDlq({db,user,exportRows:true})).length,1);
  const app=express(),auth=(req,_res,next)=>{req.user=user;req.moduleState={};next()},pass=(_req,_res,next)=>next();
  registerConnectionsRoutes(app,{db,auth,can:()=>pass,wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),audit:async()=>{}});
  registerDlqRoutes(app,{db,auth,can:()=>pass,wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),audit:async()=>{}});
  app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
  const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});
  try{
   const base=`http://127.0.0.1:${server.address().port}/api/integrations`;
   const response=await fetch(`${base}/runs`);assert.equal(response.status,200);const body=await response.json();assert.equal(body.inbound.length,100);assert.equal(body.outbound.length,1);
   const dlq=await fetch(`${base}/dlq?status=ALL`);assert.equal(dlq.status,200);assert.equal((await dlq.json()).items.length,1);
   const csv=await fetch(`${base}/dlq.csv`);assert.equal(csv.status,200);assert.match(await csv.text(),/'=danger/);
  }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
  return {directTableReadsDenied:true,companyAndTenantEnforced:true,historyBoundedTo100:true,scopedDlqAndSafeCsv:true,signersAndPublicGrantsVerified:true,httpWithSyntheticAuth:true};
 }finally{await pool.close()}
}
