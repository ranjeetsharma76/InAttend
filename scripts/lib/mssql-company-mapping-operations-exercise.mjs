import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import express from 'express';
import {registerCodeMappingsRoutes} from '../../server/modules/integrations/codeMappingsRoutes.js';
import {loadExternalCodeLookup,resolveInternalCode} from '../../server/modules/integrations/codeMappingsHelper.js';

// A fresh, marker-guarded database and synthetic application identity only.
export async function exerciseCompanyMappingOperations({q,execute,fixture,data}){
 const {names}=fixture.intent,tenant=data.tenant,company=data.companies[1],other=data.companies[0],actor=data.users[2];
 const shared=randomUUID(),foreign=randomUUID(),prefix=`ops-${randomUUID()}`;
 for(const [id,c,suffix] of [[shared,null,'shared'],[foreign,other,'foreign']])await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,tenant,c,'GENERIC','SITE',`${prefix}-${suffix}`,suffix,data.now]);
 for(const [c,employee,suffix] of [[company,data.employees[2],'own'],[other,data.employees[0],'foreign']]){
  const run=randomUUID();
  await q('UPDATE employees SET cost_center_code=?,external_source=? WHERE id=?',[`${prefix}-cc-${suffix}`,'GENERIC',employee]);
  await q('INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_checksum_sha256,audit_note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[run,c,tenant,'EMPLOYEES','LIVE','GENERIC',randomUUID(),'fixture',actor,data.now]);
  await q('INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,raw_row_json,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),c,run,1,'UNMAPPED_SITE',`Unknown "${prefix}-missing-${suffix}"`,'{}',data.now]);
 }
 const pool=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 try{
  for(const perm of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.external_code_mappings','OBJECT','${perm}') permitted`))[0].permitted),0);
  for(const proc of ['inattend_company_mapping_active','inattend_company_mapping_write','inattend_company_unmapped_candidates']){
   assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${proc}','OBJECT','EXECUTE') permitted`))[0].permitted),0);
   assert.equal(Number((await q(`SELECT COUNT(*) n FROM sys.database_permissions WHERE class=1 AND major_id=OBJECT_ID(N'dbo.${proc}') AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND state IN ('G','W')`))[0].n),0);
  }
  const certs=await q("SELECT c.name,c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties p WHERE p.class=1 AND p.thumbprint=c.thumbprint) signatures FROM sys.certificates c WHERE c.name IN (N'inattend_mapping_ops_cert',N'inattend_mapping_active_cert',N'inattend_unmapped_cert')");
  assert.equal(certs.length,3);for(const cert of certs){assert.equal(cert.pvt_key_encryption_type,'NA');assert.equal(Number(cert.signatures),1)}
  for(const [signer,expected] of [
   ['inattend_mapping_ops_signer',['external_code_mappings:SELECT','external_code_mappings:INSERT','external_code_mappings:UPDATE','audit_events:INSERT']],
   ['inattend_mapping_active_signer',['external_code_mappings:SELECT']],
   ['inattend_unmapped_signer',['integration_dlq:SELECT','integration_sync_runs:SELECT','employees:SELECT']]
  ]){
   const grants=await q("SELECT OBJECT_NAME(p.major_id) name,p.permission_name FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(?) AND p.state IN ('G','W')",[signer]);
   assert.deepEqual(grants.map(x=>`${x.name}:${x.permission_name}`).sort(),expected.sort());
   assert.equal(Number((await q('SELECT COUNT(*) n FROM sys.database_role_members WHERE member_principal_id=DATABASE_PRINCIPAL_ID(?)',[signer]))[0].n),0);
  }
  await q(`GRANT EXECUTE ON dbo.inattend_company_mapping_active TO [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_company_mapping_write TO [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_company_unmapped_candidates TO [${names.bootstrap}]; REVOKE SELECT ON dbo.employees FROM [${names.bootstrap}]`);
  for(const table of ['employees','integration_dlq','integration_sync_runs'])assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${table}','OBJECT','SELECT') permitted`))[0].permitted),0);
  await execute(pool,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);
  await assert.rejects(execute(pool,'EXEC dbo.inattend_company_unmapped_candidates ?,?',[tenant,company]),/explicit transaction/i);
  const scoped=async fn=>{const tx=new mssql.Transaction(pool);await tx.begin();try{const result=await fn((sql,args)=>execute(tx,sql,args));await tx.commit();return result}catch(e){try{await tx.rollback()}catch{}throw e}};
  const db={provider:'mssql',schemaVersion:129,scopedTransaction:(_identity,fn)=>scoped(fn)};
  const user={id:actor,tenant_id:tenant,company_id:company,companies:[company]};
  const lookup=await scoped(q=>loadExternalCodeLookup(q,tenant,company,db));
  assert.equal(resolveInternalCode(lookup,'GENERIC','SITE',`${prefix}-shared`),'shared');
  assert.equal(resolveInternalCode(lookup,'GENERIC','SITE',`${prefix}-foreign`),null);
  await assert.rejects(scoped(q=>q('EXEC dbo.inattend_company_mapping_active ?,?',[tenant,other])),/scope required/i);
  await assert.rejects(scoped(q=>q('EXEC dbo.inattend_company_unmapped_candidates ?,?',[tenant,other])),/scope required/i);
  const candidates=await scoped(q=>q('EXEC dbo.inattend_company_unmapped_candidates ?,?',[tenant,company]));
  assert.equal(candidates.length,2);assert.ok(candidates.every(r=>r.company_id===company));
  const write=(q,id,version,c=company,t=tenant)=>q('EXEC dbo.inattend_company_mapping_write ?,?,?,?,?,?,?,?,?,?',[t,c,actor,id,version,'GENERIC','SITE',`${prefix}-own`,'internal',1]);
  await assert.rejects(scoped(q=>write(q,randomUUID(),0,other)),/scope required/i);
  await assert.rejects(scoped(q=>write(q,randomUUID(),0,company,randomUUID())),/scope required/i);
  const own=randomUUID();assert.equal((await scoped(q=>write(q,own,0)))[0].status,'OK');
  assert.equal((await scoped(q=>write(q,randomUUID(),0)))[0].status,'DUPLICATE');
  assert.equal((await scoped(q=>write(q,foreign,1)))[0].status,'NOT_FOUND');
  assert.equal((await scoped(q=>write(q,shared,1)))[0].status,'NOT_FOUND');
  assert.equal((await scoped(q=>write(q,own,1)))[0].status,'OK');
  assert.equal((await scoped(q=>write(q,own,1)))[0].status,'VERSION_CONFLICT');
  assert.equal(Number((await q('SELECT COUNT(*) n FROM audit_events WHERE company_id=? AND actor_id=? AND target_id=?',[company,actor,own]))[0].n),2);
  await q('UPDATE external_code_mappings SET archived_at=? WHERE id=?',[data.now,own]);
  assert.equal((await scoped(q=>write(q,own,2)))[0].status,'ARCHIVED');
  await q('UPDATE external_code_mappings SET archived_at=NULL WHERE id=?',[own]);
  const rival=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
  try{
   await execute(rival,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);
   const first=new mssql.Transaction(pool),second=new mssql.Transaction(rival);await first.begin();await second.begin();
   try{
    assert.equal((await write((s,a)=>execute(first,s,a),own,2))[0].status,'OK');
    const pending=write((s,a)=>execute(second,s,a),own,2);
    const early=await Promise.race([pending.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),250))]);assert.equal(early,false);
    await first.commit();assert.equal((await pending)[0].status,'VERSION_CONFLICT');await second.commit();
   }catch(error){try{await first.rollback()}catch{}try{await second.rollback()}catch{}throw error}
  }finally{await rival.close()}
  const rolled=randomUUID();await assert.rejects(scoped(async q=>{await write(q,rolled,0);throw new Error('fixture rollback')}),/fixture rollback/);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM external_code_mappings WHERE id=?',[rolled]))[0].n),0);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM audit_events WHERE target_id=?',[rolled]))[0].n),0);
  const app=express();app.use(express.json());
  const auth=(req,_res,next)=>{req.user=user;next()},pass=(_req,_res,next)=>next();
  registerCodeMappingsRoutes(app,{db,auth,can:()=>pass,wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),audit:async()=>{throw Error('SQL write must audit in procedure')}});
  app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
  const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});
  try{
   const base=`http://127.0.0.1:${server.address().port}/api/integrations/code-mappings`;
   const body={scope:'company',externalSource:'GENERIC',category:'SITE',externalCode:`${prefix}-http`,internalCode:'HTTP'};
   const created=await fetch(base,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(created.status,201);const row=await created.json();
   const updated=await fetch(`${base}/${row.id}`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...body,rowVersion:1,internalCode:'changed'})});assert.equal(updated.status,200);
   const stale=await fetch(`${base}/${row.id}`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...body,rowVersion:1})});assert.equal(stale.status,409);
   for(const target of [foreign,shared]){const response=await fetch(`${base}/${target}`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...body,rowVersion:1})});assert.equal(response.status,404)}
   assert.equal((await fetch(`${base}/${foreign}`,{method:'DELETE'})).status,409);
   assert.equal((await fetch(`${base}/${row.id}`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).status,400);
   const unmapped=await fetch(`${base}/unmapped`);assert.equal(unmapped.status,200);const payload=await unmapped.json();
   assert.ok(payload.unmapped.some(x=>x.code===`${prefix}-missing-own`));assert.ok(payload.unmapped.some(x=>x.code===`${prefix}-cc-own`));assert.ok(payload.unmapped.every(x=>!x.code.includes('foreign')));
  }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
  return {directTableAccessDenied:true,companyAndTenantEnforced:true,sharedRowsReadOnly:true,signerLeastPrivilegesVerified:true,concurrentVersionAndDuplicateChecks:true,atomicAuditRollback:true,activeLookupAndCandidateIsolationVerified:true,httpWritesAndUnmappedWithSyntheticAuth:true};
 }finally{await pool.close()}
}
