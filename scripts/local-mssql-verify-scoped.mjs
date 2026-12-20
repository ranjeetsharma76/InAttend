// Restricted identity verification for the explicitly named local test database.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import mssql from 'mssql';
import {openDatabase} from '../server/database.js';
import {runScheduledMaintenanceTick} from '../server/scheduler.js';

const e=JSON.parse(readFileSync('.data/local-mssql/env.json','utf8'));
const config=JSON.parse(readFileSync('.data/local-mssql/private-test-accounts/scoped-runtime.json','utf8'));
const txt=readFileSync('.data/local-mssql/admin-login.txt','utf8');
const username=txt.match(/^Username:\s*(.+)$/im)?.[1].trim(),password=txt.match(/^Password:\s*(.+)$/im)?.[1].trim();
const expected=[['base',config.baseUrl,'inattend_local_base'],['company',e.DATABASE_URL,'inattend_local_run'],['bootstrap',e.INATTEND_BOOTSTRAP_DATABASE_URL,'inattend_local_boot']];
for(const [,url,user] of expected){const c=mssql.ConnectionPool.parseConnectionString(url);if(c.server!=='127.0.0.1'||c.database!=='inattend_local'||c.user!==user)throw new Error('Local connection identity mismatch.');}
if(username!=='admin'||!password||!/^[0-9a-f-]{36}$/i.test(config.companyId))throw new Error('Local fixture identity mismatch.');
const mapping=JSON.stringify({[config.companyId]:e.DATABASE_URL});
for(const [label,url,user] of expected){
 const pool=await new mssql.ConnectionPool(url).connect();
 try{
  const [v]=(await pool.request().query("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() db_name,USER_NAME() principal,IS_ROLEMEMBER('db_owner') owner,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') ddl,HAS_PERMS_BY_NAME('dbo.sites','OBJECT','DELETE') can_delete")).recordset;
  assert.deepEqual(v,{server_name:'DESKTOP-RANBAN',db_name:'inattend_local',principal:user,owner:0,ddl:0,can_delete:0});
  if(label==='company'){
   assert.equal((await pool.request().query('SELECT id FROM dbo.companies')).recordset.length,0);
   await assert.rejects(pool.request().query('EXEC dbo.inattend_bootstrap_setup_state'),error=>error.number===229);
   await assert.rejects(pool.request().query('SELECT company_id FROM dbo.inattend_company_principal_grants'),error=>error.number===229);
  }
 }finally{await pool.close()}
}
const db=await openDatabase({provider:'mssql',url:config.baseUrl,bootstrapUrl:e.INATTEND_BOOTSTRAP_DATABASE_URL,companyConnections:mapping,trustedTenantRouting:true,schemaMode:'verify'});
try{
 const report=await runScheduledMaintenanceTick(db);
 assert.equal(report.companiesChecked,1);assert.deepEqual(report.errors,[]);
}finally{await db.close()}
const listener=createServer();await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const child=spawn(process.execPath,['server/index.js'],{cwd:process.cwd(),windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,...e,DATABASE_URL:config.baseUrl,INATTEND_COMPANY_DB_URLS:mapping,INATTEND_TRUSTED_TENANT_ROUTING:'1',INATTEND_SCHEMA_MODE:'verify',INATTEND_SETUP_KEY:'',HOST:'127.0.0.1',PORT:String(port)}});
let errors='';child.stderr.on('data',chunk=>{errors+=chunk.toString().slice(0,2000)});
try{
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Restricted server startup timed out.')),30000);child.once('exit',()=>{clearTimeout(timer);reject(new Error('Restricted server exited.'))});child.stdout.on('data',c=>{if(c.toString().includes(`http://127.0.0.1:${port}`)){clearTimeout(timer);resolve()}})});
 const root=`http://127.0.0.1:${port}`,status=await (await fetch(`${root}/api/status`)).json();assert.equal(status.setupEnabled,false);
 const login=await fetch(`${root}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify({username,password})});assert.equal(login.status,200,'Restricted sign-in');
 const cookie=login.headers.getSetCookie().find(x=>x.startsWith('inattend_session='))?.split(';')[0];assert.ok(cookie);
 for(const path of ['/api/me','/api/employees','/api/org/sites','/api/shifts/masters','/api/leave/calendar','/api/leave/types','/api/leave/balances/paged?page=1&pageSize=25','/api/payroll/drafts']){
  const response=await fetch(`${root}${path}`,{headers:{cookie}});assert.equal(response.status,200,`${path} read`);
 }
 for(const path of ['/api/self/comp-off','/api/self/encashment']){
  const response=await fetch(`${root}${path}`,{method:'POST',headers:{cookie,origin:'http://localhost:3000','content-type':'application/json'},body:'{}'});assert.equal(response.status,409,`${path} write gate`);
 }
 console.log(JSON.stringify({identities:3,unscopedCompanyHidden:true,setupProcDeniedToRuntime:true,scheduler:true,restrictedStartup:true,setupDisabled:true,signIn:true,reads:8,closedWriteGates:2,activeCompanyVisible:!!status.activeCompany,stderrWarnings:errors.length>0}));
}finally{if(child.exitCode===null){const done=new Promise(resolve=>child.once('exit',resolve));child.kill();await done;}}
