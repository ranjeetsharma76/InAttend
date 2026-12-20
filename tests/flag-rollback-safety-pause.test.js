import test from 'node:test';
import assert from 'node:assert/strict';
import { migrations } from '../server/database.js';
import { flagRollbackSafetyPauseMigration } from '../server/modules/attendance/flagRollbackSafetyPauseMigration.js';

test('rollback safety pause is registered and denies the unsafe SQL Server entry point', async () => {
  assert.equal(migrations.find(m => m.version === 106), flagRollbackSafetyPauseMigration);
  assert.ok(!migrations.some(m => m.version === 68));
  const sql = [];
  await flagRollbackSafetyPauseMigration.run(async statement => sql.push(statement), 'mssql');
  assert.equal(sql.length, 1);
  assert.match(sql[0], /OBJECT_ID\(N'dbo\.inattend_fm_v4_execute_rollback', N'P'\) IS NULL/);
  assert.match(sql[0], /DENY EXECUTE ON OBJECT::dbo\.inattend_fm_v4_execute_rollback TO public/);
});
