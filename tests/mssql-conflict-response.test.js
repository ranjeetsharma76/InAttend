import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('SQL Server duplicate-key errors become HTTP 409 without exposing database details',async t=>{
 const db=await openDatabase({sqlitePath:':memory:'}),setupKey='test-setup-key-at-least-32-characters';
 const server=createApp(db,{setupKey}).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`;
 const request=(path,body,cookie)=>fetch(base+path,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
 assert.equal((await request('/api/setup',{setupKey,companyName:'Test',username:'admin',displayName:'Admin',password:'StrongPassword#1'})).status,201);
 const login=await request('/api/login',{username:'admin',password:'StrongPassword#1'}),cookie=login.headers.get('set-cookie').split(';')[0];
 const original=db.scopedTransaction;
 for(const [number,nested] of [[2601,false],[2627,false],[2627,true]]){
  db.scopedTransaction=(identity,fn)=>original(identity,q=>fn((sql,args)=>{
   if(sql.startsWith('INSERT INTO employees'))throw Object.assign(new Error('private SQL details'),nested?{originalError:{info:{number}}}:{number});
   return q(sql,args);
  }));
  const response=await request('/api/employees',{employeeNumber:`E${number}`,displayName:'Employee',email:`e${number}@example.invalid`},cookie);
  assert.equal(response.status,409);assert.doesNotMatch(await response.text(),/private SQL details/);
 }
});
