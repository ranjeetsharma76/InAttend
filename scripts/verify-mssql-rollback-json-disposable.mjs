import assert from 'node:assert/strict';
import { unlink } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import mssql from 'mssql';
import { newFixtureNames } from './lib/mssql-p0-harness.mjs';
import { createLocalP0Adapter } from './lib/mssql-p0-local-adapter.mjs';
import { runP0Attempt } from './lib/mssql-p0-attempt.mjs';
import { migrateP0Fixture } from './lib/mssql-p0-migrate.mjs';
import { runLocalP0Sqlcmd } from './lib/mssql-p0-sqlcmd.mjs';
import { EXPECTED_FLAG_MAINT_V5_PROC_SHA256 } from '../server/modules/attendance/flagMaintRollbackV5Migration.js';
import { verifyRollbackAdversarial } from './lib/mssql-rollback-adversarial.mjs'; import {verifyV6Candidate,verifyV6Race} from './lib/mssql-rollback-v6-fixture.mjs';
const [server, scratch] = process.argv.slice(2);
if (!server || !scratch) throw new Error('Verified local server and owned scratch directory required.');
const directory = resolve(scratch), names = newFixtureNames();
const intentPath = join(directory, `${names.database}.intent.json`);
const adapter = createLocalP0Adapter({ scratch: { directory, sentinel: join(directory, 'sentinel.txt') } });
const result = await runP0Attempt({ names, server, intentPath, minFreeBytes: 192 * 1024 * 1024, adapter,
  exercise: async ({ intent, observed, passwords }) => {
    await migrateP0Fixture({ intent, observed, passwords, driver: mssql });
    const pool = new mssql.ConnectionPool({ server: '127.0.0.1', database: names.database,
      user: names.migration, password: passwords.migration, options: { encrypt: true, trustServerCertificate: true }, pool: { min: 0, max: 1 } });
    const operator = new mssql.ConnectionPool({ server: '127.0.0.1', database: names.database,
      user: names.bootstrap, password: passwords.bootstrap, options: { encrypt: true, trustServerCertificate: true }, pool: { min: 0, max: 3 } });
    const guard = `IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
    const operatorGuard = guard.replace(intent.loginSids.migration, intent.loginSids.bootstrap);
    try {
      await pool.connect();
      const run = async sql => (await pool.request().query(`${guard}\n${sql}`)).recordset;
      const [duplicates] = await run(`SELECT COUNT(*) AS key_count FROM OPENJSON(N'{"id":"first","id":"second"}') WHERE [key]=N'id'`);
      const [projected] = await run(`SELECT id FROM OPENJSON(N'[{"id":"first","id":"second"}]') WITH (id NVARCHAR(128) '$.id')`);
      const [longValue] = await run(`SELECT id FROM OPENJSON(N'[{"id":"${'x'.repeat(129)}"}]') WITH (id NVARCHAR(128) '$.id')`);
      assert.equal(duplicates.key_count, 2);
      const snapshotGuard = readFileSync(new URL('../server/modules/flags/mssqlFlagSnapshotGuard.sql', import.meta.url), 'utf8');
      const row = { id: 'flag', tenant_id: 'company', company_id: null, module_key: 'MOD', is_entitled: 1,
        is_enabled: 0, mode_code: null, effective_from: null, disabled_reason: null, row_version: 1,
        updated_by: null, updated_at: '2026-01-01T00:00:00.123456Z' };
      const valid = JSON.stringify({ format: 'lossless-flag-strings-v1', rows: [row] });
      const membership = JSON.stringify([{ company_id: 'company', tenant_id: 'tenant' }]);
      const check = async (legacy, staged = valid, members = membership) => {
        const request = pool.request().input('legacy', mssql.NVarChar(mssql.MAX), legacy)
          .input('staged', mssql.NVarChar(mssql.MAX), staged).input('members', mssql.NVarChar(mssql.MAX), members);
        await request.query(`${guard}\nDECLARE @legacy_json NVARCHAR(MAX)=@legacy, @staged_json NVARCHAR(MAX)=@staged, @membership_json NVARCHAR(MAX)=@members;\n${snapshotGuard}`);
      };
      await check(valid);
      await check(JSON.stringify({ format: 'lossless-flag-strings-v1', rows: [] }), valid, '[]');
      await check(JSON.stringify({ format: 'lossless-flag-strings-v1', rows: [{ ...row, mode_code: 'é ', effective_from: '2026-01-01', disabled_reason: '', updated_by: 'operator' }] }));
      const invalid = [
        ['duplicate envelope key', valid.replace('"rows":', '"format":"unexpected","rows":')],
        ['duplicate row key', valid.replace('"id":"flag"', '"id":"flag","id":"other"')],
        ['truncated id', valid.replace('"id":"flag"', `"id":"${'x'.repeat(129)}"`)],
        ['missing field', JSON.stringify({ format: 'lossless-flag-strings-v1', rows: [{ ...row, mode_code: undefined }] })],
        ['wrong type', JSON.stringify({ format: 'lossless-flag-strings-v1', rows: [{ ...row, is_enabled: false }] })],
        ['unknown field', JSON.stringify({ format: 'lossless-flag-strings-v1', rows: [{ ...row, extra: 'x' }] })],
        ['malformed json', '{'],
      ];
      for (const [, legacy] of invalid) await assert.rejects(check(legacy));
      await assert.rejects(check(valid, valid, '[{"company_id":"company","company_id":"other","tenant_id":"tenant"}]'));
      const fixtureGuard = `IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
      const sql = `USE [${names.database}]; ${fixtureGuard}
SET NOCOUNT ON;
GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v4_execute_rollback TO [${names.migration}];
GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v5_execute_rollback TO [${names.migration}];
DECLARE @denied INT = 0, @v5denied INT = 0;
EXECUTE AS USER = N'${names.migration}';
BEGIN TRY
  EXEC dbo.inattend_fm_v4_execute_rollback N'33333333-3333-4333-8333-333333333333',N'11111111-1111-4111-8111-111111111111',N'probe';
END TRY
BEGIN CATCH
  SET @denied = ERROR_NUMBER();
END CATCH;
BEGIN TRY
  EXEC dbo.inattend_fm_v5_execute_rollback N'33333333-3333-4333-8333-333333333333',N'11111111-1111-4111-8111-111111111111',N'probe';
END TRY
BEGIN CATCH
  SET @v5denied = ERROR_NUMBER();
END CATCH;
REVERT;
SELECT 'RESTRICTED_DENY_ERROR='+CONVERT(varchar(10),@denied);
SELECT 'STAGED_DENY_ERROR='+CONVERT(varchar(10),@v5denied);
BEGIN TRANSACTION;
INSERT dbo.companies(id,name,created_at) VALUES(N'synthetic-c',N'Synthetic',N'2026-01-01T00:00:00Z');
INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'synthetic-t',N'Synthetic',N'Active',N'2026-01-01T00:00:00Z');
INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'synthetic-c',N'synthetic-t',N'synthetic',N'2026-01-01T00:00:00Z');
INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
VALUES(N'11111111-1111-4111-8111-111111111111',N'synthetic',N'test',N'{"format":"lossless-flag-strings-v1","format":"unexpected","rows":[]}',N'{"format":"lossless-flag-strings-v1","rows":[]}',N'[{"company_id":"synthetic-c","tenant_id":"synthetic-t"}]',N'2026-01-01T00:00:00Z');
INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at)
VALUES(N'22222222-2222-4222-8222-222222222222',N'11111111-1111-4111-8111-111111111111',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z');
EXEC dbo.inattend_fm_v4_execute_rollback N'33333333-3333-4333-8333-333333333333',N'11111111-1111-4111-8111-111111111111',N'synthetic probe';
SELECT 'ROLLBACK_EVENT_COUNT='+CONVERT(varchar(10),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE event_type=N'ROLLBACK';
ROLLBACK TRANSACTION;`;
      const actual = await runLocalP0Sqlcmd(sql);
      assert.ok(actual.includes('RESTRICTED_DENY_ERROR=229'), 'Migration 0106 must deny restricted direct procedure execution.');
      assert.ok(actual.includes('STAGED_DENY_ERROR=229'), 'Migration 0107 must keep the staged replacement inaccessible.');
      const [health] = await run(`SELECT LOWER(CONVERT(NVARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback'))),2)) AS hash,
        (SELECT COUNT(*) FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint
         WHERE p.class=1 AND p.crypt_type=N'SPVC' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback') AND c.name=N'inattend_flag_maint_v5_cert') AS signatures,
        (SELECT COUNT(*) FROM sys.database_principals p JOIN sys.certificates c ON p.sid=c.sid
         WHERE p.name=N'inattend_flag_maint_v5_signer' AND p.type=N'C' AND c.name=N'inattend_flag_maint_v5_cert' AND c.pvt_key_encryption_type=N'NA') AS signer_binding`);
      assert.equal(health.hash, EXPECTED_FLAG_MAINT_V5_PROC_SHA256);
      assert.equal(health.signatures, 1);
      assert.equal(health.signer_binding, 1);
      const seed = `USE [${names.database}]; ${fixtureGuard}
SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON;
SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;
-- Fixture-only: the staged procedure is DENIED by default; allow this isolated test identity.
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v5_execute_rollback FROM [${names.migration}];
REVOKE EXECUTE ON OBJECT::dbo.inattend_fm_v5_execute_rollback FROM public;
GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v5_execute_rollback TO [${names.bootstrap}];
INSERT dbo.companies(id,name,created_at) VALUES(N'synthetic-c',N'Synthetic',N'2026-01-01T00:00:00Z');
INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'synthetic-t',N'Synthetic',N'Active',N'2026-01-01T00:00:00Z');
INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'synthetic-c',N'synthetic-t',N'synthetic',N'2026-01-01T00:00:00Z');
INSERT dbo.tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at)
VALUES(N'synthetic-flag',N'synthetic-c',NULL,N'SYNTHETIC',1,1,NULL,NULL,NULL,1,NULL,N'2026-01-01T00:00:00.123456Z');
INSERT dbo.tenant_module_flags_v2(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at)
VALUES(N'synthetic-flag',N'synthetic-t',NULL,N'SYNTHETIC',1,1,NULL,NULL,NULL,1,NULL,N'2026-01-01T00:00:00.123456Z');
BEGIN TRANSACTION;
EXEC dbo.inattend_fm_v2_record_checkpoint N'44444444-4444-4444-8444-444444444444',N'synthetic probe';
COMMIT TRANSACTION;
INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
SELECT N'11111111-1111-4111-8111-111111111111',N'synthetic',N'test',REPLACE(legacy_json,N'"rows":',N'"format":"unexpected","rows":'),staged_json,membership_json,N'2026-01-01T00:00:00Z'
FROM dbo.module_flag_cutover_checkpoints WHERE id=N'44444444-4444-4444-8444-444444444444';
INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
SELECT N'77777777-7777-4777-8777-777777777777',N'synthetic',N'test',REPLACE(legacy_json,N'"id":"synthetic-flag"',N'"id":"synthetic-flag","id":"other"'),staged_json,membership_json,N'2026-01-01T00:00:00Z'
FROM dbo.module_flag_cutover_checkpoints WHERE id=N'44444444-4444-4444-8444-444444444444';
INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
SELECT N'88888888-8888-4888-8888-888888888888',N'synthetic',N'test',REPLACE(legacy_json,N'"id":"synthetic-flag"',N'"id":"${'x'.repeat(129)}"'),staged_json,membership_json,N'2026-01-01T00:00:00Z'
FROM dbo.module_flag_cutover_checkpoints WHERE id=N'44444444-4444-4444-8444-444444444444';
INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
SELECT N'99999999-9999-4999-8999-999999999999',N'synthetic',N'test',N'{',staged_json,membership_json,N'2026-01-01T00:00:00Z'
FROM dbo.module_flag_cutover_checkpoints WHERE id=N'44444444-4444-4444-8444-444444444444';
INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at) VALUES
(N'22222222-2222-4222-8222-222222222222',N'11111111-1111-4111-8111-111111111111',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z'),
(N'55555555-5555-4555-8555-555555555555',N'44444444-4444-4444-8444-444444444444',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z'),
(N'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',N'77777777-7777-4777-8777-777777777777',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z'),
(N'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',N'88888888-8888-4888-8888-888888888888',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z'),
(N'cccccccc-cccc-4ccc-8ccc-cccccccccccc',N'99999999-9999-4999-8999-999999999999',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z');
UPDATE dbo.tenant_module_flags_v2 SET is_enabled=0,row_version=2,updated_at=N'2026-01-02T00:00:00.123456Z' WHERE id=N'synthetic-flag';`;
      const seedRun = spawnSync('sqlcmd', ['-S','lpc:(local)','-E','-d','master','-b','-l','5','-y','0','-w','65535'],
        { input: `${seed}\nGO\n`, encoding: 'utf8', windowsHide: true });
      if (seedRun.status !== 0) {
        const code = `${seedRun.stdout}\n${seedRun.stderr}`.match(/Msg\s+\d+/)?.[0] || 'unknown SQL error';
        throw new Error(`Synthetic fixture setup failed (${code}).`);
      }
      await operator.connect();
      const [privileges] = (await operator.request().query(`${operatorGuard}
        SELECT IS_ROLEMEMBER(N'db_owner') AS is_owner,
          HAS_PERMS_BY_NAME(N'dbo.inattend_company_tenants',N'OBJECT',N'SELECT') AS registry_select,
          HAS_PERMS_BY_NAME(N'dbo.tenant_module_flags',N'OBJECT',N'DELETE') AS can_delete,
          HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') AS can_create,
          HAS_PERMS_BY_NAME(N'dbo.inattend_fm_v5_execute_rollback',N'OBJECT',N'EXECUTE') AS can_execute`)).recordset;
      assert.equal(privileges.is_owner, 0);
      assert.equal(privileges.registry_select, 0);
      assert.equal(privileges.can_delete, 0);
      assert.equal(privileges.can_create, 0);
      assert.equal(privileges.can_execute, 1);
      await assert.rejects(operator.request().query(`${operatorGuard}\nSELECT * FROM dbo.inattend_company_tenants`), error => error.number === 229);
      const attempt = async (checkpoint, { commit = false, event = '66666666-6666-4666-8666-666666666666', reason = 'synthetic probe' } = {}) => {
        const tx = new mssql.Transaction(operator);
        await tx.begin();
        try {
          const request = new mssql.Request(tx).input('checkpoint', mssql.NVarChar(64), checkpoint).input('event', mssql.NVarChar(64), event).input('reason', mssql.NVarChar(500), reason);
          const rows = (await request.query(`${operatorGuard}\nEXEC dbo.inattend_fm_v5_execute_rollback @event, @checkpoint, @reason`)).recordset;
          if (commit) await tx.commit(); else await tx.rollback();
          return rows;
        } catch (error) { try { await tx.rollback(); } catch {} throw error; }
      };
      await assert.rejects(attempt('11111111-1111-4111-8111-111111111111'), error => error.number === 51101);
      await assert.rejects(attempt('77777777-7777-4777-8777-777777777777'), error => error.number === 51103);
      await assert.rejects(attempt('88888888-8888-4888-8888-888888888888'), error => error.number === 51103);
      await assert.rejects(attempt('99999999-9999-4999-8999-999999999999'), error => error.number === 51100);
      const accepted = await attempt('44444444-4444-4444-8444-444444444444');
      assert.equal(accepted[0].flags_restored, 1);
      const change = sql => runLocalP0Sqlcmd(`USE [${names.database}]; ${fixtureGuard}\nSET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET ARITHABORT ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;\n${sql}`); const outside = () => operator.request().query(`${operatorGuard}\nEXEC dbo.inattend_fm_v5_execute_rollback N'66666666-6666-4666-8666-666666666666',N'44444444-4444-4444-8444-444444444444',N'test'`); const adversarial = await verifyRollbackAdversarial({ check, valid, row, membership, change, attempt, outside });
      const candidate=await verifyV6Candidate({run,change,operator,operatorGuard,operatorName:names.bootstrap}); await change("UPDATE dbo.tenant_module_flags SET is_enabled=0 WHERE id=N'synthetic-flag';");
      await assert.rejects(attempt('44444444-4444-4444-8444-444444444444'), error => error.number === 51058);
      await change("UPDATE dbo.tenant_module_flags SET is_enabled=1 WHERE id=N'synthetic-flag';");
      await change("INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'synthetic-t2',N'Synthetic 2',N'Active',N'2026-01-01T00:00:00Z'); UPDATE dbo.inattend_company_tenants SET tenant_id=N'synthetic-t2' WHERE company_id=N'synthetic-c';");
      await assert.rejects(attempt('44444444-4444-4444-8444-444444444444'), error => error.number === 51058);
      const observedState = await change("SET NOCOUNT ON; SELECT 'ROLLBACK_WRITES='+CONVERT(varchar(10),(SELECT COUNT(*) FROM dbo.module_flag_cutover_events WHERE event_type=N'ROLLBACK'));");
      assert.ok(observedState.includes('ROLLBACK_WRITES=0'));
      await change("UPDATE dbo.inattend_company_tenants SET tenant_id=N'synthetic-t' WHERE company_id=N'synthetic-c';");
      const race = await Promise.allSettled([1, 2].map(() => attempt('44444444-4444-4444-8444-444444444444', { commit: true, event: randomUUID() })));
      assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
      const failed = race.find(r => r.status === 'rejected');
      assert.equal(failed?.reason?.number, 51056);
      const raceState = await change(`SET NOCOUNT ON;
        SELECT 'RACE_EVENTS='+CONVERT(varchar(10),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE event_type=N'ROLLBACK' AND actor_id=N'${names.bootstrap}';
        SELECT 'RACE_RESTORED='+CONVERT(varchar(10),COUNT(*)) FROM dbo.tenant_module_flags WHERE id=N'synthetic-flag' AND is_enabled=0 AND row_version=2;`);
      assert.ok(raceState.includes('RACE_EVENTS=1') && raceState.includes('RACE_RESTORED=1')); const candidateRace=await verifyV6Race({change,operator,operatorGuard});
      return { adversarial, candidate, candidateRace, duplicateKeysVisible: duplicates.key_count, projectedDuplicateValue: projected.id,
        originalLength: 129, projectedLength: longValue.id.length,
        duplicateFormatAcceptedByDbo: actual.includes('ROLLBACK_EVENT_COUNT=1'), restrictedProcedureDenied: true,
        candidateGuardValidAccepted: true, candidateGuardInvalidRejected: invalid.length + 1,
        replacementHashVerified: true, replacementSignatureAndSignerVerified: true,
        replacementDeniedByDefault: true, fixtureOnlyDenyRevoked: true,
        replacementRejectedDuplicate: true, replacementRejectedDuplicateRowKey: true, replacementRejectedOversizedId: true,
        replacementRejectedMalformedJson: true, replacementRestoredValidFlag: true,
        staleLegacyRejected: true, equalCountMembershipReplacementRejected: true, rejectedCommittedRollbackEvents: 0,
        restrictedOperatorPrivilegesVerified: true, liveRaceWinnerCount: 1, liveRaceLoserError: 51056,
        checkpointProducerCompatibilityVerified: true, snapshotShapeVariantsAccepted: 3 };
    } finally { await operator.close(); await pool.close(); }
  },
});
await unlink(intentPath);
console.log(JSON.stringify(result));
