import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyExternalCompanyInventory} from '../server/mssql-company-inventory-anchor.js';
const installationId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const company={companyId:'11111111-1111-4111-8111-111111111111',server:'SQL',database:'company',databaseId:7,runtimeLogin:'run',bootstrapLogin:'boot'};
const nowMs=Date.parse('2030-01-02T00:00:00Z');
const record=()=>({version:1,installationId,sequence:3,updatedAt:'2030-01-01T23:00:00Z',companies:[company]});
const verify=(value,observed=[company])=>verifyExternalCompanyInventory({adapter:{fetchVerifiedCompanyInventory:async()=>value},installationId,observed,nowMs});

test('external inventory adapter contract requires matching target, bindings and freshness',async()=>{
 assert.equal((await verify({authenticated:true,record:record()})).ok,true);
 assert.equal((await verify({authenticated:false,record:record()})).ok,false);
 assert.equal((await verify({authenticated:true,record:{...record(),installationId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}})).ok,false);
 assert.equal((await verify({authenticated:true,record:{...record(),updatedAt:'2029-01-01T00:00:00Z'}})).ok,false);
 assert.equal((await verify({authenticated:true,record:{...record(),companies:[{...company,databaseId:8}]}})).ok,false);
 assert.equal((await verify({authenticated:true,record:record()},[company,company])).ok,false);
 assert.equal((await verifyExternalCompanyInventory({installationId,observed:[company],nowMs})).ok,false);
});
