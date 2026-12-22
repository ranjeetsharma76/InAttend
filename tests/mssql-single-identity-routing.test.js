import test from 'node:test';
import assert from 'node:assert/strict';
import {createSingleIdentityCompanyResolver} from '../server/mssql-single-identity-routing.js';
import {createScopedTransaction} from '../server/db-tenant-scope.js';
import {buildSingleIdentityGrantPlan,buildSingleIdentityProvisionPlan} from '../server/setup-mssql-single-identity.js';
import {openDatabase} from '../server/database.js';
import {singleIdentityCompanyIds} from '../server/mssql-single-identity-config.js';
import {protectSingleIdentityConnection,resolveSingleIdentityConnection} from '../server/mssql-single-identity-secret.js';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSingleIdentityInventoryRefresh} from '../server/mssql-single-identity-inventory.js';
import {singleCleanupSql,sharedCompanyQuery} from '../server/mssql-single-cleanup.js';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
const identity=(company_id,companies=[company_id])=>({company_id,companies});

test('shared cleanup maps only named company operations and preserves bound arguments',()=>{
 const calls=[];
 const run=sharedCompanyQuery((sql,args)=>calls.push([sql,args]),a);
 run('EXEC dbo.inattend_scoped_delete_leave_holiday ?, ?',[other,a]);
 assert.deepEqual(calls,[['EXEC dbo.inattend_single_identity_cleanup ?, ?, ?',['leave_holiday',other,a]]]);
 assert.throws(()=>run('EXEC dbo.inattend_scoped_delete_site ?, ?',[other,b]),/company/);
 assert.equal(calls.length,1);
 const sql=singleCleanupSql(a);
 assert.equal(sql.match(/DELETE FROM/g).length,20);
 assert.equal(sql.match(/AND company_id=@company/g).length,20);
 assert.ok(sql.includes('SESSION_CONTEXT')&&sql.includes(a));
 assert.throws(()=>singleCleanupSql('not an id'));
 assert.ok(buildSingleIdentityGrantPlan().includes('EXECUTE:dbo.inattend_single_identity_cleanup'));
});

test('one configured SQL identity can route different authorized companies',()=>{
 const connection={server:'fixture',user:'one-login'},resolve=createSingleIdentityCompanyResolver({connection,companyIds:[a,b]});
 assert.equal(resolve(identity(a)),connection);assert.equal(resolve(identity(b)),connection);
 assert.deepEqual(resolve.companyIds(),[a,b]);resolve.companyIds().pop();assert.deepEqual(resolve.companyIds(),[a,b]);
 assert.throws(()=>resolve(identity(b,[a])),/authorization/i);
 assert.throws(()=>resolve(identity(other)),/not configured/i);
 assert.throws(()=>createSingleIdentityCompanyResolver({connection,companyIds:[a,a.toUpperCase()]}),/invalid/i);
});

test('single identity routing keeps SQL Server company contexts in separately keyed pools',async()=>{
 const connection={server:'fixture',user:'one-login'},resolve=createSingleIdentityCompanyResolver({connection,companyIds:[a,b]});
 const events=[];class Transaction{constructor(pool){this.pool=pool}async begin(){}async commit(){}async rollback(){}}
 class Request{constructor(tx){this.tx=tx}input(_k,v){this.value=v;return this}async query(sql){assert.match(sql,/@read_only=1/);events.push([this.tx.pool.company,this.value])}}
 const scoped=createScopedTransaction({provider:'mssql',connectionConfig:connection,resolveCompanyConnection:resolve,driver:{Transaction,Request},mssqlPoolFor:async(config,company)=>{assert.equal(config,connection);return {company}},execute:async(_tx,sql)=>sql.includes('inattend_company_scope_authorized')?[{authorized:1}]:[]});
 await scoped(identity(a),async()=>{});await scoped(identity(b),async()=>{});
 assert.deepEqual(events,[[a,a],[b,b]]);
 await assert.rejects(scoped(identity(b,[a]),async()=>{}),/authorization/i);
});

test('single identity grant plan excludes direct DELETE and DDL grants',()=>{
 const plan=buildSingleIdentityGrantPlan();
 assert.ok(plan.includes('EXECUTE:dbo.inattend_bootstrap_setup_state'));
 assert.ok(plan.includes('SELECT:dbo.inattend_company_scope_authorized'));
 assert.ok(plan.includes('SELECT:dbo.employees'));
 assert.ok(plan.includes('EXECUTE:dbo.inattend_single_identity_tenant_lookup'));
 assert.ok(!plan.includes('INSERT:dbo.schema_migrations'));
 assert.ok(!plan.includes('UPDATE:dbo.schema_migrations'));
 assert.ok(!plan.includes('INSERT:dbo.setup_lock'));
 assert.ok(!plan.includes('UPDATE:dbo.setup_lock'));
 assert.ok(!plan.includes('EXECUTE:dbo.inattend_company_mapping_write'));
 assert.ok(!plan.includes('UPDATE:dbo.sealed_export_runs'));
 assert.ok(!plan.some(entry=>/^EXECUTE:dbo\.inattend_(?:company_|person_|org_archive_|list_company_)/.test(entry)));
 assert.ok(!plan.some(entry=>entry.startsWith('EXECUTE:dbo.inattend_discover_')));
 assert.ok(plan.includes('EXECUTE:dbo.inattend_single_identity_prune_sessions'));
 for(const name of ['inattend_prune_expired_sessions','inattend_revoke_session','inattend_revoke_other_sessions','inattend_revoke_session_by_id','inattend_revoke_user_sessions','inattend_scoped_delete_device_employee_mappings','inattend_scoped_invalidate_password_resets','inattend_scoped_revoke_role_assignment','inattend_scoped_revoke_user_role_grant'])assert.ok(!plan.includes(`EXECUTE:dbo.${name}`));
 for(const table of ['device_credential_revocations','device_mapping_history','device_site_bindings','module_flag_audit','payroll_reconciliation_events','payroll_site_signoff_withdrawals','payroll_arrears_voids','shift_roster_revisions','payroll_calculation_versions','payroll_sealed_snapshots'])assert.ok(!plan.includes(`UPDATE:dbo.${table}`));
 assert.equal(new Set(plan).size,plan.length);
 assert.ok(plan.every(entry=>!/^(DELETE|ALTER|CONTROL|CREATE|DROP):/i.test(entry)));
 assert.throws(()=>buildSingleIdentityGrantPlan({boot:['DELETE:dbo.employees'],runtime:[],company:[]}),/invalid/i);
});

