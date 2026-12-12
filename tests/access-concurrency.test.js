import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('concurrent revocations retain one system administrator',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});const key='Test-only-setup-key-123456789012345';const server=createApp(db,{setupKey:key}).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(async()=>{await new Promise(resolve=>server.close(resolve));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!';
 const request=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await request('/api/setup','POST',{setupKey:key,companyName:'Test',username:'first',displayName:'First',password})).status,201);
 const login=async username=>(await request('/api/login','POST',{username,password})).headers.get('set-cookie').split(';')[0];const first=await login('first');
 const created=await request('/api/admin-users','POST',{username:'second',displayName:'Second',password,roles:['system_admin']},first);assert.equal(created.status,201);const secondId=(await created.json()).id,second=await login('second');
 const firstId=(await (await request('/api/me','GET',undefined,first)).json()).user.id;
 const responses=await Promise.all([request('/api/access/assignments/revoke','POST',{userId:secondId,role:'system_admin'},first),request('/api/access/assignments/revoke','POST',{userId:firstId,role:'system_admin'},second)]);
 const statuses=responses.map(r=>r.status).sort();
 assert.equal(statuses[0],204);
 // The losing request may be rejected at authorization or by the last-admin check.
 assert.ok([403,409].includes(statuses[1]),`Unexpected statuses: ${statuses}`);
 assert.equal((await db.query('SELECT COUNT(*) AS n FROM role_assignments WHERE role=?',['system_admin']))[0].n,1);
});
