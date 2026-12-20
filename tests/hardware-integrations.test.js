import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

test('multi-brand hardware provisioning: ADMS push, Hikvision ISAPI, MS-SQL sync batch, and protocol simulator', async t => {
  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  const key = 'Test-only-setup-key-123456789012345';
  const server = createApp(db, { setupKey: key }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(async () => {
    await new Promise(r => server.close(r));
    await db.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const password = 'Testing-Password-2026!';
  const req = (path, method = 'GET', body, cookie) =>
    fetch(base + path, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const json = async r => (await r).json();

  await req('/api/setup', 'POST', {
    setupKey: key,
    companyName: 'Indozuki',
    username: 'owner',
    displayName: 'Owner',
    password,
  });
  const login = async u =>
    (await req('/api/login', 'POST', { username: u, password })).headers
      .get('set-cookie')
      .split(';')[0];
  const admin = await login('owner');

  const empId = (
    await json(
      req(
        '/api/employees',
        'POST',
        {
          employeeNumber: 'EMP-101',
          displayName: 'Aarav Sharma',
          email: 'aarav@indozuki.test',
          hireDate: '2026-01-01',
        },
        admin
      )
    )
  ).id;

  await req(
    '/api/employee-accounts',
    'POST',
    { employeeId: empId, username: 'aarav', password, role: 'employee' },
    admin
  );
  const employeeCookie = await login('aarav');

  // 1. Register eSSL reader with ADMS Push + serial number + model + tzOffset
  const esslRes = await req(
    '/api/devices',
    'POST',
    {
      code: 'ESSL-MAIN',
      name: 'Main Gate eSSL',
      vendor: 'eSSL',
      connectionMethod: 'adms_push',
      serialNumber: 'CKPG224160123',
      modelName: 'uFace 800',
      tzOffset: '+05:30',
    },
    admin
  );
  assert.equal(esslRes.status, 201);
  const esslId = (await esslRes.json()).id;

  // Update connection settings via PATCH
  assert.equal(
    (
      await req(
        `/api/devices/${esslId}/connection`,
        'PATCH',
        { modelName: 'uFace 800 Plus', tzOffset: '+05:30' },
        employeeCookie
      )
    ).status,
    403,
    'non-admin cannot update connection'
  );
  assert.equal(
    (
      await req(
        `/api/devices/${esslId}/connection`,
        'PATCH',
        { modelName: 'uFace 800 Plus', connectionConfig: { notes: 'Main lobby terminal' } },
        admin
      )
    ).status,
    204
  );

  // Reject unsafe SQL table names in connectionConfig
  assert.equal(
    (
      await req(
        `/api/devices/${esslId}/connection`,
        'PATCH',
        { connectionConfig: { mssqlTable: 'DeviceLogs; DROP TABLE users;--' } },
        admin
      )
    ).status,
    400,
    'invalid SQL table name rejected'
  );

  const devicesList = await json(req('/api/devices', 'GET', undefined, admin));
  const esslRow = devicesList.find(d => d.id === esslId);
  assert.equal(esslRow.connection_method, 'adms_push');
  assert.equal(esslRow.serial_number, 'CKPG224160123');
  assert.equal(esslRow.model_name, 'uFace 800 Plus');

  const esslToken = (await json(req(`/api/devices/${esslId}/credential`, 'POST', undefined, admin))).token;
  await req(`/api/devices/${esslId}/mappings`, 'PUT', { deviceEmployeeCode: '101', employeeId: empId }, admin);

  // 2. Direct ADMS handshake & ATTLOG push
  assert.equal(
    (await fetch(`${base}/api/devices/adms/iclock/cdata?SN=CKPG224160123&options=all`)).status,
    401,
    'ADMS handshake requires token'
  );
  assert.equal(
    (await fetch(`${base}/api/devices/adms/iclock/cdata?SN=WRONG_SN&options=all&token=${esslToken}`)).status,
    403,
    'ADMS handshake rejects mismatched serial'
  );
  assert.equal(
    (await fetch(`${base}/api/devices/adms/iclock/cdata?SN=BAD%0ASERIAL&options=all&token=${esslToken}`)).status,
    400,
    'ADMS handshake rejects malformed serial'
  );
  const admsHandshake = await fetch(
    `${base}/api/devices/adms/iclock/cdata?SN=CKPG224160123&options=all&token=${esslToken}`
  );
  assert.equal(admsHandshake.status, 200);
  const handshakeText = await admsHandshake.text();
  assert.ok(handshakeText.includes('GET OPTION FROM: CKPG224160123'));

  // Build recent past timestamps (2 hours ago) so they pass future-time validation
  const baseDate = new Date(Date.now() - 2 * 3600 * 1000);
  const istMs = baseDate.getTime() + 5.5 * 3600 * 1000;
  const istStr = new Date(istMs).toISOString().slice(0, 19).replace('T', ' ');
  const istOutStr = new Date(istMs + 30 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

  const admsPush = await fetch(
    `${base}/api/devices/adms/iclock/cdata?SN=CKPG224160123&table=ATTLOG&token=${esslToken}`,
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: `101\t${istStr}\t0\t1\n101\t${istOutStr}\t1\t1\n`,
    }
  );
  assert.equal(admsPush.status, 200);
  assert.equal(await admsPush.text(), 'OK: 2');

  // Re-sending the exact same ATTLOG lines should replay idempotently without duplicate punches
  const admsReplay = await fetch(
    `${base}/api/devices/adms/iclock/cdata?SN=CKPG224160123&table=ATTLOG&token=${esslToken}`,
    {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: `101\t${istStr}\t0\t1\n`,
    }
  );
  assert.equal(admsReplay.status, 200);
  assert.equal(await admsReplay.text(), 'OK: 1');

  let punches = await json(req('/api/punches', 'GET', undefined, admin));
  assert.equal(punches.filter(p => p.source === 'Device').length, 2);

  // 3. Hikvision ISAPI HTTP Listening webhook
  const hikId = (
    await json(
      req(
        '/api/devices',
        'POST',
        {
          code: 'HIK-LOBBY',
          name: 'Hikvision Face Terminal',
          vendor: 'Hikvision',
          connectionMethod: 'rest_api',
          serialNumber: 'DS-K1T341AMF-01',
          tzOffset: '+05:30',
        },
        admin
      )
    )
  ).id;
  const hikToken = (await json(req(`/api/devices/${hikId}/credential`, 'POST', undefined, admin))).token;
  await req(`/api/devices/${hikId}/mappings`, 'PUT', { deviceEmployeeCode: 'EMP-101', employeeId: empId }, admin);

  assert.equal(
    (
      await fetch(`${base}/api/devices/hikvision/event`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).status,
    401
  );

  const hikTime = new Date(Date.now() - 90 * 60 * 1000).toISOString();
  const hikEventRes = await fetch(`${base}/api/devices/hikvision/event`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${hikToken}`,
    },
    body: JSON.stringify({
      dateTime: hikTime,
      AccessControllerEvent: {
        employeeNoString: 'EMP-101',
        attendanceStatus: 'checkIn',
        serialNo: 9901,
      },
    }),
  });
  assert.equal(hikEventRes.status, 201);
  const hikBody = await hikEventRes.json();
  assert.equal(hikBody.replayed, false);
  assert.equal(hikBody.normalized.direction, 'IN');

  // 4. Universal Batch REST & MS-SQL Sync Bridge (/api/devices/ingest)
  const mssqlId = (
    await json(
      req(
        '/api/devices',
        'POST',
        {
          code: 'SQL-BRIDGE',
          name: 'eTimeTrackLite SQL Sync',
          vendor: 'eSSL',
          connectionMethod: 'mssql_sync',
          tzOffset: '+05:30',
          connectionConfig: { mssqlTable: 'dbo.DeviceLogs_12_2026', mssqlPollSeconds: 60 },
        },
        admin
      )
    )
  ).id;
  const mssqlToken = (await json(req(`/api/devices/${mssqlId}/credential`, 'POST', undefined, admin))).token;
  await req(`/api/devices/${mssqlId}/mappings`, 'PUT', { deviceEmployeeCode: '101', employeeId: empId }, admin);

  const sqlTime = new Date(Date.now() - 45 * 60 * 1000).toISOString();
  const batchPayload = {
    events: [
      { DeviceLogId: 7001, UserId: '101', LogDate: sqlTime, Direction: 'out' },
      { DeviceLogId: 7002, UserId: '999', LogDate: sqlTime, Direction: 'in' }, // unmapped -> held
    ],
  };

  const batchRes = await fetch(`${base}/api/devices/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${mssqlToken}` },
    body: JSON.stringify(batchPayload),
  });
  assert.equal(batchRes.status, 200);
  const batchJson = await batchRes.json();
  assert.equal(batchJson.received, 2);
  assert.equal(batchJson.accepted, 1);
  assert.equal(batchJson.held, 1);

  // Replay identical batch -> 1 replayed, 1 held
  const replayBatch = await fetch(`${base}/api/devices/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${mssqlToken}` },
    body: JSON.stringify(batchPayload),
  });
  assert.equal(replayBatch.status, 200);
  const replayJson = await replayBatch.json();
  assert.equal(replayJson.replayed, 1);
  assert.equal(replayJson.held, 1);

  punches = await json(req('/api/punches', 'GET', undefined, admin));
  assert.equal(punches.filter(p => p.source === 'Device').length, 4);

  // 5. Admin-only protocol dry-run simulator (must not write punches)
  assert.equal(
    (
      await req(
        '/api/devices/protocol/simulate',
        'POST',
        { protocol: 'adms_push', payload: `101\t${istStr}\t0\t1` },
        employeeCookie
      )
    ).status,
    403
  );
  const simAdms = await req(
    '/api/devices/protocol/simulate',
    'POST',
    { protocol: 'adms_push', serialNumber: 'ZK-99', tzOffset: '+05:30', payload: `101\t${istStr}\t0\t1` },
    admin
  );
  assert.equal(simAdms.status, 200);
  const simAdmsJson = await simAdms.json();
  assert.equal(simAdmsJson.count, 1);
  assert.equal(simAdmsJson.events[0].direction, 'IN');

  const simSql = await req(
    '/api/devices/protocol/simulate',
    'POST',
    {
      protocol: 'mssql_sync',
      serialNumber: 'SQL-1',
      tzOffset: '+05:30',
      payload: JSON.stringify([{ DeviceLogId: 12, UserId: '101', LogDate: istStr, Direction: 'out' }]),
    },
    admin
  );
  assert.equal(simSql.status, 200);
  assert.equal((await simSql.json()).events[0].direction, 'OUT');

  // Confirm dry-run did not create any extra punches
  punches = await json(req('/api/punches', 'GET', undefined, admin));
  assert.equal(punches.filter(p => p.source === 'Device').length, 4);
});
