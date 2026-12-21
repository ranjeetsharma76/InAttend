// Test-only multi-company discovery with per-company bootstrap identities.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import {createApp} from '../../server/app.js';
import {createMssqlSingleOrgRouting} from '../../server/mssql-single-org-routing.js';
import {provisionFixtureDiscovery} from './mssql-company-fixture-discovery.mjs';
import {password} from './mssql-single-org-access-fixture.mjs';
import {withDisposableBootstrapLogins} from './mssql-single-org-extra-logins.mjs';
import {buildSingleOrgGrantCandidate} from './mssql-single-org-grant-candidate.mjs';
import {exerciseBootstrapCatalogAudit,exerciseCatalogAudit} from './mssql-single-org-catalog-audit-exercise.mjs';
import {exerciseImpersonationAudit} from './mssql-single-org-impersonation-exercise.mjs';
import {singleOrgExtraDiscoveryCandidates} from '../../server/mssql-single-org-discovery.js';
import {discover} from '../../server/bootstrap-discovery.js';
import {tokenHash} from '../../server/security.js';
import {prepareSingleOrgApplication} from '../../server/mssql-single-org-app-database.js';
import {createSingleOrgAudit,singleOrgAuditProcedureCandidates} from '../../server/mssql-single-org-audit.js';
import {openSingleOrgRuntime} from '../../server/mssql-single-org-runtime.js';
import {migrations} from '../../server/database.js';
import {exerciseSingleOrgProcedureReview} from './mssql-single-org-procedure-exercise.mjs';
import {exerciseScopedResetMigration} from './mssql-single-org-reset-migration-exercise.mjs';
import {exerciseOffboarding} from './mssql-single-org-offboarding-exercise.mjs';

