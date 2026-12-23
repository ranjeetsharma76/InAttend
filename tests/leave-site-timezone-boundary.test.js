import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('site-scoped balances show the same assignment used for authorization at a local-day boundary',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-30T20:00:00Z')});
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const server=createApp(db,{setupKey:'synthetic-setup-key-only-at-least-32-chars'}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await db.close();t.mock.timers.reset()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Synthetic-Password-123!';
 const request=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const read=async(res,status)=>{assert.equal(res.status,status,await res.clone().text());return res.json()};
 assert.equal((await request('/api/setup','POST',{setupKey:'synthetic-setup-key-only-at-least-32-chars',companyName:'Test',username:'admin',displayName:'Admin',password})).status,201);
 const login=async username=>{const response=await request('/api/login','POST',{username,password});assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0]};
 const admin=await login('admin');
 const oldSite=(await read(await request('/api/org/sites','GET',undefined,admin),200))[0].id;
 const newSite=(await read(await request('/api/org/sites','POST',{code:'NEW',name:'New Site',timeZone:'Asia/Kolkata'},admin),201)).id;
 const employee=(await read(await request('/api/employees','POST',{employeeNumber:'SYN-1',displayName:'Synthetic Employee',email:'synthetic@example.test',siteId:oldSite,hireDate:'2026-01-01'},admin),201)).id;
 const account=(await read(await request('/api/employee-accounts','POST',{employeeId:employee,username:'restricted',password,role:'employee'},admin),201)).id;
 assert.equal((await request('/api/access/assignments','POST',{userId:account,role:'hr_admin',siteId:newSite},admin)).status,204);
 const current=(await db.query('SELECT * FROM employee_assignments WHERE employee_id=?',[employee]))[0];
 // Legacy sites can have a future zone change without an earlier history record.
 await db.query('DELETE FROM site_time_zones WHERE company_id=? AND site_id=?',[current.company_id,oldSite]);
 await db.query('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),current.company_id,oldSite,'2026-12-02','UTC',new Date().toISOString(),current.created_by]);
 await db.query('UPDATE employee_assignments SET effective_to=? WHERE id=?',['2026-11-30',current.id]);
 await db.query('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),current.company_id,employee,current.employment_id,'2026-12-01',newSite,new Date().toISOString(),current.created_by]);
 const restricted=await login('restricted');
 t.mock.timers.setTime(Date.parse('2026-11-30T18:29:59Z'));
 const before=await read(await request('/api/leave/balances/paged','GET',undefined,admin),200);assert.equal(before.items[0].site_name,'Main site');
 const beforeRestricted=await read(await request('/api/leave/balances/paged','GET',undefined,restricted),200);assert.equal(beforeRestricted.total,0);
 t.mock.timers.setTime(Date.parse('2026-11-30T18:30:00Z'));
 const after=await read(await request('/api/leave/balances/paged','GET',undefined,admin),200);assert.equal(after.items[0].site_name,'New Site');
 const companySelected=await read(await request(`/api/leave/balances/paged?siteId=${newSite}`,'GET',undefined,admin),200);assert.equal(companySelected.total,1);
 const companyOld=await read(await request(`/api/leave/balances/paged?siteId=${oldSite}`,'GET',undefined,admin),200);assert.equal(companyOld.total,0);
 const companyCsv=await (await request('/api/leave/balances/paged?export=true','GET',undefined,admin)).text();assert.match(companyCsv,/New Site/);assert.doesNotMatch(companyCsv,/Main site/);
 const page=await read(await request('/api/leave/balances/paged','GET',undefined,restricted),200);
 assert.equal(page.total,1);assert.equal(page.items[0].id,employee);assert.equal(page.items[0].site_name,'New Site');
 const selected=await read(await request(`/api/leave/balances/paged?siteId=${newSite}`,'GET',undefined,restricted),200);assert.equal(selected.total,1);
 const old=await read(await request(`/api/leave/balances/paged?siteId=${oldSite}`,'GET',undefined,restricted),200);assert.equal(old.total,0);
 const csv=await (await request('/api/leave/balances/paged?export=true','GET',undefined,restricted)).text();assert.match(csv,/New Site/);assert.doesNotMatch(csv,/Main site/);
 // If the old and new sites resolve to different dates, overlapping assignments fail closed for site users.
 await db.query('UPDATE site_time_zones SET effective_from=? WHERE company_id=? AND site_id=?',['2026-01-01',current.company_id,oldSite]);
 const ambiguous=await read(await request('/api/leave/balances/paged','GET',undefined,restricted),200);assert.equal(ambiguous.total,0);
 const companyAmbiguous=await read(await request('/api/leave/balances/paged','GET',undefined,admin),200);assert.equal(companyAmbiguous.total,1);assert.equal(companyAmbiguous.items[0].site_name,null);
});
