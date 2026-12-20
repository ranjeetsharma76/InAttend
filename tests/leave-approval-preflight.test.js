import test from 'node:test';
import assert from 'node:assert/strict';
import {debitTrackedBalance} from '../server/leave-balances.js';

test('legacy untyped leave preflight never changes the request or ledger',async()=>{
 const calls=[];
 const q=async(sql)=>{
  calls.push(sql);
  if(sql.startsWith('SELECT leave_type_id'))return [{leave_type_id:null,start_date:'2026-01-01'}];
  if(sql.startsWith('SELECT id FROM leave_types'))return [{id:'general'}];
  if(sql.includes('SUM(days)'))return [{days:1,n:1}];
  throw Error('Unexpected write during preflight');
 };
 await debitTrackedBalance(q,{company_id:'company'},'request','employee',1,{checkOnly:true});
 assert.ok(calls.every(sql=>sql.startsWith('SELECT')));
 await assert.rejects(debitTrackedBalance(q,{company_id:'company'},'request','employee',2,{checkOnly:true}),/Insufficient/);
 assert.ok(calls.every(sql=>sql.startsWith('SELECT')));
});
