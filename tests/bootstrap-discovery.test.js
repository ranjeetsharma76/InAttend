import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {bootstrapCount,discover,DISCOVERY_QUERIES} from '../server/bootstrap-discovery.js';
import {openDatabase} from '../server/database.js';
import {resolveAccess} from '../server/access.js';
import {runScheduledMaintenanceTick} from '../server/scheduler.js';
import {runDigestTick} from '../server/modules/digest/configRoutes.js';
import {runWhatsAppTick} from '../server/modules/digest/whatsappRoutes.js';
import {checkMissingFileDeadMansSwitch} from '../server/modules/integrations/sftpSyncEngine.js';

test('discovery accepts only fixed identifier queries and never falls back after an error',async()=>{
 let fallback=false;
 const db={bootstrapQuery:async()=>{throw Error('bootstrap unavailable')},query:async()=>{fallback=true;return []}};
 await assert.rejects(discover(db,'session',['hash','now']),/bootstrap unavailable/);
 assert.equal(fallback,false);
 for(const invalid of ['constructor','toString','SELECT * FROM users'])assert.throws(()=>discover(db,invalid),/Unknown bootstrap/);
 assert.ok(Object.values(DISCOVERY_QUERIES).every(sql=>/^SELECT\b/.test(sql)&&!sql.includes('password_hash')));
});

test('bootstrap aggregate counts fail closed for malformed or unavailable results',async()=>{
 for(const result of [[],[{}],[{count:null}],[{count:''}],[{count:-1}],[{count:'1.5'}],[{count:0},{count:0}]]){
  await assert.rejects(bootstrapCount({bootstrapQuery:async()=>result},'userCount'),/Invalid bootstrap count/);
 }
 assert.equal(await bootstrapCount({bootstrapQuery:async()=>[{count:'12'}]},'userCount'),12);
 await assert.rejects(bootstrapCount({bootstrapQuery:async()=>{throw Error('denied')}},'userCount'),/denied/);
 for(const provider of ['postgres','mssql'])for(const separate of [true,false])for(const operation of ['userCount','activeSystemAdmins']){
  let queried=false;
  const db={provider,bootstrapIsSeparate:separate,bootstrapQuery:async()=>{queried=true;return [{count:0}]},query:async()=>{queried=true;return [{count:0}]}};
  await assert.rejects(bootstrapCount(db,operation),/count visibility is not verified/);
  assert.equal(queried,false);
 }
});

test('email recovery needs only its documented join columns and respects company links',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE source_users(id TEXT, company_id TEXT, status TEXT);
   CREATE TABLE source_accounts(user_id TEXT, company_id TEXT, employee_id TEXT);
   CREATE TABLE source_employees(id TEXT, company_id TEXT, email TEXT);
   CREATE VIEW users AS SELECT id, company_id, status FROM source_users;
   CREATE VIEW employee_accounts AS SELECT user_id, company_id, employee_id FROM source_accounts;
   CREATE VIEW employees AS SELECT id, company_id, email FROM source_employees;
   INSERT INTO source_users VALUES ('u1','c1','Active'),('u2','c2','Active'),('u3','c1','Inactive');
   INSERT INTO source_accounts VALUES ('u1','c1','e1'),('u2','c2','e1'),('u3','c1','e3');
   INSERT INTO source_employees VALUES ('e1','c1','one@example.invalid'),('e3','c1','inactive@example.invalid');`);
  const recovery=db.prepare(DISCOVERY_QUERIES.recoveryEmail);
  assert.deepEqual(recovery.all('one@example.invalid').map(row=>({...row})),[{id:'u1',company_id:'c1'}]);
  assert.deepEqual(recovery.all('inactive@example.invalid'),[]);
  db.exec('DROP VIEW employees; CREATE VIEW employees AS SELECT id, company_id FROM source_employees');
  assert.throws(()=>db.prepare(DISCOVERY_QUERIES.recoveryEmail),/email/);
 }finally{db.close()}
});

test('role and scheduler discovery use the fixed bootstrap interface',async()=>{
 const company='11111111-1111-4111-8111-111111111111',seen=[];
 const db={bootstrapQuery:async operation=>{seen.push(operation);return []},
  query:async()=>{throw Error('shared connection must not be used')},
  scopedTransaction:async(_identity,fn)=>fn(async()=>[])};
 await resolveAccess(db,{get:()=>''},{id:'user',company_id:company,role:'employee'});
 await runScheduledMaintenanceTick(db);await runDigestTick(db);await runWhatsAppTick(db);
 assert.deepEqual(seen,['roleCompanies','companies','digestEmail','digestWhatsapp']);
});

test('integration candidate discovery uses fixed bootstrap operations and company filters',async()=>{
 const company='11111111-1111-4111-8111-111111111111',tenant='22222222-2222-4222-8222-222222222222',seen=[];
 const db={bootstrapQuery:async(operation,args)=>{seen.push([operation,args]);return []},query:async()=>{throw Error('unexpected shared query')}};
 await checkMissingFileDeadMansSwitch(db);
 await checkMissingFileDeadMansSwitch(db,{companyId:company,tenantId:tenant});
 assert.deepEqual(seen,[['sftpCandidates',[]],['sftpCompanyCandidates',[company,tenant]]]);
});

test('bootstrap connection rejects reused identities and unsupported providers without connecting',async()=>{
 const base='postgres://main:test-secret@localhost:5432/test';
 await assert.rejects(openDatabase({provider:'sqlite',sqlitePath:':memory:',bootstrapUrl:base}),/require PostgreSQL or SQL Server/);
 await assert.rejects(openDatabase({provider:'postgres',url:base,bootstrapUrl:base}),/distinct logins/);
 const company='11111111-1111-4111-8111-111111111111';
 const companyUrl='postgres://company:test-secret@localhost:5432/test';
 await assert.rejects(openDatabase({provider:'postgres',url:base,companyConnections:JSON.stringify({[company]:companyUrl}),bootstrapUrl:companyUrl}),/distinct logins/);
 await assert.rejects(openDatabase({provider:'postgres',url:base,bootstrapUrl:'postgres://boot:test-secret@localhost:5432/other'}),/same database/);
});

test('SQLite fallback exposes only named discovery operations',async()=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  assert.deepEqual(await db.bootstrapQuery('companies'),[]);
  assert.throws(()=>db.bootstrapQuery('constructor'),/Unknown bootstrap/);
 }finally{await db.close()}
});
