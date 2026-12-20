import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { punchesCoveringIndexMigration } from '../server/modules/attendance/punchesCoveringIndexMigration.js';

test('migration 0095 adds idx_punches_heatmap_cover for both SQL Server and PostgreSQL', () => {
  assert.equal(punchesCoveringIndexMigration.version, 95);
  const mssqlSql = readFileSync(new URL('../migrations/mssql/0095_mssql_punches_covering_index.sql', import.meta.url), 'utf8');
  const pgSql = readFileSync(new URL('../migrations/postgres/0095_mssql_punches_covering_index.sql', import.meta.url), 'utf8');
  for (const sql of [mssqlSql, pgSql]) {
    assert.match(sql, /idx_punches_heatmap_cover/);
    assert.match(sql, /\(company_id,\s*employee_id,\s*occurred_at\)/);
    assert.match(sql, /INCLUDE\s*\(direction,\s*source,\s*work_mode,\s*geofence_status\)/);
  }
});
