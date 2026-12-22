import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

test('standalone accounts can reach security without gaining employee navigation',()=>{
  const source=readFileSync(new URL('../src/lib/workspaces.ts',import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  new Function('exports','require',code)(exports,createRequire(import.meta.url));
  const user={roles:['system_admin'],permissions:['access.admins','people.read','attendance.read'],hasEmployee:false};
  const spaces=exports.workspacesFor({user});
  assert.ok(spaces.length);
  assert.ok(!spaces.some(w=>w.id==='my'));
  for(const w of spaces)assert.equal(w.nav.filter(n=>n.page==='account').length,1);
  const linked=exports.workspacesFor({user:{...user,hasEmployee:true}});
  assert.equal(linked.find(w=>w.id==='my').nav.filter(n=>n.page==='account').length,1);
});

test('first administrator changes password without an employee link and invalidates both sessions',async t=>{
  const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
  const setupKey='standalone-account-isolated-fixture-key';
  const server=createApp(db,{setupKey}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await db.close()});
  const origin='http://127.0.0.1:'+server.address().port;
  const call=(path,body,cookie)=>fetch(origin+'/api/'+path,{
    method:body?'POST':'GET',body:JSON.stringify(body),
    headers:{origin,'Content-Type':'application/json',...(cookie?{cookie}:{})}
  });
  const creds={username:'pilot.admin',password:'Synthetic-current-123!'};
  assert.equal((await call('setup',{setupKey,companyName:'Pilot',displayName:'Pilot Admin',...creds})).status,201);
  const login=async()=> (await call('login',creds)).headers.get('set-cookie').split(';')[0];
  const a=await login(),b=await login();
  assert.equal((await (await call('me',undefined,a)).json()).user.hasEmployee,false);
  const newPassword='Synthetic-replacement-234!';
  assert.equal((await call('password/change',{currentPassword:creds.password,newPassword},a)).status,204);
  for(const cookie of [a,b])assert.equal((await call('me',undefined,cookie)).status,401);
  assert.equal((await call('login',{...creds,password:newPassword})).status,200);
});
