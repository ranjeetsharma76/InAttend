import test from 'node:test';
import assert from 'node:assert/strict';
import {registerOrganization} from '../server/organization.js';

const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',tenant='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
test('company listing uses each authorized principal and creation fails closed until provisioning exists',async()=>{
 const routes=new Map(),scopes=[],app={};
 for(const method of ['get','post','put','patch','delete'])app[method]=(path,...handlers)=>routes.set(`${method} ${path}`,handlers.at(-1));
 const db={trustedTenantRouting:true,query(){throw Error('unscoped query')},transaction(){throw Error('unscoped transaction')},
  scopedTransaction:async(identity,fn)=>{assert.equal(identity.tenant_id,tenant);scopes.push(identity.company_id);return fn(async(_sql,args)=>[{id:args[0],name:args[0]}])}};
 registerOrganization(app,{db,auth:()=>{},can:()=>()=>{},canAtSite:()=>()=>{},wrap:f=>f,audit:async()=>{}});
 const user={company_id:a,companies:[a,b],tenant_id:tenant};
 let listed;await routes.get('get /api/org/companies')({user},{json:x=>{listed=x}});
 assert.deepEqual(scopes,[a,b]);assert.deepEqual(listed.map(x=>x.id),[a,b]);
 await assert.rejects(routes.get('post /api/org/companies')({user,body:{}},{}),/provisioning/);
});
test('trusted company listing rejects missing or mismatched scoped results',async()=>{
 for(const rows of [[],[{id:b,name:'other'}],[{id:a},{id:a}]]){
  const routes=new Map(),app={};
  for(const method of ['get','post','put','patch','delete'])app[method]=(path,...handlers)=>routes.set(`${method} ${path}`,handlers.at(-1));
  const db={trustedTenantRouting:true,scopedTransaction:async(_identity,fn)=>fn(async()=>rows)};
  registerOrganization(app,{db,auth:()=>{},can:()=>()=>{},canAtSite:()=>()=>{},wrap:f=>f,audit:async()=>{}});
  await assert.rejects(routes.get('get /api/org/companies')({user:{company_id:a,companies:[a],tenant_id:tenant}},{json:()=>assert.fail('partial company list')}),error=>error.status===503);
 }
});
