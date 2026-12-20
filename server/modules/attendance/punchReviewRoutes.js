import {requestScopedDb} from '../../db-scoped-view.js';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from '../../database.js';
import { sealedPeriodForPunch } from '../../sealed-time.js';
import { getEffectiveManagerEmployeeIds } from '../../security-governance.js';
import { evaluateDailyAttendance, buildShiftWindowUtc } from '../../../shared/attendance/punchCalculator.js';
import { canViewEmployeePunch } from './selfieStorage.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });

async function collectManagerTreeIds(q, companyId, rootManagerIds) {
  const lines = await q('SELECT employee_id, manager_employee_id FROM reporting_lines WHERE company_id=?', [companyId]);
  const children = new Map();
  for (const l of lines) {
    if (!children.has(l.manager_employee_id)) children.set(l.manager_employee_id, []);
    children.get(l.manager_employee_id).push(l.employee_id);
  }
  const visited = new Set(rootManagerIds);
  const stack = [...rootManagerIds];
  const reports = new Set();
  while (stack.length) {
    const cur = stack.pop();
    for (const kid of children.get(cur) || []) {
      reports.add(kid);
      if (!visited.has(kid)) { visited.add(kid); stack.push(kid); }
    }
  }
  return [...reports];
}

export function registerPunchReviewRoutes(app, { db, auth, can, wrap, audit, requireModule }) {
  const coreGuard = requireModule(db, 'CORE_ATTENDANCE_REG');

  app.get('/api/attendance/review-queue', auth, coreGuard, wrap(async (req, res) => {
    const c = req.user.company_id;
    const status = String(req.query.status || 'REVIEW_PENDING');
    const isAdmin = req.user.permissions.includes('attendance.read');
    const isManager = req.user.roles.includes('manager');
    const siteScope = req.user.sitePermissions?.['attendance.read'] || [];
    if (!isAdmin && !isManager && !siteScope.length) {
      throw fail('Not authorized to view punch review queue.', 403);
    }

    const where = ['p.company_id=?'];
    const args = [c];
    if (status !== 'ALL') {
      where.push('p.review_status=?');
      args.push(status);
    } else {
      where.push("p.review_status <> 'NONE'");
    }
    if (typeof req.query.employeeId === 'string' && req.query.employeeId.trim()) {
      where.push('p.employee_id=?');
      args.push(z.string().uuid().parse(req.query.employeeId.trim()));
    }
    if (typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)) {
      where.push('COALESCE(p.attendance_date, SUBSTR(p.occurred_at, 1, 10))>=?');
      args.push(req.query.from);
    }
    if (typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) {
      where.push('COALESCE(p.attendance_date, SUBSTR(p.occurred_at, 1, 10))<=?');
      args.push(req.query.to);
    }

    if (!isAdmin && siteScope.length) {
      const today = new Date().toISOString().slice(0, 10);
      const marks = siteScope.map(() => '?').join(',');
      where.push(`EXISTS (SELECT 1 FROM employee_assignments a WHERE a.company_id=p.company_id AND a.employee_id=p.employee_id AND a.site_id IN (${marks}) AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?))`);
      args.push(...siteScope, today, today);
    } else if (!isAdmin && isManager) {
      const selfRows = await requestScopedDb(db,req.user).query(
        "SELECT ea.employee_id FROM employee_accounts ea JOIN employees e ON e.id=ea.employee_id AND e.company_id=ea.company_id WHERE ea.company_id=? AND ea.user_id=? AND e.status='Active'",
        [c, req.user.id]
      );
      if (!selfRows.length) return res.json([]);
      const mgrIds = await getEffectiveManagerEmployeeIds(requestScopedDb(db,req.user).query, c, selfRows[0].employee_id);
      const treeIds = await collectManagerTreeIds(requestScopedDb(db,req.user).query, c, mgrIds);
      if (!treeIds.length) return res.json([]);
      where.push(`p.employee_id IN (${treeIds.map(() => '?').join(',')})`);
      args.push(...treeIds);
    }

    const rows = await requestScopedDb(db,req.user).query(
      `SELECT p.id, p.employee_id, e.employee_number, e.display_name, p.occurred_at,
              COALESCE(p.attendance_date, SUBSTR(p.occurred_at, 1, 10)) AS attendance_date,
              p.direction, p.source, p.capture_method, p.work_mode,
              p.is_mock_location, p.gps_accuracy_m, p.outside_geofence_m, p.geofence_status, p.distance_m,
              p.review_status, p.review_flags_json, p.reviewed_by, p.reviewed_at, p.review_note, p.row_version,
              CASE WHEN p.selfie_object_key IS NOT NULL OR p.selfie_data IS NOT NULL THEN 1 ELSE 0 END AS has_selfie
       FROM punches p
       JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.occurred_at DESC
       LIMIT 150`,
      args
    );

    res.json(rows.map(r => {
      let reviewFlags = [];
      try { if (r.review_flags_json) reviewFlags = JSON.parse(r.review_flags_json); } catch {}
      return {
        ...r,
        is_mock_location: Boolean(Number(r.is_mock_location)),
        has_selfie: Boolean(Number(r.has_selfie)),
        reviewFlags,
        row_version: Number(r.row_version || 1),
      };
    }));
  }));

  app.post('/api/attendance/punches/:id/review', auth, coreGuard, wrap(async (req, res) => {
    const punchId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      reason: z.string().trim().min(1).max(500),
      rowVersion: z.number().int().min(1),
    }).strict().parse(req.body);

    const c = req.user.company_id;
    const isAdmin = req.user.permissions.includes('attendance.write');
    const isManager = req.user.roles.includes('manager');
    if (!isAdmin && !isManager && !(req.user.sitePermissions?.['attendance.write']?.length)) {
      throw fail('Not authorized to review attendance punches.', 403);
    }

    let result;
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q('SELECT * FROM punches WHERE id=? AND company_id=?', [punchId, c]);
      if (!rows.length) throw fail('Punch not found.', 404);
      const punch = rows[0];

      if (!isAdmin) {
        const permitted = await canViewEmployeePunch(q, req.user, punch.employee_id);
        if (!permitted) throw fail('Punch is outside your reporting or site scope.', 403);
      }

      const selfRows = await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?', [c, req.user.id]);
      if (selfRows.some(s => s.employee_id === punch.employee_id)) {
        throw fail('You cannot approve or reject your own flagged punch.', 403);
      }

      if (Number(punch.row_version || 1) !== d.rowVersion) {
        throw fail('Punch was modified by another reviewer. Reload and retry.', 409, { code: 'VERSION_CONFLICT' });
      }

      const sealedPeriod = await sealedPeriodForPunch(q, c, punch.employee_id, punch.occurred_at);
      if (sealedPeriod) {
        throw fail(`Period ${sealedPeriod} is sealed; punch review status cannot be modified.`, 409, { code: 'PERIOD_SEALED' });
      }

      const nowIso = new Date().toISOString();
      const nextVersion = Number(punch.row_version || 1) + 1;
      await q(
        'UPDATE punches SET review_status=?, reviewed_by=?, reviewed_at=?, review_note=?, row_version=? WHERE id=? AND company_id=? AND row_version=?',
        [d.decision, req.user.id, nowIso, d.reason, nextVersion, punchId, c, d.rowVersion]
      );
      await audit(q, req.user, `punch.review_${d.decision.toLowerCase()}`, punchId);

      const attDate = punch.attendance_date || String(punch.occurred_at).slice(0, 10);
      const dayPunches = await q(
        'SELECT id, occurred_at, direction, review_status FROM punches WHERE company_id=? AND employee_id=? AND COALESCE(attendance_date, SUBSTR(occurred_at, 1, 10))=? ORDER BY occurred_at, id',
        [c, punch.employee_id, attDate]
      );
      const policy = (await q('SELECT punch_mode, auto_break_minutes, break_threshold_minutes FROM attendance_policies WHERE company_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1', [c, attDate]))[0] || {};
      const dailySummary = evaluateDailyAttendance({
        punchMode: policy.punch_mode || 'FIRST_LAST',
        punches: dayPunches,
        shift: buildShiftWindowUtc({ attendanceDate: attDate, timeZone: DEFAULT_TIME_ZONE }),
        autoBreakMinutes: Number(policy.auto_break_minutes || 0),
        breakThresholdMinutes: Number(policy.break_threshold_minutes || 360),
      });

      result = {
        id: punchId,
        reviewStatus: d.decision,
        reviewedAt: nowIso,
        reviewNote: d.reason,
        rowVersion: nextVersion,
        dailySummary,
      };
    });
    res.json(result);
  }));

  app.post('/api/employees/:id/reset-device', auth, coreGuard, can('people.write', 'access.employees'), wrap(async (req, res) => {
    const empId = z.string().uuid().parse(req.params.id);
    const d = z.object({
      reason: z.string().trim().min(1).max(300),
      rowVersion: z.number().int().min(1).optional(),
    }).strict().parse(req.body);

    const c = req.user.company_id;
    let payload;
    await requestScopedDb(db,req.user).transaction(async q => {
      const rows = await q(
        'SELECT id, primary_device_id, device_reset_count, row_version FROM employees WHERE id=? AND company_id=?',
        [empId, c]
      );
      if (!rows.length) throw fail('Employee not found.', 404);
      const emp = rows[0];
      if (d.rowVersion !== undefined && Number(emp.row_version || 1) !== d.rowVersion) {
        throw fail('Employee profile changed. Reload and retry.', 409, { code: 'VERSION_CONFLICT' });
      }
      const nowIso = new Date().toISOString();
      const nextCount = Number(emp.device_reset_count || 0) + 1;
      const nextVersion = Number(emp.row_version || 1) + 1;
      await q(
        'UPDATE employees SET primary_device_id=NULL, device_bound_at=NULL, device_reset_count=?, device_last_reset_by=?, device_last_reset_at=?, row_version=? WHERE id=? AND company_id=?',
        [nextCount, req.user.id, nowIso, nextVersion, empId, c]
      );
      await audit(q, req.user, 'employee.device_reset', empId);
      payload = {
        employeeId: empId,
        primaryDeviceId: null,
        deviceResetCount: nextCount,
        deviceLastResetBy: req.user.id,
        deviceLastResetAt: nowIso,
        rowVersion: nextVersion,
        reason: d.reason,
      };
    });
    res.json(payload);
  }));
}
