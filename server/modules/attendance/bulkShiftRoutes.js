import {requestScopedDb} from '../../db-scoped-view.js';
import {employeeWeeklyOffMatrix} from '../onboarding/siteWeeklyOff.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from '../../database.js';
import { addDaysYmd, buildShiftWindowUtc, localPartsInZone } from '../../../shared/attendance/punchCalculator.js';
import { checkIdempotency, saveIdempotency } from './punchService.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === s;
}, 'Invalid date');

const bulkInputSchema = z.object({
  effectiveFrom: isoDate,
  targetShiftId: z.string().uuid(),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(7).optional().nullable(),
  siteId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
  departmentId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
  employeeIds: z.array(z.string().uuid()).max(250).optional().default([]),
  horizonDays: z.number().int().min(1).max(60).optional().default(30),
  reason: z.string().trim().min(2).max(500),
});

async function resolveCallerScope(q, user) {
  const c = user.company_id;
  if (user.permissions.includes('attendance.write')) return { isAdmin: true, siteIds: null, reportIds: null };
  const siteWrite = user.sitePermissions?.['attendance.write'] || [];
  if (siteWrite.length) return { isAdmin: false, siteIds: siteWrite, reportIds: null };
  if (user.roles.includes('manager')) {
    const me = await q("SELECT ea.employee_id FROM employee_accounts ea JOIN employees e ON e.id=ea.employee_id AND e.company_id=ea.company_id WHERE ea.company_id=? AND ea.user_id=? AND e.status='Active'", [c, user.id]);
    if (!me.length) throw fail('Linked active employee record required.', 403);
    const reports = await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND manager_employee_id=?', [c, me[0].employee_id]);
    return { isAdmin: false, siteIds: null, reportIds: reports.map(r => r.employee_id) };
  }
  throw fail('Not authorized to perform bulk shift changes.', 403);
}

async function resolveTargetEmployees(q, companyId, scope, input) {
  const refDate = input.effectiveFrom;
  const where = ['e.company_id=?', "e.status='Active'"];
  const args = [refDate, refDate, companyId];
  if (input.employeeIds?.length) {
    where.push(`e.id IN (${input.employeeIds.map(() => '?').join(',')})`);
    args.push(...input.employeeIds);
  }
  if (input.siteId) { where.push('a.site_id=?'); args.push(input.siteId); }
  if (input.departmentId) { where.push('a.department_id=?'); args.push(input.departmentId); }
  if (!input.employeeIds?.length && !input.siteId && !input.departmentId) {
    throw fail('Select a site, department, or at least one employee.', 400);
  }
  if (scope.siteIds) {
    where.push(`a.site_id IN (${scope.siteIds.map(() => '?').join(',')})`);
    args.push(...scope.siteIds);
  }
  if (scope.reportIds) {
    if (!scope.reportIds.length) return [];
    where.push(`e.id IN (${scope.reportIds.map(() => '?').join(',')})`);
    args.push(...scope.reportIds);
  }
  const rows = await q(
    `SELECT e.id, e.employee_number, e.display_name, a.site_id, s.name AS site_name,
            COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id AND z.company_id=s.company_id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1), s.time_zone) AS time_zone
     FROM employees e
     LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
     LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
     WHERE ${where.join(' AND ')}
     ORDER BY e.display_name`,
    [refDate, ...args]
  );
  const seen = new Set();
  return rows.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}

async function findSealedOverlaps(q, companyId, fromDate, toDate) {
  const fromPeriod = fromDate.slice(0, 7);
  const toPeriod = toDate.slice(0, 7);
  const rows = await q(
    "SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id WHERE d.company_id=? AND d.period>=? AND d.period<=? AND r.state='Sealed'",
    [companyId, fromPeriod, toPeriod]
  );
  return rows.map(r => r.period);
}

