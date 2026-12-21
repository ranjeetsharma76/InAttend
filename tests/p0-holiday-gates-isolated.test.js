import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {registerOptionalHolidays} from '../server/optional-holidays.js';
import {createApp} from '../server/app.js';

async function serve(app,fn){
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{await fn(`http://127.0.0.1:${server.address().port}`)}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}

test('optional holiday requests enforce the assigned site on the holiday date',async()=>{
 let holiday,assignments=[],writes=0;
 const q=async(sql,args)=>{
  if(sql.startsWith('UPDATE companies SET name=name')){assert.deepEqual(args,['company']);return []}
  if(sql.includes('FROM employee_accounts'))return [{id:'employee'}];
  if(sql.includes('FROM optional_holidays'))return holiday?[holiday]:[];
  if(sql.includes('FROM employee_assignments')){assert.deepEqual(args,['company','employee','2026-12-25','2026-12-25']);return assignments}
  if(sql.includes('FROM reporting_lines'))return [{manager_employee_id:'manager'}];
  if(sql.startsWith('INSERT INTO holiday_requests')){writes++;return []}
  throw Error(`Unexpected query: ${sql}`);
 };
 const db={scopedTransaction:async(_identity,fn)=>fn(q)};
 const app=express();app.use((req,_res,next)=>{req.user={id:'user',company_id:'company',roles:[]};next()});
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
 registerOptionalHolidays(app,{db,auth:(_req,_res,next)=>next(),can:()=>((_req,_res,next)=>next()),wrap,audit:async()=>{}});
 app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
 await serve(app,async base=>{
  const post=()=>fetch(`${base}/api/self/holidays/holiday/request`,{method:'POST'});
  holiday={id:'holiday',holiday_date:'2026-12-25',site_id:'site-a'};
  assignments=[{site_id:'site-a',effective_from:'2026-12-01',effective_to:null}];
  assert.equal((await post()).status,201);assert.equal(writes,1);
  assignments=[{site_id:'site-b',effective_from:'2026-01-01',effective_to:'2026-12-24'},{site_id:'site-a',effective_from:'2026-12-25',effective_to:null}];
  assert.equal((await post()).status,201);assert.equal(writes,2);
  assignments=[{site_id:'site-b',effective_from:'2026-12-01',effective_to:null}];
  assert.equal((await post()).status,404);
  assignments=[];assert.equal((await post()).status,404);
  assignments=[{site_id:'site-a',effective_from:'2026-01-01',effective_to:null},{site_id:'site-b',effective_from:'2026-12-01',effective_to:null}];
  assert.equal((await post()).status,404);assert.equal(writes,2);
  holiday.site_id=null;assignments=[];assert.equal((await post()).status,201);assert.equal(writes,3);
 });
});

test('SQL Server adjacent leave writes fail closed before route execution',async()=>{
 const app=createApp({provider:'mssql'},{allowedOrigins:['http://localhost:3000']});
 await serve(app,async base=>{
  for(const path of ['/api/self/comp-off','/api/team/comp-off/example/decision','/api/self/encashment','/api/leave/encashment/example/decision']){
   const response=await fetch(base+path,{method:'POST',headers:{origin:'http://localhost:3000'}});
   assert.equal(response.status,409,path);
  }
  const holiday=await fetch(base+'/api/self/holidays/example/request',{method:'POST',headers:{origin:'http://localhost:3000'}});
  assert.equal(holiday.status,401,'verified SQL Server holiday requests reach authentication');
  const unrelated=await fetch(base+'/api/self/comp-off-extra',{method:'POST',headers:{origin:'http://localhost:3000'}});
  assert.notEqual(unrelated.status,409);
 });
});
