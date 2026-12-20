import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discoverySql } from '../server/bootstrap-discovery.js';
import { tier1AuthDiscoveryMigration } from '../server/modules/attendance/tier1AuthDiscoveryMigration.js';

const PROCS = [
  'inattend_invalidate_password_resets',
  'inattend_delete_user_mfa',
  'inattend_discover_reset',
  'inattend_discover_device',
  'inattend_discover_recovery_username',
  'inattend_discover_recovery_email',
];

test('migration 0090 completes Tier 1 zero-DELETE procs and remaining pre-auth discovery procs with REVOKE FROM public', () => {
  assert.equal(tier1AuthDiscoveryMigration.version, 90);
  const mssqlSql = readFileSync(new URL('../migrations/mssql/0090_tier1_delete_and_remaining_discovery.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  const pgSql = readFileSync(new URL('../migrations/postgres/0090_tier1_delete_and_remaining_discovery.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const name of PROCS) {
    assert.match(mssqlSql, new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${name}\\b`));
    assert.match(mssqlSql, new RegExp(`REVOKE EXECUTE ON OBJECT::dbo\\.${name} FROM public;`));
    assert.match(pgSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\b`));
    assert.match(pgSql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC;`));
  }
  assert.doesNotMatch(mssqlSql, /\bGRANT\s+EXECUTE\b/i);
  assert.doesNotMatch(pgSql, /\bGRANT\s+EXECUTE\b/i);
});

test('bootstrap discovery routes reset, device, recoveryUsername, and recoveryEmail through 0090 procs on mssql', () => {
  assert.equal(discoverySql('reset', 'mssql'), 'EXEC dbo.inattend_discover_reset ?');
  assert.equal(discoverySql('device', 'mssql'), 'EXEC dbo.inattend_discover_device ?');
  assert.equal(discoverySql('recoveryUsername', 'mssql'), 'EXEC dbo.inattend_discover_recovery_username ?');
  assert.equal(discoverySql('recoveryEmail', 'mssql'), 'EXEC dbo.inattend_discover_recovery_email ?');
  assert.match(discoverySql('reset', 'sqlite'), /^SELECT id, company_id, user_id FROM password_reset_tokens/);
  assert.match(discoverySql('device', 'sqlite'), /^SELECT device_id,company_id FROM device_credentials/);
});
