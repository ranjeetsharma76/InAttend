import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {backfillSqliteModuleFlags} from '../server/modules/flags/sqliteFlagBackfill.js';
import {invalidateFlagsCache,loadMergedModuleFlags} from '../server/modules/flags/flagsCache.js';

async function fixture(){
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const company=randomUUID(),tenant=randomUUID(),now='2026-12-01T00:00:00Z';
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Company',now]);
 await db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[tenant,'Tenant','Active',now]);
 await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'operator',now]);
 for(const [id,owner] of [['shared',null],['override',company]])await db.query('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,company,owner,'MOD_LEAVE',1,1,1,now]);
 return {db,company,tenant,now};
}

test('preview backfill is atomic, audited, idempotent and leaves rollback source intact',async()=>{
 const {db,company,tenant}=await fixture();
 try{
  const source=await db.query('SELECT * FROM tenant_module_flags ORDER BY id');
  assert.deepEqual(await backfillSqliteModuleFlags(db),{sourceRows:2,alreadyCopied:0,toCopy:2,applied:0});
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
  const original=db.transaction;db.transaction=fn=>original(q=>fn(async(sql,args)=>{
   if(sql.startsWith('INSERT INTO audit_events'))throw Error('injected audit failure');return q(sql,args);
  }));
  await assert.rejects(backfillSqliteModuleFlags(db,{apply:true,actorId:'test-operator',reason:'test backfill'}),/injected audit failure/);
  db.transaction=original;
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
  assert.deepEqual(await db.query('SELECT * FROM tenant_module_flags ORDER BY id'),source);
  assert.equal((await backfillSqliteModuleFlags(db,{apply:true,actorId:'test-operator',reason:'test backfill'})).applied,2);
  const copied=await db.query('SELECT tenant_id,company_id FROM tenant_module_flags_v2 ORDER BY id');
  assert.deepEqual(copied.map(x=>x.tenant_id),[tenant,tenant]);
  assert.ok(copied.some(x=>x.company_id===company));
  assert.deepEqual(await db.query('SELECT * FROM tenant_module_flags ORDER BY id'),source);
  invalidateFlagsCache();
  const oldState=await loadMergedModuleFlags(db.query,company,company);
  const stagedQuery=(sql,args)=>db.query(sql.replace('FROM tenant_module_flags\n','FROM tenant_module_flags_v2\n'),args);
  const newState=await loadMergedModuleFlags(stagedQuery,tenant,company);
  assert.deepEqual(newState.list,oldState.list,'copied flags must preserve effective entitlement and enablement');
  invalidateFlagsCache();
  const audit=await db.query("SELECT actor_id,target_id FROM audit_events WHERE action='module_flags.preview_backfill'");
  assert.deepEqual(audit.map(x=>[x.actor_id,x.target_id]),[['test-operator','test backfill']]);
  assert.equal((await backfillSqliteModuleFlags(db,{apply:true,actorId:'test-operator',reason:'test backfill'})).applied,0);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE action='module_flags.preview_backfill'"))[0].n,1);
  await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=0 WHERE id=?',['shared']);
  await assert.rejects(backfillSqliteModuleFlags(db),/differ from the legacy source/);
  assert.deepEqual(await db.query('SELECT * FROM tenant_module_flags ORDER BY id'),source);
  await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=1 WHERE id=?',['shared']);
  await db.query('UPDATE tenant_module_flags SET is_enabled=0,row_version=row_version+1 WHERE id=?',['shared']);
  await assert.rejects(backfillSqliteModuleFlags(db,{apply:true,actorId:'test-operator',reason:'stale copy'}),/differ from the legacy source/);
  assert.equal((await db.query('SELECT is_enabled FROM tenant_module_flags WHERE id=?',['shared']))[0].is_enabled,0);
  assert.equal((await db.query('SELECT is_enabled FROM tenant_module_flags_v2 WHERE id=?',['shared']))[0].is_enabled,1);
 }finally{await db.close()}
});

test('preview backfill rejects missing mappings and unsafe multi-company shared defaults',async()=>{
 const {db,tenant,now}=await fixture();
 try{
  const other=randomUUID();await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[other,'Other',now]);
  await db.query('INSERT INTO tenant_module_flags(id,tenant_id,module_key,updated_at) VALUES(?,?,?,?)',['other',other,'MOD_LEAVE',now]);
  await assert.rejects(backfillSqliteModuleFlags(db),/Every company must have an active approved tenant mapping/);
  await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[other,tenant,'operator',now]);
  await assert.rejects(backfillSqliteModuleFlags(db),/multi-company tenant/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
 }finally{await db.close()}
});

test('empty module tables cannot hide an unassigned or suspended company',async()=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  await assert.rejects(backfillSqliteModuleFlags(db),/empty company inventory/);
  const company=randomUUID(),tenant=randomUUID(),now='2026-12-01T00:00:00Z';
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Company',now]);
  await assert.rejects(backfillSqliteModuleFlags(db),/Every company must have an active approved tenant mapping/);
  await db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[tenant,'Tenant','Suspended',now]);
  await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'operator',now]);
  await assert.rejects(backfillSqliteModuleFlags(db),/Every company must have an active approved tenant mapping/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
 }finally{await db.close()}
});

test('a single shared default cannot silently expand to another company',async()=>{
 const {db,tenant,now}=await fixture();
 try{
  const other=randomUUID();await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[other,'Other',now]);
  await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[other,tenant,'operator',now]);
  await assert.rejects(backfillSqliteModuleFlags(db,{apply:true,actorId:'operator',reason:'test'}),/multi-company tenant/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
 }finally{await db.close()}
});

test('legacy audit history is not silently lost when tenant IDs change',async()=>{
 const {db,company,now}=await fixture();
 try{
  await db.query('INSERT INTO module_flag_audit(id,tenant_id,company_id,actor_person_id,actor_name,actor_role,before_json,after_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
   [randomUUID(),company,null,'actor','Actor','admin','{}','{}','Historical change',now]);
  await assert.rejects(backfillSqliteModuleFlags(db,{apply:true,actorId:'operator',reason:'test'}),/Historical module audit records require tenant reconciliation/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_audit'))[0].n,1);
 }finally{await db.close()}
});
