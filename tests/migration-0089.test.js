import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { discoverySql } from '../server/bootstrap-discovery.js';
import { preauthReconcileMigration } from '../server/modules/attendance/preauthReconcileMigration.js';

test('migration 0089 stages pre-auth discovery, readiness audit, and device revoke procs with REVOKE FROM public', () => {
  assert.equal(preauthReconcileMigration.version, 89);
  const sql = readFileSync(new URL('../migrations/mssql/0089_preauth_reconcile_and_device_revoke.sql', import.meta.url), 'utf8');
  const noComments = sql.replace(/--.*$/gm, '');
  for (const name of [
    'inattend_discover_login',
    'inattend_discover_session',
    'inattend_discover_logout',
    'inattend_discover_role_companies',
    'inattend_revoke_device_credential',
    'inattend_audit_tenant_readiness',
  ]) {
    assert.match(noComments, new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${name}\\b`));
    assert.match(noComments, new RegExp(`REVOKE EXECUTE ON OBJECT::dbo\\.${name} FROM public;`));
  }
  assert.doesNotMatch(noComments, /\bGRANT\s+EXECUTE\b/i);
  assert.match(noComments, /sessions[\s\S]*company_id/);
});

test('bootstrap discovery routes login, session, logout, and roleCompanies through 0089 procs on mssql', () => {
  assert.equal(discoverySql('login', 'mssql'), 'EXEC dbo.inattend_discover_login ?');
  assert.equal(discoverySql('session', 'mssql'), 'EXEC dbo.inattend_discover_session ?, ?');
  assert.equal(discoverySql('logout', 'mssql'), 'EXEC dbo.inattend_discover_logout ?');
  assert.equal(discoverySql('roleCompanies', 'mssql'), 'EXEC dbo.inattend_discover_role_companies ?');
  assert.match(discoverySql('login', 'sqlite'), /^SELECT id,company_id FROM users/);
});