export async function exerciseMultiCompanyBootstrap({fixture,directory,q,execute,db,data,adminPool,runtimeAPool}){
 return withDisposableBootstrapLogins({fixture,directory,q,labels:['a','b','audit'],work:async entries=>{
  const pools=[],routers=[];
  try{
   for(let i=0;i<2;i++){
    const e=entries[i];
    await q("EXECUTE AS USER=N'dbo'; INSERT dbo.inattend_company_principal_grants(principal_name,company_id) VALUES(?,?); REVERT",[e.name,data.companies[i]]);
    if(i===0){await provisionFixtureDiscovery(q,e.name);for(const sql of Object.values(singleOrgExtraDiscoveryCandidates()))await q(`EXEC(N'${sql.replaceAll("'","''")}')`)}
    for(const sql of buildSingleOrgGrantCandidate({runtime:fixture.intent.names.bootstrap,bootstrap:e.name,includeSetupState:i===0}).filter(x=>x.endsWith(` TO [${e.name}];`)))await q(sql);
    pools.push(await new mssql.ConnectionPool({server:'127.0.0.1',database:fixture.intent.names.database,user:e.name,password:e.password,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:2}}).connect());
    for(const table of ['users','sessions','role_assignments','employees'])await assert.rejects(execute(pools[i],`SELECT TOP 1 * FROM dbo.[${table}]`),/permission was denied/i);
    const p=(await execute(pools[i],"SELECT IS_ROLEMEMBER('db_owner') owner_role,HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') db_control,HAS_PERMS_BY_NAME('dbo.sessions','OBJECT','INSERT') session_insert"))[0];
    assert.ok([p.owner_role,p.db_control,p.session_insert].every(x=>x===0||x===false),'Bootstrap permission must be explicitly denied, not unknown');
   }
   const setupBootstrapCatalogAudit=await exerciseBootstrapCatalogAudit({q,execute,pool:pools[0],fixture,login:entries[0].name,includeSetupState:true});
   const bootstrapCatalogAudit=await exerciseBootstrapCatalogAudit({q,execute,pool:pools[1],fixture,login:entries[1].name});
   const setupBootstrapImpersonationAudit=await exerciseImpersonationAudit({q,execute,pool:pools[0],fixture,login:entries[0].name,loginSid:entries[0].sid});
   const bootstrapImpersonationAudit=await exerciseImpersonationAudit({q,execute,pool:pools[1],fixture,login:entries[1].name,loginSid:entries[1].sid});
   // Only the local fixture driver trusts the test server certificate.
   let openedPools=0;
   const fixtureDriver={...mssql,ConnectionPool:class extends mssql.ConnectionPool{constructor(config){super({...config,options:{...config.options,trustServerCertificate:true}});openedPools++}}};
   const secured=(login,secret)=>({server:'127.0.0.1',database:fixture.intent.names.database,user:login,password:secret,options:{encrypt:true,trustServerCertificate:false},pool:{min:0,max:1}});
   const routes=data.companies.map((companyId,i)=>({companyId,serverName:fixture.intent.server,database:fixture.intent.names.database,databaseId:fixture.observed.databaseId,runtime:secured(i?fixture.intent.names.bootstrap:fixture.intent.names.runtime,i?fixture.passwords.bootstrap:fixture.passwords.runtime),bootstrap:secured(entries[i].name,entries[i].password)}));
   const routing=createMssqlSingleOrgRouting({organizationId:data.tenant,entries:routes},fixtureDriver);
   routers.push(routing);
   const identity={company_id:data.companies[0],companies:[data.companies[0]]};
   const wrongServer=createMssqlSingleOrgRouting({organizationId:data.tenant,entries:[{...routes[0],serverName:'wrong-server'}]},fixtureDriver);
   routers.push(wrongServer);
   await assert.rejects(wrongServer.resolveTrustedCompanyTenant(identity));
   const wrongOrg=createMssqlSingleOrgRouting({organizationId:randomUUID(),entries:[routes[0]]},fixtureDriver);
   routers.push(wrongOrg);
   await assert.rejects(wrongOrg.resolveTrustedCompanyTenant(identity));
   const privileged=createMssqlSingleOrgRouting({organizationId:data.tenant,entries:[{...routes[0],runtime:secured(fixture.intent.names.migration,fixture.passwords.migration)}]},fixtureDriver);
   routers.push(privileged);
   await assert.rejects(privileged.resolveTrustedCompanyTenant(identity));
   await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),data.users[0],data.companies[0],'system_admin',data.now,'fixture']);
   await q(`GRANT SELECT ON dbo.schema_migrations TO [${fixture.intent.names.runtime}]`);
   for(const loginName of [fixture.intent.names.runtime,fixture.intent.names.bootstrap])await q(`GRANT SELECT,INSERT,UPDATE ON dbo.inattend_single_org_module_flags TO [${loginName}]`);
   for(const loginName of [fixture.intent.names.runtime,fixture.intent.names.bootstrap])for(const table of ['reporting_lines','approval_delegations','leave_calendars','leave_holidays','custom_field_definitions'])await q(`GRANT SELECT ON dbo.[${table}] TO [${loginName}]`);
   for(const loginName of [fixture.intent.names.runtime,fixture.intent.names.bootstrap]){
    for(const table of ['sites','site_time_zones','leave_holidays','leave_calendars'])await q(`GRANT INSERT ON dbo.[${table}] TO [${loginName}]`);
    for(const table of ['companies','sites','leave_calendars','leave_requests'])await q(`GRANT UPDATE ON dbo.[${table}] TO [${loginName}]`);
   }
   const runtimeACatalogAudit=await exerciseCatalogAudit({q,execute,pool:runtimeAPool,fixture,login:fixture.intent.names.runtime});
   const runtimeAImpersonationAudit=await exerciseImpersonationAudit({q,execute,pool:runtimeAPool,fixture,login:fixture.intent.names.runtime,loginSid:fixture.intent.loginSids.runtime});
   const procedureReview=await exerciseSingleOrgProcedureReview({q,execute,bootstrapPool:pools[0],runtimePool:runtimeAPool,runtimeLogin:fixture.intent.names.runtime,bootstrapLogins:entries.slice(0,2).map(x=>x.name),data});
   const scopedResetCandidate=await exerciseScopedResetMigration({q,db,data,runtimeLogin:fixture.intent.names.runtime,fixture,execute});
   const expected={organizationId:data.tenant,server:fixture.intent.server,database:fixture.intent.names.database,databaseId:fixture.observed.databaseId};
   const auditLogin=entries[2];
   for(const [name,sql] of Object.entries(singleOrgAuditProcedureCandidates)){
    await q(`EXEC(N'${sql.replaceAll("'","''")}')`);
    await q(`REVOKE EXECUTE ON dbo.inattend_single_org_audit_${name} FROM public; GRANT EXECUTE ON dbo.inattend_single_org_audit_${name} TO [${auditLogin.name}]`);
   }
   await q(`GRANT VIEW DEFINITION TO [${auditLogin.name}]; GRANT VIEW SECURITY DEFINITION TO [${auditLogin.name}]; GRANT SELECT ON dbo.schema_migrations TO [${auditLogin.name}]; GRANT SELECT ON dbo.companies TO [${auditLogin.name}]`);
   const auditPool=await new mssql.ConnectionPool({...secured(auditLogin.name,auditLogin.password),options:{encrypt:true,trustServerCertificate:true}}).connect();pools.push(auditPool);
   for(const table of ['users','sessions','employees','inattend_tenants','inattend_company_tenants'])await assert.rejects(execute(auditPool,`SELECT TOP 1 * FROM dbo.[${table}]`),/permission was denied/i);
   const auditPermissions=()=>execute(auditPool,`SELECT s.name schema_name,o.name object_name,o.type,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'SELECT') can_select,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'EXECUTE') can_execute,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'INSERT') can_insert,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'UPDATE') can_update,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'DELETE') can_delete,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'ALTER') can_alter,HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'CONTROL') can_control FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE o.is_ms_shipped=0 AND o.type IN ('U','V','P','FN','IF','TF')`);
   const permissions=await auditPermissions();assert.ok(permissions.length>200);
   for(const p of permissions){
    assert.ok(['can_insert','can_update','can_delete','can_alter','can_control'].every(k=>p[k]!==1&&p[k]!==true),`Audit write permission on ${p.schema_name}.${p.object_name}`);
    if(p.can_select===1)assert.ok(p.schema_name==='dbo'&&['companies','schema_migrations'].includes(p.object_name),`Unexpected audit SELECT on ${p.object_name}`);
    if(p.can_execute===1)assert.ok(p.schema_name==='dbo'&&['inattend_single_org_audit_tenants','inattend_single_org_audit_memberships'].includes(p.object_name),`Unexpected audit EXECUTE on ${p.object_name}`);
   }
   await q(`GRANT DELETE ON dbo.employees TO [${auditLogin.name}]`);
   try{assert.ok((await auditPermissions()).some(p=>p.object_name==='employees'&&p.can_delete===1),'Audit permission review detects injected DELETE')}
   finally{await q(`REVOKE DELETE ON dbo.employees FROM [${auditLogin.name}]`)}
   const audit=createSingleOrgAudit({driver:fixtureDriver,config:secured(auditLogin.name,auditLogin.password),expected});routers.push(audit);
   const auditTransaction=audit.auditTransaction;
   await assert.rejects(auditTransaction(query=>query('DELETE FROM dbo.companies')),/restricted/);
   await q(`GRANT ALTER ANY USER TO [${auditLogin.name}]`);
   try{await assert.rejects(auditTransaction(()=>{}),/restricted/)}
   finally{await q(`REVOKE ALTER ANY USER FROM [${auditLogin.name}]`)}
   await q('GRANT EXECUTE ON dbo.inattend_single_org_audit_tenants TO public');
   try{await assert.rejects(auditTransaction(()=>{}),/procedure verification/)}
   finally{await q('REVOKE EXECUTE ON dbo.inattend_single_org_audit_tenants FROM public')}
   await q("EXEC(N'ALTER PROCEDURE dbo.inattend_single_org_audit_tenants WITH EXECUTE AS OWNER AS BEGIN SET NOCOUNT ON; SELECT 1 AS changed; END')");
   try{await assert.rejects(auditTransaction(()=>{}),/procedure verification/)}
   finally{
    await q('DROP PROCEDURE dbo.inattend_single_org_audit_tenants');
    await q(`EXEC(N'${singleOrgAuditProcedureCandidates.tenants.replaceAll("'","''")}')`);
    await q(`REVOKE EXECUTE ON dbo.inattend_single_org_audit_tenants FROM public; GRANT EXECUTE ON dbo.inattend_single_org_audit_tenants TO [${auditLogin.name}]`);
   }
   const auditImpersonationAudit=await exerciseImpersonationAudit({q,execute,pool:auditPool,fixture,login:auditLogin.name,loginSid:auditLogin.sid});
   const config={organizationId:data.tenant,entries:routes,setupCompanyId:data.companies[0],flagStorage:'organization_v1'};
   const legacyFlag=randomUUID();
   await q('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_by,updated_at) VALUES(?,?,NULL,?,1,1,NULL,1,?,?)',[legacyFlag,data.companies[0],'MOD_HELPDESK','fixture',data.now]);
   try{await assert.rejects(prepareSingleOrgApplication({configuration:config,driver:fixtureDriver,auditTransaction,expected,migrations}),/reviewed reconciliation/)}
   finally{await q('DELETE FROM tenant_module_flags WHERE id=?',[legacyFlag])}
   await q('INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)',[data.companies[0],JSON.stringify({features:{payrollMode:'full'}}),data.now,'fixture']);
   try{await assert.rejects(prepareSingleOrgApplication({configuration:config,driver:fixtureDriver,auditTransaction,expected,migrations}),/reviewed legacy settings/)}
   finally{await q('DELETE FROM company_settings WHERE company_id=?',[data.companies[0]])}
   const runtimeEnv={INATTEND_SINGLE_ORG_CONFIG:JSON.stringify({configuration:config,expected,audit:secured(auditLogin.name,auditLogin.password)})};
   await assert.rejects(openSingleOrgRuntime({env:runtimeEnv,driver:fixtureDriver}),/startup remains closed/);
   const secretEnv={NODE_ENV:'production'},reference=(connection,key)=>{const {password,...rest}=connection;secretEnv[`INATTEND_SQL_SECRET_${key}`]=password;return {...rest,passwordEnv:`INATTEND_SQL_SECRET_${key}`}};
   const productionConfig={...config,entries:routes.map((entry,i)=>({...entry,runtime:reference(entry.runtime,`RUN_${i}`),bootstrap:reference(entry.bootstrap,`BOOT_${i}`)}))};
   secretEnv.INATTEND_SINGLE_ORG_CONFIG=JSON.stringify({configuration:productionConfig,expected,audit:reference(secured(auditLogin.name,auditLogin.password),'AUDIT')});
   await assert.rejects(openSingleOrgRuntime({env:secretEnv,driver:fixtureDriver}),/startup remains closed/);
   const reusedAuditEnv={INATTEND_SINGLE_ORG_CONFIG:JSON.stringify({configuration:config,expected,audit:routes[0].runtime})};
   await assert.rejects(openSingleOrgRuntime({env:reusedAuditEnv,driver:fixtureDriver}),/Invalid/);
   const prepared=await prepareSingleOrgApplication({configuration:config,driver:fixtureDriver,auditTransaction,expected,migrations});
   routers.push(prepared.db);
   assert.equal(prepared.db.schemaVersion,115);assert.equal(prepared.evidence.ok,false);assert.ok(prepared.setupState.activeSystemAdminCount>0);
   assert.deepEqual(prepared.bindings,{companies:2,identities:4});
   await assert.rejects(prepareSingleOrgApplication({configuration:{...config,entries:routes.slice(0,1)},driver:fixtureDriver,auditTransaction,expected,migrations}),/inventory verification/);
   await q(`GRANT SELECT (username) ON dbo.users TO [${entries[1].name}]`);
   try{await assert.rejects(prepareSingleOrgApplication({configuration:config,driver:fixtureDriver,auditTransaction,expected,migrations}))}
   finally{await q(`REVOKE SELECT (username) ON dbo.users FROM [${entries[1].name}]`)}
   const calls=[0,0];
   let diagnoseOffboarding=false;
   const scopedDb={...prepared.db,scopedTransaction:(identity,work)=>prepared.db.scopedTransaction(identity,q=>work(async(sql,args)=>{try{return await q(sql,args)}catch(error){if(diagnoseOffboarding)console.error('Disposable offboarding SQL failure:',error.message,'statement:',sql);throw error}})),scopedDiscoveryTransaction:(identity,fn,operation)=>{const i=data.companies.indexOf(identity.company_id);if(i<0)throw new Error('Unknown company');calls[i]++;return prepared.db.scopedDiscoveryTransaction(identity,fn,operation)}};
   const token='fixture-reset-token',deviceToken='fixture-device-token',device=randomUUID();
   await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),data.companies[1],data.users[2],token,'2099-01-01T00:00:00.000Z',data.now]);
   await q('INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)',[device,data.companies[1],'FIXTURE','Fixture device','fixture',data.now]);
   await q('INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)',[device,data.companies[1],deviceToken,data.now]);
   await q('INSERT INTO alert_scheduler_config(company_id,digest_enabled,updated_at) VALUES(?,?,?)',[data.companies[0],1,data.now]);
   await q('INSERT INTO digest_configs(id,tenant_id,company_id,is_enabled,email_enabled,whatsapp_enabled,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),data.tenant,data.companies[1],1,1,1,'fixture',data.now]);
   const leaveIds=[randomUUID(),randomUUID(),randomUUID()];
   for(let i=0;i<3;i++)await q('INSERT INTO leave_requests(id,company_id,employee_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[leaveIds[i],data.companies[i===2?1:0],data.employees[i],'2096-06-01','2096-06-01',1,'fixture','{}','Pending',data.users[i],data.now]);
   await q('UPDATE employees SET display_name=? WHERE id=? AND company_id=?',['=Fixture Formula',data.employees[1],data.companies[0]]);
   await q('INSERT INTO leave_calendars(company_id,weekly_off_days) VALUES(?,?),(?,?)',[data.companies[0],'[0,6]',data.companies[1],'[0]']);
   for(let i=0;i<2;i++)await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)',[randomUUID(),data.companies[i],`2096-08-0${i+1}`,`Holiday ${i}`]);
   for(const [operation,args,company] of [['reset',[token],data.companies[1]],['device',[deviceToken],data.companies[1]],['recoveryUsername',['fixture_user_0'],data.companies[0]],['recoveryEmail',['person2@example.invalid'],data.companies[1]],['alertCompanies',[],data.companies[0]],['digestEmail',[],data.companies[1]],['digestWhatsapp',[],data.companies[1]]]){
    const rows=await discover(scopedDb,operation,args);assert.equal(rows.length,1,operation);assert.equal(rows[0].company_id,company,operation);
   }
   await assert.rejects(routing.scopedDiscoveryTransaction({company_id:data.companies[0],companies:data.companies,tenant_id:data.tenant},query=>query('',[token,data.companies[1]]),'reset'));
   const poolsBeforeHttp=openedPools;
   const app=createApp(scopedDb).listen(0,'127.0.0.1');
   try{
    await new Promise(resolve=>app.once('listening',resolve));const base=`http://127.0.0.1:${app.address().port}`;
    const login=async(i,secret=password)=>{const r=await fetch(`${base}/api/login`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({username:`fixture_user_${i}`,password:secret})});assert.equal(r.status,200,await r.clone().text());return r.headers.get('set-cookie')?.split(';')[0]};
    assert.equal((await fetch(`${base}/api/health`)).status,200);
    const status=await fetch(`${base}/api/status`);assert.equal(status.status,200);assert.equal((await status.json()).setupRequired,false);
    const a=await login(0),site=await login(1),b=await login(2);assert.ok(a&&site&&b);
    assert.equal(Number((await q("SELECT COUNT(*) n FROM alert_channels WHERE kind='smtp' AND status='Active'"))[0].n),0,'Fixture must have no SMTP delivery channels');
    const recoveryPrincipal=fixture.intent.names.bootstrap;
    const otherCompanyReset=`fixture-other-${randomUUID()}`;
    await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),data.companies[0],data.users[0],otherCompanyReset,'2099-01-01T00:00:00.000Z',data.now]);
    await q(`GRANT INSERT ON dbo.password_reset_tokens TO [${recoveryPrincipal}]; GRANT EXECUTE ON dbo.inattend_scoped_invalidate_password_resets TO [${recoveryPrincipal}]`);
    try{
     const recovery=await fetch(`${base}/api/forgot-password`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({identifier:'person2@example.invalid'})});
     assert.equal(recovery.status,200,'Password recovery request');
     const created=await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE company_id=? AND user_id=? AND token_hash<>? AND used_at IS NULL',[data.companies[1],data.users[2],token]);
     assert.equal(Number(created[0].n),1,'Recovery must persist one company-scoped token');
     assert.equal(Number((await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE token_hash=?',[token]))[0].n),0,'Prior company-B reset must be invalidated');
     assert.equal(Number((await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE token_hash=?',[otherCompanyReset]))[0].n),1,'Company-A reset must remain unchanged');
    }finally{await q(`REVOKE INSERT ON dbo.password_reset_tokens FROM [${recoveryPrincipal}]; REVOKE EXECUTE ON dbo.inattend_scoped_invalidate_password_resets FROM [${recoveryPrincipal}]`)}
    const get=async(cookie,company)=>fetch(`${base}/api/employees`,{headers:{cookie,...(company?{'x-company-id':company}:{})}});
    const siteDirectory=await get(site);assert.equal(siteDirectory.status,200);assert.deepEqual((await siteDirectory.json()).map(x=>x.id),[data.employees[0]]);
    const sitePunches=await fetch(`${base}/api/punches`,{headers:{cookie:site}});assert.equal(sitePunches.status,200);assert.deepEqual((await sitePunches.json()).map(x=>x.employee_number),['E0']);
    const getJson=async(path,cookie)=>{const r=await fetch(base+path,{headers:{cookie}});assert.equal(r.status,200,`${path}: ${await r.clone().text()}`);return r.json()};
    const idsOf=rows=>rows.map(x=>x.id).sort();
    assert.deepEqual(idsOf(await getJson('/api/org/sites',a)),data.sites.slice(0,2).sort());
    assert.deepEqual(idsOf(await getJson('/api/org/sites',site)),[data.sites[0]]);
    assert.deepEqual(idsOf(await getJson('/api/org/sites',b)),[data.sites[2]]);
    const calendarA=await getJson('/api/leave/calendar',a),calendarB=await getJson('/api/leave/calendar',b);
    assert.deepEqual(calendarA.weeklyOffDays,[0,6]);assert.deepEqual(calendarA.holidays.map(x=>x.name),['Holiday 0']);
    assert.deepEqual(calendarB.weeklyOffDays,[0]);assert.deepEqual(calendarB.holidays.map(x=>x.name),['Holiday 1']);
    const write=async(cookie,method,path,body)=>fetch(base+path,{method,headers:{cookie,origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal((await write(site,'PUT','/api/leave/calendar',{weeklyOffDays:[1]})).status,403);
    assert.equal((await write(a,'PUT','/api/leave/calendar',{weeklyOffDays:[0,5]})).status,204);
    await q('DELETE FROM leave_calendars WHERE company_id=?',[data.companies[1]]);
    assert.equal((await write(b,'PUT','/api/leave/calendar',{weeklyOffDays:[6]})).status,204);
    const newHoliday=await write(a,'POST','/api/leave/holidays',{date:'2096-09-01',name:'Fixture holiday'});assert.equal(newHoliday.status,201,await newHoliday.clone().text());
    assert.deepEqual((await getJson('/api/leave/calendar',a)).weeklyOffDays,[0,5]);assert.deepEqual((await getJson('/api/leave/calendar',b)).weeklyOffDays,[6]);
    assert.ok(!(await getJson('/api/leave/calendar',b)).holidays.some(x=>x.name==='Fixture holiday'));
    const pagedA=await getJson('/api/employees/paged?page=1&pageSize=25',a),pagedB=await getJson('/api/employees/paged?page=1&pageSize=25',b);
    assert.deepEqual(idsOf(pagedA.items),data.employees.slice(0,2).sort());assert.ok(pagedB.items.some(x=>x.id===data.employees[2]));assert.ok(pagedB.items.every(x=>!data.employees.slice(0,2).includes(x.id)));
    assert.equal((await fetch(`${base}/api/employees/paged`,{headers:{cookie:site}})).status,403);
    const punchA=await getJson('/api/punches/paged',a),punchB=await getJson('/api/punches/paged',b);
    assert.deepEqual(punchA.items.map(x=>x.employee_number).sort(),['E0','E1']);assert.deepEqual(punchB.items.map(x=>x.employee_number),['E2']);
    for(const [path,expected,excluded] of [['/api/exports/employees.csv',['E0','E1',"'=Fixture Formula"],['E2']],['/api/exports/punches.csv',['E0','E1'],['E2']]]){
     const result=await fetch(base+path,{headers:{cookie:a}});assert.equal(result.status,200,`${path}: ${await result.clone().text()}`);const csv=await result.text();for(const x of expected)assert.ok(csv.includes(x),`${path} missing ${x}`);for(const x of excluded)assert.ok(!csv.includes(x),`${path} leaked ${x}`);
     assert.equal((await fetch(base+path,{headers:{cookie:site}})).status,403,`${path} site scope`);
     const other=await fetch(base+path,{headers:{cookie:b}});assert.equal(other.status,200);const otherCsv=await other.text();assert.ok(otherCsv.includes('E2'));assert.ok(!otherCsv.includes('E0')&&!otherCsv.includes('E1'));
    }
    const siteRequest=(cookie,method,path,body)=>fetch(base+path,{method,headers:{cookie,origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify(body)});
    const siteBody={code:'NEW',name:'New fixture branch',timeZone:'UTC'};
    assert.equal((await siteRequest(site,'POST','/api/org/sites',siteBody)).status,403);
    const createdSite=await siteRequest(a,'POST','/api/org/sites',siteBody);assert.equal(createdSite.status,201,await createdSite.clone().text());const siteId=(await createdSite.json()).id;
    assert.equal((await siteRequest(b,'PATCH',`/api/org/sites/${siteId}`,{name:'Unauthorized'})).status,404);
    assert.equal((await siteRequest(a,'PATCH',`/api/org/sites/${siteId}`,{name:'Renamed fixture branch'})).status,204);
    assert.equal((await siteRequest(a,'PATCH',`/api/org/sites/${data.sites[0]}`,{status:'Inactive'})).status,409,'A branch with active employees cannot be deactivated');
    assert.equal((await siteRequest(a,'PATCH',`/api/org/sites/${siteId}`,{status:'Inactive'})).status,204);
    const savedSite=await q('SELECT name FROM sites WHERE id=? AND company_id=?',[siteId,data.companies[0]]);assert.equal(savedSite[0]?.name,'Renamed fixture branch');
    assert.equal(Number((await q('SELECT COUNT(*) n FROM site_time_zones WHERE site_id=? AND company_id=?',[siteId,data.companies[0]]))[0].n),1);
    const siteAudit=await q('SELECT action FROM audit_events WHERE company_id=? AND target_id=? ORDER BY action',[data.companies[0],siteId]);assert.deepEqual(siteAudit.map(x=>x.action),['site.created','site.updated','site.updated']);
    assert.equal((await q('SELECT id FROM audit_events WHERE company_id=? AND target_id=?',[data.companies[1],siteId])).length,0);
    const leave=async cookie=>{const r=await fetch(`${base}/api/leave/requests?paged=1`,{headers:{cookie}});assert.equal(r.status,200,await r.clone().text());return (await r.json()).items.map(x=>x.id).sort()};
    assert.deepEqual(await leave(a),leaveIds.slice(0,2).sort());assert.deepEqual(await leave(site),[leaveIds[0]]);assert.deepEqual(await leave(b),[leaveIds[2]]);
    const ownLeave=await fetch(`${base}/api/self/leave`,{headers:{cookie:site}});assert.equal(ownLeave.status,200);assert.deepEqual((await ownLeave.json()).map(x=>x.id),[leaveIds[1]]);
    const managerLogin=await fetch(`${base}/api/login`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({username:'p0_leave_manager',password})});
    assert.equal(managerLogin.status,200,await managerLogin.clone().text());const managerCookie=managerLogin.headers.get('set-cookie')?.split(';')[0];assert.ok(managerCookie);
    const team=await getJson('/api/team/leave',managerCookie);assert.deepEqual(team.map(x=>x.id),[leaveIds[2]]);
    assert.equal((await fetch(`${base}/api/team/leave`,{headers:{cookie:managerCookie,'x-company-id':data.companies[0]}})).status,403);
    assert.equal((await fetch(`${base}/api/team/leave`,{headers:{cookie:site}})).status,403);
    assert.equal((await write(managerCookie,'POST',`/api/team/leave/${leaveIds[0]}/decision`,{decision:'Rejected',reason:'fixture'})).status,404);
    assert.equal((await write(managerCookie,'POST',`/api/team/leave/${leaveIds[2]}/decision`,{decision:'Rejected',reason:'fixture'})).status,204);
    assert.equal((await write(managerCookie,'POST',`/api/team/leave/${leaveIds[2]}/decision`,{decision:'Rejected',reason:'fixture'})).status,409);
    assert.equal((await q('SELECT status FROM leave_requests WHERE id=? AND company_id=?',[leaveIds[0],data.companies[0]]))[0].status,'Pending');
    for(const path of ['/api/self/comp-off','/api/self/encashment','/api/team/swaps/direct']){
     const gate=await fetch(base+path,{method:'POST',headers:{cookie:a,'content-type':'application/json',origin:'http://localhost:3000'},body:'{}'});assert.equal(gate.status,409,path);
    }
    assert.equal((await get(a,data.companies[1])).status,403);
    await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),data.users[0],data.companies[1],'hr_admin',data.now,'fixture']);
    const switched=await get(a,data.companies[1]);assert.equal(switched.status,200,await switched.clone().text());const ids=(await switched.json()).map(x=>x.id);assert.ok(ids.includes(data.employees[2]));assert.ok(data.employees.slice(0,2).every(id=>!ids.includes(id)));
    await q('DELETE FROM role_assignments WHERE user_id=? AND company_id=?',[data.users[0],data.companies[1]]);
    assert.equal((await get(a,data.companies[1])).status,403);
    assert.equal((await get(b,data.companies[0])).status,403);
    for(const cookie of [a,b])assert.equal((await fetch(`${base}/api/session/bootstrap`,{headers:{cookie}})).status,200);
    const rawReset=`fixture-${randomUUID()}`,newPassword='Fixture-NewPass#844';
    await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),data.companies[1],data.users[2],tokenHash(rawReset),'2099-01-01T00:00:00.000Z',data.now]);
    await q(`GRANT SELECT,UPDATE ON dbo.password_reset_tokens TO [${recoveryPrincipal}]; GRANT UPDATE (password_hash) ON dbo.users TO [${recoveryPrincipal}]`);
    try{
     const reset=()=>fetch(`${base}/api/reset-password`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({token:rawReset,newPassword})});
     const attempts=await Promise.all([reset(),reset()]);assert.deepEqual(attempts.map(r=>r.status).sort(),[200,400]);
     assert.equal((await fetch(`${base}/api/session/bootstrap`,{headers:{cookie:b}})).status,401,'Reset must revoke the old session');
     assert.ok(await login(2,newPassword));assert.equal((await reset()).status,400,'Reset token cannot replay');
    }finally{await q(`REVOKE SELECT,UPDATE ON dbo.password_reset_tokens FROM [${recoveryPrincipal}]; REVOKE UPDATE (password_hash) ON dbo.users FROM [${recoveryPrincipal}]`)}
    await q(`GRANT SELECT (username) ON dbo.users TO [${entries[1].name}]`);
    try{assert.equal((await get(a)).status,500,'Unexpected bootstrap column grant must fail closed')}
    finally{await q(`REVOKE SELECT (username) ON dbo.users FROM [${entries[1].name}]`)}
    assert.equal((await get(a)).status,200);
    assert.ok(calls.every(n=>n>0));
    assert.equal(openedPools,poolsBeforeHttp,'Existing company pools must be reused for HTTP operations');
    diagnoseOffboarding=true;
    const offboarding=await exerciseOffboarding({q,execute,runtimePool:runtimeAPool,base,admin:a,otherCompanyAdmin:await login(2,newPassword),data,runtimeLogin:fixture.intent.names.runtime,otherRuntimeLogin:fixture.intent.names.bootstrap,fixture});
    const stored=(await q('SELECT data FROM company_settings WHERE company_id=?',[data.companies[0]]))[0].data;
    const altered=JSON.parse(stored);altered.features.leave=!altered.features.leave;
    await q('UPDATE company_settings SET data=? WHERE company_id=?',[JSON.stringify(altered),data.companies[0]]);
    try{await assert.rejects(prepareSingleOrgApplication({configuration:config,driver:fixtureDriver,auditTransaction,expected,migrations}),/reviewed legacy settings/)}
    finally{await q('UPDATE company_settings SET data=? WHERE company_id=?',[stored,data.companies[0]])}
    const restarted=await prepareSingleOrgApplication({configuration:config,driver:fixtureDriver,auditTransaction,expected,migrations});
    assert.equal(restarted.evidence.ok,false);await restarted.db.close();
    return {companies:2,offboarding,legacyFlagsRefused:true,procedureReview,scopedResetCandidate,productionCredentialReferences:true,restrictedAuditIdentity:true,auditSensitiveReadsDenied:true,auditProcedureTamperingDetected:true,auditProcedurePublicGrantDetected:true,auditImpersonationAudit,guardedRuntimeAssembly:true,stagedStartupSchemaAndSetup:true,productionGateClosed:true,companyPoolsReused:true,healthAndStatus:true,realLoginAndSession:true,realPasswordRecoveryRequest:true,concurrentPasswordResetAndSessionRevocation:true,siteDirectoryPunchesAndLeave:true,managerLeaveHierarchyAndDecision:true,calendarAndHolidayWrites:true,sitesCalendarsPaginationAndExports:true,siteAdministrationCompanyIsolation:true,csvFormulaNeutralized:true,workflowGatesClosed:true,perCompanyBootstrapCalls:calls,membershipGrantRevoke:true,crossCompanyDenied:true,directSensitiveReadsDenied:true,resetDeviceRecoveryAndSchedulerDiscovery:true,spoofedDiscoveryRejected:true,wrongServerAndOrganizationRejected:true,privilegedRuntimeRejected:true,setupBootstrapCatalogAudit,bootstrapCatalogAudit,setupBootstrapImpersonationAudit,bootstrapImpersonationAudit,runtimeACatalogAudit,runtimeAImpersonationAudit};
   }finally{app.closeAllConnections();await new Promise(resolve=>app.close(resolve))}
  }finally{for(const router of routers.reverse())await router.close();for(const pool of pools.reverse())await pool.close()}
 }});
}
