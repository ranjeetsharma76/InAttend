// Synthetic-only exercise: caller supplies marker-guarded fixture connections.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import {createOrgArchiveSqlIdentity} from '../../server/modules/integrations/orgArchiveSqlIdentity.js';

export async function exerciseOrgAdminPrincipal({q,execute,runtime,fixture,data}){
 const {names}=fixture.intent;
 const admin=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 try{
  await q(`GRANT SELECT ON dbo.inattend_org_admin_authorized TO [${names.runtime}]; GRANT SELECT ON dbo.inattend_org_admin_authorized TO [${names.bootstrap}]`);
  await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_org_admin_principals(principal_name,tenant_id,company_id,user_id,granted_by,granted_at) VALUES(?,?,?,?,?,?); REVERT",[names.bootstrap,data.tenant,data.companies[1],data.users[2],'fixture',data.now]);
  const check=(pool,tenant,user)=>execute(pool,'SELECT permitted FROM dbo.inattend_org_admin_authorized(?,?)',[tenant,user]);
  assert.equal((await check(admin,data.tenant,data.users[2])).length,0,'missing company context');
  assert.equal((await check(runtime,data.tenant,data.users[2])).length,0,'company principal cannot claim another person');
  await assert.rejects(execute(admin,'SELECT * FROM dbo.inattend_org_admin_principals'),/permission was denied/i);
  await execute(admin,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[data.companies[1]]);
  assert.equal((await check(admin,data.tenant,data.users[2])).length,0,'unbound SID must fail closed');
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET principal_sid=0x01 WHERE principal_name=?; REVERT",[names.bootstrap]);
  assert.equal((await check(admin,data.tenant,data.users[2])).length,0,'mismatched SID must fail closed');
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET principal_sid=SUSER_SID(?) WHERE principal_name=?; REVERT",[names.bootstrap,names.bootstrap]);
  assert.equal((await check(admin,data.tenant,data.users[2])).length,1,'matching principal, tenant, person and company');
  assert.equal((await check(admin,data.tenant,data.users[0])).length,0,'wrong person');
  assert.equal((await check(admin,randomUUID(),data.users[2])).length,0,'wrong tenant');
  await assert.rejects(execute(admin,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[data.companies[0]]),/read.only/i);
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=0,row_version=row_version+1 WHERE principal_name=?; REVERT",[names.bootstrap]);
  assert.equal((await check(admin,data.tenant,data.users[2])).length,0,'revoked grant');
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=1,row_version=row_version+1 WHERE principal_name=?; REVERT",[names.bootstrap]);
  await q("UPDATE users SET status='Disabled' WHERE id=? AND company_id=?",[data.users[2],data.companies[1]]);
  assert.equal((await check(admin,data.tenant,data.users[2])).length,0,'disabled account');
  await q("UPDATE users SET status='Active' WHERE id=? AND company_id=?",[data.users[2],data.companies[1]]);
  const signed=await q("SELECT COUNT(*) n FROM sys.procedures p JOIN sys.crypt_properties cp ON cp.class=1 AND cp.major_id=p.object_id JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE p.name='inattend_org_integration_archive' AND c.name='inattend_org_archive_cert' AND c.pvt_key_encryption_type='NA'");
  assert.equal(Number(signed[0].n),1);
  const before=(await execute(admin,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_org_integration_archive','OBJECT','EXECUTE') allowed"))[0];assert.equal(before.allowed,0);
  await q(`REVOKE SELECT ON dbo.sessions FROM [${names.bootstrap}]; REVOKE SELECT ON dbo.users FROM [${names.bootstrap}]; GRANT EXECUTE ON dbo.inattend_org_archive_session_bound TO [${names.bootstrap}]`);
  assert.equal((await execute(admin,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_org_integration_archive','OBJECT','EXECUTE') allowed"))[0].allowed,0,'inner procedure must not be directly granted');
  assert.equal((await execute(admin,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_org_integration_archive_locked','OBJECT','EXECUTE') allowed"))[0].allowed,0,'lock wrapper must not be directly granted');
  await assert.rejects(execute(admin,'SELECT * FROM dbo.sessions'),/permission was denied/i);
  const sessionHash='a'.repeat(64);
  await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)',[sessionHash,data.users[2],data.companies[1],'2099-01-01T00:00:00.000Z']);
  const mapping=randomUUID(),otherMapping=randomUUID(),connection=randomUUID();
  for(const [id,company,external] of [[mapping,null,'shared'],[otherMapping,data.companies[0],'other']])await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,data.tenant,company,'GENERIC','SITE',external,external,data.now]);
  await q('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,transport,is_enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',[connection,data.tenant,data.companies[1],'Fixture connection','GENERIC','MANUAL_ONLY',0,data.now,data.now]);
  const call=async({session=sessionHash,tenant=data.tenant,company=data.companies[1],actor=data.users[2],id=mapping,kind='mapping',restore=0,version=1}={})=>{
   const tx=new mssql.Transaction(admin);await tx.begin();
   try{const rows=await execute(tx,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[session,tenant,company,actor,id,kind,restore,version,'Fixture archive reason']);await tx.commit();return rows}
   catch(error){try{await tx.rollback()}catch{}throw error}
  };
  await assert.rejects(call({actor:data.users[0]}),/Verified active session required/i);
  await assert.rejects(call({session:'b'.repeat(64)}),/Verified active session required/i);
  await assert.rejects(call({tenant:randomUUID()}),/Verified organization administrator required/i);
  await assert.rejects(call({id:otherMapping}),/Integration record not found/i);
  const archived=await call();assert.equal(Number(archived[0].rowVersion),2);assert.ok(archived[0].archivedAt);
  await assert.rejects(call({version:1,restore:1}),/version conflict/i);
  const restored=await call({restore:1,version:2});assert.equal(Number(restored[0].rowVersion),3);assert.equal(restored[0].archivedAt,null);
  await call({id:connection,kind:'connection'});await call({id:connection,kind:'connection',restore:1,version:2});
  const conn=(await q('SELECT is_enabled,archived_at,row_version FROM integration_connections WHERE id=?',[connection]))[0];assert.equal(Number(conn.is_enabled),0);assert.equal(conn.archived_at,null);assert.equal(Number(conn.row_version),3);
  const rollback=new mssql.Transaction(admin);await rollback.begin();
  try{await execute(rollback,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[sessionHash,data.tenant,data.companies[1],data.users[2],mapping,'mapping',0,3,'Rollback test'])}finally{await rollback.rollback()}
  const afterRollback=(await q('SELECT is_active,archived_at,row_version FROM external_code_mappings WHERE id=?',[mapping]))[0];assert.equal(Number(afterRollback.is_active),1);assert.equal(afterRollback.archived_at,null);assert.equal(Number(afterRollback.row_version),3);
  const held=new mssql.Transaction(admin);await held.begin();
  try{
   await execute(held,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[sessionHash,data.tenant,data.companies[1],data.users[2],mapping,'mapping',0,3,'Lock test']);
   await assert.rejects(q("SET LOCK_TIMEOUT 500; BEGIN TRY EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=0 WHERE principal_name=?; REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH",[names.bootstrap]),/lock request time out/i,'revocation waits for the archive transaction');
   await assert.rejects(q("SET LOCK_TIMEOUT 500; UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?",[sessionHash]),/lock request time out/i,'session revocation waits for the archive transaction');
  }finally{await held.rollback()}
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=0,row_version=row_version+1 WHERE principal_name=?; REVERT",[names.bootstrap]);
  await assert.rejects(call({version:3}),/Verified organization administrator required/i,'revocation prevents subsequent archive');
  await q("EXECUTE AS USER=N'dbo'; UPDATE inattend_org_admin_principals SET is_active=1,row_version=row_version+1 WHERE principal_name=?; REVERT",[names.bootstrap]);
  await q("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?",[sessionHash]);
  await assert.rejects(call({version:3}),/Verified active session required/i,'expired session prevents archive');
  await q("UPDATE sessions SET expires_at='2099-01-01T00:00:00.000Z' WHERE token_hash=?",[sessionHash]);
  const identityMeta=(await q("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_ID() database_id,CONVERT(varchar(256),sid,2) sid FROM sys.database_principals WHERE name=?",[names.bootstrap]))[0];
  // This fixture uses its local self-signed server certificate only. Production configuration must require validation.
  class FixturePool extends mssql.ConnectionPool{constructor(config){super({...config,options:{...config.options,trustServerCertificate:true}})}}
  const identityDriver={ConnectionPool:FixturePool,Transaction:mssql.Transaction,Request:mssql.Request};
  const entry={userId:data.users[2],companyId:data.companies[1],tenantId:data.tenant,serverName:identityMeta.server_name,database:names.database,databaseId:Number(identityMeta.database_id),sid:identityMeta.sid,connection:{server:'127.0.0.1',database:names.database,user:names.bootstrap,password:fixture.passwords.bootstrap,options:{encrypt:true,trustServerCertificate:false},pool:{min:0,max:1}}};
  const bridge=createOrgArchiveSqlIdentity({entries:[entry],driver:identityDriver});
  const bridgeMapping=randomUUID();await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[bridgeMapping,data.tenant,'GENERIC','SITE',bridgeMapping,bridgeMapping,data.now]);
  const person={id:data.users[2],tenant_id:data.tenant,company_id:data.companies[1],home_company_id:data.companies[1],companies:[data.companies[1]]};
  const bridgeArgs={user:person,sessionTokenHash:sessionHash,id:bridgeMapping,kind:'mapping',restore:false,rowVersion:1,reason:'Bridge fixture'};
  await assert.rejects(bridge({...bridgeArgs,user:{...person,id:data.users[0]}}),/identity is unavailable/i);
  await assert.rejects(bridge({...bridgeArgs,sessionTokenHash:'b'.repeat(64)}),/Verified active session required/i);
  assert.equal((await bridge(bridgeArgs)).rowVersion,2);
  assert.equal((await bridge({...bridgeArgs,restore:true,rowVersion:2})).rowVersion,3);
  await q(`GRANT SELECT (password_hash) ON dbo.users TO [${names.bootstrap}]`);
  try{await assert.rejects(bridge({...bridgeArgs,rowVersion:3}),/identity is unavailable/i,'column-level password access must fail closed')}finally{await q(`REVOKE SELECT (password_hash) ON dbo.users FROM [${names.bootstrap}]`)}
  const badSid=createOrgArchiveSqlIdentity({entries:[{...entry,sid:'00'}],driver:identityDriver});
  await assert.rejects(badSid({...bridgeArgs,rowVersion:3}),/identity is unavailable/i);
  const archiveEvents=await q('SELECT action,reason,actor_id FROM integration_archive_events WHERE record_id=? ORDER BY occurred_at,id',[mapping]);
  assert.equal(archiveEvents.length,2);assert.deepEqual(archiveEvents.map(x=>x.action).sort(),['archived','restored']);assert.ok(archiveEvents.every(x=>x.actor_id===data.users[2]&&x.reason==='Fixture archive reason'));
  await assert.rejects(q("UPDATE integration_archive_events SET reason='changed' WHERE record_id=?",[mapping]),/append-only/i);
  await assert.rejects(q('DELETE FROM integration_archive_events WHERE record_id=?',[mapping]),/append-only/i);
  const unchanged=(await q('SELECT is_active,archived_at,row_version FROM external_code_mappings WHERE id=?',[otherMapping]))[0];assert.equal(Number(unchanged.is_active),1);assert.equal(unchanged.archived_at,null);assert.equal(Number(unchanged.row_version),1);
  const perms=(await execute(admin,"SELECT IS_ROLEMEMBER('db_owner') owner_role,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') ddl,HAS_PERMS_BY_NAME('dbo.inattend_org_admin_principals','OBJECT','UPDATE') grants_update"))[0];
  assert.deepEqual([perms.owner_role,perms.ddl,perms.grants_update],[0,0,0]);
  const members=await q("SELECT COUNT(*) n FROM sys.database_role_members WHERE role_principal_id=DATABASE_PRINCIPAL_ID('inattend_org_provisioners')");assert.equal(Number(members[0].n),0);
  assert.equal((await execute(runtime,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_provision_org_admin','OBJECT','EXECUTE') allowed"))[0].allowed,0);
  await q(`ALTER ROLE inattend_org_provisioners ADD MEMBER [${names.runtime}]; GRANT EXECUTE ON dbo.inattend_provision_org_admin TO inattend_org_provisioners; GRANT EXECUTE ON dbo.inattend_bind_org_admin_sid TO inattend_org_provisioners`);
  assert.equal((await execute(admin,"SELECT HAS_PERMS_BY_NAME('dbo.inattend_provision_org_admin','OBJECT','EXECUTE') allowed"))[0].allowed,0);
  const provision=async(principal,company,user,active,version)=>{
   const tx=new mssql.Transaction(runtime);await tx.begin();
   try{const rows=await execute(tx,'EXEC dbo.inattend_provision_org_admin ?,?,?,?,?,?,?',[principal,data.tenant,company,user,active,version,'Fixture provisioning reason']);await tx.commit();return rows}
   catch(error){try{await tx.rollback()}catch{}throw error}
  };
  assert.equal(Number((await provision(names.runtime,data.companies[0],data.users[0],1,0))[0].rowVersion),1);
  const soleBound=(await q("EXECUTE AS USER=N'dbo'; SELECT row_version FROM inattend_org_admin_principals WHERE principal_name=?; REVERT",[names.bootstrap]))[0];
  await assert.rejects(provision(names.bootstrap,data.companies[1],data.users[2],0,Number(soleBound.row_version)),/last organization administrator/i,'unbound administrator is not a recovery path');
  const sid=(await q('SELECT sid FROM sys.database_principals WHERE name=?',[names.runtime]))[0].sid;
  const bind=async(expected,previous,version)=>{const tx=new mssql.Transaction(runtime);await tx.begin();try{const rows=await execute(tx,'DECLARE @expected VARBINARY(85)=CONVERT(VARBINARY(85),?),@previous VARBINARY(85)=CONVERT(VARBINARY(85),?); EXEC dbo.inattend_bind_org_admin_sid ?,@expected,@previous,?,?',[expected,previous,names.runtime,version,'SID binding fixture']);await tx.commit();return rows}catch(e){try{await tx.rollback()}catch{}throw e}};
  await assert.rejects(bind(Buffer.from('01','hex'),null,1),/SID mismatch/i);
  assert.equal(Number((await bind(sid,null,1))[0].rowVersion),2);
  await assert.rejects(bind(sid,null,1),/version conflict/i);
  await assert.rejects(provision(names.runtime,data.companies[0],data.users[0],0,0),/version conflict/i);
  await assert.rejects(provision(names.runtime,data.companies[1],data.users[2],0,2),/invalid|version conflict/i);
  assert.equal(Number((await provision(names.runtime,data.companies[0],data.users[0],0,2))[0].rowVersion),3);
  assert.equal(Number((await provision(names.runtime,data.companies[0],data.users[0],1,3))[0].rowVersion),4);
  assert.equal(Number((await provision(names.runtime,data.companies[0],data.users[0],0,4))[0].rowVersion),5);
  const existing=(await q("EXECUTE AS USER=N'dbo'; SELECT row_version FROM inattend_org_admin_principals WHERE principal_name=?; REVERT",[names.bootstrap]))[0];
  await assert.rejects(provision(names.bootstrap,data.companies[1],data.users[2],0,Number(existing.row_version)),/last organization administrator/i);
  const provisionEvents=await q("SELECT action,actor_id FROM integration_archive_events WHERE record_kind='org_admin' AND record_id=?",[data.users[0]]);
  assert.equal(provisionEvents.length,4);assert.ok(provisionEvents.every(x=>x.actor_id===names.runtime));
  await assert.rejects(execute(runtime,'SELECT * FROM dbo.inattend_org_admin_principals'),/permission was denied/i);
  await provision(names.runtime,data.companies[0],data.users[0],1,5);
  const secondOperator=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.runtime,password:fixture.passwords.runtime,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
  try{
   const revokeSecond=async()=>{const tx=new mssql.Transaction(secondOperator);await tx.begin();try{const rows=await execute(tx,'EXEC dbo.inattend_provision_org_admin ?,?,?,?,?,?,?',[names.bootstrap,data.tenant,data.companies[1],data.users[2],0,Number(existing.row_version),'Concurrent revoke']);await tx.commit();return rows}catch(e){try{await tx.rollback()}catch{}throw e}};
   const simultaneous=await Promise.allSettled([provision(names.runtime,data.companies[0],data.users[0],0,6),revokeSecond()]);
   assert.equal(simultaneous.filter(x=>x.status==='fulfilled').length,1,'concurrent revocation must leave one administrator');
   const active=await q("EXECUTE AS USER=N'dbo'; SELECT COUNT(*) n FROM inattend_org_admin_principals WHERE tenant_id=? AND is_active=1; REVERT",[data.tenant]);assert.equal(Number(active[0].n),1);
  }finally{await secondOperator.close()}
  return {dedicatedPrincipal:true,perPersonConnectionBridge:true,principalSidVerified:true,wrongTenantAndPersonDenied:true,missingScopeDenied:true,readonlyContext:true,revocationAndDisabledAccount:true,revocationLockVerified:true,sessionBoundAndLocked:true,invalidAndExpiredSessionDenied:true,sessionTableDirectAccessDenied:true,grantTableDirectAccessDenied:true,signedMappingAndConnectionArchiveRestore:true,previousDisabledStatePreserved:true,archiveRollbackVerified:true,staleVersionDenied:true,otherCompanyHidden:true,archiveAuditAppendOnly:true,restrictedProvisioningAndLastAdminGuard:true,concurrentLastAdminRevocationVerified:true,releaseGateClosed:true};
 }finally{await admin.close()}
}
