import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectTenantFlagForeignKeys,assessTenantFlagForeignKeys} from '../server/modules/attendance/tenantFkCatalog.js';
import {isStrictAssessmentBlocked,inspectTenantDataReadiness} from '../server/modules/attendance/tenantDataReadiness.js';

test('tenant foreign-key catalog assessment fails closed on missing, untrusted and ambiguous constraints',async()=>{
 for(const provider of ['postgres','mssql']){
  const schema=provider==='postgres'?'public':'dbo';
  const valid={constraint_name:'tenant_fk',target_schema:schema,target_table:'inattend_tenants',target_column:'id',column_count:1,trusted:1};
  assert.deepEqual(assessTenantFlagForeignKeys({visibilityVerified:true,rows:[valid]},provider),[]);
  for(const rows of [[],[{...valid,target_table:'companies'}],[{...valid,trusted:0}],[{...valid,column_count:2}],[valid,valid]])
   assert.ok(assessTenantFlagForeignKeys({visibilityVerified:true,rows},provider).length);
  assert.ok(assessTenantFlagForeignKeys({visibilityVerified:false,rows:[]},provider).length);
 }
 const result=await inspectTenantFlagForeignKeys(async()=>[{can_inspect:0}],'mssql');
 assert.equal(result.visibilityVerified,false);assert.deepEqual(result.rows,[]);
 await assert.rejects(inspectTenantFlagForeignKeys(async()=>{throw Error('catalog denied')},'postgres'),/catalog denied/);
});

test('strict assessment rejects unchecked evidence even when rows and catalog look clean',()=>{
 assert.equal(isStrictAssessmentBlocked({dataChecksClean:true,blockers:[],notChecked:['RLS not verified']}),true);
 assert.equal(isStrictAssessmentBlocked({dataChecksClean:true,blockers:[],notChecked:[]}),false);
 assert.equal(isStrictAssessmentBlocked({dataChecksClean:true,blockers:[]}),true);
});

test('verified target foreign key clears only its schema blocker, not remaining isolation checks',async()=>{
 const query=async sql=>{
  if(sql.includes('pg_catalog.pg_constraint'))return [{constraint_name:'tenant_fk',target_schema:'public',target_table:'inattend_tenants',target_column:'id',column_count:1,trusted:true}];
  if(sql.includes('AS unassigned'))return [{total:0,unassigned:0,inactive:0}];
  if(sql.includes('AS collision_rows'))return [{collision_rows:0}];
  return [{total:0,shared_rows:0,shared_legacy_company_rows:0,shared_unregistered_rows:0,legacy_company_only_tenant_rows:0,unprovisioned_rows:0,mismatched_rows:0}];
 };
 const report=await inspectTenantDataReadiness(query,{provider:'postgres'});
 assert.equal(report.catalogInspection,'performed');assert.deepEqual(report.schemaBlockers,[]);
 assert.equal(report.dataChecksClean,true);assert.ok(report.notChecked.length);assert.equal(isStrictAssessmentBlocked(report),true);
});
