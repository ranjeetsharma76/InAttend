import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { tokenHash } from './security.js';
import { previewMatrixEvent } from './domain/matrix-cosec.js';
import { sealedPeriodForPunch } from './sealed-time.js';
import { assertDeviceEmployee, assertDeviceSite, assertStableDeviceMapping, assertEmployeeSiteInstant } from './site-scope.js';
import { discoveredCompanyIdentity, requestScopedDb } from './db-scoped-view.js';
import {discover} from './bootstrap-discovery.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const eventSchema = z.object({
  externalId: text(1, 128),
  employeeId: z.string().uuid().optional(),
  deviceEmployeeCode: text(1, 128).optional(),
  occurredAt: z.string().datetime({ offset: true }),
  direction: z.enum(['IN', 'OUT']),
}).refine(x => Boolean(x.employeeId) !== Boolean(x.deviceEmployeeCode), 'Provide exactly one employee identifier.');
const sealedPeriod = sealedPeriodForPunch;

function extractDeviceToken(req, { allowQuery = false } = {}) {
  const bearer = (req.get('authorization') || '').match(/^Bearer ([A-Za-z0-9_-]{16,128})$/);
  if (bearer) return bearer[1];
  if (allowQuery && typeof req.query?.token === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(req.query.token)) {
    return req.query.token;
  }
  return null;
}

