import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rbacTier5RevokeMigration } from '../server/modules/attendance/rbacTier5RevokeMigration.js';

const PROCS = [
  'inattend_revoke_role_assignment',
  'inattend_revoke_user_role_grant',
  'inattend_delete_alert_deliveries',
  'inattend_delete_asset_events',
];

test('migration 0091 stages RBAC and Tier 5 zero-DELETE procs with REVOKE FROM public', () => {
  assert.equal(rbacTier5RevokeMigration.version, 91);
  const mssqlSql = readFileSync(new URL('../migrations/mssql/0091_rbac_and_tier5_revoke_procs.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  const pgSql = readFileSync(new URL('../migrations/postgres/0091_rbac_and_tier5_revoke_procs.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const name of PROCS) {
    assert.match(mssqlSql, new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${name}\\b`));
    assert.match(mssqlSql, new RegExp(`REVOKE EXECUTE ON OBJECT::dbo\\.${name} FROM public;`));
    assert.match(pgSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\b`));
    assert.match(pgSql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC;`));
  }
  assert.doesNotMatch(mssqlSql, /\bGRANT\s+EXECUTE\b/i);
  assert.doesNotMatch(pgSql, /\bGRANT\s+EXECUTE\b/i);
});
