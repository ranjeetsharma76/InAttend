import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flagMaintLockProcMigration, preflightFlagMaintLockProc, EXPECTED_FLAG_MAINT_PROC_SHA256 } from '../server/modules/attendance/flagMaintLockProcMigration.js';
import { lockNetworkFlagTables } from '../server/modules/flags/networkFlagBackfill.js';

test('lockNetworkFlagTables uses signed proc 0101 on MSSQL and fails closed on wrong count', async () => {
  const calls = [];
  await lockNetworkFlagTables(async (sql, args) => { calls.push({ sql, args }); return [{ locked_tables: 6 }]; }, 'mssql', { checkpoints: false });
  assert.deepEqual(calls[0], { sql: 'EXEC dbo.inattend_lock_flag_tables ?', args: [0] });
  await lockNetworkFlagTables(async (sql, args) => { calls.push({ sql, args }); return [{ locked_tables: 8 }]; }, 'mssql', { checkpoints: true });
  assert.deepEqual(calls[1], { sql: 'EXEC dbo.inattend_lock_flag_tables ?', args: [1] });
  await assert.rejects(() => lockNetworkFlagTables(async () => [{ locked_tables: 5 }], 'mssql', { checkpoints: false }), /unexpected table count/i);
  await assert.rejects(() => lockNetworkFlagTables(async () => [], 'mssql', { checkpoints: true }), /unexpected table count/i);
  const pgCalls = [];
  await lockNetworkFlagTables(async sql => { pgCalls.push(sql); }, 'postgres', { checkpoints: true });
  assert.match(pgCalls[0], /^LOCK TABLE public\.companies,/);
});

test('preflightFlagMaintLockProc blocks partial, altered, unsigned, and non-procedure states', async () => {
  const fresh = { bad_obj: 0, proc_exists: 0, cert_exists: 0, signer_exists: 0, pvt_type: null, sig_cnt: 0 };
  await preflightFlagMaintLockProc(async () => [fresh]);
  await preflightFlagMaintLockProc(async () => [{ ...fresh, proc_exists: 1, cert_exists: 1, signer_exists: 1, pvt_type: 'NA', sig_cnt: 1, def_sha256: EXPECTED_FLAG_MAINT_PROC_SHA256 }]);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, proc_exists: 1, cert_exists: 1, signer_exists: 1, pvt_type: 'NA', sig_cnt: 1, def_sha256: '0'.repeat(64) }]), /SHA-256 mismatch/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, proc_exists: 1, cert_exists: 1, signer_exists: 1, pvt_type: 'NA', sig_cnt: 1, def_sha256: null }]), /SHA-256 mismatch/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => []), /unavailable or ambiguous/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, bad_obj: 1 }]), /non-procedure/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, proc_exists: 1 }]), /refusing to sign unknown procedure/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, cert_exists: 1 }]), /without procedure/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, signer_exists: 1 }]), /orphan/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, proc_exists: 1, cert_exists: 1, pvt_type: 'MK', sig_cnt: 1 }]), /private key/);
  await assert.rejects(() => preflightFlagMaintLockProc(async () => [{ ...fresh, proc_exists: 1, cert_exists: 1, pvt_type: 'NA', sig_cnt: 0 }]), /SPVC signature/);
});

test('migration 0101 is paired, replay-safe, least-privilege, and keeps public DENYs intact', () => {
  assert.equal(flagMaintLockProcMigration.version, 101);
  assert.equal(flagMaintLockProcMigration.name, 'flag_maint_lock_proc');
  const mssql = readFileSync(new URL('../migrations/mssql/0101_flag_maint_lock_proc.sql', import.meta.url), 'utf8');
  const pg = readFileSync(new URL('../migrations/postgres/0101_flag_maint_lock_proc.sql', import.meta.url), 'utf8');
  assert.match(mssql, /IF OBJECT_ID\(N'dbo\.inattend_lock_flag_tables', N'P'\) IS NULL/);
  assert.match(mssql, /IF @@TRANCOUNT = 0/);
  assert.match(mssql, /THROW 51011/);
  assert.match(mssql, /THROW 51012/);
  assert.match(mssql, /TABLOCKX, HOLDLOCK/);
  assert.match(mssql, /ADD SIGNATURE TO OBJECT::dbo\.inattend_lock_flag_tables BY CERTIFICATE inattend_flag_maint_cert/);
  assert.match(mssql, /ALTER CERTIFICATE inattend_flag_maint_cert REMOVE PRIVATE KEY/);
  assert.match(mssql, /REVOKE CONNECT FROM inattend_flag_maint_signer/);
  assert.match(mssql, /REVOKE EXECUTE ON OBJECT::dbo\.inattend_lock_flag_tables FROM public/);
  assert.doesNotMatch(mssql, /\bGRANT\s+(INSERT|UPDATE|DELETE|ALTER|CONTROL)\b/i);
  assert.doesNotMatch(mssql, /\bEXECUTE\s+AS\s+OWNER\b/i);
  assert.match(pg, /no-op/i);
});
