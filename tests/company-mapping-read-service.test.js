import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {listCompanyMappingsScoped} from '../server/modules/integrations/companyMappingReadService.js';

test('staged mapping reader validates pagination and rejects foreign rows',async()=>{
 const user={tenant_id:randomUUID(),company_id:randomUUID()},id=randomUUID();let calls=0;
 const row={id,tenant_id:user.tenant_id,company_id:user.company_id,external_source:'GENERIC',category:'SITE',external_code:'A',internal_code:'B',is_active:1,row_version:1,updated_at:'now',archived_at:null,total_count:1};
 const db={provider:'mssql',schemaVersion:127,scopedTransaction:async(identity,fn)=>{assert.equal(identity,user);return fn(async(sql,args)=>{calls++;assert.match(sql,/inattend_list_company_integration_mappings_v2/);assert.deepEqual(args,[user.tenant_id,user.company_id,1,25,'','externalCode','asc','','']);return [row]})}};
 const result=await listCompanyMappingsScoped({db,user});assert.equal(result.total,1);assert.equal(result.mappings[0].id,id);
 await assert.rejects(listCompanyMappingsScoped({db,user,query:{pageSize:101}}));assert.equal(calls,1);
 row.company_id=randomUUID();await assert.rejects(listCompanyMappingsScoped({db,user}),/out-of-scope/i);
});

test('staged mapping reader handles an empty page but rejects an invalid sentinel',async()=>{
 const user={tenant_id:randomUUID(),company_id:randomUUID()},db={provider:'mssql',schemaVersion:127,scopedTransaction:async(_u,fn)=>fn(async()=>[{id:null,total_count:3}])};
 const result=await listCompanyMappingsScoped({db,user,query:{page:2,pageSize:3}});assert.deepEqual(result.mappings,[]);assert.equal(result.total,3);
 await assert.rejects(listCompanyMappingsScoped({db,user,query:{page:1,pageSize:3}}),/invalid/i);
});

test('SQL Server mapping reads fail closed on an older schema',async()=>{
 let touched=false;const db={provider:'mssql',schemaVersion:116,scopedTransaction:async()=>{touched=true}};
 await assert.rejects(listCompanyMappingsScoped({db,user:{tenant_id:randomUUID(),company_id:randomUUID()}}),e=>e.status===409&&e.code==='MAPPING_SCOPE_UNAVAILABLE');assert.equal(touched,false);
});

test('shared SQL identity mapping reads filter by verified tenant and company',async()=>{
 const user={tenant_id:randomUUID(),company_id:randomUUID()},id=randomUUID();
 const db={provider:'mssql',singleIdentityRouting:true,schemaVersion:136,scopedTransaction:async(_u,fn)=>fn(async(sql,args)=>{
  assert.match(sql,/tenant_id=\?/);assert.match(sql,/company_id=\?/);
  assert.equal(args[0],user.tenant_id);assert.equal(args[1],user.company_id);
  if(sql.startsWith('SELECT COUNT'))return [{total_count:1}];
  return [{id,tenant_id:user.tenant_id,company_id:user.company_id,external_source:'GENERIC',category:'SITE',external_code:'a',internal_code:'b',is_active:1,row_version:1,updated_at:'now'}];
 })};
 const result=await listCompanyMappingsScoped({db,user});assert.equal(result.total,1);assert.equal(result.mappings[0].id,id);
});
