import test from 'node:test';
import assert from 'node:assert/strict';
import mssql from 'mssql';
import {createCompanyConnectionResolver} from '../server/db-company-connections.js';
import {createScopedTransaction,requireTrustedTenantForTransactions} from '../server/db-tenant-scope.js';
import {parseCompanyConnectionConfig} from '../shared/companyConnectionConfig.js';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const identity=company_id=>({company_id,companies:[company_id]});
const pg=(user,db='workforce')=>`postgresql://${user}:example-secret@localhost:5432/${db}?sslmode=require`;
const ms=(user,db='workforce')=>`Server=localhost,1433;Database=${db};User Id=${user};Password=example-secret;Encrypt=true;TrustServerCertificate=true`;
const parseMssql=mssql.ConnectionPool.parseConnectionString.bind(mssql.ConnectionPool);

test('trusted application transactions reject missing tenant before accessing the database',async()=>{
 let calls=0;const transaction=async()=>{calls++;return 'ok'};
 const trusted=requireTrustedTenantForTransactions(transaction,true);
 for(const tenant_id of [undefined,null,'','  '])
  await assert.rejects(trusted({company_id:a,companies:[a],tenant_id},async()=>{}),/Verified tenant identity/);
 assert.equal(calls,0);
 assert.equal(await trusted({company_id:a,companies:[a],tenant_id:b},async()=>{}),'ok');
 assert.equal(await requireTrustedTenantForTransactions(transaction,false)({company_id:a,companies:[a]},async()=>{}),'ok');
 assert.equal(calls,2);
});

test('duplicate or malformed company connection keys fail closed without exposing values',()=>{
 for(const key of [a,a.toUpperCase(),`\\u0031${a.slice(1)}`]){
  const raw=`{"${a}":"private-first","${key}":"private-second"}`;
  assert.throws(()=>createCompanyConnectionResolver({provider:'mssql',baseUrl:ms('base'),raw,parseMssql}),error=>!error.message.includes('private'));
 }
});
test('company config recognizes escaped keys and rejects ambiguous or non-string entries',()=>{
 const letters='abcdefab-cdef-4abc-8abc-abcdefabcdef';
 assert.deepEqual({...parseCompanyConnectionConfig(` { "${letters.toUpperCase()}" : "test\\nvalue" } `)},{[letters]:'test\nvalue'});
 for(const raw of [`{"${letters}":"x","${letters.toUpperCase()}":"y"}`,'{}','[]',`{"${a}":null}`,`{"${a}":"x",}`,`{"${a}":"x"} trailing`])
  assert.throws(()=>parseCompanyConnectionConfig(raw),/invalid/);
});

for(const [provider,make] of [['postgres',pg],['mssql',ms]])test(`${provider} routes authorized companies to distinct database logins`,()=>{
 const baseUrl=make('bootstrap'),raw=JSON.stringify({[a]:make('company_a'),[b]:make('company_b')});
 const resolve=createCompanyConnectionResolver({provider,baseUrl,raw,parseMssql});
 assert.equal(resolve(identity(a)),make('company_a'));assert.equal(resolve(identity(b)),make('company_b'));
 const ids=resolve.companyIds();assert.deepEqual(ids,[a,b]);ids.pop();assert.deepEqual(resolve.companyIds(),[a,b]);
 assert.throws(()=>resolve({company_id:a,companies:[b]}),/authorization/);
 assert.throws(()=>resolve(identity('33333333-3333-4333-8333-333333333333')),error=>error.status===503);
 for(const invalid of [{[a]:make('bootstrap')},{[a]:make('company_a','other')},{[a]:make('shared'),[b]:make('shared')}]){
  assert.throws(()=>createCompanyConnectionResolver({provider,baseUrl,raw:JSON.stringify(invalid),parseMssql}),error=>!error.message.includes('example-secret'));
 }
});

test('company connection selection happens only after identity authorization',async()=>{
 let selections=0;const selected=[];
 const scoped=createScopedTransaction({provider:'postgres',resolveCompanyConnection:()=>{selections++;return 'company-connection'},postgresPoolFor:config=>{
  selected.push(config);return {async connect(){let scope='';return {async query(sql,args){if(sql.includes('true)')&&args)scope=args[0];if(sql.includes('current_setting'))return {rows:[{company_id:scope}]};return {rows:[]}},release(){}}}};
 },execute:async(_connection,sql,args)=>sql.includes('inattend_company_scope_authorized')?[{authorized:true}]:[sql,args]});
 await assert.rejects(scoped({company_id:a,companies:[b]},async()=>{}),/authorization/);assert.equal(selections,0);
 assert.deepEqual(await scoped(identity(a),q=>q('SELECT ?', [a])),['SELECT ?',[a]]);
 assert.deepEqual(selected,['company-connection']);
});

test('configured PostgreSQL and SQL Server principals must pass the database grant check',async()=>{
 for(const provider of ['postgres','mssql'])for(const allowed of [false,true]){
  let ran=false,rolledBack=false;
  const client={async query(sql,args){if(sql.includes('current_setting'))return {rows:[{company_id:a}]};return {rows:[]}},release(){}};
  class Pool{async connect(){return client}async close(){}}
  class Transaction{async begin(){}async commit(){}async rollback(){rolledBack=true}}
  class Request{input(){return this}async query(){}}
  const scoped=createScopedTransaction({provider,resolveCompanyConnection:()=> 'configured',postgresPoolFor:()=>({connect:async()=>client}),driver:{ConnectionPool:Pool,Transaction,Request},execute:async(_c,sql)=>sql.includes('inattend_company_scope_authorized')?(allowed?[{authorized:provider==='postgres'?true:1}]:[]):[]});
  const action=scoped(identity(a),async()=>{ran=true});
  if(allowed)await action;else await assert.rejects(action,/principal is not authorized/);
  assert.equal(ran,allowed);
  if(provider==='mssql'&&!allowed)assert.equal(rolledBack,true);
 }
});

test('tenant-bound transactions require a company principal and reject ungranted tenants before work',async()=>{
 for(const allowed of [false,true]){
  let ran=false;
  const client={async query(sql,args){if(sql.includes('current_setting'))return {rows:[{company_id:a}]};return {rows:[]}},release(){}};
  const scoped=createScopedTransaction({provider:'postgres',resolveCompanyConnection:()=> 'configured',postgresPoolFor:()=>({connect:async()=>client}),execute:async(_c,sql)=>sql.includes('inattend_company_scope_authorized')?[{authorized:true}]:sql.includes('inattend_tenant_scope_authorized')?[{authorized:allowed}]:[]});
  const action=scoped({company_id:a,companies:[a],tenant_id:b},async()=>{ran=true});
  if(allowed)await action;else await assert.rejects(action,/not authorized for this tenant/);
  assert.equal(ran,allowed);
 }
 const noPrincipal=createScopedTransaction({provider:'postgres',transaction:async fn=>fn(),execute:async()=>[]});
 await assert.rejects(noPrincipal({company_id:a,companies:[a],tenant_id:b},async()=>{}),/configured company principal/);
 const sqlite=createScopedTransaction({provider:'sqlite',transaction:async fn=>fn()});
 await assert.rejects(sqlite({company_id:a,companies:[a],tenant_id:b},async()=>{}),/network database principal/);
});
