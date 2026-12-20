import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectMssqlCompanyBindings} from '../scripts/lib/mssql-company-bindings.mjs';
const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',tenant='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const raw=JSON.stringify({[a]:'private-a',[b]:'private-b'});
const parse=url=>({user:url==='private-a'?'user_a':'user_b'});
function fixture(change=()=>{}){
 let closed=0;
 const open=async url=>({
  scopedTransaction:async(identity,fn)=>fn(async(sql,args)=>{
   const data={identity:[{principal_name:parse(url).user}],company:[{authorized:1}],tenant:[{tenant_id:tenant}],tenantGrant:[{authorized:1}],own:[{id:identity.company_id}],others:[]};
   change(data,identity);
   if(sql.includes('USER_NAME()'))return data.identity;
   if(sql.includes('company_scope_authorized'))return data.company;
   if(sql.includes('resolved_tenant'))return data.tenant;
   if(sql.includes('tenant_scope_authorized'))return data.tenantGrant;
   if(sql.includes('id<>'))return data.others;
   assert.deepEqual(args,[identity.company_id]);return data.own;
  }),close:async()=>{closed++}
 });
 return {open,closed:()=>closed};
}
test('configured principals are checked against company and active tenant scope',async()=>{
 const f=fixture();assert.deepEqual(await inspectMssqlCompanyBindings(raw,f.open,parse),{ok:true,checked:2,failed:0});assert.equal(f.closed(),2);
});
test('unprovisioned, wrong or overbroad principals fail without exposing configuration',async()=>{
 for(const change of [d=>d.identity=[{principal_name:'other'}],d=>d.company=[],d=>d.tenant=[],d=>d.tenant=[{tenant_id:'invalid'}],
  d=>d.tenantGrant=[],d=>d.own=[],d=>d.own=[{id:b}],d=>d.others=[{id:b}]]){
  const f=fixture(change),report=await inspectMssqlCompanyBindings(raw,f.open,parse);
  assert.equal(report.ok,false);assert.doesNotMatch(JSON.stringify(report),/private|aaaaaaaa|bbbbbbbb/);assert.equal(f.closed(),2);
 }
});
test('invalid config, unavailable connection, and failed cleanup cannot pass',async()=>{
 assert.equal((await inspectMssqlCompanyBindings('{}',async()=>{},parse)).ok,false);
 assert.equal((await inspectMssqlCompanyBindings(raw,async()=>{throw Error('private')},parse)).ok,false);
 const f=fixture();const failing=async url=>({...await f.open(url),close:async()=>{throw Error('private')}});
 assert.equal((await inspectMssqlCompanyBindings(raw,failing,parse)).ok,false);
});
