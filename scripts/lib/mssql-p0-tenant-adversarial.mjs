// Synthetic SQL Server fixture only; does not certify application-wide coverage.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { assertPartialP0Identity } from './mssql-p0-intent.mjs';
import { translateSqlForProvider } from '../../server/db-dialect.js';
import { sessionAuthSql } from '../../server/auth-session-scope.js';
import { discover } from '../../server/bootstrap-discovery.js';
import { createScopedTransaction,requireTrustedTenantForTransactions } from '../../server/db-tenant-scope.js';
import { resolveTrustedTenant } from '../../server/db-trusted-tenant.js';
import { createApp } from '../../server/app.js';
import { hashPassword } from '../../server/security.js';
import { verifyP0Permissions } from './mssql-p0-permissions.mjs';
import { measureP0Discovery } from './mssql-p0-discovery-load.mjs';
import { collectMssqlRlsCoverage } from './mssql-rls-coverage.mjs';
import { buildRuntimeTableGrants } from './mssql-runtime-table-grants.mjs';
import { verifyP0CompanyRoot } from './mssql-p0-company-root.mjs';
import { verifyP0GeneratedRls } from './mssql-p0-generated-rls.mjs';
import {verifyP0CounterReconcile} from './mssql-p0-counter-reconcile.mjs';

export async function runP0TenantAdversarial({ intent, observed, passwords, driver }) {
  assertPartialP0Identity(intent, observed);
  const keys = ['migration', 'runtime', 'bootstrap'];
  const pools = keys.map(key => new driver.ConnectionPool({ server: '127.0.0.1', database: intent.names.database,
    user: intent.names[key], password: passwords[key], options: { encrypt: true, trustServerCertificate: true },
    pool: { min: 1, max: 3 } }));
  const companyA = randomUUID(), companyB = randomUUID(), siteA = randomUUID(), siteB = randomUUID();
  const tenantA = randomUUID(), tenantB = randomUUID(), empA = randomUUID(), empB = randomUUID();
  const userB = randomUUID(), deviceB = randomUUID(), sessionHash = 'a'.repeat(64), resetHash = 'b'.repeat(64), deviceHash = 'e'.repeat(64);
  const guard = key => `IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids[key]} THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
  const q = async (index, sql, values = []) => {
    const req = pools[index].request();
    values.forEach((value, n) => req.input(`p${n}`, value));
    const result = await req.query(`${guard(keys[index])}\n${translateSqlForProvider('mssql', sql)}`);
    return result.recordset || [];
  };
  const rejected = async (fn, allowed) => {
    try { await fn(); } catch (error) {
      if (allowed.includes(error.number ?? error.originalError?.info?.number)) return;
      throw error;
    }
    throw new Error('An adversarial operation unexpectedly succeeded.');
  };
  try {
    for (const pool of pools) await pool.connect();
    const now = new Date().toISOString();
    for (const [company, site, emp, label] of [[companyA, siteA, empA, 'A'], [companyB, siteB, empB, 'B']]) {
      await q(0, 'INSERT INTO companies(id,name,created_at) VALUES(?,?,?)', [company, `Synthetic ${label}`, now]);
      await q(0, 'INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)', [site, company, label, label, 'UTC', 'Active', now]);
      await q(0, 'INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)', [emp, company, label, label, `${label}@example.invalid`, 'Active', now]);
    }
    await verifyP0CounterReconcile({q:(sql,args)=>q(0,sql,args),pool:pools[0],guard:guard('migration'),driver,company:companyA});
    const syntheticPassword='P0-Synthetic-Password#42';
    await q(0, 'INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)', [userB, companyB, 'p0_b', 'Synthetic B', hashPassword(syntheticPassword), 'employee']);
    await q(0, 'INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)', [userB, companyB, empB]);
    await q(0, 'INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)', [sessionHash, userB, companyB, '2099-01-01T00:00:00.000Z']);
    const mismatchedHash = 'd'.repeat(64);
    await q(0, 'INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)', [mismatchedHash, userB, companyA, '2099-01-01T00:00:00.000Z']);
    assert.equal((await q(0, sessionAuthSql('mssql'), [sessionHash, now, userB, companyB])).length, 1);
    assert.equal((await q(0, sessionAuthSql('mssql'), [mismatchedHash, now, userB, companyB])).length, 0);
    await q(0, 'INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)', [randomUUID(), companyB, userB, resetHash, '2099-01-01T00:00:00.000Z', now]);
    await q(0, 'INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)', [deviceB, companyB, 'P0', 'Fixture', 'Fixture', now]);
    await q(0, 'INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)', [deviceB, companyB, deviceHash, now]);
    await q(0, 'INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)', [randomUUID(), userB, companyB, 'employee', now, 'fixture']);
    await q(0, `EXECUTE AS USER=N'dbo';
INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(?,?,N'Active',?),(?,?,N'Active',?);
INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,N'fixture',?),(?,?,N'fixture',?);
INSERT dbo.inattend_company_principal_grants(principal_name,company_id) VALUES(?,?),(?,?); REVERT;`,
    [tenantA, 'Tenant A', now, tenantB, 'Tenant B', now, companyA, tenantA, now, companyB, tenantB, now,
      intent.names.runtime, companyA, intent.names.bootstrap, companyB]);
    await q(0, `CREATE SECURITY POLICY dbo.p0_sites_scope
ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sites,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sites AFTER INSERT,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sites AFTER UPDATE,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sites BEFORE UPDATE,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sites BEFORE DELETE
WITH (STATE=ON, SCHEMABINDING=ON)`);
    await q(0, `CREATE SECURITY POLICY dbo.p0_sessions_scope
ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions AFTER INSERT,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions AFTER UPDATE,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions BEFORE UPDATE,
ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions BEFORE DELETE
WITH (STATE=ON, SCHEMABINDING=ON)`);
    for (const key of ['runtime', 'bootstrap']) {
      await q(0, `GRANT SELECT,INSERT,UPDATE ON SCHEMA::dbo TO [${intent.names[key]}];
