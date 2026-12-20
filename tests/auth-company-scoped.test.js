import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';
import {revokeSessionByHash,sessionAuthSql} from '../server/auth-session-scope.js';

test('SQL Server session authentication requires matching session and user companies',()=>{
 assert.match(sessionAuthSql('mssql'),/sessions\.company_id=users\.company_id/);
 assert.doesNotMatch(sessionAuthSql('sqlite'),/sessions\.company_id=users\.company_id/);
});

test('session revocation binds the principal-resolved tenant and fails closed on missing membership',async()=>{
 const company='11111111-1111-4111-8111-111111111111',tenant='22222222-2222-4222-8222-222222222222';
 const calls=[];
 const db={trustedTenantRouting:true,
  query:async(sql,args)=>{assert.match(sql,/FROM sessions/);assert.deepEqual(args,['hashed']);return [{id:'user',company_id:company}]},
  resolveTrustedCompanyTenant:async identity=>{assert.equal(identity.company_id,company);return tenant},
  scopedTransaction:async(identity,fn)=>{calls.push(identity);return fn(async(sql,args)=>{assert.match(sql,/DELETE FROM sessions/);assert.deepEqual(args,['hashed','user'])})}};
 await revokeSessionByHash(db,'hashed');
 assert.equal(calls.length,1);assert.equal(calls[0].tenant_id,tenant);
 db.resolveTrustedCompanyTenant=async()=>{throw Error('membership unavailable')};
 await assert.rejects(revokeSessionByHash(db,'hashed'),/membership unavailable/);
 assert.equal(calls.length,1,'failed tenant resolution must not execute a write');
});

test('login, session bootstrap and recovery bind trusted tenant after discovery',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const server=createApp(db,{setupKey:'0123456789abcdef0123456789abcdef'}).listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await db.close();invalidateFlagsCache()});
 const base=`http://127.0.0.1:${server.address().port}`;
 const call=(path,body,cookie)=>fetch(base+path,{method:body?'POST':'GET',headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});
 const password='StrongPassword#1';
 assert.equal((await call('/api/setup',{setupKey:'0123456789abcdef0123456789abcdef',companyName:'Scope',username:'trusteduser',displayName:'User',password})).status,201);
 const company=(await db.query("SELECT company_id FROM users WHERE username='trusteduser'"))[0].company_id;
 const tenant='22222222-2222-4222-8222-222222222222',scopes=[],scopedSql=[],sharedSql=[],discovery=[],original=db.scopedTransaction,sharedQuery=db.query,bootstrapQuery=db.bootstrapQuery;
 db.query=(sql,args)=>{sharedSql.push(sql);return sharedQuery(sql,args)};
 db.bootstrapQuery=(operation,args)=>{discovery.push(operation);return bootstrapQuery(operation,args)};
 db.trustedTenantRouting=true;
 db.resolveTrustedCompanyTenant=async identity=>{assert.equal(identity.company_id,company);return tenant};
 db.scopedTransaction=(identity,fn)=>{scopes.push(identity);const {tenant_id,...sqliteIdentity}=identity;return original(sqliteIdentity,q=>fn((sql,args)=>{scopedSql.push(sql);return q(sql,args)}))};
 assert.equal((await call('/api/login',{username:'trusteduser',password:'wrong-password'})).status,401);
 assert.ok(scopes.length);assert.ok(scopes.every(s=>s.tenant_id===tenant));scopes.length=0;
 const login=await call('/api/login',{username:'trusteduser',password});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.ok(scopes.length);assert.ok(scopes.every(s=>s.tenant_id===tenant));
 assert.ok(discovery.includes('login'));assert.ok(scopedSql.some(sql=>sql.includes('password_hash')&&sql.includes('FROM users')));
 assert.ok(sharedSql.every(sql=>!sql.includes('password_hash')));
 scopes.length=0;assert.equal((await call('/api/session/bootstrap',null,cookie)).status,200);
 assert.ok(scopes.length);assert.ok(scopes.every(s=>s.tenant_id===tenant));
 scopes.length=0;sharedSql.length=0;scopedSql.length=0;assert.equal((await call('/api/forgot-password',{identifier:'trusteduser'})).status,200);
 assert.ok(scopes.length);assert.ok(scopes.every(s=>s.tenant_id===tenant));
 assert.ok(discovery.includes('recoveryUsername'));
 assert.ok(sharedSql.every(sql=>!sql.includes('display_name')));
 assert.ok(scopedSql.some(sql=>sql.startsWith('SELECT id,company_id,username,display_name FROM users')));
 db.resolveTrustedCompanyTenant=async()=>{throw Error('membership unavailable')};scopes.length=0;
 assert.equal((await call('/api/login',{username:'trusteduser',password:'wrong-password'})).status,500);
 assert.equal((await call('/api/login',{username:'trusteduser',password})).status,500);
 assert.equal((await call('/api/session/bootstrap',null,cookie)).status,500);
 assert.equal(scopes.length,0);
});

