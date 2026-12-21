import assert from 'node:assert/strict';
import { classifyTables,buildMssqlRlsPolicySql } from '../generate-mssql-rls-policy.mjs';
import { collectMssqlRlsCoverage } from './mssql-rls-coverage.mjs';
import { buildRuntimeTableGrants } from './mssql-runtime-table-grants.mjs';
import { inspectMssqlEffectivePermissions } from './mssql-effective-permissions.mjs';
import { inspectMssqlCompanyInventory } from './mssql-company-inventory.mjs';
import { discover } from '../../server/bootstrap-discovery.js';
import { createApp } from '../../server/app.js';
import { randomUUID } from 'node:crypto';
import { RUN_SESSION_PROCS } from '../generate-mssql-grants.mjs';
import { verifyP0SessionProcs } from './mssql-p0-session-procs.mjs';
import { scopedSessionRevocationMigration } from '../../server/modules/attendance/scopedSessionRevocationMigration.js';
import { inspectMssqlCompanyBindings } from './mssql-company-bindings.mjs';
import {reconcileMssqlCompanyCounter} from './mssql-company-counter-reconcile.mjs';
import {runScheduledMaintenanceTick} from '../../server/scheduler.js';
import {verifyP0SelfHolidayRequests} from './mssql-p0-self-holidays.mjs';
import {verifyP0LeaveSourceGuards} from './mssql-p0-leave-source-guards.mjs';
import {verifyP0LeaveHandlers} from './mssql-p0-leave-handlers.mjs';

