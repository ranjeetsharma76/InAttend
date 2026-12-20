import test from 'node:test';
import assert from 'node:assert/strict';
import {createNetworkFlagCheckpoint,rollbackNetworkFlags} from '../server/modules/flags/networkFlagCheckpoint.js';

const options={actorId:'operator',reason:'test',maintenanceConfirmed:true};
test('network checkpoint fails closed without maintenance or on unverified engines',async()=>{
 const db={provider:'mssql',transaction:async()=>{throw Error('unexpected transaction')}};
 await assert.rejects(createNetworkFlagCheckpoint(db,{...options,maintenanceConfirmed:false}),/maintenance/);
 await assert.rejects(createNetworkFlagCheckpoint({...db,provider:'postgres'},options),/only for SQL Server/);
 await assert.rejects(rollbackNetworkFlags(db,{...options,checkpointId:'bad'}),/valid checkpoint/);
});

test('network rollback fails closed before connecting while checkpoint JSON validation is unresolved',async()=>{
 const seen=[],checkpointId='11111111-1111-4111-8111-111111111111';
 const db={provider:'mssql',transaction:fn=>fn(async (sql)=>{
  seen.push(sql);
  if(sql==='EXEC dbo.inattend_fm_v4_execute_rollback ?, ?, ?')throw new Error('A recorded cutover event is required before network rollback.');
  return [];
 })};
 await assert.rejects(rollbackNetworkFlags(db,{...options,checkpointId}),/rollback is disabled/);
 assert.deepEqual(seen,[]);
 assert.ok(!seen.some(sql=>/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)));
});
