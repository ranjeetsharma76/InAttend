import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizedCompanyScope,withPostgresCompanyScope,withMssqlCompanyScope,createScopedTransaction} from '../server/db-tenant-scope.js';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const identity=company_id=>({company_id,companies:[company_id]});
function pool(failRollback=false){const clients=[];return {clients,async connect(){const c={calls:[],released:[],scope:'',async query(sql,args){this.calls.push([sql,args]);if(failRollback&&sql==='ROLLBACK')throw Error('rollback failed');if(sql.includes('true)')&&args)this.scope=args[0];if(sql.includes('current_setting'))return {rows:[{company_id:this.scope}]};return {rows:[]}},release(destroy){this.released.push(destroy)}};clients.push(c);return c}}}
test('scoped PostgreSQL transactions reject unauthorized company selections',async()=>{
 assert.throws(()=>authorizedCompanyScope({company_id:a,companies:[b]}),/authorization/);
 const db=pool();await assert.rejects(withPostgresCompanyScope(db,{company_id:a,companies:[b]},async()=>{}),/authorization/);assert.equal(db.clients.length,0);
});
test('scoped PostgreSQL transactions bind separate connections and clear context transactionally',async()=>{
 const db=pool();await Promise.all([a,b].map(id=>withPostgresCompanyScope(db,identity(id),async conn=>{await conn.query('SELECT 1')})));
 for(const [i,id] of [a,b].entries()){const c=db.clients[i];assert.match(c.calls[0][0],/set_config.*false/);assert.equal(c.calls[1][0],'BEGIN');assert.deepEqual(c.calls[2][1],[id]);assert.match(c.calls[2][0],/set_config.*true/);assert.equal(c.calls.at(-2)[0],'COMMIT');assert.match(c.calls.at(-1)[0],/set_config.*false/);assert.deepEqual(c.released,[undefined])}
});
test('scoped PostgreSQL failures roll back and discard a connection if rollback fails',async()=>{
 for(const broken of [false,true]){const db=pool(broken);await assert.rejects(withPostgresCompanyScope(db,identity(a),async()=>{throw Error('operation failed')}),/operation failed/);const c=db.clients[0];assert.ok(c.calls.some(call=>call[0]==='ROLLBACK'));if(!broken)assert.match(c.calls.at(-1)[0],/set_config.*false/);assert.deepEqual(c.released,[broken?true:undefined])}
});
test('PostgreSQL scrubs a contaminated session before and after scoped work',async()=>{
 let session=b,local=null;const released=[];
 const client={async query(sql,args){
  if(sql.includes("'', false")){session='';return}
  if(sql.includes('current_setting'))return {rows:[{company_id:local||session}]};
  if(sql.includes('true)')){local=args[0];return}
  if(sql==='COMMIT'||sql==='ROLLBACK'){local=null;return}
  if(sql==='BEGIN')return;
  if(sql==='contaminate'){session=b;return}
  if(sql==='scope')return local||session;
 },release(destroy){released.push(destroy)}};
 const db={async connect(){return client}};
 await withPostgresCompanyScope(db,identity(a),async conn=>{assert.equal(await conn.query('scope'),a);await conn.query('contaminate')});
 assert.equal(session,'');assert.deepEqual(released,[undefined]);
});
test('PostgreSQL discards a connection if final scope cleanup fails',async()=>{
 let clears=0;const released=[];
 const client={async query(sql){if(sql.includes("'', false")&&++clears===2)throw Error('cleanup failed');if(sql.includes('current_setting'))return {rows:[{company_id:a}]}},release(destroy){released.push(destroy)}};
 const result=await withPostgresCompanyScope({async connect(){return client}},identity(a),async()=>42);
 assert.equal(result,42);assert.deepEqual(released,[true]);
});
test('PostgreSQL scope change aborts and rolls back before commit',async()=>{
 const db=pool();
 await assert.rejects(withPostgresCompanyScope(db,identity(a),async conn=>{conn.scope=b}),/scope changed/);
 const client=db.clients[0];assert.ok(client.calls.some(call=>call[0]==='ROLLBACK'));assert.ok(!client.calls.some(call=>call[0]==='COMMIT'));assert.deepEqual(client.released,[undefined]);
});
test('scoped SQL Server transactions pin context and close their isolated pool',async()=>{
 for(const fail of [false,true]){
  const calls=[];
  class Pool {async connect(){calls.push('connect')} async close(){calls.push('close')}}
  class Transaction {async begin(){calls.push('begin')} async commit(){calls.push('commit')} async rollback(){calls.push('rollback')}}
  class Request {input(_key,value){this.value=value;return this} async query(sql){assert.match(sql,/@read_only=1/);calls.push(this.value)}}
  const action=withMssqlCompanyScope({},identity(a),async()=>{if(fail)throw Error('operation failed');return 1},{ConnectionPool:Pool,Transaction,Request});
  if(fail)await assert.rejects(action,/operation failed/);else assert.equal(await action,1);
  assert.deepEqual(calls,['connect','begin',a,fail?'rollback':'commit','close']);
 }
});
test('SQL Server does not run a scoped operation if context binding fails',async()=>{
 const calls=[];
 class Pool{async connect(){calls.push('connect')}async close(){calls.push('close')}}
 class Transaction{async begin(){calls.push('begin')}async rollback(){calls.push('rollback')}}
 class Request{input(){return this}async query(){throw Error('scope binding failed')}}
 await assert.rejects(withMssqlCompanyScope({},identity(a),async()=>{calls.push('operation')},{ConnectionPool:Pool,Transaction,Request}),/scope binding failed/);
 assert.deepEqual(calls,['connect','begin','rollback','close']);
});

