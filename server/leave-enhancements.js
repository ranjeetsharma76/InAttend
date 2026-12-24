import {sealBlockers} from '../shared/finance/sealChecks.js';
import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';
import {approvalPage} from './modules/attendance/approvalPagination.js';
import {employeeWeeklyOffMatrix} from './modules/onboarding/siteWeeklyOff.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { balanceOf } from './leave-balances.js';
import {round2Exact, subExact} from '../shared/finance/exactDecimal.js';
import {runLeaveWrite} from './modules/attendance/leaveWriteIdempotency.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const round2 = round2Exact;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
  const date=new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
},'Invalid date.');
const periodRe = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);



export function registerLeaveAndPayrollEnhancements(app, { db, auth, can, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?', [user.id, user.company_id, 'Active']);
    if (!rows.length) throw fail('No active employee linked.', 403);
    return rows[0].id;
  };

  async function ensureCompOffType(q, user) {
    const existing = await q('SELECT id FROM leave_types WHERE company_id=? AND code=?', [user.company_id, 'CO']);
    if (existing.length) return existing[0].id;
    const id = randomUUID();
    await q(
      'INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,created_at,prorate_mid_period,min_service_days,expiry_months,encashable,encashment_max) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, user.company_id, 'CO', 'Compensatory off', 1, 1, null, 'none', null, 'Active', new Date().toISOString(), 0, 0, 3, 0, null]
    );
    return id;
  }

  // ---------- 1. Compensatory Off (with anti-overtime double-dipping) ----------
  app.get('/api/self/comp-off', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    res.json(await requestScopedDb(db,req.user).query('SELECT * FROM comp_off_requests WHERE company_id=? AND employee_id=? ORDER BY submitted_at DESC LIMIT 100', [req.user.company_id, emp]));
  }));

  app.post('/api/self/comp-off', auth, wrap(async (req, res) => {
    const d = z.object({
      workDate: isoDate,
      rosterId: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
      hoursWorked: z.number().min(2).max(24),
      creditDays: z.number().refine(v => v === 0.5 || v === 1, 'Credit days must be 0.5 or 1.'),
      reason: text(1, 500),
    }).parse(req.body);
    const id = randomUUID();
    const result = await runLeaveWrite({db, req, action:'comp-off:submit', payload:d, status:201}, async q => {
      const c = req.user.company_id, emp = await linked(q, req.user);
      const mgr = await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?', [c, emp]);
      if (!mgr.length) throw fail('No reporting manager is assigned.', 400);
      if (d.rosterId) {
        const r = await q('SELECT id, shift_date FROM active_shift_rosters WHERE id=? AND company_id=? AND employee_id=?', [d.rosterId, c, emp]);
        if (!r.length) throw fail('Assigned shift not found.', 404);
        if (r[0].shift_date !== d.workDate) throw fail('Work date must match the assigned shift date.', 400);
        const ot = await q("SELECT id FROM overtime_requests WHERE company_id=? AND roster_id=? AND status IN ('Pending','Approved')", [c, d.rosterId]);
        if (ot.length) throw fail('Overtime was already requested or approved for this shift. The same shift cannot be both paid as overtime and credited as comp-off.', 409);
        const otAppr = await q("SELECT id FROM overtime_approvals WHERE company_id=? AND employee_id=? AND work_date IN (?,?) AND status IN ('Pending','Approved')", [c, emp, d.workDate, r[0].shift_date]);
        if (otAppr.length) throw fail('An overtime approval already exists for this shift date. The same shift cannot be both paid as overtime and credited as comp-off.', 409);
        const dup = await q("SELECT id FROM comp_off_requests WHERE company_id=? AND roster_id=? AND status IN ('Pending','Approved')", [c, d.rosterId]);
        if (dup.length) throw fail('Comp-off was already requested for this shift.', 409);
      } else {
        const otByDate = await q("SELECT o.id FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id WHERE o.company_id=? AND o.employee_id=? AND r.shift_date=? AND o.status IN ('Pending','Approved')", [c, emp, d.workDate]);
        if (otByDate.length) throw fail('Overtime was already requested or approved for this date.', 409);
        const otAppr = await q("SELECT id FROM overtime_approvals WHERE company_id=? AND employee_id=? AND work_date=? AND status IN ('Pending','Approved')", [c, emp, d.workDate]);
        if (otAppr.length) throw fail('An overtime approval already exists for this date. The same date cannot be both paid as overtime and credited as comp-off.', 409);
      }
      const dupDate = await q("SELECT id FROM comp_off_requests WHERE company_id=? AND employee_id=? AND work_date=? AND status IN ('Pending','Approved')", [c, emp, d.workDate]);
      if (dupDate.length) throw fail('Comp-off was already requested for this date.', 409);
      const exp = new Date(Date.parse(d.workDate + 'T00:00:00Z') + 90 * 86400000).toISOString().slice(0, 10);
      await q(
        'INSERT INTO comp_off_requests(id,company_id,employee_id,roster_id,work_date,hours_worked,credit_days,reason,status,expires_at,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, c, emp, d.rosterId || null, d.workDate, d.hoursWorked, d.creditDays, d.reason, 'Pending', exp, req.user.id, new Date().toISOString()]
      );
      await audit(q, req.user, 'comp_off.requested', id);
      return {id};
    });
    res.status(result.status).json(result.body);
  }));

  app.get('/api/team/comp-off/paged', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager')) throw fail('Manager access required.', 403);
    const c=req.user.company_id, me=await linked(requestScopedDb(db,req.user).query,req.user), scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,me,'r.employee_id','r.company_id');
    res.json(await approvalPage(requestScopedDb(db,req.user).query,req.query,{select:'r.*, e.display_name, e.employee_number',from:'FROM comp_off_requests r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id',where:`r.company_id=? AND ${scope}`,args:[c],order:'r.submitted_at DESC,r.id DESC'}));
  }));
  app.get('/api/team/comp-off', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager') && !req.user.permissions.includes('leave.read')) throw fail('Manager or leave admin access required.', 403);
    const c = req.user.company_id;
    if (req.user.permissions.includes('leave.read') && req.query.scope === 'all') {
      return res.json(await requestScopedDb(db,req.user).query('SELECT r.*, e.display_name, e.employee_number FROM comp_off_requests r JOIN employees e ON e.id=r.employee_id WHERE r.company_id=? ORDER BY r.submitted_at DESC LIMIT 200', [c]));
    }
    const me = await linked(requestScopedDb(db,req.user).query, req.user);
    const scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,me,'r.employee_id','r.company_id');
    res.json(await requestScopedDb(db,req.user).query(
      `SELECT r.*, e.display_name, e.employee_number FROM comp_off_requests r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND ${scope} ORDER BY r.submitted_at DESC LIMIT 100`,
      [c]
    ));
  }));

  app.get('/api/leave/comp-off', auth, can('leave.read'), wrap(async (req, res) => {
    res.json(await requestScopedDb(db,req.user).query('SELECT r.*, e.display_name, e.employee_number FROM comp_off_requests r JOIN employees e ON e.id=r.employee_id WHERE r.company_id=? ORDER BY r.submitted_at DESC LIMIT 200', [req.user.company_id]));
  }));

  app.post('/api/team/comp-off/:id/decision', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager') && !req.user.permissions.includes('leave.admin')) throw fail('Not authorized to decide comp-off requests.', 403);
    const d = z.object({ decision: z.enum(['Approved', 'Rejected']), reason: text(1, 500) }).parse(req.body);
    await runLeaveWrite({db, req, action:`comp-off:decision:${req.params.id}`, payload:d, status:204}, async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM comp_off_requests WHERE id=? AND company_id=?', [req.params.id, c]);
      if (!rows.length) throw fail('Comp-off request not found.', 404);
      const r = rows[0];
      if (r.status !== 'Pending') throw fail('Request already decided.', 409);
      const self = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?', [req.user.id, c]);
      if (r.submitted_by === req.user.id || (self.length && self[0].employee_id === r.employee_id)) throw fail('You cannot decide your own comp-off request.', 403);
      if (!req.user.permissions.includes('leave.admin')) {
        const me = await linked(q, req.user);
        const scope=await approvalTeamPredicate(q,c,me,'e.id','e.company_id');
        const line = await q(`SELECT e.id FROM employees e WHERE e.company_id=? AND e.id=? AND ${scope}`, [c, r.employee_id]);
        if (!line.length) throw fail('Request not found.', 404);
      }
      let ledgerEntryId = null;
      if (d.decision === 'Approved') {
        const credited = await q("SELECT id FROM comp_off_requests WHERE company_id=? AND employee_id=? AND work_date=? AND status='Approved'", [c, r.employee_id, r.work_date]);
        if (credited.length) throw fail('Comp-off was already approved for this date.', 409);
        if (r.roster_id) {
          const ot = await q("SELECT id FROM overtime_requests WHERE company_id=? AND roster_id=? AND status IN ('Pending','Approved')", [c, r.roster_id]);
          if (ot.length) throw fail('Cannot approve comp-off: an overtime request exists for this shift.', 409);
        }
        const otReqByDate = await q(
          "SELECT o.id FROM overtime_requests o JOIN active_shift_rosters sr ON sr.id=o.roster_id WHERE o.company_id=? AND o.employee_id=? AND sr.shift_date=? AND o.status IN ('Pending','Approved')",
          [c, r.employee_id, r.work_date]
        );
        if (otReqByDate.length) throw fail('Cannot approve comp-off: an overtime request already exists for this date.', 409);
        const otApprByDate = await q(
          "SELECT id FROM overtime_approvals WHERE company_id=? AND employee_id=? AND work_date=? AND status IN ('Pending','Approved')",
          [c, r.employee_id, r.work_date]
        );
        if (otApprByDate.length) throw fail('Cannot approve comp-off: an overtime approval already exists for this date. The same shift cannot receive both overtime pay and comp-off.', 409);
        const typeId = await ensureCompOffType(q, req.user);
        ledgerEntryId = randomUUID();
        await q(
          'INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,request_id,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [ledgerEntryId, c, r.employee_id, typeId, 'credit', round2(Number(r.credit_days)), r.work_date, r.work_date.slice(0, 7), r.id, `compoff:${r.id}`, `Comp-off for ${r.work_date} (expires ${r.expires_at}): ${d.reason}`, new Date().toISOString(), req.user.id]
        );
      }
      await q('UPDATE comp_off_requests SET status=?,decided_by=?,decided_at=?,decision_reason=?,ledger_entry_id=? WHERE id=? AND company_id=?', [d.decision, req.user.id, new Date().toISOString(), d.reason, ledgerEntryId, r.id, c]);
      await audit(q, req.user, 'comp_off.' + d.decision.toLowerCase(), r.id);
    });
    res.status(204).end();
  }));

  // ---------- 2. Leave Encashment (with payroll handoff integration) ----------
  app.get('/api/self/encashment', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    res.json(await requestScopedDb(db,req.user).query(
      'SELECT r.*, t.name AS leave_type, t.code AS leave_code FROM leave_encashment_requests r JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? ORDER BY r.submitted_at DESC LIMIT 100',
      [req.user.company_id, emp]
    ));
  }));

  app.post('/api/self/encashment', auth, wrap(async (req, res) => {
    const d = z.object({
      leaveTypeId: z.string().uuid(),
      days: z.number().min(0.5).max(366).refine(v => Math.round(v * 2) === v * 2, 'Use whole or half days.'),
      period: periodRe.optional().or(z.literal('').transform(() => undefined)),
      reason: text(1, 500),
    }).parse(req.body);
    const id = randomUUID();
    const result = await runLeaveWrite({db, req, action:'encashment:submit', payload:d, status:201}, async q => {
      const c = req.user.company_id, emp = await linked(q, req.user);
      const t = await q('SELECT * FROM leave_types WHERE id=? AND company_id=? AND status=?', [d.leaveTypeId, c, 'Active']);
      if (!t.length) throw fail('Leave type not found.', 404);
      if (!Number(t[0].encashable) || !Number(t[0].tracks_balance)) throw fail('This leave type is not eligible for encashment.', 400);
      if (t[0].encashment_max !== null && d.days > Number(t[0].encashment_max)) {
        throw fail(`Encashment cannot exceed ${t[0].encashment_max} day(s) for ${t[0].name}.`, 400);
      }
      const bal = await balanceOf(q, c, emp, d.leaveTypeId);
      const pendLeave = (await q("SELECT COALESCE(SUM(leave_days),0) AS n FROM leave_requests WHERE company_id=? AND employee_id=? AND leave_type_id=? AND status='Pending'", [c, emp, d.leaveTypeId]))[0].n;
      const pendEncash = (await q("SELECT COALESCE(SUM(days),0) AS n FROM leave_encashment_requests WHERE company_id=? AND employee_id=? AND leave_type_id=? AND status='Pending'", [c, emp, d.leaveTypeId]))[0].n;
      const avail = subExact(subExact(bal.days, pendLeave), pendEncash);
      if (avail < d.days) throw fail(`Insufficient balance: ${avail} day(s) available after pending leave and encashment requests.`, 409);
      const period = d.period || new Date().toISOString().slice(0, 7);
      await q(
        'INSERT INTO leave_encashment_requests(id,company_id,employee_id,leave_type_id,days,period,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        [id, c, emp, d.leaveTypeId, d.days, period, d.reason, 'Pending', req.user.id, new Date().toISOString()]
      );
      await audit(q, req.user, 'leave_encashment.requested', id);
      return {id};
    });
    res.status(result.status).json(result.body);
  }));

  app.get('/api/leave/encashment', auth, can('leave.read'), wrap(async (req, res) => {
    res.json(await requestScopedDb(db,req.user).query(
      'SELECT r.*, e.display_name, e.employee_number, t.name AS leave_type, t.code AS leave_code FROM leave_encashment_requests r JOIN employees e ON e.id=r.employee_id JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? ORDER BY r.submitted_at DESC LIMIT 200',
      [req.user.company_id]
    ));
  }));

  app.post('/api/leave/encashment/:id/decision', auth, can('leave.admin'), wrap(async (req, res) => {
    const d = z.object({ decision: z.enum(['Approved', 'Rejected']), reason: text(1, 500) }).parse(req.body);
    await runLeaveWrite({db, req, action:`encashment:decision:${req.params.id}`, payload:d, status:204}, async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM leave_encashment_requests WHERE id=? AND company_id=?', [req.params.id, c]);
      if (!rows.length) throw fail('Encashment request not found.', 404);
      const r = rows[0];
      if (r.status !== 'Pending') throw fail('Request already decided.', 409);
      const self = await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?', [req.user.id, c]);
      if (r.submitted_by === req.user.id || (self.length && self[0].employee_id === r.employee_id)) throw fail('A different administrator must decide this request.', 403);
      let ledgerEntryId = null;
      if (d.decision === 'Approved') {
        const bal = await balanceOf(q, c, r.employee_id, r.leave_type_id);
        if (bal.days < Number(r.days)) throw fail(`Insufficient balance (${bal.days} day(s) remaining).`, 409);
        ledgerEntryId = randomUUID();
        const eff = r.period ? `${r.period}-01` : new Date().toISOString().slice(0, 10);
        await q(
          'INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,request_id,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [ledgerEntryId, c, r.employee_id, r.leave_type_id, 'encashment', -round2(Number(r.days)), eff, r.period, r.id, `encashment:${r.id}`, `Leave encashment (${r.period || 'payroll'}): ${d.reason}`, new Date().toISOString(), req.user.id]
        );
      }
      await q('UPDATE leave_encashment_requests SET status=?,decided_by=?,decided_at=?,decision_reason=?,ledger_entry_id=? WHERE id=? AND company_id=?', [d.decision, req.user.id, new Date().toISOString(), d.reason, ledgerEntryId, r.id, c]);
      await audit(q, req.user, 'leave_encashment.' + d.decision.toLowerCase(), r.id);
    });
    res.status(204).end();
  }));

  // ---------- 3. Dedicated Payroll Workspace Overview & Employee Breakdown ----------
  app.get('/api/payroll/periods/overview', auth, can('payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const drafts = await requestScopedDb(db,req.user).query(
      "SELECT d.id,d.period,d.created_at,COALESCE(r.state,'Open') AS state,r.changed_at,(SELECT COUNT(*) FROM payroll_evidence_snapshots s WHERE s.draft_id=d.id AND s.company_id=d.company_id) AS snapshot_count,(SELECT MAX(v.version) FROM payroll_calculation_versions v WHERE v.draft_id=d.id AND v.company_id=d.company_id) AS latest_version,(SELECT COUNT(*) FROM payroll_sealed_snapshots ss WHERE ss.draft_id=d.id AND ss.company_id=d.company_id) AS sealed_count,(SELECT COUNT(*) FROM payroll_site_signoff_policies p WHERE p.draft_id=d.id AND p.company_id=d.company_id) AS site_signoff_required FROM payroll_period_drafts d LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id WHERE d.company_id=? ORDER BY d.period DESC",
      [c]
    );
    const activeSites = Number((await requestScopedDb(db,req.user).query("SELECT COUNT(*) AS n FROM sites WHERE company_id=? AND status='Active'", [c]))[0].n);
    const out = [];
    for (const d of drafts) {
      const start = d.period + '-01';
      const next = new Date(Date.UTC(Number(d.period.slice(0, 4)), Number(d.period.slice(5, 7)), 1)).toISOString().slice(0, 10);
      const [rosters, pendReg, pendLeave, heldDev, latestCalc, signedSites, encashments] = await requestScopedDb(db,req.user).transaction(async q => [
        await q('SELECT COUNT(*) AS shifts, COUNT(DISTINCT employee_id) AS employees FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<?', [c, start, next]),
        await q("SELECT COUNT(*) AS n FROM regularization_requests WHERE company_id=? AND status='Pending' AND occurred_at>=? AND occurred_at<?", [c, start + 'T00:00:00.000Z', next + 'T00:00:00.000Z']),
        await q("SELECT COUNT(*) AS n FROM leave_requests WHERE company_id=? AND status='Pending' AND start_date<? AND end_date>=?", [c, next, start]),
        await q("SELECT COUNT(*) AS n FROM device_event_log WHERE company_id=? AND status IN ('unmapped','sealed_hold','rejected')", [c]),
        await q('SELECT id,version,payload,created_at FROM payroll_calculation_versions WHERE company_id=? AND draft_id=? ORDER BY version DESC LIMIT 1', [c, d.id]),
        await q('SELECT COUNT(DISTINCT s.site_id) AS n FROM payroll_site_signoffs s WHERE s.company_id=? AND s.draft_id=? AND NOT EXISTS (SELECT 1 FROM payroll_site_signoff_withdrawals w WHERE w.signoff_id=s.id)', [c, d.id]),
        await q("SELECT COALESCE(SUM(days),0) AS days, COUNT(*) AS n FROM leave_encashment_requests WHERE company_id=? AND period=? AND status='Approved'", [c, d.period]),
      ]);
      let blockers = [];
      if (latestCalc.length) {
        try { blockers = JSON.parse(latestCalc[0].payload)?.calculation?.blockers || []; } catch {}
      }
      out.push({
        id: d.id,
        period: d.period,
        state: d.state,
        createdAt: d.created_at,
        changedAt: d.changed_at,
        snapshotCount: Number(d.snapshot_count),
        latestVersion: d.latest_version ? Number(d.latest_version) : null,
        latestVersionId: latestCalc[0]?.id || null,
        sealedCount: Number(d.sealed_count),
        siteSignoffRequired: Number(d.site_signoff_required) > 0,
        sitesSigned: Number(signedSites[0].n),
        activeSites,
        assignedShifts: Number(rosters[0].shifts),
        employeesWithShifts: Number(rosters[0].employees),
        pendingRegularizations: Number(pendReg[0].n),
        pendingLeave: Number(pendLeave[0].n),
        unresolvedDeviceEvents: Number(heldDev[0].n),
        blockerCount: sealBlockers(blockers).length,
        approvedEncashmentDays: Number(encashments[0].days),
        approvedEncashmentCount: Number(encashments[0].n),
      });
    }
    res.json(out);
  }));

  app.get('/api/payroll/drafts/:id/employees', auth, can('payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const drafts = await requestScopedDb(db,req.user).query('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?', [req.params.id, c]);
    if (!drafts.length) throw fail('Period draft not found.', 404);
    const period = drafts[0].period;
    const start = period + '-01';
    const next = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const daysInMonth = Math.round((Date.parse(next + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000);

    const employees = await requestScopedDb(db,req.user).query(
      "SELECT DISTINCT e.id,e.employee_number,e.display_name,s.name AS site_name FROM employees e JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id LEFT JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_from<? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id WHERE e.company_id=? AND em.start_date<? AND (em.end_date IS NULL OR em.end_date>=?) ORDER BY e.display_name",
      [next, start, c, next, start]
    );
    const rows = [];
    for (const e of employees) {
      const [shifts, punches, unpaidLeave, absences, overtime, arrears, encash] = await requestScopedDb(db,req.user).transaction(async q => [
        await q('SELECT COUNT(*) AS n FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date>=? AND shift_date<?', [c, e.id, start, next]),
        await q('SELECT COUNT(*) AS n FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<?', [c, e.id, start + 'T00:00:00.000Z', next + 'T00:00:00.000Z']),
        await q("SELECT COALESCE(SUM(r.leave_days),0) AS n FROM leave_requests r JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? AND r.status='Approved' AND t.paid=0 AND r.start_date<? AND r.end_date>=?", [c, e.id, next, start]),
        await q('SELECT COUNT(*) AS n FROM payroll_confirmed_absences WHERE company_id=? AND employee_id=? AND absence_date>=? AND absence_date<? AND revoked_at IS NULL', [c, e.id, start, next]),
        await q("SELECT COALESCE(SUM(o.requested_minutes),0) AS n FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id WHERE o.company_id=? AND o.employee_id=? AND o.status='Approved' AND r.shift_date>=? AND r.shift_date<?", [c, e.id, start, next]),
        await q("SELECT COALESCE(SUM(a.payable_day_delta),0) AS days, COALESCE(SUM(a.overtime_minute_delta),0) AS ot FROM payroll_arrears a WHERE a.company_id=? AND a.target_draft_id=? AND a.employee_id=? AND a.status='Approved' AND NOT EXISTS (SELECT 1 FROM payroll_arrears_voids v WHERE v.arrears_id=a.id)", [c, req.params.id, e.id]),
        await q("SELECT COALESCE(SUM(days),0) AS n FROM leave_encashment_requests WHERE company_id=? AND employee_id=? AND period=? AND status='Approved'", [c, e.id, period]),
      ]);
      const unpaidDays = Number(unpaidLeave[0].n);
      const confirmedAbsences = Number(absences[0].n);
      const arrearsDays = Number(arrears[0].days);
      const encashmentDays = Number(encash[0].n);
      const payableDays = Math.max(0, round2(daysInMonth - unpaidDays - confirmedAbsences + arrearsDays));
      rows.push({
        employeeId: e.id,
        employeeNumber: e.employee_number,
        displayName: e.display_name,
        siteName: e.site_name || 'Unassigned',
        calendarDays: daysInMonth,
        rosteredShifts: Number(shifts[0].n),
        punchCount: Number(punches[0].n),
        unpaidLeaveDays: unpaidDays,
        confirmedAbsenceDays: confirmedAbsences,
        approvedOvertimeMinutes: Number(overtime[0].n),
        arrearsPayableDays: arrearsDays,
        arrearsOvertimeMinutes: Number(arrears[0].ot),
        encashmentDays,
        payableDays,
      });
    }
    res.json({ period, calendarDays: daysInMonth, employees: rows, boundaryNote: 'Attendance-to-payroll handoff only. Gross salary, tax, PF, ESI and statutory deductions remain outside this module.' });
  }));

  app.get('/api/payroll/drafts/:id/summary.csv', auth, can('payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const drafts = await requestScopedDb(db,req.user).query('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?', [req.params.id, c]);
    if (!drafts.length) throw fail('Period draft not found.', 404);
    const period = drafts[0].period;
    const start = period + '-01';
    const next = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 1)).toISOString().slice(0, 10);
    const daysInMonth = Math.round((Date.parse(next + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000);
    const employees = await requestScopedDb(db,req.user).query(
      "SELECT DISTINCT e.id,e.employee_number,e.display_name,s.name AS site_name FROM employees e JOIN employments em ON em.employee_id=e.id AND em.company_id=e.company_id LEFT JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_from<? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN sites s ON s.id=a.site_id WHERE e.company_id=? AND em.start_date<? AND (em.end_date IS NULL OR em.end_date>=?) ORDER BY e.display_name",
      [next, start, c, next, start]
    );
    const lines = [['period', 'employee_number', 'display_name', 'site', 'calendar_days', 'unpaid_leave_days', 'confirmed_absences', 'arrears_days', 'payable_days', 'approved_overtime_minutes', 'approved_encashment_days', 'boundary_note']];
    for (const e of employees) {
      const [unpaidLeave, absences, overtime, arrears, encash] = await requestScopedDb(db,req.user).transaction(async q => [
        await q("SELECT COALESCE(SUM(r.leave_days),0) AS n FROM leave_requests r JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? AND r.status='Approved' AND t.paid=0 AND r.start_date<? AND r.end_date>=?", [c, e.id, next, start]),
        await q('SELECT COUNT(*) AS n FROM payroll_confirmed_absences WHERE company_id=? AND employee_id=? AND absence_date>=? AND absence_date<? AND revoked_at IS NULL', [c, e.id, start, next]),
        await q("SELECT COALESCE(SUM(o.requested_minutes),0) AS n FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id WHERE o.company_id=? AND o.employee_id=? AND o.status='Approved' AND r.shift_date>=? AND r.shift_date<?", [c, e.id, start, next]),
        await q("SELECT COALESCE(SUM(a.payable_day_delta),0) AS days FROM payroll_arrears a WHERE a.company_id=? AND a.target_draft_id=? AND a.employee_id=? AND a.status='Approved' AND NOT EXISTS (SELECT 1 FROM payroll_arrears_voids v WHERE v.arrears_id=a.id)", [c, req.params.id, e.id]),
        await q("SELECT COALESCE(SUM(days),0) AS n FROM leave_encashment_requests WHERE company_id=? AND employee_id=? AND period=? AND status='Approved'", [c, e.id, period]),
      ]);
      const unpaid = Number(unpaidLeave[0].n), abs = Number(absences[0].n), arr = Number(arrears[0].days);
      const payable = Math.max(0, round2(daysInMonth - unpaid - abs + arr));
      lines.push([period, e.employee_number, e.display_name, e.site_name || '', daysInMonth, unpaid, abs, arr, payable, Number(overtime[0].n), Number(encash[0].n), 'Attendance handoff only; no salary/statutory calculations']);
    }
    await requestScopedDb(db,req.user).transaction(async q => audit(q, req.user, 'payroll.summary_exported', req.params.id));
    res.type('text/csv').set('Content-Disposition', `attachment; filename="inattend-payroll-summary-${period}.csv"`).send(lines.map(l => l.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }));

  // ---------- 4. Who's Away Calendar (Team / Site / Company) ----------
  app.get('/api/leave/who-is-away', auth, wrap(async (req, res) => {
    const from = isoDate.parse(req.query.from);
    const to = isoDate.parse(req.query.to);
    if (to < from || Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z') > 62 * 86400000) {
      throw fail('Select a range of up to 62 days.', 400);
    }
    const scope = String(req.query.scope || 'team');
    if (!['team', 'site', 'company'].includes(scope)) throw fail('Invalid scope.', 400);
    const siteIdFilter = typeof req.query.siteId === 'string' && req.query.siteId.trim() ? z.string().uuid().parse(req.query.siteId.trim()) : null;
    const deptIdFilter = typeof req.query.departmentId === 'string' && req.query.departmentId.trim() ? z.string().uuid().parse(req.query.departmentId.trim()) : null;
    const c = req.user.company_id;

    const hasCompanyLeave = req.user.permissions.includes('leave.read');
    const siteLeaveScope = req.user.sitePermissions?.['leave.read'] || [];
    const isManager = req.user.roles.includes('manager');

    if (scope === 'company' && !hasCompanyLeave) throw fail('Leave administrator access required.', 403);
    if (scope === 'site' && !hasCompanyLeave && !siteLeaveScope.length) throw fail('Site leave access required.', 403);
    if (scope === 'team' && !isManager) throw fail('Manager access required.', 403);

    let rawEmployees = [];
    if (scope === 'team') {
      const me = await linked(requestScopedDb(db,req.user).query, req.user);
      rawEmployees = await requestScopedDb(db,req.user).query(
        `SELECT e.id,e.employee_number,e.display_name,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.effective_from
         FROM reporting_lines r
         JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id
         LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
         WHERE r.company_id=? AND r.manager_employee_id=? AND e.status='Active'
         ORDER BY e.display_name, a.effective_from DESC`,
        [to, from, c, me]
      );
    } else if (scope === 'site' && !hasCompanyLeave) {
      const marks = siteLeaveScope.map(() => '?').join(',');
      rawEmployees = await requestScopedDb(db,req.user).query(
        `SELECT e.id,e.employee_number,e.display_name,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.effective_from
         FROM employees e
         JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
         WHERE e.company_id=? AND e.status='Active' AND a.site_id IN (${marks})
         ORDER BY e.display_name, a.effective_from DESC LIMIT 400`,
        [to, from, c, ...siteLeaveScope]
      );
    } else {
      rawEmployees = await requestScopedDb(db,req.user).query(
        `SELECT e.id,e.employee_number,e.display_name,a.site_id,s.name AS site_name,a.department_id,dp.name AS department_name,a.effective_from
         FROM employees e
         LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=a.company_id
         WHERE e.company_id=? AND e.status='Active'
         ORDER BY e.display_name, a.effective_from DESC LIMIT 400`,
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

    const siteMap = new Map();
    const deptMap = new Map();
    for (const e of allEmployees) {
      if (e.site_id && e.site_name) siteMap.set(e.site_id, e.site_name);
      if (e.department_id && e.department_name) deptMap.set(e.department_id, e.department_name);
    }
    const sites = [...siteMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const departments = [...deptMap.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));

    const employees = allEmployees.filter(e => {
      if (siteIdFilter && e.site_id !== siteIdFilter) return false;
      if (deptIdFilter && e.department_id !== deptIdFilter) return false;
      return true;
    });

    const [calRows, holidays] = await requestScopedDb(db,req.user).transaction(async q => [
      await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?', [c]),
      await q('SELECT id,holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=? ORDER BY holiday_date', [c, from, to]),
    ]);
    const weeklyOffDays = calRows.length ? JSON.parse(calRows[0].weekly_off_days) : [0, 6];

    if (!employees.length) {
      return res.json({ from, to, weeklyOffDays, holidays, sites, departments, employees: [], leaves: [], workModes: [] });
    }
    const ids = employees.map(e => e.id);
    const marks = ids.map(() => '?').join(',');
    const [leaves, workModes] = await requestScopedDb(db,req.user).transaction(async q => [
      await q(
        `SELECT r.id,r.employee_id,r.start_date,r.end_date,r.leave_days,r.status,r.reason,t.code AS leave_code,t.name AS leave_type
         FROM leave_requests r
         LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id
         WHERE r.company_id=? AND r.employee_id IN (${marks}) AND r.status IN ('Pending','Approved') AND r.start_date<=? AND r.end_date>=?
         ORDER BY r.start_date`,
        [c, ...ids, to, from]
      ),
      await q(
        `SELECT w.id,w.employee_id,w.mode,w.start_date,w.end_date,w.location_note,w.reason,w.status
         FROM work_mode_requests w
         WHERE w.company_id=? AND w.employee_id IN (${marks}) AND w.status IN ('Pending','Approved') AND w.start_date<=? AND w.end_date>=?
         ORDER BY w.start_date`,
        [c, ...ids, to, from]
      ),
    ]);

    const weeklyOffByEmployee=await employeeWeeklyOffMatrix(requestScopedDb(db,req.user).query,c,ids,from,to);
    res.json({ from, to, weeklyOffDays, weeklyOffByEmployee, holidays, sites, departments, employees, leaves, workModes });
  }));
}
