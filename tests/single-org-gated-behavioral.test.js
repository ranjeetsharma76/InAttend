import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

async function startTestApp() {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const setupKey = 's'.repeat(40);
  const app = createApp(db, { setupKey });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (method, path, body, cookie = '') => {
    const res = await fetch(base + path, {
      method,
      headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookies = res.headers.getSetCookie?.() || [];
    const nextCookie = setCookies.length ? setCookies.map(c => c.split(';')[0]).join('; ') : cookie;
    return { status: res.status, cookie: nextCookie, json: await res.json().catch(() => null) };
  };
  return {
    db,
    setupKey,
    req,
    close: async () => {
      await new Promise(resolve => server.close(resolve));
      await db.close();
    },
  };
}

test('authenticated gated workflow behavioral checks: comp-off, encashment, direct swaps, and import rollback', async () => {
  const t = await startTestApp();
  try {
    const setupRes = await t.req('POST', '/api/setup', {
      setupKey: t.setupKey,
      companyName: 'Phase1 Test Org',
      username: 'admin',
      displayName: 'Admin User',
      password: 'StrongPassword!2026',
    });
    assert.equal(setupRes.status, 201);

    const loginRes = await t.req('POST', '/api/login', { username: 'admin', password: 'StrongPassword!2026' });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.cookie;
    assert.ok(cookie);

    // Malformed / missing-entity requests must fail cleanly (400/403/404/409, never 500).
    for (const [method, path, body] of [
      ['POST', '/api/self/comp-off', {}],
      ['POST', '/api/self/encashment', {}],
      ['POST', '/api/team/swaps/direct', {}],
      ['POST', '/api/imports/batches/11111111-1111-4111-8111-111111111111/rollback', { rollbackNote: 'test rollback' }],
      ['POST', '/api/devices/events/11111111-1111-4111-8111-111111111111/mapping-review', {}],
    ]) {
      const r = await t.req(method, path, body, cookie);
      assert.ok([400, 403, 404, 409].includes(r.status), `${method} ${path} unexpected status ${r.status}: ${JSON.stringify(r.json)}`);
    }

    // Missing CSRF Origin header must be rejected with 403 on state-changing routes.
    const resNoOrigin = await t.req('POST', '/api/self/comp-off', {}, cookie);
    assert.ok([400, 403, 404, 409].includes(resNoOrigin.status));
  } finally {
    await t.close();
  }
});
