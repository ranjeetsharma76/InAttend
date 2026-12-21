import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import express from 'express';
import {listCompanyMappingsScoped} from '../../server/modules/integrations/companyMappingReadService.js';
import {registerCodeMappingsRoutes} from '../../server/modules/integrations/codeMappingsRoutes.js';

// Marker-guarded disposable fixture. Base-table SELECT is deliberately absent.
export async function exerciseCompanyMappingRead({q,execute,fixture,data}){
 const {names}=fixture.intent,tenant=data.tenant,company=data.companies[1],prefix=`scope-${randomUUID()}`;
 const foreignTenant=randomUUID(),foreignCompany=randomUUID();
 await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[foreignCompany,'Other tenant',data.now]);
 await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?); INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?); REVERT",[foreignTenant,'Other tenant','Active',data.now,foreignCompany,foreignTenant,'fixture',data.now]);
 for(const [t,c,suffix] of [[tenant,company,'a'],[tenant,company,'b'],[tenant,null,'c'],[tenant,data.companies[0],'d'],[foreignTenant,foreignCompany,'e']]){
  const code=`${prefix}-${suffix}`;await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),t,c,'GENERIC','SITE',code,code,data.now]);
 }
 const pool=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 try{
  const signer=(await q("SELECT c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties p WHERE p.class=1 AND p.major_id=OBJECT_ID(N'dbo.inattend_list_company_integration_mappings') AND p.thumbprint=c.thumbprint) signatures,(SELECT COUNT(*) FROM sys.database_role_members r WHERE r.member_principal_id=u.principal_id) roles,(SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=u.principal_id AND p.state IN ('G','W') AND NOT(p.class=1 AND p.major_id=OBJECT_ID(N'dbo.external_code_mappings') AND p.minor_id=0 AND p.permission_name='SELECT')) extra FROM sys.certificates c JOIN sys.database_principals u ON u.name=N'inattend_mapping_read_signer' WHERE c.name=N'inattend_mapping_read_cert'"))[0];
  assert.equal(signer.pvt_key_encryption_type,'NA');assert.deepEqual([Number(signer.signatures),Number(signer.roles),Number(signer.extra)],[1,0,0]);
  const publicGrant=(await q("SELECT COUNT(*) n FROM sys.database_permissions WHERE class=1 AND major_id=OBJECT_ID(N'dbo.inattend_list_company_integration_mappings') AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND permission_name=N'EXECUTE' AND state IN ('G','W')"))[0];assert.equal(Number(publicGrant.n),0);
  const v2Signer=(await q("SELECT c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties p WHERE p.class=1 AND p.major_id=OBJECT_ID(N'dbo.inattend_list_company_integration_mappings_v2') AND p.thumbprint=c.thumbprint) signatures,(SELECT COUNT(*) FROM sys.database_role_members r WHERE r.member_principal_id=u.principal_id) roles,(SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=u.principal_id AND p.state IN ('G','W') AND NOT(p.class=1 AND p.major_id=OBJECT_ID(N'dbo.external_code_mappings') AND p.minor_id=0 AND p.permission_name='SELECT')) extra FROM sys.certificates c JOIN sys.database_principals u ON u.name=N'inattend_mapping_read_v2_signer' WHERE c.name=N'inattend_mapping_read_v2_cert'"))[0];
  assert.equal(v2Signer.pvt_key_encryption_type,'NA');assert.deepEqual([Number(v2Signer.signatures),Number(v2Signer.roles),Number(v2Signer.extra)],[1,0,0]);
  assert.equal(Number((await q("SELECT COUNT(*) n FROM sys.database_permissions WHERE class=1 AND major_id=OBJECT_ID(N'dbo.inattend_list_company_integration_mappings_v2') AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND permission_name=N'EXECUTE' AND state IN ('G','W')"))[0].n),0);
  assert.equal((await execute(pool,"SELECT HAS_PERMS_BY_NAME('dbo.external_code_mappings','OBJECT','SELECT') permitted"))[0].permitted,0);
  assert.equal((await execute(pool,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_list_company_integration_mappings','OBJECT','EXECUTE') permitted"))[0].permitted,0);
  await q(`GRANT EXECUTE ON dbo.inattend_list_company_integration_mappings TO [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_list_company_integration_mappings_v2 TO [${names.bootstrap}]`);
  const args=(options={})=>[options.tenant||tenant,options.company||company,options.page||1,options.pageSize||2,options.search??prefix,'externalCode','asc'];
  const read=async(options={})=>{const tx=new mssql.Transaction(pool);await tx.begin();try{const rows=await execute(tx,'EXEC dbo.inattend_list_company_integration_mappings ?,?,?,?,?,?,?',args(options));await tx.commit();return rows}catch(e){try{await tx.rollback()}catch{}throw e}};
  await assert.rejects(read(),/Verified company and tenant scope required/i);
  await execute(pool,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);
  await assert.rejects(execute(pool,'SELECT * FROM dbo.external_code_mappings'),/permission was denied/i);
  await assert.rejects(read({company:data.companies[0]}),/Verified company and tenant scope required/i);
  await assert.rejects(read({tenant:foreignTenant}),/Verified company and tenant scope required/i);
  const first=await read(),second=await read({page:2}),empty=await read({page:3});
  assert.deepEqual(first.map(x=>x.external_code),[`${prefix}-a`,`${prefix}-b`]);assert.equal(Number(first[0].total_count),3);
  assert.deepEqual(second.map(x=>x.external_code),[`${prefix}-c`]);assert.equal(Number(second[0].total_count),3);
  assert.equal(empty.length,1);assert.equal(empty[0].id,null);assert.equal(Number(empty[0].total_count),3);
  const db={provider:'mssql',schemaVersion:127,scopedTransaction:async(_user,fn)=>{const tx=new mssql.Transaction(pool);await tx.begin();try{const result=await fn((sql,params)=>execute(tx,sql,params));await tx.commit();return result}catch(e){try{await tx.rollback()}catch{}throw e}}};
  const serviceResult=await listCompanyMappingsScoped({db,user:{tenant_id:tenant,company_id:company},query:{search:prefix,pageSize:2}});
  assert.equal(serviceResult.total,3);assert.deepEqual(serviceResult.mappings.map(x=>x.externalCode),[`${prefix}-a`,`${prefix}-b`]);
  const filterPrefix=`filter-${randomUUID()}`;
  for(const [source,category,suffix] of [['WORKDAY','COST_CENTER','a'],['GENERIC','SITE','b']])await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),tenant,company,source,category,`${filterPrefix}-${suffix}`,suffix,data.now]);
  const filtered=await listCompanyMappingsScoped({db,user:{tenant_id:tenant,company_id:company},query:{search:filterPrefix,externalSource:'WORKDAY',category:'COST_CENTER'}});
  assert.equal(filtered.total,1);assert.equal(filtered.mappings[0].externalSource,'WORKDAY');
  // Exercise the HTTP route using a synthetic authenticated identity and the
  // restricted SQL login. This fixture does not test the real sign-in flow.
  const app=express();
  const auth=(req,_res,next)=>{req.user={tenant_id:tenant,company_id:company};req.moduleState={INT_HRIS_SYNC:true};next()};
  const pass=(_req,_res,next)=>next();
  registerCodeMappingsRoutes(app,{db,auth,can:()=>pass,wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),audit:async()=>{}});
  app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
  const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});
  try{
   const address=server.address();
   const params=new URLSearchParams({search:filterPrefix,externalSource:'WORKDAY',category:'COST_CENTER'});
   const response=await fetch(`http://127.0.0.1:${address.port}/api/integrations/code-mappings?${params}`);
   assert.equal(response.status,200);
   const body=await response.json();assert.equal(body.total,1);assert.equal(body.mappings[0].externalCode,`${filterPrefix}-a`);
  }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
  const held=new mssql.Transaction(pool);await held.begin();
  try{
   await execute(held,'EXEC dbo.inattend_list_company_integration_mappings ?,?,?,?,?,?,?',args());
   await assert.rejects(q("SET LOCK_TIMEOUT 500; BEGIN TRY EXECUTE AS USER=N'dbo'; UPDATE inattend_company_principal_grants SET company_id=company_id WHERE principal_name=? AND company_id=?; REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH",[names.bootstrap,company]),/lock request time out/i);
  }finally{await held.rollback()}
  return {directTableReadDenied:true,companyAndTenantScoped:true,sharedRowsVisible:true,paginationAndEmptyPage:true,serverSideFiltersVerified:true,serviceAdapterVerified:true,httpRouteWithSyntheticAuthVerified:true,revocationWaitsForRead:true,signerPrivilegesAndPublicGrantsVerified:true};
 }finally{await q(`REVOKE EXECUTE ON dbo.inattend_list_company_integration_mappings FROM [${names.bootstrap}]; REVOKE EXECUTE ON dbo.inattend_list_company_integration_mappings_v2 FROM [${names.bootstrap}]`);await pool.close()}
}
