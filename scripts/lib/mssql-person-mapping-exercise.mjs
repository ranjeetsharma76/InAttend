import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import express from 'express';
import {createOrgArchiveSqlIdentity} from '../../server/modules/integrations/orgArchiveSqlIdentity.js';
import {registerCodeMappingsRoutes} from '../../server/modules/integrations/codeMappingsRoutes.js';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';

export async function exercisePersonMapping({q,execute,fixture,data}){
 const {names}=fixture.intent,tenant=data.tenant,company=data.companies[1],actor=data.users[2],hash='a'.repeat(64);
 await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_org_admin_principals(principal_name,tenant_id,company_id,user_id,granted_by,granted_at,principal_sid) VALUES(?,?,?,?,?,?,SUSER_SID(?)); REVERT",[names.bootstrap,tenant,company,actor,'fixture',data.now,names.bootstrap]);
 await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)',[hash,actor,company,'2099-01-01T00:00:00.000Z']);
 await q(`REVOKE SELECT ON dbo.sessions FROM [${names.bootstrap}]; REVOKE SELECT ON dbo.users FROM [${names.bootstrap}]; REVOKE INSERT ON dbo.audit_events FROM [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_person_mapping_write TO [${names.bootstrap}]`);
 const pool=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 try{
  for(const [obj,perm] of [['sessions','SELECT'],['users','SELECT'],['audit_events','INSERT'],['external_code_mappings','SELECT'],['external_code_mappings','INSERT'],['external_code_mappings','UPDATE'],['inattend_company_mapping_write','EXECUTE']])assert.equal(Number((await execute(pool,`SELECT HAS_PERMS_BY_NAME('dbo.${obj}','OBJECT','${perm}') permitted`))[0].permitted),0);
  const cert=(await q("SELECT c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties p WHERE p.class=1 AND p.major_id=OBJECT_ID(N'dbo.inattend_person_mapping_write') AND p.thumbprint=c.thumbprint) signatures FROM sys.certificates c WHERE c.name=N'inattend_person_mapping_cert'"))[0];assert.equal(cert.pvt_key_encryption_type,'NA');assert.equal(Number(cert.signatures),1);
  assert.equal(Number((await q("SELECT COUNT(*) n FROM sys.database_permissions WHERE class=1 AND major_id=OBJECT_ID(N'dbo.inattend_person_mapping_write') AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND state IN ('G','W')"))[0].n),0);
  const metadata=(await q("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_ID() database_id,CONVERT(varchar(256),sid,2) sid FROM sys.database_principals WHERE name=?",[names.bootstrap]))[0];
  class FixturePool extends mssql.ConnectionPool{constructor(config){super({...config,options:{...config.options,trustServerCertificate:true}})}}
  const driver={ConnectionPool:FixturePool,Transaction:mssql.Transaction,Request:mssql.Request};
  const entry={userId:actor,companyId:company,tenantId:tenant,serverName:metadata.server_name,database:names.database,databaseId:Number(metadata.database_id),sid:metadata.sid,connection:{server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:false},pool:{min:0,max:1}}};
  const bridge=createOrgArchiveSqlIdentity({entries:[entry],driver,operation:'mapping'});
  const user={id:actor,tenant_id:tenant,company_id:company,home_company_id:company,companies:[company]};
  const input={externalSource:'GENERIC',category:'SITE',externalCode:`person-${randomUUID()}`,internalCode:'mapped',isActive:true};
  const id=randomUUID(),args={user,sessionTokenHash:hash,id,version:0,input};
  const otherActor=randomUUID(),otherHash='b'.repeat(64);
  await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[otherActor,company,`other_${randomUUID()}`,'Other','unused','employee']);
  await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)',[otherHash,otherActor,company,'2099-01-01T00:00:00.000Z']);
  await execute(pool,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);
  const direct=async(session,person,record=id,version=0)=>{const tx=new mssql.Transaction(pool);await tx.begin();try{const rows=await execute(tx,'EXEC dbo.inattend_person_mapping_write ?,?,?,?,?,?,?,?,?,?,?',[session,tenant,company,person,record,version,input.externalSource,input.category,input.externalCode,input.internalCode,1]);await tx.commit();return rows}catch(error){try{await tx.rollback()}catch{}throw error}};
  await assert.rejects(direct(otherHash,otherActor),/person identity required/i,'SQL itself must reject a different person even with a valid session');
  await assert.rejects(bridge({...args,user:{...user,id:data.users[0]}}),/identity is unavailable/i);
  await assert.rejects(bridge({...args,sessionTokenHash:'b'.repeat(64)}),/active session required/i);
  const created=await bridge(args);assert.equal(created[0].status,'OK');
  assert.equal((await bridge({...args,version:1}))[0].status,'OK');
  const events=await q('SELECT actor_id,company_id FROM audit_events WHERE target_id=?',[id]);assert.equal(events.length,2);assert.ok(events.every(x=>x.actor_id===actor&&x.company_id===company));
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET principal_sid=0x01 WHERE principal_name=?; REVERT",[names.bootstrap]);
  await assert.rejects(direct(hash,actor,id,2),/person identity required/i);
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET principal_sid=SUSER_SID(?) WHERE principal_name=?; REVERT",[names.bootstrap,names.bootstrap]);
  const held=new mssql.Transaction(pool);await held.begin();
  try{
   await execute(held,'EXEC dbo.inattend_person_mapping_write ?,?,?,?,?,?,?,?,?,?,?',[hash,tenant,company,actor,id,2,input.externalSource,input.category,input.externalCode,input.internalCode,1]);
   await assert.rejects(q("SET LOCK_TIMEOUT 500; UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?",[hash]),/lock request time out/i);
   await assert.rejects(q("SET LOCK_TIMEOUT 500; BEGIN TRY EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=0 WHERE principal_name=?; REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH",[names.bootstrap]),/lock request time out/i);
  }finally{await held.rollback()}
  await q("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?",[hash]);
  await assert.rejects(bridge({...args,version:2}),/active session required/i);
  await q("UPDATE sessions SET expires_at='2099-01-01T00:00:00.000Z' WHERE token_hash=?",[hash]);
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=0 WHERE principal_name=?; REVERT",[names.bootstrap]);
  await assert.rejects(bridge({...args,version:2}),/person identity required/i);
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=1 WHERE principal_name=?; REVERT",[names.bootstrap]);
  await q("UPDATE users SET status='Disabled' WHERE id=? AND company_id=?",[actor,company]);
  await assert.rejects(direct(hash,actor,id,2),/person identity required/i);
  await q("UPDATE users SET status='Active' WHERE id=? AND company_id=?",[actor,company]);
  const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${fixture.intent.server}' OR DB_ID(N'${names.database}')<>${fixture.observed.databaseId} OR SUSER_SID(N'${names.bootstrap}')<>${fixture.intent.loginSids.bootstrap} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${fixture.intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
  await runLocalP0Sqlcmd(`${guard} ALTER LOGIN [${names.bootstrap}] DISABLE;`);
  try{await assert.rejects(direct(hash,actor,id,2),/enabled SQL login required/i)}finally{await runLocalP0Sqlcmd(`${guard} ALTER LOGIN [${names.bootstrap}] ENABLE;`)}
  await q(`GRANT EXECUTE ON dbo.inattend_company_mapping_write TO [${names.bootstrap}]`);
  try{await assert.rejects(bridge({...args,version:2}),/identity is unavailable/i)}finally{await q(`REVOKE EXECUTE ON dbo.inattend_company_mapping_write FROM [${names.bootstrap}]`)}
  await q(`GRANT UPDATE (internal_code) ON dbo.external_code_mappings TO [${names.bootstrap}]`);
  try{await assert.rejects(bridge({...args,version:2}),/identity is unavailable/i)}finally{await q(`REVOKE UPDATE (internal_code) ON dbo.external_code_mappings FROM [${names.bootstrap}]`)}
  await q(`GRANT UPDATE (actor_id) ON dbo.audit_events TO [${names.bootstrap}]`);
  try{await assert.rejects(bridge({...args,version:2}),/identity is unavailable/i)}finally{await q(`REVOKE UPDATE (actor_id) ON dbo.audit_events FROM [${names.bootstrap}]`)}
  const db={provider:'mssql',schemaVersion:130,personMappingIdentity:bridge};
  const app=express();app.use(express.json());
  const auth=(req,_res,next)=>{req.user=user;req.sessionTokenHash=hash;next()},pass=(_req,_res,next)=>next();
  registerCodeMappingsRoutes(app,{db,auth,can:()=>pass,wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),audit:async()=>{throw Error('audit must occur in database')}});
  app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
  const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});
  try{
   const response=await fetch(`http://127.0.0.1:${server.address().port}/api/integrations/code-mappings`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...input,scope:'company',externalCode:`http-${randomUUID()}`})});
   assert.equal(response.status,201);const row=await response.json();
   assert.equal((await q('SELECT actor_id FROM audit_events WHERE target_id=?',[row.id]))[0].actor_id,actor);
  }finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
  return {personSidAndSessionBound:true,forgedPersonDenied:true,expiredSessionAndRevocationDenied:true,innerProcedureAndTableAccessDenied:true,overbroadGrantRejected:true,atomicActorAudit:true,httpWithSyntheticAuth:true};
 }finally{await pool.close()}
}
