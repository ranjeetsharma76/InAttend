import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {rosterIdentityMigration} from '../server/modules/attendance/rosterIdentityMigration.js';

test('identity migration backfills cancelled and active rosters and tracks new identities',async()=>{
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
 try{
  db.exec('CREATE TABLE companies(id TEXT PRIMARY KEY); CREATE TABLE employees(id TEXT PRIMARY KEY); CREATE TABLE shift_rosters(id TEXT PRIMARY KEY,company_id TEXT NOT NULL,employee_id TEXT NOT NULL,shift_date TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL); INSERT INTO companies VALUES (\'c\'); INSERT INTO employees VALUES (\'e\'),(\'other\'); INSERT INTO shift_rosters VALUES (\'old\',\'c\',\'e\',\'2026-12-21\',\'Cancelled\',\'2026-01-01\'),(\'active\',\'c\',\'e\',\'2026-12-22\',\'Published\',\'2026-01-01\')');
  const q=async sql=>db.exec(sql);
  for(const sql of rosterIdentityMigration.statements)await q(sql);
  await rosterIdentityMigration.run(q,'sqlite');
  assert.deepEqual(db.prepare('SELECT id FROM roster_identities ORDER BY id').all().map(r=>r.id),['active','old']);
  db.exec("INSERT INTO shift_rosters VALUES ('new','c','e','2026-12-23','Draft','2026-01-02')");
  assert.equal(db.prepare("SELECT employee_id FROM roster_identities WHERE id='new'").get().employee_id,'e');
  db.exec("UPDATE shift_rosters SET shift_date='2026-12-24' WHERE id='new'");
  assert.throws(()=>db.exec("UPDATE shift_rosters SET employee_id='other' WHERE id='new'"),/immutable/);
  assert.throws(()=>db.exec("UPDATE roster_identities SET employee_id='other' WHERE id='new'"),/immutable/);
  assert.throws(()=>db.exec("DELETE FROM roster_identities WHERE id='old'"),/immutable/);
 }finally{db.close()}
});
