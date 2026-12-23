import { randomUUID } from 'node:crypto';
import { requestScopedDb } from './db-scoped-view.js';
import {validateBinaryDataUrl} from './upload-validation.js';
import { z } from 'zod';
import { hashPassword, verifyPassword } from './security.js';

const fail = (message, status) => Object.assign(new Error(message), { status });

/**
 * Great-circle Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = deg => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function evaluateKioskGeofence(site, coords) {
  const configured = site.latitude != null && site.longitude != null && Number(site.geofence_radius_m) > 0;
  const required = Number(site.require_geofence) === 1;
  if (required && !configured) throw fail('The site geofence is not fully configured.', 409);
  const hasCoords = coords?.latitude != null && coords?.longitude != null;
  if (required && !hasCoords) throw fail(`Location access is required for kiosk punches at ${site.name}.`, 403);
  if (!configured || !hasCoords) return {latitude:null, longitude:null, accuracyM:null, geofenceStatus:'unchecked', distanceM:null};
  const distanceM = Math.round(haversineMeters(coords.latitude, coords.longitude, Number(site.latitude), Number(site.longitude)));
  const inside = distanceM <= Number(site.geofence_radius_m);
  if (required && !inside) throw fail(`Kiosk is outside the allowed ${site.geofence_radius_m} m geofence.`, 403);
  return {latitude:coords.latitude, longitude:coords.longitude, accuracyM:coords.accuracyM ?? null, geofenceStatus:inside?'inside':'outside', distanceM};
}

const SELFIE_DATA_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_SELFIE_LEN = 160000;

export function validateSelfieData(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const str = String(raw).trim();
  if (str.length > MAX_SELFIE_LEN) {
    throw fail('Selfie image is too large (maximum ~120 KB compressed JPEG/WebP).', 400);
  }
  if (!SELFIE_DATA_RE.test(str)) {
    throw fail('Selfie must be a valid JPEG, PNG, or WebP image.', 400);
  }
  validateBinaryDataUrl(str,['image/jpeg','image/jpg','image/png','image/webp'],120000);
  return str;
}

export async function evaluatePunchGeofence(q, companyId, employeeId, workMode, coords, rawSelfieData) {
  const selfieData = validateSelfieData(rawSelfieData);
  const today = new Date().toISOString().slice(0, 10);
  const sites = await q(
    `SELECT s.id, s.name, s.latitude, s.longitude, s.geofence_radius_m, s.require_geofence, s.require_selfie
     FROM employee_assignments a
     JOIN sites s ON s.id = a.site_id AND s.company_id = a.company_id
     WHERE a.company_id = ? AND a.employee_id = ? AND a.effective_from <= ? AND (a.effective_to IS NULL OR a.effective_to >= ?)
     ORDER BY a.effective_from DESC LIMIT 1`,
    [companyId, employeeId, today, today]
  );
  const site = sites[0];
  if (site && Number(site.require_selfie) === 1 && !selfieData) {
    throw fail(`Selfie photo verification is required to punch at ${site.name}.`, 403);
  }

  const hasSiteGeo = site && site.latitude !== null && site.latitude !== undefined && site.longitude !== null && site.longitude !== undefined && Number(site.geofence_radius_m) > 0;
  const isSitePunch = !workMode || workMode === 'Site' || workMode === 'Office';

  if (!hasSiteGeo || !isSitePunch) {
    return {
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
      accuracyM: coords?.accuracyM ?? null,
      geofenceStatus: 'unchecked',
      distanceM: null,
      selfieData
    };
  }

  if (coords?.latitude === undefined || coords?.longitude === undefined) {
    if (Number(site.require_geofence) === 1) {
      throw fail(`Location access is required to punch at ${site.name} (${site.geofence_radius_m} m geofence).`, 403);
    }
    return { latitude: null, longitude: null, accuracyM: null, geofenceStatus: 'missing', distanceM: null, selfieData };
  }

  const dist = Math.round(haversineMeters(Number(coords.latitude), Number(coords.longitude), Number(site.latitude), Number(site.longitude)));
  const radius = Number(site.geofence_radius_m);
  const inside = dist <= radius;

  if (!inside && Number(site.require_geofence) === 1) {
    throw fail(`Punch blocked: you are ${dist} m away from ${site.name}, outside the allowed ${radius} m geofence.`, 403);
  }

  return {
    latitude: Number(coords.latitude),
    longitude: Number(coords.longitude),
    accuracyM: coords.accuracyM !== undefined ? Math.round(Number(coords.accuracyM)) : null,
    geofenceStatus: inside ? 'inside' : 'outside',
    distanceM: dist,
    selfieData
  };
}

const pinSchema = z.string().regex(/^\d{4,6}$/, 'Kiosk PIN must be 4 to 6 digits.');

export function registerFieldAndKiosk(app, { db, auth, can, canAtSite, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q(
      'SELECT e.id, e.display_name, e.employee_number FROM employee_accounts a JOIN employees e ON e.id = a.employee_id AND e.company_id = a.company_id WHERE a.user_id = ? AND a.company_id = ? AND e.status = ?',
      [user.id, user.company_id, 'Active']
    );
    if (!rows.length) throw fail('No active employee is linked to this account.', 403);
    return rows[0];
  };

  // Employee checks whether their Kiosk PIN is configured (never returns hash).
  app.get('/api/self/kiosk-pin', auth, wrap(async (req, res) => {
    const scoped = requestScopedDb(db, req.user);
    const emp = await linked(scoped.query, req.user);
    const rows = await scoped.query('SELECT kiosk_pin_hash FROM employees WHERE id = ? AND company_id = ?', [emp.id, req.user.company_id]);
    res.json({ configured: Boolean(rows[0]?.kiosk_pin_hash), employeeNumber: emp.employee_number });
  }));

  // Employee sets or updates their own 4-6 digit Kiosk PIN (stored as salted scrypt hash).
  app.post('/api/self/kiosk-pin', auth, wrap(async (req, res) => {
    const { pin } = z.object({ pin: pinSchema }).parse(req.body);
    await db.scopedTransaction(req.user, async q => {
      const emp = await linked(q, req.user);
      await q('UPDATE employees SET kiosk_pin_hash = ? WHERE id = ? AND company_id = ?', [hashPassword(pin), emp.id, req.user.company_id]);
      await audit(q, req.user, 'employee.kiosk_pin_updated', emp.id);
    });
    res.json({ configured: true });
  }));

  // HR / Access Admin sets or resets an employee's Kiosk PIN.
  app.post('/api/kiosk/employees/:id/pin', auth, can('access.employees', 'people.write'), wrap(async (req, res) => {
    const { pin } = z.object({ pin: pinSchema }).parse(req.body);
    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id FROM employees WHERE id = ? AND company_id = ? AND status = ?', [req.params.id, req.user.company_id, 'Active']);
      if (!rows.length) throw fail('Active employee not found.', 404);
      await q('UPDATE employees SET kiosk_pin_hash = ? WHERE id = ? AND company_id = ?', [hashPassword(pin), req.params.id, req.user.company_id]);
      await audit(q, req.user, 'employee.kiosk_pin_admin_set', req.params.id);
    });
    res.json({ configured: true });
  }));

  // Kiosk PIN attempt rate-limiter & lockout (5 failed attempts -> 15 min cooldown)
  const kioskAttempts = new Map();
  const KIOSK_LOCK_WINDOW_MS = 15 * 60 * 1000;
  const KIOSK_MAX_FAILS = 5;
  function pruneKioskAttempts(now) {
    if (kioskAttempts.size > 1000) {
      for (const [k, v] of kioskAttempts) {
        if (v.until <= now) kioskAttempts.delete(k);
      }
    }
  }
  function checkKioskLock(key, now) {
    const entry = kioskAttempts.get(key);
    if (entry && entry.until > now && entry.count >= KIOSK_MAX_FAILS) {
      return Math.max(1, Math.ceil((entry.until - now) / 60000));
    }
    return 0;
  }
  function recordKioskFail(key, now) {
    pruneKioskAttempts(now);
    const entry = kioskAttempts.get(key);
    if (!entry || entry.until <= now) {
      kioskAttempts.set(key, { count: 1, until: now + KIOSK_LOCK_WINDOW_MS });
    } else {
      entry.count += 1;
      entry.until = now + KIOSK_LOCK_WINDOW_MS;
    }
  }

  // Site Kiosk terminal bootstrap: active sites (respecting site scope) and recent kiosk punches (metadata only; selfies fetched on demand).
  app.get('/api/kiosk/overview', auth, canAtSite('kiosk.manage', 'devices.manage'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const filter = req.siteScope ? ` AND id IN (${req.siteScope.map(() => '?').join(',')})` : '';
    const payload = await db.scopedTransaction(req.user, async q => {
      const sites = await q(
        `SELECT id, code, name, time_zone, latitude, longitude, geofence_radius_m, require_geofence, require_selfie FROM sites WHERE company_id = ? AND status = 'Active'${filter} ORDER BY code`,
        [c, ...(req.siteScope || [])]
      );
      const recent = await q(
        `SELECT p.id, p.occurred_at, p.direction, p.source, p.geofence_status, p.distance_m, CASE WHEN p.selfie_data IS NOT NULL THEN 1 ELSE 0 END AS has_selfie, e.employee_number, e.display_name
         FROM punches p
         JOIN employees e ON e.id = p.employee_id AND e.company_id = p.company_id
         WHERE p.company_id = ? AND p.source = 'Kiosk'
         ORDER BY p.occurred_at DESC LIMIT 25`,
        [c]
      );
      const pinCount = await q("SELECT COUNT(*) AS count FROM employees WHERE company_id = ? AND status = 'Active' AND kiosk_pin_hash IS NOT NULL", [c]);
      const terminalRows = await q(
        `SELECT k.id, k.site_id, k.terminal_label, k.last_seen_at, s.name AS site_name, s.code AS site_code
         FROM kiosk_heartbeats k
         JOIN sites s ON s.id = k.site_id AND s.company_id = k.company_id
         WHERE k.company_id = ?
         ORDER BY k.last_seen_at DESC`,
        [c]
      ).catch(() => []);
      const offlineCutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const terminals = terminalRows
        .filter(t => !req.siteScope || req.siteScope.includes(t.site_id))
        .map(t => ({
          id: t.id,
          siteId: t.site_id,
          siteName: t.site_name,
          siteCode: t.site_code,
          terminalLabel: t.terminal_label,
          lastSeenAt: t.last_seen_at,
          status: t.last_seen_at >= offlineCutoff ? 'Online' : 'Offline',
        }));
      return { sites, recent, enrolledEmployees: Number(pinCount[0]?.count || 0), terminals };
    });
    res.json(payload);
  }));

  // Live Site Kiosk terminal heartbeat check-in (tracks online/offline status for hardware monitoring)
  app.post('/api/kiosk/heartbeat', auth, canAtSite('kiosk.manage', 'devices.manage'), wrap(async (req, res) => {
    const d = z.object({
      siteId: z.string().uuid(),
      terminalLabel: z.string().trim().min(1).max(120).default('Main Kiosk'),
    }).parse(req.body || {});
    if (req.siteScope && !req.siteScope.includes(d.siteId)) {
      throw fail('You are not authorized to send a heartbeat for this site kiosk.', 403);
    }
    const c = req.user.company_id;
    const now = new Date().toISOString();
    const ua = String(req.get('user-agent') || '').slice(0, 240) || null;
    await db.scopedTransaction(req.user, async q => {
      const siteRows = await q("SELECT id FROM sites WHERE id = ? AND company_id = ? AND status = 'Active'", [d.siteId, c]);
      if (!siteRows.length) throw fail('Active site not found.', 404);
      const existing = await q(
        'SELECT id FROM kiosk_heartbeats WHERE company_id = ? AND site_id = ? AND terminal_label = ?',
        [c, d.siteId, d.terminalLabel]
      );
      if (existing.length) {
        await q(
          "UPDATE kiosk_heartbeats SET last_seen_at = ?, status = 'Online', user_agent = ? WHERE id = ? AND company_id = ?",
          [now, ua, existing[0].id, c]
        );
      } else {
        await q(
          "INSERT INTO kiosk_heartbeats(id, company_id, site_id, terminal_label, last_seen_at, status, user_agent) VALUES(?,?,?,?,?,?,?)",
          [randomUUID(), c, d.siteId, d.terminalLabel, now, 'Online', ua]
        );
      }
    });
    res.json({ ok: true, siteId: d.siteId, terminalLabel: d.terminalLabel, lastSeenAt: now });
  }));

  // On-demand selfie photo fetch for a single kiosk punch (avoids shipping 25 base64 images on every overview load).
  app.get('/api/kiosk/punches/:id/selfie', auth, canAtSite('kiosk.manage', 'devices.manage'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await requestScopedDb(db, req.user).query(
      `SELECT p.id, p.selfie_data, e.display_name, e.employee_number, p.occurred_at
       FROM punches p
       JOIN employees e ON e.id = p.employee_id AND e.company_id = p.company_id
       WHERE p.id = ? AND p.company_id = ? AND p.source = 'Kiosk'`,
      [id, req.user.company_id]
    );
    if (!rows.length || !rows[0].selfie_data) {
      return res.status(404).json({ error: 'Selfie photo not found for this punch.' });
    }
    res.json({
      id: rows[0].id,
      employeeName: rows[0].display_name,
      employeeNumber: rows[0].employee_number,
      occurredAt: rows[0].occurred_at,
      selfieData: rows[0].selfie_data,
    });
  }));

  // Shared Site Kiosk punch check-in / check-out using employee number + scrypt-verified PIN (+ optional/required selfie).
  app.post('/api/kiosk/punch', auth, canAtSite('kiosk.manage', 'devices.manage'), wrap(async (req, res) => {
    const d = z.object({
      siteId: z.string().uuid(),
      employeeNumber: z.string().trim().min(1).max(64),
      pin: pinSchema,
      direction: z.enum(['IN', 'OUT']),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      accuracyM: z.number().min(0).max(50000).optional(),
      selfieData: z.string().max(MAX_SELFIE_LEN).optional().nullable()
    }).parse(req.body);

    const selfieData = validateSelfieData(d.selfieData);

    if (req.siteScope && !req.siteScope.includes(d.siteId)) {
      throw fail('You are not authorized to run a kiosk for this site.', 403);
    }

    const nowMs = Date.now();
    const empLockKey = `emp:${req.user.company_id}:${d.employeeNumber.toLowerCase()}`;
    const ipLockKey = `ip:${req.user.company_id}:${req.ip || 'unknown'}`;
    const empWait = checkKioskLock(empLockKey, nowMs);
    const ipWait = checkKioskLock(ipLockKey, nowMs);
    if (empWait > 0 || ipWait > 0) {
      const waitMin = Math.max(empWait, ipWait);
      throw fail(`Too many failed Kiosk PIN attempts. Try again in ${waitMin} minute${waitMin === 1 ? '' : 's'}.`, 429);
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    let result;
    await db.scopedTransaction(req.user, async q => {
      const siteRows = await q("SELECT id, name, latitude, longitude, geofence_radius_m, require_geofence, require_selfie FROM sites WHERE id = ? AND company_id = ? AND status = 'Active'", [d.siteId, req.user.company_id]);
      if (!siteRows.length) throw fail('Selected site is not active.', 404);
      if (Number(siteRows[0].require_selfie) === 1 && !selfieData) {
        throw fail(`Selfie photo verification is required for kiosk punches at ${siteRows[0].name}.`, 403);
      }
      const emps = await q(
        "SELECT id, employee_number, display_name, kiosk_pin_hash FROM employees WHERE company_id = ? AND LOWER(employee_number) = LOWER(?) AND status = 'Active'",
        [req.user.company_id, d.employeeNumber]
      );
      if (!emps.length) {
        recordKioskFail(empLockKey, nowMs);
        recordKioskFail(ipLockKey, nowMs);
        throw fail('Invalid employee code or Kiosk PIN.', 401);
      }
      const emp = emps[0];
      if (!emp.kiosk_pin_hash || !verifyPassword(d.pin, emp.kiosk_pin_hash)) {
        recordKioskFail(empLockKey, nowMs);
        recordKioskFail(ipLockKey, nowMs);
        throw fail('Invalid employee code or Kiosk PIN.', 401);
      }
      kioskAttempts.delete(empLockKey);

      const geo = evaluateKioskGeofence(siteRows[0], d);

      await q(
        `INSERT INTO punches(id, company_id, employee_id, occurred_at, direction, source, created_at, work_mode, latitude, longitude, accuracy_m, geofence_status, distance_m, selfie_data)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.user.company_id, emp.id, now, d.direction, 'Kiosk', now, 'Site', geo.latitude, geo.longitude, geo.accuracyM, geo.geofenceStatus, geo.distanceM, selfieData]
      );
      await audit(q, req.user, 'punch.kiosk_recorded', id);
      result = {
        id,
        employeeId: emp.id,
        employeeNumber: emp.employee_number,
        employeeName: emp.display_name,
        siteName: siteRows[0].name,
        direction: d.direction,
        occurredAt: now,
        hasSelfie: Boolean(selfieData)
      };
    });

    res.status(201).json(result);
  }));

  // ---------- Offline PWA Punch Queue Sync & GPS Field Check-In Trail ----------
  const offlinePunchItemSchema = z.object({
    clientEventId: z.string().trim().min(6).max(120),
    direction: z.enum(['IN', 'OUT']),
    occurredAt: z.string().datetime(),
    workMode: z.enum(['Site', 'WFH', 'Office', 'Duty', 'Field']).optional(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    accuracyM: z.number().min(0).max(50000).optional().nullable(),
    selfieData: z.string().max(MAX_SELFIE_LEN).optional().nullable(),
    locationNote: z.string().trim().max(240).optional().nullable(),
  });

  app.post('/api/self/punches/sync', auth, wrap(async (req, res) => {
    const d = z.object({
      punches: z.array(offlinePunchItemSchema).min(1).max(30),
    }).parse(req.body);

    const synced = [];
    const duplicates = [];
    const rejected = [];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const oldestAllowedMs = nowMs - 14 * 86400000;
    const futureAllowedMs = nowMs + 120000;

    await db.scopedTransaction(req.user, async q => {
      const emp = await linked(q, req.user);
      // Serialize the duplicate check and insert across simultaneous sync requests.
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      for (const item of d.punches) {
        const existing = await q(
          'SELECT id, employee_id FROM punches WHERE company_id=? AND client_event_id=?',
          [req.user.company_id, item.clientEventId]
        );
        if (existing.length) {
          if (String(existing[0].employee_id).toLowerCase() !== String(emp.id).toLowerCase()) {
            rejected.push({ clientEventId: item.clientEventId, error: 'Offline punch ID is already in use. Contact an administrator.' });
          } else {
            duplicates.push({ clientEventId: item.clientEventId, id: existing[0].id });
          }
          continue;
        }
        const ts = Date.parse(item.occurredAt);
        if (!Number.isFinite(ts) || ts < oldestAllowedMs || ts > futureAllowedMs) {
          rejected.push({ clientEventId: item.clientEventId, error: 'Timestamp must be within the last 14 days and not in the future.' });
          continue;
        }
        try {
          const coords = item.latitude != null && item.longitude != null
            ? { latitude: item.latitude, longitude: item.longitude, accuracyM: item.accuracyM ?? undefined }
            : undefined;
          const geo = await evaluatePunchGeofence(q, req.user.company_id, emp.id, item.workMode || 'Duty', coords, item.selfieData);
          const id = randomUUID();
          await q(
            `INSERT INTO punches(id, company_id, employee_id, occurred_at, direction, source, created_at, work_mode, latitude, longitude, accuracy_m, geofence_status, distance_m, selfie_data, client_event_id, offline_queued, synced_at, location_note)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              id, req.user.company_id, emp.id, new Date(ts).toISOString(), item.direction, 'Mobile Offline', nowIso,
              item.workMode || 'Duty', geo.latitude, geo.longitude, geo.accuracyM, geo.geofenceStatus, geo.distanceM, geo.selfieData,
              item.clientEventId, 1, nowIso, item.locationNote || null
            ]
          );
          await audit(q, req.user, 'punch.offline_synced', id);
          synced.push({ clientEventId: item.clientEventId, id, geofenceStatus: geo.geofenceStatus, distanceM: geo.distanceM });
        } catch (err) {
          rejected.push({ clientEventId: item.clientEventId, error: err?.message || 'Failed validation.' });
        }
      }
    });

    res.status(200).json({ syncedCount: synced.length, duplicateCount: duplicates.length, rejectedCount: rejected.length, synced, duplicates, rejected });
  }));

  app.get('/api/self/field-trail', auth, wrap(async (req, res) => {
    const scoped = requestScopedDb(db, req.user);
    const emp = await linked(scoped.query, req.user);
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null;
    const params = [req.user.company_id, emp.id];
    let filter = '';
    if (date) {
      filter = ' AND occurred_at >= ? AND occurred_at <= ?';
      params.push(`${date}T00:00:00.000Z`, `${date}T23:59:59.999Z`);
    }
    const rows = await scoped.query(
      `SELECT id, occurred_at, direction, source, work_mode, latitude, longitude, accuracy_m, geofence_status, distance_m,
              offline_queued, synced_at, location_note, CASE WHEN selfie_data IS NOT NULL THEN 1 ELSE 0 END AS has_selfie
       FROM punches
       WHERE company_id=? AND employee_id=?${filter}
       ORDER BY occurred_at DESC LIMIT 100`,
      params
    );
    res.json(rows.map(r => ({
      ...r,
      offline_queued: Boolean(Number(r.offline_queued)),
      has_selfie: Boolean(Number(r.has_selfie)),
      latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
      longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
    })));
  }));

  app.get('/api/team/field-trail', auth, wrap(async (req, res) => {
    const isAdmin = req.user.permissions.includes('attendance.read') || req.user.permissions.includes('kiosk.manage') || req.user.permissions.includes('devices.manage');
    const isManager = req.user.roles.includes('manager');
    if (!isAdmin && !isManager) throw fail('Not authorized to view team field check-ins.', 403);
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : new Date().toISOString().slice(0, 10);
    const fromIso = `${date}T00:00:00.000Z`, toIso = `${date}T23:59:59.999Z`;
    const scoped = requestScopedDb(db, req.user);
    let rows;
    if (isAdmin && req.query.scope !== 'team') {
      rows = await scoped.query(
        `SELECT p.id, p.employee_id, e.employee_number, e.display_name, p.occurred_at, p.direction, p.source, p.work_mode,
                p.latitude, p.longitude, p.accuracy_m, p.geofence_status, p.distance_m, p.offline_queued, p.synced_at, p.location_note,
                CASE WHEN p.selfie_data IS NOT NULL THEN 1 ELSE 0 END AS has_selfie
         FROM punches p
         JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id
         WHERE p.company_id=? AND p.occurred_at>=? AND p.occurred_at<=?
           AND (p.latitude IS NOT NULL OR p.offline_queued=1 OR p.work_mode IN ('Duty','WFH','Field'))
         ORDER BY p.occurred_at DESC LIMIT 200`,
        [req.user.company_id, fromIso, toIso]
      );
    } else {
      const mgr = await linked(scoped.query, req.user);
      rows = await scoped.query(
        `SELECT p.id, p.employee_id, e.employee_number, e.display_name, p.occurred_at, p.direction, p.source, p.work_mode,
                p.latitude, p.longitude, p.accuracy_m, p.geofence_status, p.distance_m, p.offline_queued, p.synced_at, p.location_note,
                CASE WHEN p.selfie_data IS NOT NULL THEN 1 ELSE 0 END AS has_selfie
         FROM punches p
         JOIN reporting_lines l ON l.employee_id=p.employee_id AND l.company_id=p.company_id
         JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id
         WHERE p.company_id=? AND l.manager_employee_id=? AND p.occurred_at>=? AND p.occurred_at<=?
         ORDER BY p.occurred_at DESC LIMIT 200`,
        [req.user.company_id, mgr.id, fromIso, toIso]
      );
    }
    res.json({
      date,
      items: rows.map(r => ({
        ...r,
        offline_queued: Boolean(Number(r.offline_queued)),
        has_selfie: Boolean(Number(r.has_selfie)),
        latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
        longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
      })),
    });
  }));
}