test('single identity mode rejects mixed database configurations before opening a connection',async()=>{
 await assert.rejects(openDatabase({provider:'sqlite',sqlitePath:':memory:',singleIdentityCompanyIds:[a],trustedTenantRouting:true}),/invalid single-identity/i);
 await assert.rejects(openDatabase({provider:'mssql',url:'fixture',singleIdentityCompanyIds:[a],trustedTenantRouting:false}),/invalid single-identity/i);
 await assert.rejects(openDatabase({provider:'mssql',url:'fixture',singleIdentityCompanyIds:[a],trustedTenantRouting:true,bootstrapUrl:'other'}),/invalid single-identity/i);
 await assert.rejects(openDatabase({provider:'mssql',url:'fixture',singleIdentityCompanyIds:[],trustedTenantRouting:true}),/invalid single-identity/i);
});

test('single identity setup plan names one application login and binds its initial company',()=>{
 const plan=buildSingleIdentityProvisionPlan({databaseName:'InAttend-Test',companyId:a,tenantId:b});
 assert.equal(plan.applicationLogin,'inattend_test_app');assert.equal(plan.companyId,a);assert.equal(plan.tenantId,b);
 assert.ok(plan.grants.includes('EXECUTE:dbo.inattend_bootstrap_setup_state'));
 assert.equal('password' in plan,false);
 assert.throws(()=>buildSingleIdentityProvisionPlan({databaseName:'unsafe; DROP DATABASE x',companyId:a,tenantId:b}),/invalid/i);
 assert.throws(()=>buildSingleIdentityProvisionPlan({databaseName:'InAttend',companyId:'unknown',tenantId:b}),/invalid/i);
});

test('single identity startup inventory rejects mixed and malformed settings',()=>{
 assert.equal(singleIdentityCompanyIds({}),undefined);
 const env={DB_PROVIDER:'mssql',INATTEND_TRUSTED_TENANT_ROUTING:'1',INATTEND_SINGLE_SQL_IDENTITY:'1',INATTEND_SINGLE_SQL_COMPANIES:JSON.stringify([a,b])};
 assert.deepEqual(singleIdentityCompanyIds(env),[a,b]);
 assert.throws(()=>singleIdentityCompanyIds({...env,INATTEND_BOOTSTRAP_DATABASE_URL:'other'}),/invalid/i);
 assert.throws(()=>singleIdentityCompanyIds({...env,INATTEND_SINGLE_SQL_COMPANIES:'[broken'}),/invalid/i);
 assert.throws(()=>singleIdentityCompanyIds({...env,INATTEND_SINGLE_SQL_COMPANIES:JSON.stringify([a,a])}),/invalid/i);
});

test('single identity secrets use protected references and reject mixed credentials',async()=>{
 const directory=join(tmpdir(),'sql secrets # fixture'),data=new Map(),factory=({directory:dir})=>{assert.equal(dir,directory);return {put:async(k,v)=>data.set(k,v),get:async k=>data.get(k)}};
 const original={applicationLogin:'app',envLines:['INATTEND_SINGLE_SQL_IDENTITY=1','DATABASE_URL=Server=fixture;Password=secret;']};
 const protectedIdentity=await protectSingleIdentityConnection(original,directory,factory);
 assert.ok(!protectedIdentity.envLines.join('\n').includes('Password='));
 const values=Object.fromEntries(protectedIdentity.envLines.map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)]}));
 const env={...values,DB_PROVIDER:'mssql'};
 assert.equal(await resolveSingleIdentityConnection(env,factory),'Server=fixture;Password=secret;');
 await assert.rejects(resolveSingleIdentityConnection({...env,DATABASE_URL:'other'},factory),/protected or recovered/i);
 await assert.rejects(resolveSingleIdentityConnection({...env,INATTEND_SQL_SECRET_DIR_B64:'!!!'},factory),/protected or recovered/i);
});

test('company inventory refresh includes active organization members and replaces atomically',async()=>{
 let rows=[{id:a},{id:b},{id:other}],inventory=[a],bad=false;
 const refresh=createSingleIdentityInventoryRefresh({connection:'fixture',anchorCompany:a,queryCompanies:async()=>rows,resolveAnchorTenant:async()=>a,resolveCandidateTenant:async id=>{if(bad&&id===b)throw Error('database unavailable');return id===other?b:a},replace:ids=>{inventory=ids},ttlMs:0});
 await refresh();assert.deepEqual(inventory,[a,b]);
 bad=true;await assert.rejects(refresh({force:true}),/unavailable/);assert.deepEqual(inventory,[a,b]);
 rows=[{id:b}];bad=false;await assert.rejects(refresh({force:true}),/anchor/);assert.deepEqual(inventory,[a,b]);
});
