import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, migrations } from '../server/database.js';
import { createApp } from '../server/app.js';

test('dashboards, preferences and system health are scoped and real-data only',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});const key='Test-only-setup-key-123456789012345';const server=createApp(db,{setupKey:key}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!';
 const req=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const latest=migrations.at(-1).version;assert.equal(db.schemaVersion,latest);
 assert.equal((await db.query('SELECT COUNT(*) AS count FROM schema_migrations'))[0].count,migrations.length);
 assert.equal((await req('/api/setup','POST',{setupKey:key,companyName:'Co',username:'admin',displayName:'Admin',password})).status,201);
 const login=async u=>(await req('/api/login','POST',{username:u,password})).headers.get('set-cookie').split(';')[0];
 const admin=await login('admin');
 const emp=async n=>(await (await req('/api/employees','POST',{employeeNumber:n,displayName:n,email:`${n}@x.test`},admin)).json()).id;
 const worker=await emp('worker'),boss=await emp('boss'),other=await emp('other');
 for(const [employeeId,username,role] of [[worker,'worker','employee'],[boss,'boss','manager'],[other,'other','employee']])assert.equal((await req('/api/employee-accounts','POST',{employeeId,username,password,role},admin)).status,201);
 assert.equal((await req('/api/reporting-lines','PUT',{employeeId:worker,managerEmployeeId:boss},admin)).status,204);
 const w=await login('worker'),b=await login('boss'),o=await login('other');
 const from=new Date(Date.now()-3600000).toISOString(),to=new Date(Date.now()+3600000).toISOString(),date=new Date().toISOString().slice(0,10);
 const win=`from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
 // Employee today state
 let today=await (await req(`/api/self/today?${win}`,'GET',undefined,w)).json();assert.equal(today.punchCount,0);assert.equal(today.currentlyIn,false);
 assert.equal((await req('/api/self/punches','POST',{direction:'IN'},w)).status,201);
 today=await (await req(`/api/self/today?${win}`,'GET',undefined,w)).json();assert.equal(today.punchCount,1);assert.equal(today.currentlyIn,true);
 assert.equal((await (await req(`/api/self/today?${win}`,'GET',undefined,o)).json()).punchCount,0,'other employee is isolated');
 assert.equal((await req(`/api/self/today?from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date(Date.now()+86400000*5).toISOString())}`,'GET',undefined,w)).status,400);
 assert.equal((await req(`/api/self/today?${win}`,'GET',undefined,admin)).status,403,'admin without employee link');
 const days=await (await req(`/api/self/days?${win}&timeZone=Asia/Kolkata`,'GET',undefined,w)).json();assert.equal(days.days.length,1);assert.equal(days.days[0].currentlyIn,true);
 assert.equal((await req(`/api/self/days?${win}&timeZone=Not/AZone`,'GET',undefined,w)).status,400);
 const cal=await (await req(`/api/self/calendar?from=${date}&to=${date}`,'GET',undefined,w)).json();assert.equal(cal.weeklyOffDays,null);
 // Manager overview
 assert.equal((await req(`/api/team/overview?${win}&date=${date}`,'GET',undefined,w)).status,403);
 const team=await (await req(`/api/team/overview?${win}&date=${date}`,'GET',undefined,b)).json();assert.equal(team.teamSize,1);assert.equal(team.currentlyIn,1);assert.equal(team.members[0].display_name,'worker');
 const td=await (await req(`/api/team/days?${win}&timeZone=UTC&fromDate=${date}&toDate=${date}`,'GET',undefined,b)).json();assert.equal(td.days.length,1);assert.equal(td.days[0].employee_id,worker);
 assert.equal((await req(`/api/team/days?${win}&timeZone=UTC&fromDate=${date}&toDate=${date}`,'GET',undefined,o)).status,403);
 // Operations
 assert.equal((await req(`/api/dashboard/operations?${win}&date=${date}`,'GET',undefined,w)).status,403);
 const ops=await (await req(`/api/dashboard/operations?${win}&date=${date}`,'GET',undefined,admin)).json();
 assert.equal(ops.people.active,3);assert.equal(ops.attendance.employeesWithPunch,1);assert.equal(ops.devices.online,null,'untracked telemetry is null, not zero');assert.equal(ops.payroll.enabled,false);
 // System health
 assert.equal((await req('/api/system/health','GET',undefined,b)).status,403);
 const health=await (await req('/api/system/health','GET',undefined,admin)).json();assert.equal(health.database.reachable,true);assert.equal(health.database.schemaVersion,latest);assert.equal(health.security.setupKeyPresent,true);assert.equal(health.backup.configured,false);
 // Preferences
 assert.equal((await req('/api/preferences/global','PUT',{theme:'dark',palette:'midnight',workspace:'my',pageSize:50,numberFormat:'indian'},w)).status,204);
 assert.equal((await req('/api/preferences/global','PUT',{theme:'dark',isAdmin:true},w)).status,400,'unknown keys rejected');
 assert.equal((await req('/api/preferences/workspace:my','PUT',{tab:'leave',hiddenWidgets:['recent-punches']},w)).status,204);
 assert.equal((await req('/api/preferences/workspace:root','PUT',{tab:'leave'},w)).status,400);
 const prefs=await (await req('/api/preferences','GET',undefined,w)).json();assert.equal(prefs.global.theme,'dark');assert.equal(prefs['workspace:my'].tab,'leave');
 assert.deepEqual(await (await req('/api/preferences','GET',undefined,o)).json(),{},'preferences are per user');
});
