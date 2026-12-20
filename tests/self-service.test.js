import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { randomUUID } from 'node:crypto';

test('employee requests, manager decisions, and isolation',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});const server=createApp(db,{setupKey:'Test-only-setup-key-123456789012345'}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!';
 const req=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const setup={setupKey:'Test-only-setup-key-123456789012345',companyName:'Company',username:'admin',displayName:'Admin',password};assert.equal((await req('/api/setup','POST',setup)).status,201);
 async function login(username){const r=await req('/api/login','POST',{username,password});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
 const admin=await login('admin');
 async function employee(n){const r=await req('/api/employees','POST',{employeeNumber:n,displayName:n,email:`${n}@example.test`},admin);assert.equal(r.status,201);return (await r.json()).id}
 const worker=await employee('worker'),boss=await employee('boss'),outsider=await employee('outsider'),otherBoss=await employee('otherboss');
 const foreignCompany=randomUUID(),foreignEmployee=randomUUID(),now=new Date().toISOString();await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[foreignCompany,'Outside',now]);await db.query('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[foreignEmployee,foreignCompany,'foreign','Foreign','foreign@example.test','Active',now]);
 assert.equal((await req('/api/employee-accounts','POST',{employeeId:foreignEmployee,username:'foreign',password,role:'employee'},admin)).status,404);
 assert.equal((await req('/api/reporting-lines','PUT',{employeeId:worker,managerEmployeeId:foreignEmployee},admin)).status,404);
 for(const [employeeId,username,role] of [[worker,'worker','employee'],[boss,'boss','manager'],[outsider,'outsider','employee'],[otherBoss,'otherboss','manager']])assert.equal((await req('/api/employee-accounts','POST',{employeeId,username,password,role},admin)).status,201);
 assert.equal((await req('/api/reporting-lines','PUT',{employeeId:worker,managerEmployeeId:boss},admin)).status,204);
 assert.equal((await req('/api/reporting-lines','PUT',{employeeId:worker,managerEmployeeId:outsider},admin)).status,400);
 assert.equal((await req('/api/leave/calendar','PUT',{weeklyOffDays:[0,6]},admin)).status,204);
 const workerCookie=await login('worker'),bossCookie=await login('boss'),outsiderCookie=await login('outsider'),otherBossCookie=await login('otherboss');
 const adminUser=(await (await req('/api/me','GET',undefined,admin)).json()).user;
 const adminEmployee=await employee('adminemployee');
 assert.equal((await req('/api/access/link','POST',{userId:adminUser.id,employeeId:adminEmployee},admin)).status,204);
 assert.equal((await req('/api/access/manager-role','POST',{userId:adminUser.id},admin)).status,204);
 const multi=(await (await req('/api/me','GET',undefined,admin)).json()).user;assert.equal(multi.hasEmployee,true);assert.ok(multi.roles.includes('admin'));assert.ok(multi.roles.includes('manager'));
 assert.equal((await req('/api/team/leave','GET',undefined,admin)).status,200);
 assert.equal((await req('/api/access/manager-role','POST',{userId:adminUser.id},workerCookie)).status,403);
 assert.equal((await req('/api/admin-users','POST',{username:'admin2',displayName:'Admin 2',password},admin)).status,201);
 const admin2=await login('admin2');const adminOwn=await req('/api/leave/requests','POST',{employeeId:adminEmployee,from:'2027-01-04',to:'2027-01-05',reason:'Personal'},admin2);assert.equal(adminOwn.status,201);const adminOwnId=(await adminOwn.json()).id;
 assert.equal((await req(`/api/leave/requests/${adminOwnId}/decision`,'POST',{decision:'Approved',reason:'No'},admin)).status,403);
 assert.equal((await req('/api/employees','GET',undefined,workerCookie)).status,403);
 assert.equal((await req('/api/team/leave','GET',undefined,workerCookie)).status,403);
 assert.equal((await req('/api/self/punches','POST',{direction:'IN',employeeId:outsider},workerCookie)).status,201);
 assert.equal((await req('/api/self/punches','POST',{direction:'OUT',workMode:'Office'},workerCookie)).status,201);
 assert.equal((await (await req('/api/self/punches','GET',undefined,workerCookie)).json()).find(x=>x.direction==='OUT').work_mode,'Office');
 const proposed=new Date(Date.now()-86400000).toISOString();
 const reg=await req('/api/self/regularizations','POST',{occurredAt:proposed,direction:'IN',reason:'Forgot to punch'},workerCookie);assert.equal(reg.status,201);const regId=(await reg.json()).id;
 assert.equal((await req(`/api/team/regularizations/${regId}/decision`,'POST',{decision:'Approved',reason:'Checked'},otherBossCookie)).status,404);
 assert.equal((await req(`/api/team/regularizations/${regId}/decision`,'POST',{decision:'Approved',reason:'Checked'},bossCookie)).status,204);
 assert.equal((await req(`/api/team/regularizations/${regId}/decision`,'POST',{decision:'Approved',reason:'Again'},bossCookie)).status,409);
 assert.equal((await (await req('/api/self/punches','GET',undefined,workerCookie)).json()).filter(x=>x.source==='Regularization').length,1);
 const duplicate=await req('/api/self/regularizations','POST',{occurredAt:proposed,direction:'IN',reason:'Duplicate'},workerCookie);assert.equal(duplicate.status,201);
 assert.equal((await req(`/api/team/regularizations/${(await duplicate.json()).id}/decision`,'POST',{decision:'Approved',reason:'Checked'},bossCookie)).status,409);
 assert.equal((await (await req('/api/self/punches','GET',undefined,outsiderCookie)).json()).length,0);
 const teamPunches=await (await req('/api/team/punches','GET',undefined,bossCookie)).json();assert.equal(teamPunches.length,3);assert.equal(teamPunches[0].display_name,'worker');
 const teamOverview=await (await req('/api/team/site-overview','GET',undefined,bossCookie)).json();assert.equal(teamOverview.teamSize,1);assert.equal(teamOverview.members[0].timeZone,'Asia/Kolkata');assert.equal(teamOverview.members[0].punchCount,2);
 assert.equal((await req('/api/team/site-overview','GET',undefined,outsiderCookie)).status,403);
 const companyId=(await db.query('SELECT company_id FROM employees WHERE id=?',[worker]))[0].company_id;
 await db.query('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),companyId,worker,'2026-01-05','2026-01-05T03:30:00.000Z','2026-01-05T12:00:00.000Z','2026-01-05T03:00:00.000Z','2026-01-05T12:30:00.000Z',10,new Date().toISOString(),adminUser.id]);
 const rosterView=await (await req('/api/team/rosters?date=2026-01-05','GET',undefined,bossCookie)).json();assert.equal(rosterView.members.length,1);assert.equal(rosterView.members[0].id,worker);assert.equal(rosterView.members[0].roster.outcome,'Absent');
 const otherRosterView=await (await req('/api/team/rosters?date=2026-01-05','GET',undefined,otherBossCookie)).json();assert.equal(otherRosterView.members.length,0);
 assert.equal((await req('/api/team/rosters?date=2026-01-05','GET',undefined,outsiderCookie)).status,403);
 const eventDate=new Date().toISOString().slice(0,10),birthday=eventDate.slice(5),lastYear=String(Number(eventDate.slice(0,4))-1);
 assert.equal((await req(`/api/employees/${worker}/birthday`,'PUT',{birthday},workerCookie)).status,403);
 assert.equal((await req(`/api/employees/${worker}/birthday`,'PUT',{birthday:'02-30'},admin)).status,400);
 assert.equal((await req(`/api/employees/${worker}/birthday`,'PUT',{birthday},admin)).status,204);
 assert.equal((await req(`/api/employees/${outsider}/birthday`,'PUT',{birthday},admin)).status,204);
 await db.query('UPDATE employments SET start_date=? WHERE employee_id=?',[`${lastYear}-${birthday}`,worker]);
 const originalScope=db.scopedTransaction;let milestoneScoped=false;
 db.scopedTransaction=(identity,fn)=>originalScope(identity,q=>fn(async(sql,args)=>{if(sql.includes('SELECT DISTINCT e.id,e.display_name,e.birthday_mmdd')){milestoneScoped=true;assert.equal(identity.company_id,companyId)}return q(sql,args)}));
 const events=await (await req(`/api/self/team-milestones?from=${eventDate}`,'GET',undefined,bossCookie)).json();assert.ok(milestoneScoped);db.scopedTransaction=originalScope;assert.ok(events.events.some(e=>e.employeeId===worker&&e.type==='birthday'));assert.ok(events.events.some(e=>e.employeeId===worker&&e.type==='anniversary'));assert.ok(!events.events.some(e=>e.employeeId===outsider));assert.ok(events.events.every(e=>!('birthYear' in e)));
 assert.equal((await req('/api/self/leave','POST',{from:'2026-12-21',to:'2026-12-27',reason:'Family'},outsiderCookie)).status,400);
 const created=await req('/api/self/leave','POST',{from:'2026-12-21',to:'2026-12-27',reason:'Family',employeeId:outsider},workerCookie);assert.equal(created.status,201);const id=(await created.json()).id;
 assert.equal((await (await req('/api/self/leave','GET',undefined,outsiderCookie)).json()).length,0);
 const queue=await (await req('/api/team/leave','GET',undefined,bossCookie)).json();assert.equal(queue.length,1);assert.equal(queue[0].employee_id,worker);assert.equal(queue[0].leave_days,5);
 assert.equal((await req(`/api/team/leave/${id}/decision`,'POST',{decision:'Approved',reason:'OK'},outsiderCookie)).status,403);
 assert.equal((await req(`/api/team/leave/${id}/decision`,'POST',{decision:'Approved',reason:'OK'},otherBossCookie)).status,404);
 assert.equal((await req(`/api/team/leave/${id}/decision`,'POST',{decision:'Rejected',reason:'Please reschedule'},bossCookie)).status,204);
 assert.equal((await (await req('/api/self/leave','GET',undefined,workerCookie)).json())[0].decision_reason,'Please reschedule');
 const another=await req('/api/self/leave','POST',{from:'2026-12-28',to:'2026-12-29',reason:'Personal'},workerCookie);const anotherId=(await another.json()).id;
 assert.equal((await req(`/api/team/leave/${anotherId}/decision`,'POST',{decision:'Approved',reason:'Coverage arranged'},bossCookie)).status,204);
 assert.equal((await req(`/api/team/leave/${anotherId}/decision`,'POST',{decision:'Approved',reason:'Again'},bossCookie)).status,409);
 assert.ok((await (await req('/api/self/leave','GET',undefined,workerCookie)).json()).some(x=>x.status==='Approved'&&x.decision_reason==='Coverage arranged'));
 const holiday=await req('/api/optional-holidays','POST',{date:'2026-12-24',name:'Optional test',category:'optional'},admin);assert.equal(holiday.status,201);const holidayId=(await holiday.json()).id;
 const holidayRequest=await req(`/api/self/holidays/${holidayId}/request`,'POST',undefined,workerCookie);assert.equal(holidayRequest.status,201);const holidayRequestId=(await holidayRequest.json()).id;
 assert.equal((await req(`/api/team/holidays/${holidayRequestId}/decision`,'POST',{decision:'Approved',reason:'OK'},otherBossCookie)).status,404);
 assert.equal((await req(`/api/team/holidays/${holidayRequestId}/decision`,'POST',{decision:'Approved',reason:'OK'},bossCookie)).status,204);
 const leaveAfterHoliday=await req('/api/self/leave','POST',{from:'2026-12-23',to:'2026-12-25',reason:'Holiday test'},workerCookie);assert.equal(leaveAfterHoliday.status,201);
 const myLeave=await (await req('/api/self/leave','GET',undefined,workerCookie)).json();assert.ok(myLeave.some(x=>x.reason==='Holiday test'&&x.leave_days===2));
 const trackedId=(await leaveAfterHoliday.json()).id;
 assert.equal((await req('/api/leave/balances/credit','POST',{employeeId:worker,days:1,reason:'Opening'},admin)).status,204);
 assert.equal((await req(`/api/team/leave/${trackedId}/decision`,'POST',{decision:'Approved',reason:'Coverage'},bossCookie)).status,409);
 assert.equal((await req('/api/leave/balances/credit','POST',{employeeId:worker,days:2,reason:'Additional credit'},admin)).status,204);
 assert.equal((await req(`/api/team/leave/${trackedId}/decision`,'POST',{decision:'Approved',reason:'Coverage'},bossCookie)).status,204);
 const balance=await (await req('/api/self/leave-balance','GET',undefined,workerCookie)).json();assert.equal(balance.days,1);
 const ledger=await db.query('SELECT days FROM leave_ledger WHERE request_id=?',[trackedId]);assert.equal(ledger.length,1);assert.equal(Number(ledger[0].days),-2);
 assert.equal((await (await req('/api/self/leave-ledger','GET',undefined,workerCookie)).json()).length,3);
 assert.equal((await (await req('/api/self/leave-ledger','GET',undefined,outsiderCookie)).json()).length,0);
 const concurrentIds=[];for(const day of ['2027-01-06','2027-01-07']){const r=await req('/api/self/leave','POST',{from:day,to:day,reason:'Concurrent test'},workerCookie);assert.equal(r.status,201);concurrentIds.push((await r.json()).id)}
 const concurrent=await Promise.all(concurrentIds.map(requestId=>req(`/api/team/leave/${requestId}/decision`,'POST',{decision:'Approved',reason:'Test'},bossCookie)));
 assert.deepEqual(concurrent.map(r=>r.status).sort(),[204,409]);assert.equal((await (await req('/api/self/leave-balance','GET',undefined,workerCookie)).json()).days,0);
 assert.equal((await req('/api/access/manager-revoke','POST',{userId:adminUser.id},admin)).status,204);
 assert.equal((await req('/api/team/leave','GET',undefined,admin)).status,403);assert.equal((await req('/api/employees','GET',undefined,admin)).status,200);
 assert.equal((await req('/api/password/change','POST',{currentPassword:'wrong',newPassword:'New-Password-2026!'},workerCookie)).status,403);
 assert.equal((await req('/api/password/change','POST',{currentPassword:password,newPassword:'New-Password-2026!'},workerCookie)).status,204);
 assert.equal((await req('/api/self','GET',undefined,workerCookie)).status,401);
});

test('punch out pairs cleanly even if an earlier IN punch is future-skewed and /api/self includes site geofence metadata', async t => {
 const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
 const server = createApp(db, { setupKey: 'Test-only-setup-key-123456789012345' }).listen(0, '127.0.0.1');
 await new Promise(r => server.once('listening', r));
 t.after(async () => { await new Promise(r => server.close(r)); await db.close(); });
 const base = `http://127.0.0.1:${server.address().port}`;
 const password = 'Testing-Password-2026!';
 const req = (path, method = 'GET', body, cookie) => fetch(base + path, {
   method,
   headers: { origin: 'http://localhost:5173', ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
   ...(body ? { body: JSON.stringify(body) } : {}),
 });
 assert.equal((await req('/api/setup', 'POST', { setupKey: 'Test-only-setup-key-123456789012345', companyName: 'GeoCo', username: 'admin', displayName: 'Admin', password })).status, 201);
 const login = async (username) => {
   const r = await req('/api/login', 'POST', { username, password });
   assert.equal(r.status, 200);
   return r.headers.get('set-cookie').split(';')[0];
 };
 const admin = await login('admin');
 const empRes = await req('/api/employees', 'POST', { employeeNumber: 'E-GEO', displayName: 'Geo Worker', email: 'geo@example.test' }, admin);
 assert.equal(empRes.status, 201);
 const empId = (await empRes.json()).id;
 assert.equal((await req('/api/employee-accounts', 'POST', { employeeId: empId, username: 'geoworker', password, role: 'employee' }, admin)).status, 201);
 const workerCookie = await login('geoworker');

 // Attach a site with geofence coordinates via employee_assignments and verify /api/self exposes them
 const companyId = (await db.query('SELECT company_id FROM employees WHERE id=?', [empId]))[0].company_id;
 const siteId = randomUUID();
 const nowIso = new Date().toISOString();
 await db.query(
   'INSERT INTO sites(id,company_id,code,name,time_zone,status,latitude,longitude,geofence_radius_m,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
   [siteId, companyId, 'BLR-HQ', 'Bengaluru HQ', 'Asia/Kolkata', 'Active', 12.9716, 77.5946, 250, nowIso]
 );
 const employmentId = (await db.query('SELECT id FROM employments WHERE employee_id=? LIMIT 1', [empId]))[0].id;
 await db.query(
   'INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,site_id,effective_from,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',
   [randomUUID(), companyId, empId, employmentId, siteId, '2026-01-01', nowIso, empId]
 );
 const selfBefore = await (await req('/api/self', 'GET', undefined, workerCookie)).json();
 const blrSite = selfBefore.sites.find(s => s.code === 'BLR-HQ');
 assert.ok(blrSite);
 assert.equal(Number(blrSite.geofence_radius_m), 250);
 assert.ok(Number.isFinite(Number(blrSite.latitude)));
 assert.ok(Number.isFinite(Number(blrSite.longitude)));

 // Insert a future-skewed IN punch (+2 hours ahead of server clock)
 const futureInIso = new Date(Date.now() + 2 * 3600000).toISOString();
 const winFrom = new Date(Date.now() - 12 * 3600000).toISOString();
 const winTo = new Date(Date.now() + 12 * 3600000).toISOString();
 await db.query(
   'INSERT INTO punches(id,company_id,employee_id,direction,occurred_at,source,work_mode,created_at) VALUES(?,?,?,?,?,?,?,?)',
   [randomUUID(), companyId, empId, 'IN', futureInIso, 'Web', 'Site', nowIso]
 );
 const todayUrl = `/api/self/today?from=${encodeURIComponent(winFrom)}&to=${encodeURIComponent(winTo)}`;
 const todayIn = await (await req(todayUrl, 'GET', undefined, workerCookie)).json();
 assert.equal(todayIn.currentlyIn, true);

 // Punch OUT should pair strictly after the future-skewed IN punch and clear currentlyIn
 const outRes = await req('/api/self/punches', 'POST', { direction: 'OUT', workMode: 'WFH' }, workerCookie);
 assert.equal(outRes.status, 201);
 const outBody = await outRes.json();
 assert.ok(Date.parse(outBody.occurredAt) > Date.parse(futureInIso));
 const todayAfter = await (await req(todayUrl, 'GET', undefined, workerCookie)).json();
 assert.equal(todayAfter.currentlyIn, false);
});

