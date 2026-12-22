import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectSingleOrganization,evaluateSingleOrganizationGate} from '../server/mssql-single-org-evidence.js';
import {assessSingleOrgStartup} from '../server/mssql-single-org-startup-evidence.js';
const organizationId='11111111-1111-4111-8111-111111111111',a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const expected={organizationId,server:'SQL',database:'fixture',databaseId:7};
function fixture(changes={}){
 const data={metadata:[{server_name:'SQL',database_name:'fixture',database_id:7,metadata_visible:1,security_visible:1}],policies:[{n:0}],versions:Array.from({length:138},(_,i)=>i+1).filter(n=>n!==68).map(version=>({version})),tenants:[{id:organizationId,status:'Active'}],companies:[{id:a},{id:b}],memberships:[{company_id:a,tenant_id:organizationId},{company_id:b,tenant_id:organizationId}],...changes};
 return async fn=>fn(async sql=>{
  if(sql.includes('SERVERPROPERTY'))return data.metadata;
  if(sql.includes('security_policies'))return data.policies;
  if(sql.includes('schema_migrations'))return data.versions;
  if(sql.includes('inattend_company_tenants'))return data.memberships;
  if(sql.includes('inattend_tenants'))return data.tenants;
  if(sql.includes('dbo.companies'))return data.companies;
  throw Error('Unexpected query');
 });
}

test('one organization can contain multiple legal entities without RLS',async()=>{
 const result=await inspectSingleOrganization({auditTransaction:fixture(),expected});
 assert.deepEqual(result,{metadataVerified:true,schemaVerified:true,rlsAbsent:true,oneOrganization:true,validCompanies:true,validMemberships:true,companyCount:2});
 const gate=evaluateSingleOrganizationGate(result);assert.equal(gate.checks.organizationEvidence,true);assert.equal(gate.ok,false);
});

test('unknown metadata, extra organizations, missing mappings and 0068 fail closed',async()=>{
 for(const [change,key] of [
  [{metadata:[{server_name:'SQL',database_name:'fixture',database_id:7,metadata_visible:1,security_visible:null}]},'metadataVerified'],
  [{policies:[{n:null}]},'rlsAbsent'],
  [{tenants:[{id:organizationId,status:'Active'},{id:b,status:'Active'}]},'oneOrganization'],
  [{memberships:[{company_id:a,tenant_id:organizationId}]},'validMemberships'],
  [{versions:Array.from({length:138},(_,i)=>({version:i+1}))},'schemaVerified'],
 ]){const result=await inspectSingleOrganization({auditTransaction:fixture(change),expected});assert.equal(result[key],false);assert.equal(evaluateSingleOrganizationGate(result).ok,false)}
});

test('startup evidence requires the exact company inventory and stays closed',async()=>{
 const good=await assessSingleOrgStartup({auditTransaction:fixture(),expected,companyIds:[b,a]});
 assert.equal(good.checks.routingInventoryMatches,true);assert.equal(good.ok,false);
 assert.equal((await assessSingleOrgStartup({auditTransaction:fixture(),expected,companyIds:[a]})).checks.routingInventoryMatches,false);
 await assert.rejects(assessSingleOrgStartup({auditTransaction:fixture(),expected,companyIds:[a,a]}));
});
