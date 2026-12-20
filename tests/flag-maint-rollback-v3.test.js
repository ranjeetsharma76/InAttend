import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLAG_MAINT_V3_ROLLBACK_PROC,
  DENIED_LEGACY_0103_ROLLBACK_PROC,
  EXPECTED_FLAG_MAINT_V3_PROC_SHA256,
  preflightFlagMaintRollbackV3,
} from '../server/modules/attendance/flagMaintRollbackV3Migration.js';

test('0104 rollback validation exports exact SHA-256 hash and denied legacy 0103 proc', () => {
  assert.equal(FLAG_MAINT_V3_ROLLBACK_PROC, 'inattend_fm_v3_execute_rollback');
  assert.equal(DENIED_LEGACY_0103_ROLLBACK_PROC, 'inattend_fm_v2_execute_rollback');
  assert.match(EXPECTED_FLAG_MAINT_V3_PROC_SHA256, /^[0-9a-f]{64}$/);
});

test('0104 preflight fails closed on pre-existing proc, orphan signer, bad key, missing sig, or SHA mismatch', async () => {
  const base = { bad_obj: 0, proc_exists: 1, cert_exists: 1, signer_exists: 1, pvt_type: 'NA', sig_cnt: 1, def_sha256: EXPECTED_FLAG_MAINT_V3_PROC_SHA256 };
  await assert.rejects(preflightFlagMaintRollbackV3(async () => [{ ...base, cert_exists: 0 }]), /refusing to sign unknown code/);
  await assert.rejects(preflightFlagMaintRollbackV3(async () => [{ ...base, proc_exists: 0, cert_exists: 0 }]), /orphan/);
  await assert.rejects(preflightFlagMaintRollbackV3(async () => [{ ...base, pvt_type: 'MK' }]), /private key is not removed/);
  await assert.rejects(preflightFlagMaintRollbackV3(async () => [{ ...base, sig_cnt: 0 }]), /missing valid SPVC signature/);
  await assert.rejects(preflightFlagMaintRollbackV3(async () => [{ ...base, def_sha256: '0'.repeat(64) }]), /SHA-256 mismatch/);
  await preflightFlagMaintRollbackV3(async () => [base]);
});
