import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createManagedSqlSetup,verifyManagedSqlRuntime} from '../server/setup-mssql-managed-login.js';

const target={server:'test-server',port:1433,instance:'',database:'fresh',encrypt:true,trustServerCertificate:false};
function fixture({failCreate=false,failRemove=false}={}){
 const records=new Map(), calls=[];
 const store={check:async()=>{},put:async(k,v)=>{calls.push('store');records.set(k,v)},get:async k=>{if(!records.has(k))throw Error('missing');return records.get(k)}};
 const invoke=async(op,d)=>{calls.push(op);if(op==='inspect')return JSON.stringify({serverName:'test-server',operatorSid:'0x0102'});if(op==='create'&&failCreate)throw Error('create failed');if(op==='remove'&&failRemove)throw Error('remove failed');return op==='create'?'ok':'removed'};
 const manager=createManagedSqlSetup({directory:resolve('.'),storeFactory:()=>store,invoke,removeReceipt:async ref=>{calls.push('receipt');records.delete(ref)}});
 return {manager,records,calls};
}
test('managed setup creates and removes only its own bound login without exposing its password',async()=>{
 const {manager,records,calls}=fixture();const result=await manager.prepare(target);
 assert.match(result.username,/^inattend_setup_[a-f0-9]{32}$/);assert.deepEqual(Object.keys(result).sort(),['managedId','username']);
 const descriptor=JSON.parse([...records.values()][0]);
 assert.ok(descriptor.password);assert.ok(!JSON.stringify(result).includes(descriptor.password));
 const cfg={...target,authMode:'sql',username:result.username,password:''};
 assert.equal((await manager.resolve(result.managedId,cfg)).password,descriptor.password);
 await assert.rejects(manager.resolve(result.managedId,{...cfg,username:'shared_admin'}));
 await assert.rejects(manager.resolve(result.managedId,{...cfg,database:'other'}));
 await assert.rejects(manager.resolve(result.managedId,{...cfg,password:'override'}));
 await assert.rejects(manager.prepare(target),/already prepared/);
 await manager.remove(result.managedId,cfg);assert.equal(records.size,0);
 assert.deepEqual(calls,['inspect','store','create','remove','receipt']);
});
test('failed creation attempts guarded removal; uncertain removal keeps the protected receipt',async()=>{
 const success=fixture({failCreate:true});await assert.rejects(success.manager.prepare(target));assert.equal(success.records.size,0);assert.deepEqual(success.calls,['inspect','store','create','remove','receipt']);
 const failure=fixture({failCreate:true,failRemove:true});await assert.rejects(failure.manager.prepare(target),/cleanup could not be confirmed/);assert.equal(failure.records.size,1);
});
test('failed cleanup retains the protected receipt',async()=>{
 const f=fixture({failRemove:true}),r=await f.manager.prepare(target);await assert.rejects(f.manager.remove(r.managedId,target));assert.equal(f.records.size,1);
});
test('interrupted setup can recover the generated login from its protected receipt',async()=>{
 const f=fixture(),r=await f.manager.prepare(target);assert.deepEqual(await f.manager.recover(r.managedId),{status:'removed',username:r.username});assert.equal(f.records.size,0);
 await assert.rejects(f.manager.recover('../other'));
});
test('managed setup stores and removes its receipt using Windows DPAPI',{skip:process.platform!=='win32'},async()=>{
 const directory=await mkdtemp(join(tmpdir(),'inattend-managed-login-test-'));
 try{
  const sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
  execFileSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{stdio:'ignore'});
  const invoke=async op=>op==='inspect'?JSON.stringify({serverName:'fixture',operatorSid:'0x0102'}):op==='create'?'ok':'removed';
  const manager=createManagedSqlSetup({directory,invoke}),result=await manager.prepare(target);
  const path=join(directory,`setup-managed-${result.managedId}.dpapi`),bytes=await readFile(path);
  const cfg={...target,authMode:'sql',username:result.username,password:''},resolved=await manager.resolve(result.managedId,cfg);
  assert.equal(bytes.includes(Buffer.from(resolved.password)),false);
  await manager.remove(result.managedId,cfg);await assert.rejects(readFile(path),{code:'ENOENT'});
 }finally{await rm(directory,{recursive:true,force:true})}
});
test('SQL Server accepts the managed-login batches in parse-only mode',{skip:process.platform!=='win32'||!process.env.INATTEND_SQL_PARSE_SERVER},async()=>{
 const source=await readFile('scripts/windows/managed-sql-setup-login.ps1','utf8');
 const lines=[...source.matchAll(/\$command\.CommandText="(.*?)"/g)].map(m=>m[1]);
 const create=lines.find(line=>line.includes('CREATE LOGIN [$login]'));
 const remove=lines.find(line=>line.includes('DROP LOGIN [$login]'));
 assert.ok(create&&remove);
 for(const sql of [create,remove]){
  const text=sql.replaceAll('$($d.password)','Ia!'+ 'A'.repeat(32)+'9z').replaceAll('$login','inattend_setup_'+ 'a'.repeat(32)).replaceAll('$sid','0x'+ 'B'.repeat(32)).replaceAll('$database','inattend_parse_fixture');
  execFileSync('sqlcmd.exe',['-S',process.env.INATTEND_SQL_PARSE_SERVER,'-E','-b','-d','master','-Q','SET PARSEONLY ON; '+text],{encoding:'utf8',timeout:15000});
 }
});
test('permanent runtime identity must connect to the right database with an active administrator before cleanup',async()=>{
 const state={has_view_definition:1,enabled_rls_policies:0,expected_triggers:5,healthy_triggers:5,user_count:1,active_system_admin_count:1,has_companies:1,has_tenants:1,has_setup_lock:1};
 const identities={applicationLogin:'fresh_app',envLines:['INATTEND_SQL_SECRET_REF=sql-app-'+ 'a'.repeat(32)]};
 let closed=0;let row={database_name:'fresh',login_name:'fresh_app',is_owner:0};
 class Pool{async connect(){} request(){return {query:async q=>({recordset:[q.startsWith('SELECT')?row:state]})}} async close(){closed++}}
 const opts={directory:resolve('.'),storeFactory:()=>({get:async()=> 'protected connection'}),driver:{ConnectionPool:Pool}};
 await verifyManagedSqlRuntime(target,identities,opts);assert.equal(closed,1);
 row={...row,login_name:'shared_admin'};await assert.rejects(verifyManagedSqlRuntime(target,identities,opts));assert.equal(closed,2);
 row={...row,login_name:'fresh_app',is_owner:1};await assert.rejects(verifyManagedSqlRuntime(target,identities,opts));assert.equal(closed,3);
 row={...row,is_owner:0};state.active_system_admin_count=0;await assert.rejects(verifyManagedSqlRuntime(target,identities,opts));assert.equal(closed,4);
});
