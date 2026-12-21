import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSingleOrgApplication} from '../server/mssql-single-org-app-database.js';

test('staged startup rejects an audit target from another database or organization before connections',async()=>{
 const organizationId='11111111-1111-4111-8111-111111111111',companyId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const configuration={organizationId,setupCompanyId:companyId,entries:[{companyId,serverName:'SQL',database:'fixture',databaseId:9}]};
 const expected={organizationId,server:'SQL',database:'fixture',databaseId:9};let called=false;
 const auditTransaction=async()=>{called=true;throw new Error('Unexpected connection')};
 for(const change of [{database:'other'},{databaseId:10},{organizationId:'22222222-2222-4222-8222-222222222222'}]){
  await assert.rejects(prepareSingleOrgApplication({configuration,expected:{...expected,...change},auditTransaction,migrations:[]}));
  assert.equal(called,false);
 }
});
