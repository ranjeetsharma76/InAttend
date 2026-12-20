import assert from 'node:assert/strict';
import { openDatabase } from '../../server/database.js';
import { createApp } from '../../server/app.js';

export async function setupBatch3Env(t) {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const setupKey = 'Test-only-setup-key-123456789012345';
  const server = createApp(db, { setupKey }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(async () => {
    await new Promise(r => server.close(r));
    await db.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const password = 'Testing-Password-2026!';
  const req = (path, method = 'GET', body, cookie, headers = {}) =>
    fetch(base + path, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  const login = async username =>
    (await req('/api/login', 'POST', { username, password })).headers.get('set-cookie').split(';')[0];

  assert.equal(
    (await req('/api/setup', 'POST', { setupKey, companyName: 'Acme Batch3', username: 'hradmin', displayName: 'HR Admin', password })).status,
    201
  );
  const adminCookie = await login('hradmin');
  const companyId = (await db.query("SELECT id FROM companies WHERE name='Acme Batch3'"))[0].id;

  const siteRes = await req('/api/org/sites', 'POST', {
    code: 'BLR', name: 'Bengaluru HQ', timeZone: 'Asia/Kolkata',
  }, adminCookie);
  assert.equal(siteRes.status, 201);
  const siteId = (await siteRes.json()).id;

  const mkEmp = async (code, name, email, role) => {
    const made = await req('/api/employees', 'POST', {
      employeeNumber: code,
      displayName: name,
      email,
      siteId,
      effectiveFrom: '2024-01-01',
    }, adminCookie);
    assert.equal(made.status, 201);
    const id = (await made.json()).id;
    if (role) {
      const acc = await req('/api/employee-accounts', 'POST', { employeeId: id, username: code.toLowerCase(), password, role }, adminCookie);
      assert.equal(acc.status, 201);
    }
    return id;
  };

  const mgrId = await mkEmp('MGR1', 'Priya Nair', 'priya.nair@acme.test', 'manager');
  const empId = await mkEmp('EMP1', 'Rohan Das', 'rohan.das@acme.test', 'employee');
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: empId, managerEmployeeId: mgrId }, adminCookie)).status, 204);
  const managerCookie = await login('mgr1');

  return { db, req, adminCookie, managerCookie, companyId, siteId, mgrId, empId };
}
