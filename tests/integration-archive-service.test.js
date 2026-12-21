import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {changeIntegrationArchive} from '../server/modules/integrations/archiveService.js';
import {loadExternalCodeLookup,resolveInternalCode} from '../server/modules/integrations/codeMappingsHelper.js';

test('company integration archive and restore retain state, audit and reject stale or unauthorized writes',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});t.after(()=>db.close());
 const company=randomUUID(),other=randomUUID(),userId=randomUUID(),mapping=randomUUID(),connection=randomUUID(),shared=randomUUID(),now=new Date().toISOString();
 for(const id of [company,other])await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[id,'Fixture',now]);
 await db.query('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[userId,company,'archive-test','Fixture','not-a-password','employee']);
 const user={id:userId,company_id:company,home_company_id:company,companies:[company]};
 const audit=async(q,u,action,target)=>q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),u.company_id,u.id,action,target,now]);
 await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[mapping,company,company,'GENERIC','SITE','A','B',now]);
 await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[shared,company,'GENERIC','SITE','S','T',now]);
 await db.query('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,transport,is_enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',[connection,company,company,'Fixture','GENERIC','MANUAL_ONLY',0,now,now]);
 const change=(kind,id,restore,version,actor=user,reason='Fixture reason')=>changeIntegrationArchive({db,user:actor,id,kind,restore,body:{rowVersion:version,reason},audit});
 assert.equal(resolveInternalCode(await loadExternalCodeLookup(db.query,company,company),'GENERIC','SITE','A'),'B');
 const concurrent=await Promise.allSettled([change('mapping',mapping,false,1),change('mapping',mapping,false,1)]);
 assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);assert.equal(concurrent.filter(x=>x.status==='rejected'&&x.reason.status===409).length,1);
 assert.equal(resolveInternalCode(await loadExternalCodeLookup(db.query,company,company),'GENERIC','SITE','A'),null);
 await assert.rejects(change('mapping',mapping,true,1),e=>e.status===409);
 await change('mapping',mapping,true,2);
 assert.equal(resolveInternalCode(await loadExternalCodeLookup(db.query,company,company),'GENERIC','SITE','A'),'B');
 await change('connection',connection,false,1);await change('connection',connection,true,2);
 const [conn]=await db.query('SELECT is_enabled,archived_at,row_version FROM integration_connections WHERE id=?',[connection]);
 assert.equal(Number(conn.is_enabled),0,'restore preserves previously disabled state');assert.equal(conn.archived_at,null);assert.equal(Number(conn.row_version),3);
 await assert.rejects(change('mapping',shared,false,1),e=>e.status===409&&e.code==='ORGANIZATION_AUTHORIZATION_UNAVAILABLE');
 await assert.rejects(change('mapping',mapping,false,3,{...user,company_id:other,companies:[other]}),e=>e.status===404);
 await assert.rejects(change('mapping',mapping,false,3,user,''));
 await assert.rejects(changeIntegrationArchive({db,user,id:mapping,kind:'mapping',restore:false,body:{rowVersion:3,reason:'Rollback check'},audit:async()=>{throw new Error('Audit unavailable')}}),/Audit unavailable/);
 const [afterFailure]=await db.query('SELECT is_active,archived_at,row_version FROM external_code_mappings WHERE id=?',[mapping]);
 assert.equal(Number(afterFailure.is_active),1);assert.equal(afterFailure.archived_at,null);assert.equal(Number(afterFailure.row_version),3);
 const events=await db.query('SELECT record_id,action,reason FROM integration_archive_events ORDER BY rowid');
 assert.deepEqual(events.map(x=>x.action),['archived','restored','archived','restored']);assert.ok(events.every(x=>x.reason==='Fixture reason'));
 await assert.rejects(db.query('DELETE FROM integration_archive_events WHERE record_id=?',[mapping]),/append-only/);
 await assert.rejects(db.query("UPDATE integration_archive_events SET reason='changed' WHERE record_id=?",[mapping]),/append-only/);
 const auditRows=await db.query("SELECT action,target_id FROM audit_events WHERE action LIKE 'integration.%' ORDER BY rowid");assert.equal(auditRows.length,4);assert.ok(auditRows.every(x=>[mapping,connection].includes(x.target_id)));
});

test('network database archive stays closed until separately verified',async()=>{
 let touched=0;
 const db={provider:'mssql',scopedTransaction:async()=>{touched++;throw new Error('Unexpected database access')}};
 for(const kind of ['mapping','connection'])for(const restore of [false,true])for(const roles of [[],['system_admin'],['organization_admin']]){
  await assert.rejects(changeIntegrationArchive({db,user:{roles,organization_admin:true,permissions:['company.configure']},id:randomUUID(),kind,restore,body:{rowVersion:1,reason:'test'},audit:async()=>{touched++}}),e=>e.status===409&&e.code==='INTEGRATION_ARCHIVE_UNVERIFIED');
 }
 assert.equal(touched,0,'no claimed user role may bypass the network provider gate');
});

test('staged SQL archive receives the authenticated session binding from the service',async()=>{
 const user={id:randomUUID()},id=randomUUID(),sessionTokenHash='a'.repeat(64);let received;
 const db={provider:'mssql',orgArchiveIdentity:async input=>{received=input;return {id:input.id,rowVersion:2,archivedAt:'now'}}};
 assert.equal((await changeIntegrationArchive({db,user,sessionTokenHash,id,kind:'mapping',restore:false,body:{rowVersion:1,reason:'  test  '}})).rowVersion,2);
 assert.deepEqual(received,{user,sessionTokenHash,id,kind:'mapping',restore:false,rowVersion:1,reason:'test'});
 await assert.rejects(changeIntegrationArchive({db,user,sessionTokenHash,id,kind:'mapping',restore:false,body:{rowVersion:1,reason:'test',sessionTokenHash:'forged'}}));
});
