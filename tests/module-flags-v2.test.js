import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {moduleFlagsV2Migration} from '../server/modules/attendance/moduleFlagsV2Migration.js';

test('staged flags accept distinct tenant IDs and reject cross-tenant company overrides',async()=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  const company=randomUUID(),tenant=randomUUID(),otherTenant=randomUUID(),now='2026-12-01T00:00:00Z';
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Company',now]);
  for(const id of [tenant,otherTenant])await db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[id,id,'Active',now]);
  await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'operator',now]);
  const insert=(id,tid,cid,key)=>db.query('INSERT INTO tenant_module_flags_v2(id,tenant_id,company_id,module_key,updated_at) VALUES(?,?,?,?,?)',[id,tid,cid,key,now]);
  await insert('shared',tenant,null,'MOD_LEAVE');await insert('company',tenant,company,'MOD_LEAVE');
  await assert.rejects(insert('wrong-company',otherTenant,company,'MOD_LEAVE'));
  await assert.rejects(insert('missing-tenant',randomUUID(),null,'MOD_LEAVE'));
  await assert.rejects(insert('duplicate',tenant,company,'MOD_LEAVE'));
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags_v2'))[0].n,2);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM tenant_module_flags'))[0].n,0);
 }finally{await db.close()}
});

test('paired flag staging migrations preserve the legacy table and create no public grants',async()=>{
 for(const provider of ['postgres','mssql']){
  const batches=[];await moduleFlagsV2Migration.run(async sql=>batches.push(sql),provider);
  const sql=batches.join('\n');assert.match(sql,/tenant_module_flags_v2/);
  assert.match(sql,/REFERENCES\s+(?:public|dbo)\.inattend_tenants/i);
  assert.match(sql,/FOREIGN KEY\s*\(company_id,tenant_id\)/i);
  assert.doesNotMatch(sql,/DROP\s+(?:TABLE|CONSTRAINT)|GRANT\s+/i);
 }
});
