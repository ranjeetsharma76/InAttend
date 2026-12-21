import test from 'node:test';
import assert from 'node:assert/strict';
import {createMssqlCompanyDatabaseRouting} from '../server/mssql-company-database-routing.js';

const company='11111111-1111-4111-8111-111111111111',tenant='22222222-2222-4222-8222-222222222222';
const cfg=user=>({server:'sql.example',database:'CompanyA',user,password:'test',options:{encrypt:true,trustServerCertificate:false}});
const entry=()=>({companyId:company,serverName:'SQL',database:'CompanyA',databaseId:7,runtime:cfg('run_a'),bootstrap:cfg('boot_a')});
function mockDriver(overrides={}){
 const seen=[];
 class ConnectionPool{constructor(c){this.c=c}async connect(){return this}async close(){seen.push('closed')}}
 class Transaction{constructor(pool){this.pool=pool}async begin(){}async commit(){}async rollback(){}}
 class Request{constructor(tx){this.tx=tx;this.args={}}input(key,value){this.args[key]=value;return this}async query(sql){
  seen.push(sql);
  if(sql.includes('SERVERPROPERTY'))return {recordset:[{server_name:'SQL',database_name:'CompanyA',database_id:7,login_name:this.tx.pool.c.user,company_id:company,db_owner:0,sysadmin:0,db_control:0,schema_alter:0,marker_insert:0,marker_update:0,marker_delete:0,marker_alter:0,users_select:0,sessions_select:0,roles_select:0,password_select:0,token_select:0,inspected_objects:3,exposed_columns:0,sessions_insert:0,...overrides}]};
  if(sql.includes('inattend_company_scope_authorized')||sql.includes('inattend_tenant_scope_authorized'))return {recordset:[{authorized:1}]};
  if(sql.includes('inattend_resolved_tenant'))return {recordset:[{tenant_id:tenant}]};
  if(sql.includes('inattend_company_discover_login'))return {recordset:[{id:'u',company_id:company}]};
  return {recordset:[]};
 }}
 return {ConnectionPool,Transaction,Request,seen};
}
const identity={company_id:company,companies:[company],tenant_id:tenant};

test('company routing checks actual database and uses bootstrap only for fixed discovery',async()=>{
 const driver=mockDriver(),db=createMssqlCompanyDatabaseRouting([entry()],driver);
 assert.equal(await db.resolveTrustedCompanyTenant({company_id:company,companies:[company]}),tenant);
 const rows=await db.scopedDiscoveryTransaction(identity,q=>q('ignored',['alice',company]),'login');
 assert.equal(rows[0].id,'u');assert.ok(driver.seen.some(x=>x.includes('inattend_company_discover_login')));
 assert.throws(()=>db.scopedDiscoveryTransaction(identity,async()=>{},'unknown'),/not verified/);
 await assert.rejects(db.scopedDiscoveryTransaction(identity,q=>q('ignored',['alice','wrong']),'login'));
 assert.ok(driver.seen.includes('closed'));
});

test('company routing refuses unsafe configuration and unverified identities',async()=>{
 const driver=mockDriver();
 for(const mutate of [e=>e.bootstrap.user=e.runtime.user,e=>e.bootstrap.options.trustServerCertificate=true,e=>e.runtime.options.encrypt=false,e=>e.databaseId=1]){
  const e=entry();mutate(e);assert.throws(()=>createMssqlCompanyDatabaseRouting([e],driver));
 }
 await assert.rejects(createMssqlCompanyDatabaseRouting([entry()],mockDriver({database_id:8})).scopedTransaction(identity,async()=>{}));
 await assert.rejects(createMssqlCompanyDatabaseRouting([entry()],mockDriver({marker_update:1})).scopedTransaction(identity,async()=>{}));
 await assert.rejects(createMssqlCompanyDatabaseRouting([entry()],mockDriver({token_select:1})).scopedDiscoveryTransaction(identity,async()=>{},'login'));
 await assert.rejects(createMssqlCompanyDatabaseRouting([entry()],mockDriver({inspected_objects:2})).scopedDiscoveryTransaction(identity,async()=>{},'login'));
});
