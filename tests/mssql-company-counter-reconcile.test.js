import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileMssqlCompanyCounter} from '../scripts/lib/mssql-company-counter-reconcile.mjs';

function fixture({initial=1,actual=2,meta={visible:1,active_policies:0,healthy_trigger:1},auditOk=true}={}){
 let count=initial,writes=0,audits=0;
 const transaction=async fn=>{const original=count;try{return await fn(async(sql,args)=>{
  if(sql.includes('HAS_PERMS_BY_NAME'))return [meta];
  if(sql.includes('COUNT_BIG'))return [{company_count:actual}];
  if(sql.startsWith('SELECT company_count'))return [{company_count:count}];
  if(sql.startsWith('UPDATE')){writes++;count=args[0];return [{affected:1}]}
  throw Error('Unexpected query');
 })}catch(error){count=original;throw error}};
 const audit=async(_q,event)=>{audits++;assert.equal(event.reason,'verified repair');return auditOk};
 return {transaction,audit,state:()=>({count,writes,audits})};
}
test('reconciles a locked unfiltered count and requires an audit in the same transaction',async()=>{
 const f=fixture();assert.deepEqual(await reconcileMssqlCompanyCounter({...f,reason:'verified repair'}),{changed:true,companyCount:2});
 assert.deepEqual(f.state(),{count:2,writes:1,audits:1});
 const same=fixture({initial:2});assert.deepEqual(await reconcileMssqlCompanyCounter({...same,reason:'verified repair'}),{changed:false,companyCount:2});
 assert.deepEqual(same.state(),{count:2,writes:0,audits:0});
});
test('refuses filtered, unverifiable, unsigned and invalid counts before writing',async()=>{
 for(const opts of [{meta:{visible:0,active_policies:0,healthy_trigger:1}},{meta:{visible:1,active_policies:1,healthy_trigger:1}},
  {meta:{visible:1,active_policies:0,healthy_trigger:0}},{actual:null},{actual:-1},{actual:'1.2'}]){
  const f=fixture(opts);await assert.rejects(reconcileMssqlCompanyCounter({...f,reason:'verified repair'}));assert.equal(f.state().writes,0);
 }
});
test('audit failure rolls back and missing operator inputs fail before the transaction',async()=>{
 const f=fixture({auditOk:false});await assert.rejects(reconcileMssqlCompanyCounter({...f,reason:'verified repair'}),/audit/);assert.equal(f.state().count,1);
 await assert.rejects(reconcileMssqlCompanyCounter({transaction:f.transaction,reason:'verified repair'}),/audit writer/);
});
test('policy changes after the lock or after the update abort reconciliation',async()=>{
 for(const changedAt of [2,3]){
  let checks=0,committed=1,writes=0;
  const transaction=async fn=>{let staged=committed;const result=await fn(async(sql,args)=>{
   if(sql.includes('HAS_PERMS_BY_NAME'))return [{visible:1,active_policies:++checks===changedAt?1:0,healthy_trigger:1}];
   if(sql.includes('COUNT_BIG'))return [{company_count:2}];
   if(sql.startsWith('SELECT company_count'))return [{company_count:staged}];
   if(sql.startsWith('UPDATE')){writes++;staged=args[0];return [{affected:1}]}
   throw Error('Unexpected query');
  });committed=staged;return result};
  await assert.rejects(reconcileMssqlCompanyCounter({transaction,audit:async()=>true,reason:'verified repair'}),/cannot be verified/);
  assert.equal(committed,1);assert.equal(writes,changedAt===2?0:1);
 }
});
