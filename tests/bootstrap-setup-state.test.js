import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {resolve,dirname} from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import {setupStateCheckMigration} from '../server/modules/attendance/setupStateCheckMigration.js';
import {bootstrapCountersMigration} from '../server/modules/attendance/bootstrapCountersMigration.js';
import {bootstrapTriggerHealthMigration} from '../server/modules/attendance/bootstrapTriggerHealthMigration.js';
import {parseMssqlSetupState,readSetupState} from '../server/bootstrap-discovery.js';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {isMssqlStartupReady} from '../shared/setupStartup.js';

const baseRow=(extra={})=>({
 user_count:'0',
 active_system_admin_count:'0',
 has_companies:0,
 has_tenants:0,
 has_setup_lock:0,
 enabled_rls_policies:0,
 expected_triggers:5,
 healthy_triggers:5,
 has_view_definition:1,
 ...extra,
});

test('setup-state migration 0079 is paired, least-privilege, and SQLite/MySQL safe',async()=>{
 for(const provider of ['mssql','postgres']){
  const batches=[];
  await setupStateCheckMigration.run(async sql=>batches.push(sql),provider);
  const sql=batches.join('\n');
  const code=sql.replace(/^--.*$/gm,'');
  assert.match(sql,/inattend_bootstrap_setup_state/i);
  assert.match(sql,provider==='mssql'?/WITH EXECUTE AS OWNER/i:/SECURITY DEFINER/i);
  assert.match(code,/REVOKE\s+(EXECUTE|ALL)/i);
  assert.doesNotMatch(code,/DROP\s+(?:TABLE|PROCEDURE|FUNCTION)|\bGRANT\s+/i);
  for(const table of ['users','role_assignments','companies','inattend_tenants','setup_lock'])
   assert.match(sql,new RegExp(table,'i'));
 }
 for(const provider of ['sqlite','mysql']){
  const batches=[];
  await setupStateCheckMigration.run(async sql=>batches.push(sql),provider);
  assert.deepEqual(batches,[]);
 }
});

test('parseMssqlSetupState classifies empty, complete, and recovery states and fails closed',()=>{
 assert.deepEqual(parseMssqlSetupState([baseRow()]),{
  userCount:0,activeSystemAdminCount:0,hasCompanies:false,hasTenants:false,hasSetupLock:false,
  setupRecoveryRequired:false,setupRequired:true,
 });
 assert.deepEqual(parseMssqlSetupState([baseRow({user_count:1,active_system_admin_count:1,has_companies:1,has_setup_lock:1})]),{
  userCount:1,activeSystemAdminCount:1,hasCompanies:true,hasTenants:false,hasSetupLock:true,
  setupRecoveryRequired:false,setupRequired:false,
 });
 for(const key of ['has_companies','has_tenants','has_setup_lock']){
  const state=parseMssqlSetupState([baseRow({[key]:1})]);
  assert.equal(state.setupRequired,false);
  assert.equal(state.setupRecoveryRequired,true);
 }
 assert.throws(()=>parseMssqlSetupState([baseRow({has_view_definition:0})]),/catalog visibility/);
 assert.throws(()=>parseMssqlSetupState([baseRow({enabled_rls_policies:1})]),/RLS policies/);
 assert.throws(()=>parseMssqlSetupState([baseRow({healthy_triggers:4})]),/triggers are missing, disabled, or unsigned/);
 assert.throws(()=>parseMssqlSetupState([baseRow({expected_triggers:4,healthy_triggers:4})]),/triggers are missing, disabled, or unsigned/);
 assert.throws(()=>parseMssqlSetupState([{...baseRow(),healthy_triggers:undefined}]),/healthy trigger count/);
 for(const bad of [[],[baseRow(),baseRow()],[baseRow({user_count:-1})],[baseRow({has_companies:2})],[baseRow({user_count:null})]]){
  assert.throws(()=>parseMssqlSetupState(bad));
 }
});

