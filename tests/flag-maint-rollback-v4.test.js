import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLAG_MAINT_V4_ROLLBACK_PROC,
  DENIED_LEGACY_0104_ROLLBACK_PROC,
  EXPECTED_FLAG_MAINT_V4_PROC_SHA256,
  preflightFlagMaintRollbackV4,
} from '../server/modules/attendance/flagMaintRollbackV4Migration.js';

test('0105 exact rollback exports SHA-256 hash and denied legacy 0104 proc', () => {
  assert.equal(FLAG_MAINT_V4_ROLLBACK_PROC, 'inattend_fm_v4_execute_rollback');
  assert.equal(DENIED_LEGACY_0104_ROLLBACK_PROC, 'inattend_fm_v3_execute_rollback');
  assert.match(EXPECTED_FLAG_MAINT_V4_PROC_SHA256, /^[0-9a-f]{64}$/);
});

test('0105 preflight fails closed on pre-existing proc, orphan signer, bad key, missing sig, or SHA mismatch', async () => {
  const base = { bad_obj: 0, proc_exists: 1, cert_exists: 1, signer_exists: 1, pvt_type: 'NA', sig_cnt: 1, def_sha256: EXPECTED_FLAG_MAINT_V4_PROC_SHA256 };
  await assert.rejects(preflightFlagMaintRollbackV4(async () => [{ ...base, cert_exists: 0 }]), /refusing to sign unknown code/);
  await assert.rejects(preflightFlagMaintRollbackV4(async () => [{ ...base, proc_exists: 0, cert_exists: 0 }]), /orphan/);
  await assert.rejects(preflightFlagMaintRollbackV4(async () => [{ ...base, pvt_type: 'MK' }]), /private key is not removed/);
  await assert.rejects(preflightFlagMaintRollbackV4(async () => [{ ...base, sig_cnt: 0 }]), /missing valid SPVC signature/);
  await assert.rejects(preflightFlagMaintRollbackV4(async () => [{ ...base, def_sha256: '0'.repeat(64) }]), /SHA-256 mismatch/);
  await preflightFlagMaintRollbackV4(async () => [base]);
});
