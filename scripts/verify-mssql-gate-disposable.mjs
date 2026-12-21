// Local synthetic fixture only. Provisioning and cleanup use the P0 guards.
import assert from 'node:assert/strict';
import { unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import mssql from 'mssql';
import { newFixtureNames } from './lib/mssql-p0-harness.mjs';
import { createLocalP0Adapter } from './lib/mssql-p0-local-adapter.mjs';
import { runP0Attempt } from './lib/mssql-p0-attempt.mjs';
import { migrateP0Fixture } from './lib/mssql-p0-migrate.mjs';
import { runP0TenantAdversarial } from './lib/mssql-p0-tenant-adversarial.mjs';
import { collectGoLiveSnapshot, evaluateGoLiveGate, DENIED_PUBLIC_TABLES, SIGNED_RUNTIME_PROCS } from './mssql-go-live-gate.mjs';
import { PREAUTH_DISCOVERY_TABLES } from './generate-mssql-rls-policy.mjs';
import {inspectFlagV6Signer} from './lib/mssql-flag-v6-health.mjs';
import {inspectFlagV7Signer} from './lib/mssql-flag-v7-health.mjs';
import {inspectMssqlEffectivePermissions} from './lib/mssql-effective-permissions.mjs';
import {inspectMssqlBindingFoundation} from './lib/mssql-binding-foundation.mjs';
import {inspectFlagV8Signer} from './lib/mssql-flag-v8-health.mjs';
import {inspectFlagV9Signer} from './lib/mssql-flag-v9-health.mjs';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';
import { translateSqlForProvider } from '../server/db-dialect.js';

const [server, scratchArg] = process.argv.slice(2);
if (!server || !scratchArg) throw new Error('Provide the verified local instance name and owned scratch directory.');
const directory = resolve(scratchArg);
const names = newFixtureNames();
const intentPath = join(directory, `${names.database}.intent.json`);
const adapter = createLocalP0Adapter({ scratch: { directory, sentinel: join(directory, 'sentinel.txt') } });

const result = await runP0Attempt({
  names, server, intentPath, minFreeBytes: 192 * 1024 * 1024, adapter,
  exercise: async ({ intent, observed, passwords }) => {
    const health = await migrateP0Fixture({ intent, observed, passwords, driver: mssql });
    const pool = new mssql.ConnectionPool({ server: '127.0.0.1', database: names.database,
      user: names.migration, password: passwords.migration,
      options: { encrypt: true, trustServerCertificate: true }, pool: { min: 0, max: 1 } });
    const guard = `IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
    const serverAdmin=async sql=>{
      try{return await runLocalP0Sqlcmd(`USE [${names.database}]; IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID(N'${names.migration}')<>${intent.loginSids.migration} OR SUSER_SID(N'${names.runtime}')<>${intent.loginSids.runtime} OR SUSER_SID(N'${names.bootstrap}')<>${intent.loginSids.bootstrap} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1; USE [master]; ${sql}`)}
      catch(error){throw new Error(`Fixture server-permission operation failed (${sql.startsWith('GRANT VIEW')?'grant metadata':sql.startsWith('REVOKE VIEW')?'revoke metadata':sql.startsWith('GRANT IMPERSONATE')?'grant impersonation':'revoke impersonation'}).`,{cause:error})}
    };
    let serverMetadataGranted=false;
    try {
      await serverAdmin(`GRANT VIEW ANY DEFINITION TO [${names.migration}]`);serverMetadataGranted=true;
      await pool.connect();
      const q = async (sql, values = []) => {
        const request = pool.request();
        values.forEach((value, index) => request.input(`p${index}`, value));
        return (await request.query(`${guard}\n${translateSqlForProvider('mssql', sql)}`)).recordset || [];
      };
      const snap = await collectGoLiveSnapshot(q, { runtimePrincipal: names.runtime });
      assert.equal(snap.maxVersion, 112);
      assert.equal(snap.runtimePrincipalFound, true);
      assert.equal(snap.deniedPublicTables.length, DENIED_PUBLIC_TABLES.length);
      assert.equal(snap.healthyTriggers, 5);
      assert.equal(snap.sessionSignerSafe, true);
      assert.equal(snap.flagMaintV6SignerSafe, true, 'v108 signer, signatures and public restrictions');
      assert.equal(snap.flagCutoverV7SignerSafe, true, 'v109 signer, signatures and public restrictions');
      assert.equal(snap.flagOperatorV8SignerSafe, true, 'v110 signer, signatures and public restrictions');
      assert.equal(snap.flagCutoverV9SignerSafe, true, 'v111 signer, signature and public restrictions');
      await q('GRANT DELETE ON OBJECT::dbo.companies TO inattend_flag_cutover_v9_signer');
      try{assert.equal(await inspectFlagV9Signer(q),false,'v9 extra grant must fail closed')}
      finally{await q('REVOKE DELETE ON OBJECT::dbo.companies FROM inattend_flag_cutover_v9_signer')}
      await q('GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_operator_v8_signer');
      try{assert.equal(await inspectFlagV8Signer(q),false,'v8 extra signer grant must fail closed')}
      finally{await q('REVOKE SELECT ON OBJECT::dbo.companies FROM inattend_flag_operator_v8_signer')}
      assert.equal(snap.bindingFoundationSafe,true,'scope functions and one-company principal key must be verified');
      await q('ALTER INDEX ALL ON dbo.inattend_company_principal_grants DISABLE');
      try{assert.equal(await inspectMssqlBindingFoundation(q),false,'disabled principal key must fail closed');}
      finally{await q('ALTER INDEX ALL ON dbo.inattend_company_principal_grants REBUILD')}
      const [scopeFunction]=await q("SELECT OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_company_scope_authorized')) AS body");
      assert.equal(typeof scopeFunction?.body,'string');
      await q('DROP FUNCTION dbo.inattend_company_scope_authorized');
      try{
        await q('EXEC sys.sp_executesql ?', [scopeFunction.body.replace(/\r?\n/g,'\r\n')]);
        assert.equal(await inspectMssqlBindingFoundation(q),true,'approved CRLF function definition must pass');
        await q('DROP FUNCTION dbo.inattend_company_scope_authorized');
        await q("EXEC(N'CREATE FUNCTION dbo.inattend_company_scope_authorized(@company_id NVARCHAR(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS permitted WHERE @company_id IS NOT NULL')");
        assert.equal(await inspectMssqlBindingFoundation(q),false,'altered scope function must fail closed');
      }finally{await q('DROP FUNCTION dbo.inattend_company_scope_authorized');await q('EXEC sys.sp_executesql ?', [scopeFunction.body])}
      assert.equal(await inspectMssqlBindingFoundation(q),true);
      await q('GRANT DELETE ON OBJECT::dbo.companies TO inattend_flag_cutover_v7_signer');
      try{assert.equal(await inspectFlagV7Signer(q),false,'v7 extra signer privilege must fail');}
      finally{await q('REVOKE DELETE ON OBJECT::dbo.companies FROM inattend_flag_cutover_v7_signer')}
      await q('REVOKE ALTER ON OBJECT::dbo.tenant_module_flags FROM inattend_flag_cutover_v7_signer');
      try{assert.equal(await inspectFlagV7Signer(q),false,'v7 missing signer privilege must fail');}
      finally{await q('GRANT ALTER ON OBJECT::dbo.tenant_module_flags TO inattend_flag_cutover_v7_signer')}
      await q('GRANT ALTER ON OBJECT::dbo.tenant_module_flags TO inattend_flag_cutover_v7_signer WITH GRANT OPTION');
      try{assert.equal(await inspectFlagV7Signer(q),false,'v7 grant option must fail closed');}
      finally{await q('REVOKE ALTER ON OBJECT::dbo.tenant_module_flags FROM inattend_flag_cutover_v7_signer CASCADE');await q('GRANT ALTER ON OBJECT::dbo.tenant_module_flags TO inattend_flag_cutover_v7_signer')}
      await q("CREATE CERTIFICATE p0_extra_cert ENCRYPTION BY PASSWORD='P0-only-Test-Extra-Cert-42!' WITH SUBJECT='P0 extra signature'");
      try{
        for(const name of ['inattend_fm_v7_execute_cutover','inattend_fm_v7_record_checkpoint','inattend_fm_v2_record_checkpoint']){
          await q(`ADD SIGNATURE TO OBJECT::dbo.${name} BY CERTIFICATE p0_extra_cert WITH PASSWORD='P0-only-Test-Extra-Cert-42!'`);
          try{assert.equal(await inspectFlagV7Signer(q),false,`${name}: additional signer must fail closed`);}
          finally{await q(`DROP SIGNATURE FROM OBJECT::dbo.${name} BY CERTIFICATE p0_extra_cert`)}
        }
        for(const name of ['inattend_fm_v6_execute_rollback','inattend_fm_v6_operator_rollback']){
          await q(`ADD SIGNATURE TO OBJECT::dbo.${name} BY CERTIFICATE p0_extra_cert WITH PASSWORD='P0-only-Test-Extra-Cert-42!'`);
          try{assert.equal(await inspectFlagV6Signer(q),false,`${name}: additional signer must fail closed`);}
          finally{await q(`DROP SIGNATURE FROM OBJECT::dbo.${name} BY CERTIFICATE p0_extra_cert`)}
        }
        for(const name of ['inattend_fm_v8_record_checkpoint','inattend_fm_v8_execute_cutover','inattend_fm_v8_operator_rollback']){
          await q(`ADD SIGNATURE TO OBJECT::dbo.${name} BY CERTIFICATE p0_extra_cert WITH PASSWORD='P0-only-Test-Extra-Cert-42!'`);
          try{assert.equal(await inspectFlagV8Signer(q),false,`${name}: additional signer must fail closed`)}
          finally{await q(`DROP SIGNATURE FROM OBJECT::dbo.${name} BY CERTIFICATE p0_extra_cert`)}
        }
        await q("ADD SIGNATURE TO OBJECT::dbo.inattend_fm_v9_execute_cutover BY CERTIFICATE p0_extra_cert WITH PASSWORD='P0-only-Test-Extra-Cert-42!'");
        try{assert.equal(await inspectFlagV9Signer(q),false,'v9 extra signature must fail closed')}
        finally{await q('DROP SIGNATURE FROM OBJECT::dbo.inattend_fm_v9_execute_cutover BY CERTIFICATE p0_extra_cert')}
      }finally{await q('DROP CERTIFICATE p0_extra_cert')}
      await q('GRANT ALTER ON SCHEMA::dbo TO public');
      try{assert.equal(await inspectFlagV7Signer(q),false,'public schema ALTER must fail closed');assert.equal(await inspectFlagV6Signer(q),false,'v6 public schema ALTER must fail closed');}
      finally{await q('REVOKE ALTER ON SCHEMA::dbo FROM public')}
      await q('GRANT SELECT ON OBJECT::dbo.companies TO public');
      try{assert.equal(await inspectFlagV7Signer(q),false,'public object SELECT must fail closed');assert.equal(await inspectFlagV6Signer(q),false,'v6 public object SELECT must fail closed');}
      finally{await q('REVOKE SELECT ON OBJECT::dbo.companies FROM public')}
      assert.equal(await inspectFlagV7Signer(q),true);
      await q('GRANT DELETE ON OBJECT::dbo.companies TO inattend_flag_maint_v6_signer');
      try{assert.equal(await inspectFlagV6Signer(q),false,'extra signer grant must be rejected');}
      finally{await q('REVOKE DELETE ON OBJECT::dbo.companies FROM inattend_flag_maint_v6_signer')}
      await q('REVOKE SELECT ON OBJECT::dbo.companies FROM inattend_flag_maint_v6_signer');
      try{assert.equal(await inspectFlagV6Signer(q),false,'missing required grant must be rejected');}
      finally{await q('GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_maint_v6_signer')}
      await q('GRANT EXECUTE ON SCHEMA::dbo TO public');
      try{assert.equal(await inspectFlagV6Signer(q),false,'public schema execute must be rejected');}
      finally{await q('REVOKE EXECUTE ON SCHEMA::dbo FROM public')}
      assert.equal(await inspectFlagV6Signer(q),true);
      assert.equal(snap.signedProcs.length, SIGNED_RUNTIME_PROCS.length);
      assert.deepEqual(snap.filteredPreauthTables, []);
      const gate = evaluateGoLiveGate(snap, { runtimePrincipal: names.runtime });
      assert.ok(gate.blockers.some(c => c.id === 'rls.preauth_read_filters'));
      assert.ok(snap.scopeCoverage.tableCount > 100);
      assert.ok(snap.scopeCoverage.problems.some(problem => problem.startsWith('sessions:')));
      assert.ok(gate.blockers.some(c => c.id === 'rls.scoped_table_coverage'));
      const missing = await collectGoLiveSnapshot(q, { runtimePrincipal: `${names.runtime}_missing` });
      assert.equal(missing.runtimePrincipalFound, false);
      assert.ok(evaluateGoLiveGate(missing, { runtimePrincipal: `${names.runtime}_missing` }).blockers.some(c => c.id === 'runtime.principal_exists'));
      await q(`CREATE ROLE p0_gate_role; ALTER ROLE p0_gate_role ADD MEMBER [${names.runtime}]; GRANT DELETE ON OBJECT::dbo.sites TO p0_gate_role`);
      const inherited = await collectGoLiveSnapshot(q, { runtimePrincipal: names.runtime });
      assert.ok(inherited.runtimeEffectiveDeleteGrants > 0);
      assert.ok(evaluateGoLiveGate(inherited, { runtimePrincipal: names.runtime }).blockers.some(c => c.id === 'runtime.no_effective_delete'));
      await q('REVOKE DELETE ON OBJECT::dbo.sites FROM p0_gate_role');
      const runtimePool=new mssql.ConnectionPool({server:'127.0.0.1',database:names.database,user:names.runtime,password:passwords.runtime,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}});
      try{
        await runtimePool.connect();
        const runtimeGuard=guard.replace(intent.loginSids.migration,intent.loginSids.runtime);
        const runtimeQ=async(sql,values=[])=>{const req=runtimePool.request();values.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(`${runtimeGuard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
        await q('GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v9_execute_cutover TO p0_gate_role');
        try{const report=await inspectMssqlEffectivePermissions(q,runtimeQ,names.runtime);assert.ok(report.problems.some(p=>p.includes('flag_v9_cutover_execute')),'inherited cutover EXECUTE must be rejected');}
        finally{await q('REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v9_execute_cutover FROM p0_gate_role')}
        const revokedReport=await inspectMssqlEffectivePermissions(q,runtimeQ,names.runtime);
        assert.ok(!revokedReport.problems.some(p=>p.includes('flag_v9_cutover_execute')),'revoked cutover EXECUTE must no longer be inherited');
        await q(`GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v8_record_checkpoint TO [${names.runtime}]`);
        try{const report=await inspectMssqlEffectivePermissions(q,runtimeQ,names.runtime);assert.ok(report.problems.some(p=>p.includes('flag_v8_checkpoint_execute')),'direct checkpoint EXECUTE must be rejected');}
        finally{await q(`REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v8_record_checkpoint FROM [${names.runtime}]`)}
        await q(`GRANT IMPERSONATE ON USER::[${names.bootstrap}] TO p0_gate_role`);
        try{const report=await inspectMssqlEffectivePermissions(q,runtimeQ,names.runtime);assert.ok(report.problems.some(p=>p.includes('Database-user impersonation')),'inherited user impersonation must be rejected');}
        finally{await q(`REVOKE IMPERSONATE ON USER::[${names.bootstrap}] FROM p0_gate_role`)}
        await serverAdmin(`GRANT IMPERSONATE ON LOGIN::[${names.bootstrap}] TO [${names.runtime}]`);
        try{const report=await inspectMssqlEffectivePermissions(q,runtimeQ,names.runtime);assert.ok(report.problems.some(p=>p.includes('Server-login impersonation')),'specific login impersonation must be rejected');}
        finally{await serverAdmin(`REVOKE IMPERSONATE ON LOGIN::[${names.bootstrap}] FROM [${names.runtime}]`)}
      }finally{await runtimePool.close()}
      const predicates = [...PREAUTH_DISCOVERY_TABLES].map(table =>
        `ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${table}]`).join(', ');
      await q(`CREATE SECURITY POLICY dbo.p0_filter_probe ${predicates} WITH (STATE = OFF, SCHEMABINDING = ON)`);
      const adversarial = await runP0TenantAdversarial({ intent, observed, passwords, driver: mssql });
      const filtered = await collectGoLiveSnapshot(q, { runtimePrincipal: names.runtime });
      assert.deepEqual(new Set(filtered.filteredPreauthTables), PREAUTH_DISCOVERY_TABLES);
      assert.ok(evaluateGoLiveGate(filtered, { runtimePrincipal: names.runtime }).checks.find(c => c.id === 'rls.preauth_read_filters')?.pass);
      const generatedGate=evaluateGoLiveGate(filtered, { runtimePrincipal: names.runtime });
      assert.ok(generatedGate.checks.find(c=>c.id==='rls.scoped_table_coverage')?.pass);
      assert.ok(generatedGate.blockers.some(c=>c.id==='runtime.effective_permissions'));
      return { ...health, denies: snap.deniedPublicTables.length, triggers: snap.healthyTriggers,
        signedProcedures: snap.signedProcs.length, missingReadFilters: PREAUTH_DISCOVERY_TABLES.size,
        scopedTablesAssessed: snap.scopeCoverage.tableCount, incompleteTables: snap.scopeCoverage.problems.length,
        missingPrincipalBlocked: true, inheritedDeleteBlocked: true, incompleteRlsBlocked: true, filterMetadataDetected: true,
        v7ExtraSignaturesBlocked:3,v6ExtraSignaturesBlocked:2,v9ExtraSignatureBlocked:true,v9ExtraGrantBlocked:true,v9InheritedExecuteBlockedAndRevoked:true,v7GrantOptionBlocked:true,v7PublicEscalationBlocked:true,v7RuntimeExecuteBlocked:true,bindingKeyTamperBlocked:true,bindingFunctionTamperBlocked:true,inheritedUserImpersonationBlocked:true,specificLoginImpersonationBlocked:true,
        adversarial };
    } finally { await pool.close();if(serverMetadataGranted)await serverAdmin(`REVOKE VIEW ANY DEFINITION FROM [${names.migration}]`); }
  },
});
// Preserve the receipt if the attempt or cleanup fails; remove only our unique
// receipt after the harness has independently verified database/file cleanup.
await unlink(intentPath);
console.log(JSON.stringify(result));
