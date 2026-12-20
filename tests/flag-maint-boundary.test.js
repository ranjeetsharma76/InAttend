import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLAG_MAINT_V2_PROCS,
  DENIED_LEGACY_0102_WRITE_PROCS,
  EXPECTED_FLAG_MAINT_V2_PROC_SHA256,
  preflightFlagMaintBoundary,
} from '../server/modules/attendance/flagMaintBoundaryMigration.js';

test('0103 boundary exports all 3 SHA-256 hashes and 3 denied legacy 0102 write procs', () => {
  assert.equal(FLAG_MAINT_V2_PROCS.length, 3);
  assert.equal(DENIED_LEGACY_0102_WRITE_PROCS.length, 3);
  for (const name of FLAG_MAINT_V2_PROCS) {
    assert.match(EXPECTED_FLAG_MAINT_V2_PROC_SHA256[name], /^[0-9a-f]{64}$/);
  }
});

test('0103 preflight fails closed on pre-existing proc without cert, orphan signer, bad key, or SHA mismatch', async () => {
  await assert.rejects(
    preflightFlagMaintBoundary(async sql => sql.includes('CERT_ID')
      ? [{ cert_exists: 0, signer_exists: 0, pvt_type: null }]
      : [{ name: 'inattend_fm_v2_backfill_copy', type: 'P ', sig_cnt: 0, def_sha256: '0'.repeat(64) }]),
    /refusing to sign unknown code/,
  );
  await assert.rejects(
    preflightFlagMaintBoundary(async () => [{ cert_exists: 0, signer_exists: 1, pvt_type: null }]),
    /orphan/,
  );
  await assert.rejects(
    preflightFlagMaintBoundary(async sql => sql.includes('CERT_ID')
      ? [{ cert_exists: 1, signer_exists: 1, pvt_type: 'MK' }]
      : FLAG_MAINT_V2_PROCS.map(name => ({ name, type: 'P ', sig_cnt: 1, def_sha256: EXPECTED_FLAG_MAINT_V2_PROC_SHA256[name] }))),
    /private key is not removed/,
  );
  await assert.rejects(
    preflightFlagMaintBoundary(async sql => sql.includes('CERT_ID')
      ? [{ cert_exists: 1, signer_exists: 1, pvt_type: 'NA' }]
      : FLAG_MAINT_V2_PROCS.map(name => ({ name, type: 'P ', sig_cnt: 1, def_sha256: 'f'.repeat(64) }))),
    /SHA-256 mismatch/,
  );
});
