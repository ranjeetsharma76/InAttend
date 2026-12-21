// End-to-end synthetic fixture: one database, no RLS, ephemeral HTTP port.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {createApp} from '../server/app.js';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {createScopedTransaction,requireTrustedTenantForTransactions} from '../server/db-tenant-scope.js';
import {resolveTrustedTenant} from '../server/db-trusted-tenant.js';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {seedAccessFixture,password} from './lib/mssql-single-org-access-fixture.mjs';
import {exerciseSeparateBootstrap} from './lib/mssql-single-org-bootstrap-exercise.mjs';
import {exerciseSealedPeriods} from './lib/mssql-single-org-sealed-exercise.mjs';
import {exerciseMultiCompanyBootstrap} from './lib/mssql-single-org-multicompany-bootstrap.mjs';
import {exerciseNoRlsLeaveWorkflows} from './lib/mssql-single-org-workflow-exercise.mjs';
import {exerciseImpersonationAudit} from './lib/mssql-single-org-impersonation-exercise.mjs';
import {summarizeSingleOrgGrantCoverage} from './lib/mssql-single-org-grant-coverage.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async fixture=>{
 const {intent,observed,passwords}=fixture;
 await migrateP0Fixture({...fixture,driver:mssql});
 const pools=[];
 try{
  for(const key of ['migration','runtime','bootstrap'])pools.push(await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names[key],password:passwords[key],options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:2}}).connect());
  const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
  const execute=async(connection,sql,args=[])=>{const request=connection instanceof mssql.Transaction?new mssql.Request(connection):connection.request();args.forEach((v,i)=>request.input(`p${i}`,v));try{return (await request.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]}catch(error){console.error('Disposable SQL error:',error.message);throw error}};
  const q=(sql,args)=>execute(pools[0],sql,args), data=await seedAccessFixture(q,names);
  const tx=createScopedTransaction({provider:'mssql',driver:mssql,execute,resolveCompanyConnection:identity=>identity.company_id,mssqlPoolFor:async(_config,company)=>pools[company===data.companies[0]?1:2]});
  const db={provider:'mssql',trustedTenantRouting:true,configuredCompanyIds:()=>data.companies,scopedTransaction:requireTrustedTenantForTransactions(tx,true),resolveTrustedCompanyTenant:identity=>tx(identity,x=>resolveTrustedTenant(x,'mssql')),query:async()=>{throw new Error('Unexpected unscoped query')},bootstrapQuery:async()=>{throw new Error('Unexpected bootstrap query')}};
  assert.equal(Number((await q('SELECT COUNT(*) n FROM sys.security_policies'))[0].n),0);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM schema_migrations WHERE version=68'))[0].n),0);
  for(const pool of pools.slice(1)){
   const perms=(await execute(pool,"SELECT IS_ROLEMEMBER('db_owner') AS owner_role,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') AS db_control,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') AS ddl,HAS_PERMS_BY_NAME('dbo.employees','OBJECT','DELETE') AS del"))[0];
   assert.ok([perms.owner_role,perms.db_control,perms.ddl,perms.del].every(x=>x===0||x===false),'Restricted permissions must be explicitly denied, not unknown');
  }
  // Demonstrate the shared-table trust boundary without exposing real data.
  assert.equal((await execute(pools[1],'SELECT id FROM employees WHERE company_id=?',[data.companies[1]])).length,1);
  const http=createApp(db).listen(0,'127.0.0.1');
  try{
   await new Promise(resolve=>http.once('listening',resolve));const base=`http://127.0.0.1:${http.address().port}`;
   const request=async(path,{cookie,company,method='GET',body}={})=>{const headers={origin:'http://localhost:3000'};if(cookie)headers.cookie=cookie;if(company)headers['x-company-id']=company;if(body!==undefined)headers['content-type']='application/json';const r=await fetch(base+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})});const raw=await r.text();let json;try{json=JSON.parse(raw)}catch{json=raw}return {status:r.status,json,cookie:r.headers.get('set-cookie')?.split(';')[0]}};
   const login=async i=>{const r=await request('/api/login',{method:'POST',body:{username:`fixture_user_${i}`,password}});assert.equal(r.status,200,`login ${i}: ${JSON.stringify(r.json)}`);assert.ok(r.cookie);return r.cookie};
   const a=await login(0),site=await login(1),b=await login(2);
   const expect=async(path,opts,status)=>{const r=await request(path,opts);assert.equal(r.status,status,`${path}: ${JSON.stringify(r.json)}`);return r.json};
   assert.equal((await request('/api/login',{method:'POST',body:{username:'fixture_user_0',password:'wrong'}})).status,401);
   assert.equal((await request('/api/employees')).status,401);
   const ids=rows=>rows.map(x=>x.id).sort();
   assert.deepEqual(ids(await expect('/api/employees',{cookie:a},200)),data.employees.slice(0,2).sort());
   assert.deepEqual(ids(await expect('/api/employees',{cookie:b},200)),[data.employees[2]]);
   assert.deepEqual(ids(await expect('/api/employees',{cookie:site},200)),[data.employees[0]]);
   assert.deepEqual((await expect('/api/punches',{cookie:a},200)).map(x=>x.employee_number).sort(),['E0','E1']);
   assert.deepEqual((await expect('/api/punches',{cookie:b},200)).map(x=>x.employee_number),['E2']);
   assert.deepEqual((await expect('/api/punches',{cookie:site},200)).map(x=>x.employee_number),['E0']);
   assert.equal((await expect('/api/self/punches',{cookie:site},200)).length,1);
   assert.deepEqual(await expect('/api/self/leave',{cookie:site},200),[]);
   await expect('/api/employees',{cookie:a,company:data.companies[1]},403);
   await expect('/api/employees',{cookie:b,company:data.companies[0]},403);
   assert.deepEqual(ids(await expect('/api/org/companies',{cookie:a},200)),[data.companies[0]]);
   await expect('/api/org/companies',{cookie:a,method:'POST',body:{name:'Fixture extra'}},409);
   await expect('/api/punches',{cookie:site,method:'POST',body:{}},409);
   await expect('/api/self/comp-off',{cookie:a,method:'POST',body:{}},409);
   await expect('/api/self/encashment',{cookie:a,method:'POST',body:{}},409);
   await expect('/api/team/swaps/direct',{cookie:a,method:'POST',body:{}},409);
   await expect(`/api/imports/batches/${randomUUID()}/rollback`,{cookie:a,method:'POST',body:{rollbackNote:'fixture'}},409);
   const weekly={policyId:randomUUID(),fingerprint:'a'.repeat(64),reason:'fixture'};
   await expect(`/api/rosters/${randomUUID()}/weekly-off-cancel`,{cookie:a,method:'POST',body:weekly},409);
   await expect(`/api/rosters/${randomUUID()}/weekly-off-reschedule`,{cookie:a,method:'POST',body:{...weekly,targetDate:'2030-01-01'}},409);
   await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),data.users[0],data.companies[1],'hr_admin',data.now,'fixture']);
   assert.deepEqual(ids(await expect('/api/org/companies',{cookie:a},200)),[...data.companies].sort());
   assert.deepEqual(ids(await expect('/api/employees',{cookie:a,company:data.companies[1]},200)),[data.employees[2]]);
   await q('DELETE FROM role_assignments WHERE user_id=? AND company_id=?',[data.users[0],data.companies[1]]);
   await expect('/api/employees',{cookie:a,company:data.companies[1]},403);
   const sealedPeriods=await exerciseSealedPeriods({q,db,names,data});
   const {catalogAudit,...leaveWorkflows}=await exerciseNoRlsLeaveWorkflows({q,execute,pools,names,db,data,base,employeeCookie:b,fixture});
   const grantCoverage=await summarizeSingleOrgGrantCoverage(q);
   const impersonationAudit=await exerciseImpersonationAudit({q,execute,pool:pools[2],fixture,login:names.bootstrap,loginSid:intent.loginSids.bootstrap});
   await expect('/api/logout',{cookie:b,method:'POST'},204);
   await expect('/api/employees',{cookie:b},401);
   const multiCompanyBootstrap=await exerciseMultiCompanyBootstrap({fixture,directory,q,execute,db,data,adminPool:pools[0],runtimeAPool:pools[1]});
   // The former company-B pool has a read-only session context; never reuse it for A.
   await pools[2].close();pools[2]=await new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.bootstrap,password:passwords.bootstrap,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:2}}).connect();
   const separateBootstrap=await exerciseSeparateBootstrap({q,execute,driver:mssql,pools,names,data});
   return {realLogins:3,legalEntities:2,branches:3,companyAndSiteReads:true,selfServiceReads:true,logoutRevokesSession:true,companyMembershipGrantAndRevocation:true,siteWriteGateClosed:true,compOffAndEncashmentGatesClosed:true,directSwapRollbackAndWeeklyOffGatesClosed:true,restrictedLoginNoOwnerControlDdlOrEmployeeDelete:true,rlsPolicies:0,deferred0068:true,sharedSqlCrossCompanyReadPossible:true,sealedPeriods,leaveWorkflows,catalogAudit,grantCoverage,impersonationAudit,multiCompanyBootstrap,separateBootstrap};
  }finally{await new Promise(resolve=>http.close(resolve))}
 }finally{for(const pool of pools.reverse())await pool.close()}
}});
await unlink(intentPath);console.log(JSON.stringify(result));
