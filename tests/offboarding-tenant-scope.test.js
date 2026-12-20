import test from 'node:test';
import assert from 'node:assert/strict';
import {registerLifecycleCompliance} from '../server/lifecycle-compliance.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';

const company='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',tenant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('offboarding reads use company scope and the trusted tenant for module flags',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());
 const routes=new Map(),app={},flagArgs=[];
 for(const method of ['get','post','put','patch','delete'])app[method]=(path,...handlers)=>routes.set(`${method} ${path}`,handlers.at(-1));
 const db={query(){throw Error('unscoped query')},transaction(){throw Error('unscoped transaction')},
  async scopedTransaction(identity,fn){assert.equal(identity.company_id,company);assert.equal(identity.tenant_id,tenant);
   return fn(async(sql,args=[])=>{
    if(sql.includes('FROM offboarding_cases oc')&&sql.includes('SELECT oc.*'))return [{id:'case',employee_id:'employee',status:'Initiated',access_revoked:0}];
    if(sql.includes('FROM tenant_module_flags'))flagArgs.push(args);
    return [];
   });
  }};
 registerLifecycleCompliance(app,{db,auth:()=>{},can:()=>()=>{},wrap:f=>f,audit:async()=>{}});
 const user={id:'u',company_id:company,tenant_id:tenant,companies:[company],roles:['hr_admin'],permissions:['people.read']};let result;
 await routes.get('get /api/offboarding')({user},{json:x=>{result=x}});
 assert.equal(result.cases.length,1);assert.ok(flagArgs.some(args=>args[0]===tenant&&args[1]===company));
});
