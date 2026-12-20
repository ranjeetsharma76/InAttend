import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('optional holiday site ownership and leave decimal inputs are enforced',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const server=createApp(db,{setupKey:'synthetic-regression-setup-key-123456789'}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Synthetic-Password-123!';
 const request=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await request('/api/setup','POST',{setupKey:'synthetic-regression-setup-key-123456789',companyName:'Synthetic A',username:'admin',displayName:'Admin',password})).status,201);
 const login=await request('/api/login','POST',{username:'admin',password});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
 const company=(await db.query('SELECT company_id FROM users WHERE username=?',['admin']))[0].company_id;
 const localSite=(await (await request('/api/org/sites','GET',undefined,cookie)).json())[0].id;
 const otherCompany=randomUUID(),foreignSite=randomUUID(),now=new Date().toISOString();
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[otherCompany,'Synthetic B',now]);
 await db.query('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[foreignSite,otherCompany,'B','Foreign Site','Asia/Kolkata','Active',now]);
 const holiday=(siteId,name)=>request('/api/optional-holidays','POST',{date:'2026-12-25',name,category:'optional',siteId},cookie);
 assert.equal((await holiday(foreignSite,'Foreign')).status,404);
 assert.equal((await holiday(randomUUID(),'Missing')).status,404);
 assert.equal((await holiday(localSite,'Local')).status,201);
 assert.equal((await holiday(null,'Company-wide')).status,201);
 // A previously corrupt cross-company reference must not disclose its site name.
 await db.query('INSERT INTO optional_holidays(id,company_id,holiday_date,name,category,site_id) VALUES(?,?,?,?,?,?)',[randomUUID(),company,'2026-12-26','Legacy','optional',foreignSite]);
 const items=await (await request('/api/optional-holidays','GET',undefined,cookie)).json();
 assert.equal(items.find(row=>row.name==='Legacy').site_name,null);
 assert.ok(!items.some(row=>row.site_name==='Foreign Site'));
 assert.equal((await request('/api/leave/calendar','PUT',{weeklyOffDays:[0,6]},cookie)).status,204);
 const employeeRes=await request('/api/employees','POST',{employeeNumber:'SYN-1',displayName:'Synthetic Employee',email:'synthetic@example.test',siteId:localSite,hireDate:'2020-01-01'},cookie);assert.equal(employeeRes.status,201);const employeeId=(await employeeRes.json()).id;
 const typeRes=await request('/api/leave/types','POST',{code:'TEST',name:'Test leave',paid:true,tracksBalance:true},cookie);assert.equal(typeRes.status,201);const leaveTypeId=(await typeRes.json()).id;
 const adjust=days=>request('/api/leave/balances/adjust','POST',{employeeId,leaveTypeId,days,reason:'Synthetic adjustment'},cookie);
 for(const amount of [0.29,0.57,0.58,-0.29])assert.equal((await adjust(amount)).status,204,`amount ${amount}`);
 for(const amount of [0,0.001,1.234,-0.001])assert.equal((await adjust(amount)).status,400,`amount ${amount}`);
 const rows=await db.query('SELECT days FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?',[company,employeeId,leaveTypeId]);
 assert.equal(rows.length,4);assert.ok(Math.abs(rows.reduce((sum,row)=>sum+Number(row.days),0)-1.15)<1e-9);
});
