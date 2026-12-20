import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {backfillSqliteModuleFlags} from '../server/modules/flags/sqliteFlagBackfill.js';
import {createSqliteFlagCheckpoint,rollbackSqliteFlags} from '../server/modules/flags/sqliteFlagCheckpoint.js';

const opts={actorId:'synthetic-operator',reason:'isolated fixture'};
async function fixture(){
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  assert.equal(db.sqlitePath,':memory:');
  const attached=await db.query('PRAGMA database_list');
  assert.equal(attached.length,1);assert.equal(attached[0].file,'');
  const company=randomUUID(),tenant=randomUUID(),now='2026-01-01T00:00:00.123456Z';
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Synthetic',now]);
  await db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[tenant,'Synthetic','Active',now]);
  await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'synthetic-operator',now]);
  return {db,company,tenant,now};
 }catch(error){await db.close();throw error}
}

test('migrated in-memory flags reject ambiguous values and unrepresentable checkpoint IDs',async()=>{
 const {db,company,now}=await fixture();
 try{
  await db.query('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?)',
   ['flag',company,company,'MOD_LEAVE',1,1,1,now]);
  await db.query('UPDATE tenant_module_flags SET is_enabled=? WHERE id=?',['','flag']);
  await assert.rejects(backfillSqliteModuleFlags(db,{...opts,apply:true}),/is_enabled must be/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
  await db.query('UPDATE tenant_module_flags SET is_enabled=1 WHERE id=?',['flag']);
  await db.query('UPDATE tenant_module_flags SET id=? WHERE id=?',['x'.repeat(65),'flag']);
  await backfillSqliteModuleFlags(db,{...opts,apply:true});
  await assert.rejects(createSqliteFlagCheckpoint(db,opts),/cannot be represented safely/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_cutover_checkpoints'))[0].n,0);
 }finally{await db.close()}
});

test('migrated immutable old-format checkpoints are preserved and rollback fails closed',async()=>{
 const {db,company,tenant,now}=await fixture();
 try{
  await db.query('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(?,?,?,?,?,?,?,?)',
   ['flag',company,company,'MOD_LEAVE',1,1,1,now]);
  await backfillSqliteModuleFlags(db,{...opts,apply:true});
  const legacy=JSON.stringify(await db.query('SELECT * FROM tenant_module_flags'));
  const staged=JSON.stringify(await db.query('SELECT * FROM tenant_module_flags_v2'));
  const membership=JSON.stringify([{company_id:company,tenant_id:tenant}]);const id=randomUUID();
  await db.query('INSERT INTO module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at) VALUES(?,?,?,?,?,?,?)',
   [id,opts.actorId,opts.reason,legacy,staged,membership,now]);
  await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:id}),/cannot prove lossless values/);
  const [checkpoint]=await db.query('SELECT legacy_json,staged_json,membership_json FROM module_flag_cutover_checkpoints WHERE id=?',[id]);
  assert.deepEqual({...checkpoint},{legacy_json:legacy,staged_json:staged,membership_json:membership});
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_cutover_events'))[0].n,0);
  await assert.rejects(db.query('UPDATE module_flag_cutover_checkpoints SET reason=? WHERE id=?',['changed',id]),/immutable/);
 }finally{await db.close()}
});
