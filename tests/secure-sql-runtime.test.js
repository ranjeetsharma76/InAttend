import test from 'node:test';
import assert from 'node:assert/strict';
import {assertMssqlRuntimeIdentity} from '../server/db-runtime-security.js';
import {withLeaveSourceGuard} from '../server/modules/attendance/leaveSourceGuard.js';

test('SQL Server startup rejects privileged or unverifiable actual runtime identities',async()=>{
 const safe={db_owner:0,sysadmin:0,database_control:0};
 await assertMssqlRuntimeIdentity(async()=>[safe]);
 for(const key of Object.keys(safe))for(const value of [1,null,undefined,'0'])
  await assert.rejects(assertMssqlRuntimeIdentity(async()=>[{...safe,[key]:value}]),/verifiably restricted/);
 for(const rows of [[],[safe,safe],null])await assert.rejects(assertMssqlRuntimeIdentity(async()=>rows),/verifiably restricted/);
});

test('0112 source guard maps only its known SQL Server rejection to HTTP 409',async()=>{
 for(const message of ['Sealed period source is locked or request date is invalid','Sealed period source is locked or request period is invalid']){
  const error={originalError:{info:{number:51000,message}}};
  await assert.rejects(withLeaveSourceGuard(async()=>{throw error}),e=>e.status===409&&/sealed period/.test(e.message));
 }
 for(const error of [{number:51000,message:'unrelated SQL failure'},{number:229,message:'Sealed period source is locked or request date is invalid'}])
  await assert.rejects(withLeaveSourceGuard(async()=>{throw error}),e=>e===error);
 assert.equal(await withLeaveSourceGuard(async()=>42),42);
});
