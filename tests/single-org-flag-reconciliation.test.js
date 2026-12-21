import test from 'node:test';
import assert from 'node:assert/strict';
import {planSingleOrgFlagReconciliation as plan} from '../server/modules/flags/singleOrgReconciliation.js';
import {loadMergedModuleFlags,invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';
const org='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const row=(id,tenant,key,company=null)=>({id,tenant_id:tenant,company_id:company,module_key:key,is_entitled:1,is_enabled:1,mode_code:null,effective_from:null,disabled_reason:null,row_version:1,updated_by:null,updated_at:'2026-01-01T00:00:00.000Z'});
const input=()=>({organizationId:org,organizations:[{id:org,status:'Active'}],companies:[{id:a},{id:b}],memberships:[{company_id:a,tenant_id:org,status:'Active'},{company_id:b,tenant_id:org,status:'Active'}],legacy:[row('a',a,'MOD_LEAVE'),row('b',b,'MOD_LEAVE')],staged:[],settings:[],history:[]});
test('company-owned legacy defaults remain separate and exact reruns are idempotent',()=>{
 const x=input(),first=plan(x);assert.equal(first.ready,true);assert.equal(first.releaseApproved,false);assert.deepEqual(first.missing.map(r=>r.company_id),[a,b]);
 const replay=plan({...x,staged:first.missing});assert.equal(replay.ready,true);assert.equal(replay.toCopy,0);assert.equal(replay.alreadyCopied,2);
});
test('ambiguous owners, effective collisions and changed staged flags block reconciliation',()=>{
 const x=input(),blocked=plan({...x,legacy:[...x.legacy,row('c',a,'mod_leave',a)]});assert.equal(blocked.ready,false);assert.deepEqual(blocked.missing,[]);
 assert.equal(plan({...x,legacy:[row('bad',a,'MOD_LEAVE',b)]}).ready,false);
 assert.equal(plan({...x,organizationId:a,organizations:[{id:a,status:'Active'}],memberships:x.memberships.map(m=>({...m,tenant_id:a})),legacy:[row('ambiguous',a,'MOD_LEAVE')]}).ready,false);
 assert.equal(plan({...x,legacy:[{...row('bad-entitlement',a,'MOD_LEAVE'),is_entitled:0}]}).ready,false);
 assert.equal(plan({...x,legacy:[...x.legacy,row('shared',org,'MOD_LEAVE')]}).ready,false);
 const copy=plan(x).missing;assert.equal(plan({...x,staged:[{...copy[0],is_enabled:0}]}).ready,false);
 assert.equal(plan({...x,staged:[row('extra',org,'MOD_PAYROLL')]}).ready,false);
});
test('legacy feature settings and incomplete inventory require explicit review',()=>{
 const x=input();assert.equal(plan({...x,settings:[{company_id:a,data:'{"features":{"payrollMode":"full"}}'}]}).ready,false);
 assert.equal(plan({...x,settings:[{company_id:a,data:'not-json'}]}).ready,false);
 assert.equal(plan({...x,history:[{id:'audit',tenant_id:a,company_id:a}]}).ready,false);
 assert.equal(plan({...x,memberships:x.memberships.slice(1)}).ready,false);
 assert.equal(plan({...x,organizations:[...x.organizations,{id:a,status:'Active'}]}).ready,false);
 assert.throws(()=>plan({...x,companies:[]}),/empty/);
});
test('per-company effective module behavior is preserved when defaults differ',async()=>{
 const x=input();x.legacy[1].is_enabled=0;const copy=plan(x);assert.equal(copy.ready,true);
 for(const company of [a,b]){
  const read=rows=>async(sql,args)=>sql.includes('tenant_module_flags')?rows.filter(r=>r.tenant_id===args[0]&&(r.company_id===null||r.company_id===args[1])):[];
  invalidateFlagsCache();const before=await loadMergedModuleFlags(read(x.legacy),company,company);
  invalidateFlagsCache();const after=await loadMergedModuleFlags(read(copy.missing),org,company);
  for(const field of ['isEnabled','isEntitled','modeCode'])assert.equal(after.byKey.MOD_LEAVE[field],before.byKey.MOD_LEAVE[field]);
 }
 invalidateFlagsCache();
});
