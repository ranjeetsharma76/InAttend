import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openDatabase} from '../server/database.js';
import {assertTrustedTenantAccess,assertProductionTenantRouting} from '../server/db-trusted-tenant.js';

const company='11111111-1111-4111-8111-111111111111';
const tenant='22222222-2222-4222-8222-222222222222';

test('production SQL Server requires explicitly enabled trusted tenant routing',()=>{
 assert.throws(()=>assertProductionTenantRouting({production:true,provider:'mssql',trustedTenantRouting:false}),/requires trusted tenant routing/);
 assert.doesNotThrow(()=>assertProductionTenantRouting({production:true,provider:'mssql',trustedTenantRouting:true}));
 assert.throws(()=>assertProductionTenantRouting({production:false,provider:'mssql',trustedTenantRouting:false}),/requires trusted tenant routing/);
 assert.doesNotThrow(()=>assertProductionTenantRouting({production:true,provider:'sqlite',trustedTenantRouting:false}));
});

test('tenant registry starts empty and requires a unique explicitly approved company mapping',async()=>{
 await assert.rejects(openDatabase({provider:'sqlite',sqlitePath:':memory:',trustedTenantRouting:true}),/requires company-specific/);
 const base='postgres://main:secret@localhost:5432/inattend',scoped='postgres://company:secret@localhost:5432/inattend';
 await assert.rejects(openDatabase({provider:'postgres',url:base,companyConnections:JSON.stringify({[company]:scoped}),trustedTenantRouting:true}),/requires a separate bootstrap/);
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  assert.deepEqual(await db.query('SELECT * FROM inattend_company_tenants'),[]);
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Company','2026']);
  await db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',[tenant,'Tenant','Active','2026']);
  await db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'operator','2026']);
  await assert.rejects(db.query('INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?)',[company,tenant,'operator','2026']));
  assert.equal((await db.query('SELECT tenant_id FROM inattend_company_tenants WHERE company_id=?',[company]))[0].tenant_id,tenant);
 }finally{await db.close()}
});

test('tenant predicates require explicit authorization and paired staged migrations do not enable policies',async()=>{
 for(const [provider,result] of [['postgres',true],['mssql',1]]){
  let called=0;
  await assertTrustedTenantAccess(async(_sql,args)=>{called++;assert.deepEqual(args,[tenant]);return [{authorized:result}]},provider,tenant);
  await assert.rejects(assertTrustedTenantAccess(async()=>[],provider,tenant),/not authorized/);
  await assert.rejects(assertTrustedTenantAccess(async()=>{called++;return []},provider,'invalid'),/verified tenant/);
  assert.equal(called,1);
  const sql=readFileSync(new URL(`../migrations/${provider}/0073_trusted_tenant_membership.sql`,import.meta.url),'utf8');
  assert.match(sql,/inattend_company_principal_grants/i);assert.match(sql,/inattend_company_tenants/i);
  assert.doesNotMatch(sql,/CREATE\s+(?:SECURITY\s+)?POLICY|ENABLE\s+ROW\s+LEVEL/i);
 }
});
