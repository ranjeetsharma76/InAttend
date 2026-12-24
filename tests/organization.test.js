import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

test('role separation, multi-company scope, organization masters and employment history',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});const key='Test-only-setup-key-123456789012345';const server=createApp(db,{setupKey:key}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!';
 const req=(path,method='GET',body,cookie,company)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...(company?{'x-company-id':company}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const json=async r=>{const x=await r;return x.json()};
 assert.equal((await req('/api/setup','POST',{setupKey:key,companyName:'Co',username:'owner',displayName:'Owner',password})).status,201);
 const login=async u=>(await req('/api/login','POST',{username:u,password})).headers.get('set-cookie').split(';')[0];
 const owner=await login('owner');
 const me=await json(req('/api/me','GET',undefined,owner));
 for(const p of ['people.write','devices.manage','system.read','access.admins'])assert.ok(me.user.permissions.includes(p),p);
 // Separate administrator roles
 for(const [u,roles] of [['sysadmin',['system_admin']],['hradmin',['hr_admin']],['opsadmin',['attendance_admin']]])assert.equal((await req('/api/admin-users','POST',{username:u,displayName:u,password,roles},owner)).status,201);
 const sys=await login('sysadmin'),hr=await login('hradmin'),ops=await login('opsadmin');
 assert.equal((await req('/api/employees','GET',undefined,sys)).status,403,'system admin has no HR data');
 assert.equal((await req('/api/punches','GET',undefined,sys)).status,403);
 assert.equal((await req('/api/system/health','GET',undefined,sys)).status,200);
 assert.equal((await req('/api/system/health','GET',undefined,hr)).status,403);
 assert.equal((await req('/api/devices','GET',undefined,hr)).status,403);
 assert.equal((await req('/api/devices','GET',undefined,ops)).status,403,'attendance admin does not manage biometric hardware');
 assert.equal((await req('/api/devices/directory','GET',undefined,ops)).status,403);
 assert.equal((await req('/api/kiosk/overview','GET',undefined,ops)).status,403,'attendance admin does not manage site kiosks');
 assert.equal((await req('/api/kiosk/overview','GET',undefined,hr)).status,403);
 assert.equal((await req('/api/devices','GET',undefined,sys)).status,200,'system admin manages biometric hardware');
 assert.equal((await req('/api/kiosk/overview','GET',undefined,sys)).status,200,'system admin manages site kiosks');
 const devDir=await json(req('/api/devices/directory','GET',undefined,sys));assert.ok(Array.isArray(devDir.sites)&&Array.isArray(devDir.employees));
 assert.equal((await req('/api/employees','POST',{employeeNumber:'X',displayName:'X',email:'x@x.test'},ops)).status,403);
 assert.equal((await req('/api/admin-users','POST',{username:'h2',displayName:'h2',password,roles:['system_admin']},hr)).status,403,'HR cannot create administrators');
 // Role assignment and lockout guard
 const users=await json(req('/api/access/assignments','GET',undefined,sys));const sysId=users.find(u=>u.username==='sysadmin').id,ownerId=users.find(u=>u.username==='owner').id;
 assert.equal((await req('/api/access/assignments','POST',{userId:sysId,role:'hr_admin'},sys)).status,403,'system-only admin cannot grant themselves HR access');
 assert.equal((await req('/api/access/assignments','POST',{userId:ownerId,role:'attendance_admin'},sys)).status,403,'system-only admin cannot grant a role they do not hold');
 assert.equal((await req('/api/access/assignments/revoke','POST',{userId:ownerId,role:'hr_admin'},sys)).status,403,'system-only admin cannot revoke HR roles');
 assert.equal((await req('/api/admin-users','POST',{username:'unauthorized',displayName:'Unauthorized',password,roles:['hr_admin']},sys)).status,403,'system-only admin cannot create an HR account');
 assert.equal((await req('/api/employees','GET',undefined,sys)).status,403,'failed escalation must not change permissions');
 assert.equal((await req('/api/access/assignments/revoke','POST',{userId:sysId,role:'system_admin'},owner)).status,204);
 assert.equal((await req('/api/access/assignments/revoke','POST',{userId:ownerId,role:'system_admin'},owner)).status,409,'last system admin stays');
 assert.equal((await req('/api/access/assignments','POST',{userId:sysId,role:'system_admin'},owner)).status,204);
 // Organization masters and default site
 const sites=await json(req('/api/org/sites','GET',undefined,hr));assert.equal(sites.length,1);assert.equal(sites[0].code,'MAIN');
 assert.equal((await req('/api/org/sites','POST',{code:'pun',name:'Pune plant',timeZone:'Not/AZone'},hr)).status,400);
 const pune=(await json(req('/api/org/sites','POST',{code:'pun',name:'Pune plant',timeZone:'Asia/Kolkata'},hr))).id;
 assert.equal((await req('/api/org/sites','POST',{code:'X',name:'X',timeZone:'UTC'},ops)).status,403);
 const dept=(await json(req('/api/org/masters','POST',{kind:'department',code:'eng',name:'Engineering'},hr))).id;
 assert.equal((await json(req('/api/org/masters?kind=department','GET',undefined,ops))).length,1);
 // Employee with employment and assignment
 const emp=(await json(req('/api/employees','POST',{employeeNumber:'E1',displayName:'Asha',email:'asha@x.test',hireDate:'2026-01-05',departmentId:dept},hr))).id;
 let list=await json(req('/api/employees','GET',undefined,hr));assert.equal(list[0].site_name,'Main site');assert.equal(list[0].department_name,'Engineering');assert.equal(list[0].hire_date,'2026-01-05');
 assert.equal((await req('/api/employees','POST',{employeeNumber:'E2',displayName:'B',email:'b@x.test',siteId:'00000000-0000-4000-8000-000000000000'},hr)).status,404);
 assert.equal((await req(`/api/employees/${emp}/transfer`,'POST',{effectiveFrom:'2026-01-05',siteId:pune},hr)).status,400,'transfer must be after current start');
 assert.equal((await req(`/api/employees/${emp}/transfer`,'POST',{effectiveFrom:'2026-06-01',siteId:pune,departmentId:dept},hr)).status,204);
 let profile=await json(req(`/api/employees/${emp}`,'GET',undefined,hr));assert.equal(profile.assignments.length,2);assert.equal(profile.assignments[1].effective_to,'2026-05-31');assert.equal(profile.assignments[0].site_name,'Pune plant');
 const senior=(await json(req('/api/org/masters','POST',{kind:'designation',code:'sr',name:'Senior Engineer'},hr))).id;
 assert.equal((await req(`/api/employees/${emp}/transfer`,'POST',{effectiveFrom:'2026-06-02',siteId:pune,designationId:senior},hr)).status,204);
 profile=await json(req(`/api/employees/${emp}`,'GET',undefined,hr));
 assert.equal(profile.assignments[0].department_id,dept);
 assert.equal(profile.assignments[0].designation_id,senior);
 assert.equal(profile.assignments[1].effective_to,'2026-06-01');
 assert.equal((await req(`/api/employees/${emp}/separate`,'POST',{lastWorkingDate:'2026-06-01',reason:'Conflict'},hr)).status,409);
 // Employee account loses self-service on separation; history is kept; rehire opens a new span
 assert.equal((await req('/api/employee-accounts','POST',{employeeId:emp,username:'asha',password,role:'employee'},hr)).status,201);const asha=await login('asha');
 assert.equal((await req('/api/self','GET',undefined,asha)).status,200);
 const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10),today=new Date().toISOString().slice(0,10);
 assert.equal((await req(`/api/employees/${emp}/separate`,'POST',{lastWorkingDate:tomorrow,reason:'Resigned'},hr)).status,400,'future separation needs scheduler');
 assert.equal((await req(`/api/employees/${emp}/separate`,'POST',{lastWorkingDate:today,reason:'Resigned'},hr)).status,204);
 assert.equal((await req('/api/self','GET',undefined,asha)).status,403);
 assert.equal((await req(`/api/employees/${emp}/rehire`,'POST',{hireDate:today,siteId:pune},hr)).status,400);
 assert.equal((await req(`/api/employees/${emp}/rehire`,'POST',{hireDate:tomorrow,siteId:pune},hr)).status,204);
 profile=await json(req(`/api/employees/${emp}`,'GET',undefined,hr));assert.equal(profile.employments.length,2);assert.equal(profile.employee.status,'Active');assert.equal(profile.employments[1].end_reason,'Resigned');
 // Site with active employees cannot be deactivated
 assert.equal((await req(`/api/org/sites/${pune}`,'PATCH',{status:'Inactive'},hr)).status,409);
 // Multi-company: creator gets roles in the new company; data is isolated; outsiders are refused
 const co2=(await json(req('/api/org/companies','POST',{name:'Co Two'},hr))).id;
 assert.equal((await req('/api/org/companies','POST',{name:'co two'},hr)).status,409);
 const hrMe=await json(req('/api/me','GET',undefined,hr,co2));assert.equal(hrMe.company.id,co2);assert.equal(hrMe.companies.length,2);assert.ok(hrMe.user.permissions.includes('people.write'));
 assert.equal((await json(req('/api/employees','GET',undefined,hr,co2))).length,0);
 assert.equal((await json(req('/api/org/sites','GET',undefined,hr,co2))).length,1);
 assert.equal((await req('/api/employees','GET',undefined,ops,co2)).status,403,'no assignment in company two');
 assert.equal((await req('/api/self','GET',undefined,asha,co2)).status,403);
 // Organization display defaults & application module governance belong to System Admin (not HR)
 assert.equal((await req('/api/org/settings/appearance','PUT',{palette:'midnight',pageSize:25},hr)).status,403);
 assert.equal((await req('/api/org/settings/appearance','PUT',{palette:'midnight',pageSize:25,numberFormat:'indian'},sys)).status,204);
 assert.equal((await json(req('/api/org/settings','GET',undefined,ops))).appearance.palette,'midnight');
 assert.equal((await req('/api/org/features','PUT',{setupMode:'advanced',reason:'HR attempt'},hr)).status,403,'HR cannot modify application modules');
 assert.equal((await req('/api/org/features','PUT',{setupMode:'advanced',reason:'System admin module setup'},sys)).status,204,'System admin owns application modules');
 assert.equal((await req('/api/helpdesk/tickets','GET',undefined,sys)).status,403,'System admin stays isolated from HR helpdesk');
 assert.equal((await req('/api/announcements','POST',{title:'Test',body:'Body text'},sys)).status,403,'System admin stays isolated from HR announcements');
});
