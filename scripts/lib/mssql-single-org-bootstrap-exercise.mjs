// Experimental discovery-only identity in a disposable, no-RLS database.
import assert from 'node:assert/strict';
import {createApp} from '../../server/app.js';
import {createScopedTransaction,requireTrustedTenantForTransactions} from '../../server/db-tenant-scope.js';
import {resolveTrustedTenant} from '../../server/db-trusted-tenant.js';
import {provisionFixtureDiscovery} from './mssql-company-fixture-discovery.mjs';
import {password} from './mssql-single-org-access-fixture.mjs';

export async function exerciseSeparateBootstrap({q,execute,driver,pools,names,data}){
 const boot=names.bootstrap;
 const tables=['companies','users','sessions','employee_accounts','employees','role_assignments','user_mfa','company_ip_allowlist','company_security_policies','tenant_module_flags','company_settings','employments','employee_assignments','sites','org_masters','punches','site_time_zones','leave_requests','leave_types'];
 for(const table of tables)await q(`IF OBJECT_ID(N'dbo.${table}',N'U') IS NOT NULL REVOKE SELECT ON dbo.[${table}] FROM [${boot}]`);
 for(const table of ['sessions','audit_events'])await q(`REVOKE INSERT ON dbo.[${table}] FROM [${boot}]`);
 await q(`REVOKE UPDATE ON dbo.sessions FROM [${boot}]; REVOKE SELECT ON dbo.active_shift_rosters FROM [${boot}]; REVOKE EXECUTE ON dbo.inattend_revoke_session FROM [${boot}]; REVOKE EXECUTE ON dbo.inattend_revoke_user_sessions FROM [${boot}]`);
 await q("EXECUTE AS USER=N'dbo'; UPDATE dbo.inattend_company_principal_grants SET company_id=? WHERE principal_name=?; REVERT",[data.companies[0],boot]);
 if(!(await q("SELECT OBJECT_ID(N'dbo.inattend_company_discover_login',N'P') AS id"))[0].id)await provisionFixtureDiscovery(q,boot);
 else for(const op of ['login','session','logout','roleCompanies'])await q(`GRANT EXECUTE ON dbo.[inattend_company_discover_${op}] TO [${boot}]`);
 const makeTx=pool=>createScopedTransaction({provider:'mssql',driver,execute,resolveCompanyConnection:identity=>identity.company_id,mssqlPoolFor:async()=>pool});
 const runtime=makeTx(pools[1]),bootstrap=makeTx(pools[2]),company=data.companies[0];
 const usage={bootstrap:0,runtime:0};
 const db={provider:'mssql',trustedTenantRouting:true,configuredCompanyIds:()=>[company],
  resolveTrustedCompanyTenant:identity=>runtime(identity,x=>resolveTrustedTenant(x,'mssql')),
  scopedTransaction:(identity,fn)=>{usage.runtime++;return requireTrustedTenantForTransactions(runtime,true)(identity,fn)},
  scopedDiscoveryTransaction:(identity,fn,operation)=>{
   if(!['login','session','logout','roleCompanies'].includes(operation))throw new Error('Unverified discovery operation');
   usage.bootstrap++;
   return bootstrap(identity,query=>fn((_sql,args)=>{
    if(!Array.isArray(args)||args.at(-1)!==identity.company_id)throw new Error('Invalid discovery company');
    return query(`EXEC dbo.inattend_company_discover_${operation} ${args.map(()=>'?').join(',')}`,args);
   })).catch(error=>{console.error('Disposable bootstrap discovery:',error.message);throw error});
  },query:async()=>{throw new Error('Unscoped query denied')},bootstrapQuery:async()=>{throw new Error('Unscoped bootstrap denied')}};
 for(const table of ['users','sessions','role_assignments','employees'])await assert.rejects(execute(pools[2],`SELECT TOP 1 * FROM dbo.[${table}]`),/permission was denied/i);
 const permissions=(await execute(pools[2],"SELECT IS_ROLEMEMBER('db_owner') owner_role,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') db_control,HAS_PERMS_BY_NAME('dbo.sessions','OBJECT','INSERT') sessions_insert,HAS_PERMS_BY_NAME('dbo.users','OBJECT','SELECT','password_hash','COLUMN') password_select"))[0];
 assert.ok([permissions.owner_role,permissions.db_control,permissions.sessions_insert,permissions.password_select].every(x=>x===0||x===false),'Bootstrap permission must be explicitly denied, not unknown');
 const app=createApp(db).listen(0,'127.0.0.1');
 try{
  await new Promise(resolve=>app.once('listening',resolve));const base=`http://127.0.0.1:${app.address().port}`;
  const r=await fetch(`${base}/api/login`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({username:'fixture_user_0',password})});
  assert.equal(r.status,200,`bootstrap login: ${await r.clone().text()}`);const cookie=r.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);
  for(const path of ['/api/session/bootstrap','/api/employees']){const res=await fetch(base+path,{headers:{cookie}});assert.equal(res.status,200,`${path}: ${await res.clone().text()}`)}
  assert.ok(usage.bootstrap>0&&usage.runtime>0);
  await assert.rejects(bootstrap({company_id:data.companies[1],companies:data.companies,tenant_id:data.tenant},async()=>{}),/authorized|scope/i);
  return {distinctBootstrap:true,realLoginAndSession:true,bootstrapDiscoveryCalls:usage.bootstrap,bootstrapNoDirectSensitiveReads:true,bootstrapNoSessionWrite:true,wrongCompanyScopeDenied:true,singleCompanyOnly:true};
 }finally{app.closeAllConnections();await new Promise(resolve=>app.close(resolve))}
}
