// Seed only marker-verified disposable databases. No application database is accepted.
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import {hashPassword} from '../../server/security.js';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {migrateP0Fixture} from './mssql-p0-migrate.mjs';
import {provisionFixtureDiscovery} from './mssql-company-fixture-discovery.mjs';

export const fixturePassword='Company-Fixture-Pass#42';
export const config=(fixture,key)=>({server:'127.0.0.1',database:fixture.intent.names.database,user:fixture.intent.names[key],password:fixture.passwords[key],options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}});

export async function prepareCompanyAppFixture(fixture,label,tenantId=randomUUID()) {
  const health=await migrateP0Fixture({...fixture,driver:mssql});
  const {intent,observed}=fixture, companyId=randomUUID(),employeeId=randomUUID(),userId=randomUUID();
  const pool=await new mssql.ConnectionPool(config(fixture,'migration')).connect();
  const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
  const q=async(sql,args=[])=>{const req=pool.request();args.forEach((x,i)=>req.input(`p${i}`,x));return (await req.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
  try{
    const now=new Date().toISOString();
    await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[companyId,`Fixture ${label}`,now]);
    await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[employeeId,companyId,label,`Person ${label}`,`${label}@example.invalid`,'Active',now]);
    await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[userId,companyId,`company_${label.toLowerCase()}`,`User ${label}`,hashPassword(fixturePassword),'employee']);
    await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[userId,companyId,employeeId]);
    await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),userId,companyId,'hr_admin',now,'fixture']);
    await q(`EXECUTE AS USER=N'dbo'; INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(?,N'Fixture',N'Active',?); INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,N'fixture',?); INSERT dbo.inattend_company_principal_grants(principal_name,company_id) VALUES(?,?),(?,?); REVERT;`,[tenantId,now,companyId,tenantId,now,intent.names.runtime,companyId,intent.names.bootstrap,companyId]);
    await q('CREATE TABLE dbo.inattend_database_identity(company_id varchar(36) NOT NULL PRIMARY KEY)');
    await q('INSERT dbo.inattend_database_identity(company_id) VALUES(?)',[companyId]);
    const tables=['inattend_database_identity','companies','users','sessions','employee_accounts','employees','role_assignments','user_mfa','company_ip_allowlist','company_security_policies','tenant_module_flags','company_settings','employments','employee_assignments','sites','org_masters'];
    for(const table of tables)await q(`GRANT SELECT ON dbo.[${table}] TO [${intent.names.runtime}]`);
    for(const table of ['sessions','audit_events'])await q(`GRANT INSERT ON dbo.[${table}] TO [${intent.names.runtime}]`);
    await q(`GRANT UPDATE ON dbo.sessions TO [${intent.names.runtime}]`);
    for(const name of ['inattend_company_scope_authorized','inattend_tenant_scope_authorized','inattend_resolved_tenant'])await q(`GRANT SELECT ON dbo.[${name}] TO [${intent.names.runtime}]`);
    await q(`GRANT SELECT ON dbo.inattend_database_identity TO [${intent.names.bootstrap}]`);
    for(const table of ['users','sessions','role_assignments'])await q(`GRANT VIEW DEFINITION ON dbo.[${table}] TO [${intent.names.bootstrap}]`);
    await provisionFixtureDiscovery(q,intent.names.bootstrap);
    for(const name of ['inattend_company_scope_authorized','inattend_tenant_scope_authorized','inattend_resolved_tenant'])await q(`GRANT SELECT ON dbo.[${name}] TO [${intent.names.bootstrap}]`);
    for(const proc of ['inattend_revoke_session','inattend_revoke_user_sessions'])await q(`GRANT EXECUTE ON dbo.[${proc}] TO [${intent.names.runtime}]`);
    const policies=await q('SELECT COUNT(*) AS n FROM sys.security_policies');
    if(Number(policies[0].n)!==0)throw new Error('Disposable app fixture unexpectedly has RLS policies.');
    return {companyId,tenantId,employeeId,userId,label,health};
  }finally{await pool.close()}
}

// Synthetic lifecycle operations only; does not provide production provisioning.
export async function setFixtureMembership(fixture,company,homeUser,operation) {
  const {intent,observed}=fixture,pool=await new mssql.ConnectionPool(config(fixture,'migration')).connect();
  try{
    const req=pool.request().input('company',company.companyId).input('user',homeUser.userId).input('id',randomUUID()).input('now',new Date().toISOString()).input('hash',hashPassword(randomUUID()));
    const statements={create:"INSERT dbo.users(id,company_id,username,display_name,password_hash,role,status) VALUES(@user,@company,'fixture_shadow_a','Shadow',@hash,'employee','Inactive'); INSERT dbo.role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(@id,@user,@company,'hr_admin',@now,'fixture');",activate:"UPDATE dbo.users SET status='Active' WHERE id=@user AND company_id=@company;",disable:"UPDATE dbo.users SET status='Inactive' WHERE id=@user AND company_id=@company;",revoke:'DELETE FROM dbo.role_assignments WHERE user_id=@user AND company_id=@company;',
      grantBootstrapColumn:`GRANT SELECT (username) ON dbo.users TO [${intent.names.bootstrap}];`,revokeBootstrapColumn:`REVOKE SELECT (username) ON dbo.users FROM [${intent.names.bootstrap}];`};
    if(!Object.hasOwn(statements,operation))throw new Error('Invalid fixture membership operation.');
    await req.query(`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;
      ${statements[operation]}`);
  }finally{await pool.close()}
}