test('readSetupState isolates separate bootstrap connections and keeps PostgreSQL blocked',async()=>{
 let pgQueried=false;
 await assert.rejects(readSetupState({
  provider:'postgres',
  bootstrapSetupState:async()=>{pgQueried=true;return [baseRow()]},
  query:async()=>{pgQueried=true;return [baseRow()]},
 }),/count visibility is not verified/);
 assert.equal(pgQueried,false);

 let mainQueried=false;
 await assert.rejects(readSetupState({
  provider:'mssql',
  bootstrapIsSeparate:true,
  query:async()=>{mainQueried=true;return [baseRow()]},
 }),/not configured/);
 assert.equal(mainQueried,false);

 const calls=[];
 const state=await readSetupState({
  provider:'mssql',
  bootstrapIsSeparate:true,
  bootstrapSetupState:async()=>{calls.push('bootstrap');return [baseRow({has_tenants:1})]},
  query:async()=>{calls.push('main');throw Error('main must not be queried')},
 });
 assert.deepEqual(calls,['bootstrap']);
 assert.equal(state.setupRecoveryRequired,true);
 assert.equal(state.setupRequired,false);
});

test('SQLite readSetupState matches empty, recovery, and complete states',async()=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  const empty=await readSetupState(db);
  assert.equal(empty.setupRequired,true);
  assert.equal(empty.setupRecoveryRequired,false);
  await db.query('INSERT INTO setup_lock(id) VALUES(?)',['initial']);
  const recovery=await readSetupState(db);
  assert.equal(recovery.setupRequired,false);
  assert.equal(recovery.setupRecoveryRequired,true);
 }finally{await db.close()}
});

