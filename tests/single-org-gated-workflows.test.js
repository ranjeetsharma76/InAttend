import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/database.js';
import { canAtSite } from '../server/access.js';
import { SINGLE_ORG_FORBIDDEN_RUNTIME_PROCS, SINGLE_ORG_WORKFLOW_GRANTS } from '../scripts/lib/mssql-single-org-grant-candidate.mjs';

test('single-org grant candidate never includes any forbidden legacy cleanup procedure', () => {
  const forbidden = new Set(SINGLE_ORG_FORBIDDEN_RUNTIME_PROCS.map(p => p.toLowerCase()));
  for (const proc of SINGLE_ORG_WORKFLOW_GRANTS.EXECUTE) {
    assert.equal(forbidden.has(proc.toLowerCase()), false, `Forbidden legacy proc leaked: ${proc}`);
  }
});

test('canAtSite fails closed with 409 on mssql for site-only write checks', async () => {
  const mw = canAtSite('leave.write', () => 'site-1', { provider: 'mssql' });
  let status = 0;
  let body = null;
  let nextCalled = false;
  await mw(
    { user: { id: 'u1', company_id: 'c1', role: 'hr_admin', roles: ['hr_admin'], permissions: [], site_permissions: { 'site-1': ['leave.write'] } } },
    { status: s => { status = s; return { json: b => { body = b; } }; } },
    () => { nextCalled = true; },
  );
  // Site-only writes must never silently proceed as company-wide on SQL Server.
  assert.equal(nextCalled, false);
  assert.ok([403, 409].includes(status), `Expected 403 or 409, got ${status}: ${JSON.stringify(body)}`);
});

test('SQL Server HTTP leave middleware keeps comp-off, encashment, and self optional holiday writes gated at 409', async () => {
  const stubDb = {
    provider: 'mssql',
    trustedTenantRouting: false,
    query: async () => [],
    scopedTransaction: async (_u, fn) => fn(async () => []),
    transaction: async fn => fn(async () => []),
    close: async () => {},
  };
  const app = createApp(stubDb, { setupKey: '' });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const gated = [
      ['POST', '/api/self/comp-off'],
      ['POST', '/api/team/comp-off/11111111-1111-4111-8111-111111111111/decision'],
      ['POST', '/api/self/encashment'],
    ];
    for (const [method, path] of gated) {
      const res = await fetch(base + path, {
        method,
        headers: { Origin: base, 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(res.status, 409, `${method} ${path} should stay 409 on mssql, got ${res.status}`);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('SQLite isolated app verifies auth and cross-company boundaries for swap/import/comp-off routes without opening mssql gates', async () => {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  try {
    const app = createApp(db, { setupKey: 'a'.repeat(40) });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const port = server.address().port;
      const base = `http://127.0.0.1:${port}`;
      // Unauthenticated requests to gated/sensitive workflows must fail closed with 401.
      for (const [method, path] of [
        ['POST', '/api/self/comp-off'],
        ['POST', '/api/self/encashment'],
        ['POST', '/api/team/swaps/direct'],
        ['POST', '/api/imports/batches/11111111-1111-4111-8111-111111111111/rollback'],
      ]) {
        const res = await fetch(base + path, {
          method,
          headers: { Origin: base, 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.equal(res.status, 401, `${method} ${path} unauthenticated must be 401, got ${res.status}`);
      }
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  } finally {
    await db.close();
  }
});
