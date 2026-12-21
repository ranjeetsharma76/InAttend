import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';

test('audit event inserts remain available while updates and deletes are rejected',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});t.after(()=>db.close());
 const company=randomUUID(),user=randomUUID(),id=randomUUID(),now=new Date().toISOString();
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Fixture',now]);
 await db.query('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[user,company,'audit-test','Fixture','not-a-password','employee']);
 await db.query('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[id,company,user,'fixture.created',id,now]);
 await assert.rejects(db.query('UPDATE audit_events SET action=? WHERE id=?',['changed',id]),/audit events are append-only/i);
 await assert.rejects(db.query('DELETE FROM audit_events WHERE id=?',[id]),/audit events are append-only/i);
 assert.equal((await db.query('SELECT action FROM audit_events WHERE id=?',[id]))[0].action,'fixture.created');
});
