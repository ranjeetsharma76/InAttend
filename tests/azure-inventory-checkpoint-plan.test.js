import test from 'node:test';
import assert from 'node:assert/strict';
import {planCheckpointAdvance} from '../server/azure-inventory-checkpoint-plan.js';
const now=Date.parse('2030-01-03T00:00:00Z');
const current={installationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',account:'example123',container:'inventory',blob:'head/record.json',versionId:'2030-01-01T00:00:00.0000000Z',sha256:'a'.repeat(64),sequence:1,updatedAt:'2030-01-01T00:00:00Z'};
const next={...current,versionId:'2030-01-02T00:00:00.0000000Z',sha256:'b'.repeat(64),sequence:2,updatedAt:'2030-01-02T00:00:00Z',previous:{sequence:1,versionId:current.versionId,sha256:current.sha256}};
test('checkpoint plan permits only an exact replay or a linked next version',()=>{
 assert.deepEqual(planCheckpointAdvance(current,current,{nowMs:now}),{status:'UNCHANGED',sequence:1});
 assert.deepEqual(planCheckpointAdvance(current,next,{nowMs:now}),{status:'REVIEW_REQUIRED',sequence:2});
 for(const changed of [{sequence:3},{sha256:current.sha256},{versionId:current.versionId},{account:'other123'},{previous:{...next.previous,sha256:'c'.repeat(64)}},{updatedAt:current.updatedAt}])
  assert.throws(()=>planCheckpointAdvance(current,{...next,...changed},{nowMs:now}));
 assert.throws(()=>planCheckpointAdvance(null,next,{nowMs:now}));
});
