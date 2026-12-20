import test from 'node:test';
import assert from 'node:assert/strict';
import {getAdminModulesPayload,updateTenantEntitlements} from '../server/modules/flags/flagsStore.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';
import {loadFeatures} from '../server/company-settings.js';

const company='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const second='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const tenant='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('module governance binds tenant and active company and blocks cross-scope changes',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());
 const scopes=[],argsSeen=[];
 const user={id:'admin',company_id:company,tenant_id:tenant,companies:[company,second],roles:['system_admin']};
 const db={trustedTenantRouting:true,query:async(sql,args)=>{argsSeen.push(args);return []},
  transaction:async()=>{throw Error('unexpected transaction')},
  scopedTransaction:async(identity,fn)=>{scopes.push(identity.company_id);assert.equal(identity.tenant_id,tenant);return fn(async(sql,args)=>[{id:args[0],name:args[0]}])}};
 const payload=await getAdminModulesPayload(db,user);
 assert.equal(payload.tenantId,tenant);assert.deepEqual(scopes,[company,second]);assert.equal(payload.companies.length,2);
 assert.ok(argsSeen.some(args=>args[0]===tenant&&args[1]===company));
 await assert.rejects(getAdminModulesPayload(db,user,'company',second),/Switch to the requested company/);
 const req={user};
 await assert.rejects(updateTenantEntitlements(db,req,second,{entitlements:{},reason:'test'}),/Cross-tenant/);
 await assert.rejects(updateTenantEntitlements(db,req,tenant,{entitlements:{MOD_LEAVE:false},reason:'test'}),/cross-company operation/);
});

test('legacy features resolve flags using the trusted tenant rather than the active company as tenant',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());const calls=[];
 const db={query:async(sql,args)=>{calls.push({sql,args});return []}};
 await loadFeatures(db,company,tenant);
 assert.ok(calls.some(x=>x.sql.includes('tenant_module_flags')&&x.args[0]===tenant&&x.args[1]===company));
});