test('SQL setup completion exposes the running provider and only reports ready for a healthy SQL server',async()=>{
 let row=baseRow();
 const db={provider:'mssql',bootstrapIsSeparate:true,bootstrapSetupState:async()=>[row],query:async()=>{throw Error('No branding fixture')}};
 const server=createApp(db).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const status=async()=>await (await fetch(`http://127.0.0.1:${server.address().port}/api/status`)).json();
 try{
  const empty=await status();assert.equal(empty.dbProvider,'mssql');assert.equal(isMssqlStartupReady(empty),false);
  row=baseRow({user_count:1,active_system_admin_count:1,has_companies:1,has_setup_lock:1});
  const ready=await status();assert.equal(ready.dbProvider,'mssql');assert.equal(isMssqlStartupReady(ready),true);
  row=baseRow({has_companies:1});
  const recovery=await status();assert.equal(recovery.setupRecoveryRequired,true);assert.equal(isMssqlStartupReady(recovery),false);
  assert.equal(isMssqlStartupReady({dbProvider:'sqlite',setupRequired:false,setupRecoveryRequired:false}),false);
  assert.equal(isMssqlStartupReady({setupRequired:false,setupRecoveryRequired:false}),false);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
});

test('mssql /api/status and /api/setup use setup-state proc and enforce recovery without PII',async()=>{
 const key='synthetic-mssql-setup-key-for-unit-tests-only';
 const seen=[];
 let setupRow=baseRow({has_companies:1});
 let rolledBack=false;
 const db={
  provider:'mssql',
  bootstrapIsSeparate:true,
  bootstrapSetupState:async()=>{seen.push('bootstrapSetupState');return [setupRow]},
  query:async sql=>{seen.push(sql);throw Error(`Unexpected direct query: ${sql}`)},
  transaction:async fn=>{
   try{
    return await fn(async(sql)=>{
     seen.push(sql);
     if(sql.startsWith('INSERT INTO setup_lock'))return [];
     if(sql==='EXEC dbo.inattend_bootstrap_setup_state')return [{...setupRow,has_setup_lock:1}];
     throw Error(`Unexpected write: ${sql}`);
    });
   }catch(err){rolledBack=true;throw err}
  },
 };
 const server=createApp(db,{setupKey:key,previewData:true}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const statusRes=await fetch(`${base}/api/status`);
  const status=await statusRes.json();
  assert.equal(statusRes.status,200);
  assert.equal(status.setupRequired,false);
  assert.equal(status.setupRecoveryRequired,true);
  assert.equal(status.previewLoginEnabled,false);

  const setupRes=await fetch(`${base}/api/setup`,{
   method:'POST',
   headers:{'content-type':'application/json',origin:'http://localhost:3000'},
   body:JSON.stringify({setupKey:key,companyName:'Acme',username:'admin1',displayName:'Admin One',password:'StrongPass#123'}),
  });
  assert.equal(setupRes.status,409);
  assert.equal(rolledBack,true);
  assert.match((await setupRes.json()).error,/administrator recovery/);
  assert.deepEqual(seen,['bootstrapSetupState','INSERT INTO setup_lock(id) VALUES(?)','EXEC dbo.inattend_bootstrap_setup_state']);

  setupRow=baseRow({enabled_rls_policies:1});
  assert.equal((await fetch(`${base}/api/status`)).status,500);
 }finally{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
 }
});

test('SetupWizard offers the guided SQL Server setup without asking for credentials on the first step',()=>{
 const filename=resolve('src/features/SetupWizard.tsx');
 const source=readFileSync(filename,'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod=new Module(filename);mod.filename=filename;mod.paths=Module._nodeModulePaths(dirname(filename));
 const require=createRequire(filename);
 mod.require=id=>id==='../components/brand/InAttendLogo'?{InAttendLogo:()=>null}:id==='../api'?{api:()=>{throw Error('must not call api')}}:require(id);
 mod._compile(compiled,filename);
 const html=renderToStaticMarkup(React.createElement(mod.exports.SetupWizard,{setupEnabled:true,dbProvider:'mssql',onComplete:()=>{}}));
 assert.match(html,/aria-label="Setup progress"/);
 assert.match(html,/Installation · Step 1 of 5/);
 assert.match(html,/Microsoft SQL Server/);
 assert.match(html,/Step 1 of 5/);
 assert.match(html,/<button type="button" role="radio" aria-checked="true"[^>]*>(?:(?!<\/button>)[\s\S])*?<strong>Microsoft SQL Server/);
 assert.doesNotMatch(html,/<button[^>]*disabled[^>]*>Continue<\/button>/);
 assert.doesNotMatch(html,/name="dbPassword"|connectionString/i);
});

test('bootstrap-counters migration 0084 (Option A) is paired, incremental, and SQLite/MySQL safe',async()=>{
 assert.equal(bootstrapCountersMigration.version,84);
 for(const provider of ['sqlite','mysql']){
  const batches=[];await bootstrapCountersMigration.run(async sql=>batches.push(sql),provider);
  assert.deepEqual(batches,[]);
 }
 for(const provider of ['mssql','postgres']){
  const batches=[];await bootstrapCountersMigration.run(async sql=>batches.push(sql),provider);
  const code=batches.join('\n').replace(/--.*$/gm,'');
  assert.match(code,/inattend_bootstrap_counters/i);
  assert.match(code,/inattend_bootstrap_admin_state/i);
  if(provider==='mssql'){
   assert.match(code,/ADD SIGNATURE TO OBJECT::dbo\.tr_inattend_users_bc BY CERTIFICATE inattend_bc_cert/i);
   assert.match(code,/REMOVE PRIVATE KEY/i);
   assert.match(code,/REVOKE[\s\S]*FROM public/i);
   assert.match(code,/@@ROWCOUNT/);
   assert.match(code,/cannot replay or repair triggers/i);
   assert.doesNotMatch(code,/CREATE OR ALTER TRIGGER/i);
   assert.doesNotMatch(code,/GRANT\s+[\s\S]*TO\s+public/i);
  }else{
   assert.match(code,/SECURITY DEFINER/i);
   assert.match(code,/REVOKE ALL ON TABLE/i);
   assert.doesNotMatch(code,/\bGRANT\s+/i);
  }
  for(const tbl of ['companies','inattend_tenants','setup_lock','users','role_assignments']){
   assert.match(code,new RegExp(`ON\\s+(?:dbo\\.)?${tbl}\\b`,'i'));
  }
 }
});

test('bootstrap-trigger-health migration 0085 is MSSQL-only and verifies trigger enabled and signature state',async()=>{
 assert.equal(bootstrapTriggerHealthMigration.version,85);
 for(const provider of ['sqlite','postgres','mysql']){
  const seen=[];await bootstrapTriggerHealthMigration.run(async sql=>seen.push(sql),provider);
  assert.deepEqual(seen,[]);
 }
 const batches=[];await bootstrapTriggerHealthMigration.run(async sql=>batches.push(sql),'mssql');
 const code=batches.join('\n').replace(/--.*$/gm,'');
 assert.match(code,/ALTER PROCEDURE dbo\.inattend_bootstrap_setup_state/i);
 assert.match(code,/sys\.crypt_properties/i);
 assert.match(code,/sys\.triggers/i);
 assert.match(code,/is_disabled\s*=\s*0/i);
 assert.match(code,/IF @healthy_triggers <> 5/i);
 assert.doesNotMatch(code,/\b(GRANT|DENY|REVOKE|DROP|CREATE\s+TRIGGER)\b/i);
});
