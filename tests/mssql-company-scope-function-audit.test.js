import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectCompanyScopeFunction} from '../server/mssql-company-scope-function-audit.js';
const hash='a'.repeat(64);
test('scope function audit requires pinned schema-bound function and restricted principals',async()=>{
 const admin=async()=>[{owner_id:1,schema_bound:1,execute_as_id:null,signatures:0,definition_hash:hash}];
 const safe=async()=>[{can_select:1,can_alter:0,can_control:0}];
 assert.equal((await inspectCompanyScopeFunction(admin,safe,safe,hash)).ok,true);
 assert.equal((await inspectCompanyScopeFunction(admin,safe,safe,'b'.repeat(64))).ok,false);
 assert.equal((await inspectCompanyScopeFunction(admin,async()=>[{can_select:1,can_alter:1,can_control:0}],safe,hash)).ok,false);
 assert.equal((await inspectCompanyScopeFunction(async()=>[{owner_id:1,schema_bound:0,execute_as_id:null,signatures:0,definition_hash:hash}],safe,safe,hash)).ok,false);
 assert.equal((await inspectCompanyScopeFunction(async()=>[{owner_id:1,schema_bound:1,execute_as_id:null,signatures:1,definition_hash:hash}],safe,safe,hash)).ok,false);
});
