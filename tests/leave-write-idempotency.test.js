import test from 'node:test';
import assert from 'node:assert/strict';
import {runLeaveWrite} from '../server/modules/attendance/leaveWriteIdempotency.js';

const company = '11111111-1111-4111-8111-111111111111';
function fixture() {
  const saved = new Map();
  const db = {provider:'mssql', scopedTransaction: async (_identity, fn) => fn(async (sql, args) => {
    if (sql.startsWith('UPDATE companies')) return [];
    if (sql.startsWith('SELECT response_status')) return saved.has(JSON.stringify(args)) ? [saved.get(JSON.stringify(args))] : [];
    if (sql.startsWith('INSERT INTO api_idempotency_keys')) {
      saved.set(JSON.stringify(args.slice(1,4)), {response_status:args[4], response_json:args[5]});
      return [];
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  })};
  const req = (user, key) => ({user:{id:user,company_id:company,companies:[company]}, get:()=>key});
  return {db,req};
}

test('leave write replay is bound to actor and payload', async () => {
  const {db,req} = fixture();
  let calls=0;
  const run=(user,payload,action='submit') => runLeaveWrite({db,req:req(user,'same-key'),action,payload,status:201}, async()=>({id:String(++calls)}));
  assert.deepEqual(await run('alice',{days:1}),{status:201,body:{id:'1'}});
  assert.deepEqual(await run('alice',{days:1}),{status:201,body:{id:'1'}});
  await assert.rejects(run('alice',{days:2}), error=>error.status===409);
  assert.deepEqual(await run('bob',{days:2}),{status:201,body:{id:'2'}});
  assert.deepEqual(await run('alice',{days:2},'decision'),{status:201,body:{id:'3'}});
});

test('SQL Server leave writes require a valid key and do not record failures', async () => {
  const {db,req} = fixture();
  const run=(key,work)=>runLeaveWrite({db,req:req('alice',key),action:'submit',payload:{days:1},status:201},work);
  await assert.rejects(run('',async()=>{}),error=>error.status===400);
  await assert.rejects(run('bad key',async()=>{}),error=>error.status===400);
  await assert.rejects(run('key',async()=>{throw new Error('rejected')}),/rejected/);
  assert.deepEqual(await run('key',async()=>({id:'ok'})),{status:201,body:{id:'ok'}});
});