function parseConnectionConfig(raw) {
  if (!raw) return {};
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

function normalizeLocalTimestamp(ts, tzOffset = '+05:30') {
  const clean = String(ts || '').trim();
  if (!clean) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(clean)) {
    const d = new Date(clean);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const m = clean.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?$/);
  if (!m) return null;
  const offset = /^[+-]\d{2}:\d{2}$/.test(tzOffset) ? tzOffset : '+05:30';
  const d = new Date(`${m[1]}T${m[2]}${offset}`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function mapStateDirection(rawState, cfg = {}) {
  const s = String(rawState ?? '0').trim().toUpperCase();
  const inList = (Array.isArray(cfg.inStates) && cfg.inStates.length ? cfg.inStates : ['0', '4', 'I', 'IN', 'CHECKIN', 'CHECK_IN', 'OVERTIMEIN', 'BREAKIN']).map(x => String(x).toUpperCase());
  const outList = (Array.isArray(cfg.outStates) && cfg.outStates.length ? cfg.outStates : ['1', '5', 'O', 'OUT', 'CHECKOUT', 'CHECK_OUT', 'OVERTIMEOUT', 'BREAKOUT']).map(x => String(x).toUpperCase());
  if (outList.includes(s)) return 'OUT';
  if (inList.includes(s)) return 'IN';
  return 'IN';
}

export function parseAdmsAttlog(bodyText, { serialNumber = 'ADMS', tzOffset = '+05:30', config = {} } = {}) {
  const lines = String(bodyText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const events = [];
  for (const line of lines.slice(0, 200)) {
    const cols = line.split('\t').map(x => x.trim());
    if (cols.length < 2) continue;
    const pin = cols[0];
    const stamp = cols[1];
    const state = cols[2] ?? '0';
    if (!pin || pin.length > 128) continue;
    const occurredAt = normalizeLocalTimestamp(stamp, tzOffset);
    if (!occurredAt) continue;
    const compactStamp = stamp.replace(/[^0-9]/g, '').slice(0, 14);
    const direction = mapStateDirection(state, config);
    events.push({
      externalId: `adms:${serialNumber}:${pin}:${compactStamp}:${state}`.slice(0, 128),
      deviceEmployeeCode: pin,
      occurredAt,
      direction,
    });
  }
  return events;
}

export function parseHikvisionEvent(payload, { deviceCode = 'HIK', tzOffset = '+05:30', config = {} } = {}) {
  const body = payload && typeof payload === 'object' ? payload : {};
  const ac = body.AccessControllerEvent && typeof body.AccessControllerEvent === 'object' ? body.AccessControllerEvent : body;
  const pin = String(ac.employeeNoString || ac.employeeNo || ac.cardNo || '').trim();
  const rawTime = body.dateTime || ac.dateTime || ac.time || '';
  const occurredAt = normalizeLocalTimestamp(rawTime, tzOffset);
  if (!pin || !occurredAt) {
    throw fail('Hikvision payload must include employeeNoString (or cardNo) and dateTime.', 400);
  }
  const attStatus = ac.attendanceStatus || ac.direction || ac.subEventType || 'checkIn';
  const direction = mapStateDirection(attStatus, config);
  const seq = ac.serialNo !== undefined && ac.serialNo !== null ? String(ac.serialNo) : occurredAt.replace(/[^0-9]/g, '').slice(0, 14);
  return {
    externalId: `hik:${deviceCode}:${pin}:${seq}`.slice(0, 128),
    deviceEmployeeCode: pin,
    occurredAt,
    direction,
  };
}

export function parseMssqlSyncRow(row, { deviceCode = 'MSSQL', tzOffset = '+05:30', config = {} } = {}) {
  const r = row && typeof row === 'object' ? row : {};
  const pin = String(r.UserId ?? r.UserID ?? r.emp_code ?? r.deviceEmployeeCode ?? '').trim();
  const rawTime = r.LogDate ?? r.punch_time ?? r.occurredAt ?? '';
  const occurredAt = normalizeLocalTimestamp(rawTime, tzOffset);
  if (!pin || !occurredAt) {
    throw fail('MS-SQL row must include UserId/emp_code and LogDate/punch_time.', 400);
  }
  const rawDir = r.Direction ?? r.C1 ?? r.punch_state ?? r.direction ?? 'IN';
  const direction = mapStateDirection(rawDir, config);
  const rowId = r.DeviceLogId ?? r.id ?? r.externalId ?? `${pin}:${occurredAt.replace(/[^0-9]/g, '').slice(0, 14)}`;
  return {
    externalId: `mssql:${deviceCode}:${String(rowId)}`.slice(0, 128),
    deviceEmployeeCode: pin,
    occurredAt,
    direction,
  };
}

// Insert or update the single log row for (device, externalId). Rows without an externalId are always new.
async function logEvent(q, cred, fields) {
  const now = new Date().toISOString();
  if (fields.external_id) {
    const rows = await q('SELECT id,status FROM device_event_log WHERE device_id=? AND external_id=?', [cred.device_id, fields.external_id]);
    if (rows.length) {
      const keys = Object.keys(fields).filter(k => k !== 'external_id');
      await q(`UPDATE device_event_log SET last_seen_at=?${keys.map(k => `,${k}=?`).join('')} WHERE id=?`, [now, ...keys.map(k => fields[k]), rows[0].id]);
      return rows[0].id;
    }
  }
  const id = randomUUID(), cols = Object.keys(fields);
  await q(`INSERT INTO device_event_log(id,company_id,device_id,received_at,last_seen_at${cols.map(c => ',' + c).join('')}) VALUES(?,?,?,?,?${cols.map(() => ',?').join('')})`, [id, cred.company_id, cred.device_id, now, now, ...cols.map(c => fields[c])]);
  return id;
}

async function createPunch(q, cred, { employeeId, occurredAt, direction, externalId }, audit) {
  const id = randomUUID(), now = new Date().toISOString();
  await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)', [id, cred.company_id, employeeId, occurredAt, direction, 'Device', now]);
  await q('INSERT INTO device_events(id,company_id,device_id,external_id,employee_id,occurred_at,direction,punch_id) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), cred.company_id, cred.device_id, externalId, employeeId, occurredAt, direction, id]);
  await audit(q, { id: cred.device_id, company_id: cred.company_id }, 'device.punch_received', id);
  return id;
}

async function requireCredential(q, cred, token) {
  if (!(await q('SELECT device_id FROM device_credentials WHERE device_id=? AND company_id=? AND token_hash=?', [cred.device_id, cred.company_id, tokenHash(token)])).length) {
    throw fail('Invalid device credential.', 401);
  }
}

async function touchHeartbeat(q, deviceId, companyId) {
  const receivedAt = new Date().toISOString();
  const existing = await q('SELECT device_id FROM device_heartbeats WHERE device_id=? AND company_id=?', [deviceId, companyId]);
  if (existing.length) await q('UPDATE device_heartbeats SET received_at=? WHERE device_id=? AND company_id=?', [receivedAt, deviceId, companyId]);
  else await q('INSERT INTO device_heartbeats(device_id,company_id,received_at) VALUES(?,?,?)', [deviceId, companyId, receivedAt]);
  return receivedAt;
}

async function processSingleDeviceEvent(db, cred, token, raw, audit) {
  const parsed = eventSchema.safeParse(raw || {});
  const externalId = typeof raw?.externalId === 'string' && raw.externalId.length <= 128 ? raw.externalId : null;
  if (!parsed.success) {
    const reason = parsed.error.issues[0]?.message || 'Invalid event.';
    await db.transaction(async q => {
      await requireCredential(q, cred, token);
      await logEvent(q, cred, { external_id: externalId, status: 'rejected', reason: `Invalid event: ${reason}`.slice(0, 500) });
    });
    return { status: 400, body: { error: reason } };
  }
  const data = parsed.data, occurredAt = new Date(data.occurredAt).toISOString();
  if (Date.parse(occurredAt) > Date.now() + 60000) {
    await db.transaction(async q => {
      await requireCredential(q, cred, token);
      await logEvent(q, cred, { external_id: data.externalId, occurred_at: occurredAt, direction: data.direction, device_employee_code: data.deviceEmployeeCode || null, status: 'rejected', reason: 'Punch time is in the future.' });
    });
    return { status: 400, body: { error: 'Punch time cannot be in the future.' } };
  }
  return db.transaction(async q => {
    await requireCredential(q, cred, token);
    const existing = await q('SELECT employee_id,occurred_at,direction,punch_id FROM device_events WHERE device_id=? AND external_id=?', [cred.device_id, data.externalId]);
    let employeeId = data.employeeId || null;
    if (existing.length) {
      const e = existing[0], log = await q('SELECT device_employee_code FROM device_event_log WHERE device_id=? AND company_id=? AND external_id=?', [cred.device_id, cred.company_id, data.externalId]);
      const originalCode = log[0]?.device_employee_code || null, identityMatches = originalCode ? data.deviceEmployeeCode === originalCode : data.employeeId === e.employee_id;
      if (!identityMatches || e.occurred_at !== occurredAt || e.direction !== data.direction) {
        await q('UPDATE device_event_log SET conflict_count=conflict_count+1,last_seen_at=? WHERE device_id=? AND external_id=?', [new Date().toISOString(), cred.device_id, data.externalId]);
        return { status: 409, body: { error: 'Event identifier already used with different data.' } };
      }
      await q('UPDATE device_event_log SET duplicate_count=duplicate_count+1,last_seen_at=? WHERE device_id=? AND external_id=?', [new Date().toISOString(), cred.device_id, data.externalId]);
      return { status: 200, body: { id: e.punch_id, replayed: true } };
    }
    const held = await q("SELECT id,occurred_at,direction,employee_id,device_employee_code FROM device_event_log WHERE device_id=? AND external_id=? AND status='sealed_hold'", [cred.device_id, data.externalId]);
    if (held.length) {
      const h = held[0];
      if (h.occurred_at !== occurredAt || h.direction !== data.direction || (data.employeeId && h.employee_id !== data.employeeId) || (data.deviceEmployeeCode && h.device_employee_code !== data.deviceEmployeeCode)) {
        await q('UPDATE device_event_log SET conflict_count=conflict_count+1,last_seen_at=? WHERE id=?', [new Date().toISOString(), h.id]);
        return { status: 409, body: { error: 'Event identifier already used with different data.' } };
      }
      await q('UPDATE device_event_log SET duplicate_count=duplicate_count+1,last_seen_at=? WHERE id=?', [new Date().toISOString(), h.id]);
      return { status: 202, body: { status: 'held', id: h.id, reason: 'Event is held for a protected period.' } };
    }
    const previous = await q('SELECT id,occurred_at,direction,employee_id,device_employee_code FROM device_event_log WHERE device_id=? AND external_id=?', [cred.device_id, data.externalId]);
    if (previous.length) {
      const p = previous[0];
      if ((p.occurred_at && p.occurred_at !== occurredAt) || (p.direction && p.direction !== data.direction) || (p.employee_id && p.employee_id !== data.employeeId && !data.deviceEmployeeCode) || (p.device_employee_code && p.device_employee_code !== data.deviceEmployeeCode) || (p.employee_id && !p.device_employee_code && data.deviceEmployeeCode)) {
        await q('UPDATE device_event_log SET conflict_count=conflict_count+1,last_seen_at=? WHERE id=?', [new Date().toISOString(), p.id]);
        return { status: 409, body: { error: 'Event identifier already used with different data.' } };
      }
    }
    const base = { external_id: data.externalId, occurred_at: occurredAt, direction: data.direction, device_employee_code: data.deviceEmployeeCode || null };
    if (data.deviceEmployeeCode) {
      const m = await q('SELECT employee_id FROM device_employee_mappings WHERE device_id=? AND company_id=? AND device_employee_code=?', [cred.device_id, cred.company_id, data.deviceEmployeeCode]);
      if (!m.length) {
        const id = await logEvent(q, cred, { ...base, status: 'unmapped', reason: 'No employee mapping for this device user code.' });
        return { status: 202, body: { status: 'held', id, reason: 'No employee mapping for this device user code. The event is stored and can be processed after mapping.' } };
      }
      employeeId = m[0].employee_id;
      try {
        await assertStableDeviceMapping(q, cred.company_id, cred.device_id, data.deviceEmployeeCode, occurredAt);
      } catch (e) {
        if (e.status !== 409) throw e;
        const id = await logEvent(q, cred, { ...base, employee_id: employeeId, status: 'rejected', reason: e.message });
        return { status: 202, body: { status: 'held', id, reason: 'Device user mapping changed after the event; review required.' } };
      }
    }
    if (previous[0]?.employee_id && previous[0].employee_id !== employeeId) {
      await q('UPDATE device_event_log SET conflict_count=conflict_count+1,last_seen_at=? WHERE id=?', [new Date().toISOString(), previous[0].id]);
      return { status: 409, body: { error: 'Event identifier already used with different data.' } };
    }
    const emp = await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?', [employeeId, cred.company_id, 'Active']);
    if (!emp.length) {
      await logEvent(q, cred, { ...base, employee_id: null, status: 'rejected', reason: 'Employee not found or not active in this company.' });
      return { status: 404, body: { error: 'Employee not found.' } };
    }
    try {
      await assertDeviceEmployee(q, cred.company_id, cred.device_id, employeeId, occurredAt);
    } catch (e) {
      if (e.status !== 404) throw e;
      const id = await logEvent(q, cred, { ...base, employee_id: employeeId, status: 'rejected', reason: 'Employee assignment does not match device site at event time.' });
      return { status: 202, body: { status: 'held', id, reason: 'Event stored for site assignment review.' } };
    }
    const sealed = await sealedPeriod(q, cred.company_id, employeeId, occurredAt);
    if (sealed) {
      const id = await logEvent(q, cred, { ...base, employee_id: employeeId, status: 'sealed_hold', reason: `Protected period ${sealed}; review after authorized reopening.` });
      await audit(q, { id: cred.device_id, company_id: cred.company_id }, 'device.sealed_event_held', id);
      return { status: 202, body: { status: 'held', id, reason: 'Event stored for review; it may affect a protected period.' } };
    }
    const punchId = await createPunch(q, cred, { employeeId, occurredAt, direction: data.direction, externalId: data.externalId }, audit);
    await logEvent(q, cred, { ...base, employee_id: employeeId, status: 'accepted', reason: null, punch_id: punchId });
    return { status: 201, body: { id: punchId, replayed: false } };
  });
}

async function loadDeviceByToken(db, token) {
  const candidates = await discover(db,'device',[tokenHash(token)]);
  if (!candidates.length) return null;
  const candidate = candidates[0];
  const identity = await discoveredCompanyIdentity(db, candidate.company_id);
  const scoped = requestScopedDb(db, identity);
  const creds = await scoped.query(
    `SELECT c.device_id, c.company_id, d.code, d.name, d.vendor, d.connection_method, d.serial_number, d.tz_offset, d.connection_config_json
     FROM device_credentials c
     JOIN devices d ON d.id=c.device_id AND d.company_id=c.company_id
     WHERE c.token_hash=? AND c.device_id=? AND c.company_id=?`,
    [tokenHash(token), candidate.device_id, candidate.company_id]
  );
  return creds.length ? {...creds[0], scopeIdentity:identity} : null;
}

export function registerDeviceEvents(app, { db, auth, can, canAtSite, wrap, audit }) {
  app.post('/api/devices/matrix/preview', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const d = z.object({ event: z.record(z.string(), z.string()), offset: z.string(), entryCode: z.string(), exitCode: z.string(), sequenceEpoch: z.string() }).parse(req.body);
    try { res.json({ event: previewMatrixEvent(d.event, d), note: 'Preview only; no event or punch has been recorded.' }); } catch (e) { throw fail(e.message, 400); }
  }));

  // Multi-brand protocol dry-run tester (admin-only; never writes punches).
  app.post('/api/devices/protocol/simulate', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const d = z.object({
      protocol: z.enum(['adms_push', 'hikvision_isapi', 'mssql_sync', 'rest_api']),
      serialNumber: z.string().trim().max(100).optional().default('ESSL-SN-001'),
      tzOffset: z.string().trim().regex(/^[+-]\d{2}:\d{2}$/).optional().default('+05:30'),
      payload: z.string().min(1).max(32768),
    }).parse(req.body);

    let normalized = [];
    if (d.protocol === 'adms_push') {
      normalized = parseAdmsAttlog(d.payload, { serialNumber: d.serialNumber, tzOffset: d.tzOffset });
      if (!normalized.length) throw fail('No valid ADMS ATTLOG rows found. Expected tab-separated: <UserID>\\t<YYYY-MM-DD HH:MM:SS>\\t<Status>', 400);
    } else if (d.protocol === 'hikvision_isapi') {
      let json;
      try { json = JSON.parse(d.payload); } catch { throw fail('Hikvision ISAPI sample must be valid JSON.', 400); }
      normalized = [parseHikvisionEvent(json, { deviceCode: d.serialNumber, tzOffset: d.tzOffset })];
    } else if (d.protocol === 'mssql_sync') {
      let json;
      try { json = JSON.parse(d.payload); } catch { throw fail('MS-SQL sync sample must be a JSON object or array of rows.', 400); }
      const rows = Array.isArray(json) ? json : [json];
      normalized = rows.slice(0, 50).map(r => parseMssqlSyncRow(r, { deviceCode: d.serialNumber, tzOffset: d.tzOffset }));
    } else {
      let json;
      try { json = JSON.parse(d.payload); } catch { throw fail('REST API sample must be valid JSON.', 400); }
      const list = Array.isArray(json?.events) ? json.events : Array.isArray(json) ? json : [json];
      normalized = list.slice(0, 50).map(ev => eventSchema.parse(ev));
    }
    res.json({ count: normalized.length, events: normalized, note: 'Dry-run simulation only; no punches were recorded.' });
  }));

  // This records a gateway check-in only; it does not prove a biometric reader is connected.
  app.post('/api/device-heartbeat', wrap(async (req, res) => {
    const token = extractDeviceToken(req);
    if (!token) return res.status(401).json({ error: 'Device authentication required.' });
    const cred = await loadDeviceByToken(db, token);
    if (!cred) return res.status(401).json({ error: 'Invalid device credential.' });
    const receivedAt = await requestScopedDb(db, cred.scopeIdentity).transaction(async q => {
      await q('UPDATE devices SET name=name WHERE id=? AND company_id=?', [cred.device_id, cred.company_id]);
      await requireCredential(q, cred, token);
      return touchHeartbeat(q, cred.device_id, cred.company_id);
    });
    res.json({ receivedAt });
  }));

  // Single-event gateway ingestion (Matrix COSEC Gateway CLI & legacy integrations).
  // Responses: 201 new punch, 200 identical replay, 202 held, 400 invalid, 404 employee not found, 409 conflict.
  app.post('/api/device-events', wrap(async (req, res) => {
    const token = extractDeviceToken(req);
    if (!token) return res.status(401).json({ error: 'Device authentication required.' });
    const cred = await loadDeviceByToken(db, token);
    if (!cred) return res.status(401).json({ error: 'Invalid device credential.' });
    const result = await processSingleDeviceEvent(requestScopedDb(db, cred.scopeIdentity), cred, token, req.body || {}, audit);
    res.status(result.status).json(result.body);
  }));

  // Universal Batch REST / Vendor SDK / MS-SQL Sync Bridge Ingestion endpoint (up to 200 events per call).
  app.post('/api/devices/ingest', wrap(async (req, res) => {
    const token = extractDeviceToken(req);
    if (!token) return res.status(401).json({ error: 'Device authentication required.' });
    const cred = await loadDeviceByToken(db, token);
    if (!cred) return res.status(401).json({ error: 'Invalid device credential.' });

    const body = req.body || {};
    const rawEvents = Array.isArray(body.events) ? body.events : Array.isArray(body) ? body : null;
    if (!rawEvents || !rawEvents.length) return res.status(400).json({ error: 'Provide a non-empty "events" array.' });
    if (rawEvents.length > 200) return res.status(400).json({ error: 'Maximum 200 events allowed per batch.' });

    const cfg = parseConnectionConfig(cred.connection_config_json);
    let accepted = 0, replayed = 0, held = 0, rejected = 0;
    const results = [];
    for (const item of rawEvents) {
      let normalized = item;
      if (item && typeof item === 'object' && !item.externalId && (item.UserId || item.UserID || item.emp_code)) {
        try {
          normalized = parseMssqlSyncRow(item, { deviceCode: cred.code, tzOffset: cred.tz_offset || '+05:30', config: cfg });
        } catch (err) {
          rejected++;
          results.push({ status: 400, error: err.message });
          continue;
        }
      }
      const out = await processSingleDeviceEvent(requestScopedDb(db, cred.scopeIdentity), cred, token, normalized, audit);
      if (out.status === 201) accepted++;
      else if (out.status === 200) replayed++;
      else if (out.status === 202) held++;
      else rejected++;
      results.push({ externalId: normalized?.externalId || null, status: out.status, ...out.body });
    }
    await requestScopedDb(db, cred.scopeIdentity).transaction(async q => {
      await requireCredential(q, cred, token);
      await touchHeartbeat(q, cred.device_id, cred.company_id);
    });
    res.status(200).json({ received: rawEvents.length, accepted, replayed, held, rejected, results });
  }));

  // Direct ADMS / ICLOCK Cloud Push endpoint for eSSL & ZKTeco terminals.
  // Handshake: GET /api/devices/adms/iclock/cdata?SN=<serial>&options=all&token=<deviceToken>
  app.get('/api/devices/adms/iclock/cdata', wrap(async (req, res) => {
    const token = extractDeviceToken(req, { allowQuery: true });
    const sn = typeof req.query?.SN === 'string' ? req.query.SN.trim() : '';
    if (!token || !sn) return res.status(401).type('text/plain').send('ERROR: AUTH_REQUIRED');
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(sn)) return res.status(400).type('text/plain').send('ERROR: INVALID_SERIAL');
    const cred = await loadDeviceByToken(db, token);
    if (!cred) return res.status(401).type('text/plain').send('ERROR: INVALID_TOKEN');
    const expectedSn = (cred.serial_number || cred.code || '').trim().toUpperCase();
    if (expectedSn && sn.toUpperCase() !== expectedSn) {
      return res.status(403).type('text/plain').send('ERROR: SERIAL_MISMATCH');
    }
    await requestScopedDb(db, cred.scopeIdentity).transaction(async q => {
      await requireCredential(q, cred, token);
      await touchHeartbeat(q, cred.device_id, cred.company_id);
    });
    const configReply = [
      `GET OPTION FROM: ${sn}`,
      'Stamp=9999',
      'OpStamp=9999',
      'ErrorDelay=60',
      'Delay=30',
      'TransTimes=00:00;14:05',
      'TransInterval=1',
      'TransFlag=TransData AttLog',
      'Realtime=1',
      'Encrypt=0',
    ].join('\n');
    res.status(200).type('text/plain').send(configReply);
  }));

  // Punch push: POST /api/devices/adms/iclock/cdata?SN=<serial>&table=ATTLOG&token=<deviceToken>
  app.post('/api/devices/adms/iclock/cdata', wrap(async (req, res) => {
    const token = extractDeviceToken(req, { allowQuery: true });
    const sn = typeof req.query?.SN === 'string' ? req.query.SN.trim() : '';
    if (!token || !sn) return res.status(401).type('text/plain').send('ERROR: AUTH_REQUIRED');
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(sn)) return res.status(400).type('text/plain').send('ERROR: INVALID_SERIAL');
    const cred = await loadDeviceByToken(db, token);
    if (!cred) return res.status(401).type('text/plain').send('ERROR: INVALID_TOKEN');
    const expectedSn = (cred.serial_number || cred.code || '').trim().toUpperCase();
    if (expectedSn && sn.toUpperCase() !== expectedSn) {
      return res.status(403).type('text/plain').send('ERROR: SERIAL_MISMATCH');
    }
    const table = String(req.query?.table || 'ATTLOG').toUpperCase();
    await requestScopedDb(db, cred.scopeIdentity).transaction(async q => {
      await requireCredential(q, cred, token);
      await touchHeartbeat(q, cred.device_id, cred.company_id);
    });
    if (table !== 'ATTLOG') {
      return res.status(200).type('text/plain').send('OK');
    }
    const rawBody = typeof req.body === 'string' ? req.body : '';
    const cfg = parseConnectionConfig(cred.connection_config_json);
    const events = parseAdmsAttlog(rawBody, { serialNumber: sn, tzOffset: cred.tz_offset || '+05:30', config: cfg });
    let processed = 0;
    for (const ev of events) {
      const out = await processSingleDeviceEvent(requestScopedDb(db, cred.scopeIdentity), cred, token, ev, audit);
      if ([200, 201, 202].includes(out.status)) processed++;
    }
    res.status(200).type('text/plain').send(`OK: ${processed}`);
  }));

  // Hikvision ISAPI / HTTP Listening Event webhook.
  app.post('/api/devices/hikvision/event', wrap(async (req, res) => {
    const token = extractDeviceToken(req, { allowQuery: true });
    if (!token) return res.status(401).json({ error: 'Device authentication required.' });
    const cred = await loadDeviceByToken(db, token);
    if (!cred) return res.status(401).json({ error: 'Invalid device credential.' });
    const cfg = parseConnectionConfig(cred.connection_config_json);
    const normalized = parseHikvisionEvent(req.body || {}, { deviceCode: cred.serial_number || cred.code, tzOffset: cred.tz_offset || '+05:30', config: cfg });
    const out = await processSingleDeviceEvent(requestScopedDb(db, cred.scopeIdentity), cred, token, normalized, audit);
    await requestScopedDb(db, cred.scopeIdentity).transaction(async q => {
      await requireCredential(q, cred, token);
      await touchHeartbeat(q, cred.device_id, cred.company_id);
    });
    res.status(out.status).json({ ...out.body, normalized });
  }));

  app.get('/api/devices/events', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const status = req.query.status ? z.enum(['accepted', 'unmapped', 'sealed_hold', 'rejected', 'dismissed', 'attention']).parse(req.query.status) : null;
    const where = status === 'attention' ? " AND (l.status IN ('unmapped','sealed_hold','rejected') OR l.conflict_count>0)" : status ? ' AND l.status=?' : '';
    const scope = req.siteScope, siteWhere = scope ? ` AND d.site_id IN (${scope.map(() => '?').join(',')}) AND (d.site_access_from IS NULL OR l.received_at>=d.site_access_from)` : '';
    res.json(await requestScopedDb(db, req.user).query(`SELECT l.id,l.device_id,d.name AS device_name,d.code AS device_code,l.external_id,l.received_at,l.last_seen_at,l.occurred_at,l.direction,l.device_employee_code,l.status,l.reason,l.duplicate_count,l.conflict_count,l.resolved_at,CASE WHEN mr.id IS NULL THEN 0 ELSE 1 END AS mapping_reviewed,${scope ? 'NULL' : 'e.display_name'} AS display_name FROM device_event_log l JOIN devices d ON d.id=l.device_id AND d.company_id=l.company_id LEFT JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id LEFT JOIN device_mapping_reviews mr ON mr.event_log_id=l.id AND mr.company_id=l.company_id WHERE l.company_id=?${where}${siteWhere} ORDER BY l.received_at DESC LIMIT 300`, [req.user.company_id, ...(status && status !== 'attention' ? [status] : []), ...(scope || [])]));
  }));

  // Process only held events with an active mapping and no identifier conflict, in bounded batches.
  app.post('/api/devices/events/reprocess-mapped', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const processed = await db.scopedTransaction(req.user, async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const scope = req.siteScope, filter = scope ? ` AND d.site_id IN (${scope.map(() => '?').join(',')}) AND (d.site_access_from IS NULL OR l.received_at>=d.site_access_from)` : '';
      const rows = await q(`SELECT l.id,l.device_id,l.company_id,l.occurred_at,l.direction,l.external_id,l.device_employee_code,m.employee_id FROM device_event_log l JOIN devices d ON d.id=l.device_id AND d.company_id=l.company_id JOIN device_employee_mappings m ON m.device_id=l.device_id AND m.company_id=l.company_id AND m.device_employee_code=l.device_employee_code JOIN employees e ON e.id=m.employee_id AND e.company_id=m.company_id WHERE l.company_id=? AND l.status='unmapped' AND l.conflict_count=0 AND e.status='Active'${filter} ORDER BY l.received_at,l.id LIMIT 100`, [req.user.company_id, ...(scope || [])]);
      let count = 0;
      for (const l of rows) {
        try { await assertStableDeviceMapping(q, l.company_id, l.device_id, l.device_employee_code, l.occurred_at); await assertDeviceEmployee(q, l.company_id, l.device_id, l.employee_id, l.occurred_at); }
        catch (e) { if (![404, 409].includes(e.status)) throw e; await q('UPDATE device_event_log SET status=?,reason=? WHERE id=? AND company_id=?', ['rejected', e.status === 409 ? e.message : 'Employee assignment does not match device site at event time.', l.id, l.company_id]); continue; }
        const sealed = await sealedPeriod(q, l.company_id, l.employee_id, l.occurred_at);
        if (sealed) { await q('UPDATE device_event_log SET status=?,employee_id=?,reason=? WHERE id=? AND company_id=?', ['sealed_hold', l.employee_id, `Protected period ${sealed}; review after authorized reopening.`, l.id, l.company_id]); continue; }
        const punchId = await createPunch(q, { device_id: l.device_id, company_id: l.company_id }, { employeeId: l.employee_id, occurredAt: l.occurred_at, direction: l.direction, externalId: l.external_id }, audit);
        await q('UPDATE device_event_log SET status=?,employee_id=?,punch_id=?,reason=?,resolved_by=?,resolved_at=? WHERE id=? AND company_id=?', ['accepted', l.employee_id, punchId, 'Processed after mapping', req.user.id, new Date().toISOString(), l.id, l.company_id]);
        await audit(q, req.user, 'device.event_reprocessed', l.id);
        count++;
      }
      return count;
    });
    res.json({ processed });
  }));

  // Process a held event after its device user code has been mapped. The original timestamp is preserved.
  app.post('/api/devices/events/:id/reprocess', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const result = await db.scopedTransaction(req.user, async q => {
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      const rows = await q('SELECT * FROM device_event_log WHERE id=? AND company_id=?', [req.params.id, req.user.company_id]);
      if (!rows.length) throw fail('Event not found.', 404);
      const l = rows[0], device = await assertDeviceSite(q, l.company_id, l.device_id, req.siteScope);
      if (req.siteScope && device.site_access_from && l.received_at < device.site_access_from) throw fail('Event not found.', 404);
      if (!['unmapped', 'sealed_hold'].includes(l.status)) throw fail('Only held events can be processed.', 409);
      if (l.conflict_count) throw fail('Conflicting event identifiers need review before processing.', 409);
      const m = l.employee_id ? [{ employee_id: l.employee_id }] : await q('SELECT employee_id FROM device_employee_mappings WHERE device_id=? AND company_id=? AND device_employee_code=?', [l.device_id, l.company_id, l.device_employee_code]);
      if (!m.length) throw fail('There is still no mapping for this device user code.', 409);
      await assertStableDeviceMapping(q, l.company_id, l.device_id, l.device_employee_code, l.occurred_at);
      await assertDeviceEmployee(q, l.company_id, l.device_id, m[0].employee_id, l.occurred_at);
      if (await sealedPeriod(q, l.company_id, m[0].employee_id, l.occurred_at)) throw fail('The affected period is protected; reopen before processing.', 409);
      const emp = await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?', [m[0].employee_id, l.company_id, 'Active']);
      if (!emp.length) throw fail('Mapped employee is not active.', 409);
      const cred = { device_id: l.device_id, company_id: l.company_id };
      const punchId = await createPunch(q, cred, { employeeId: m[0].employee_id, occurredAt: l.occurred_at, direction: l.direction, externalId: l.external_id }, audit);
      await q('UPDATE device_event_log SET status=?,employee_id=?,punch_id=?,reason=?,resolved_by=?,resolved_at=? WHERE id=?', ['accepted', m[0].employee_id, punchId, 'Processed after mapping', req.user.id, new Date().toISOString(), l.id]);
      await audit(q, req.user, 'device.event_reprocessed', l.id);
      return { punchId };
    });
    res.json(result);
  }));

  app.post('/api/devices/events/:id/mapping-review', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    if (!['sqlite', 'mssql'].includes(db.provider)) throw fail('Mapping review requires a verified provider.', 409);
    const d = z.object({ employeeId: z.string().uuid(), reason: text(1, 500) }).strict().parse(req.body), company = req.user.company_id;
    const result = await db.scopedTransaction(req.user, async q => {
      const lockHint = db.provider === 'mssql' ? ' WITH (UPDLOCK, HOLDLOCK)' : '';
      const rows = await q(`SELECT * FROM device_event_log${lockHint} WHERE id=? AND company_id=?`, [req.params.id, company]);
      if (!rows.length) throw fail('Event not found.', 404);
      const l = rows[0], device = await assertDeviceSite(q, company, l.device_id, req.siteScope);
      if (req.siteScope && device.site_access_from && l.received_at < device.site_access_from) throw fail('Event not found.', 404);
      if (l.status !== 'rejected' || !l.reason?.startsWith('Device user mapping changed after the event') || !l.device_employee_code || !l.occurred_at || !l.external_id || !['IN', 'OUT'].includes(l.direction) || Number(l.conflict_count)) throw fail('This event is not eligible for mapping review.', 409);
      const changes = await q('SELECT changed_by FROM device_mapping_history WHERE company_id=? AND device_id=? AND device_employee_code=? AND old_employee_id IS NOT NULL AND old_employee_id<>new_employee_id AND changed_at>=?', [company, l.device_id, l.device_employee_code, l.occurred_at]);
      if (!changes.length) throw fail('No recorded mapping conflict exists.', 409);
      if (changes.some(c => c.changed_by === req.user.id)) throw fail('A different administrator must review this mapping conflict.', 403);
      const employee = await q('SELECT id FROM employees WHERE company_id=? AND id=? AND status=?', [company, d.employeeId, 'Active']);
      if (!employee.length) throw fail('Employee not found.', 404);
      await assertEmployeeSiteInstant(q, company, d.employeeId, l.occurred_at, req.siteScope);
      await assertDeviceEmployee(q, company, l.device_id, d.employeeId, l.occurred_at);
      const self = await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?', [company, req.user.id]);
      if (self.some(x => x.employee_id === d.employeeId)) throw fail('You cannot review your own event.', 403);
      if (await sealedPeriod(q, company, d.employeeId, l.occurred_at)) throw fail('The affected period is protected; reopen before processing.', 409);
      const punchId = await createPunch(q, { device_id: l.device_id, company_id: company }, { employeeId: d.employeeId, occurredAt: l.occurred_at, direction: l.direction, externalId: l.external_id }, audit), reviewId = randomUUID();
      await q('INSERT INTO device_mapping_reviews(id,company_id,device_id,event_log_id,employee_id,punch_id,device_employee_code,occurred_at,original_employee_id,original_reason,reason,reviewed_at,reviewed_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', [reviewId, company, l.device_id, l.id, d.employeeId, punchId, l.device_employee_code, l.occurred_at, l.employee_id, l.reason, d.reason, new Date().toISOString(), req.user.id]);
      const updSql = 'UPDATE device_event_log SET status=?,employee_id=?,punch_id=?,resolved_by=?,resolved_at=? WHERE id=? AND company_id=? AND status=?';
      const updArgs = ['accepted', d.employeeId, punchId, req.user.id, new Date().toISOString(), l.id, company, 'rejected'];
      let affectedRows = 0;
      if (db.provider === 'mssql') {
        const upd = await q(`${updSql}; SELECT @@ROWCOUNT AS affected`, updArgs);
        affectedRows = upd?.length === 1 ? Number(upd[0].affected) : -1;
      } else {
        await q(updSql, updArgs);
        const upd = await q('SELECT changes() AS affected');
        affectedRows = upd?.length === 1 ? Number(upd[0].affected) : -1;
      }
      if (affectedRows !== 1) throw fail('This event is no longer eligible for mapping review.', 409);
      await audit(q, req.user, 'device.mapping_conflict_reviewed', l.id);
      return { punchId, reviewId };
    });
    res.status(201).json(result);
  }));

  app.get('/api/devices/events/:id/mapping-review', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const read = async q => {
      const company = req.user.company_id, rows = await q('SELECT r.device_id,r.employee_id,r.device_employee_code,r.occurred_at,r.original_reason,r.reason,r.reviewed_at,e.display_name,l.received_at FROM device_mapping_reviews r JOIN device_event_log l ON l.id=r.event_log_id AND l.company_id=r.company_id JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.event_log_id=?', [company, req.params.id]);
      if (!rows.length) throw fail('Review not found.', 404);
      const r = rows[0], device = await assertDeviceSite(q, company, r.device_id, req.siteScope);
      if (req.siteScope && device.site_access_from && r.received_at < device.site_access_from) throw fail('Review not found.', 404);
      await assertEmployeeSiteInstant(q, company, r.employee_id, r.occurred_at, req.siteScope);
      return { eventId: req.params.id, deviceEmployeeCode: r.device_employee_code, occurredAt: r.occurred_at, employee: r.display_name, originalReason: r.original_reason, reason: r.reason, reviewedAt: r.reviewed_at };
    };
    res.json(await db.scopedTransaction(req.user, read));
  }));

  app.post('/api/devices/events/:id/dismiss', auth, canAtSite('devices.manage'), wrap(async (req, res) => {
    const d = z.object({ reason: text(1, 500) }).parse(req.body);
    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT status,device_id,received_at FROM device_event_log WHERE id=? AND company_id=?', [req.params.id, req.user.company_id]);
      if (!rows.length) throw fail('Event not found.', 404);
      const device = await assertDeviceSite(q, req.user.company_id, rows[0].device_id, req.siteScope);
      if (req.siteScope && device.site_access_from && rows[0].received_at < device.site_access_from) throw fail('Event not found.', 404);
      if (!['unmapped', 'rejected'].includes(rows[0].status)) throw fail('Only held or rejected events can be dismissed.', 409);
      await q('UPDATE device_event_log SET status=?,reason=?,resolved_by=?,resolved_at=? WHERE id=?', ['dismissed', d.reason, req.user.id, new Date().toISOString(), req.params.id]);
      await audit(q, req.user, 'device.event_dismissed', req.params.id);
    });
    res.status(204).end();
  }));
}
