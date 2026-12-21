// Dedicated synthetic-only exercise. The P0 harness owns creation and guarded teardown.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP} from '../server/mssql-single-org-legacy-cleanup.js';
import {RUN_SCOPED_LEGACY_CLEANUP_PROCS} from './generate-mssql-grants.mjs';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {seedAccessFixture} from './lib/mssql-single-org-access-fixture.mjs';
import {exerciseV116RealRows} from './lib/mssql-v116-real-rows.mjs';
import {exerciseOrgAdminPrincipal} from './lib/mssql-org-admin-principal-exercise.mjs';
import {exerciseOrgLoginRotation} from './lib/mssql-org-login-rotation-exercise.mjs';
import {withOrgStatusSigner} from './lib/mssql-org-status-signer-fixture.mjs';
import {exerciseOrgOperatorSetup} from './lib/mssql-org-operator-setup-exercise.mjs';
import {exerciseAuditImmutability} from './lib/mssql-audit-immutability-exercise.mjs';
import {exerciseLegacyGrantRemediation} from './lib/mssql-legacy-grant-remediation-exercise.mjs';
import {exerciseCompanyMappingRead} from './lib/mssql-company-mapping-read-exercise.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified server and owned fixture directory required.');
const directory=resolve(scratch), names=newFixtureNames(), intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async fixture=>{
 await migrateP0Fixture({...fixture,driver:mssql});
 const pool=key=>new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names[key],password:fixture.passwords[key],options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
 const admin=await pool('migration'), runtime=await pool('runtime');
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${fixture.observed.databaseId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${fixture.intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const execute=async(connection,sql,args=[])=>{const req=connection.request();args.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
 const q=(sql,args)=>execute(admin,sql,args);
 try{
  const data=await seedAccessFixture(q,names), company=data.companies[0], other=data.companies[1], missing=randomUUID();
  const auditImmutability=await exerciseAuditImmutability({q,execute,runtime,fixture,data});
  const orgOperatorSetup=await exerciseOrgOperatorSetup({fixture,directory,q,data});
  const {orgAdminPrincipal,orgLoginRotation}=await withOrgStatusSigner({fixture,directory,q,work:async signer=>({
   orgAdminPrincipal:await exerciseOrgAdminPrincipal({q,execute,runtime,fixture,data}),
   orgLoginRotation:await exerciseOrgLoginRotation({fixture,directory,q,execute,runtime,data,signer})
  })});
  const rows=await q("SELECT p.name,m.execute_as_principal_id,c.pvt_key_encryption_type,(SELECT COUNT(*) FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=p.object_id AND cp.thumbprint=c.thumbprint) signatures FROM sys.procedures p JOIN sys.sql_modules m ON m.object_id=p.object_id CROSS JOIN sys.certificates c WHERE c.name=N'inattend_scoped_cleanup_cert' AND p.name LIKE N'inattend_scoped_%' AND EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=p.object_id AND cp.thumbprint=c.thumbprint)");
  assert.equal(rows.length,24);assert.deepEqual(rows.map(x=>x.name).sort(),[...RUN_SCOPED_LEGACY_CLEANUP_PROCS].sort());
  for(const row of rows){assert.equal(row.execute_as_principal_id,null);assert.equal(row.pvt_key_encryption_type,'NA');assert.equal(row.signatures,1)}
  const signer=await q("SELECT p.type,(SELECT COUNT(*) FROM sys.database_role_members WHERE member_principal_id=p.principal_id) roles,(SELECT COUNT(*) FROM sys.database_permissions d WHERE d.grantee_principal_id=p.principal_id AND d.state IN ('G','W') AND NOT(d.class=1 AND d.minor_id=0 AND ((d.permission_name IN ('SELECT','DELETE') AND OBJECT_NAME(d.major_id) IN ('device_credentials','user_mfa','alert_deliveries','alert_rules','alert_channels','asset_events','leave_holidays','company_assets','leave_types','import_mapping_profiles','external_code_mappings','integration_connections','site_time_zones','sites','org_masters','reporting_lines','payroll_export_templates','pt_state_slabs','salary_components','salary_templates','company_ip_allowlist','shift_masters','company_announcements')) OR (d.permission_name='SELECT' AND OBJECT_NAME(d.major_id)='inattend_company_tenants')))) extra FROM sys.database_principals p WHERE p.name='inattend_scoped_cleanup_signer'");
  assert.equal(signer.length,1);assert.equal(signer[0].type,'C');assert.equal(signer[0].roles,0);assert.equal(signer[0].extra,0);
  for(const proc of RUN_SCOPED_LEGACY_CLEANUP_PROCS){
   const before=await execute(runtime,`SELECT HAS_PERMS_BY_NAME('dbo.${proc}','OBJECT','EXECUTE') allowed`);
   assert.equal(before[0].allowed,0,`unexpected pre-existing runtime grant: ${proc}`);
   await q(`GRANT EXECUTE ON dbo.[${proc}] TO [${names.runtime}]`);
  }
  const publicGrants=await q("SELECT COUNT(*) n FROM sys.database_permissions d JOIN sys.database_principals p ON p.principal_id=d.grantee_principal_id JOIN sys.objects o ON o.object_id=d.major_id JOIN sys.crypt_properties cp ON cp.major_id=o.object_id AND cp.class=1 JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE p.name='public' AND d.permission_name='EXECUTE' AND d.state IN ('G','W') AND c.name='inattend_scoped_cleanup_cert'");
  assert.equal(Number(publicGrants[0].n),0);
  for(const proc of SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP){const p=await execute(runtime,`SELECT HAS_PERMS_BY_NAME('dbo.${proc}','OBJECT','EXECUTE') allowed`);assert.equal(p[0].allowed,0,proc)}
  const args=(proc,c,tenant=data.tenant)=>proc.endsWith('external_code_mapping')||proc.endsWith('integration_connection')?[missing,tenant,c]:[missing,c];
  const call=(proc,a)=>execute(runtime,`EXEC dbo.[${proc}] ${a.map(()=>'?').join(',')}`,a);
  for(const proc of RUN_SCOPED_LEGACY_CLEANUP_PROCS)await assert.rejects(call(proc,args(proc,company)),/Verified company/i,`missing context: ${proc}`);
  await execute(runtime,"EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=?,@read_only=1",[company]);
  for(const proc of RUN_SCOPED_LEGACY_CLEANUP_PROCS)await assert.rejects(call(proc,args(proc,other)),/Verified company/i,`wrong company: ${proc}`);
  const failures=[];
  for(const proc of RUN_SCOPED_LEGACY_CLEANUP_PROCS){try{const r=await call(proc,args(proc,company));assert.equal(Number(r[0]?.deleted_count),0,proc)}catch(error){failures.push({procedure:proc,error:error.message})}}
  for(const proc of ['inattend_scoped_delete_external_code_mapping','inattend_scoped_delete_integration_connection'])await assert.rejects(call(proc,args(proc,company,randomUUID())),/Verified company and tenant scope required/i,`wrong tenant: ${proc}`);
  const holidayA=randomUUID(),holidayB=randomUUID();
  await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)',[holidayA,company,'2030-01-01','Fixture A']);
  await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)',[holidayB,other,'2030-01-01','Fixture B']);
  const foreign=await call('inattend_scoped_delete_leave_holiday',[holidayB,company]);assert.equal(Number(foreign[0].deleted_count),0);
  const deleted=await call('inattend_scoped_delete_leave_holiday',[holidayA,company]);assert.equal(Number(deleted[0].deleted_count),1);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM leave_holidays WHERE id=?',[holidayB]))[0].n),1);
  const realRows=await exerciseV116RealRows({q,execute,runtime,data});
  assert.equal(realRows.length,23);
  const sharedMapping=randomUUID(),sharedConnection=randomUUID();
  await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,updated_at) VALUES(?,?,NULL,?,?,?,?,?)',[sharedMapping,data.tenant,'fixture','employee',sharedMapping,sharedMapping,data.now]);
  await q('INSERT INTO integration_connections(id,tenant_id,company_id,name,external_source,created_at,updated_at) VALUES(?,?,NULL,?,?,?,?)',[sharedConnection,data.tenant,`shared-${sharedConnection}`,'fixture',data.now,data.now]);
  const sharedTx=new mssql.Transaction(runtime);await sharedTx.begin();
  try{
   for(const [proc,id] of [['inattend_scoped_delete_external_code_mapping',sharedMapping],['inattend_scoped_delete_integration_connection',sharedConnection]]){
    const deletedShared=await execute(sharedTx,`EXEC dbo.[${proc}] ?,?,?`,[id,data.tenant,company]);
    assert.equal(Number(deletedShared[0]?.deleted_count),1,`${proc} tenant-wide row`);
   }
  }finally{await sharedTx.rollback()}
  assert.equal(Number((await q('SELECT COUNT(*) n FROM external_code_mappings WHERE id=?',[sharedMapping]))[0].n),1);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM integration_connections WHERE id=?',[sharedConnection]))[0].n),1);
  const permissions=await execute(runtime,"SELECT HAS_PERMS_BY_NAME('dbo.leave_holidays','OBJECT','DELETE') del, IS_ROLEMEMBER('db_owner') owner_role, HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') ddl");
  assert.deepEqual([permissions[0].del,permissions[0].owner_role,permissions[0].ddl],[0,0,0]);
  const legacyRemediation=await exerciseLegacyGrantRemediation({fixture,q,execute,runtime});
  const companyMappingRead=await exerciseCompanyMappingRead({q,execute,fixture,data});
  return {auditImmutability,orgOperatorSetup,orgAdminPrincipal,orgLoginRotation,legacyRemediation,companyMappingRead,procedures:24,signatures:24,publicExecuteGrants:0,runtimeGrantsAbsentBeforeFixture:true,missingScopeRejected:24,wrongCompanyRejected:24,wrongTenantRejected:2,authorizedEmptySuccess:24-failures.length,authorizedFailures:failures,holidayCrossCompanyPreserved:true,holidaySameCompanyDeleted:true,realRowRollbackAndIsolation:realRows,tenantWideRowsDeletableByCompanyPrincipal:2,tenantWideRollbackVerified:true,legacyGrantsAbsent:true,runtimeDeleteAndDdlDenied:true};
 }finally{await runtime.close();await admin.close()}
}});
await unlink(intentPath);
console.log(JSON.stringify(result,null,2));
if(result.result.authorizedFailures.length)process.exitCode=1;
