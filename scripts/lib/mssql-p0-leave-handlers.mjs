// Restricted SQL fixture: real login and session middleware on an isolated
// handler server. The application-wide SQL Server 409 gate remains intact.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {z} from 'zod';
import {registerLeaveAndPayrollEnhancements} from '../../server/leave-enhancements.js';
import {createSessionAuth} from '../../server/auth-middleware.js';
import {can} from '../../server/access.js';
import {hashPassword} from '../../server/security.js';

export async function verifyP0LeaveHandlers({q,scopedDb,companyA,companyB,employeeB,loginBase,employeeCookie,syntheticPassword,expectDatabaseIsolation=true}){
 const now=new Date().toISOString();
 const manager=(await q(2,'SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[companyB,employeeB]))[0].manager_employee_id;
 const managerUser=randomUUID();
 await q(2,'INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[managerUser,companyB,'p0_leave_manager','Manager',hashPassword(syntheticPassword),'manager']);
 await q(2,'INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[managerUser,companyB,manager]);
 await q(2,'INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),managerUser,companyB,'hr_admin',now,'fixture']);
 const type=randomUUID();
 await q(2,'INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,accrual,status,created_at,encashable) VALUES(?,?,?,?,?,?,?,?,?,?)',[type,companyB,'P0-FLOW','Fixture flow',1,1,'none','Active',now,1]);
 await q(2,'INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),companyB,employeeB,type,'credit',2,'2096-01-01','2096-01','p0-opening','fixture',now,'fixture']);
 const app=express();app.use(express.json());
 const auth=createSessionAuth(scopedDb);
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
 const audit=(query,user,action,target)=>query('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),user.company_id,user.id,action,target,new Date().toISOString()]);
 registerLeaveAndPayrollEnhancements(app,{db:scopedDb,auth,can,wrap,audit});
 app.use((error,_req,res,_next)=>res.status(error instanceof z.ZodError?400:error.status||500).json({error:error.message}));
 const server=app.listen(0,'127.0.0.1');
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const login=await fetch(`${loginBase}/api/login`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({username:'p0_leave_manager',password:syntheticPassword})});
  assert.equal(login.status,200,'manager login');
  const managerCookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(managerCookie);
  const post=(path,who,body,key=randomUUID())=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',cookie:who==='employee'?employeeCookie:managerCookie,...(key?{'idempotency-key':key}:{})},body:JSON.stringify(body)});
  assert.equal((await fetch(`${base}/api/self/comp-off`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);
  assert.equal((await fetch(`${base}/api/self/comp-off`,{method:'POST',headers:{'content-type':'application/json',cookie:employeeCookie,'x-company-id':companyA,'idempotency-key':'cross-company'},body:'{}'})).status,403);
  const comp={workDate:'2096-03-01',hoursWorked:8,creditDays:1,reason:'fixture'};
  assert.equal((await post('/api/self/comp-off','employee',{...comp,workDate:'2096-02-30'})).status,400);
  const roster=randomUUID();
  await q(2,'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[roster,companyB,employeeB,'2096-03-02','2096-03-02T09:00:00Z','2096-03-02T17:00:00Z','2096-03-02T08:00:00Z','2096-03-02T18:00:00Z',0,now,'fixture']);
  assert.equal((await post('/api/self/comp-off','employee',{...comp,workDate:'2096-03-03',rosterId:roster})).status,400);
  const sealedComp=await post('/api/self/comp-off','employee',{...comp,workDate:'2097-05-01'},'p0-comp-replay-key');
  assert.equal(sealedComp.status,409,`sealed comp-off: ${await sealedComp.text()}`);
  assert.equal((await post('/api/self/comp-off','employee',comp,null)).status,400);
  const requests=await Promise.all([1,2].map(()=>post('/api/self/comp-off','employee',comp,'p0-comp-replay-key')));
  assert.deepEqual(requests.map(x=>x.status),[201,201]);
  const compBodies=await Promise.all(requests.map(x=>x.json()));assert.deepEqual(compBodies[0],compBodies[1]);
  assert.deepEqual(await (await post('/api/self/comp-off','employee',comp,'p0-comp-replay-key')).json(),compBodies[0]);
  const compId=compBodies[0].id;
  assert.equal((await post('/api/self/comp-off','employee',{...comp,reason:'changed'},'p0-comp-replay-key')).status,409);
  assert.equal((await post(`/api/team/comp-off/${compId}/decision`,'employee',{decision:'Approved',reason:'fixture'})).status,403);
  const decisions=await Promise.all([1,2].map(()=>post(`/api/team/comp-off/${compId}/decision`,'manager',{decision:'Approved',reason:'fixture'},'p0-comp-decision')));
  assert.deepEqual(decisions.map(x=>x.status),[204,204]);
  assert.equal((await post(`/api/team/comp-off/${compId}/decision`,'manager',{decision:'Rejected',reason:'fixture'},'p0-comp-decision')).status,409);
  const enc={leaveTypeId:type,days:2,period:'2096-04',reason:'fixture'};
  assert.equal((await post('/api/self/encashment','employee',{...enc,period:'2097-05'},'p0-encash-replay-key')).status,409);
  const encs=await Promise.all([post('/api/self/encashment','employee',enc,'p0-encash-replay-key'),post('/api/self/encashment','employee',enc,'p0-encash-replay-key')]);
  assert.deepEqual(encs.map(x=>x.status),[201,201]);
  const encBodies=await Promise.all(encs.map(x=>x.json()));assert.deepEqual(encBodies[0],encBodies[1]);
  assert.deepEqual(await (await post('/api/self/encashment','employee',enc,'p0-encash-replay-key')).json(),encBodies[0]);
  const encId=encBodies[0].id;
  assert.equal((await post('/api/self/encashment','employee',{...enc,days:1},'p0-encash-replay-key')).status,409);
  assert.equal((await post(`/api/leave/encashment/${encId}/decision`,'employee',{decision:'Approved',reason:'fixture'})).status,403);
  const approvals=await Promise.all([1,2].map(()=>post(`/api/leave/encashment/${encId}/decision`,'manager',{decision:'Approved',reason:'fixture'},'p0-enc-decision')));
  assert.deepEqual(approvals.map(x=>x.status),[204,204]);
  assert.equal((await post(`/api/leave/encashment/${encId}/decision`,'manager',{decision:'Rejected',reason:'fixture'},'p0-enc-decision')).status,409);
  const compLedger=await q(2,'SELECT idempotency_key FROM leave_ledger WHERE company_id=? AND request_id=?',[companyB,compId]);
  const encLedger=await q(2,'SELECT idempotency_key FROM leave_ledger WHERE company_id=? AND request_id=?',[companyB,encId]);
  assert.deepEqual(compLedger.map(x=>x.idempotency_key),[`compoff:${compId}`]);
  assert.deepEqual(encLedger.map(x=>x.idempotency_key),[`encashment:${encId}`]);
  const expected=expectDatabaseIsolation?0:1;
  assert.equal((await q(1,'SELECT id FROM comp_off_requests WHERE company_id=?',[companyB])).length,expected);
  assert.equal((await q(1,'SELECT id FROM leave_encashment_requests WHERE company_id=?',[companyB])).length,expected);
  return {realLoginAndSessionAuth:true,sealedRequestsBlocked:true,failedWritesNotCached:true,invalidAndMismatchedDatesBlocked:true,crossCompanyHidden:expectDatabaseIsolation,crossCompanyDatabaseHidden:expectDatabaseIsolation,concurrentRequestsAndDecisions:true,ledgerIdempotency:true,apiReplayIdempotency:true,payloadConflictsBlocked:true,authorizationChecked:true};
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
