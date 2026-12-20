import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {backfillSqliteModuleFlags} from '../server/modules/flags/sqliteFlagBackfill.js';
import {createSqliteFlagCheckpoint,rollbackSqliteFlags} from '../server/modules/flags/sqliteFlagCheckpoint.js';
import {flagCheckpointMigration} from '../server/modules/attendance/flagCheckpointMigration.js';

async function fixture(){
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const company=randomUUID(),tenant=randomUUID(),now='2026-12-01T00:00:00Z';
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Company',now]);
 await db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[tenant,'Tenant','Active',now]);
 await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'operator',now]);
 await db.query('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?)',['flag',company,company,'MOD_LEAVE',1,1,1,now]);
 await backfillSqliteModuleFlags(db,{apply:true,actorId:'operator',reason:'backfill'});
 return {db,company,tenant,now};
}
const opts={actorId:'operator',reason:'preview rollback'};

test('checkpoint is immutable and rollback preserves versioned v2 changes and audit',async()=>{
 const {db,company,tenant,now}=await fixture();
 try{
  const cp=await createSqliteFlagCheckpoint(db,opts);assert.equal(cp.flags,1);
  await assert.rejects(db.query('UPDATE module_flag_cutover_checkpoints SET reason=? WHERE id=?',['changed',cp.checkpointId]),/immutable/);
  await assert.rejects(db.query('DELETE FROM module_flag_cutover_checkpoints WHERE id=?',[cp.checkpointId]),/immutable/);
  await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=0,row_version=2 WHERE id=?',['flag']);
  await db.query('INSERT INTO tenant_module_flags_v2(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?)',['new',tenant,company,'MOD_ANALYTICS',1,1,1,now]);
  assert.deepEqual(await rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),{checkpointId:cp.checkpointId,flagsRestored:2});
  const rows=await db.query('SELECT id,tenant_id,is_enabled,row_version FROM tenant_module_flags ORDER BY id');
  assert.deepEqual(rows.map(r=>[r.id,r.tenant_id,r.is_enabled,r.row_version]),[['flag',company,0,2],['new',company,1,1]]);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_audit'))[0].n,2);
  await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),/already been rolled back/);
  await assert.rejects(db.query('DELETE FROM module_flag_cutover_events WHERE checkpoint_id=?',[cp.checkpointId]),/immutable/);
 }finally{await db.close()}
});

test('rollback refuses stale source, missing rows, changed membership, audit and unversioned edits',async()=>{
 for(const mutation of ['source','delete','version','membership','audit']){
  const {db,tenant,now}=await fixture();
  try{
   const cp=await createSqliteFlagCheckpoint(db,opts);
   if(mutation==='source')await db.query('UPDATE tenant_module_flags SET is_enabled=0 WHERE id=?',['flag']);
   if(mutation==='delete')await db.query('DELETE FROM tenant_module_flags_v2 WHERE id=?',['flag']);
   if(mutation==='version')await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=0 WHERE id=?',['flag']);
   if(mutation==='membership'){
    const other=randomUUID();await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[other,'Other',now]);
    await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[other,tenant,'operator',now]);
   }
   if(mutation==='audit')await db.query('INSERT INTO module_flag_audit(id,tenant_id,actor_person_id,actor_name,actor_role,before_json,after_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),tenant,'actor','Actor','admin','{}','{}','test',now]);
   await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),/changed since|deletion cannot|newer row version|audit history requires/);
   assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_cutover_events'))[0].n,0);
  }finally{await db.close()}
 }
});

test('rollback audit failure atomically restores the pre-rollback state',async()=>{
 const {db}=await fixture();
 try{
  const cp=await createSqliteFlagCheckpoint(db,opts);
  await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=0,row_version=2 WHERE id=?',['flag']);
  const original=db.transaction;db.transaction=fn=>original(q=>fn(async(sql,args)=>{if(sql.startsWith('INSERT INTO module_flag_audit'))throw Error('audit unavailable');return q(sql,args)}));
  await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),/audit unavailable/);db.transaction=original;
  assert.equal((await db.query('SELECT is_enabled FROM tenant_module_flags WHERE id=?',['flag']))[0].is_enabled,1);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_cutover_events'))[0].n,0);
 }finally{await db.close()}
});

test('paired checkpoint migrations are additive and immutable',async()=>{
 for(const provider of ['postgres','mssql']){
  const batches=[];await flagCheckpointMigration.run(async sql=>batches.push(sql),provider);
  const sql=batches.join('\n');assert.match(sql,/module_flag_cutover_checkpoints/i);assert.match(sql,/immutable/i);
  assert.doesNotMatch(sql,/DROP\s+(?:TABLE|CONSTRAINT)|GRANT\s+/i);
 }
});
