import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {pruneExpiredSessions} from '../server/auth-session-scope.js';

test('expired sessions are pruned only within each discovered company',async()=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  const a=randomUUID(),b=randomUUID(),now='2026-12-01T00:00:00.000Z';
  for(const id of [a,b]){
   await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[id,id,now]);
   await db.query('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[id,id,id,id,'hash','employee']);
   await db.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',[id,id,'2026-01-01T00:00:00.000Z']);
  }
  await db.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',['valid',a,'2027-01-01T00:00:00.000Z']);
  const tx=db.scopedTransaction,calls=[];
  db.scopedTransaction=(identity,fn)=>{calls.push(identity.company_id);if(identity.company_id===a)throw Error('unavailable');return tx(identity,fn)};
  const result=await pruneExpiredSessions(db,now);
  assert.deepEqual([...calls].sort(),[a,b].sort());assert.equal(result.errors.length,1);
  const rows=await db.query('SELECT token_hash FROM sessions ORDER BY token_hash');
  assert.deepEqual(rows.map(r=>r.token_hash).sort(),[a,'valid'].sort());
 }finally{await db.close()}
});

test('pruning resolves trusted tenant and skips a company when resolution fails',async()=>{
 const a=randomUUID(),b=randomUUID(),tenant=randomUUID(),seen=[];
 const db={trustedTenantRouting:true,query:async()=>[{id:a},{id:b}],
  resolveTrustedCompanyTenant:async identity=>{if(identity.company_id===a)throw Error('unavailable');return tenant},
  scopedTransaction:async(identity,fn)=>{seen.push(identity);return fn(async(sql,args)=>{
   assert.match(sql,/DELETE FROM sessions/);assert.equal(args[1],b);
  })}};
 const result=await pruneExpiredSessions(db,'2026-12-01T00:00:00.000Z');
 assert.equal(result.errors.length,1);assert.equal(seen.length,1);assert.equal(seen[0].tenant_id,tenant);
});
