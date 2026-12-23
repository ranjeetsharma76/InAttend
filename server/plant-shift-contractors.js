import {requestScopedDb} from './db-scoped-view.js';
import {validateBinaryDataUrl} from './upload-validation.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from './database.js';
import { verifyPassword } from './security.js';
import {evaluateKioskGeofence} from './field-kiosk.js';

function isSafeImageDataUrl(val) {
  try { validateBinaryDataUrl(val,['image/jpeg','image/jpg','image/png','image/webp'],130000); return true; }
  catch { return false; }
}

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmmRe = /^([01]\d|2[0-3]):[0-5]\d$/;



function hhmmToMinutes(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(t || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function tzOffsetMinutes(tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TIME_ZONE, timeZoneName: 'shortOffset' }).formatToParts(new Date());
    const label = parts.find(p => p.type === 'timeZoneName')?.value || 'GMT+5:30';
    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(label);
    if (!m) return 330;
    const sign = m[1] === '-' ? -1 : 1;
    return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
  } catch {
    return 330;
  }
}

function localTimeToUtcIso(dateStr, hhmm, offsetMin = 330, dayShift = 0) {
  const mins = hhmmToMinutes(hhmm);
  const baseMs = Date.parse(`${dateStr}T00:00:00.000Z`) + dayShift * 86400000;
  return new Date(baseMs + (mins - offsetMin) * 60000).toISOString();
}

