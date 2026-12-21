// Runs exclusively inside the marker-guarded disposable SQL Server fixture.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import {withDisposableBootstrapLogins} from './mssql-single-org-extra-logins.mjs';
import {createOrgAdminProvisionService} from '../../server/modules/integrations/orgAdminProvisionService.js';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {exerciseOrgDeployment} from './mssql-org-deployment-exercise.mjs';

export async function exerciseOrgLoginRotation({fixture,directory,q,execute,runtime,data,signer}){
 return withDisposableBootstrapLogins({fixture,directory,q,labels:['a','b','c','audit'],beforeDrop:async e=>{if(e.name.includes('_audit_'))await signer.alterAny(e.name,false);await signer.revoke(e.name)},work:async all=>{
  const entries=all.slice(0,3),operator=all[3];
  await signer.alterAny(operator.name,true);
  await q(`ALTER ROLE inattend_org_provisioners ADD MEMBER [${operator.name}]`);
  const operatorPool=await new mssql.ConnectionPool({server:'127.0.0.1',database:fixture.intent.names.database,user:operator.name,password:operator.password,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
  try{
  const company=data.companies[1],user=data.users[2],tenant=data.tenant,hash='d'.repeat(64),id=randomUUID();
  await q('INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)',[hash,user,company,'2099-01-01T00:00:00.000Z']);
  await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[id,tenant,'GENERIC','SITE',id,id,data.now]);
  const transaction=async(pool,sql,args)=>{const tx=new mssql.Transaction(pool);await tx.begin();try{const r=await execute(tx,sql,args);await tx.commit();return r}catch(e){try{await tx.rollback()}catch{}throw e}};
  const transactionWork=async fn=>{const tx=new mssql.Transaction(operatorPool);await tx.begin();try{const r=await fn((sql,args)=>execute(tx,sql,args));await tx.commit();return r}catch(e){try{await tx.rollback()}catch{}throw e}};
  const service=createOrgAdminProvisionService({transaction:transactionWork});
  const limitedService=createOrgAdminProvisionService({transaction:async fn=>{const tx=new mssql.Transaction(runtime);await tx.begin();try{const r=await fn((sql,args)=>execute(tx,sql,args));await tx.commit();return r}catch(e){try{await tx.rollback()}catch{}throw e}}});
  const configurations=[];
  for(const e of entries){
   await signer.grant(e.name);
   await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_company_principal_grants(principal_name,company_id) VALUES(?,?); REVERT",[e.name,company]);
   await q(`GRANT EXECUTE ON dbo.inattend_org_archive_session_bound TO [${e.name}]; GRANT SELECT ON dbo.inattend_company_scope_authorized TO [${e.name}]; GRANT SELECT ON dbo.inattend_org_admin_authorized TO [${e.name}]`);
   const sid=(await q('SELECT sid FROM sys.database_principals WHERE name=?',[e.name]))[0].sid;
   configurations.push({tenant,company,user,principal:e.name,sid,reason:'Rotation fixture'});
  }
  await assert.rejects(service.create({...configurations[0],sid:Buffer.from('01','hex')}),/SID mismatch/i);
  const noPartial=await q("EXECUTE AS USER=N'dbo'; SELECT COUNT(*) n FROM inattend_org_admin_principals WHERE principal_name=?; REVERT",[entries[0].name]);assert.equal(Number(noPartial[0].n),0);
  assert.equal(await service.create(configurations[0]),2);
  const pools=[];
  try{
   for(const e of entries){const p=await new mssql.ConnectionPool({server:'127.0.0.1',database:fixture.intent.names.database,user:e.name,password:e.password,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();pools.push(p);await execute(p,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);}
   const archive=(pool,restore,version)=>transaction(pool,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[hash,tenant,company,user,id,'mapping',restore,version,'Rotation archive']);
   assert.equal(Number((await archive(pools[0],0,1))[0].rowVersion),2);
   const status=async(e,enabled)=>runLocalP0Sqlcmd(`${signer.guard} ${signer.check} IF SUSER_SID(N'${e.name}')<>${e.sid} THROW 51000,'STOP_LOGIN_SID',1; ALTER LOGIN [${e.name}] ${enabled?'ENABLE':'DISABLE'};`);
   await status(entries[0],false);
   try{await assert.rejects(archive(pools[0],1,2),/enabled SQL login required/i)}finally{await status(entries[0],true)}
   await status(entries[1],false);
   try{await assert.rejects(service.rotate({...configurations[1],oldPrincipal:entries[0].name,oldVersion:2}),/SID mismatch/i)}finally{await status(entries[1],true)}
   await signer.revoke(entries[1].name);
   try{await assert.rejects(limitedService.rotate({...configurations[1],oldPrincipal:entries[0].name,oldVersion:2}),/SID mismatch/i,'invisible login must fail closed')}finally{await signer.grant(entries[1].name)}
   await assert.rejects(transactionWork(async q=>{await q(`ALTER LOGIN [${entries[0].name}] DISABLE`,[]);throw Error('Rollback after disable')}),/Rollback after disable/);
   assert.equal(Number((await archive(pools[0],1,2))[0].rowVersion),3,'rollback restores login enablement');
   assert.equal(Number((await archive(pools[0],0,3))[0].rowVersion),4);
   const held=new mssql.Transaction(pools[0]);await held.begin();
   let rotation;
   try{
    await execute(held,'EXEC dbo.inattend_org_archive_session_bound ?,?,?,?,?,?,?,?,?',[hash,tenant,company,user,id,'mapping',1,4,'In-flight archive']);
    rotation=service.rotateAndDisable({...configurations[1],oldPrincipal:entries[0].name,oldVersion:2});
    const finishedEarly=await Promise.race([rotation.then(()=>true,()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),500))]);
    assert.equal(finishedEarly,false,'rotation waits for in-flight archive');
   }finally{await held.rollback()}
   assert.deepEqual(await rotation,{newVersion:2,oldVersion:3});
   assert.equal(Number((await archive(pools[1],1,4))[0].rowVersion),5);
   await assert.rejects(archive(pools[0],0,5),/enabled SQL login required|Verified organization administrator required/i);
   assert.equal(Number((await archive(pools[1],0,5))[0].rowVersion),6);
   const fixed=[];
   for(const name of [fixture.intent.names.runtime,fixture.intent.names.bootstrap]){const sid=(await q('SELECT SUSER_SID(?) sid',[name]))[0].sid;fixed.push({name,sid:`0x${sid.toString('hex')}`})}
   try{
    for(const e of fixed)await status(e,false);
    await assert.rejects(transaction(runtime,'EXEC dbo.inattend_provision_org_admin ?,?,?,?,?,?,?',[entries[1].name,tenant,company,user,0,2,'Last enabled login']),/last organization administrator/i,'disabled logins must not count as recovery administrators');
    await status(entries[1],false);
    try{
     assert.equal(await service.create({...configurations[2],reason:'Fixture recovery'}),2);
     assert.equal(Number((await archive(pools[2],1,6))[0].rowVersion),7,'independently provisioned recovery identity works');
    }finally{await status(entries[1],true)}
   }finally{for(const e of fixed)await status(e,true)}
   const events=await q("SELECT action FROM integration_archive_events WHERE record_kind='org_admin_sid' AND record_id=?",[user]);assert.ok(events.length>=2);
   const deployment=await exerciseOrgDeployment({q,execute,operatorPool,operator,fixture,data,directory,signer,oldPrincipal:entries[2].name,oldPool:pools[2]});
   return {twoDistinctLoginsProvisionedAndBound:true,oldLoginRevoked:true,newLoginArchives:true,transactionalDisableRollback:true,rotationWaitsForArchive:true,disabledExistingConnectionDenied:true,disabledReplacementDenied:true,missingStatusVisibilityDenied:true,disabledAdminsNotCounted:true,operatorRecoveryVerified:true,deployment};
  }finally{await Promise.all(pools.map(p=>p.close()))}
  }finally{await operatorPool.close()}
 }});
}
