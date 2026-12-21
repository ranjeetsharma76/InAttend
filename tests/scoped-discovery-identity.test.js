import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverScopedAuth} from '../server/scoped-auth-discovery.js';

const company='11111111-1111-4111-8111-111111111111';
test('scoped discovery uses the supplied discovery identity and validates returned company',async()=>{
 let calls=0;
 const db={configuredCompanyIds:()=>[company],trustedTenantRouting:false,
  scopedTransaction:async()=>{throw new Error('runtime must not perform discovery')},
  scopedDiscoveryTransaction:async(identity,fn)=>{calls++;assert.equal(identity.company_id,company);return fn(async(sql,args)=>{
   assert.match(sql,/WHERE username=\? AND company_id=\?/);assert.deepEqual(args,['alice',company]);
   return [{id:'user',company_id:company}];
  })}};
 assert.deepEqual(await discoverScopedAuth(db,'login',['alice']),[{id:'user',company_id:company}]);
 assert.equal(calls,1);
 db.scopedDiscoveryTransaction=async()=>[{id:'other',company_id:'22222222-2222-4222-8222-222222222222'}];
 await assert.rejects(discoverScopedAuth(db,'login',['alice']),/invalid company identity/);
 db.scopedDiscoveryTransaction=null;
 await assert.rejects(discoverScopedAuth(db,'login',['alice']),/transaction is unavailable/);
});

test('existing scoped discovery defaults to the runtime transaction',async()=>{
 const db={configuredCompanyIds:()=>[company],trustedTenantRouting:false,marker:'runtime',
  async scopedTransaction(_identity,fn){assert.equal(this.marker,'runtime');return fn(async()=>[{id:'user',company_id:company}])}};
 assert.equal((await discoverScopedAuth(db,'login',['alice']))[0].id,'user');
});
