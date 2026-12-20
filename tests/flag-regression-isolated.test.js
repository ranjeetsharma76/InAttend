import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {backfillSqliteModuleFlags} from '../server/modules/flags/sqliteFlagBackfill.js';
import {createSqliteFlagCheckpoint,rollbackSqliteFlags} from '../server/modules/flags/sqliteFlagCheckpoint.js';

// Minimal synthetic schema created only in memory; no application migration runner.
function fixture(){
 const sql=new DatabaseSync(':memory:');
 const fields=`id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,company_id TEXT,module_key TEXT NOT NULL,
  is_entitled INTEGER NOT NULL,is_enabled INTEGER NOT NULL,mode_code TEXT,effective_from TEXT,
  disabled_reason TEXT,row_version INTEGER NOT NULL,updated_by TEXT,updated_at TEXT NOT NULL`;
 sql.exec(`CREATE TABLE companies(id TEXT PRIMARY KEY);
  CREATE TABLE inattend_tenants(id TEXT PRIMARY KEY,status TEXT);
  CREATE TABLE inattend_company_tenants(company_id TEXT PRIMARY KEY,tenant_id TEXT);
  CREATE TABLE tenant_module_flags(${fields});CREATE TABLE tenant_module_flags_v2(${fields});
  CREATE TABLE audit_events(id TEXT,company_id TEXT,actor_id TEXT,action TEXT,target_id TEXT,occurred_at TEXT);
  CREATE TABLE module_flag_audit(id TEXT,tenant_id TEXT,company_id TEXT,actor_person_id TEXT,actor_name TEXT,actor_role TEXT,before_json TEXT,after_json TEXT,reason TEXT,created_at TEXT);
  CREATE TABLE module_flag_cutover_checkpoints(id TEXT,actor_id TEXT,reason TEXT,legacy_json TEXT,staged_json TEXT,membership_json TEXT,created_at TEXT);
  CREATE TABLE module_flag_cutover_events(id TEXT,checkpoint_id TEXT,event_type TEXT,actor_id TEXT,reason TEXT,details_json TEXT,created_at TEXT);
  INSERT INTO companies VALUES ('company'); INSERT INTO inattend_tenants VALUES ('tenant','Active');
  INSERT INTO inattend_company_tenants VALUES ('company','tenant');
  INSERT INTO tenant_module_flags VALUES ('flag','company','company','MOD_LEAVE',1,1,NULL,'2026-01-01',NULL,1,NULL,'2026-01-01T00:00:00.123456Z');`);
 const query=async(statement,args=[])=>{
  const prepared=sql.prepare(statement);
  return /^\s*SELECT\b/i.test(statement)?prepared.all(...args):prepared.run(...args);
 };
 const db={provider:'sqlite',query,transaction:async fn=>{
  sql.exec('BEGIN IMMEDIATE');try{const result=await fn(query);sql.exec('COMMIT');return result}
  catch(error){sql.exec('ROLLBACK');throw error}
 }};
 return {db,sql};
}
const opts={actorId:'operator',reason:'isolated regression'};

test('in-memory backfill, checkpoint and rollback preserve source values and audit changes',async()=>{
 const {db,sql}=fixture();
 try{
  assert.deepEqual(await backfillSqliteModuleFlags(db),{sourceRows:1,alreadyCopied:0,toCopy:1,applied:0});
  assert.equal((await backfillSqliteModuleFlags(db,{...opts,apply:true})).applied,1);
  assert.equal((await backfillSqliteModuleFlags(db,{...opts,apply:true})).applied,0);
  assert.equal((await db.query('SELECT updated_at FROM tenant_module_flags_v2'))[0].updated_at,'2026-01-01T00:00:00.123456Z');
  const cp=await createSqliteFlagCheckpoint(db,opts);
  await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=0,row_version=2 WHERE id=?',['flag']);
  assert.equal((await rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId})).flagsRestored,1);
  const [restored]=await db.query('SELECT is_enabled,row_version,effective_from,updated_at FROM tenant_module_flags');
  assert.deepEqual({...restored},{is_enabled:0,row_version:2,effective_from:'2026-01-01',updated_at:'2026-01-01T00:00:00.123456Z'});
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_audit'))[0].n,1);
  await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),/already been rolled back/);
 }finally{sql.close()}
});

test('in-memory audit failure rolls back a partial backfill or rollback',async()=>{
 const {db,sql}=fixture();
 try{
  sql.exec("CREATE TRIGGER reject_backfill BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  await assert.rejects(backfillSqliteModuleFlags(db,{...opts,apply:true}),/audit unavailable/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,0);
  sql.exec('DROP TRIGGER reject_backfill');
  await backfillSqliteModuleFlags(db,{...opts,apply:true});const cp=await createSqliteFlagCheckpoint(db,opts);
  await db.query('UPDATE tenant_module_flags_v2 SET is_enabled=0,row_version=2 WHERE id=?',['flag']);
  sql.exec("CREATE TRIGGER reject_rollback BEFORE INSERT ON module_flag_audit BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),/audit unavailable/);
  assert.equal((await db.query('SELECT is_enabled FROM tenant_module_flags'))[0].is_enabled,1);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_cutover_events'))[0].n,0);
 }finally{sql.close()}
});

test('in-memory rollback rejects stale legacy data before changing flags or events',async()=>{
 const {db,sql}=fixture();
 try{
  await backfillSqliteModuleFlags(db,{...opts,apply:true});const cp=await createSqliteFlagCheckpoint(db,opts);
  await db.query('UPDATE tenant_module_flags SET is_enabled=0 WHERE id=?',['flag']);
  await assert.rejects(rollbackSqliteFlags(db,{...opts,checkpointId:cp.checkpointId}),/Legacy flags changed/);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM module_flag_cutover_events'))[0].n,0);
 }finally{sql.close()}
});
