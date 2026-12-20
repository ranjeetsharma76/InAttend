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
    try {
      await pool.connect();
      const q = async (sql, values = []) => {
        const request = pool.request();
        values.forEach((value, index) => request.input(`p${index}`, value));
        return (await request.query(`${guard}\n${translateSqlForProvider('mssql', sql)}`)).recordset || [];
      };
      const snap = await collectGoLiveSnapshot(q, { runtimePrincipal: names.runtime });
      assert.equal(snap.maxVersion, 108);
      assert.equal(snap.runtimePrincipalFound, true);
      assert.equal(snap.deniedPublicTables.length, DENIED_PUBLIC_TABLES.length);
      assert.equal(snap.healthyTriggers, 5);
      assert.equal(snap.sessionSignerSafe, true);
      assert.equal(snap.flagMaintV6SignerSafe, true, 'v108 signer, signatures and public restrictions');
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
        adversarial };
    } finally { await pool.close(); }
  },
});
// Preserve the receipt if the attempt or cleanup fails; remove only our unique
// receipt after the harness has independently verified database/file cleanup.
await unlink(intentPath);
console.log(JSON.stringify(result));
