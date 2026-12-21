import test from 'node:test';
import assert from 'node:assert/strict';
import {readInventoryWithCheckpoint} from '../server/azure-inventory-checkpoint.js';
const installationId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pins={installationId,account:'example123',container:'inventory',blob:'head/record.json',versionId:'2030-01-01T00:00:00.0000000Z',sha256:'a'.repeat(64),sequence:2};
const nowMs=Date.parse('2030-01-01T01:00:00Z');
const record=()=>({...pins,updatedAt:'2030-01-01T00:30:00Z'});
const provider={fetchVerifiedCompanyInventory:async()=>({authenticated:true,record:{installationId,sequence:2}})};
const call=authority=>readInventoryWithCheckpoint({pins,inventoryProvider:provider,checkpointAuthority:authority,now:()=>nowMs});

test('checkpoint requires an authenticated consistent independently supplied head',async()=>{
 const good={readVerifiedHead:async()=>({authenticated:true,versionToken:'head-2',record:record()})};
 assert.equal((await call(good)).authenticated,true);
 for(const change of [{sequence:1},{sha256:'b'.repeat(64)},{versionId:'2029-01-01T00:00:00Z'},{updatedAt:'2029-01-01T00:00:00Z'}])
  await assert.rejects(call({readVerifiedHead:async()=>({authenticated:true,versionToken:'x',record:{...record(),...change}})}));
 await assert.rejects(call({readVerifiedHead:async()=>({authenticated:false,versionToken:'x',record:record()})}));
 await assert.rejects(call({readVerifiedHead:async()=>{throw Error('offline')}}));
 await assert.rejects(call({}));
});

test('checkpoint changing while inventory is read fails closed',async()=>{
 let calls=0;
 const moving={readVerifiedHead:async()=>({authenticated:true,versionToken:`v${++calls}`,record:record()})};
 await assert.rejects(call(moving));
});
