import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {seedRealisticWorkspace} from '../server/seed-realistic.js';

process.env.NODE_ENV='test';
const key='synthetic-setup-key-for-in-memory-tests-only';
const payload={setupKey:key,companyName:'Synthetic Company',username:'first.admin',displayName:'First Admin',password:'Synthetic-Password-123!'};

async function fixture({previewData=false}={}){
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 assert.equal((await db.query('PRAGMA database_list'))[0].file,'');
 const server=createApp(db,{setupKey:key,previewData}).listen(0,'127.0.0.1');
 await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject)});
 const base=`http://127.0.0.1:${server.address().port}`;
 return {db,base,status:()=>fetch(`${base}/api/status`),request:body=>fetch(`${base}/api/setup`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify(body)}),
  close:async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await db.close()}};
}

test('synthetic first administrator can sign in after setup',async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.request(payload)).status,201);
  const status=await (await f.status()).json();assert.equal(status.setupRequired,false);
  const login=await fetch(`${f.base}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify({username:payload.username,password:payload.password})});
  assert.equal(login.status,200);assert.ok(login.headers.get('set-cookie'));
  const roles=await f.db.query('SELECT role FROM role_assignments ORDER BY role');
  assert.deepEqual(roles.map(row=>row.role),['attendance_admin','hr_admin','system_admin']);
 }finally{await f.close()}
});
async function counts(db){
 const result={};for(const table of ['companies','inattend_tenants','users','role_assignments','sites','tenant_module_flags','audit_events','setup_lock'])
  result[table]=Number((await db.query(`SELECT COUNT(*) AS n FROM ${table}`))[0].n);
 return result;
}

test('simultaneous first-time requests create exactly one complete installation',async()=>{
 const f=await fixture();
 try{
  const initial=await (await f.status()).json();assert.equal(initial.setupRequired,true);assert.equal(initial.setupRecoveryRequired,false);assert.equal(initial.dbProvider,'sqlite');
  const responses=await Promise.all([f.request(payload),f.request({...payload,companyName:'Other Synthetic',username:'other.admin'})]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
  const state=await counts(f.db);
  assert.equal(state.companies,1);assert.equal(state.users,1);assert.equal(state.role_assignments,3);
  assert.equal(state.sites,1);assert.ok(state.tenant_module_flags>0);assert.equal(state.audit_events,1);assert.equal(state.setup_lock,1);
  const completed=await (await f.status()).json();assert.equal(completed.setupRequired,false);assert.equal(completed.setupRecoveryRequired,false);
 }finally{await f.close()}
});

test('partial SQLite installations report recovery without disclosing records',async()=>{
 for(const kind of ['company','tenant','lock']){
  const f=await fixture({previewData:true});
  try{
   if(kind==='company')await f.db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',['private-company-id','Private Synthetic Name','2026']);
   if(kind==='tenant')await f.db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',['private-tenant-id','Private Synthetic Name','Active','2026']);
   if(kind==='lock')await f.db.query('INSERT INTO setup_lock(id) VALUES(?)',['initial']);
   const before=await counts(f.db),response=await f.status(),body=await response.json();
   assert.equal(response.status,200);assert.equal(body.setupRequired,false);assert.equal(body.setupRecoveryRequired,true);
   assert.equal(body.previewLoginEnabled,false);assert.doesNotMatch(JSON.stringify(body),/private-company-id|private-tenant-id|Private Synthetic Name/);
   assert.deepEqual(await counts(f.db),before);
  }finally{await f.close()}
 }
});

test('network database startup guard remains closed for status without querying a connection',async()=>{
 const f=await fixture();
 try{
  let queried=false;const query=f.db.query;f.db.provider='postgres';f.db.query=async()=>{queried=true;throw Error('unexpected query')};
  assert.equal((await f.status()).status,500);assert.equal(queried,false);
  f.db.provider='sqlite';f.db.query=query;
 }finally{await f.close()}
});

test('existing company without users blocks first-time setup without modifying data',async()=>{
 const f=await fixture();
 try{
  await f.db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',['existing-company','Existing Synthetic','2026-01-01']);
  const before=await counts(f.db),response=await f.request(payload);
  assert.equal(response.status,409);assert.deepEqual(await counts(f.db),before);
  assert.match((await response.json()).error,/administrator recovery/);
  await assert.rejects(seedRealisticWorkspace(f.db),/requires an empty installation/);
  assert.deepEqual(await counts(f.db),before);
 }finally{await f.close()}
});

test('an existing setup lock blocks preview seeding without modifying data',async()=>{
 const f=await fixture();
 try{
  await f.db.query('INSERT INTO setup_lock(id) VALUES(?)',['initial']);const before=await counts(f.db);
  await assert.rejects(seedRealisticWorkspace(f.db),/requires an empty installation/);
  assert.equal((await f.request(payload)).status,409);
  assert.deepEqual(await counts(f.db),before);
 }finally{await f.close()}
});

test('a pre-existing tenant without users or companies blocks setup and preview seeding',async()=>{
 const f=await fixture();
 try{
  await f.db.query('INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?)',['tenant','Synthetic tenant','Active','2026-01-01']);
  const before=await counts(f.db);assert.equal((await f.request(payload)).status,409);
  await assert.rejects(seedRealisticWorkspace(f.db),/requires an empty installation/);
  assert.deepEqual(await counts(f.db),before);
 }finally{await f.close()}
});

test('failure at each setup phase rolls back all data and permits a clean retry',async()=>{
 for(const target of ['INSERT INTO role_assignments','INSERT INTO sites','INSERT INTO tenant_module_flags','INSERT INTO audit_events']){
  const f=await fixture();
  try{
   const transaction=f.db.transaction;let triggered=false;
   f.db.transaction=fn=>transaction(q=>fn(async(sql,args)=>{
    const result=await q(sql,args);
    if(!triggered&&sql.startsWith(target)){triggered=true;throw Error('synthetic failure')}
    return result;
   }));
   assert.equal((await f.request(payload)).status,500);assert.equal(triggered,true);
   const state=await counts(f.db);assert.ok(Object.values(state).every(value=>value===0));
   f.db.transaction=transaction;
   assert.equal((await f.request(payload)).status,201);
  }finally{await f.close()}
 }
});
