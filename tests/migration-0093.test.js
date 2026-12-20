import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sessionRevokeVariantsMigration } from '../server/modules/attendance/sessionRevokeVariantsMigration.js';

test('migration 0093 stages session revoke variants with REVOKE FROM public and zero auto-grants', () => {
  assert.equal(sessionRevokeVariantsMigration.version, 93);
  const mssqlSql = readFileSync(new URL('../migrations/mssql/0093_session_revoke_variants.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  const pgSql = readFileSync(new URL('../migrations/postgres/0093_session_revoke_variants.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const name of ['inattend_revoke_session_by_id', 'inattend_revoke_other_sessions']) {
    assert.match(mssqlSql, new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${name}\\b`));
    assert.match(mssqlSql, new RegExp(`REVOKE EXECUTE ON OBJECT::dbo\\.${name} FROM public;`));
    assert.match(pgSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\b`));
    assert.match(pgSql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC;`));
  }
  assert.doesNotMatch(mssqlSql, /\bGRANT\s+EXECUTE\b/i);
  assert.doesNotMatch(pgSql, /\bGRANT\s+EXECUTE\b/i);
});
