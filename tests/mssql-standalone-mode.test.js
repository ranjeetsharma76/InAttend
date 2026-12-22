import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import Module,{createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createApp} from '../server/app.js';
import {canAtSite} from '../server/access.js';
import {assertProductionTenantRouting} from '../server/db-trusted-tenant.js';
import {assertMssqlStandaloneConfig,mssqlStandaloneMode} from '../server/deployment-mode.js';

async function serve(app,fn){
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{await fn(`http://127.0.0.1:${server.address().port}`)}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}

function loadWizard(){
 const filename=resolve('src/features/SetupWizard.tsx');
 const compiled=ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod=new Module(filename);mod.filename=filename;mod.paths=Module._nodeModulePaths(dirname(filename));
 const require=createRequire(filename);
 mod.require=id=>id==='../components/brand/InAttendLogo'?{InAttendLogo:()=>null}:id==='../api'?{api:()=>{throw Error('must not call api')}}:require(id);
 mod._compile(compiled,filename);
 return mod.exports.SetupWizard;
}

test('standalone mode is an explicit SQL Server-only opt-in',()=>{
 assert.equal(mssqlStandaloneMode({}),false);
 assert.equal(mssqlStandaloneMode({INATTEND_MSSQL_STANDALONE:'true'}),false);
 assert.equal(mssqlStandaloneMode({INATTEND_MSSQL_STANDALONE:' 1 '}),true);
 assert.doesNotThrow(()=>assertMssqlStandaloneConfig({provider:'sqlite',standalone:false}));
 assert.throws(()=>assertMssqlStandaloneConfig({provider:'mssql',standalone:true}),/is disabled/);
 assert.throws(()=>assertMssqlStandaloneConfig({provider:'sqlite',standalone:true}),/only to DB_PROVIDER=mssql/);
 assert.throws(()=>assertMssqlStandaloneConfig({provider:'postgres',standalone:true}),/only to DB_PROVIDER=mssql/);
 assert.throws(()=>assertMssqlStandaloneConfig({provider:'mssql',standalone:true,trustedTenantRouting:true}),/cannot be combined/);
 assert.throws(()=>assertMssqlStandaloneConfig({provider:'mssql',standalone:true,companyConnections:'{"x":"y"}'}),/cannot be combined/);
});

test('production SQL Server remains closed in standalone mode',()=>{
 for(const production of [true,false])assert.throws(()=>assertProductionTenantRouting({production,provider:'mssql',trustedTenantRouting:false,standalone:true}),/requires trusted tenant routing/);
 assert.doesNotThrow(()=>assertProductionTenantRouting({production:false,provider:'sqlite',trustedTenantRouting:false}));
});

test('site-scoped SQL Server writes remain closed in standalone mode',()=>{
 const run=locals=>{
  const req={app:{locals},user:{permissions:[],sitePermissions:{'attendance.write':['site-a']}},siteScope:'unset'};
  const result={status:null,next:false};
  const res={status(v){result.status=v;return this},json(){return this}};
  canAtSite('attendance.write')(req,res,()=>{result.next=true});
  return {req,result};
 };
 const standalone=run({dbProvider:'mssql',mssqlStandalone:true});
 assert.equal(standalone.result.status,409);assert.equal(standalone.result.next,false);
 assert.equal(run({dbProvider:'mssql'}).result.status,409);
 assert.equal(run({dbProvider:'mssql',mssqlStandalone:'1'}).result.status,409);
 assert.equal(run({dbProvider:'postgres',mssqlStandalone:true}).result.status,409);
 const denied={app:{locals:{dbProvider:'mssql',mssqlStandalone:true}},user:{permissions:[],sitePermissions:{}}};
 let status;canAtSite('attendance.write')(denied,{status(v){status=v;return this},json(){return this}},()=>assert.fail('must not pass'));
 assert.equal(status,403,'standalone mode never promotes missing permissions');
});

test('comp-off and encashment remain closed in SQL Server standalone mode',async()=>{
 const paths=['/api/self/comp-off','/api/team/comp-off/example/decision','/api/self/encashment','/api/leave/encashment/example/decision'];
 const headers={origin:'http://localhost:3000'};
 await serve(createApp({provider:'mssql'},{allowedOrigins:['http://localhost:3000'],mssqlStandalone:true}),async base=>{
  for(const path of paths)assert.equal((await fetch(base+path,{method:'POST',headers})).status,409,path);
 });
 await serve(createApp({provider:'mssql'},{allowedOrigins:['http://localhost:3000']}),async base=>{
  for(const path of paths)assert.equal((await fetch(base+path,{method:'POST',headers})).status,409,path);
 });
 await serve(createApp({provider:'postgres'},{allowedOrigins:['http://localhost:3000'],mssqlStandalone:true}),async base=>{
  assert.equal((await fetch(base+paths[0],{method:'POST',headers})).status,409,'flag has no effect on other engines');
 });
});

