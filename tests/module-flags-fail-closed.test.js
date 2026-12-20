import test from 'node:test';
import assert from 'node:assert/strict';
import {loadMergedModuleFlags,invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';

test('module flags fail closed when tenant settings cannot be read and do not cache a default',async()=>{
 const id='11111111-1111-4111-8111-111111111111';invalidateFlagsCache(id);
 for(const failedQuery of [1,2]){
  let count=0;
  await assert.rejects(loadMergedModuleFlags(async()=>{if(++count===failedQuery)throw Error('database access denied');return []},id,id),/database access denied/);
 }
 let count=0;
 const state=await loadMergedModuleFlags(async()=>{count++;return []},id,id);
 assert.equal(count,2);
 assert.equal(state.companyId,id);
 invalidateFlagsCache(id);
});
