import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('overtime approval is scoped, evidence-bound and exception reviews preserve punches',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'}),server=createApp(db,{setupKey:'Test-only-setup-key-123456789012345'}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!';
 const req=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await req('/api/setup','POST',{setupKey:'Test-only-setup-key-123456789012345',companyName:'Test',username:'admin',displayName:'Admin',password})).status,201);
 const login=async username=>(await req('/api/login','POST',{username,password})).headers.get('set-cookie').split(';')[0],admin=await login('admin');
 async function employee(name,role){const made=await req('/api/employees','POST',{employeeNumber:name,displayName:name,email:`${name}@example.test`},admin),id=(await made.json()).id;assert.equal((await req('/api/employee-accounts','POST',{employeeId:id,username:name,password,role},admin)).status,201);return id}
 const worker=await employee('worker','employee'),boss=await employee('boss','manager'),other=await employee('other','manager');assert.ok(other);assert.equal((await req('/api/reporting-lines','PUT',{employeeId:worker,managerEmployeeId:boss},admin)).status,204);
 const w=await login('worker'),m=await login('boss'),outsider=await login('other'),company=(await db.query('SELECT company_id FROM employees WHERE id=?',[worker]))[0].company_id,now=new Date().toISOString();
 assert.equal((await req('/api/attendance/policies','POST',{effectiveFrom:'2020-01-01',maxOvertimeMinutes:120,reason:'retroactive'},admin)).status,400);
 const policy=randomUUID();await db.query('INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[policy,company,'2020-01-01',120,'Test',now,'test']);
 const roster=randomUUID();await db.query('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[roster,company,worker,'2020-01-02','2020-01-02T03:00:00.000Z','2020-01-02T11:00:00.000Z','2020-01-02T02:00:00.000Z','2020-01-02T14:00:00.000Z',0,now,'test']);
 const punch=async(at,direction)=>db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,worker,at,direction,'Test',now]);
 await punch('2020-01-02T03:00:00.000Z','IN');await punch('2020-01-02T12:00:00.000Z','OUT');
 assert.equal((await req('/api/self/overtime','POST',{rosterId:roster,minutes:61,reason:'Work'},w)).status,409);
 const created=await req('/api/self/overtime','POST',{rosterId:roster,minutes:20,reason:'Work'},w);assert.equal(created.status,201);const id=(await created.json()).id;
 assert.equal((await req('/api/self/overtime','POST',{rosterId:roster,minutes:30,reason:'Duplicate'},w)).status,409);
 assert.equal((await req(`/api/team/overtime/${id}/decision`,'POST',{decision:'Approved',reason:'Checked'},outsider)).status,404);
 const work={mode:'WFH',startDate:'2020-01-03',endDate:'2020-01-03',reason:'Remote work'};
 const submitted=await req('/api/self/work-modes','POST',work,w);
 assert.equal(submitted.status,201);
 const workId=(await submitted.json()).id;
 const draft=await req('/api/payroll/drafts','POST',{period:'2020-01'},admin);
 const path='/api/payroll/drafts/'+(await draft.json()).id+'/reconciliation';
 assert.equal((await req(path,'POST',{state:'Closing',reasonCode:'review',reason:'Test attendance lock'},admin)).status,204);
 const approval={decision:'Approved',reason:'Checked'};
 for(const url of ['/api/team/overtime/'+id+'/decision','/api/team/work-modes/'+workId+'/decision']){
   const result=await req(url,'POST',approval,m);
   assert.equal(result.status,409);
   assert.match((await result.json()).error,/locked/);
 }
 const batch=await req('/api/team/work-modes/bulk-decision','POST',{...approval,ids:[workId]},m);
 assert.equal((await batch.json()).processed,0);
 const late=await req('/api/self/work-modes','POST',{...work,mode:'OnDuty',startDate:'2020-01-04',endDate:'2020-01-04'},w);
 assert.equal(late.status,409);
 assert.equal((await req(path,'POST',{state:'Reopened',reasonCode:'correction',reason:'Continue review'},admin)).status,204);
 assert.equal((await req('/api/team/work-modes/'+workId+'/decision','POST',approval,m)).status,204);
 await punch('2020-01-02T13:00:00.000Z','IN');assert.equal((await req(`/api/team/overtime/${id}/decision`,'POST',{decision:'Approved',reason:'Checked'},m)).status,409);
 assert.equal((await req(`/api/team/overtime/${id}/decision`,'POST',{decision:'Rejected',reason:'Evidence changed'},m)).status,204);
 assert.equal((await req(`/api/attendance/rosters/${roster}/reviews`,'POST',{disposition:'Correction required',reason:'Missing punch'},admin)).status,201);
 const review=await (await req(`/api/attendance/rosters/${roster}/reviews`,'GET',undefined,admin)).json();assert.equal(review.reviews[0].current,true);assert.equal(review.exceptions[0],'Missing OUT punch');
 await punch('2020-01-02T13:15:00.000Z','OUT');const updated=await (await req(`/api/attendance/rosters/${roster}/reviews`,'GET',undefined,admin)).json();assert.equal(updated.reviews[0].current,false);assert.equal((await db.query('SELECT id FROM punches WHERE employee_id=?',[worker])).length,4);
 const retry=await req('/api/self/overtime','POST',{rosterId:roster,minutes:75,reason:'Confirmed work'},w);assert.equal(retry.status,201);const retryId=(await retry.json()).id;assert.equal((await req(`/api/team/overtime/${retryId}/decision`,'POST',{decision:'Approved',reason:'Reviewed'},m)).status,204);assert.equal((await req(`/api/team/overtime/${retryId}/decision`,'POST',{decision:'Approved',reason:'Again'},m)).status,409);
});
