import test from 'node:test';
import assert from 'node:assert/strict';
import {registerSiteAttendance} from '../server/site-attendance.js';

const company='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',tenant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('site attendance uses one authorized company connection and chunks large teams',async()=>{
 const routes=new Map(),app={get:(path,...handlers)=>routes.set(path,handlers.at(-1))},loads=[];
 const db={query(){throw Error('unscoped query')},async scopedTransaction(identity,fn){
  assert.equal(identity.company_id,company);assert.equal(identity.tenant_id,tenant);
  return fn(async(sql,args=[])=>{
   if(sql.includes('FROM employee_accounts'))return [{id:'manager'}];
   if(sql.includes('FROM reporting_lines r JOIN employees'))return Array.from({length:501},(_,i)=>({id:`e${i}`}));
   if(sql.includes('FROM employee_assignments'))loads.push(args.length);
   return [];
  });
 }};
 registerSiteAttendance(app,{db,auth:()=>{},wrap:f=>f});
 const user={id:'u',company_id:company,tenant_id:tenant,companies:[company],roles:['manager']};let result;
 await routes.get('/api/team/site-days')({user,query:{from:'2026-12-01',to:'2026-12-01'}},{json:x=>{result=x}});
 assert.equal(result.team.length,501);assert.equal(result.unassigned.length,501);assert.deepEqual(loads,[503,4]);
});