test('setup status never reports SQL Server as ready for the SQLite-only wizard',async()=>{
 const db=mssqlStandalone=>({provider:'mssql',query:async()=>[],bootstrapSetupState:async()=>[{has_view_definition:1,enabled_rls_policies:0,expected_triggers:5,healthy_triggers:5,user_count:0,active_system_admin_count:0,has_companies:0,has_tenants:0,has_setup_lock:0}]});
 for(const [standalone,expected] of [[true,false],[false,false]]){
  await serve(createApp(db(standalone),{allowedOrigins:['http://localhost:3000'],mssqlStandalone:standalone}),async base=>{
   const body=await (await fetch(base+'/api/status')).json();
   assert.equal(body.setupRequired,true);assert.equal(body.dbProvider,'mssql');assert.equal(body.setupProviderReady,expected);
  });
 }
});

test('setup wizard offers SQL Server and SQLite using the configured provider',()=>{
 const Wizard=loadWizard();
 const ready=renderToStaticMarkup(React.createElement(Wizard,{setupEnabled:true,dbProvider:'mssql',setupProviderReady:true,onComplete:()=>{}}));
 assert.match(ready,/Step 1 of 5/);
 assert.doesNotMatch(ready,/<button[^>]*disabled[^>]*>Continue<\/button>/);
 assert.doesNotMatch(ready,/name="dbPassword"|connectionString/i);
 const closed=renderToStaticMarkup(React.createElement(Wizard,{setupEnabled:true,dbProvider:'mssql',onComplete:()=>{}}));
 assert.doesNotMatch(closed,/<button[^>]*disabled[^>]*>Continue<\/button>/);
 assert.match(closed,/Microsoft SQL Server/);
 const mismatch=renderToStaticMarkup(React.createElement(Wizard,{setupEnabled:true,dbProvider:'sqlite',setupProviderReady:true,onComplete:()=>{}}));
 assert.doesNotMatch(mismatch,/<button[^>]*disabled[^>]*>Continue<\/button>/,'SQLite behaviour is unchanged');
});

import express from 'express';
import {registerWeeklyOffResolutionRoutes} from '../server/modules/onboarding/weeklyOffResolutionRoutes.js';
import {registerBatchImportRoutes} from '../server/modules/imports/batchImportRoutes.js';

function routeApp(provider,standalone,register){
 const calls=[];
 const q=async sql=>{calls.push(sql);throw Object.assign(new Error('reached database'),{status:418})};
 const db={provider,scopedTransaction:async(_identity,fn)=>fn(q)};
 const app=express();app.use(express.json());app.locals.dbProvider=provider;app.locals.mssqlStandalone=standalone;
 app.use((req,_res,next)=>{req.user={id:'u',company_id:'00000000-0000-4000-8000-000000000001',companies:['00000000-0000-4000-8000-000000000001'],permissions:[]};req.siteScope=null;next()});
 const pass=()=>(_req,_res,next)=>next(),wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
 register(app,{db,auth:(_q,_r,n)=>n(),can:pass,canAtSite:pass,wrap,audit:async()=>{}});
 app.use((err,_req,res,_next)=>res.status(err.status||500).json({error:err.message}));
 return {app,calls};
}

test('import rollback stays closed on SQL Server',async()=>{
 const uuid='00000000-0000-4000-8000-000000000002',fp='a'.repeat(64);
 const requests=[
  [registerBatchImportRoutes,`/api/imports/batches/${uuid}/rollback`,{rollbackNote:'Wrong file imported'}],
 ];
 for(const [register,path,body] of requests){
  for(const [provider,standalone,expected] of [['mssql',true,409],['mssql',false,409],['sqlite',false,418]]){
   const {app}=routeApp(provider,standalone,register);
   await serve(app,async base=>{
    const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(r.status,expected,`${path} ${provider} standalone=${standalone}`);
   });
  }
 }
});

test('weekly-off cancellation and rescheduling reach the scoped transaction on SQL Server',async()=>{
 const uuid='00000000-0000-4000-8000-000000000002';
 for(const [action,extra] of [['cancel',{}],['reschedule',{targetDate:'2027-01-05'}]]){
  const {app,calls}=routeApp('mssql',true,registerWeeklyOffResolutionRoutes);
  await serve(app,async base=>{
   const r=await fetch(`${base}/api/rosters/${uuid}/weekly-off-${action}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({policyId:uuid,fingerprint:'a'.repeat(64),reason:'Weekly off',...extra})});
   assert.equal(r.status,418);assert.equal(calls.length,1);
  });
 }
});
