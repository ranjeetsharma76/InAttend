import test from 'node:test';
import assert from 'node:assert/strict';
import {runScheduledMaintenanceTick,reportMaintenanceFailures} from '../server/scheduler.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';
import {runDigestTick} from '../server/modules/digest/configRoutes.js';
import {checkMissingFileDeadMansSwitch} from '../server/modules/integrations/sftpSyncEngine.js';

const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('maintenance limits shared discovery and isolates each company job',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());
 const seen=[];
 const db={
  async query(sql){assert.equal(sql,'SELECT id FROM companies');return [{id:a},{id:b}]},
  async scopedTransaction(identity,fn){
   seen.push(identity.company_id);
   if(identity.company_id===a)throw Error('company unavailable');
   let active=false;
   return fn(async(_sql,args=[])=>{
    assert.equal(active,false,'one transaction must not execute simultaneous statements');
    assert.equal(args[0],identity.company_id);active=true;
    await new Promise(resolve=>setImmediate(resolve));active=false;return [];
   });
  }
 };
 const report=await runScheduledMaintenanceTick(db,{now:new Date('2026-12-18T12:00:00Z')});
 assert.equal(report.companiesChecked,2);
 assert.ok(report.errors.some(x=>x.startsWith(`company_scope(${a})`)));
 assert.ok(seen.includes(b),'another company must continue after a scope failure');
 const logged=[];
 reportMaintenanceFailures(report,message=>logged.push(message));
 assert.equal(logged[0],`[inAttend] Maintenance scheduler completed with ${report.errors.length} error(s).`);
 assert.ok(!logged[0].includes(a),'logs do not expose company details');
 reportMaintenanceFailures({errors:[]},message=>logged.push(message));
 assert.equal(logged.length,1);
});

test('maintenance resolves a tenant distinct from the scheduled company',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());
 const seen=[];
 const db={trustedTenantRouting:true,query:async()=>[{id:b}],resolveTrustedCompanyTenant:async()=>a,
  scopedTransaction:async(identity,fn)=>{
   assert.equal(identity.company_id,b);assert.equal(identity.tenant_id,a);
   return fn(async(sql,args=[])=>{if(sql.includes('tenant_module_flags'))seen.push(args);return []});
  }};
 await runScheduledMaintenanceTick(db,{now:new Date('2026-12-18T12:00:00Z')});
 assert.ok(seen.some(args=>args[0]===a&&args[1]===b));
});

test('digest does not deliver when stored tenant differs from trusted membership',async()=>{
 let delivered=false,lookedUpFlags=false;
 const db={trustedTenantRouting:true,query:async()=>[{id:'config',company_id:b}],resolveTrustedCompanyTenant:async()=>a,
  scopedTransaction:async(identity,fn)=>{
   assert.equal(identity.tenant_id,a);
   return fn(async sql=>{
    if(sql.includes('SELECT * FROM digest_configs'))return [{id:'config',company_id:b,tenant_id:b}];
    if(sql.includes('tenant_module_flags'))lookedUpFlags=true;
    return [];
   });
  }};
 await runDigestTick(db,{now:new Date('2026-12-18T12:00:00Z'),send:async()=>{delivered=true}});
 assert.equal(delivered,false);assert.equal(lookedUpFlags,false);
});

test('tenant-wide SFTP checks resolve a member company instead of treating the tenant as a company',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());
 const c='cccccccc-cccc-4ccc-8ccc-cccccccccccc', calls=[];
 const db={trustedTenantRouting:true,
  query:async(sql,args)=>{
   if(sql.includes('inattend_company_tenants')){assert.deepEqual(args,[a,'connection']);return [{company_id:b},{company_id:c}];}
   if(sql.includes('FROM integration_connections'))return [{id:'connection',tenant_id:a,company_id:null}];
   throw Error('Unexpected bootstrap query');
  },
  resolveTrustedCompanyTenant:async identity=>{calls.push(identity.company_id);return a},
  scopedTransaction:async(identity,fn)=>fn(async(sql,args)=>{
   assert.equal(identity.tenant_id,a);
   if(sql.includes('tenant_module_flags'))return [{module_key:'INT_HRIS_SYNC',company_id:null,is_entitled:1,is_enabled:1},{module_key:'INT_HRIS_SYNC',company_id:b,is_entitled:1,is_enabled:0}];
   if(sql.includes('company_settings'))return [];
   if(sql.includes('FROM integration_connections'))return [{id:'connection',tenant_id:a,company_id:null,name:'Shared',created_at:'2026-01-01T00:00:00Z',expected_interval_minutes:15}];
   return [];
  })};
 const alerts=await checkMissingFileDeadMansSwitch(db,{nowMs:Date.parse('2026-12-18T12:00:00Z')});
 assert.deepEqual(calls,[b,c]);assert.equal(alerts.length,1);assert.equal(alerts[0].companyId,c);
});

test('tenant-wide SFTP checks reject a member whose principal resolves to another tenant',async t=>{
 invalidateFlagsCache();t.after(()=>invalidateFlagsCache());
 const db={trustedTenantRouting:true,query:async sql=>sql.includes('inattend_company_tenants')?[{company_id:b}]:[{id:'connection',tenant_id:a,company_id:null}],resolveTrustedCompanyTenant:async()=>b};
 await assert.rejects(checkMissingFileDeadMansSwitch(db),/does not match the trusted company tenant/);
});
