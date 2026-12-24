import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { randomUUID } from 'node:crypto';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';
import {approvalPage} from './modules/attendance/approvalPagination.js';
import { z } from 'zod';
import {checkOvertimeLimits} from './overtime-limits.js';
import { previewShift } from './domain/attendance.js';
import { siteDay } from './domain/site-time.js';
import { triggerTransactionalEvent } from './analytics-alerts.js';
import { CF_SLOTS, maskSensitiveValue } from '../shared/imports/customFieldValidator.js';
import { getExportableCustomFields, isManagerWorkspaceScope } from './modules/customFields/employeeCustomFieldsHelper.js';
import {assertRosterSlotAvailable} from './modules/attendance/rosterSlot.js';
import {validateSwapDestination} from './modules/attendance/swapGuards.js';
import {publishInitialRoster} from './modules/onboarding/initialRoster.js';
import {swapEligible} from './modules/attendance/swapEligibility.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour format).');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
  const d = new Date(s + 'T00:00:00.000Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s;
}, 'Invalid date');

const shiftMasterSchema = z.object({
  code: text(1, 32).transform(v => v.toUpperCase()),
  name: text(1, 150),
  startTime: hhmm,
  endTime: hhmm,
  breakMinutes: z.number().int().min(0).max(240).default(30),
  graceMinutes: z.number().int().min(0).max(180).default(10),
  halfDayMinutes: z.number().int().min(60).max(720).default(240),
  minPresentMinutes: z.number().int().min(120).max(1440).default(420),
  overnight: z.boolean().default(false),
  captureBeforeMinutes: z.number().int().min(0).max(360).default(60),
  captureAfterMinutes: z.number().int().min(0).max(360).default(90),
  minRestHours: z.number().int().min(0).max(24).default(11),
  shiftAllowance: z.coerce.number().min(0).max(50000).default(0),
  allowanceLabel: z.string().trim().max(80).optional().nullable().or(z.literal('').transform(() => null)),
  siteId: z.string().uuid().nullable().optional().or(z.literal('').transform(() => null)),
  punchMode: z.enum(['EVERY_PUNCH', 'FIRST_LAST', 'SINGLE_PUNCH']).optional().default('FIRST_LAST'),
  autoBreakMinutes: z.number().int().min(0).max(240).optional().default(0),
  breakThresholdMinutes: z.number().int().min(60).max(720).optional().default(360),
  geofenceMaxAccuracyM: z.number().int().min(10).max(2000).optional().default(100),
});

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00.000Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function siteLocalToUtc(dateStr, timeStr, zone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const target = Date.UTC(y, m - 1, d, hh, mm, 0);
  let instant = target;
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  for (let i = 0; i < 4; i++) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(instant)).map(x => [x.type, Number(x.value)]));
    const delta = target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    instant += delta;
    if (!delta) return new Date(instant).toISOString();
  }
  return new Date(instant).toISOString();
}

function formulaSafe(value) {
  let s = String(value ?? '');
  if (typeof value !== 'number' && /^[\s\u0000-\u001f]*[=+@-]/.test(s)) s = "'" + s;
  return s;
}



function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function excelCell(value, styleId = 'Default', type = 'String') {
  const safeVal = type === 'Number' ? Number(value || 0) : formulaSafe(value);
  return `<Cell ss:StyleID="${styleId}"><Data ss:Type="${type}">${xmlEscape(safeVal)}</Data></Cell>`;
}

