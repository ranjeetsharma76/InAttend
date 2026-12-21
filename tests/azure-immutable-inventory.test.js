import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateAzureInventoryConfig,verifyAzureInventoryResponse} from '../server/azure-immutable-inventory.js';
import {verifyExternalCompanyInventory} from '../server/mssql-company-inventory-anchor.js';

const installationId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const now=Date.parse('2030-01-01T00:00:00Z');
const body=Buffer.from(JSON.stringify({version:1,installationId,sequence:2,companies:[]}));
const config={installationId,account:'example123',container:'inventory',blob:'head/record.json',versionId:'2030-01-01T00:00:00.0000000Z',sha256:createHash('sha256').update(body).digest('hex'),sequence:2};
const response={status:200,headers:{'x-ms-version-id':config.versionId,'x-ms-immutability-policy-mode':'Locked','x-ms-immutability-policy-until-date':'Tue, 01 Jan 2030 01:00:00 GMT'},body};

test('Azure immutable inventory requires the exact pinned locked version and content',()=>{
 assert.equal(verifyAzureInventoryResponse(response,config,now).authenticated,true);
 for(const change of [
  {status:302},{body:Buffer.from('{}')},{headers:{...response.headers,'x-ms-version-id':'wrong'}},
  {headers:{...response.headers,'x-ms-immutability-policy-mode':'unlocked'}},
  {headers:{...response.headers,'x-ms-immutability-policy-until-date':'Tue, 01 Jan 2030 00:00:00 GMT'}}
 ])assert.throws(()=>verifyAzureInventoryResponse({...response,...change},config,now),/verification failed/);
 assert.throws(()=>verifyAzureInventoryResponse(response,{...config,sequence:3},now));
});

test('Azure provider configuration rejects untrusted hosts, paths and mutable pins',()=>{
 assert.equal(validateAzureInventoryConfig(config).account,'example123');
 for(const change of [{account:'evil.example.com'},{blob:'../private'},{blob:'%2e%2e/x'},{container:'bad--name'},{versionId:'v1&other=true'},{sha256:'bad'},{sequence:0}])
  assert.throws(()=>validateAzureInventoryConfig({...config,...change}),/verification failed/);
});

test('verified Azure response still needs exact inventory binding and freshness',async()=>{
 const company={companyId:'11111111-1111-4111-8111-111111111111',server:'sql',database:'company',databaseId:7,runtimeLogin:'run',bootstrapLogin:'boot'};
 const payload=Buffer.from(JSON.stringify({version:1,installationId,sequence:2,updatedAt:'2030-01-01T00:00:00Z',companies:[company]}));
 const cfg={...config,sha256:createHash('sha256').update(payload).digest('hex')};
 const adapter={fetchVerifiedCompanyInventory:async()=>verifyAzureInventoryResponse({...response,body:payload},cfg,now)};
 assert.equal((await verifyExternalCompanyInventory({adapter,installationId,observed:[company],nowMs:now})).ok,true);
 assert.equal((await verifyExternalCompanyInventory({adapter,installationId,observed:[{...company,databaseId:8}],nowMs:now})).ok,false);
});
