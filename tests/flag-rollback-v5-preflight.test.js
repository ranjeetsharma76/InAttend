import test from 'node:test';
import assert from 'node:assert/strict';
import { migrations } from '../server/database.js';
import { flagMaintRollbackV5Migration, preflightFlagMaintRollbackV5 } from '../server/modules/attendance/flagMaintRollbackV5Migration.js';

test('staged v5 rollback refuses unknown pre-existing objects or invisible metadata', async () => {
  assert.equal(migrations.find(m => m.version === 107), flagMaintRollbackV5Migration);
  const clean = { visible: 1, proc_exists: 0, cert_exists: 0, signer_exists: 0 };
  await preflightFlagMaintRollbackV5(async () => [clean]);
  for (const changes of [{ visible: 0 }, { proc_exists: 1 }, { cert_exists: 1 }, { signer_exists: 1 }, { proc_exists: null }]) {
    await assert.rejects(preflightFlagMaintRollbackV5(async () => [{ ...clean, ...changes }]));
  }
});