test('scoped query callbacks use the authorized transaction connection',async()=>{
 const db=pool(),connections=[];
 const scoped=createScopedTransaction({provider:'postgres',pool:db,execute:async(conn,sql,args)=>{connections.push(conn);return [sql,args]}});
 const result=await scoped(identity(a),q=>q('SELECT ?', [a]));
 assert.deepEqual(result,['SELECT ?',[a]]);assert.equal(connections[0],db.clients[0]);
 assert.equal(db.clients[0].calls.at(-2)[0],'COMMIT');
 await assert.rejects(scoped({company_id:a,companies:[b]},async()=>{}),/authorization/);
 assert.equal(db.clients.length,1);
});
test('SQLite scoped transactions validate company authorization before execution',async()=>{
 let calls=0;const scoped=createScopedTransaction({provider:'sqlite',transaction:async fn=>{calls++;return fn(()=>42)}});
 await assert.rejects(scoped({company_id:a,companies:[b]},()=>{}),/authorization/);
 assert.equal(await scoped(identity(a),q=>q()),42);assert.equal(calls,1);
});
test('SQL Server scoped query callbacks use the context-bound transaction',async()=>{
 const events=[];let active;
 class Pool{async connect(){} async close(){events.push('closed')}}
 class Transaction{constructor(){active=this} async begin(){events.push('begin')} async commit(){events.push('commit')} async rollback(){events.push('rollback')}}
 class Request{input(_key,value){this.value=value;return this} async query(){events.push(this.value)}}
 const scoped=createScopedTransaction({provider:'mssql',connectionConfig:{},driver:{ConnectionPool:Pool,Transaction,Request},execute:async(conn,sql,args)=>{assert.equal(conn,active);events.push([sql,args]);return []}});
 await scoped(identity(a),q=>q('SELECT ?', [a]));
 assert.deepEqual(events,['begin',a,['SELECT ?',[a]],'commit','closed']);
 events.length=0;
 await assert.rejects(scoped(identity(a),async()=>{throw Error('failure')}),/failure/);
 assert.deepEqual(events,['begin',a,'rollback','closed']);
});
test('SQL Server pooled scoped transactions reuse pool without closing and use idempotent read-only binding',async()=>{
 const events=[];const sharedPool={async close(){events.push('closed')}};
 class Transaction{async begin(){events.push('begin')} async commit(){events.push('commit')} async rollback(){events.push('rollback')}}
 class Request{input(_key,value){this.value=value;return this} async query(sql){assert.match(sql,/IF @cur IS NULL.*@read_only=1.*ELSE IF LOWER\(@cur\)<>LOWER\(@companyId\)/i);events.push(['bind',this.value])}}
 const poolFor=async(_cfg,company)=>{events.push(['pool',company]);return sharedPool};
 const upper=a.toUpperCase();
 const result=await withMssqlCompanyScope({},identity(upper),async()=>'ok',{Transaction,Request},poolFor);
 assert.equal(result,'ok');
 assert.deepEqual(events,[['pool',upper],'begin',['bind',a.toLowerCase()],'commit']);
});