function utcIsoToLocalMinutes(iso, offsetMin = 330) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const shifted = new Date(ms + offsetMin * 60000);
  return {
    date: shifted.toISOString().slice(0, 10),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

function circularMinuteDelta(a, b) {
  const diff = Math.abs(a - b) % 1440;
  return Math.min(diff, 1440 - diff);
}

export async function getOvertimePolicy(q, companyId) {
  const rows = await q('SELECT * FROM overtime_policies WHERE company_id=?', [companyId]);
  const r = rows[0];
  return {
    requirePreApproval: r ? Boolean(r.require_pre_approval) : true,
    dailyCapMinutes: Number(r?.daily_cap_minutes ?? 240),
    monthlyCapMinutes: Number(r?.monthly_cap_minutes ?? 3000),
    defaultMultiplier: Number(r?.default_multiplier ?? 1.5),
    updatedAt: r?.updated_at || null,
  };
}

export function registerPlantShiftContractors(app, { db, auth, can, canAtSite, wrap, audit }) {
  // ── 1. Auto-Shift Detection Configuration & Engine ──────────────────────────
  app.patch('/api/shift-masters/:id/auto-detect', auth, can('attendance.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      autoDetectEnabled: z.boolean(),
      autoDetectWindowMinutes: z.coerce.number().int().min(15).max(360).default(120),
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const existing = await q('SELECT id FROM shift_masters WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!existing.length) throw fail('Shift master not found.', 404);
      await q(
        'UPDATE shift_masters SET auto_detect_enabled=?, auto_detect_window_minutes=? WHERE id=? AND company_id=?',
        [d.autoDetectEnabled ? 1 : 0, d.autoDetectWindowMinutes, id, req.user.company_id]
      );
      await audit(q, req.user, 'shift.auto_detect_updated', id);
    });
    res.json({ id, ...d });
  }));

  async function computeAutoShiftMatches(q, companyId, { from, to, siteId }) {
    const shifts = await q("SELECT id, code, name, start_time, end_time, grace_minutes, overnight, capture_before_minutes, capture_after_minutes, site_id, auto_detect_enabled, auto_detect_window_minutes FROM shift_masters WHERE company_id=? AND status='Active' AND auto_detect_enabled=1 ORDER BY version DESC", [companyId]);
    const sites = await q('SELECT id, time_zone, name FROM sites WHERE company_id=?', [companyId]);
    const emps = await q("SELECT e.id, e.employee_number, e.display_name, (SELECT a.site_id FROM employee_assignments a WHERE a.company_id=e.company_id AND a.employee_id=e.id ORDER BY a.effective_from DESC LIMIT 1) AS site_id FROM employees e WHERE e.company_id=? AND e.status='Active'", [companyId]);
    const rosters = await q('SELECT employee_id, shift_date FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<=?', [companyId, from, to]);
    const punches = await q("SELECT employee_id, occurred_at, direction FROM punches WHERE company_id=? AND direction='IN' AND occurred_at>=? AND occurred_at<=? ORDER BY occurred_at ASC", [companyId, `${from}T00:00:00.000Z`, `${to}T23:59:59.999Z`]);

    const latestShifts = [];
    const seenCode = new Set();
    for (const s of shifts) {
      if (seenCode.has(s.code)) continue;
      seenCode.add(s.code);
      latestShifts.push(s);
    }

    const siteMap = new Map(sites.map(s => [s.id, s]));
    const empMap = new Map(emps.map(e => [e.id, e]));
    const rosterSet = new Set(rosters.map(r => `${r.employee_id}:${r.shift_date}`));

    const firstPunchByEmpDay = new Map();
    for (const p of punches) {
      const emp = empMap.get(p.employee_id);
      if (!emp) continue;
      if (siteId && emp.site_id !== siteId) continue;
      const tz = siteMap.get(emp.site_id)?.time_zone || DEFAULT_TIME_ZONE;
      const off = tzOffsetMinutes(tz);
      const local = utcIsoToLocalMinutes(p.occurred_at, off);
      if (!local || local.date < from || local.date > to) continue;
      const key = `${emp.id}:${local.date}`;
      if (rosterSet.has(key) || firstPunchByEmpDay.has(key)) continue;
      firstPunchByEmpDay.set(key, { emp, date: local.date, punchAt: p.occurred_at, localMinutes: local.minutes, offsetMin: off });
    }

    const matches = [];
    for (const item of firstPunchByEmpDay.values()) {
      const candidates = latestShifts.filter(s => !s.site_id || s.site_id === item.emp.site_id);
      let best = null;
      let bestDelta = Infinity;
      for (const sh of candidates) {
        const startMin = hhmmToMinutes(sh.start_time);
        if (startMin === null) continue;
        const delta = circularMinuteDelta(item.localMinutes, startMin);
        const maxWin = Number(sh.auto_detect_window_minutes || 120);
        if (delta <= maxWin && delta < bestDelta) {
          best = sh;
          bestDelta = delta;
        }
      }
      if (best) {
        const startMin = hhmmToMinutes(best.start_time);
        const endMin = hhmmToMinutes(best.end_time);
        const overnight = Number(best.overnight) === 1 || (endMin !== null && startMin !== null && endMin <= startMin);
        const shiftStart = localTimeToUtcIso(item.date, best.start_time, item.offsetMin, 0);
        const shiftEnd = localTimeToUtcIso(item.date, best.end_time, item.offsetMin, overnight ? 1 : 0);
        const captureStart = new Date(Date.parse(shiftStart) - Number(best.capture_before_minutes ?? 60) * 60000).toISOString();
        const captureEnd = new Date(Date.parse(shiftEnd) + Number(best.capture_after_minutes ?? 90) * 60000).toISOString();
        matches.push({
          employeeId: item.emp.id,
          employeeNumber: item.emp.employee_number,
          displayName: item.emp.display_name,
          shiftDate: item.date,
          firstPunchAt: item.punchAt,
          matchedShiftId: best.id,
          matchedShiftCode: best.code,
          matchedShiftName: best.name,
          shiftWindow: `${best.start_time}–${best.end_time}`,
          deltaMinutes: bestDelta,
          shiftStart,
          shiftEnd,
          captureStart,
          captureEnd,
          graceMinutes: Number(best.grace_minutes || 0),
        });
      }
    }
    return { eligibleShifts: latestShifts.length, unrosteredDaysScanned: firstPunchByEmpDay.size, matches };
  }

  app.post('/api/shifts/auto-detect/preview', auth, can('attendance.read'), wrap(async (req, res) => {
    const d = z.object({ from: isoDate, to: isoDate, siteId: z.string().uuid().optional() }).parse(req.body);
    if (d.from > d.to) throw fail('Start date must be on or before end date.', 400);
    const out = await computeAutoShiftMatches(requestScopedDb(db,req.user).query, req.user.company_id, d);
    res.json(out);
  }));

  app.post('/api/shifts/auto-detect/apply', auth, can('attendance.write'), wrap(async (req, res) => {
    const d = z.object({ from: isoDate, to: isoDate, siteId: z.string().uuid().optional() }).parse(req.body);
    if (d.from > d.to) throw fail('Start date must be on or before end date.', 400);
    let assigned = 0;
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const out = await computeAutoShiftMatches(q, req.user.company_id, d);
      for (const m of out.matches) {
        const exists = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=?', [req.user.company_id, m.employeeId, m.shiftDate]);
        if (exists.length) continue;
        await q(
          'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,shift_master_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          [randomUUID(), req.user.company_id, m.employeeId, m.shiftDate, m.shiftStart, m.shiftEnd, m.captureStart, m.captureEnd, m.graceMinutes, m.matchedShiftId, now, req.user.id]
        );
        assigned++;
      }
      await audit(q, req.user, 'shift.auto_detect_applied', `${d.from}..${d.to}:assigned=${assigned}`);
    });
    res.status(201).json({ assigned, from: d.from, to: d.to });
  }));

  // ── 2. Overtime Pre-Approval & Cap Policy ───────────────────────────────────
  app.get('/api/overtime/policy', auth, wrap(async (req, res) => {
    res.json(await getOvertimePolicy(requestScopedDb(db,req.user).query, req.user.company_id));
  }));

  app.put('/api/overtime/policy', auth, can('attendance.write', 'company.configure'), wrap(async (req, res) => {
    const d = z.object({
      requirePreApproval: z.boolean().default(true),
      dailyCapMinutes: z.coerce.number().int().min(30).max(720).default(240),
      monthlyCapMinutes: z.coerce.number().int().min(60).max(12000).default(3000),
      defaultMultiplier: z.coerce.number().min(1).max(3).default(1.5),
    }).parse(req.body);
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const existing = await q('SELECT company_id FROM overtime_policies WHERE company_id=?', [req.user.company_id]);
      if (existing.length) {
        await q(
          'UPDATE overtime_policies SET require_pre_approval=?, daily_cap_minutes=?, monthly_cap_minutes=?, default_multiplier=?, updated_by=?, updated_at=? WHERE company_id=?',
          [d.requirePreApproval ? 1 : 0, d.dailyCapMinutes, d.monthlyCapMinutes, d.defaultMultiplier, req.user.id, now, req.user.company_id]
        );
      } else {
        await q(
          'INSERT INTO overtime_policies(company_id,require_pre_approval,daily_cap_minutes,monthly_cap_minutes,default_multiplier,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)',
          [req.user.company_id, d.requirePreApproval ? 1 : 0, d.dailyCapMinutes, d.monthlyCapMinutes, d.defaultMultiplier, req.user.id, now]
        );
      }
      await audit(q, req.user, 'overtime.policy_updated', `daily:${d.dailyCapMinutes};monthly:${d.monthlyCapMinutes}`);
    });
    res.json({ ...d, updatedAt: now });
  }));

  // ── 3. Contract / Vendor Workforce Tracking & Muster Roll ───────────────────
  app.get('/api/contractors/vendors', auth, can('attendance.read', 'people.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT v.*, s.name AS site_name,
        (SELECT COUNT(*) FROM contractor_workers w WHERE w.company_id=v.company_id AND w.vendor_id=v.id AND w.status='Active') AS active_workers
       FROM contractor_vendors v
       LEFT JOIN sites s ON s.id=v.site_id AND s.company_id=v.company_id
       WHERE v.company_id=?
       ORDER BY v.name`,
      [req.user.company_id]
    );
    res.json(rows.map(r => ({ ...r, active_workers: Number(r.active_workers || 0) })));
  }));

  app.post('/api/contractors/vendors', auth, can('attendance.write', 'people.write'), wrap(async (req, res) => {
    const d = z.object({
      code: text(2, 40),
      name: text(2, 160),
      licenseNumber: z.string().trim().max(80).optional().default(''),
      contactName: z.string().trim().max(120).optional().default(''),
      contactPhone: z.string().trim().max(40).optional().default(''),
      contactEmail: z.string().trim().email().max(160).optional().or(z.literal('')).default(''),
      siteId: z.string().uuid().optional().nullable(),
    }).parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const dup = await q('SELECT id FROM contractor_vendors WHERE company_id=? AND UPPER(code)=UPPER(?)', [req.user.company_id, d.code]);
      if (dup.length) throw fail(`Vendor code ${d.code} already exists.`, 409);
      await q(
        "INSERT INTO contractor_vendors(id,company_id,code,name,license_number,contact_name,contact_phone,contact_email,site_id,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,'Active',?,?)",
        [id, req.user.company_id, d.code.toUpperCase(), d.name, d.licenseNumber || null, d.contactName || null, d.contactPhone || null, d.contactEmail || null, d.siteId || null, req.user.id, now]
      );
      await audit(q, req.user, 'contractor.vendor_created', id);
    });
    res.status(201).json({ id });
  }));

  app.get('/api/contractors/workers', auth, can('attendance.read', 'people.read'), wrap(async (req, res) => {
    const vendorId = req.query.vendorId ? z.string().uuid().parse(req.query.vendorId) : null;
    const where = ['w.company_id=?'];
    const args = [req.user.company_id];
    if (vendorId) { where.push('w.vendor_id=?'); args.push(vendorId); }
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT w.*, v.name AS vendor_name, v.code AS vendor_code, s.name AS site_name
       FROM contractor_workers w
       JOIN contractor_vendors v ON v.id=w.vendor_id AND v.company_id=w.company_id
       LEFT JOIN sites s ON s.id=w.site_id AND s.company_id=w.company_id
       WHERE ${where.join(' AND ')}
       ORDER BY CASE WHEN w.status='Active' THEN 1 ELSE 0 END DESC, w.display_name`,
      args
    );
    res.json(rows.map(r => ({ ...r, daily_rate: Number(r.daily_rate || 0) })));
  }));

  app.post('/api/contractors/workers', auth, can('attendance.write', 'people.write'), wrap(async (req, res) => {
    const d = z.object({
      vendorId: z.string().uuid(),
      gatePassNumber: text(2, 40),
      displayName: text(2, 160),
      skillCategory: z.enum(['Unskilled', 'Semi-Skilled', 'Skilled', 'Highly Skilled', 'Supervisor']).default('Skilled'),
      dailyRate: z.coerce.number().min(0).max(50000).default(0),
      siteId: z.string().uuid().optional().nullable(),
      validUntil: isoDate.optional().or(z.literal('')).default(''),
    }).parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const v = await q('SELECT id FROM contractor_vendors WHERE id=? AND company_id=?', [d.vendorId, req.user.company_id]);
      if (!v.length) throw fail('Contractor vendor not found.', 404);
      const dup = await q('SELECT id FROM contractor_workers WHERE company_id=? AND UPPER(gate_pass_number)=UPPER(?)', [req.user.company_id, d.gatePassNumber]);
      if (dup.length) throw fail(`Gate pass ${d.gatePassNumber} is already assigned.`, 409);
      await q(
        "INSERT INTO contractor_workers(id,company_id,vendor_id,gate_pass_number,display_name,skill_category,daily_rate,site_id,valid_until,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,'Active',?,?)",
        [id, req.user.company_id, d.vendorId, d.gatePassNumber.toUpperCase(), d.displayName, d.skillCategory, d.dailyRate, d.siteId || null, d.validUntil || null, req.user.id, now]
      );
      await audit(q, req.user, 'contractor.worker_created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/contractors/workers/:id', auth, can('attendance.write', 'people.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      status: z.enum(['Active', 'Inactive']).optional(),
      validUntil: isoDate.optional().nullable(),
      dailyRate: z.coerce.number().min(0).max(50000).optional(),
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM contractor_workers WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Contractor worker not found.', 404);
      const cur = rows[0];
      await q(
        'UPDATE contractor_workers SET status=?, valid_until=?, daily_rate=? WHERE id=? AND company_id=?',
        [d.status ?? cur.status, d.validUntil !== undefined ? d.validUntil : cur.valid_until, d.dailyRate ?? cur.daily_rate, id, req.user.company_id]
      );
      await audit(q, req.user, 'contractor.worker_updated', id);
    });
    res.status(204).end();
  }));

  app.get('/api/contractors/muster', auth, can('attendance.read', 'people.read'), wrap(async (req, res) => {
    const from = req.query.from ? isoDate.parse(req.query.from) : new Date().toISOString().slice(0, 10);
    const to = req.query.to ? isoDate.parse(req.query.to) : from;
    const vendorId = req.query.vendorId ? z.string().uuid().parse(req.query.vendorId) : null;
    const where = ['m.company_id=?', 'm.work_date>=?', 'm.work_date<=?'];
    const args = [req.user.company_id, from, to];
    if (vendorId) { where.push('m.vendor_id=?'); args.push(vendorId); }
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT m.*, w.gate_pass_number, w.display_name AS worker_name, w.skill_category, w.daily_rate, v.name AS vendor_name, v.code AS vendor_code, s.name AS site_name
       FROM contractor_muster_logs m
       JOIN contractor_workers w ON w.id=m.worker_id AND w.company_id=m.company_id
       JOIN contractor_vendors v ON v.id=m.vendor_id AND v.company_id=m.company_id
       LEFT JOIN sites s ON s.id=m.site_id AND s.company_id=m.company_id
       WHERE ${where.join(' AND ')}
       ORDER BY m.work_date DESC, v.name, w.display_name`,
      args
    );
    res.json(rows.map(r => {
      const rate = Number(r.daily_rate || 0);
      const factor = r.status === 'Present' ? 1 : r.status === 'Half Day' ? 0.5 : 0;
      return { ...r, hours_worked: Number(r.hours_worked || 0), daily_rate: rate, estimated_cost: Math.round(rate * factor * 100) / 100 };
    }));
  }));

  app.post('/api/contractors/muster', auth, can('attendance.write', 'people.write'), wrap(async (req, res) => {
    const d = z.object({
      workerId: z.string().uuid(),
      workDate: isoDate,
      inTime: z.string().regex(hhmmRe).optional().or(z.literal('')).default('09:00'),
      outTime: z.string().regex(hhmmRe).optional().or(z.literal('')).default('17:30'),
      hoursWorked: z.coerce.number().min(0).max(24).default(8),
      status: z.enum(['Present', 'Half Day', 'Absent']).default('Present'),
      notes: z.string().trim().max(300).optional().default(''),
    }).parse(req.body);
    const now = new Date().toISOString();
    let id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      const workers = await q('SELECT id, vendor_id, site_id, valid_until FROM contractor_workers WHERE id=? AND company_id=?', [d.workerId, req.user.company_id]);
      if (!workers.length) throw fail('Contractor worker not found.', 404);
      const w = workers[0];
      if (w.valid_until && d.workDate > w.valid_until) throw fail(`Gate pass expired on ${w.valid_until}. Renew before logging attendance.`, 409);
      const existing = await q('SELECT id FROM contractor_muster_logs WHERE company_id=? AND worker_id=? AND work_date=?', [req.user.company_id, d.workerId, d.workDate]);
      if (existing.length) {
        id = existing[0].id;
        await q(
          'UPDATE contractor_muster_logs SET in_time=?, out_time=?, hours_worked=?, status=?, notes=?, logged_by=? WHERE id=? AND company_id=?',
          [d.inTime || null, d.outTime || null, d.hoursWorked, d.status, d.notes || null, req.user.id, id, req.user.company_id]
        );
      } else {
        await q(
          'INSERT INTO contractor_muster_logs(id,company_id,worker_id,vendor_id,site_id,work_date,in_time,out_time,hours_worked,status,notes,logged_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [id, req.user.company_id, w.id, w.vendor_id, w.site_id || null, d.workDate, d.inTime || null, d.outTime || null, d.hoursWorked, d.status, d.notes || null, req.user.id, now]
        );
      }
      await audit(q, req.user, 'contractor.muster_logged', `${w.id}:${d.workDate}`);
    });
    res.status(201).json({ id });
  }));

  app.get('/api/contractors/muster.csv', auth, can('attendance.read', 'people.read'), wrap(async (req, res) => {
    const from = req.query.from ? isoDate.parse(req.query.from) : new Date().toISOString().slice(0, 10);
    const to = req.query.to ? isoDate.parse(req.query.to) : from;
    const vendorId = req.query.vendorId ? z.string().uuid().parse(req.query.vendorId) : null;
    const where = ['m.company_id=?', 'm.work_date>=?', 'm.work_date<=?'];
    const args = [req.user.company_id, from, to];
    if (vendorId) { where.push('m.vendor_id=?'); args.push(vendorId); }
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT m.work_date, v.code AS vendor_code, v.name AS vendor_name, w.gate_pass_number, w.display_name, w.skill_category, s.name AS site_name, m.in_time, m.out_time, m.hours_worked, m.status, w.daily_rate, m.notes
       FROM contractor_muster_logs m
       JOIN contractor_workers w ON w.id=m.worker_id AND w.company_id=m.company_id
       JOIN contractor_vendors v ON v.id=m.vendor_id AND v.company_id=m.company_id
       LEFT JOIN sites s ON s.id=m.site_id AND s.company_id=m.company_id
       WHERE ${where.join(' AND ')}
       ORDER BY m.work_date DESC, v.name, w.display_name`,
      args
    );
    const header = ['Work Date', 'Vendor Code', 'Vendor Name', 'Gate Pass', 'Worker Name', 'Skill', 'Site', 'In', 'Out', 'Hours', 'Status', 'Daily Rate', 'Est. Payout', 'Notes'];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      const rate = Number(r.daily_rate || 0);
      const factor = r.status === 'Present' ? 1 : r.status === 'Half Day' ? 0.5 : 0;
      lines.push([r.work_date, r.vendor_code, r.vendor_name, r.gate_pass_number, r.display_name, r.skill_category, r.site_name || '', r.in_time || '', r.out_time || '', r.hours_worked, r.status, rate, Math.round(rate * factor * 100) / 100, r.notes || ''].map(csvCell).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="contractor-muster-${from}-to-${to}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));

  // ── 4. Offline Kiosk Punch Batch Sync ───────────────────────────────────────
  app.post('/api/kiosk/punch/sync', auth, canAtSite('kiosk.manage', 'devices.manage'), wrap(async (req, res) => {
    const body = z.object({
      punches: z.array(z.object({
        clientEventId: text(4, 80),
        siteId: z.string().uuid(),
        employeeNumber: text(1, 64),
        pin: z.string().regex(/^\d{4,6}$/),
        direction: z.enum(['IN', 'OUT']),
        occurredAt: z.string().datetime(),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        accuracyM: z.number().min(0).max(50000).optional(),
        selfieData: z.string().max(180000).nullable().optional(),
      })).min(1).max(30),
    }).parse(req.body);

    const synced = [];
    const duplicates = [];
    const rejected = [];
    const nowIso = new Date().toISOString();

    for (const item of body.punches) {
      try {
        if (req.siteScope && !req.siteScope.includes(item.siteId)) { rejected.push({ clientEventId:item.clientEventId, error:'Not authorized for this site.' }); continue; }
        const sites = await requestScopedDb(db,req.user).query("SELECT id, name, latitude, longitude, geofence_radius_m, require_geofence, require_selfie FROM sites WHERE id=? AND company_id=? AND status='Active'", [item.siteId, req.user.company_id]);
        if (!sites.length) { rejected.push({ clientEventId: item.clientEventId, error: 'Active site not found.' }); continue; }
        const emps = await requestScopedDb(db,req.user).query("SELECT id, employee_number, display_name, kiosk_pin_hash FROM employees WHERE company_id=? AND LOWER(employee_number)=LOWER(?) AND status='Active'", [req.user.company_id, item.employeeNumber]);
        if (!emps.length || !emps[0].kiosk_pin_hash) { rejected.push({ clientEventId: item.clientEventId, error: 'Employee or Kiosk PIN not configured.' }); continue; }
        const emp = emps[0];
        if (!verifyPassword(item.pin, emp.kiosk_pin_hash)) { rejected.push({ clientEventId: item.clientEventId, error: 'Invalid Kiosk PIN.' }); continue; }
        if (item.selfieData && !isSafeImageDataUrl(item.selfieData)) { rejected.push({ clientEventId: item.clientEventId, error: 'Invalid selfie format.' }); continue; }
        if (Number(sites[0].require_selfie) === 1 && !item.selfieData) { rejected.push({ clientEventId: item.clientEventId, error: 'Selfie required by site policy.' }); continue; }

        const punchId = randomUUID();
        let duplicateId = null;
        await requestScopedDb(db,req.user).transaction(async q => {
          // Serialize check-and-insert with other kiosk sync transactions in the company.
          await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
          const dup = await q('SELECT id FROM punches WHERE company_id=? AND employee_id=? AND client_event_id=? LIMIT 1', [req.user.company_id, emp.id, item.clientEventId]);
          if (dup.length) { duplicateId = dup[0].id; return; }
          const geo = evaluateKioskGeofence(sites[0], item);
          await q(
            "INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,latitude,longitude,accuracy_m,geofence_status,distance_m,selfie_data,client_event_id,offline_queued,synced_at,created_at) VALUES(?,?,?,?,?,'Kiosk','Site',?,?,?,?,?,?,?,1,?,?)",
            [punchId, req.user.company_id, emp.id, item.occurredAt, item.direction, geo.latitude, geo.longitude, geo.accuracyM, geo.geofenceStatus, geo.distanceM, item.selfieData || null, item.clientEventId, nowIso, nowIso]
          );
          await audit(q, req.user, 'kiosk.offline_punch_synced', `${emp.employee_number}:${item.direction}`);
        });
        if (duplicateId) duplicates.push({ clientEventId: item.clientEventId, id: duplicateId });
        else synced.push({ clientEventId: item.clientEventId, id: punchId, employeeName: emp.display_name });
      } catch (err) {
        rejected.push({ clientEventId: item.clientEventId, error: String(err?.message || 'Failed to sync punch').slice(0, 140) });
      }
    }

    res.json({
      syncedCount: synced.length,
      duplicateCount: duplicates.length,
      rejectedCount: rejected.length,
      synced,
      duplicates,
      rejected,
    });
  }));
}
