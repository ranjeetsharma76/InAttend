import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {inspectTenantDataReadiness, TENANT_KEYED_TABLES} from '../server/modules/attendance/tenantDataReadiness.js';

test('tenant data assessment distinguishes shared, legacy-company, unprovisioned, mismatched and collision records without writes',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE companies(id TEXT); INSERT INTO companies VALUES ('old'),('comp-x'); CREATE TABLE inattend_tenants(id TEXT,status TEXT); CREATE TABLE inattend_company_tenants(company_id TEXT,tenant_id TEXT); INSERT INTO inattend_tenants VALUES ('t','Active'),('s','Suspended'); INSERT INTO inattend_company_tenants VALUES ('a','t'),('b','s');");
  for(const table of TENANT_KEYED_TABLES){
   db.exec(`CREATE TABLE ${table}(id TEXT,company_id TEXT,tenant_id TEXT,module_key TEXT,idempotency_key TEXT,external_source TEXT,category TEXT,external_code TEXT,slot_key TEXT)`);
  }
  db.exec("INSERT INTO digest_configs(id,company_id,tenant_id) VALUES ('1','a','t'),('2','a','old'),('3','b','s'),('4','missing','x'),('5',NULL,'old')");
  db.exec("INSERT INTO tenant_module_flags(id,company_id,tenant_id,module_key) VALUES ('m1',NULL,'old','MOD_LEAVE'),('m2',NULL,'t','MOD_LEAVE')");
  db.exec("INSERT INTO custom_field_definitions(id,company_id,tenant_id,slot_key) VALUES ('cf1','a','t','slot1'),('cf2','a','old','slot1')");
  db.exec("INSERT INTO bulk_shift_change_batches(id,company_id,tenant_id) VALUES ('bs1','a','comp-x')");
  const result=await inspectTenantDataReadiness(async sql=>db.prepare(sql).all());
  assert.equal(result.tables.length,12);
  assert.deepEqual(result.registry,{companies:2,unassigned:2,inactive:0});
  assert.equal(result.dataChecksClean,false);
  assert.equal('readyForCutover' in result,false);
  const digest=result.tables.find(t=>t.table==='digest_configs');
  assert.deepEqual(digest,{
   table:'digest_configs',total:5,sharedRows:1,sharedLegacyCompanyRows:1,sharedUnregisteredRows:1,
   missingTenantRows:0,orphanCompanyRows:4,
   legacyCompanyOnlyTenantRows:1,unprovisionedRows:2,mismatchedRows:1,collisionRows:1,sharedCollisionRows:null,
  });
  const flags=result.tables.find(t=>t.table==='tenant_module_flags');
  assert.equal(flags.sharedCollisionRows,2);
  const cf=result.tables.find(t=>t.table==='custom_field_definitions');
  assert.equal(cf.collisionRows,1);
  const bs=result.tables.find(t=>t.table==='bulk_shift_change_batches');
  assert.equal(bs.legacyCompanyOnlyTenantRows,1);
  assert.ok(result.schemaBlockers.some(b=>b.includes('fk_tmf_tenant')));
  assert.ok(result.dataBlockers.some(b=>b.includes('shared-row unique-key collision')));
  assert.ok(result.blockers.some(b=>b.includes('fk_tmf_tenant')));
  assert.ok(result.notChecked.length>0);
  assert.ok(result.dataBlockers.some(b=>b.includes('no tenant membership')));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM digest_configs').get().n,5);
 }finally{db.close()}
});

test('missing tenant IDs and orphan company references block reconciliation',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE companies(id TEXT); INSERT INTO companies VALUES ('company'); CREATE TABLE inattend_tenants(id TEXT,status TEXT); INSERT INTO inattend_tenants VALUES ('tenant','Active'); CREATE TABLE inattend_company_tenants(company_id TEXT,tenant_id TEXT); INSERT INTO inattend_company_tenants VALUES ('company','tenant')");
  for(const table of TENANT_KEYED_TABLES)db.exec(`CREATE TABLE ${table}(id TEXT,company_id TEXT,tenant_id TEXT,module_key TEXT,idempotency_key TEXT,external_source TEXT,category TEXT,external_code TEXT,slot_key TEXT)`);
  db.exec("INSERT INTO digest_configs(id,company_id,tenant_id) VALUES ('null','company',NULL),('blank','company','  '),('orphan','deleted-company','tenant')");
  const result=await inspectTenantDataReadiness(async sql=>db.prepare(sql).all());
  const row=result.tables.find(t=>t.table==='digest_configs');
  assert.equal(row.missingTenantRows,2);assert.equal(row.orphanCompanyRows,1);
  assert.ok(result.dataBlockers.some(b=>b.includes('missing tenant_id')));
  assert.ok(result.dataBlockers.some(b=>b.includes('missing company')));
  assert.equal(result.dataChecksClean,false);
 }finally{db.close()}
});

test('tenant data assessment separates clean empty-table data checks from unresolved schema blockers',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE companies(id TEXT); CREATE TABLE inattend_tenants(id TEXT,status TEXT); CREATE TABLE inattend_company_tenants(company_id TEXT,tenant_id TEXT);");
  for(const table of TENANT_KEYED_TABLES){
   db.exec(`CREATE TABLE ${table}(id TEXT,company_id TEXT,tenant_id TEXT,module_key TEXT,idempotency_key TEXT,external_source TEXT,category TEXT,external_code TEXT,slot_key TEXT)`);
  }
  const result=await inspectTenantDataReadiness(async sql=>db.prepare(sql).all());
  assert.equal(result.dataChecksClean,true);
  assert.equal('readyForCutover' in result,false);
  assert.deepEqual(result.dataBlockers,[]);
  assert.ok(result.schemaBlockers.some(b=>b.includes('fk_tmf_tenant')));
  assert.ok(result.blockers.length>0);
  assert.ok(result.notChecked.length>0);
  db.exec("INSERT INTO companies VALUES ('unassigned')");
  const incomplete=await inspectTenantDataReadiness(async sql=>db.prepare(sql).all());
  assert.equal(incomplete.dataChecksClean,false);assert.equal(incomplete.registry.unassigned,1);
 }finally{db.close()}
});