function enumerateDates(from, to) {
  const out = [];
  let cur = from;
  while (cur <= to && out.length < 65) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export function registerShiftMastersAndOutcomes(app, { db, auth, can, canAtSiteRead, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?', [user.id, user.company_id, 'Active']);
    if (!rows.length) throw fail('No active employee is linked to this account.', 403);
    return rows[0].id;
  };

  async function resolveEmployeeSiteZone(q, companyId, employeeId, dateStr, scope) {
    const rows = await q(
      'SELECT s.id AS site_id, s.name AS site_name, COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id AND z.company_id=s.company_id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1), s.time_zone) AS time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)',
      [dateStr, companyId, employeeId, dateStr, dateStr]
    );
    if (rows.length !== 1) throw fail(scope ? 'Employee or site not found.' : 'An unambiguous site assignment is required for this date.', scope ? 404 : 409);
    if (scope && !scope.includes(rows[0].site_id)) throw fail('Employee or site not found.', 404);
    return rows[0];
  }

  async function checkPeriodClosingLock(q, companyId, dateStr) {
    const period = dateStr.slice(0, 7);
    const locks = await q(
      "SELECT d.period, s.state FROM payroll_period_drafts d JOIN payroll_reconciliation s ON s.draft_id=d.id AND s.company_id=d.company_id WHERE d.company_id=? AND s.state IN ('Closing','Sealed') AND d.period=?",
      [companyId, period]
    );
    if (locks.length) throw fail(`Roster changes are locked because period ${period} is ${locks[0].state.toLowerCase()}.`, 409);
  }

  async function assignShiftFromMaster(q, user, { employeeId, date, shiftMasterId, status = 'Published' }, scope = null) {
    await checkPeriodClosingLock(q, user.company_id, date);
    const emp = await q('SELECT id FROM employees WHERE company_id=? AND id=? AND status=?', [user.company_id, employeeId, 'Active']);
    if (!emp.length) throw fail('Employee not found.', 404);
    const masters = await q('SELECT * FROM shift_masters WHERE company_id=? AND id=? AND status=?', [user.company_id, shiftMasterId, 'Active']);
    if (!masters.length) throw fail('Active shift master not found.', 404);
    const master = masters[0];
    const site = await resolveEmployeeSiteZone(q, user.company_id, employeeId, date, scope);
    if (master.site_id && master.site_id !== site.site_id) throw fail('Selected shift master is restricted to a different site.', 409);

    const endDate = Number(master.overnight) || master.end_time <= master.start_time ? addDays(date, 1) : date;
    const shiftStart = siteLocalToUtc(date, master.start_time, site.time_zone);
    const shiftEnd = siteLocalToUtc(endDate, master.end_time, site.time_zone);
    const captureStart = new Date(Date.parse(shiftStart) - Number(master.capture_before_minutes) * 60000).toISOString();
    const captureEnd = new Date(Date.parse(shiftEnd) + Number(master.capture_after_minutes) * 60000).toISOString();

    const w = siteDay(date, site.time_zone);
    if (shiftStart < w.from || shiftStart >= w.to) throw fail('Shift start must fall on the roster date in the site time zone.', 400);

    // Check approved leave conflict
    const leaves = await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?', [user.company_id, employeeId, 'Approved', date, date]);
    if (leaves.length) throw fail(`Employee has approved leave on ${date}.`, 409);

    // Check overlap
    const clashes = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND (shift_date=? OR (capture_start<? AND capture_end>?))', [user.company_id, employeeId, date, captureEnd, captureStart]);
    if (clashes.length) throw fail(`A roster or capture window already overlaps on ${date}.`, 409);
    await assertRosterSlotAvailable(q,user.company_id,employeeId,date);

    // Check minimum rest hours against adjacent shifts
    const minRestMs = Number(master.min_rest_hours || 0) * 3600000;
    if (minRestMs > 0) {
      const prev = await q('SELECT shift_end FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_end<=? ORDER BY shift_end DESC LIMIT 1', [user.company_id, employeeId, shiftStart]);
      if (prev.length && Date.parse(shiftStart) - Date.parse(prev[0].shift_end) < minRestMs) {
        throw fail(`Insufficient rest between shifts (requires at least ${master.min_rest_hours} hours).`, 409);
      }
      const next = await q('SELECT shift_start FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_start>=? ORDER BY shift_start ASC LIMIT 1', [user.company_id, employeeId, shiftEnd]);
      if (next.length && Date.parse(next[0].shift_start) - Date.parse(shiftEnd) < minRestMs) {
        throw fail(`Insufficient rest before the next scheduled shift (requires at least ${master.min_rest_hours} hours).`, 409);
      }
    }

    const id = randomUUID();
    await q(
      'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, user.company_id, employeeId, date, shiftStart, shiftEnd, captureStart, captureEnd, Number(master.grace_minutes), new Date().toISOString(), user.id, master.id, Number(master.version), status, Number(master.break_minutes), Number(master.half_day_minutes), Number(master.min_present_minutes)]
    );
    await audit(q, user, 'roster.assigned', id);
    return id;
  }

  // ---------- 1. Shift Masters (versioned) ----------
  app.get('/api/shifts/masters', auth, wrap(async (req, res) => {
    const canManage = req.user.permissions.includes('attendance.read') || req.user.permissions.includes('people.read') || req.user.roles.includes('manager') || Object.values(req.user.sitePermissions || {}).some(v => v.length > 0);
    if (!canManage) throw fail('Not authorized to view shift masters.', 403);
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT m.*, s.name AS site_name FROM shift_masters m LEFT JOIN sites s ON s.id=m.site_id AND s.company_id=m.company_id WHERE m.company_id=? ORDER BY m.status, m.code, m.version DESC',
      [req.user.company_id]
    );
    res.json(rows);
  }));

  app.post('/api/shifts/masters', auth, can('attendance.write'), wrap(async (req, res) => {
    const d = shiftMasterSchema.parse(req.body);
    if (d.halfDayMinutes > d.minPresentMinutes) throw fail('Half-day threshold cannot exceed minimum present minutes.', 400);
    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      if (d.siteId) {
        const s = await q('SELECT id FROM sites WHERE id=? AND company_id=? AND status=?', [d.siteId, req.user.company_id, 'Active']);
        if (!s.length) throw fail('Site not found.', 404);
      }
      const existing = await q('SELECT MAX(version) AS v FROM shift_masters WHERE company_id=? AND code=?', [req.user.company_id, d.code]);
      const version = Number(existing[0]?.v || 0) + 1;
      if (version > 1) {
        await q("UPDATE shift_masters SET status='Superseded' WHERE company_id=? AND code=? AND status='Active'", [req.user.company_id, d.code]);
      }
      await q(
        'INSERT INTO shift_masters(id,company_id,code,version,name,start_time,end_time,break_minutes,grace_minutes,half_day_minutes,min_present_minutes,overnight,capture_before_minutes,capture_after_minutes,min_rest_hours,shift_allowance,allowance_label,site_id,punch_mode,auto_break_minutes,break_threshold_minutes,geofence_max_accuracy_m,row_version,status,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, req.user.company_id, d.code, version, d.name, d.startTime, d.endTime, d.breakMinutes, d.graceMinutes, d.halfDayMinutes, d.minPresentMinutes, d.overnight ? 1 : 0, d.captureBeforeMinutes, d.captureAfterMinutes, d.minRestHours, Math.round((Number(d.shiftAllowance) || 0) * 100) / 100, d.allowanceLabel || null, d.siteId || null, d.punchMode, d.autoBreakMinutes, d.breakThresholdMinutes, d.geofenceMaxAccuracyM, 1, 'Active', new Date().toISOString(), req.user.id]
      );
      await audit(q, req.user, version > 1 ? 'shift.version_created' : 'shift.created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/shifts/masters/:id', auth, can('attendance.write'), wrap(async (req, res) => {
    const d = z.object({ status: z.enum(['Active', 'Inactive']) }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT id FROM shift_masters WHERE id=? AND company_id=?', [req.params.id, req.user.company_id]);
      if (!rows.length) throw fail('Shift master not found.', 404);
      await q('UPDATE shift_masters SET status=? WHERE id=? AND company_id=?', [d.status, req.params.id, req.user.company_id]);
      await audit(q, req.user, 'shift.status_changed', req.params.id);
    });
    res.status(204).end();
  }));

  app.delete('/api/shifts/masters/:id', auth, can('attendance.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT id, name, code FROM shift_masters WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Shift master not found.', 404);
      const used = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND shift_master_id=? LIMIT 1', [c, id]);
      if (used.length) throw fail(`Cannot delete "${rows[0].name}" (${rows[0].code}) because rosters reference it. Deactivate it instead.`, 409);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_shift_master ?, ?', [id, c]);
      else await q('DELETE FROM shift_masters WHERE id=? AND company_id=?', [id, c]);
      await audit(q, req.user, 'shift.deleted', id);
    });
    res.status(204).end();
  }));

  // ---------- 2. Team / Admin Roster Planner ----------
  async function verifyRosterPlannerScope(q, user, employeeIds) {
    if (user.permissions.includes('attendance.write')) return { scope: null };
    const siteWrite = user.sitePermissions?.['attendance.write'];
    if (siteWrite && siteWrite.length) return { scope: siteWrite };
    if (user.roles.includes('manager')) {
      const me = await linked(q, user);
      const reports = await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND manager_employee_id=?', [user.company_id, me]);
      const set = new Set(reports.map(r => r.employee_id));
      for (const id of employeeIds) {
        if (!set.has(id)) throw fail('Managers can only plan rosters for their direct reports.', 403);
      }
      return { scope: null, managerOnly: true, reportSet: set };
    }
    throw fail('Not authorized to manage rosters.', 403);
  }

  async function loadTeamRosterGrid(req, maxSpanDays = 35) {
    const from = isoDate.parse(req.query.from), to = isoDate.parse(req.query.to);
    if (to < from || Date.parse(to) - Date.parse(from) > maxSpanDays * 86400000) {
      throw fail(`Select a range of up to ${maxSpanDays} days.`, 400);
    }
    const siteIdFilter = typeof req.query.siteId === 'string' && req.query.siteId.trim() ? z.string().uuid().parse(req.query.siteId.trim()) : null;
    const deptIdFilter = typeof req.query.departmentId === 'string' && req.query.departmentId.trim() ? req.query.departmentId.trim() : null;
    if (deptIdFilter && deptIdFilter !== 'unassigned') z.string().uuid().parse(deptIdFilter);
    const searchQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLowerCase() : '';
    const c = req.user.company_id;
    let rawEmployees = [];
    const isAdmin = req.user.permissions.includes('attendance.read');
    const isManager = req.user.roles.includes('manager');
    const siteReadScope = req.user.sitePermissions?.['attendance.read'] || [];
    if (!isAdmin && !isManager && !siteReadScope.length) {
      throw fail('Not authorized to view team rosters.', 403);
    }
    if (req.query.scope === 'team' || (!isAdmin && !siteReadScope.length && isManager)) {
      const me = await linked(requestScopedDb(db,req.user).query, req.user);
      rawEmployees = await requestScopedDb(db,req.user).query(
        "SELECT e.id,e.employee_number,e.display_name,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.effective_from FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status='Active' ORDER BY e.display_name, a.effective_from DESC",
        [to, from, c, me]
      );
    } else if (!isAdmin && siteReadScope.length) {
      const marks = siteReadScope.map(() => '?').join(',');
      rawEmployees = await requestScopedDb(db,req.user).query(
        `SELECT e.id,e.employee_number,e.display_name,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.effective_from FROM employees e JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id WHERE e.company_id=? AND e.status='Active' AND a.site_id IN (${marks}) ORDER BY e.display_name, a.effective_from DESC LIMIT 400`,
        [to, from, c, ...siteReadScope]
      );
    } else {
      rawEmployees = await requestScopedDb(db,req.user).query(
        "SELECT e.id,e.employee_number,e.display_name,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.effective_from FROM employees e LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id WHERE e.company_id=? AND e.status='Active' ORDER BY e.display_name, a.effective_from DESC LIMIT 400",
        [to, from, c]
      );
    }
    const seen = new Set();
    const allEmployees = [];
    for (const row of rawEmployees) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      allEmployees.push({
        id: row.id,
        employee_number: row.employee_number,
        display_name: row.display_name,
        site_id: row.site_id || null,
        site_name: row.site_name || null,
        department_id: row.department_id || null,
        department_name: row.department_name || null,
      });
    }
    const [orgSites, orgDepts] = await Promise.all([
      requestScopedDb(db,req.user).query("SELECT id,name FROM sites WHERE company_id=? AND status='Active' ORDER BY name", [c]),
      requestScopedDb(db,req.user).query("SELECT id,name FROM org_masters WHERE company_id=? AND kind='department' AND status='Active' ORDER BY name", [c])
    ]);
    const siteMap = new Map(orgSites.map(s => [s.id, s.name]));
    const deptMap = new Map(orgDepts.map(d => [d.id, d.name]));
    for (const e of allEmployees) {
      if (e.site_id && e.site_name) siteMap.set(e.site_id, e.site_name);
      if (e.department_id && e.department_name) deptMap.set(e.department_id, e.department_name);
    }
    const sites = [...siteMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const departments = [...deptMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

    const employees = allEmployees.filter(e => {
      if (siteIdFilter && e.site_id !== siteIdFilter) return false;
      if (deptIdFilter === 'unassigned' && e.department_id !== null) return false;
      if (deptIdFilter && deptIdFilter !== 'unassigned' && e.department_id !== deptIdFilter) return false;
      if (searchQ && !`${e.display_name} ${e.employee_number} ${e.site_name || ''} ${e.department_name || ''}`.toLowerCase().includes(searchQ)) return false;
      return true;
    });
    const ids = employees.map(e => e.id);
    if (!ids.length) return { from, to, employees: [], sites, departments, rosters: [], leaves: [], holidays: [] };
    const marks = ids.map(() => '?').join(',');
    const [rosters, leaves, holidays] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT r.id,r.employee_id,r.shift_date,r.shift_start,r.shift_end,r.grace_minutes,r.shift_master_id,r.shift_version,r.status,m.code AS shift_code,m.name AS shift_name,m.start_time,m.end_time,m.overnight FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.employee_id IN (${marks}) AND r.shift_date>=? AND r.shift_date<=? ORDER BY r.shift_date`,
        [c, ...ids, from, to]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT employee_id,start_date,end_date,status FROM leave_requests WHERE company_id=? AND employee_id IN (${marks}) AND status='Approved' AND start_date<=? AND end_date>=?`,
        [c, ...ids, to, from]
      ),
      requestScopedDb(db,req.user).query('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?', [c, from, to]),
    ]);
    return { from, to, employees, sites, departments, rosters, leaves, holidays };
  }

  function buildRosterExportMatrix(grid) {
    const dates = enumerateDates(grid.from, grid.to);
    const holidayMap = new Map((grid.holidays || []).map(h => [h.holiday_date, h.name]));
    const rosterByEmpDate = new Map();
    for (const r of grid.rosters || []) {
      const k = `${r.employee_id}|${r.shift_date}`;
      if (!rosterByEmpDate.has(k)) rosterByEmpDate.set(k, []);
      rosterByEmpDate.get(k).push(r);
    }
    const leavesByEmp = new Map();
    for (const l of grid.leaves || []) {
      if (!leavesByEmp.has(l.employee_id)) leavesByEmp.set(l.employee_id, []);
      leavesByEmp.get(l.employee_id).push(l);
    }

    const dailyCoverage = dates.map(date => ({
      date,
      weekday: new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      holiday: holidayMap.get(date) || '',
      scheduled: 0,
      published: 0,
      draft: 0,
      leave: 0,
      unassigned: 0,
    }));

    const rows = grid.employees.map(emp => {
      const empLeaves = leavesByEmp.get(emp.id) || [];
      let assigned = 0, published = 0, draft = 0, leaveDays = 0;
      const cells = dates.map((date, idx) => {
        const onLeave = empLeaves.some(l => l.start_date <= date && l.end_date >= date);
        const dayRosters = rosterByEmpDate.get(`${emp.id}|${date}`) || [];
        const hol = holidayMap.get(date);
        if (onLeave) {
          leaveDays++;
          dailyCoverage[idx].leave++;
          return { text: 'LEAVE', kind: 'leave' };
        }
        if (dayRosters.length) {
          assigned += dayRosters.length;
          const hasPub = dayRosters.some(r => r.status === 'Published');
          const hasDraft = dayRosters.some(r => r.status === 'Draft');
          if (hasPub) { published++; dailyCoverage[idx].published++; }
          if (hasDraft) { draft++; dailyCoverage[idx].draft++; }
          dailyCoverage[idx].scheduled++;
          const text = dayRosters.map(r => {
            const label = r.shift_code || r.shift_name || 'SHIFT';
            const timing = r.start_time && r.end_time
              ? `${r.start_time}-${r.end_time}${Number(r.overnight) ? '+1d' : ''}`
              : `${String(r.shift_start).slice(11, 16)}-${String(r.shift_end).slice(11, 16)}`;
            return `${label} (${timing})${r.status === 'Draft' ? ' [Draft]' : ''}`;
          }).join('; ');
          return { text, kind: hasDraft && !hasPub ? 'draft' : 'published' };
        }
        if (hol) {
          return { text: `HOLIDAY (${hol})`, kind: 'holiday' };
        }
        dailyCoverage[idx].unassigned++;
        return { text: '-', kind: 'empty' };
      });
      return { emp, cells, assigned, published, draft, leaveDays };
    });

    return { dates, dailyCoverage, rows };
  }

  app.get('/api/rosters/team-grid', auth, wrap(async (req, res) => {
    const grid = await loadTeamRosterGrid(req, 35);
    res.json(grid);
  }));

  app.get('/api/rosters/export.csv', auth, wrap(async (req, res) => {
    const grid = await loadTeamRosterGrid(req, 62);
    const { dates, rows } = buildRosterExportMatrix(grid);
    const header = [
      'Employee Code', 'Employee Name', 'Site', 'Department',
      ...dates.map(d => `${d} (${new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })})`),
      'Assigned Shifts', 'Published Shifts', 'Draft Shifts', 'Leave Days'
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      lines.push([
        r.emp.employee_number,
        r.emp.display_name,
        r.emp.site_name || '',
        r.emp.department_name || '',
        ...r.cells.map(c => c.text),
        r.assigned,
        r.published,
        r.draft,
        r.leaveDays,
      ].map(csvCell).join(','));
    }
    await audit(requestScopedDb(db,req.user).query, req.user, 'roster.exported_csv', `${grid.from}:${grid.to}`);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="inattend-roster-${grid.from}-to-${grid.to}.csv"`);
    res.send('\uFEFF' + lines.join('\r\n') + '\r\n');
  }));

  app.get('/api/rosters/export.xls', auth, wrap(async (req, res) => {
    const grid = await loadTeamRosterGrid(req, 62);
    const { dates, dailyCoverage, rows } = buildRosterExportMatrix(grid);
    const styleByKind = { published: 'Published', draft: 'Draft', leave: 'Leave', holiday: 'Holiday', empty: 'Muted' };
    const rosterRowsXml = [
      `<Row ss:Height="24"><Cell ss:StyleID="Title" ss:MergeAcross="${dates.length + 7}"><Data ss:Type="String">${xmlEscape(`InAttend Shift Roster (${grid.from} to ${grid.to}) · ${rows.length} Employee(s)`)}</Data></Cell></Row>`,
      `<Row ss:Height="22">${[
        'Employee Code', 'Employee Name', 'Site', 'Department',
        ...dates.map(d => `${d} (${new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })})`),
        'Assigned', 'Published', 'Draft', 'Leave'
      ].map(h => excelCell(h, 'Header')).join('')}</Row>`,
      ...rows.map(r => `<Row>${[
        excelCell(r.emp.employee_number, 'Mono'),
        excelCell(r.emp.display_name, 'Bold'),
        excelCell(r.emp.site_name || '', 'Default'),
        excelCell(r.emp.department_name || '', 'Default'),
        ...r.cells.map(c => excelCell(c.text, styleByKind[c.kind] || 'Default')),
        excelCell(r.assigned, 'Num', 'Number'),
        excelCell(r.published, 'Num', 'Number'),
        excelCell(r.draft, 'Num', 'Number'),
        excelCell(r.leaveDays, 'Num', 'Number'),
      ].join('')}</Row>`),
    ].join('\n');

    const coverageRowsXml = [
      `<Row ss:Height="22">${['Date', 'Day', 'Holiday', 'Scheduled', 'Published', 'Draft', 'On Leave', 'Unassigned'].map(h => excelCell(h, 'Header')).join('')}</Row>`,
      ...dailyCoverage.map(d => `<Row>${[
        excelCell(d.date, 'Mono'),
        excelCell(d.weekday, 'Default'),
        excelCell(d.holiday, d.holiday ? 'Holiday' : 'Muted'),
        excelCell(d.scheduled, 'Num', 'Number'),
        excelCell(d.published, 'Num', 'Number'),
        excelCell(d.draft, 'Num', 'Number'),
        excelCell(d.leave, 'Num', 'Number'),
        excelCell(d.unassigned, 'Num', 'Number'),
      ].join('')}</Row>`),
    ].join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/></Style>
  <Style ss:ID="Title"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="12" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0B1329" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Header"><Alignment ss:Vertical="Center" ss:WrapText="1"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Bold"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/></Style>
  <Style ss:ID="Mono"><Alignment ss:Vertical="Center"/><Font ss:FontName="Consolas" ss:Size="10" ss:Color="#334155"/></Style>
  <Style ss:ID="Num"><Alignment ss:Horizontal="Right" ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/></Style>
  <Style ss:ID="Published"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F766E"/><Interior ss:Color="#CCFBF1" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Draft"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#B45309"/><Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Leave"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#1D4ED8"/><Interior ss:Color="#DBEAFE" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Holiday"><Alignment ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#6D28D9"/><Interior ss:Color="#EDE9FE" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Muted"><Alignment ss:Horizontal="Center" ss:Vertical="Center"/><Font ss:FontName="Calibri" ss:Size="10" ss:Color="#94A3B8"/></Style>
 </Styles>
 <Worksheet ss:Name="Shift Roster">
  <Table>
   <Column ss:Width="88"/><Column ss:Width="150"/><Column ss:Width="115"/><Column ss:Width="115"/>
   ${dates.map(() => '<Column ss:Width="112"/>').join('')}
   <Column ss:Width="65"/><Column ss:Width="65"/><Column ss:Width="60"/><Column ss:Width="60"/>
   ${rosterRowsXml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Daily Coverage">
  <Table>
   <Column ss:Width="90"/><Column ss:Width="55"/><Column ss:Width="140"/><Column ss:Width="75"/><Column ss:Width="75"/><Column ss:Width="65"/><Column ss:Width="75"/><Column ss:Width="80"/>
   ${coverageRowsXml}
  </Table>
 </Worksheet>
</Workbook>`;

    await audit(requestScopedDb(db,req.user).query, req.user, 'roster.exported_xls', `${grid.from}:${grid.to}`);
    res.set('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="inattend-roster-${grid.from}-to-${grid.to}.xls"`);
    res.send(xml);
  }));

  app.post('/api/rosters/initial', auth, wrap(async (req, res) => {
    const d=z.object({employeeId:z.string().uuid(),shiftMasterId:z.string().uuid(),startDate:isoDate}).strict().parse(req.body);
    const created=await requestScopedDb(db,req.user).transaction(async q=>{
      if(!req.user.permissions.includes('attendance.write'))throw fail('Attendance administrator permission is required to publish rosters.',403);
      const employees=await q('SELECT id FROM employees WHERE company_id=? AND id=? AND status=?',[req.user.company_id,d.employeeId,'Active']);
      if(!employees.length)throw fail('Employee not found.',404);
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const count=await publishInitialRoster(q,{company:req.user.company_id,employeeId:d.employeeId,shiftId:d.shiftMasterId,startDate:d.startDate,user:req.user,siteScope:req.siteScope});
      if(count)await audit(q,req.user,'roster.initial_published',d.employeeId);
      return count;
    });
    res.status(201).json({created});
  }));

  app.post('/api/rosters/from-master', auth, wrap(async (req, res) => {
    const d = z.object({
      employeeId: z.string().uuid(),
      dates: z.array(isoDate).min(1).max(31),
      shiftMasterId: z.string().uuid(),
      status: z.enum(['Draft', 'Published']).default('Draft'),
    }).parse(req.body);
    const created = [];
    await requestScopedDb(db,req.user).transaction(async q => {
      const { scope } = await verifyRosterPlannerScope(q, req.user, [d.employeeId]);
      await q('UPDATE companies SET name=name WHERE id=?', [req.user.company_id]);
      for (const date of d.dates) {
        created.push(await assignShiftFromMaster(q, req.user, { employeeId: d.employeeId, date, shiftMasterId: d.shiftMasterId, status: d.status }, scope));
      }
    });
    if (d.status === 'Published' && created.length > 0) {
      const empRows = await requestScopedDb(db,req.user).query('SELECT display_name, email FROM employees WHERE id=? AND company_id=?', [d.employeeId, req.user.company_id]);
      triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'roster_published', {
        tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
        subject: `Shift roster published (${d.dates[0]} to ${d.dates[d.dates.length - 1]})`,
        summary: `${created.length} published shift(s) assigned for ${empRows[0]?.display_name || 'employee'}.`,
        recipientEmail: empRows[0]?.email || undefined,
        payload: { employeeId: d.employeeId, count: created.length, dates: d.dates },
      }).catch(() => {});
    }
    res.status(201).json({ created: created.length, ids: created });
  }));

  app.post('/api/rosters/publish', auth, wrap(async (req, res) => {
    const d = z.object({ from: isoDate, to: isoDate, employeeIds: z.array(z.string().uuid()).optional() }).parse(req.body);
    let published = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      let targetIds = d.employeeIds;
      if (!req.user.permissions.includes('attendance.write')) {
        if (!req.user.roles.includes('manager')) throw fail('Not authorized to publish rosters.', 403);
        const me = await linked(q, req.user);
        const reports = (await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND manager_employee_id=?', [c, me])).map(r => r.employee_id);
        targetIds = targetIds ? targetIds.filter(id => reports.includes(id)) : reports;
      }
      const drafts = targetIds?.length
        ? await q(`SELECT r.id,r.employee_id,r.shift_date,r.shift_start,r.shift_end,m.min_rest_hours FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.status='Draft' AND r.shift_date>=? AND r.shift_date<=? AND r.employee_id IN (${targetIds.map(() => '?').join(',')}) ORDER BY r.shift_date ASC`, [c, d.from, d.to, ...targetIds])
        : await q("SELECT r.id,r.employee_id,r.shift_date,r.shift_start,r.shift_end,m.min_rest_hours FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.status='Draft' AND r.shift_date>=? AND r.shift_date<=? ORDER BY r.shift_date ASC", [c, d.from, d.to]);
      for (const r of drafts) {
        await checkPeriodClosingLock(q, c, r.shift_date);
        const leaves = await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?', [c, r.employee_id, 'Approved', r.shift_date, r.shift_date]);
        if (leaves.length) throw fail(`Cannot publish ${r.shift_date}: employee has approved leave.`, 409);
        const restHrs = r.min_rest_hours !== null && r.min_rest_hours !== undefined ? Number(r.min_rest_hours) : 10;
        if (restHrs > 0) {
          const minRestMs = restHrs * 3600000;
          const prev = await q('SELECT shift_end FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND shift_end<=? ORDER BY shift_end DESC LIMIT 1', [c, r.employee_id, r.id, r.shift_start]);
          if (prev.length && Date.parse(r.shift_start) - Date.parse(prev[0].shift_end) < minRestMs) {
            throw fail(`Cannot publish ${r.shift_date}: rest gap is below ${restHrs} hours from previous shift.`, 409);
          }
          const next = await q('SELECT shift_start FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND shift_start>=? ORDER BY shift_start ASC LIMIT 1', [c, r.employee_id, r.id, r.shift_end]);
          if (next.length && Date.parse(next[0].shift_start) - Date.parse(r.shift_end) < minRestMs) {
            throw fail(`Cannot publish ${r.shift_date}: rest gap is below ${restHrs} hours before next shift.`, 409);
          }
        }
        await q("UPDATE shift_rosters SET status='Published' WHERE id=? AND company_id=?", [r.id, c]);
        await audit(q, req.user, 'roster.published', r.id);
        published++;
      }
    });
    if (published > 0) {
      triggerTransactionalEvent(requestScopedDb(db,req.user), req.user.company_id, 'roster_published', {
        tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
        subject: `Team shift roster published (${d.from} to ${d.to})`,
        summary: `${published} draft shift roster slot(s) published for ${d.from} to ${d.to} by ${req.user.display_name || req.user.username}.`,
        payload: { from: d.from, to: d.to, published },
      }).catch(() => {});
    }
    res.json({ published });
  }));

  app.post('/api/rosters/copy-week', auth, wrap(async (req, res) => {
    const d = z.object({
      sourceWeekStart: isoDate,
      targetWeekStart: isoDate,
      employeeIds: z.array(z.string().uuid()).min(1).max(100),
      status: z.enum(['Draft', 'Published']).default('Draft'),
    }).parse(req.body);
    if (d.sourceWeekStart === d.targetWeekStart) throw fail('Target week must differ from source week.', 400);
    const sourceEnd = addDays(d.sourceWeekStart, 6);
    const diffDays = Math.round((Date.parse(d.targetWeekStart + 'T00:00:00Z') - Date.parse(d.sourceWeekStart + 'T00:00:00Z')) / 86400000);
    let copied = 0, skipped = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const { scope } = await verifyRosterPlannerScope(q, req.user, d.employeeIds);
      const c = req.user.company_id;
      const marks = d.employeeIds.map(() => '?').join(',');
      const sourceRows = await q(
        `SELECT * FROM active_shift_rosters WHERE company_id=? AND employee_id IN (${marks}) AND shift_date>=? AND shift_date<=? ORDER BY shift_date`,
        [c, ...d.employeeIds, d.sourceWeekStart, sourceEnd]
      );
      for (const r of sourceRows) {
        const targetDate = addDays(r.shift_date, diffDays);
        try {
          if (r.shift_master_id) {
            await assignShiftFromMaster(q, req.user, { employeeId: r.employee_id, date: targetDate, shiftMasterId: r.shift_master_id, status: d.status }, scope);
          } else {
            await checkPeriodClosingLock(q, c, targetDate);
            const shiftStart = new Date(Date.parse(r.shift_start) + diffDays * 86400000).toISOString();
            const shiftEnd = new Date(Date.parse(r.shift_end) + diffDays * 86400000).toISOString();
            const captureStart = new Date(Date.parse(r.capture_start) + diffDays * 86400000).toISOString();
            const captureEnd = new Date(Date.parse(r.capture_end) + diffDays * 86400000).toISOString();
            const clash = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND (shift_date=? OR (capture_start<? AND capture_end>?))', [c, r.employee_id, targetDate, captureEnd, captureStart]);
            if (clash.length) { skipped++; continue; }
            const id = randomUUID();
            await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [id, c, r.employee_id, targetDate, shiftStart, shiftEnd, captureStart, captureEnd, Number(r.grace_minutes), new Date().toISOString(), req.user.id, d.status, Number(r.break_minutes || 0), Number(r.half_day_minutes || 240), Number(r.min_present_minutes || 420)]);
            await audit(q, req.user, 'roster.copied', id);
          }
          copied++;
        } catch {
          skipped++;
        }
      }
    });
    res.json({ copied, skipped });
  }));

  app.post('/api/rosters/copy-month', auth, wrap(async (req, res) => {
    const ym = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM month format.');
    const d = z.object({
      sourceMonth: ym,
      targetMonth: ym,
      employeeIds: z.array(z.string().uuid()).min(1).max(200),
      status: z.enum(['Draft', 'Published']).default('Draft'),
    }).parse(req.body);
    if (d.sourceMonth === d.targetMonth) throw fail('Target month must differ from source month.', 400);
    const [sy, sm] = d.sourceMonth.split('-').map(Number);
    const [ty, tm] = d.targetMonth.split('-').map(Number);
    const srcDays = new Date(Date.UTC(sy, sm, 0)).getUTCDate();
    const tgtDays = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    const sourceStart = `${d.sourceMonth}-01`;
    const sourceEnd = `${d.sourceMonth}-${String(srcDays).padStart(2, '0')}`;
    let copied = 0, skipped = 0;
    await requestScopedDb(db,req.user).transaction(async q => {
      const { scope } = await verifyRosterPlannerScope(q, req.user, d.employeeIds);
      const c = req.user.company_id;
      const marks = d.employeeIds.map(() => '?').join(',');
      const sourceRows = await q(
        `SELECT * FROM active_shift_rosters WHERE company_id=? AND employee_id IN (${marks}) AND shift_date>=? AND shift_date<=? ORDER BY shift_date`,
        [c, ...d.employeeIds, sourceStart, sourceEnd]
      );
      for (const r of sourceRows) {
        const dayNum = Number(r.shift_date.slice(8, 10));
        if (dayNum > tgtDays) { skipped++; continue; }
        const targetDate = `${d.targetMonth}-${String(dayNum).padStart(2, '0')}`;
        const diffDays = Math.round((Date.parse(targetDate + 'T00:00:00Z') - Date.parse(r.shift_date + 'T00:00:00Z')) / 86400000);
        try {
          if (r.shift_master_id) {
            await assignShiftFromMaster(q, req.user, { employeeId: r.employee_id, date: targetDate, shiftMasterId: r.shift_master_id, status: d.status }, scope);
          } else {
            await checkPeriodClosingLock(q, c, targetDate);
            const shiftStart = new Date(Date.parse(r.shift_start) + diffDays * 86400000).toISOString();
            const shiftEnd = new Date(Date.parse(r.shift_end) + diffDays * 86400000).toISOString();
            const captureStart = new Date(Date.parse(r.capture_start) + diffDays * 86400000).toISOString();
            const captureEnd = new Date(Date.parse(r.capture_end) + diffDays * 86400000).toISOString();
            const clash = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND (shift_date=? OR (capture_start<? AND capture_end>?))', [c, r.employee_id, targetDate, captureEnd, captureStart]);
            if (clash.length) { skipped++; continue; }
            const id = randomUUID();
            await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [id, c, r.employee_id, targetDate, shiftStart, shiftEnd, captureStart, captureEnd, Number(r.grace_minutes), new Date().toISOString(), req.user.id, d.status, Number(r.break_minutes || 0), Number(r.half_day_minutes || 240), Number(r.min_present_minutes || 420)]);
            await audit(q, req.user, 'roster.copied', id);
          }
          copied++;
        } catch {
          skipped++;
        }
      }
    });
    res.json({ copied, skipped });
  }));

  app.get('/api/rosters/:id/revisions', auth, wrap(async (req, res) => {
    const canRead = req.user.permissions.includes('attendance.read') || req.user.roles.includes('manager');
    if (!canRead) throw fail('Not authorized.', 403);
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT r.id,r.before_data,r.after_data,r.reason,r.created_at,u.display_name AS actor_name FROM shift_roster_revisions r LEFT JOIN users u ON u.id=r.actor_id WHERE r.company_id=? AND r.roster_id=? ORDER BY r.created_at DESC',
      [req.user.company_id, req.params.id]
    );
    res.json(rows);
  }));

  // ---------- 3. Employee Shift Swaps (colleague consent + manager approval) ----------
  app.get('/api/self/published-rosters', auth, wrap(async (req, res) => {
    const me = await linked(requestScopedDb(db,req.user).query, req.user);
    const today = new Date().toISOString().slice(0, 10);
    const to = addDays(today, 30);
    const now = Date.now(), nowIso = new Date(now).toISOString();
    const mine = await requestScopedDb(db,req.user).query(
      "SELECT r.id,r.shift_date,r.shift_start,r.shift_end,r.capture_start,r.status,m.code AS shift_code,m.name AS shift_name,m.start_time,m.end_time FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.employee_id=? AND r.status='Published' AND r.shift_date>=? AND r.shift_date<=? ORDER BY r.shift_date",
      [req.user.company_id, me, today, to]
    );
    // Colleagues in the same company with published future rosters (for swap requests)
    const colleagues = await requestScopedDb(db,req.user).query(
      "SELECT r.id,r.employee_id,e.display_name,r.shift_date,r.shift_start,r.shift_end,r.capture_start,m.code AS shift_code,m.name AS shift_name FROM active_shift_rosters r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.employee_id<>? AND r.status='Published' AND r.shift_date>=? AND r.shift_date<=? AND r.capture_start>? AND e.status='Active' ORDER BY r.shift_date,e.display_name LIMIT 150",
      [req.user.company_id, me, today, to, nowIso]
    );
    res.json({mine:mine.map(r=>({...r,swap_eligible:swapEligible(r.capture_start,now)})),colleagues:colleagues.map(r=>({...r,swap_eligible:swapEligible(r.capture_start,now)}))});
  }));

  app.get('/api/self/swaps', auth, wrap(async (req, res) => {
    const me = await linked(requestScopedDb(db,req.user).query, req.user);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT s.*, re.display_name AS requester_name, ce.display_name AS colleague_name,
        rr.shift_date AS requester_date, rr.shift_start AS requester_start, rr.shift_end AS requester_end,
        cr.shift_date AS colleague_date, cr.shift_start AS colleague_start, cr.shift_end AS colleague_end
       FROM shift_swap_requests s
       JOIN employees re ON re.id=s.requester_employee_id
       JOIN employees ce ON ce.id=s.colleague_employee_id
       JOIN active_shift_rosters rr ON rr.id=s.requester_roster_id
       JOIN active_shift_rosters cr ON cr.id=s.colleague_roster_id
       WHERE s.company_id=? AND (s.requester_employee_id=? OR s.colleague_employee_id=?)
       ORDER BY s.created_at DESC LIMIT 100`,
      [req.user.company_id, me, me]
    );
    res.json(rows.map(r => ({ ...r, role: r.requester_employee_id === me ? 'requester' : 'colleague' })));
  }));

  app.post('/api/self/swaps', auth, wrap(async (req, res) => {
    const d = z.object({ requesterRosterId: z.string().uuid(), colleagueRosterId: z.string().uuid(), reason: text(1, 500) }).parse(req.body);
    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      const me = await linked(q, req.user), c = req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const myR = await q("SELECT * FROM active_shift_rosters WHERE id=? AND company_id=? AND employee_id=? AND status='Published'", [d.requesterRosterId, c, me]);
      if (!myR.length) throw fail('Your published shift was not found.', 404);
      const colR = await q("SELECT * FROM active_shift_rosters WHERE id=? AND company_id=? AND status='Published'", [d.colleagueRosterId, c]);
      if (!colR.length) throw fail('Colleague shift not found.', 404);
      if (colR[0].employee_id === me) throw fail('Choose a colleague shift to swap with.', 400);
      if (Date.parse(myR[0].capture_start) <= Date.now() || Date.parse(colR[0].capture_start) <= Date.now()) {
        throw fail('Only future shifts can be swapped.', 409);
      }
      const pending = await q(
        "SELECT id FROM shift_swap_requests WHERE company_id=? AND status IN ('PendingColleague','PendingManager') AND (requester_roster_id IN (?,?) OR colleague_roster_id IN (?,?))",
        [c, d.requesterRosterId, d.colleagueRosterId, d.requesterRosterId, d.colleagueRosterId]
      );
      if (pending.length) throw fail('A shift already has a pending swap. Resolve it before requesting another.', 409);
      await checkPeriodClosingLock(q, c, myR[0].shift_date);
      await checkPeriodClosingLock(q, c, colR[0].shift_date);
      await q(
        'INSERT INTO shift_swap_requests(id,company_id,requester_employee_id,requester_roster_id,colleague_employee_id,colleague_roster_id,reason,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [id, c, me, d.requesterRosterId, colR[0].employee_id, d.colleagueRosterId, d.reason, 'PendingColleague', new Date().toISOString()]
      );
      await audit(q, req.user, 'shift_swap.requested', id);
    });
    res.status(201).json({ id });
  }));

  app.post('/api/self/swaps/:id/colleague', auth, wrap(async (req, res) => {
    const d = z.object({ decision: z.enum(['Accept', 'Decline']) }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const me = await linked(q, req.user), c = req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const rows = await q('SELECT * FROM shift_swap_requests WHERE id=? AND company_id=? AND colleague_employee_id=?', [req.params.id, c, me]);
      if (!rows.length) throw fail('Swap request not found.', 404);
      if (rows[0].status !== 'PendingColleague') throw fail('Colleague response already recorded.', 409);
      const nextStatus = d.decision === 'Accept' ? 'PendingManager' : 'Declined';
      await q('UPDATE shift_swap_requests SET status=?, colleague_decided_at=? WHERE id=? AND company_id=?', [nextStatus, new Date().toISOString(), req.params.id, c]);
      await audit(q, req.user, d.decision === 'Accept' ? 'shift_swap.colleague_accepted' : 'shift_swap.colleague_declined', req.params.id);
    });
    res.status(204).end();
  }));

  app.get('/api/team/swaps/paged', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager') && !req.user.permissions.includes('attendance.write')) throw fail('Manager or attendance admin access required.',403);
    const c=req.user.company_id; let scope='1=1';
    if(!req.user.permissions.includes('attendance.write')) {const me=await linked(requestScopedDb(db,req.user).query,req.user);const a=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,me,'s.requester_employee_id','s.company_id'),b=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,me,'s.colleague_employee_id','s.company_id');scope=`(${a} OR ${b})`;}
    res.json(await approvalPage(requestScopedDb(db,req.user).query,req.query,{select:'s.*, re.display_name AS requester_name, ce.display_name AS colleague_name, rr.shift_date AS requester_date, rr.shift_start AS requester_start, rr.shift_end AS requester_end, cr.shift_date AS colleague_date, cr.shift_start AS colleague_start, cr.shift_end AS colleague_end',from:'FROM shift_swap_requests s JOIN employees re ON re.id=s.requester_employee_id AND re.company_id=s.company_id JOIN employees ce ON ce.id=s.colleague_employee_id AND ce.company_id=s.company_id JOIN active_shift_rosters rr ON rr.id=s.requester_roster_id AND rr.company_id=s.company_id JOIN active_shift_rosters cr ON cr.id=s.colleague_roster_id AND cr.company_id=s.company_id',where:`s.company_id=? AND ${scope}`,args:[c],order:'s.created_at DESC,s.id DESC'}));
  }));
  app.get('/api/team/swaps', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager') && !req.user.permissions.includes('attendance.write')) throw fail('Manager or attendance admin access required.', 403);
    const c = req.user.company_id;
    let rows;
    if (req.user.permissions.includes('attendance.write')) {
      rows = await requestScopedDb(db,req.user).query(
        `SELECT s.*, re.display_name AS requester_name, ce.display_name AS colleague_name,
          rr.shift_date AS requester_date, rr.shift_start AS requester_start, rr.shift_end AS requester_end,
          cr.shift_date AS colleague_date, cr.shift_start AS colleague_start, cr.shift_end AS colleague_end
         FROM shift_swap_requests s
         JOIN employees re ON re.id=s.requester_employee_id
         JOIN employees ce ON ce.id=s.colleague_employee_id
         JOIN active_shift_rosters rr ON rr.id=s.requester_roster_id
         JOIN active_shift_rosters cr ON cr.id=s.colleague_roster_id
         WHERE s.company_id=? ORDER BY s.created_at DESC LIMIT 100`,
        [c]
      );
    } else {
      const me = await linked(requestScopedDb(db,req.user).query, req.user);
      const requesterScope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,me,'s.requester_employee_id','s.company_id');
      const colleagueScope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,me,'s.colleague_employee_id','s.company_id');
      rows = await requestScopedDb(db,req.user).query(
        `SELECT s.*, re.display_name AS requester_name, ce.display_name AS colleague_name,
          rr.shift_date AS requester_date, rr.shift_start AS requester_start, rr.shift_end AS requester_end,
          cr.shift_date AS colleague_date, cr.shift_start AS colleague_start, cr.shift_end AS colleague_end
         FROM shift_swap_requests s
         JOIN employees re ON re.id=s.requester_employee_id
         JOIN employees ce ON ce.id=s.colleague_employee_id
         JOIN active_shift_rosters rr ON rr.id=s.requester_roster_id
         JOIN active_shift_rosters cr ON cr.id=s.colleague_roster_id
         WHERE s.company_id=? AND (${requesterScope} OR ${colleagueScope})
         ORDER BY s.created_at DESC LIMIT 100`,
        [c]
      );
    }
    res.json(rows);
  }));

  app.post('/api/team/swaps/:id/decision', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager') && !req.user.permissions.includes('attendance.write')) throw fail('Manager or attendance admin access required.', 403);
    const d = z.object({ decision: z.enum(['Approved', 'Rejected']), reason: text(1, 500) }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const rows = await q('SELECT * FROM shift_swap_requests WHERE id=? AND company_id=?', [req.params.id, c]);
      if (!rows.length) throw fail('Swap request not found.', 404);
      const swap = rows[0];
      const self=await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[c,req.user.id]);
      if(self.some(x=>x.employee_id===swap.requester_employee_id||x.employee_id===swap.colleague_employee_id))throw fail('You cannot decide your own shift swap.',403);
      if(!req.user.permissions.includes('attendance.write')){
        const me=await linked(q,req.user),scope=await approvalTeamPredicate(q,c,me,'x.id','x.company_id');
        const authorized=await q(`SELECT x.id FROM employees x WHERE x.company_id=? AND x.id IN (?,?) AND ${scope}`,[c,swap.requester_employee_id,swap.colleague_employee_id]);
        if(!authorized.length)throw fail('Swap request not found.',404);
      }
      if (swap.status !== 'PendingManager') throw fail('Colleague consent is required before manager decision.', 409);
      const now = new Date().toISOString();
      if (d.decision === 'Approved') {
        const rr = (await q('SELECT * FROM active_shift_rosters WHERE id=? AND company_id=?', [swap.requester_roster_id, c]))[0];
        const cr = (await q('SELECT * FROM active_shift_rosters WHERE id=? AND company_id=?', [swap.colleague_roster_id, c]))[0];
        if (!rr || !cr) throw fail('One of the rosters no longer exists.', 404);
        if (rr.employee_id !== swap.requester_employee_id || cr.employee_id !== swap.colleague_employee_id) throw fail('The requested rosters have changed.', 409);
        await checkPeriodClosingLock(q, c, rr.shift_date);
        await checkPeriodClosingLock(q, c, cr.shift_date);
        await validateSwapDestination(q, c, rr, cr, resolveEmployeeSiteZone);
        await validateSwapDestination(q, c, cr, rr, resolveEmployeeSiteZone);
        // Atomically swap timing, master, and date metadata between the two employees' rosters
        // Note: if dates differ, verify neither has approved leave on the new date
        const leave1 = await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?', [c, rr.employee_id, 'Approved', cr.shift_date, cr.shift_date]);
        const leave2 = await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?', [c, cr.employee_id, 'Approved', rr.shift_date, rr.shift_date]);
        if (leave1.length || leave2.length) throw fail('Approved leave conflicts with the swapped dates.', 409);

        // Use a temporary date placeholder if same employee dates clash? No: different employees, so only check if either employee already has another roster on the swapped date.
        if (rr.shift_date !== cr.shift_date) {
          const dup1 = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=? AND id<>?', [c, rr.employee_id, cr.shift_date, rr.id]);
          const dup2 = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=? AND id<>?', [c, cr.employee_id, rr.shift_date, cr.id]);
          if (dup1.length || dup2.length) throw fail('An employee already has a shift assigned on the swapped date.', 409);
        }

        await q(
          'UPDATE shift_rosters SET shift_date=?,shift_start=?,shift_end=?,capture_start=?,capture_end=?,grace_minutes=?,shift_master_id=?,shift_version=?,break_minutes=?,half_day_minutes=?,min_present_minutes=? WHERE id=? AND company_id=?',
          [cr.shift_date, cr.shift_start, cr.shift_end, cr.capture_start, cr.capture_end, cr.grace_minutes, cr.shift_master_id, cr.shift_version, cr.break_minutes, cr.half_day_minutes, cr.min_present_minutes, rr.id, c]
        );
        await q(
          'UPDATE shift_rosters SET shift_date=?,shift_start=?,shift_end=?,capture_start=?,capture_end=?,grace_minutes=?,shift_master_id=?,shift_version=?,break_minutes=?,half_day_minutes=?,min_present_minutes=? WHERE id=? AND company_id=?',
          [rr.shift_date, rr.shift_start, rr.shift_end, rr.capture_start, rr.capture_end, rr.grace_minutes, rr.shift_master_id, rr.shift_version, rr.break_minutes, rr.half_day_minutes, rr.min_present_minutes, cr.id, c]
        );
        await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), c, rr.id, JSON.stringify(rr), JSON.stringify({ swappedWith: cr.id, shift_date: cr.shift_date, shift_start: cr.shift_start, shift_end: cr.shift_end }), `Approved shift swap: ${d.reason}`, req.user.id, now]);
        await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)', [randomUUID(), c, cr.id, JSON.stringify(cr), JSON.stringify({ swappedWith: rr.id, shift_date: rr.shift_date, shift_start: rr.shift_start, shift_end: rr.shift_end }), `Approved shift swap: ${d.reason}`, req.user.id, now]);
      }
      if (d.decision === 'Approved') {
        // Supersede older competing requests created before pending swaps were exclusive.
        await q(
          "UPDATE shift_swap_requests SET status='Rejected',manager_decided_by=?,manager_decided_at=?,decision_reason=? WHERE company_id=? AND id<>? AND status IN ('PendingColleague','PendingManager') AND (requester_roster_id IN (?,?) OR colleague_roster_id IN (?,?))",
          [req.user.id, now, 'Roster changed after a different swap was approved.', c, swap.id, swap.requester_roster_id, swap.colleague_roster_id, swap.requester_roster_id, swap.colleague_roster_id]
        );
      }
      await q('UPDATE shift_swap_requests SET status=?,manager_decided_by=?,manager_decided_at=?,decision_reason=? WHERE id=? AND company_id=?', [d.decision, req.user.id, now, d.reason, swap.id, c]);
      await audit(q, req.user, 'shift_swap.' + d.decision.toLowerCase(), swap.id);
    });
    res.status(204).end();
  }));

  // ---------- 4. Unified Attendance Outcomes ----------
  app.get('/api/attendance/outcomes', auth, canAtSiteRead('attendance.read'), wrap(async (req, res) => {
    const from = isoDate.parse(req.query.from), to = isoDate.parse(req.query.to);
    if (to < from || Date.parse(to) - Date.parse(from) > 35 * 86400000) throw fail('Select up to 35 days.', 400);
    const employeeFilter = typeof req.query.employeeId === 'string' && req.query.employeeId.trim() ? z.string().uuid().parse(req.query.employeeId.trim()) : null;
    const siteIdFilter = typeof req.query.siteId === 'string' && req.query.siteId.trim() ? z.string().uuid().parse(req.query.siteId.trim()) : null;
    const deptIdFilter = typeof req.query.departmentId === 'string' && req.query.departmentId.trim() ? z.string().uuid().parse(req.query.departmentId.trim()) : null;
    const c = req.user.company_id;
    const rosters = await requestScopedDb(db,req.user).query(
      `SELECT r.*, e.display_name, e.employee_number, m.code AS shift_code, m.name AS shift_name, m.overnight
       FROM active_shift_rosters r
       JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id
       LEFT JOIN shift_masters m ON m.id=r.shift_master_id
       WHERE r.company_id=? AND r.shift_date>=? AND r.shift_date<=?${employeeFilter ? ' AND r.employee_id=?' : ''}
       ${req.siteScope ? `AND EXISTS (SELECT 1 FROM employee_assignments a
         WHERE a.company_id=r.company_id AND a.employee_id=r.employee_id
         AND a.effective_from<=r.shift_date AND (a.effective_to IS NULL OR a.effective_to>=r.shift_date)
         AND a.site_id IN (${req.siteScope.map(()=>'?').join(',')}))` : ''}
       ORDER BY r.shift_date DESC, e.display_name LIMIT 300`,
      [c, from, to, ...(employeeFilter ? [employeeFilter] : []), ...(req.siteScope||[])]
    );
    const [orgSites, orgDepts] = await Promise.all([
      req.siteScope
        ? requestScopedDb(db,req.user).query(`SELECT id,name FROM sites WHERE company_id=? AND status='Active' AND id IN (${req.siteScope.map(() => '?').join(',')}) ORDER BY name`, [c, ...req.siteScope])
        : requestScopedDb(db,req.user).query("SELECT id,name FROM sites WHERE company_id=? AND status='Active' ORDER BY name", [c]),
      requestScopedDb(db,req.user).query("SELECT id,name FROM org_masters WHERE company_id=? AND kind='department' AND status='Active' ORDER BY name", [c]),
    ]);
    const siteMap = new Map(orgSites.map(s => [s.id, s.name]));
    const deptMap = new Map(orgDepts.map(d => [d.id, d.name]));
    const items = [];
    for (const r of rosters) {
      const assign = await requestScopedDb(db,req.user).query(
        `SELECT a.site_id, s.name AS site_name, a.department_id, dp.name AS department_name
         FROM employee_assignments a
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
         WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
         ORDER BY a.effective_from DESC LIMIT 1`,
        [c, r.employee_id, r.shift_date, r.shift_date]
      );
      const siteId = assign[0]?.site_id || null;
      const siteName = assign[0]?.site_name || null;
      const departmentId = assign[0]?.department_id || null;
      const departmentName = assign[0]?.department_name || null;
      if (req.siteScope && (!siteId || !req.siteScope.includes(siteId))) continue;
      if (siteId && siteName) siteMap.set(siteId, siteName);
      if (departmentId && departmentName) deptMap.set(departmentId, departmentName);
      if (siteIdFilter && siteId !== siteIdFilter) continue;
      if (deptIdFilter && departmentId !== deptIdFilter) continue;

      const punches = await requestScopedDb(db,req.user).query(
        'SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',
        [c, r.employee_id, r.capture_start, r.capture_end]
      );
      const preview = previewShift({ shiftStartUtc: r.shift_start, shiftEndUtc: r.shift_end, captureStartUtc: r.capture_start, captureEndUtc: r.capture_end, punches });
      const leave = await requestScopedDb(db,req.user).query('SELECT r.id,t.name AS leave_type FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? AND r.status=? AND r.start_date<=? AND r.end_date>=?', [c, r.employee_id, 'Approved', r.shift_date, r.shift_date]);
      const holiday = await requestScopedDb(db,req.user).query('SELECT name FROM leave_holidays WHERE company_id=? AND holiday_date=?', [c, r.shift_date]);
      const regs = await requestScopedDb(db,req.user).query('SELECT id,status FROM regularization_requests WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<?', [c, r.employee_id, r.capture_start, r.capture_end]);

      const firstIn = punches.find(p => p.direction === 'IN');
      const lastOut = [...punches].reverse().find(p => p.direction === 'OUT');
      const finished = Date.now() >= Date.parse(r.capture_end);
      const netMinutes = Math.max(0, preview.workedMinutes - Number(r.break_minutes || 0));
      const halfMin = Number(r.half_day_minutes || 240);
      const presentMin = Number(r.min_present_minutes || 420);
      const lateMinutes = firstIn ? Math.max(0, Math.round((Date.parse(firstIn.occurred_at) - (Date.parse(r.shift_start) + Number(r.grace_minutes || 0) * 60000)) / 60000)) : 0;
      const earlyExitMinutes = lastOut ? Math.max(0, Math.round((Date.parse(r.shift_end) - Date.parse(lastOut.occurred_at)) / 60000)) : 0;

      let outcome = 'Present';
      const reasons = [];
      if (firstIn && leave.length) {
        outcome = 'Conflict';
        reasons.push(`Punched in during approved ${leave[0].leave_type || 'leave'}`);
      } else if (!firstIn && punches.length) {
        outcome = 'Missing punch';
        reasons.push('OUT punch recorded without IN punch');
      } else if (!firstIn && holiday.length) {
        outcome = 'Holiday';
        reasons.push(holiday[0].name);
      } else if (!firstIn && leave.length) {
        outcome = 'On leave';
        reasons.push(leave[0].leave_type || 'Approved leave');
      } else if (!firstIn) {
        outcome = finished ? 'Absent' : 'Awaiting punch';
        reasons.push(finished ? 'No punch recorded in capture window' : 'Shift window still open');
      } else if (preview.exceptions.length) {
        outcome = 'Missing punch';
        reasons.push(...preview.exceptions);
      } else {
        if (lateMinutes > 0) reasons.push(`Late by ${lateMinutes}m`);
        if (earlyExitMinutes > 15) reasons.push(`Early exit by ${earlyExitMinutes}m`);
        if (netMinutes < halfMin) {
          outcome = 'Absent';
          reasons.push(`Net worked ${netMinutes}m below half-day threshold (${halfMin}m)`);
        } else if (netMinutes < presentMin) {
          outcome = 'Half-day';
          reasons.push(`Net worked ${netMinutes}m below full-day threshold (${presentMin}m)`);
        } else if (lateMinutes > 0) {
          outcome = 'Late';
        } else if (earlyExitMinutes > 15) {
          outcome = 'Early exit';
        } else {
          outcome = 'Present';
          reasons.push('Full shift completed');
        }
      }
      const workModes = [...new Set(punches.map(p => p.work_mode).filter(Boolean))];
      items.push({
        rosterId: r.id,
        employeeId: r.employee_id,
        employeeNumber: r.employee_number,
        displayName: r.display_name,
        siteId,
        siteName,
        departmentId,
        departmentName,
        shiftDate: r.shift_date,
        shiftLabel: r.shift_name ? `${r.shift_name} (${r.shift_code} v${r.shift_version || 1})` : 'Dated shift',
        overnight: !!Number(r.overnight),
        shiftStart: r.shift_start,
        shiftEnd: r.shift_end,
        firstIn: firstIn?.occurred_at || null,
        lastOut: lastOut?.occurred_at || null,
        punchCount: punches.length,
        punches: punches.map(p => ({ id: p.id, occurredAt: p.occurred_at, direction: p.direction, source: p.source, workMode: p.work_mode || null })),
        workedMinutes: preview.workedMinutes,
        netMinutes,
        lateMinutes,
        earlyExitMinutes,
        workModes,
        regularizations: regs.length,
        outcome,
        reasons,
      });
    }
    const sites = [...siteMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const departments = [...deptMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    res.json({ from, to, sites, departments, items });
  }));

  // ---------- 5. Server-side Paginated Lists & Permission-Checked CSV Exports ----------
  app.get('/api/employees/paged', auth, can('people.read'), wrap(async (req, res) => {
    const q = String(req.query.search || req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || 'Active');
    const siteId = typeof req.query.siteId === 'string' && req.query.siteId.trim() ? z.string().uuid().parse(req.query.siteId.trim()) : null;
    const deptId = typeof req.query.departmentId === 'string' && req.query.departmentId.trim() ? z.string().uuid().parse(req.query.departmentId.trim()) : null;
    const desigId = typeof req.query.designationId === 'string' && req.query.designationId.trim() ? z.string().uuid().parse(req.query.designationId.trim()) : null;
    const sortCol = ({ name: 'e.display_name', number: 'e.employee_number', hire: 'em.start_date', site: 's.name', department: 'dp.name', designation: 'dg.name', status: 'e.status' })[String(req.query.sortBy || req.query.sort || 'name')] || 'e.display_name';
    const dir = String(req.query.sortDir || req.query.dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const page = z.coerce.number().int().min(1).default(1).parse(req.query.page);
    const pageSize = Math.min(100,z.coerce.number().int().min(1).default(25).parse(req.query.pageSize));
    const today = new Date().toISOString().slice(0, 10);
    const where = ['e.company_id=?'];
    const args = [today, today, today, today, req.user.company_id];
    if (status !== 'All') { where.push('e.status=?'); args.push(status); }
    if (siteId) { where.push('a.site_id=?'); args.push(siteId); }
    if (deptId) { where.push('a.department_id=?'); args.push(deptId); }
    if (desigId) { where.push('a.designation_id=?'); args.push(desigId); }
    if (q) {
      where.push('(LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ? OR LOWER(e.email) LIKE ? OR LOWER(COALESCE(s.name,\'\')) LIKE ? OR LOWER(COALESCE(dp.name,\'\')) LIKE ? OR LOWER(COALESCE(dg.name,\'\')) LIKE ?)');
      const like = `%${q}%`;
      args.push(like, like, like, like, like, like);
    }
    const baseFrom = "FROM employees e LEFT JOIN employments em ON em.id=(SELECT em2.id FROM employments em2 WHERE em2.employee_id=e.id AND em2.company_id=e.company_id ORDER BY CASE WHEN em2.start_date<=? AND (em2.end_date IS NULL OR em2.end_date>=?) THEN 0 WHEN em2.end_date IS NULL THEN 1 ELSE 2 END, em2.start_date DESC LIMIT 1) LEFT JOIN employee_assignments a ON a.id=(SELECT a2.id FROM employee_assignments a2 WHERE a2.employment_id=em.id ORDER BY CASE WHEN a2.effective_from<=? AND (a2.effective_to IS NULL OR a2.effective_to>=?) THEN 0 WHEN a2.effective_to IS NULL THEN 1 ELSE 2 END, a2.effective_from DESC LIMIT 1) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id LEFT JOIN org_masters dg ON dg.id=a.designation_id LEFT JOIN employee_accounts ea ON ea.employee_id=e.id AND ea.company_id=e.company_id LEFT JOIN users u ON u.id=ea.user_id AND u.company_id=e.company_id LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id LEFT JOIN employees mgr ON mgr.id=rl.manager_employee_id AND mgr.company_id=e.company_id";
    const total = Number((await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${baseFrom} WHERE ${where.join(' AND ')}`, args))[0].n);
    const items = await requestScopedDb(db,req.user).query(
      `SELECT e.id,e.employee_number,e.display_name,e.email,e.phone,e.whatsapp_number,e.work_mode_default,e.access_mode,e.biometric_code,e.default_shift_master_id,e.status,em.start_date AS hire_date,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.designation_id,dg.name AS designation_name,u.username,mgr.display_name AS manager_name ${baseFrom} WHERE ${where.join(' AND ')} ORDER BY ${sortCol} ${dir}, e.id ASC LIMIT ? OFFSET ?`,
      [...args, pageSize, (page - 1) * pageSize]
    );
    res.json({ items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) });
  }));

  app.get('/api/punches/paged', auth, can('attendance.read'), wrap(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const direction = String(req.query.direction || 'All');
    const source = String(req.query.source || 'All');
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 25)));
    const where = ['p.company_id=?'];
    const args = [req.user.company_id];
    if (direction !== 'All') { where.push('p.direction=?'); args.push(direction); }
    if (source !== 'All') { where.push('p.source=?'); args.push(source); }
    if (q) {
      where.push('(LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ? OR LOWER(p.source) LIKE ?)');
      const like = `%${q}%`;
      args.push(like, like, like);
    }
    const base = 'FROM punches p JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id';
    const total = Number((await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${base} WHERE ${where.join(' AND ')}`, args))[0].n);
    const items = await requestScopedDb(db,req.user).query(
      `SELECT p.id,p.occurred_at,p.direction,p.source,p.work_mode,e.display_name,e.employee_number ${base} WHERE ${where.join(' AND ')} ORDER BY p.occurred_at DESC, p.id DESC LIMIT ? OFFSET ?`,
      [...args, pageSize, (page - 1) * pageSize]
    );
    res.json({ items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) });
  }));

  app.get('/api/exports/employees.csv', auth, can('people.read'), wrap(async (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const managerScoped = isManagerWorkspaceScope(req.user, req.query);
    const [rows, expCfs] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT e.employee_number,e.display_name,e.email,e.status,em.start_date AS hire_date,s.name AS site_name,dp.name AS department_name,dg.name AS designation_name,${CF_SLOTS.map(c => `e.${c}`).join(',')} FROM employees e LEFT JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?) LEFT JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id LEFT JOIN org_masters dg ON dg.id=a.designation_id WHERE e.company_id=? ORDER BY e.display_name`,
        [today, today, today, today, req.user.company_id]
      ),
      getExportableCustomFields(requestScopedDb(db,req.user).query, req.user.company_id, managerScoped),
    ]);
    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'export.employees_csv', req.user.company_id));
    const lines = [['employee_number', 'display_name', 'email', 'status', 'hire_date', 'site', 'department', 'designation', ...expCfs.map(f => f.label)]];
    for (const r of rows) {
      const cfVals = expCfs.map(f => {
        const raw = r[f.slot_key] || '';
        return Number(f.is_sensitive_masked) ? (maskSensitiveValue(raw) || '') : raw;
      });
      lines.push([r.employee_number, r.display_name, r.email, r.status, r.hire_date || '', r.site_name || '', r.department_name || '', r.designation_name || '', ...cfVals]);
    }
    res.type('text/csv').set('Content-Disposition', 'attachment; filename="inattend-employees.csv"').send(lines.map(l => l.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  app.get('/api/exports/punches.csv', auth, can('attendance.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT p.id,e.employee_number,e.display_name,p.occurred_at,p.direction,p.source,p.work_mode FROM punches p JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id WHERE p.company_id=? ORDER BY p.occurred_at DESC,p.id DESC LIMIT 2000',
      [req.user.company_id]
    );
    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'export.punches_csv', req.user.company_id));
    const lines = [['punch_id', 'employee_number', 'display_name', 'occurred_at_utc', 'direction', 'source', 'work_mode']];
    for (const r of rows) lines.push([r.id, r.employee_number, r.display_name, r.occurred_at, r.direction, r.source, r.work_mode || '']);
    res.type('text/csv').set('Content-Disposition', 'attachment; filename="inattend-punches.csv"').send(lines.map(l => l.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // ---------- 6. Auto Shift Rotation Rules & Application ----------
  app.get('/api/shifts/rotations', auth, wrap(async (req, res) => {
    const canView = req.user.permissions.includes('attendance.read') || req.user.roles.includes('manager') || Object.values(req.user.sitePermissions || {}).some(v => v.length > 0);
    if (!canView) throw fail('Not authorized to view shift rotation rules.', 403);
    const c = req.user.company_id;
    const [rules, masters] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT r.*, u.display_name AS created_by_name FROM shift_rotation_rules r LEFT JOIN users u ON u.id=r.created_by WHERE r.company_id=? ORDER BY r.status, r.created_at DESC', [c]),
      requestScopedDb(db,req.user).query('SELECT id, code, name, start_time, end_time, status FROM shift_masters WHERE company_id=?', [c]),
    ]);
    const masterMap = new Map(masters.map(m => [m.id, m]));
    res.json(rules.map(r => {
      let seq = [];
      try { seq = JSON.parse(r.shift_sequence_json || '[]'); } catch { seq = []; }
      return {
        ...r,
        cadence_days: Number(r.cadence_days),
        shiftSequence: seq.map(id => {
          const m = masterMap.get(id);
          return m ? { id: m.id, code: m.code, name: m.name, start_time: m.start_time, end_time: m.end_time, status: m.status } : { id, code: 'UNKNOWN', name: 'Removed shift', start_time: '', end_time: '', status: 'Inactive' };
        }),
      };
    }));
  }));

  app.post('/api/shifts/rotations', auth, can('attendance.write'), wrap(async (req, res) => {
    const d = z.object({
      name: text(2, 120),
      shiftMasterIds: z.array(z.string().uuid()).min(2).max(12),
      cadenceDays: z.number().int().min(1).max(31).default(7),
    }).parse(req.body);
    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const uniq = [...new Set(d.shiftMasterIds)];
      const found = await q(`SELECT id FROM shift_masters WHERE company_id=? AND status='Active' AND id IN (${uniq.map(() => '?').join(',')})`, [c, ...uniq]);
      if (found.length !== uniq.length) throw fail('All selected shift masters in the rotation sequence must be active.', 400);
      await q(
        "INSERT INTO shift_rotation_rules(id,company_id,name,shift_sequence_json,cadence_days,status,created_by,created_at) VALUES(?,?,?,?,?,'Active',?,?)",
        [id, c, d.name, JSON.stringify(d.shiftMasterIds), d.cadenceDays, req.user.id, new Date().toISOString()]
      );
      await audit(q, req.user, 'shift_rotation.created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/shifts/rotations/:id', auth, can('attendance.write'), wrap(async (req, res) => {
    const d = z.object({ status: z.enum(['Active', 'Inactive']) }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT id FROM shift_rotation_rules WHERE id=? AND company_id=?', [req.params.id, req.user.company_id]);
      if (!rows.length) throw fail('Rotation rule not found.', 404);
      await q('UPDATE shift_rotation_rules SET status=? WHERE id=? AND company_id=?', [d.status, req.params.id, req.user.company_id]);
      await audit(q, req.user, 'shift_rotation.status_changed', req.params.id);
    });
    res.status(204).end();
  }));

  app.post('/api/rosters/apply-rotation', auth, wrap(async (req, res) => {
    const d = z.object({
      ruleId: z.string().uuid(),
      employeeIds: z.array(z.string().uuid()).min(1).max(200),
      from: isoDate,
      to: isoDate,
      workDaysPattern: z.enum(['mon_fri', 'mon_sat', 'all']).default('mon_fri'),
      staggerEmployees: z.boolean().default(false),
      status: z.enum(['Draft', 'Published']).default('Draft'),
    }).parse(req.body);
    if (d.to < d.from) throw fail('End date must be on or after start date.', 400);
    const totalDays = Math.round((Date.parse(d.to + 'T00:00:00Z') - Date.parse(d.from + 'T00:00:00Z')) / 86400000) + 1;
    if (totalDays > 62) throw fail('Rotation range cannot exceed 62 days at a time.', 400);

    let assigned = 0;
    let skipped = 0;
    const conflicts = [];
    await requestScopedDb(db,req.user).transaction(async q => {
      const { scope } = await verifyRosterPlannerScope(q, req.user, d.employeeIds);
      const c = req.user.company_id;
      const rules = await q("SELECT * FROM shift_rotation_rules WHERE id=? AND company_id=? AND status='Active'", [d.ruleId, c]);
      if (!rules.length) throw fail('Active rotation rule not found.', 404);
      const rule = rules[0];
      let sequence = [];
      try { sequence = JSON.parse(rule.shift_sequence_json || '[]'); } catch { sequence = []; }
      if (!sequence.length) throw fail('Rotation rule has an empty shift sequence.', 400);
      const cadence = Math.max(1, Number(rule.cadence_days || 7));

      const holidays = new Set((await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?', [c, d.from, d.to])).map(h => h.holiday_date));
      const allDates = [];
      for (let i = 0; i < totalDays; i++) {
        const dt = addDays(d.from, i);
        const dow = new Date(dt + 'T00:00:00Z').getUTCDay();
        if (holidays.has(dt)) continue;
        if (d.workDaysPattern === 'mon_fri' && (dow === 0 || dow === 6)) continue;
        if (d.workDaysPattern === 'mon_sat' && dow === 0) continue;
        allDates.push({ date: dt, offset: i });
      }

      for (let empIdx = 0; empIdx < d.employeeIds.length; empIdx++) {
        const employeeId = d.employeeIds[empIdx];
        const staggerOffset = d.staggerEmployees ? empIdx : 0;
        for (const item of allDates) {
          const cycleIndex = (Math.floor(item.offset / cadence) + staggerOffset) % sequence.length;
          const shiftMasterId = sequence[cycleIndex];
          try {
            await assignShiftFromMaster(q, req.user, { employeeId, date: item.date, shiftMasterId, status: d.status }, scope);
            assigned++;
          } catch (ex) {
            skipped++;
            if (conflicts.length < 25) conflicts.push({ employeeId, date: item.date, reason: ex.message || 'Skipped' });
          }
        }
      }
      await audit(q, req.user, 'roster.rotation_applied', rule.id);
    });
    res.status(201).json({ assigned, skipped, conflicts });
  }));

  // ---------- 7. Overtime Approvals (synced with Monthly Pay Runs) ----------
  app.get('/api/overtime/approvals', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const isAdmin = req.user.permissions.includes('attendance.read') || req.user.permissions.includes('payroll.read');
    const isManager = req.user.roles.includes('manager');
    const statusFilter = typeof req.query.status === 'string' && ['Pending', 'Approved', 'Rejected'].includes(req.query.status) ? req.query.status : null;
    const scope = String(req.query.scope || '');

    let where = ['o.company_id=?'];
    const args = [c];
    if (statusFilter) { where.push('o.status=?'); args.push(statusFilter); }

    if (scope === 'self' || (!isAdmin && !isManager)) {
      const me = await linked(requestScopedDb(db,req.user).query, req.user);
      where.push('o.employee_id=?');
      args.push(me);
    } else if (scope === 'team' || (!isAdmin && isManager)) {
      const me = await linked(requestScopedDb(db,req.user).query, req.user);
      where.push('(o.employee_id=? OR EXISTS (SELECT 1 FROM reporting_lines rl WHERE rl.company_id=o.company_id AND rl.manager_employee_id=? AND rl.employee_id=o.employee_id))');
      args.push(me, me);
    }

    const rows = await requestScopedDb(db,req.user).query(
      `SELECT o.*, e.display_name, e.employee_number, u.display_name AS reviewer_name
       FROM overtime_approvals o
       JOIN employees e ON e.id=o.employee_id AND e.company_id=o.company_id
       LEFT JOIN users u ON u.id=o.reviewer_id
       WHERE ${where.join(' AND ')}
       ORDER BY CASE WHEN o.status='Pending' THEN 0 ELSE 1 END, o.work_date DESC, o.created_at DESC
       LIMIT 250`,
      args
    );
    res.json(rows.map(r => ({
      ...r,
      recorded_ot_minutes: Number(r.recorded_ot_minutes),
      approved_ot_minutes: Number(r.approved_ot_minutes),
      multiplier: Number(r.multiplier),
    })));
  }));

  app.post('/api/overtime/approvals', auth, wrap(async (req, res) => {
    const raw = z.object({
      employeeId: z.string().uuid().optional(),
      workDate: isoDate,
      recordedOtMinutes: z.number().int().min(15).max(720).optional(),
      otMinutes: z.number().int().min(15).max(720).optional(),
      multiplier: z.number().min(1).max(3).optional(),
      reason: text(3, 400),
    }).parse(req.body);
    const recordedOtMinutes = raw.recordedOtMinutes ?? raw.otMinutes;
    if (recordedOtMinutes === undefined) throw fail('recordedOtMinutes is required.', 400);
    const d = { ...raw, recordedOtMinutes };
    const id = randomUUID();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      let targetEmpId = d.employeeId;
      const canWrite = req.user.permissions.includes('attendance.write');
      if (!targetEmpId) {
        targetEmpId = await linked(q, req.user);
      } else if (!canWrite) {
        const me = await linked(q, req.user);
        if (targetEmpId !== me) {
          if (!req.user.roles.includes('manager')) throw fail('You can only submit overtime for yourself.', 403);
          const rep = await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND manager_employee_id=? AND employee_id=?', [c, me, targetEmpId]);
          if (!rep.length) throw fail('Managers can only submit overtime for direct reports.', 403);
        }
      }
      await checkPeriodClosingLock(q, c, d.workDate);
      const emp = await q("SELECT id FROM employees WHERE id=? AND company_id=? AND status='Active'", [targetEmpId, c]);
      if (!emp.length) throw fail('Active employee not found.', 404);
      const dup = await q('SELECT id, status FROM overtime_approvals WHERE company_id=? AND employee_id=? AND work_date=?', [c, targetEmpId, d.workDate]);
      if (dup.length) throw fail(`An overtime request already exists for ${d.workDate} (${dup[0].status}).`, 409);
      const compOffDup = await q("SELECT id, status FROM comp_off_requests WHERE company_id=? AND employee_id=? AND work_date=? AND status IN ('Pending','Approved')", [c, targetEmpId, d.workDate]);
      if (compOffDup.length) throw fail(`Comp-off is already ${compOffDup[0].status.toLowerCase()} for ${d.workDate}; the same shift cannot also be paid as overtime.`, 409);
      const otPol = await checkOvertimeLimits(q,c,targetEmpId,d.workDate,d.recordedOtMinutes,'logged');
      const mult = d.multiplier ?? otPol.defaultMultiplier;
      await q(
        "INSERT INTO overtime_approvals(id,company_id,employee_id,work_date,recorded_ot_minutes,approved_ot_minutes,multiplier,status,reason,created_at) VALUES(?,?,?,?,?,0,?,'Pending',?,?)",
        [id, c, targetEmpId, d.workDate, d.recordedOtMinutes, mult, d.reason, new Date().toISOString()]
      );
      await audit(q, req.user, 'overtime.requested', id);
    });
    res.status(201).json({ id });
  }));

  app.post('/api/overtime/approvals/:id/decision', auth, wrap(async (req, res) => {
    const canAdmin = req.user.permissions.includes('attendance.write') || req.user.permissions.includes('payroll.prepare') || req.user.permissions.includes('payroll.close');
    const isManager = req.user.roles.includes('manager');
    if (!canAdmin && !isManager) throw fail('Manager or attendance admin access required to decide overtime.', 403);
    const d = z.object({
      decision: z.enum(['Approved', 'Rejected']),
      approvedOtMinutes: z.number().int().min(0).max(720).optional(),
      multiplier: z.number().min(1).max(3).optional(),
      reviewNote: text(2, 400),
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM overtime_approvals WHERE id=? AND company_id=?', [req.params.id, c]);
      if (!rows.length) throw fail('Overtime request not found.', 404);
      const ot = rows[0];
      if (ot.status !== 'Pending') throw fail('Overtime request has already been decided.', 409);
      await checkPeriodClosingLock(q, c, ot.work_date);

      // Block self-approval
      const myLink = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?', [req.user.id, c]);
      const myEmpId = myLink[0]?.employee_id || null;
      if (myEmpId && myEmpId === ot.employee_id) throw fail('You cannot approve or reject your own overtime request.', 403);

      if (!canAdmin) {
        if (!myEmpId) throw fail('No linked manager account.', 403);
        const rep = await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND manager_employee_id=? AND employee_id=?', [c, myEmpId, ot.employee_id]);
        if (!rep.length) throw fail('You can only decide overtime requests for your direct reports.', 403);
      }

      if (d.decision === 'Approved') {
        const compOffDup = await q("SELECT id FROM comp_off_requests WHERE company_id=? AND employee_id=? AND work_date=? AND status IN ('Pending','Approved')", [c, ot.employee_id, ot.work_date]);
        if (compOffDup.length) throw fail('Cannot approve overtime: a pending or approved comp-off request already exists for this date.', 409);
      }

      const finalMinutes = d.decision === 'Approved'
        ? Math.min(Number(ot.recorded_ot_minutes), d.approvedOtMinutes !== undefined ? d.approvedOtMinutes : Number(ot.recorded_ot_minutes))
        : 0;
      const finalMult = d.multiplier !== undefined ? d.multiplier : Number(ot.multiplier || 1.5);
      await q(
        'UPDATE overtime_approvals SET status=?, approved_ot_minutes=?, multiplier=?, reviewer_id=?, review_note=?, reviewed_at=? WHERE id=? AND company_id=?',
        [d.decision, finalMinutes, finalMult, req.user.id, d.reviewNote, new Date().toISOString(), ot.id, c]
      );
      await audit(q, req.user, `overtime.${d.decision.toLowerCase()}`, ot.id);
    });
    res.json({ status: d.decision });
  }));
}
