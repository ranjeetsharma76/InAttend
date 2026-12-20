import test from 'node:test';
import assert from 'node:assert/strict';
import {assertMssqlAuditSourcesUnfiltered,readMssqlTenantReadiness,validateTenantReadinessProcRow} from '../server/modules/attendance/tenantReadinessProc.js';

const valid={companies:2,unassigned_companies:0,inactive_tenant_companies:0,legacy_shared_flags:0,v2_flag_rows:0,shared_code_mappings:0,shared_integrations:0,shared_flag_audits:0};
test('readiness procedure counts must be complete exact nonnegative integers',()=>{
 assert.equal(validateTenantReadinessProcRow([valid]),valid);
 for(const value of [undefined,null,'',false,-1,0.5,'1e3',NaN,Number.MAX_SAFE_INTEGER+1])
  assert.throws(()=>validateTenantReadinessProcRow([{...valid,companies:value}]),/invalid/);
 assert.throws(()=>validateTenantReadinessProcRow([]),/invalid/);
 assert.throws(()=>validateTenantReadinessProcRow([valid,valid]),/invalid/);
 assert.throws(()=>validateTenantReadinessProcRow([{...valid,unassigned_companies:2,inactive_tenant_companies:1}]),/inconsistent/);
});
test('SQL Server audit checks metadata before and after the procedure and rejects changed policy state',async()=>{
 const queries=[];const state={visible:1,sources_present:1,filtered_sources:0};
 const q=async sql=>{queries.push(sql);return sql.startsWith('EXEC ')?[valid]:[state]};
 assert.equal(await readMssqlTenantReadiness(q),valid);
 assert.equal(queries.length,3);assert.match(queries[1],/^EXEC /);
 let n=0;
 await assert.rejects(readMssqlTenantReadiness(async sql=>sql.startsWith('EXEC ')?[valid]:[{...state,filtered_sources:++n===1?0:1}]),/cannot be verified/);
 let executed=false;
 await assert.rejects(readMssqlTenantReadiness(async sql=>{if(sql.startsWith('EXEC '))executed=true;return [{...state,visible:0}]}),/cannot be verified/);
 assert.equal(executed,false);
});
test('SQL Server audit refuses active filters, incomplete metadata, or unknown visibility',async()=>{
 await assertMssqlAuditSourcesUnfiltered(async()=>[{visible:1,sources_present:1,filtered_sources:0}]);
 for(const row of [{visible:0,sources_present:1,filtered_sources:0},{visible:1,sources_present:0,filtered_sources:0},
  {visible:1,sources_present:1,filtered_sources:1},{visible:1,sources_present:1,filtered_sources:null},{}])
  await assert.rejects(assertMssqlAuditSourcesUnfiltered(async()=>[row]),/cannot be verified/);
 await assert.rejects(assertMssqlAuditSourcesUnfiltered(async()=>[]),/cannot be verified/);
});