GRANT SELECT,INSERT,UPDATE ON OBJECT::dbo.sites TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.employees TO [${intent.names[key]}];
GRANT SELECT,INSERT,UPDATE ON OBJECT::dbo.users TO [${intent.names[key]}];
GRANT SELECT,INSERT,UPDATE ON OBJECT::dbo.role_assignments TO [${intent.names[key]}];
GRANT SELECT,INSERT,UPDATE ON OBJECT::dbo.sessions TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.password_reset_tokens TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.employee_accounts TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.device_credentials TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.inattend_company_scope_authorized TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.inattend_resolved_tenant TO [${intent.names[key]}];
GRANT EXECUTE ON OBJECT::dbo.inattend_invalidate_password_resets TO [${intent.names[key]}];
GRANT SELECT ON OBJECT::dbo.inattend_tenant_scope_authorized TO [${intent.names[key]}]`);
    }
    for (const procedure of ['inattend_discover_login', 'inattend_discover_session', 'inattend_discover_reset', 'inattend_discover_device', 'inattend_discover_recovery_username', 'inattend_discover_recovery_email', 'inattend_discover_role_companies']) {
      await q(0, `GRANT EXECUTE ON OBJECT::dbo.[${procedure}] TO [${intent.names.bootstrap}]`);
    }
    const counter = async () => (await q(0, "EXECUTE AS USER=N'dbo'; SELECT user_count,active_system_admin_count,company_count FROM dbo.inattend_bootstrap_counters WHERE id=1; REVERT;"))[0];
    let lastCounter = await counter();
    await q(0, 'ALTER SECURITY POLICY dbo.p0_filter_probe WITH (STATE=ON)');
    for (const [sql, args] of [
      ['EXEC dbo.inattend_discover_login ?', ['p0_b']],
      ['EXEC dbo.inattend_discover_session ?, ?', [sessionHash, now]],
      ['EXEC dbo.inattend_discover_reset ?', [resetHash]],
      ['EXEC dbo.inattend_discover_device ?', [deviceHash]],
      ['EXEC dbo.inattend_discover_recovery_username ?', ['p0_b']],
      ['EXEC dbo.inattend_discover_recovery_email ?', ['B@example.invalid']],
      ['EXEC dbo.inattend_discover_role_companies ?', [userB]],
    ]) assert.equal((await q(2, sql, args)).length, 0, 'filtered discovery incompatibility must remain visible');
    const scopedUsers=new Map();
    for (const [index, ownCompany, otherCompany, ownSite, otherSite, ownEmp, otherEmp, ownTenant, otherTenant] of [
      [1, companyA, companyB, siteA, siteB, empA, empB, tenantA, tenantB],
      [2, companyB, companyA, siteB, siteA, empB, empA, tenantB, tenantA],
    ]) {
      const [permissions] = await q(index, `SELECT IS_ROLEMEMBER(N'db_owner') AS is_owner,
HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'CREATE TABLE') AS can_create,
HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'ALTER ANY SECURITY POLICY') AS can_alter_policy`);
      for (const key of ['is_owner', 'can_create', 'can_alter_policy']) {
        assert.ok(permissions[key] === 0 || permissions[key] === false, `${key} allowed or unknown`);
      }
      assert.equal((await q(index, 'SELECT id FROM dbo.sites')).length, 0, 'unscoped reads must be empty');
      await q(index, "EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=?, @read_only=1", [ownCompany]);
      assert.deepEqual((await q(index, 'SELECT id FROM dbo.sites')).map(r => r.id), [ownSite]);
      assert.deepEqual((await q(index, 'SELECT id FROM dbo.employees')).map(r => r.id), [ownEmp]);
      assert.equal((await q(index, 'SELECT token_hash FROM dbo.sessions WHERE token_hash=?', [sessionHash])).length, index === 2 ? 1 : 0);
      assert.equal((await q(index, 'SELECT id FROM dbo.sites WHERE id=?', [otherSite])).length, 0);
      assert.equal((await q(index, 'SELECT id FROM dbo.employees WHERE id=?', [otherEmp])).length, 0);
      assert.equal((await q(index, 'SELECT permitted FROM dbo.inattend_tenant_scope_authorized(?)', [ownTenant])).length, 1);
      assert.equal((await q(index, 'SELECT permitted FROM dbo.inattend_tenant_scope_authorized(?)', [otherTenant])).length, 0);
      await rejected(() => q(index, 'INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)', [randomUUID(), otherCompany, 'X', 'X', 'UTC', 'Active', now]), [33504]);
      await rejected(() => q(index, 'INSERT INTO sessions(token_hash,user_id,company_id,expires_at) VALUES(?,?,?,?)', ['c'.repeat(64), userB, otherCompany, '2099-01-01T00:00:00.000Z']), [33504]);
      assert.equal((await q(index, 'UPDATE sites SET name=? WHERE id=?; SELECT @@ROWCOUNT AS affected', ['X', otherSite]))[0].affected, 0);
      await rejected(() => q(index, 'UPDATE sites SET company_id=? WHERE id=?', [otherCompany, ownSite]), [33504]);
      await rejected(() => q(index, 'DELETE FROM dbo.sites WHERE id=?', [ownSite]), [229]);
      await rejected(() => q(index, 'SELECT * FROM dbo.inattend_company_principal_grants'), [229]);
      await rejected(() => q(index, "EXEC sys.sp_set_session_context @key=N'inattend.company_id', @value=?", [otherCompany]), [15664]);
      const scopedUser = randomUUID();
      scopedUsers.set(ownCompany,scopedUser);
      await q(index, 'INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)', [scopedUser, ownCompany, `p0_scoped_${index}`, 'Scoped fixture', 'fixture-only', 'employee']);
      let nextCounter = await counter();
      assert.equal(Number(nextCounter.user_count), Number(lastCounter.user_count) + 1);
      assert.equal(Number(nextCounter.active_system_admin_count), Number(lastCounter.active_system_admin_count));
      await q(index, 'INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)', [randomUUID(), scopedUser, ownCompany, 'system_admin', now, 'fixture']);
      nextCounter = await counter();
      assert.equal(Number(nextCounter.active_system_admin_count), Number(lastCounter.active_system_admin_count) + 1);
      await q(index, "UPDATE users SET status='Inactive' WHERE id=?", [scopedUser]);
      nextCounter = await counter();
      assert.equal(Number(nextCounter.active_system_admin_count), Number(lastCounter.active_system_admin_count));
      await q(index, "UPDATE users SET status='Active' WHERE id=?", [scopedUser]);
      nextCounter = await counter();
      assert.equal(Number(nextCounter.active_system_admin_count), Number(lastCounter.active_system_admin_count) + 1);
      lastCounter = nextCounter;
    }
    const permissionEvidence=await verifyP0Permissions({q,intent,companyA,companyB});
    await verifyP0CompanyRoot({q,counter,companyA,companyB});
    const scopeGuard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID() NOT IN (${intent.loginSids.runtime},${intent.loginSids.bootstrap}) THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
    const execute=async(tx,sql,args=[])=>{const request=new driver.Request(tx);args.forEach((value,n)=>request.input(`p${n}`,value));return (await request.query(`${scopeGuard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
    const tenantResolutionTransaction=createScopedTransaction({provider:'mssql',driver,execute,
      resolveCompanyConnection:identity=>identity.company_id,
      mssqlPoolFor:async(_config,company)=>pools[company===companyA?1:2]});
    const scopedTransaction=requireTrustedTenantForTransactions(tenantResolutionTransaction,true);
    const scopedDb={provider:'mssql',trustedTenantRouting:true,configuredCompanyIds:()=>[companyA,companyB],scopedTransaction,
      resolveTrustedCompanyTenant:identity=>tenantResolutionTransaction(identity,q=>resolveTrustedTenant(q,'mssql'))};
    await assert.rejects(scopedTransaction({company_id:companyA,companies:[companyA]},async()=>{}),/Verified tenant identity/);
    await assert.rejects(scopedTransaction({company_id:companyA,companies:[companyA],tenant_id:tenantB},async()=>{}),/not authorized/);
    for (const [operation,args] of [
      ['login',['p0_b']], ['session',[sessionHash,now]], ['logout',[sessionHash]],
      ['reset',[resetHash]], ['device',[deviceHash]], ['recoveryUsername',['p0_b']], ['recoveryEmail',['b@example.invalid']], ['roleCompanies',[userB]],
    ]) {
      const found=await discover(scopedDb,operation,args);
      assert.equal(found.length,1,`${operation} should resolve once through scoped principals`);
      assert.equal(found[0].company_id,companyB);
    }
    const discoveryPerformance=await measureP0Discovery(scopedDb);
    scopedDb.query=async()=>{throw new Error('Unexpected shared query in fixture HTTP flow')};
    scopedDb.bootstrapQuery=async()=>{throw new Error('Unexpected bootstrap query in fixture HTTP flow')};
    const server=createApp(scopedDb).listen(0,'127.0.0.1');
    try{
      await new Promise(resolve=>server.once('listening',resolve));
      const base=`http://127.0.0.1:${server.address().port}`;
      assert.equal(Number((await q(0,"SELECT COUNT(*) AS n FROM alert_channels WHERE kind='smtp' AND status='Active'"))[0].n),0,'fixture has no SMTP delivery channels');
      const login=await fetch(`${base}/api/login`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({username:'p0_b',password:syntheticPassword})});
      assert.equal(login.status,200,'scoped HTTP login');
      const cookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);
      const session=await fetch(`${base}/api/session/bootstrap`,{headers:{cookie}});
      assert.equal(session.status,200,'scoped HTTP session bootstrap');
      const recovery=await fetch(`${base}/api/forgot-password`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({identifier:'b@example.invalid'})});
      assert.equal(recovery.status,200,'scoped HTTP password recovery');
      assert.equal(Number((await q(2,'SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id=? AND company_id=? AND used_at IS NULL',[userB,companyB]))[0].n),1,'recovery generated a scoped reset record');
    }finally{await new Promise(resolve=>server.close(resolve))}
    const coverage=await collectMssqlRlsCoverage((sql,args)=>q(0,sql,args));
    assert.ok(['sites','sessions','companies'].every(name=>coverage.verifiedTables.includes(name)));
    for(const statement of buildRuntimeTableGrants(intent.names.runtime,coverage))if(/^(REVOKE|GRANT)\b/.test(statement))await q(0,statement);
    assert.deepEqual((await q(1,'SELECT id FROM dbo.companies')).map(row=>row.id),[companyA]);
    assert.equal((await q(1,'SELECT id FROM dbo.companies WHERE id=?',[companyB])).length,0);
    for(const table of ['inattend_bootstrap_counters','inattend_bootstrap_admin_state','inattend_tenants','module_flag_cutover_checkpoints','module_flag_cutover_events','setup_lock'])
      await rejected(()=>q(1,`SELECT * FROM dbo.[${table}]`),[229]);
    await q(1,'SELECT id FROM dbo.sites');
    await q(1,'SELECT token_hash FROM dbo.sessions');
    const generatedRls=await verifyP0GeneratedRls({q,intent,companyA,companyB,userA:scopedUsers.get(companyA),userB:scopedUsers.get(companyB),employeeB:empB,siteB,scopedDb,syntheticPassword});
    return { unscopedReadsEmpty: true, crossCompanyReadsHidden: true, crossTenantChecksDenied: true,
      crossCompanyWritesBlocked: true, runtimeDeleteDenied: true, ddlDenied: true, registryReadDenied: true, scopeSpoofDenied: true,
      filteredDiscoveryIncompatibilityConfirmed: true, scopedCounterChangesVerified: true, crossCompanySessionsHidden: true,
      mismatchedSessionRejected: true, scopedAuthenticationAndRecoveryDiscovery: true, scopedHttpLoginSessionRecovery: true,
      ...permissionEvidence, companyRootReadAndUpdateScoped:true, narrowedGrantsHideUnscopedTables:true, generatedRls, discoveryPerformance };
  } finally { for (const pool of pools.reverse()) await pool.close(); }
}
