import test from 'node:test';
import assert from 'node:assert/strict';
import {createMssqlSingleOrgRouting} from '../server/mssql-single-org-routing.js';
import {singleOrgExtraDiscoveryCandidates,singleOrgDiscoveryOperations} from '../server/mssql-single-org-discovery.js';
const org='11111111-1111-4111-8111-111111111111',a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const cfg=user=>({server:'sql.internal',database:'company',user,password:'test',options:{encrypt:true,trustServerCertificate:false}});
const entry=(companyId,i)=>({companyId,serverName:'SQL',database:'company',databaseId:7,runtime:cfg(`run${i}`),bootstrap:cfg(`boot${i}`)});
const driver={ConnectionPool:class{},Transaction:class{},Request:class{}};

test('single-database routing pins organization, database, endpoints and distinct identities',()=>{
 const entries=[entry(a,1),entry(b,2)],db=createMssqlSingleOrgRouting({organizationId:org,entries},driver);
 assert.deepEqual(db.configuredCompanyIds(),[a,b]);
 assert.throws(()=>db.scopedTransaction({company_id:a,companies:[a],tenant_id:b},()=>{}));
 assert.throws(()=>db.scopedDiscoveryTransaction({company_id:a,companies:[a],tenant_id:org},()=>{},'unknown'));
 for(const change of [
  x=>{x[1].database='other'},x=>{x[1].databaseId=8},x=>{x[1].bootstrap.user=x[0].runtime.user},
  x=>{x[0].bootstrap.options.trustServerCertificate=true},x=>{x[1].runtime.server='other'},x=>{x[1].companyId=a}
 ]){const value=structuredClone(entries);change(value);assert.throws(()=>createMssqlSingleOrgRouting({organizationId:org,entries:value},driver))}
});

test('single-organization extra discovery candidates bind every query to the authorized company',()=>{
 const procedures=singleOrgExtraDiscoveryCandidates();
 for(const op of ['reset','device','recoveryUsername','recoveryEmail','alertCompanies','digestEmail','digestWhatsapp']){
  const sql=procedures[`inattend_company_discover_${op}`];assert.ok(sql);assert.ok(sql.includes('inattend_company_scope_authorized(@company)'));
  assert.match(sql,/company_id\s*=\s*@company/i);assert.ok([1,2].includes(singleOrgDiscoveryOperations[op]));
 }
});

test('closed routing cannot start a new scoped transaction',async()=>{
 const db=createMssqlSingleOrgRouting({organizationId:org,entries:[entry(a,1)]},driver);
 await db.close();await db.close();
 await assert.rejects(db.scopedTransaction({company_id:a,companies:[a],tenant_id:org},async()=>{}));
});