export function registerBulkShiftRoutes(app, { db, auth, wrap, audit, requireModule }) {
  const shiftGuard = requireModule(db, 'MOD_SHIFTS_ROSTER');

  app.get('/api/rosters/employees-picker', auth, shiftGuard, wrap(async (req, res) => {
    const c = req.user.company_id;
    const scope = await resolveCallerScope(requestScopedDb(db,req.user).query, req.user);
    const qStr = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.max(5, Math.min(50, Number(req.query.limit || 25)));
    const offset = Math.max(0, Number(req.query.offset || 0));
    const siteId = typeof req.query.siteId === 'string' && req.query.siteId.trim() ? z.string().uuid().parse(req.query.siteId.trim()) : null;
    const departmentId = typeof req.query.departmentId === 'string' && req.query.departmentId.trim() ? z.string().uuid().parse(req.query.departmentId.trim()) : null;
    const today = localPartsInZone(new Date().toISOString(), DEFAULT_TIME_ZONE).date;

    const where = ['e.company_id=?', "e.status='Active'"];
    const args = [today, today, c];
    if (siteId) { where.push('a.site_id=?'); args.push(siteId); }
    if (departmentId) { where.push('a.department_id=?'); args.push(departmentId); }
    if (scope.siteIds) { where.push(`a.site_id IN (${scope.siteIds.map(() => '?').join(',')})`); args.push(...scope.siteIds); }
    if (scope.reportIds) {
      if (!scope.reportIds.length) return res.json({ items: [], total: 0, limit, offset });
      where.push(`e.id IN (${scope.reportIds.map(() => '?').join(',')})`);
      args.push(...scope.reportIds);
    }
    if (qStr) {
      where.push('(LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ?)');
      args.push(`%${qStr}%`, `%${qStr}%`);
    }
    const base = `FROM employees e LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id`;
    const total = Number((await requestScopedDb(db,req.user).query(`SELECT COUNT(DISTINCT e.id) AS n ${base} WHERE ${where.join(' AND ')}`, args))[0]?.n || 0);
    const items = await requestScopedDb(db,req.user).query(
      `SELECT DISTINCT e.id, e.employee_number, e.display_name, s.name AS site_name, dp.name AS department_name ${base} WHERE ${where.join(' AND ')} ORDER BY e.display_name ASC LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    );
    res.json({ items, total, limit, offset });
  }));

  app.post('/api/rosters/bulk-shift-change/preview', auth, shiftGuard, wrap(async (req, res) => {
    const d = bulkInputSchema.parse(req.body);
    const c = req.user.company_id;
    const siteToday = localPartsInZone(new Date().toISOString(), DEFAULT_TIME_ZONE).date;
    if (d.effectiveFrom < siteToday) {
      throw fail(`Effective date must be today (${siteToday}) or in the future.`, 400);
    }
    const scope = await resolveCallerScope(requestScopedDb(db,req.user).query, req.user);
    const masters = await requestScopedDb(db,req.user).query("SELECT * FROM shift_masters WHERE company_id=? AND id=? AND status='Active'", [c, d.targetShiftId]);
    if (!masters.length) throw fail('Target shift master not found or inactive.', 404);
    const employees = await resolveTargetEmployees(requestScopedDb(db,req.user).query, c, scope, d);
    const horizonEnd = addDaysYmd(d.effectiveFrom, d.horizonDays - 1);
    const sealedConflicts = await findSealedOverlaps(requestScopedDb(db,req.user).query, c, d.effectiveFrom, horizonEnd);
    const leaves = employees.length
      ? await requestScopedDb(db,req.user).query(`SELECT DISTINCT employee_id FROM leave_requests WHERE company_id=? AND employee_id IN (${employees.map(() => '?').join(',')}) AND status='Approved' AND start_date<=? AND end_date>=?`, [c, ...employees.map(e => e.id), horizonEnd, d.effectiveFrom])
      : [];
    res.json({
      canCommit: employees.length > 0 && sealedConflicts.length === 0,
      effectiveFrom: d.effectiveFrom,
      horizonEndDate: horizonEnd,
      targetShift: { id: masters[0].id, code: masters[0].code, name: masters[0].name, startTime: masters[0].start_time, endTime: masters[0].end_time },
      weeklyOffDays: d.weeklyOffDays ?? null,
      affectedCount: employees.length,
      sealedConflicts,
      employeesWithLeaveInWindow: leaves.length,
      sampleEmployees: employees.slice(0, 12).map(e => ({ id: e.id, employeeNumber: e.employee_number, displayName: e.display_name, siteName: e.site_name || 'Unassigned' })),
    });
  }));

  app.post('/api/rosters/bulk-shift-change/commit', auth, shiftGuard, wrap(async (req, res) => {
    const d = bulkInputSchema.parse(req.body);
    const c = req.user.company_id;
    const idemKey = String(req.get('idempotency-key') || '').trim().slice(0, 128);
    const reqHash = JSON.stringify({ ...d, actor: req.user.id });

    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const replay = await checkIdempotency(q, c, '/api/rosters/bulk-shift-change/commit', idemKey, reqHash);
      if (replay) { result = replay; return; }

      const siteToday = localPartsInZone(new Date().toISOString(), DEFAULT_TIME_ZONE).date;
      if (d.effectiveFrom < siteToday) {
        throw fail(`Effective date must be today (${siteToday}) or in the future.`, 400);
      }
      const scope = await resolveCallerScope(q, req.user);
      const masters = await q("SELECT * FROM shift_masters WHERE company_id=? AND id=? AND status='Active'", [c, d.targetShiftId]);
      if (!masters.length) throw fail('Target shift master not found or inactive.', 404);
      const master = masters[0];

      const employees = await resolveTargetEmployees(q, c, scope, d);
      if (!employees.length) throw fail('No active employees matched your selection.', 400);

      const horizonEnd = addDaysYmd(d.effectiveFrom, d.horizonDays - 1);
      const sealed = await findSealedOverlaps(q, c, d.effectiveFrom, horizonEnd);
      if (sealed.length) {
        throw fail(`Period ${sealed[0]} is sealed and cannot be modified by bulk shift changes.`, 409, { code: 'PERIOD_SEALED' });
      }

      const nowIso = new Date().toISOString();
      const batchId = randomUUID();
      const prevEndDay = addDaysYmd(d.effectiveFrom, -1);
      const weeklyOffJson = d.weeklyOffDays ? JSON.stringify(d.weeklyOffDays) : null;
      const weeklyOffSet = new Set(d.weeklyOffDays || []);

      await q(
        'INSERT INTO bulk_shift_change_batches(id,company_id,tenant_id,effective_from,target_shift_id,target_weekly_off_json,affected_count,reason,idempotency_key,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [batchId, c, req.user.tenant_id||req.user.home_company_id|| c, d.effectiveFrom, master.id, weeklyOffJson, employees.length, d.reason, idemKey || null, req.user.id, nowIso]
      );

      const siteOffs=await employeeWeeklyOffMatrix(q,c,employees.map(e=>e.id),d.effectiveFrom,horizonEnd);
      let rostersUpdated = 0;
      for (const emp of employees) {
        // Non-destructive effective-date slicing: cap assignments starting < effectiveFrom, replace >= effectiveFrom
        await q('UPDATE employee_shift_assignments SET effective_to=? WHERE company_id=? AND employee_id=? AND effective_from<? AND (effective_to IS NULL OR effective_to>=?)', [prevEndDay, c, emp.id, d.effectiveFrom, d.effectiveFrom]);
        await q('DELETE FROM employee_shift_assignments WHERE company_id=? AND employee_id=? AND effective_from>=?', [c, emp.id, d.effectiveFrom]);
        await q(
          'INSERT INTO employee_shift_assignments(id,company_id,employee_id,effective_from,effective_to,shift_master_id,weekly_off_json,batch_id,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
          [randomUUID(), c, emp.id, d.effectiveFrom, null, master.id, weeklyOffJson, batchId, d.reason, req.user.id, nowIso]
        );

        // Preserve historical rosters (< effectiveFrom); refresh future rosters in horizon [effectiveFrom..horizonEnd]
        const leaves = await q("SELECT start_date, end_date FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?", [c, emp.id, horizonEnd, d.effectiveFrom]);
        const cancelledDates = new Set((await q("SELECT shift_date FROM shift_rosters WHERE company_id=? AND employee_id=? AND shift_date>=? AND shift_date<=? AND status='Cancelled'",[c,emp.id,d.effectiveFrom,horizonEnd])).map(r=>r.shift_date));
        await q("DELETE FROM shift_rosters WHERE company_id=? AND employee_id=? AND shift_date>=? AND shift_date<=? AND status<>'Cancelled'", [c, emp.id, d.effectiveFrom, horizonEnd]);

        const tz = emp.time_zone || DEFAULT_TIME_ZONE;
        for (let i = 0; i < d.horizonDays; i++) {
          const dt = addDaysYmd(d.effectiveFrom, i);
          if (cancelledDates.has(dt)) continue;
          const dow = new Date(`${dt}T00:00:00.000Z`).getUTCDay();
          if ((d.weeklyOffDays ? weeklyOffSet.has(dow) : (siteOffs[emp.id]?.[dt]||[]).includes(dow))) continue;
          if (leaves.some(l => l.start_date <= dt && l.end_date >= dt)) continue;
          const win = buildShiftWindowUtc({
            attendanceDate: dt,
            startTime: master.start_time,
            endTime: master.end_time,
            overnight: Number(master.overnight) === 1,
            timeZone: tz,
            captureBeforeMinutes: Number(master.capture_before_minutes || 60),
            captureAfterMinutes: Number(master.capture_after_minutes || 90),
          });
          await q(
            'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [randomUUID(), c, emp.id, dt, win.shiftStartUtc, win.shiftEndUtc, win.captureStartUtc, win.captureEndUtc, Number(master.grace_minutes), nowIso, req.user.id, master.id, Number(master.version), 'Published', Number(master.break_minutes), Number(master.half_day_minutes), Number(master.min_present_minutes)]
          );
          rostersUpdated++;
        }
      }

      await audit(q, req.user, 'roster.bulk_shift_committed', batchId);
      const body = { batchId, effectiveFrom: d.effectiveFrom, horizonEndDate: horizonEnd, affectedCount: employees.length, rostersUpdated };
      await saveIdempotency(q, c, '/api/rosters/bulk-shift-change/commit', idemKey, 201, reqHash, body);
      result = { status: 201, body };
    });

    res.status(result.status).json(result.body);
  }));
}
