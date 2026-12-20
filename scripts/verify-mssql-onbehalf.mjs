// Disposable local SQL Server runtime probe. Never points at an existing database.
// Runs as db_owner for migration setup; this does not verify least privilege or RLS.
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {openDatabase} from '../server/database.js';
import {inspectTenantDataReadiness} from '../server/modules/attendance/tenantDataReadiness.js';
import {createApp} from '../server/app.js';
import {siteLocalDateTime} from '../server/domain/site-time.js';
import {tokenHash} from '../server/security.js';
import {generateTotp} from '../server/security-governance.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';
import {assertTrustedTenantAccess} from '../server/db-trusted-tenant.js';
import {pruneExpiredSessions} from '../server/auth-session-scope.js';
import {inspectRuntimeIsolation} from '../server/modules/attendance/rlsInventory.js';
import {backfillNetworkModuleFlags} from '../server/modules/flags/networkFlagBackfill.js';
import {createNetworkFlagCheckpoint,rollbackNetworkFlags} from '../server/modules/flags/networkFlagCheckpoint.js';

const suffix=randomBytes(6).toString('hex');
const dbName=`inattend_probe_${suffix}`,login=`inattend_probe_${suffix}`;
const scopedLogin=`inattend_scope_${suffix}`;
const secondScopedLogin=`inattend_scope_b_${suffix}`;
const bootstrapLogin=`inattend_boot_${suffix}`;
const password=`T${randomBytes(20).toString('hex')}!a9`;
const scopedPassword=`T${randomBytes(20).toString('hex')}!a9`;
const secondScopedPassword=`T${randomBytes(20).toString('hex')}!a9`;
const bootstrapPassword=`T${randomBytes(20).toString('hex')}!a9`;
const setupKey='temporary-runtime-probe-setup-key-123456789';
if(!/^inattend_probe_[a-f0-9]{12}$/.test(dbName)||dbName!==login||!/^inattend_scope_[a-f0-9]{12}$/.test(scopedLogin)||!/^inattend_scope_b_[a-f0-9]{12}$/.test(secondScopedLogin)||!/^inattend_boot_[a-f0-9]{12}$/.test(bootstrapLogin))throw Error('Invalid disposable database name');
function sql(statement,database){
 const args=['-S','localhost','-E','-b','-l','5'];if(database)args.push('-d',database);args.push('-Q',statement);
 const result=spawnSync('sqlcmd',args,{encoding:'utf8',windowsHide:true});
 if(result.status!==0)throw Error(`SQL Server probe setup failed (exit ${result.status ?? 'unknown'}).`);
}
let db,scopedDb,routedDb,readOnlyDb,server,scopedServer,createdDb=false,createdLogin=false,createdScopedLogin=false,createdSecondScopedLogin=false,createdBootstrapLogin=false;
try{
 sql(`CREATE DATABASE [${dbName}]`);createdDb=true;
 sql(`CREATE LOGIN [${login}] WITH PASSWORD='${password}', CHECK_POLICY=ON`);createdLogin=true;
 sql(`USE [${dbName}]; CREATE USER [${login}] FOR LOGIN [${login}]; ALTER ROLE db_owner ADD MEMBER [${login}]`);
 process.env.NODE_ENV='test';
 const url=`Server=127.0.0.1,1433;Database=${dbName};User Id=${login};Password=${password};Encrypt=false;TrustServerCertificate=true`;
 db=await openDatabase({provider:'mssql',url});
 // Check the actual generated schema, including indexes created in later migrations.
 const invalidKeys=await db.query(`SELECT s.name AS schema_name,t.name AS table_name,i.name AS index_name,
   SUM(CASE WHEN c.max_length=-1 OR ty.name IN ('text','ntext','image') THEN 2147483647 ELSE CONVERT(bigint,c.max_length) END) AS key_bytes,
   i.type_desc
   FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.key_ordinal>0
   JOIN sys.tables t ON t.object_id=i.object_id JOIN sys.schemas s ON s.schema_id=t.schema_id
   JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
   JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE i.is_hypothetical=0 AND i.type IN (1,2)
   GROUP BY s.name,t.name,i.name,i.type_desc
   HAVING SUM(CASE WHEN c.max_length=-1 OR ty.name IN ('text','ntext','image') THEN 2147483647 ELSE CONVERT(bigint,c.max_length) END) >
     CASE WHEN i.type_desc='CLUSTERED' THEN 900 ELSE 1700 END`);
 assert.deepEqual(invalidKeys,[],'SQL Server index keys contain a large-value column or exceed the key-width limit');
 const invalidForeignKeys=await db.query(`SELECT fk.name AS foreign_key_name,c.name AS column_name,ty.name AS type_name
   FROM sys.foreign_key_columns fkc JOIN sys.foreign_keys fk ON fk.object_id=fkc.constraint_object_id
   JOIN sys.columns c ON (c.object_id=fkc.parent_object_id AND c.column_id=fkc.parent_column_id)
     OR (c.object_id=fkc.referenced_object_id AND c.column_id=fkc.referenced_column_id)
   JOIN sys.types ty ON ty.user_type_id=c.user_type_id
   WHERE ty.name IN ('text','ntext','image') OR (ty.name IN ('nvarchar','varchar','varbinary') AND c.max_length=-1)`);
 assert.deepEqual(invalidForeignKeys,[],'SQL Server foreign keys contain a large-value column');
 server=createApp(db,{setupKey}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 async function request(path,body,cookie,method=body?'POST':'GET'){
  return fetch(base+path,{method,headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});
 }
 async function expect(response,status,stage){if(response.status!==status)throw Error(`${stage} returned HTTP ${response.status}, expected ${status}: ${await response.text()}`);return response}
 const strong='TestAccount#Strong123';
 await expect(await request('/api/setup',{setupKey,companyName:'Runtime Probe',username:'probeadmin',displayName:'Probe Admin',password:strong}),201,'setup');
 const earlyCompany=(await db.query('SELECT id FROM companies'))[0].id,earlyCreated=new Date().toISOString();
 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_tenants(id,name,status,created_at) VALUES ('${earlyCompany}','Verified tenant','Active','${earlyCreated}'); INSERT INTO dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES ('${earlyCompany}','${earlyCompany}','probe operator','${earlyCreated}')`);
 const maintenanceDb={...db,provider:'mssql',transaction:fn=>db.transaction(async q=>{await q("EXECUTE AS USER = 'dbo'");let failed=false;try{return await fn(q)}catch(error){failed=true;throw error}finally{if(failed){try{await q('REVERT')}catch{}}else await q('REVERT')}})};
 const failAuditDb={...maintenanceDb,transaction:fn=>maintenanceDb.transaction(q=>fn(async(sql,args)=>{if(sql.startsWith('INSERT INTO audit_events'))throw Error('injected audit failure');return q(sql,args)}))};
 const options={apply:true,actorId:'probe',reason:'disposable test',maintenanceConfirmed:true};
 await assert.rejects(backfillNetworkModuleFlags(failAuditDb,options),/injected audit failure/);
 assert.equal(Number((await maintenanceDb.transaction(q=>q('SELECT COUNT(*) AS n FROM tenant_module_flags_v2')))[0].n),0);
 const beforeFlags=await db.query('SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version FROM tenant_module_flags ORDER BY id');
 const networkBackfill=await backfillNetworkModuleFlags(maintenanceDb,options);
 assert.ok(networkBackfill.applied>0);assert.equal(networkBackfill.applied,beforeFlags.length);
 assert.deepEqual(await db.query('SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version FROM tenant_module_flags ORDER BY id'),beforeFlags);
 assert.equal((await backfillNetworkModuleFlags(maintenanceDb,options)).applied,0);
 assert.equal(Number((await db.query("SELECT COUNT(*) AS n FROM audit_events WHERE action='module_flags.network_backfill'"))[0].n),1);
 await db.query('UPDATE tenant_module_flags SET row_version=row_version+1 WHERE id=?',[beforeFlags[0].id]);
 await assert.rejects(backfillNetworkModuleFlags(maintenanceDb,{maintenanceConfirmed:true}),/differ from the legacy source/);
 await db.query('UPDATE tenant_module_flags SET row_version=? WHERE id=?',[beforeFlags[0].row_version,beforeFlags[0].id]);
 const checkpoint=await createNetworkFlagCheckpoint(maintenanceDb,options);
 await assert.rejects(rollbackNetworkFlags(maintenanceDb,{...options,checkpointId:checkpoint.checkpointId}),/recorded cutover event/);
 // Test-only marker simulates a future cutover; the real application is not switched.
 await maintenanceDb.transaction(q=>q('INSERT INTO module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),checkpoint.checkpointId,'CUTOVER','probe','test only','{}',earlyCreated]));
 await maintenanceDb.transaction(q=>q('UPDATE tenant_module_flags_v2 SET disabled_reason=?,row_version=row_version+1 WHERE id=?',['probe rollback',beforeFlags[0].id]));
 const priorReason=(await db.query('SELECT disabled_reason FROM tenant_module_flags WHERE id=?',[beforeFlags[0].id]))[0].disabled_reason;
 const failRollbackDb={...maintenanceDb,transaction:fn=>maintenanceDb.transaction(q=>fn(async(sql,args)=>{if(sql.startsWith('INSERT INTO module_flag_audit'))throw Error('injected rollback audit failure');return q(sql,args)}))};
 await assert.rejects(rollbackNetworkFlags(failRollbackDb,{...options,checkpointId:checkpoint.checkpointId}),/injected rollback audit failure/);
 assert.equal((await db.query('SELECT disabled_reason FROM tenant_module_flags WHERE id=?',[beforeFlags[0].id]))[0].disabled_reason,priorReason);
 assert.equal((await maintenanceDb.transaction(q=>q("SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='ROLLBACK'",[checkpoint.checkpointId]))).length,0);
 assert.equal((await rollbackNetworkFlags(maintenanceDb,{...options,checkpointId:checkpoint.checkpointId})).flagsRestored,1);
 assert.equal((await db.query('SELECT disabled_reason FROM tenant_module_flags WHERE id=?',[beforeFlags[0].id]))[0].disabled_reason,'probe rollback');
 await assert.rejects(rollbackNetworkFlags(maintenanceDb,{...options,checkpointId:checkpoint.checkpointId}),/already been rolled back/);
 const prune=await pruneExpiredSessions(db,'1970-01-01T00:00:00.000Z');
 assert.equal(prune.companiesChecked,1);assert.deepEqual(prune.errors,[],'scoped session cleanup should execute on SQL Server');
 const admin=(await expect(await request('/api/login',{username:'probeadmin',password:strong}),200,'admin login')).headers.get('set-cookie').split(';')[0];
 await expect(await request('/api/access/directory/paged',null,admin),200,'account directory');
 await expect(await request('/api/regularizations/bulk-context',null,admin),200,'regularization bulk context');
 await expect(await request('/api/payroll/site-periods',null,admin),200,'site payroll periods');
 await expect(await request('/api/security/policy',null,admin),200,'security policy');
 await expect(await request('/api/security/policy',{requireAdminMfa:false,requireAllMfa:false},admin,'PUT'),204,'security policy update');
 await expect(await request('/api/security/ip-allowlist',null,admin),200,'IP allowlist');
 await expect(await request('/api/preferences/global',{theme:'dark'},admin,'PUT'),204,'preferences write');
 await expect(await request('/api/preferences',null,admin),200,'preferences read');
 await expect(await request('/api/optional-holidays',null,admin),200,'optional holiday read');
 const sites=await (await expect(await request('/api/org/sites',null,admin),200,'sites')).json();
 async function employee(code){return (await (await expect(await request('/api/employees',{employeeNumber:code,displayName:code,email:`${code}@example.invalid`,siteId:sites[0].id,startDate:'2025-01-01'},admin),201,'employee')).json()).id}
 const manager=await employee('probe-manager'),worker=await employee('probe-worker'),lead=await employee('probe-lead'),outsider=await employee('probe-outside');
 const previewDate=new Date(Date.now()-86400000).toISOString().slice(0,10);
 await expect(await request('/api/regularizations/bulk-preview',{targetScope:'selected',employeeIds:[worker],durationType:'full_day',fromDate:previewDate,reason:'Probe'},admin),200,'regularization bulk preview');
 await expect(await request('/api/employee-accounts',{employeeId:manager,username:'probemanager',password:strong,role:'manager'},admin),201,'manager account');
 await expect(await request('/api/employee-accounts',{employeeId:lead,username:'probelead',password:strong,role:'manager'},admin),201,'lead account');
 await expect(await request('/api/reporting-lines',{employeeId:worker,managerEmployeeId:manager},admin,'PUT'),204,'reporting line');
 await expect(await request('/api/reporting-lines',{employeeId:manager,managerEmployeeId:lead},admin,'PUT'),204,'lead reporting line');
 const mgr=(await expect(await request('/api/login',{username:'probemanager',password:strong}),200,'manager login')).headers.get('set-cookie').split(';')[0];
 const leadCookie=(await expect(await request('/api/login',{username:'probelead',password:strong}),200,'lead login')).headers.get('set-cookie').split(';')[0];
 const body={kind:'work_mode',employeeId:worker,from:'2098-01-12',to:'2098-01-12',mode:'WFH',reason:'Runtime probe'};
 await expect(await request('/api/team/requests/on-behalf',body,mgr),409,'SQL Server on-behalf gate');
 await expect(await request('/api/optional-holidays',{date:'2098-12-25',name:'Probe holiday',category:'optional'},admin),409,'SQL Server optional holiday gate');
 // Test-only gate bypass while keeping the real SQL Server adapter.
 db.provider='sqlite';
 const outcome=await request('/api/team/requests/on-behalf',body,mgr);
 await expect(outcome,201,'SQL Server on-behalf runtime');
 await expect(await request('/api/optional-holidays',{date:'2098-12-25',name:'Probe holiday',category:'optional'},admin),201,'SQL Server optional holiday write');
 const workId=(await outcome.json()).id;
 await expect(await request(`/api/team/work-modes/${workId}/decision`,{decision:'Approved',reason:'Review'},mgr),403,'self approval');
 await expect(await request('/api/team/requests/on-behalf',{...body,employeeId:outsider},mgr),404,'reporting-tree scope');
 const foreignCompany=randomUUID(),foreignEmployee=randomUUID(),created=new Date().toISOString();
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[foreignCompany,'Other Company',created]);
 await db.query('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[foreignEmployee,foreignCompany,'outside','Outside','outside@example.invalid','Active',created]);
 await expect(await request('/api/team/requests/on-behalf',{...body,employeeId:foreignEmployee},mgr),404,'cross-company scope');
 await expect(await request('/api/leave/calendar',{weeklyOffDays:[]},admin,'PUT'),204,'leave calendar');
 const leave=await expect(await request('/api/team/requests/on-behalf',{kind:'leave',employeeId:worker,from:'2098-01-13',to:'2098-01-13',reason:'Leave probe'},mgr),201,'on-behalf leave');
 const leaveId=(await leave.json()).id;
 const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
 const punch=await expect(await request('/api/team/regularizations/on-behalf',{employeeId:worker,date:yesterday,time:'09:00',direction:'IN',reason:'Punch probe'},mgr),201,'site-local regularization');
 const punchId=(await punch.json()).id;
 const storedPunch=(await db.query('SELECT occurred_at,status FROM regularization_requests WHERE id=?',[punchId]))[0];
 if(storedPunch?.occurred_at!==siteLocalDateTime(yesterday,'09:00',sites[0].time_zone)||storedPunch.status!=='Pending')throw Error('Site-local punch time or pending status was not preserved.');
 const company=(await (await expect(await request('/api/session/bootstrap',null,admin),200,'bootstrap')).json()).company.id;
 assert.equal(company,earlyCompany);
 const guardDevice=randomUUID(),guardBinding=randomUUID(),guardRevocation=randomUUID(),guardNow=new Date().toISOString();
 await db.query('INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)',[guardDevice,company,'guard-probe','Guard probe','Probe',guardNow]);
 await db.query('UPDATE devices SET site_id=?,site_access_from=? WHERE id=?',[sites[0].id,guardNow,guardDevice]);
 let identityChangeDenied=false;
 try{await db.query('UPDATE devices SET id=?,site_id=NULL WHERE id=?',[randomUUID(),guardDevice])}catch{identityChangeDenied=true}
 if(!identityChangeDenied)throw Error('A bound device identity change bypassed the site guard.');
 await db.query('INSERT INTO device_site_bindings(id,company_id,device_id,site_id,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[guardBinding,company,guardDevice,sites[0].id,'Probe',guardNow,'probe']);
 await db.query('INSERT INTO device_credential_revocations(id,company_id,device_id,reason,revoked_at,revoked_by) VALUES(?,?,?,?,?,?)',[guardRevocation,company,guardDevice,'Probe',guardNow,'probe']);
 for(const [statement,args] of [
  ['UPDATE devices SET site_id=NULL WHERE id=?',[guardDevice]],
  ['UPDATE devices SET site_access_from=NULL WHERE id=?',[guardDevice]],
  ['UPDATE device_site_bindings SET reason=? WHERE id=?',['changed',guardBinding]],
  ['DELETE FROM device_credential_revocations WHERE id=?',[guardRevocation]],
 ]){let denied=false;try{await db.query(statement,args)}catch{denied=true}if(!denied)throw Error('Device history immutability guard failed.');}
 const preferenceUser=(await db.query('SELECT id FROM users WHERE username=?',['probeadmin']))[0].id;
 await db.query('INSERT INTO user_preferences(user_id,company_id,scope,data,updated_at) VALUES(?,?,?,?,?)',[preferenceUser,company,'workspace:hr','{"tab":"leave"}',new Date().toISOString()]);
 const preferenceCopy=readFileSync(new URL('../migrations/mssql/0072_company_user_preferences.sql',import.meta.url),'utf8').split(/^\s*GO\s*$/im)[1];
 await db.query(preferenceCopy);
 const legacyPreference=(await db.query('SELECT data FROM company_user_preferences WHERE company_id=? AND user_id=? AND scope=?',[company,preferenceUser,'workspace:hr']))[0];
 if(legacyPreference?.data!=='{"tab":"leave"}')throw Error('SQL Server preference backfill did not preserve legacy settings.');
 sql(`CREATE LOGIN [${scopedLogin}] WITH PASSWORD='${scopedPassword}', CHECK_POLICY=ON`);createdScopedLogin=true;
 sql(`USE [${dbName}]; CREATE USER [${scopedLogin}] FOR LOGIN [${scopedLogin}]; GRANT SELECT ON dbo.leave_types TO [${scopedLogin}]; GRANT SELECT ON dbo.schema_migrations TO [${scopedLogin}]`);
 const scopedUrl=`Server=127.0.0.1,1433;Database=${dbName};User Id=${scopedLogin};Password=${scopedPassword};Encrypt=false;TrustServerCertificate=true`;
 sql(`CREATE LOGIN [${secondScopedLogin}] WITH PASSWORD='${secondScopedPassword}', CHECK_POLICY=ON`);createdSecondScopedLogin=true;
 sql(`USE [${dbName}]; CREATE USER [${secondScopedLogin}] FOR LOGIN [${secondScopedLogin}]; GRANT SELECT ON dbo.inattend_company_scope_authorized TO [${secondScopedLogin}]`);
 const secondScopedUrl=`Server=127.0.0.1,1433;Database=${dbName};User Id=${secondScopedLogin};Password=${secondScopedPassword};Encrypt=false;TrustServerCertificate=true`;
 sql(`CREATE LOGIN [${bootstrapLogin}] WITH PASSWORD='${bootstrapPassword}', CHECK_POLICY=ON`);createdBootstrapLogin=true;
 sql(`USE [${dbName}]; CREATE USER [${bootstrapLogin}] FOR LOGIN [${bootstrapLogin}]; GRANT SELECT (id,company_id,username) ON dbo.users TO [${bootstrapLogin}]; GRANT SELECT (user_id,token_hash,expires_at) ON dbo.sessions TO [${bootstrapLogin}]; GRANT SELECT (user_id,company_id) ON dbo.role_assignments TO [${bootstrapLogin}]`);
 const bootstrapUrl=`Server=127.0.0.1,1433;Database=${dbName};User Id=${bootstrapLogin};Password=${bootstrapPassword};Encrypt=false;TrustServerCertificate=true`;
 const mssql=(await import('mssql')).default,bootstrapPool=await new mssql.ConnectionPool(bootstrapUrl).connect();
 try{
  await assert.rejects(bootstrapPool.request().query('SELECT password_hash FROM dbo.users'),/permission/i);
  await assert.rejects(bootstrapPool.request().query('DELETE FROM dbo.sessions'),/permission/i);
  await assert.rejects(bootstrapPool.request().query('CREATE TABLE dbo.bootstrap_forbidden(id int)'),/permission/i);
 }finally{await bootstrapPool.close()}
 sql(`USE [${dbName}]; GRANT SELECT (id,company_id,user_id,token_hash) ON dbo.password_reset_tokens TO [${secondScopedLogin}]`);
 sql(`USE [${dbName}]; GRANT SELECT (id,company_id,username,status) ON dbo.users TO [${secondScopedLogin}]`);
 sql(`USE [${dbName}]; GRANT SELECT (user_id,company_id,role,site_id) ON dbo.role_assignments TO [${secondScopedLogin}]`);
 sql(`USE [${dbName}]; GRANT SELECT (id,tenant_id,company_id,is_enabled,transport,direction) ON dbo.integration_connections TO [${secondScopedLogin}]`);
 const bootstrapDb=await openDatabase({provider:'mssql',url,bootstrapUrl:secondScopedUrl,schemaMode:'verify'});
 try{
  assert.deepEqual(await bootstrapDb.bootstrapQuery('reset',['unknown-token-hash']),[]);
  assert.equal((await bootstrapDb.bootstrapQuery('login',['probeadmin']))[0]?.company_id,company);
  assert.ok(Number((await bootstrapDb.bootstrapQuery('userCount'))[0]?.count)>0);
  assert.ok(Number((await bootstrapDb.bootstrapQuery('activeSystemAdmins'))[0]?.count)>0);
  assert.ok((await bootstrapDb.bootstrapQuery('roleCompanies',[preferenceUser])).some(row=>row.company_id===company));
  assert.ok(Array.isArray(await bootstrapDb.bootstrapQuery('sftpCandidates')));
  await assert.rejects(bootstrapDb.bootstrapQuery('companies'),/permission/i,'denied discovery must not fall back to the owner connection');
  assert.throws(()=>bootstrapDb.bootstrapQuery('SELECT password_hash FROM users'),/Unknown bootstrap/);
 }finally{await bootstrapDb.close()}
 readOnlyDb=await openDatabase({provider:'mssql',url:scopedUrl,schemaMode:'verify'});
 await assert.rejects(inspectRuntimeIsolation(readOnlyDb.query,'mssql'),/VIEW DEFINITION/);
 sql(`USE [${dbName}]; GRANT VIEW DEFINITION TO [${scopedLogin}]`);
 const inventory=await inspectRuntimeIsolation(readOnlyDb.query,'mssql');
 assert.ok(inventory.tables.length>0);assert.equal(inventory.complete,false);
 assert.ok(inventory.problems.some(p=>p.includes('has_filter')));
 let ddlDenied=false;
 try{await readOnlyDb.query('CREATE TABLE dbo.inattend_forbidden_ddl (id INT)')}catch{ddlDenied=true}
 if(!ddlDenied)throw Error('Restricted runtime principal unexpectedly has CREATE TABLE permission.');
 scopedDb=await openDatabase({provider:'mssql',url,companyConnections:JSON.stringify({[company]:scopedUrl,[foreignCompany]:secondScopedUrl})});
 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_company_principal_grants(principal_name,company_id) VALUES ('${scopedLogin}','${company}'); GRANT SELECT ON dbo.inattend_company_scope_authorized TO [${scopedLogin}]`);
 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_company_principal_grants(principal_name,company_id) VALUES ('${secondScopedLogin}','${foreignCompany}')`);
 const scopedIdentity={company_id:company,companies:[company]};
 const principal=(await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT USER_NAME() AS principal')))[0]?.principal;
 if(principal!==scopedLogin)throw Error('Scoped transaction did not use the configured company login.');
 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES ('${foreignCompany}','${company}','probe operator','${created}')`);
 const v2Tenant=randomUUID(),v2Company=randomUUID();
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[v2Company,'V2 probe',created]);
 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_tenants(id,name,status,created_at) VALUES ('${v2Tenant}','V2 tenant','Active','${created}'); INSERT INTO dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES ('${v2Company}','${v2Tenant}','probe operator','${created}')`);
 const insertV2=(id,tenant,owner)=>maintenanceDb.transaction(q=>q('INSERT INTO tenant_module_flags_v2(id,tenant_id,company_id,module_key,updated_at) VALUES(?,?,?,?,?)',[id,tenant,owner,'MOD_LEAVE',created]));
 await insertV2(randomUUID(),v2Tenant,v2Company);
 await assert.rejects(insertV2(randomUUID(),company,v2Company),undefined,'v2 mismatched tenant FK must fail');
 await assert.rejects(insertV2(randomUUID(),randomUUID(),null),undefined,'v2 missing tenant FK must fail');
 await assert.rejects(readOnlyDb.query('SELECT id FROM tenant_module_flags_v2'),/permission/i,'readOnlyDb v2 denied');
 await assert.rejects(db.query('SELECT id FROM tenant_module_flags_v2'),/permission/i,'db v2 denied');
 const checkpointId=randomUUID(),eventId=randomUUID();
 await maintenanceDb.transaction(q=>q('INSERT INTO module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at) VALUES(?,?,?,?,?,?,?)',[checkpointId,'probe','test','[]','[]','[]',created]));
 await maintenanceDb.transaction(q=>q('INSERT INTO module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at) VALUES(?,?,?,?,?,?,?)',[eventId,checkpointId,'ROLLBACK','probe','test','{}',created]));
 await assert.rejects(readOnlyDb.query('SELECT id FROM module_flag_cutover_checkpoints'),/permission/i,'readOnlyDb checkpoint denied');
 await assert.rejects(db.query('SELECT id FROM module_flag_cutover_checkpoints'),/permission/i,'db checkpoint denied');
 await assert.rejects(db.query('SELECT id FROM module_flag_cutover_events'),/permission/i,'db event denied');
 assert.throws(()=>sql(`UPDATE dbo.module_flag_cutover_checkpoints SET reason='changed' WHERE id='${checkpointId}'`,dbName));
 assert.throws(()=>sql(`DELETE FROM dbo.module_flag_cutover_events WHERE id='${eventId}'`,dbName));
 const membershipConnection=randomUUID();
 await db.query('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,direction,transport,is_enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[membershipConnection,company,null,'Membership probe','TEST','INBOUND','SFTP',1,created,created]);
 const membershipBootstrap=await openDatabase({provider:'mssql',url,bootstrapUrl:secondScopedUrl,schemaMode:'verify'});
 try{
  await assert.rejects(membershipBootstrap.bootstrapQuery('sftpTenantMembers',[company,membershipConnection]),/permission/i);
  sql(`USE [${dbName}]; GRANT SELECT ON dbo.inattend_sftp_tenant_members TO [${secondScopedLogin}]`);
  const members=await membershipBootstrap.bootstrapQuery('sftpTenantMembers',[company,membershipConnection]);
  assert.deepEqual(members.map(row=>row.company_id).sort(),[company,foreignCompany].sort());
  assert.deepEqual(await membershipBootstrap.bootstrapQuery('sftpTenantMembers',[foreignCompany,membershipConnection]),[]);
  assert.deepEqual(await membershipBootstrap.bootstrapQuery('sftpTenantMembers',[company,randomUUID()]),[]);
  await db.query('UPDATE integration_connections SET is_enabled=0 WHERE id=?',[membershipConnection]);
  assert.deepEqual(await membershipBootstrap.bootstrapQuery('sftpTenantMembers',[company,membershipConnection]),[]);
 }finally{await membershipBootstrap.close()}
 // The registry is DENYed to public. Impersonate dbo only inside this disposable probe.
 const tenantReadiness=await inspectTenantDataReadiness(query=>db.query(`EXECUTE AS USER = 'dbo'; ${query}; REVERT;`),{provider:'mssql'});
 assert.equal(tenantReadiness.catalogInspection,'performed');
 assert.ok(tenantReadiness.tenantForeignKeys.some(fk=>fk.target_table==='companies'));
 assert.equal(tenantReadiness.tables.length,12);
 assert.equal(typeof tenantReadiness.dataChecksClean,'boolean');
 assert.equal('readyForCutover' in tenantReadiness,false);
 assert.ok(Array.isArray(tenantReadiness.dataBlockers));
 assert.ok(Array.isArray(tenantReadiness.schemaBlockers)&&tenantReadiness.schemaBlockers.length>0);
 assert.ok(Array.isArray(tenantReadiness.notChecked)&&tenantReadiness.notChecked.length>0);
 assert.ok(Array.isArray(tenantReadiness.blockers));
 for(const identity of [scopedLogin,secondScopedLogin])sql(`USE [${dbName}]; GRANT SELECT ON dbo.inattend_tenant_scope_authorized TO [${identity}]; GRANT SELECT ON dbo.inattend_resolved_tenant TO [${identity}]`);
 await scopedDb.scopedTransaction(scopedIdentity,q=>assertTrustedTenantAccess(q,'mssql',company));
 await scopedDb.scopedTransaction({...scopedIdentity,tenant_id:company},q=>q('SELECT id FROM leave_types WHERE company_id=?',[company]));
 let untrustedTenantRan=false,untrustedTenantRejected=false;
 try{await scopedDb.scopedTransaction({...scopedIdentity,tenant_id:randomUUID()},async()=>{untrustedTenantRan=true})}catch{untrustedTenantRejected=true}
 if(untrustedTenantRan||!untrustedTenantRejected)throw Error('Untrusted tenant transaction executed application work.');
 let otherTenantRejected=false,registryWriteDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>assertTrustedTenantAccess(q,'mssql',randomUUID()))}catch{otherTenantRejected=true}
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('UPDATE inattend_company_tenants SET tenant_id=? WHERE company_id=?',[randomUUID(),company]))}catch{registryWriteDenied=true}
 if(!otherTenantRejected||!registryWriteDenied)throw Error('Trusted tenant membership did not fail closed.');
 await scopedDb.scopedTransaction({company_id:foreignCompany,companies:[foreignCompany]},q=>assertTrustedTenantAccess(q,'mssql',company));
 sql(`USE [${dbName}]; UPDATE dbo.inattend_tenants SET status='Suspended' WHERE id='${company}'`);
 let suspendedDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>assertTrustedTenantAccess(q,'mssql',company))}catch{suspendedDenied=true}
 if(!suspendedDenied)throw Error('Suspended tenant was not rejected.');
 sql(`USE [${dbName}]; UPDATE dbo.inattend_tenants SET status='Active' WHERE id='${company}'`);
 // A disposable policy and deliberately narrow grants test the real preferences table.
 // This policy is never applied to the application's preview or production database.
 await db.query('INSERT INTO company_user_preferences(company_id,user_id,scope,data,updated_at) VALUES(?,?,?,?,?)',[foreignCompany,preferenceUser,'global','{"theme":"system"}',created]);
 sql(`USE [${dbName}]; GRANT SELECT, INSERT, UPDATE ON dbo.company_user_preferences TO [${scopedLogin}]; CREATE SECURITY POLICY dbo.inattend_preference_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.company_user_preferences, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.company_user_preferences AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.company_user_preferences AFTER UPDATE WITH (STATE=ON)`);
 const preferenceInventory=(await inspectRuntimeIsolation(readOnlyDb.query,'mssql')).tables.find(row=>row.table==='company_user_preferences');
 assert.ok(preferenceInventory);assert.deepEqual(preferenceInventory.missing,[],'inventory should recognize the enabled test policy and no DELETE privilege');
 const visiblePreferences=await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT company_id FROM company_user_preferences'));
 if(!visiblePreferences.length||visiblePreferences.some(row=>row.company_id!==company))throw Error('Preference RLS did not isolate the company.');
 await scopedDb.scopedTransaction(scopedIdentity,q=>q('UPDATE company_user_preferences SET data=? WHERE company_id=? AND user_id=? AND scope=?',['{"theme":"light"}',company,preferenceUser,'global']));
 const updatedPreference=await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT data FROM company_user_preferences WHERE company_id=? AND user_id=? AND scope=?',[company,preferenceUser,'global']));
 if(updatedPreference[0]?.data!=='{"theme":"light"}')throw Error('Authorized preference update failed.');
 let preferenceCrossWriteDenied=false,preferenceDeleteDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('INSERT INTO company_user_preferences(company_id,user_id,scope,data,updated_at) VALUES(?,?,?,?,?)',[foreignCompany,preferenceUser,'workspace:my','{}',created]))}catch{preferenceCrossWriteDenied=true}
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('DELETE FROM company_user_preferences WHERE company_id=?',[company]))}catch{preferenceDeleteDenied=true}
 if(!preferenceCrossWriteDenied||!preferenceDeleteDenied)throw Error('Preference RLS or no-delete grant was not enforced.');
 // Exercise the HTTP preference workflow with the company-specific runtime login.
 // Bootstrap discovery remains on the fixture's owner connection.
 for(const table of ['users','sessions','role_assignments','company_ip_allowlist','user_mfa','tenant_module_flags','company_settings'])sql(`USE [${dbName}]; GRANT SELECT ON dbo.[${table}] TO [${scopedLogin}]`);
 for(const table of ['role_assignments','company_ip_allowlist','tenant_module_flags','company_settings','company_security_policies'])sql(`USE [${dbName}]; GRANT SELECT ON dbo.[${table}] TO [${secondScopedLogin}]`);
 sql(`USE [${dbName}]; GRANT SELECT ON dbo.company_security_policies TO [${scopedLogin}]`);
 sql(`USE [${dbName}]; GRANT INSERT, UPDATE ON dbo.sessions TO [${scopedLogin}]`);
 sql(`USE [${dbName}]; GRANT UPDATE ON dbo.users TO [${scopedLogin}]; GRANT INSERT, UPDATE ON dbo.user_mfa TO [${scopedLogin}]; GRANT INSERT ON dbo.audit_events TO [${scopedLogin}]`);
 await db.query('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),preferenceUser,foreignCompany,'hr_admin',created,preferenceUser]);
 await db.query('INSERT INTO company_security_policies(company_id,require_admin_mfa,require_all_mfa,updated_at,updated_by) VALUES(?,?,?,?,?)',[foreignCompany,0,1,created,preferenceUser]);
 await db.query('INSERT INTO user_mfa(user_id,company_id,secret_base32,enabled,enrolled_at,updated_at) VALUES(?,?,?,?,?,?)',[preferenceUser,company,'probe-only-not-enabled',0,created,created]);
 sql(`USE [${dbName}]; GRANT SELECT ON dbo.user_mfa TO [${secondScopedLogin}]; CREATE SECURITY POLICY dbo.inattend_mfa_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.user_mfa, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.user_mfa AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.user_mfa AFTER UPDATE, ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.company_security_policies, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.company_security_policies AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.company_security_policies AFTER UPDATE WITH (STATE=ON)`);
 routedDb=await openDatabase({provider:'mssql',url,bootstrapUrl,companyConnections:JSON.stringify({[company]:scopedUrl,[foreignCompany]:secondScopedUrl}),trustedTenantRouting:true});
 scopedServer=createApp(routedDb,{setupKey}).listen(0,'127.0.0.1');
 await new Promise(resolve=>scopedServer.once('listening',resolve));
 const scopedBase=`http://127.0.0.1:${scopedServer.address().port}`;
 const scopedRequest=(path,method='GET',body=null,cookie='',extra={})=>fetch(scopedBase+path,{method,headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{}),...extra},...(body?{body:JSON.stringify(body)}:{})});
 const scopedLoginResponse=await expect(await scopedRequest('/api/login','POST',{username:'probeadmin',password:strong}),200,'restricted preference login');
 const scopedCookie=scopedLoginResponse.headers.get('set-cookie').split(';')[0];
 for(const identity of [scopedLogin,secondScopedLogin])sql(`USE [${dbName}]; GRANT SELECT ON dbo.companies TO [${identity}]`);
 sql(`USE [${dbName}]; GRANT SELECT ON dbo.module_flag_audit TO [${scopedLogin}]`);
 const modules=await (await expect(await scopedRequest('/api/admin/modules','GET',null,scopedCookie),200,'restricted module governance')).json();
 if(modules.tenantId!==company||!modules.companies.some(x=>x.id===company)||!modules.companies.some(x=>x.id===foreignCompany))throw Error('Scoped module governance did not resolve authorized companies.');
 await expect(await scopedRequest(`/api/admin/modules?scope=company&companyId=${foreignCompany}`,'GET',null,scopedCookie),403,'cross-company module selection');
 await expect(await scopedRequest('/api/preferences/global','PUT',{theme:'dark'},scopedCookie),204,'restricted preference update');
 const scopedPrefs=await (await expect(await scopedRequest('/api/preferences','GET',null,scopedCookie),200,'restricted preference read')).json();
 if(scopedPrefs.global?.theme!=='dark')throw Error('Restricted HTTP preference update was not persisted.');
 const ownProfile=randomUUID(),foreignProfile=randomUUID();
 for(const [id,owner] of [[ownProfile,company],[foreignProfile,foreignCompany]])await db.query(
  'INSERT INTO import_mapping_profiles(id,company_id,name,dataset_type,source_system,date_format,mapping_json,is_system_template,row_version,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,0,1,?,?,?,?)',
  [id,owner,id,'EMPLOYEES','CSV','YYYY-MM-DD','{}',preferenceUser,created,preferenceUser,created]);
 sql(`USE [${dbName}]; GRANT SELECT ON dbo.import_mapping_profiles TO [${scopedLogin}]; CREATE SECURITY POLICY dbo.inattend_import_profile_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.import_mapping_profiles, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.import_mapping_profiles AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.import_mapping_profiles AFTER UPDATE WITH (STATE=ON)`);
 const profiles=(await (await expect(await scopedRequest('/api/imports/profiles','GET',null,scopedCookie),200,'restricted import profile read')).json()).profiles;
 if(!profiles.some(x=>x.id===ownProfile)||profiles.some(x=>x.id===foreignProfile))throw Error('Import profile route did not respect RLS company scope.');
 let profileDeleteDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('DELETE FROM import_mapping_profiles WHERE id=?',[ownProfile]))}catch{profileDeleteDenied=true}
 if(!profileDeleteDenied)throw Error('Import profile runtime principal unexpectedly has DELETE access.');
 await db.query("UPDATE tenant_module_flags SET is_entitled=1,is_enabled=1 WHERE tenant_id=? AND module_key='INT_HRIS_SYNC'",[company]);
 invalidateFlagsCache(company);
 const homeRun=randomUUID(),outsideRun=randomUUID(),homeDlq=randomUUID(),outsideDlq=randomUUID();
 for(const [id,owner] of [[homeRun,company],[outsideRun,foreignCompany]])await db.query("INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_checksum_sha256,status,audit_note,created_by,created_at) VALUES(?,?,?,?,?,?,?,'COMMITTED','test',?,?)",[id,owner,company,'EMPLOYEES','LIVE','CSV',id,preferenceUser,created]);
 for(const [id,owner,run] of [[homeDlq,company,homeRun],[outsideDlq,foreignCompany,outsideRun]])await db.query('INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,raw_row_json,created_at) VALUES(?,?,?,?,?,?,?,?)',[id,owner,run,1,'TEST','test','{}',created]);
 for(const identity of [scopedLogin,secondScopedLogin])for(const table of ['integration_dlq','integration_sync_runs'])sql(`USE [${dbName}]; GRANT SELECT ON dbo.[${table}] TO [${identity}]`);
 sql(`USE [${dbName}]; CREATE SECURITY POLICY dbo.inattend_dlq_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.integration_dlq, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.integration_dlq AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.integration_dlq AFTER UPDATE, ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.integration_sync_runs WITH (STATE=ON)`);
 const scopedDlq=await (await expect(await scopedRequest('/api/integrations/dlq','GET',null,scopedCookie),200,'restricted DLQ read')).json();
 if(scopedDlq.items.length!==1||scopedDlq.items[0].id!==homeDlq)throw Error('Restricted DLQ read did not isolate the company.');
 // Disposable policy using the staged, operator-provisioned tenant registry.
 const sharedConnection=randomUUID(),homeConnection=randomUUID(),foreignConnection=randomUUID(),unrelatedConnection=randomUUID();
 for(const [id,tenant,owner] of [[sharedConnection,company,null],[homeConnection,company,company],[foreignConnection,company,foreignCompany],[unrelatedConnection,randomUUID(),null]])await db.query('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,transport,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,tenant,owner,id,'SUCCESSFACTORS','MANUAL',created,created]);
 const sharedMapping=randomUUID(),homeMapping=randomUUID(),foreignMapping=randomUUID();
 for(const [id,owner] of [[sharedMapping,null],[homeMapping,company],[foreignMapping,foreignCompany]])await db.query('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,company,owner,'SUCCESSFACTORS','COST_CENTER',id,id,created]);
 await db.query('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),preferenceUser,foreignCompany,'system_admin',created,preferenceUser]);
 sql(`CREATE FUNCTION dbo.inattend_probe_integration_scope(@tenant NVARCHAR(64),@company NVARCHAR(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS permitted FROM dbo.inattend_tenant_scope_authorized(@tenant) AS allowed WHERE @company IS NULL OR @company=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id'))`,dbName);
 for(const identity of [scopedLogin,secondScopedLogin])for(const table of ['integration_connections','external_code_mappings'])sql(`USE [${dbName}]; GRANT SELECT,INSERT,UPDATE ON dbo.[${table}] TO [${identity}]`);
 sql(`USE [${dbName}]; CREATE SECURITY POLICY dbo.inattend_integration_probe ADD FILTER PREDICATE dbo.inattend_probe_integration_scope(tenant_id,company_id) ON dbo.integration_connections, ADD BLOCK PREDICATE dbo.inattend_probe_integration_scope(tenant_id,company_id) ON dbo.integration_connections AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_probe_integration_scope(tenant_id,company_id) ON dbo.integration_connections AFTER UPDATE, ADD FILTER PREDICATE dbo.inattend_probe_integration_scope(tenant_id,company_id) ON dbo.external_code_mappings, ADD BLOCK PREDICATE dbo.inattend_probe_integration_scope(tenant_id,company_id) ON dbo.external_code_mappings AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_probe_integration_scope(tenant_id,company_id) ON dbo.external_code_mappings AFTER UPDATE WITH (STATE=ON)`);
 const homeConnections=(await (await expect(await scopedRequest('/api/integrations/connections','GET',null,scopedCookie),200,'home integration connections')).json()).connections.map(x=>x.id);
 const otherConnections=(await (await expect(await scopedRequest('/api/integrations/connections','GET',null,scopedCookie,{'x-company-id':foreignCompany}),200,'other integration connections')).json()).connections.map(x=>x.id);
 if(!homeConnections.includes(sharedConnection)||!homeConnections.includes(homeConnection)||homeConnections.includes(foreignConnection)||homeConnections.includes(unrelatedConnection)||!otherConnections.includes(sharedConnection)||!otherConnections.includes(foreignConnection)||otherConnections.includes(homeConnection))throw Error('Integration connection policy did not enforce tenant and company scope.');
 const otherMappings=(await (await expect(await scopedRequest('/api/integrations/code-mappings','GET',null,scopedCookie,{'x-company-id':foreignCompany}),200,'other integration mappings')).json()).mappings.map(x=>x.id);
 if(!otherMappings.includes(sharedMapping)||!otherMappings.includes(foreignMapping)||otherMappings.includes(homeMapping))throw Error('Integration mapping policy did not preserve tenant sharing.');
 let otherTenantDenied=false,integrationDeleteDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,transport,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),randomUUID(),null,'Forbidden','SUCCESSFACTORS','MANUAL',created,created]))}catch{otherTenantDenied=true}
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('DELETE FROM integration_connections WHERE id=?',[homeConnection]))}catch{integrationDeleteDenied=true}
 if(!otherTenantDenied||!integrationDeleteDenied)throw Error('Integration tenant write or no-delete protection failed.');
 const foreignMfa=await (await expect(await scopedRequest('/api/self/mfa','GET',null,scopedCookie,{'x-company-id':foreignCompany}),200,'cross-company MFA status')).json();
 if(!foreignMfa.policyRequiresMfa||foreignMfa.enabled||foreignMfa.enrolledAt!==created)throw Error('Cross-company MFA did not combine home identity with the active company policy.');
 const mfaSetup=await (await expect(await scopedRequest('/api/self/mfa/setup','POST',{},scopedCookie,{'x-company-id':foreignCompany}),200,'cross-company MFA setup')).json();
 await expect(await scopedRequest('/api/self/mfa/enable','POST',{code:generateTotp(mfaSetup.secret)},scopedCookie,{'x-company-id':foreignCompany}),200,'cross-company MFA enable');
 const enabledMfa=await (await expect(await scopedRequest('/api/self/mfa','GET',null,scopedCookie,{'x-company-id':foreignCompany}),200,'cross-company MFA enabled status')).json();
 if(!enabledMfa.policyRequiresMfa||!enabledMfa.enabled)throw Error('Cross-company MFA enable was not reflected in policy status.');
 const foreignIdentity={company_id:foreignCompany,companies:[company,foreignCompany]};
 const hiddenMfa=await scopedDb.scopedTransaction(foreignIdentity,q=>q('SELECT user_id FROM user_mfa WHERE user_id=?',[preferenceUser]));
 if(hiddenMfa.length)throw Error('Foreign company could read the home authenticator.');
 await expect(await scopedRequest('/api/preferences','GET',null,scopedCookie,{'x-company-id':randomUUID()}),403,'restricted foreign company');
 const own=await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT permitted FROM dbo.inattend_company_scope_authorized(?)',[company]));
 const foreign=await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT permitted FROM dbo.inattend_company_scope_authorized(?)',[foreignCompany]));
 if(own.length!==1||foreign.length!==0)throw Error('Trusted principal predicate did not enforce its company grant.');
 let mappingDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('UPDATE dbo.inattend_company_principal_grants SET company_id=? WHERE principal_name=?',[foreignCompany,scopedLogin]))}catch{mappingDenied=true}
 if(!mappingDenied)throw Error('Company principal was able to modify trusted grants.');
 sql(`USE [${dbName}]; DELETE FROM dbo.inattend_company_principal_grants WHERE principal_name='${scopedLogin}'`);
 let rejected=false,workRan=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,async()=>{workRan=true})}catch{rejected=true}
 if(!rejected||workRan)throw Error('Unmapped database principal was not rejected before application work.');
 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_company_principal_grants(principal_name,company_id) VALUES ('${scopedLogin}','${company}')`);
 await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT id FROM leave_types WHERE company_id=?',[company]));
 const draft=randomUUID(),now=new Date().toISOString();
 await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft,company,'2098-01',now,'runtime-probe']);
 let prematureSignoff=false;
 try{await db.query('INSERT INTO payroll_site_signoff_policies(draft_id,company_id,reason,enabled_at,enabled_by) VALUES(?,?,?,?,?)',[draft,company,'Probe',now,'probe'])}catch{prematureSignoff=true}
 if(!prematureSignoff)throw Error('Sign-off policy was accepted before Closing.');
 await db.query('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,company,'Closing',now,'runtime-probe']);
 const openDraft=randomUUID();
 await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[openDraft,company,'2098-02',now,'runtime-probe']);
 await db.query('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[openDraft,company,'Open',now,'runtime-probe']);
 let mixedDenied=false;
 try{await db.query('INSERT INTO payroll_site_signoff_policies(draft_id,company_id,reason,enabled_at,enabled_by) VALUES(?,?,?,?,?),(?,?,?,?,?)',[draft,company,'Probe',now,'probe',openDraft,company,'Probe',now,'probe'])}catch{mixedDenied=true}
 if(!mixedDenied||(await db.query('SELECT draft_id FROM payroll_site_signoff_policies WHERE draft_id=?',[draft])).length)throw Error('Mixed-state sign-off insert was not rejected atomically.');
 await db.query('INSERT INTO payroll_site_signoff_policies(draft_id,company_id,reason,enabled_at,enabled_by) VALUES(?,?,?,?,?)',[draft,company,'Probe',now,'probe']);
 for(const statement of ['UPDATE payroll_site_signoff_policies SET reason=? WHERE draft_id=?','DELETE FROM payroll_site_signoff_policies WHERE draft_id=?']){
  let denied=false;try{await db.query(statement,statement.startsWith('UPDATE')?['changed',draft]:[draft])}catch{denied=true}if(!denied)throw Error('Sign-off policy immutability guard failed.');
 }
 const version=randomUUID(),signoff=randomUUID(),withdrawal=randomUUID();
 await db.query('INSERT INTO payroll_calculation_versions(id,company_id,draft_id,version,payload,sha256,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[version,company,draft,1,'{}','probe',now,'probe']);
 await db.query('INSERT INTO payroll_site_signoffs(id,company_id,draft_id,version_id,closing_event_id,site_id,payload,sha256,signed_at,signed_by) VALUES(?,?,?,?,?,?,?,?,?,?)',[signoff,company,draft,version,randomUUID(),sites[0].id,'{}','probe',now,'probe']);
 await db.query('INSERT INTO payroll_site_signoff_withdrawals(id,company_id,signoff_id,reason,withdrawn_at,withdrawn_by) VALUES(?,?,?,?,?,?)',[withdrawal,company,signoff,'Probe',now,'probe']);
 for(const [statement,args] of [['UPDATE payroll_site_signoffs SET payload=? WHERE id=?',['changed',signoff]],['DELETE FROM payroll_site_signoff_withdrawals WHERE id=?',[withdrawal]]]){
  let denied=false;try{await db.query(statement,args)}catch{denied=true}if(!denied)throw Error('Sign-off history immutability guard failed.');
 }
 await expect(await request(`/api/team/work-modes/${workId}/decision`,{decision:'Approved',reason:'Review'},leadCookie),409,'closing work-mode guard');
 await expect(await request(`/api/team/leave/${leaveId}/decision`,{decision:'Approved',reason:'Review'},leadCookie),409,'closing leave guard');
 await db.query("UPDATE payroll_reconciliation SET state='Reopened' WHERE draft_id=?",[draft]);
 await expect(await request(`/api/team/work-modes/${workId}/decision`,{decision:'Approved',reason:'Review'},leadCookie),204,'reopened work-mode decision');
 await expect(await request(`/api/team/leave/${leaveId}/decision`,{decision:'Approved',reason:'Review'},leadCookie),204,'reopened leave decision');
 await expect(await request(`/api/team/regularizations/${punchId}/decision`,{decision:'Approved',reason:'Review'},leadCookie),204,'regularization decision');
 const adminId=(await db.query('SELECT id FROM users WHERE username=?',['probeadmin']))[0].id;
 const resetToken=`probe-reset-${randomBytes(18).toString('hex')}`,resetNow=new Date().toISOString(),resetExpiry=new Date(Date.now()+60000).toISOString();
 await db.query('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),company,adminId,tokenHash(resetToken),resetExpiry,resetNow]);
 const resets=await Promise.all([request('/api/reset-password',{token:resetToken,newPassword:'NewStrongPassword#1'}),request('/api/reset-password',{token:resetToken,newPassword:'OtherStrongPassword#2'})]);
 if(resets.map(r=>r.status).sort().join(',')!=='200,400')throw Error(`Concurrent password reset did not consume the token once: ${resets.map(r=>r.status).join(',')}.`);
 const outsideDraft=randomUUID();
 await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[outsideDraft,foreignCompany,'2098-02',now,'runtime-probe']);
 sql(`USE [${dbName}]; GRANT SELECT ON dbo.payroll_period_drafts TO [${scopedLogin}]; CREATE SECURITY POLICY dbo.inattend_draft_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.payroll_period_drafts, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.payroll_period_drafts AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.payroll_period_drafts AFTER UPDATE WITH (STATE=ON)`);
 // The password reset invalidates sessions, so inspect the same route with a fresh session.
 const freshLogin=await expect(await scopedRequest('/api/login','POST',{username:'probeadmin',password:resets[0].status===200?'NewStrongPassword#1':'OtherStrongPassword#2',totpCode:generateTotp(mfaSetup.secret)}),200,'restricted payroll login');
 const freshCookie=freshLogin.headers.get('set-cookie').split(';')[0];
 const scopedDrafts=await (await expect(await scopedRequest('/api/payroll/drafts','GET',null,freshCookie),200,'restricted payroll drafts')).json();
 if(!scopedDrafts.some(x=>x.id===draft)||scopedDrafts.some(x=>x.id===outsideDraft))throw Error('Payroll draft route did not respect RLS company scope.');
 let draftDeleteDenied=false;
 try{await scopedDb.scopedTransaction(scopedIdentity,q=>q('DELETE FROM payroll_period_drafts WHERE id=?',[draft]))}catch{draftDeleteDenied=true}
 if(!draftDeleteDenied)throw Error('Payroll draft runtime principal unexpectedly has DELETE access.');
 for(const table of ['employee_accounts','employees','employee_assignments','sites','site_time_zones','punches'])sql(`USE [${dbName}]; GRANT SELECT ON dbo.[${table}] TO [${scopedLogin}]`);
 sql(`USE [${dbName}]; CREATE SECURITY POLICY dbo.inattend_employee_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.employees, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.employees AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.employees AFTER UPDATE WITH (STATE=ON)`);
 const scopedManagerLogin=await expect(await scopedRequest('/api/login','POST',{username:'probemanager',password:strong}),200,'restricted manager login');
 const scopedManagerCookie=scopedManagerLogin.headers.get('set-cookie').split(';')[0];
 const scopedDays=await (await expect(await scopedRequest('/api/self/site-days?from=2098-01-01&to=2098-01-01','GET',null,scopedManagerCookie),200,'restricted site attendance')).json();
 if(!Array.isArray(scopedDays.days))throw Error('Restricted site attendance did not return days.');
 const hiddenEmployee=await scopedDb.scopedTransaction(scopedIdentity,q=>q('SELECT id FROM employees WHERE id=?',[foreignEmployee]));
 if(hiddenEmployee.length)throw Error('Employee RLS did not hide the foreign company employee.');
 const foreignCase=randomUUID(),ownCase=randomUUID();
 for(const [id,owner,emp] of [[foreignCase,foreignCompany,foreignEmployee],[ownCase,company,worker]])await db.query('INSERT INTO offboarding_cases(id,company_id,employee_id,resignation_date,last_working_day,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',[id,owner,emp,'2098-01-01','2098-02-01','runtime-probe',created,created]);
 for(const table of ['offboarding_cases','org_masters','offboarding_tasks','company_assets','employee_loans','leave_ledger','employee_salary_structures','device_employee_mappings','fnf_settlements','offboarding_exit_interviews','offboarding_separation_letters'])sql(`USE [${dbName}]; GRANT SELECT ON dbo.[${table}] TO [${scopedLogin}]`);
 sql(`USE [${dbName}]; CREATE SECURITY POLICY dbo.inattend_offboarding_probe ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.offboarding_cases, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.offboarding_cases AFTER INSERT, ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.offboarding_cases AFTER UPDATE WITH (STATE=ON)`);
 const offboarding=await (await expect(await scopedRequest('/api/offboarding','GET',null,freshCookie),200,'restricted offboarding')).json();
 if(!offboarding.cases.some(x=>x.id===ownCase)||offboarding.cases.some(x=>x.id===foreignCase)||offboarding.eligibleEmployees.some(x=>x.id===foreignEmployee))throw Error('Offboarding route did not isolate cases by company.');
 db.provider='mssql';
 console.log('PASS: SQL Server account, preferences and holiday smoke, restricted schema verification, trusted-principal checks, concurrent reset-token use, and on-behalf smoke with test-only gate bypass.');
}catch(error){console.error(`Probe failed: ${error.message}`);process.exitCode=1}
finally{
 if(scopedServer)await new Promise(resolve=>scopedServer.close(resolve));
 if(routedDb)await routedDb.close().catch(()=>{});
 if(server)await new Promise(resolve=>server.close(resolve));
 if(readOnlyDb)await readOnlyDb.close().catch(()=>{});
 if(scopedDb)await scopedDb.close().catch(()=>{});
 if(db)await db.close().catch(()=>{});
 try{if(createdDb)sql(`ALTER DATABASE [${dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${dbName}]`);if(createdScopedLogin)sql(`DROP LOGIN [${scopedLogin}]`);if(createdSecondScopedLogin)sql(`DROP LOGIN [${secondScopedLogin}]`);if(createdBootstrapLogin)sql(`DROP LOGIN [${bootstrapLogin}]`);if(createdLogin)sql(`DROP LOGIN [${login}]`)}catch{console.error(`Disposable probe cleanup failed for ${dbName}; remove it and its matching probe logins manually.`);process.exitCode=1}
}
