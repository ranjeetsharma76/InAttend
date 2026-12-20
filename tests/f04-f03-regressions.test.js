import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEffectiveSiteDayMap, siteLocalDayExpr } from '../server/site-scope.js';
import { revokeSessionByHash, pruneExpiredSessions } from '../server/auth-session-scope.js';
import { perfIndexesMigration } from '../server/modules/attendance/perfIndexesMigration.js';
import { sessionRevocationProcsMigration } from '../server/modules/attendance/sessionRevocationProcsMigration.js';

test('loadEffectiveSiteDayMap applies historical site_time_zones overrides over sites.time_zone', async () => {
  const instant = '2026-12-19T06:00:00.000Z'; // 2026-12-19 in Asia/Kolkata, 2026-12-18 in Pacific/Niue (UTC-11)
  const q = async (sql) => {
    if (sql.includes('FROM sites')) {
      return [
        { id: 'site-a', time_zone: 'Asia/Kolkata' },
        { id: 'site-b', time_zone: 'Asia/Kolkata' },
      ];
    }
    if (sql.includes('FROM site_time_zones')) {
      return [
        { site_id: 'site-a', time_zone: 'Pacific/Niue', effective_from: '2025-01-01' },
      ];
    }
    return [];
  };
  const map = await loadEffectiveSiteDayMap(q, 'comp-a', instant);
  assert.equal(map.get('site-a'), '2026-12-18');
  assert.equal(map.get('site-b'), '2026-12-19');
  const expr = siteLocalDayExpr('sx.id', map);
  assert.equal(expr.sql, 'CASE sx.id WHEN ? THEN ? WHEN ? THEN ? END');
  assert.deepEqual(expr.params, ['site-a', '2026-12-18', 'site-b', '2026-12-19']);
});

test('migrations 0087 and 0088 enforce SQL Server perf index, trigger short-circuit, and REVOKE FROM public', () => {
  assert.equal(perfIndexesMigration.version, 87);
  assert.equal(sessionRevocationProcsMigration.version, 88);
  const sql87 = readFileSync(new URL('../migrations/mssql/0087_mssql_perf_and_indexes.sql', import.meta.url), 'utf8');
  assert.match(sql87, /idx_employments_company_emp_dates/);
  assert.match(sql87, /IF NOT EXISTS \(SELECT 1 FROM dbo\.payroll_reconciliation WHERE state = ''Sealed''\) RETURN;/);
  const sql88 = readFileSync(new URL('../migrations/mssql/0088_session_revocation_procs.sql', import.meta.url), 'utf8');
  assert.match(sql88, /inattend_revoke_session/);
  assert.match(sql88, /inattend_revoke_user_sessions/);
  assert.match(sql88, /inattend_prune_expired_sessions/);
  assert.match(sql88, /WITH EXECUTE AS OWNER/);
  const noComments = sql88.replace(/--.*$/gm, '');
  assert.equal((noComments.match(/REVOKE EXECUTE ON OBJECT::dbo\./g) || []).length, 3);
  assert.doesNotMatch(noComments, /\bGRANT\s+EXECUTE\b/i);
});

test('revokeSessionByHash and pruneExpiredSessions invoke 0088 procs on mssql without raw DELETE', async () => {
  const executed = [];
  const db = {
    provider: 'mssql',
    bootstrapQuery: async (op) => {
      if (op === 'logout') return [{ id: 'u-1', company_id: '11111111-1111-4111-8111-111111111111' }];
      if (op === 'companies') return [{ id: '11111111-1111-4111-8111-111111111111' }];
      return [];
    },
    scopedTransaction: async (_id, fn) => fn(async (sql, args) => { executed.push({ sql, args }); return []; }),
  };
  await revokeSessionByHash(db, 'hash-abc');
  await pruneExpiredSessions(db, '2026-12-19T00:00:00.000Z');
  assert.deepEqual(executed, [
    { sql: 'EXEC dbo.inattend_revoke_session ?, ?', args: ['hash-abc', 'u-1'] },
    { sql: 'EXEC dbo.inattend_prune_expired_sessions ?, ?', args: ['2026-12-19T00:00:00.000Z', '11111111-1111-4111-8111-111111111111'] },
  ]);
});
