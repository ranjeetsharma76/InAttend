import test from 'node:test';
import assert from 'node:assert/strict';
import {guardBatches} from '../server/modules/attendance/crossEngineGuards.js';

test('trusted-principal foundation is paired, fail-closed and does not activate policies', () => {
  const pg = guardBatches('postgres', 71).join('\n');
  const ms = guardBatches('mssql', 71).join('\n');
  assert.match(pg, /principal_name varchar\(128\) PRIMARY KEY/i);
  assert.match(pg, /principal_name = session_user/i);
  assert.match(pg, /current_setting\('inattend\.company_id', true\)/i);
  assert.match(pg, /REVOKE ALL ON FUNCTION/i);
  assert.match(ms, /principal_name NVARCHAR\(128\) NOT NULL PRIMARY KEY/i);
  assert.match(ms, /principal_name = USER_NAME\(\)/i);
  assert.match(ms, /SESSION_CONTEXT\(N'inattend\.company_id'\)/i);
  assert.match(ms, /DENY SELECT, INSERT, UPDATE, DELETE/i);
  for (const sql of [pg, ms]) assert.doesNotMatch(sql, /CREATE\s+(?:SECURITY\s+)?POLICY|ENABLE\s+ROW\s+LEVEL/i);
  assert.deepEqual(guardBatches('sqlite', 71), []);
});
