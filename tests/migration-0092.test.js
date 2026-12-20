import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signedRlsSafeZdelMigration } from '../server/modules/attendance/signedRlsSafeZdelMigration.js';

const SIGNED_PROCS = [
  'inattend_revoke_device_credential',
  'inattend_invalidate_password_resets',
  'inattend_delete_user_mfa',
  'inattend_revoke_role_assignment',
  'inattend_revoke_user_role_grant',
  'inattend_delete_alert_deliveries',
  'inattend_delete_asset_events',
];

test('migration 0092 converts all 7 RLS zero-DELETE procs to certificate-signed EXECUTE AS CALLER', () => {
  assert.equal(signedRlsSafeZdelMigration.version, 92);
  const sql = readFileSync(new URL('../migrations/mssql/0092_signed_rls_safe_zdel_procs.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  assert.match(sql, /CREATE CERTIFICATE inattend_zdel_cert/);
  assert.match(sql, /ALTER CERTIFICATE inattend_zdel_cert REMOVE PRIVATE KEY/);
  assert.doesNotMatch(sql, /EXECUTE AS OWNER/i);
  assert.match(sql, /pvt_key_encryption_type = N'NA'/);
  for (const name of SIGNED_PROCS) {
    assert.match(sql, new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${name}\\b`));
    assert.match(sql, new RegExp(`REVOKE EXECUTE ON OBJECT::dbo\\.${name} FROM public;`));
    assert.match(sql, new RegExp(`ADD SIGNATURE TO OBJECT::dbo\\.${name} BY CERTIFICATE inattend_zdel_cert WITH PASSWORD`));
  }
});