// Executes review SQL only inside the marker-guarded disposable fixture.
export async function verifyP0GeneratedRls({q,intent,companyA,companyB,userA,userB,employeeB,siteB,scopedDb,syntheticPassword}) {
 for(const name of ['p0_filter_probe','p0_sessions_scope','p0_sites_scope','p0_companies_scope'])await q(0,`DROP SECURITY POLICY dbo.[${name}]`);
 const tables=await q(0,"SELECT t.name AS table_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id AND s.name='dbo' WHERE t.is_ms_shipped=0 ORDER BY t.name");
 const columns=await q(0,"SELECT t.name AS table_name,c.name AS col_name,c.is_nullable,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id AND s.name='dbo' JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE t.is_ms_shipped=0 AND c.name IN ('company_id','tenant_id') ORDER BY t.name,c.name");
 const script=buildMssqlRlsPolicySql(classifyTables(tables,columns,{includePreauthFilter:true}));
 for(const batch of script.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean)){
  // SQL Server requires CREATE FUNCTION to be first in its batch. Execute it
  // in an inner batch after q's outer fixture identity and ownership guard.
  const sql=/(?:^|\n)CREATE FUNCTION\b/i.test(batch)?`EXEC(N'${batch.replaceAll("'","''")}')`:batch;
  await q(0,sql);
 }
 for(const name of ['inattend_company_rls_policy','inattend_nullable_company_rls_policy','inattend_preauth_block_rls_policy','inattend_companies_rls_policy','inattend_sessions_rls_policy'])
  await q(0,`ALTER SECURITY POLICY dbo.[${name}] WITH (STATE=ON)`);
 await assert.rejects(reconcileMssqlCompanyCounter({transaction:async fn=>fn((sql,args)=>q(0,sql,args)),audit:async()=>true,reason:'fixture check'}),/cannot be verified/);
 const coverage=await collectMssqlRlsCoverage((sql,args)=>q(0,sql,args));
 assert.equal(coverage.problems.length,0,coverage.problems.slice(0,12).join('; '));
 for(const key of ['runtime','bootstrap']){
  for(const statement of buildRuntimeTableGrants(intent.names[key],coverage))if(/^(REVOKE|GRANT)\b/.test(statement))await q(0,statement);
  await q(0,`GRANT SELECT ON OBJECT::dbo.schema_migrations TO [${intent.names[key]}]`);
  for(const proc of RUN_SESSION_PROCS)await q(0,`GRANT EXECUTE ON OBJECT::dbo.[${proc}] TO [${intent.names[key]}]`);
 }
 // Fixture-only grant: the generator does not yet provide reviewed view grants.
 // Require the pinned view definition and verified FILTER+BLOCK on its base.
 assert.ok(coverage.verifiedTables.includes('shift_rosters'),'roster base must have complete RLS');
 const view=await q(0,"SELECT LOWER(CONVERT(varchar(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.active_shift_rosters',N'V'))),2)) AS hash");
 assert.equal(view[0]?.hash,'ba078a15267a8546f7a473a9f65826456fd1658acae7051f5f18425941f343ee','roster view definition must be reviewed');
 for(const key of ['runtime','bootstrap'])await q(0,`GRANT SELECT ON OBJECT::dbo.active_shift_rosters TO [${intent.names[key]}]`);
 for(const [index,own,other] of [[1,companyA,companyB],[2,companyB,companyA]]){
  assert.deepEqual((await q(index,'SELECT id FROM dbo.companies')).map(row=>row.id),[own]);
  assert.equal((await q(index,'SELECT id FROM dbo.companies WHERE id=?',[other])).length,0);
  assert.equal((await q(index,'SELECT id FROM dbo.sites WHERE company_id=?',[other])).length,0);
  assert.equal((await q(index,'SELECT id FROM dbo.employees WHERE company_id=?',[other])).length,0);
  assert.equal((await q(index,'UPDATE dbo.companies SET name=name WHERE id=?; SELECT @@ROWCOUNT AS affected',[other]))[0].affected,0);
  await assert.rejects(q(index,'INSERT INTO dbo.sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',
    [randomUUID(),other,'P0-X','P0-X','UTC','Active',new Date().toISOString()]),error=>(error.number??error.originalError?.info?.number)===33504);
 }
 const permissions=[];
 for(const [index,key] of [[1,'runtime'],[2,'bootstrap']]){
  const report=await inspectMssqlEffectivePermissions((sql,args)=>q(0,sql,args),(sql,args)=>q(index,sql,args),intent.names[key]);
  permissions.push({ok:report.ok,tablesChecked:report.tablesChecked,problems:report.problems.slice(0,6)});
 }
 const inventory=await inspectMssqlCompanyInventory((sql,args)=>q(0,sql,args),JSON.stringify({[companyA]:'fixture',[companyB]:'fixture'}));
 assert.equal(inventory.ok,false,'filtered company inventory must fail closed');
 assert.deepEqual(new Set((await discover(scopedDb,'companies')).map(row=>row.id)),new Set([companyA,companyB]));
 const configured=JSON.stringify({[companyA]:'fixture-a',[companyB]:'fixture-b'});
 const openBinding=async url=>({scopedTransaction:async(identity,fn)=>{
  const actual=url==='fixture-a'?companyA:companyB;
  const base={company_id:actual,companies:[actual]};
  const tenant_id=await scopedDb.resolveTrustedCompanyTenant(base);
  return scopedDb.scopedTransaction({...base,tenant_id},fn);
 },close:async()=>{}});
 const parseBinding=url=>({user:url==='fixture-a'?intent.names.runtime:intent.names.bootstrap});
 const bindingResult=await inspectMssqlCompanyBindings(configured,openBinding,parseBinding);
 assert.deepEqual(bindingResult,{ok:true,checked:2,failed:0});
 const swapped=JSON.stringify({[companyA]:'fixture-b',[companyB]:'fixture-a'});
 assert.equal((await inspectMssqlCompanyBindings(swapped,openBinding,parseBinding)).ok,false);
 assert.equal((await discover(scopedDb,'login',['p0_b'])).length,1);
 const scheduler=await runScheduledMaintenanceTick(scopedDb,{now:new Date('2030-01-15T12:00:00.000Z')});
 assert.equal(scheduler.companiesChecked,2);
 assert.deepEqual(scheduler.errors,[],`Scoped scheduler failures: ${scheduler.errors.join('; ')}`);
 const repeat=await runScheduledMaintenanceTick(scopedDb,{now:new Date('2030-01-15T12:00:00.000Z')});
 assert.deepEqual(repeat.errors,[]);
 for(const [index,company] of [[1,companyA],[2,companyB]]){
  const rows=await q(index,"SELECT COUNT(*) AS n FROM scheduler_runs WHERE company_id=? AND job_name='leave_expiry_lapse' AND run_key='2030-01-15'",[company]);
  assert.equal(Number(rows[0].n),1);
 }
 await verifyP0SessionProcs({q,companyA,companyB,userA,userB});
 let logoutReplayStatus,selfHolidays,leaveSourceGuards,leaveHandlers;
 const server=createApp(scopedDb).listen(0,'127.0.0.1');
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const login=await fetch(`${base}/api/login`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({username:'p0_b',password:syntheticPassword})});
  assert.equal(login.status,200,'generated RLS HTTP login');
  const cookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);
  assert.equal((await fetch(`${base}/api/session/bootstrap`,{headers:{cookie}})).status,200,'generated RLS HTTP session');
  selfHolidays=await verifyP0SelfHolidayRequests({q,base,cookie,companyA,companyB,employeeB,siteB});
  leaveSourceGuards=await verifyP0LeaveSourceGuards({q,companyA,companyB,employeeB});
  leaveHandlers=await verifyP0LeaveHandlers({q,scopedDb,companyA,companyB,employeeB,loginBase:base,employeeCookie:cookie,syntheticPassword});
  const recovery=await fetch(`${base}/api/forgot-password`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({identifier:'b@example.invalid'})});
  assert.equal(recovery.status,200,'generated RLS HTTP recovery');
  assert.equal(Number((await q(2,"SELECT COUNT(*) AS n FROM password_reset_tokens WHERE company_id=? AND used_at IS NULL",[companyB]))[0].n),1);
  const logout=await fetch(`${base}/api/logout`,{method:'POST',headers:{origin:'http://localhost:3000',cookie}});
  assert.equal(logout.status,204,'generated RLS HTTP logout');
  logoutReplayStatus=(await fetch(`${base}/api/session/bootstrap`,{headers:{cookie}})).status;
  assert.equal(logoutReplayStatus,401,'revoked session cannot be replayed');
 }finally{await new Promise(resolve=>server.close(resolve))}
 await scopedSessionRevocationMigration.run(sql=>q(0,sql),'mssql');
 const signed=async()=>Number((await q(0,"SELECT COUNT(*) AS n FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE cp.class=1 AND cp.crypt_type=N'SPVC' AND c.name=N'inattend_session_zdel_cert'"))[0].n);
 assert.equal(await signed(),5,'replay preserves all session signatures');
 await q(0,'GRANT SELECT ON OBJECT::dbo.sites TO inattend_session_zdel_signer');
 try{await assert.rejects(scopedSessionRevocationMigration.run(sql=>q(0,sql),'mssql'),error=>(error.number??error.originalError?.info?.number)===51000)}
 finally{await q(0,'REVOKE SELECT ON OBJECT::dbo.sites FROM inattend_session_zdel_signer')}
 assert.equal(await signed(),5,'unsafe signer grant does not rewrite signatures');
 await q(0,'DROP SIGNATURE FROM OBJECT::dbo.inattend_revoke_session BY CERTIFICATE inattend_session_zdel_cert');
 await assert.rejects(scopedSessionRevocationMigration.run(sql=>q(0,sql),'mssql'),error=>(error.number??error.originalError?.info?.number)===51000);
 assert.equal(await signed(),4,'tampered replay does not rewrite signatures');
 return {generatedPolicies:5,scopedTablesVerified:coverage.tableCount,filteredInventoryBlocked:true,scopedCompanyDiscovery:true,scopedCompanyBindings:bindingResult,permissions,sessionProcMatrix:true,httpLoginSessionAndRecovery:true,selfHolidays,leaveSourceGuards,leaveHandlers,logoutReplayStatus,signatureReplayAndTamperChecked:true,scopedSchedulerAndIdempotency:true};
}
