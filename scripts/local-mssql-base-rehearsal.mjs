// Tests a disposable base identity against the ownership-stamped restored clone.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import mssql from 'mssql';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';

const name='inattend_rehearsal_9c396b83d15e4777',base='inattend_base_rehearsal_9c396b83d15e4777';
const sid=`0x${randomBytes(16).toString('hex')}`,password=`T${randomBytes(20).toString('hex')}!a9`;
const env=JSON.parse(readFileSync('.data/local-mssql/env.json','utf8'));
const admin=readFileSync('.data/local-mssql/admin-login.txt','utf8');
const username=admin.match(/^Username:\s*(.+)$/im)?.[1].trim(),secret=admin.match(/^Password:\s*(.+)$/im)?.[1].trim();
const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'DESKTOP-RANBAN' OR DB_ID(N'${name}')<>10 OR NOT EXISTS(SELECT 1 FROM [${name}].sys.extended_properties WHERE class=0 AND name=N'inattend_rehearsal_run' AND CONVERT(nvarchar(128),value)=N'9c396b83d15e4777') THROW 51000,'Clone identity mismatch',1;`;
const clone=value=>{const p=mssql.ConnectionPool.parseConnectionString(value);if(p.server!=='127.0.0.1'||p.database!=='inattend_local')throw new Error('Unexpected connection target.');const s=value.replace(/\b(database|initial catalog)\s*=\s*inattend_local(?=;|$)/i,`$1=${name}`);if(mssql.ConnectionPool.parseConnectionString(s).database!==name)throw new Error('Clone target mismatch.');return s};
const baseUrl=`Server=127.0.0.1;Database=${name};User Id=${base};Password=${password};Encrypt=true;TrustServerCertificate=true`;
let created=false,child;
try{
 await runLocalP0Sqlcmd(`${guard} IF SUSER_SID(N'${base}') IS NOT NULL OR EXISTS(SELECT 1 FROM [${name}].sys.database_principals WHERE name=N'${base}') THROW 51000,'Principal collision',1; CREATE LOGIN [${base}] WITH PASSWORD=N'${password}',SID=${sid},CHECK_POLICY=ON; USE [${name}]; CREATE USER [${base}] FOR LOGIN [${base}]; GRANT SELECT ON dbo.schema_migrations TO [${base}];`);
 created=true;
 const scoped=clone(env.DATABASE_URL),boot=clone(env.INATTEND_BOOTSTRAP_DATABASE_URL);
 const migPool=await new mssql.ConnectionPool(clone(env.INATTEND_MIGRATION_DATABASE_URL)).connect();
 const company=(await migPool.request().query("SELECT TOP (1) company_id FROM dbo.inattend_company_principal_grants WHERE principal_name=N'inattend_local_run'").catch(()=>({recordset:[]}))).recordset[0]?.company_id;
 await migPool.close();
 // Protected registry is deliberately not readable by the migration role.
 let companyId=company;
 if(!companyId){const out=await runLocalP0Sqlcmd(`${guard} USE [${name}]; SELECT 'REHEARSAL_ID:'+company_id FROM dbo.inattend_company_principal_grants WHERE principal_name=N'inattend_local_run';`);companyId=out.match(/REHEARSAL_ID:([0-9a-f-]{36})/i)?.[1];}
 if(!companyId||username!=='admin'||!secret)throw new Error('Missing clone fixture identity.');
 const probe=await new mssql.ConnectionPool(baseUrl).connect();
 try{const [perms]=(await probe.request().query("SELECT USER_NAME() principal,IS_ROLEMEMBER('db_owner') owner,HAS_PERMS_BY_NAME('dbo.users','OBJECT','SELECT') users_read,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') ddl")).recordset;
  assert.deepEqual(perms,{principal:base,owner:0,users_read:0,ddl:0});}finally{await probe.close()}
 const runtime=await new mssql.ConnectionPool(scoped).connect();
 try{
  const [perms]=(await runtime.request().query("SELECT IS_ROLEMEMBER('db_owner') owner,HAS_PERMS_BY_NAME('dbo.sites','OBJECT','DELETE') can_delete,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') ddl")).recordset;
  assert.deepEqual(perms,{owner:0,can_delete:0,ddl:0});
  assert.equal((await runtime.request().query('SELECT id FROM dbo.companies')).recordset.length,0,'Unscoped company read must be empty');
  await assert.rejects(runtime.request().query('SELECT company_id FROM dbo.inattend_company_principal_grants'),e=>e.number===229);
 }finally{await runtime.close()}
 const listener=createServer();await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 child=spawn(process.execPath,['server/index.js'],{cwd:process.cwd(),windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,...env,DATABASE_URL:baseUrl,INATTEND_BOOTSTRAP_DATABASE_URL:boot,INATTEND_COMPANY_DB_URLS:JSON.stringify({[companyId]:scoped}),INATTEND_TRUSTED_TENANT_ROUTING:'1',INATTEND_SCHEMA_MODE:'verify',INATTEND_SETUP_KEY:'',HOST:'127.0.0.1',PORT:String(port)}});
 let errors='';child.stderr.on('data',chunk=>{errors+=chunk.toString().slice(0,2000)});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Clone server startup timed out.')),30000);child.once('exit',()=>{clearTimeout(timer);reject(new Error('Clone server exited.'))});child.stdout.on('data',c=>{if(c.toString().includes(`http://127.0.0.1:${port}`)){clearTimeout(timer);resolve()}})});
 const root=`http://127.0.0.1:${port}`,status=await (await fetch(`${root}/api/status`)).json();assert.equal(status.setupEnabled,false);
 const response=await fetch(`${root}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify({username,password:secret})});assert.equal(response.status,200,'Restricted clone server login');
 const cookie=response.headers.getSetCookie().find(x=>x.startsWith('inattend_session='))?.split(';')[0];assert.ok(cookie);
 const me=await fetch(`${root}/api/me`,{headers:{cookie}});assert.equal(me.status,200);
 for(const path of ['/api/employees','/api/org/sites','/api/shifts/masters','/api/leave/calendar','/api/leave/types','/api/leave/balances/paged?page=1&pageSize=25','/api/payroll/drafts']){
  const result=await fetch(`${root}${path}`,{headers:{cookie}});assert.equal(result.status,200,`${path} read`);
 }
 for(const path of ['/api/self/comp-off','/api/self/encashment']){
  const result=await fetch(`${root}${path}`,{method:'POST',headers:{cookie,origin:'http://localhost:3000','content-type':'application/json'},body:'{}'});assert.equal(result.status,409,`${path} write gate`);
 }
 console.log(JSON.stringify({startup:true,restrictedBase:true,restrictedRuntime:true,setupDisabled:true,login:true,session:true,reads:7,closedGates:2,activeCompanyVisible:!!status.activeCompany,stderrWarnings:errors.length>0}));
}finally{
 if(child&&child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill();await exited;}
 if(created)await runLocalP0Sqlcmd(`${guard} IF SUSER_SID(N'${base}')<>${sid} OR SUSER_SID(N'${base}') IS NULL THROW 51000,'Principal identity changed',1; USE [${name}]; IF EXISTS(SELECT 1 FROM sys.database_principals WHERE name=N'${base}' AND sid=${sid}) DROP USER [${base}]; USE master; DROP LOGIN [${base}];`);
}
