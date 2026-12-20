import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAccess} from '../server/access.js';
import {scheduledCompanyDb} from '../server/modules/digest/scheduledCompanyDb.js';

const home='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const site='33333333-3333-4333-8333-333333333333';

test('access resolution validates requested company before using its scoped site connection',async()=>{
  const calls=[];
  const db={
    async query(sql,args){calls.push(['bootstrap',sql,args]);return [{company_id:other}]},
    async scopedTransaction(identity,fn){calls.push(['scope',identity]);return fn(async(sql,args)=>{calls.push(['scoped query',sql,args]);return sql.includes('role_assignments')?[{role:'hr_admin',site_id:site}]:[{id:site}]})}
  };
  const user={id:'user',company_id:home,role:'employee'};
  const access=await resolveAccess(db,{get:()=>other},user);
  assert.deepEqual(access.sitePermissions['people.read'],[site]);
  assert.deepEqual(calls[1][1],{company_id:other,companies:[home,other]});
  assert.match(calls[0][1],/SELECT DISTINCT company_id/);
  assert.deepEqual(calls[2][2],[user.id,other]);
  assert.deepEqual(calls[3][2],[site,other]);
  calls.length=0;
  await assert.rejects(resolveAccess(db,{get:()=>site},user),error=>error.status===403);
  assert.deepEqual(calls.map(c=>c[0]),['bootstrap']);
});

test('scheduled company queries and transactions use the discovered company identity',async()=>{
  const scopes=[];
  const db={scopedTransaction:async(identity,fn)=>{scopes.push(identity);return fn(async(sql,args)=>[sql,args])}};
  const scoped=scheduledCompanyDb(db,other);
  assert.deepEqual(await scoped.query('SELECT ?', ['value']),['SELECT ?',['value']]);
  assert.deepEqual(await scoped.transaction(q=>q('SELECT 1',[])),['SELECT 1',[]]);
  assert.deepEqual(scopes,[{company_id:other,companies:[other]},{company_id:other,companies:[other]}]);
});

test('trusted routing restricts switcher and request scope to the home tenant',async()=>{
  const foreign='44444444-4444-4444-8444-444444444444';
  const tenant='55555555-5555-4555-8555-555555555555';
  const scopes=[];
  const db={trustedTenantRouting:true,
    query:async()=>[{company_id:other},{company_id:foreign}],
    resolveTrustedCompanyTenant:async identity=>identity.company_id===foreign?foreign:tenant,
    scopedTransaction:async(identity,fn)=>{scopes.push(identity);return fn(async()=>[])}
  };
  const user={id:'user',company_id:home,role:'employee'};
  const result=await resolveAccess(db,{get:()=>other},user);
  assert.deepEqual(result.companies,[home,other]);assert.equal(result.tenant_id,tenant);
  assert.equal(scopes[0].tenant_id,tenant);
  await assert.rejects(resolveAccess(db,{get:()=>foreign},user),e=>e.status===403);
  db.resolveTrustedCompanyTenant=async()=>{throw Error('not provisioned')};
  await assert.rejects(resolveAccess(db,{get:()=>home},user),/not provisioned/);
});

test('scheduled work binds the resolved tenant and rejects mismatched stored configuration',async()=>{
  const seen=[];
  const db={trustedTenantRouting:true,resolveTrustedCompanyTenant:async()=>home,
    scopedTransaction:async(identity,fn)=>{seen.push(identity);return fn(async()=>[])}};
  const scoped=scheduledCompanyDb(db,other);
  await scoped.assertStoredTenant(home);
  await scoped.query('SELECT 1');
  assert.deepEqual(seen,[{company_id:other,companies:[other],tenant_id:home}]);
  await assert.rejects(scoped.assertStoredTenant(other),/does not match/);
});