test('verified login and authenticated policy checks use the authorized company scope',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 const server=createApp(db,{setupKey:'0123456789abcdef0123456789abcdef'}).listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await db.close();invalidateFlagsCache()});
 const base=`http://127.0.0.1:${server.address().port}`;
 const call=(path,body,cookie,extra={})=>fetch(base+path,{method:body?'POST':'GET',headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...extra},body:body?JSON.stringify(body):undefined});
 const password='StrongPassword#1';
 assert.equal((await call('/api/setup',{setupKey:'0123456789abcdef0123456789abcdef',companyName:'Scope Test',username:'scopetest',displayName:'Scope Test',password})).status,201);
 const expected=(await db.query("SELECT company_id FROM users WHERE username='scopetest'"))[0].company_id;
 const scoped=db.scopedTransaction,queries=[];
 db.scopedTransaction=(identity,fn)=>scoped(identity,q=>fn(async(sql,args=[])=>{queries.push({identity,sql,args});return q(sql,args)}));
 const login=await call('/api/login',{username:'scopetest',password});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.ok(queries.some(x=>x.sql.includes('FROM company_ip_allowlist')));
 assert.ok(queries.some(x=>x.sql.includes('FROM user_mfa')));
 assert.ok(queries.some(x=>x.sql.startsWith('INSERT INTO sessions')));
 assert.ok(queries.every(x=>x.identity.company_id===expected&&x.identity.companies.includes(expected)));
 queries.length=0;invalidateFlagsCache(expected);
 const authenticated=await call('/api/session/bootstrap',null,cookie);assert.equal(authenticated.status,200);
 assert.ok(queries.some(x=>x.sql.includes('FROM company_ip_allowlist')));
 assert.ok(queries.some(x=>x.sql.includes('FROM tenant_module_flags')));
 assert.ok(queries.some(x=>x.sql.includes('SELECT employee_id FROM employee_accounts')));
 assert.ok(queries.some(x=>x.sql.includes('FROM user_mfa')));
 queries.length=0;
 const denied=await call('/api/session/bootstrap',null,cookie,{'x-company-id':'22222222-2222-4222-8222-222222222222'});
 assert.equal(denied.status,403);assert.ok(queries.length>0);assert.ok(queries.every(x=>x.identity.company_id===expected));
 const logout=await fetch(base+'/api/logout',{method:'POST',headers:{origin:'http://localhost:3000',cookie}});
 assert.equal(logout.status,204);
 assert.ok(queries.some(x=>x.sql.startsWith('DELETE FROM sessions')&&x.identity.company_id===expected));
 assert.equal((await call('/api/session/bootstrap',null,cookie)).status,401);
 const second=await call('/api/login',{username:'scopetest',password});assert.equal(second.status,200);
 const secondCookie=second.headers.get('set-cookie').split(';')[0];
 db.scopedTransaction=async()=>{throw Error('company database unavailable')};
 const failedLogout=await fetch(base+'/api/logout',{method:'POST',headers:{origin:'http://localhost:3000',cookie:secondCookie}});
 assert.equal(failedLogout.status,500);assert.match(failedLogout.headers.get('set-cookie'),/inattend_session=/);
 const blocked=await call('/api/login',{username:'scopetest',password});
 assert.equal(blocked.status,500);assert.equal(blocked.headers.get('set-cookie'),null);
});
