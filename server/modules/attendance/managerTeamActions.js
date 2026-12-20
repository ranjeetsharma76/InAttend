import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { approvalTeamPredicate } from './approvalTeamScope.js';
import { registerManagerOnBehalf } from './managerOnBehalf.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const t = new Date(`${v}T00:00:00.000Z`);
  return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === v;
}, 'Invalid date.');

async function assertPeriodOpen(q, companyId, dateStr) {
  const period = dateStr.slice(0, 7);
  const locks = await q(
    "SELECT s.state FROM payroll_period_drafts d JOIN payroll_reconciliation s ON s.draft_id=d.id AND s.company_id=d.company_id WHERE d.company_id=? AND s.state IN ('Closing','Sealed') AND d.period=?",
    [companyId, period]
  );
  if (locks.length) throw fail(`Period ${period} is ${locks[0].state.toLowerCase()} and locked.`, 409);
}

async function resolveManagerEmp(q, user) {
  const rows = await q(
    "SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status='Active'",
    [user.id, user.company_id]
  );
  if (!rows.length) throw fail('No active employee is linked to this manager account.', 403);
  return rows[0].id;
}

export function registerManagerTeamActions(app, { db, auth, wrap, audit }) {
  // Fail closed until these new paths use the canonical roster and sealed-period services.
  for (const path of ['/api/team/swaps/direct']) {
    app.post(path, auth, (_req, res) => res.status(409).json({ error: 'This action is unavailable until roster and period safeguards are verified. Use the existing approval workflow.' }));
  }
  registerManagerOnBehalf(app,{db,auth,wrap,audit});
  app.get('/api/team/action-context', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager')) throw fail('Manager access required.', 403);
    const c = req.user.company_id;
    const result = await db.scopedTransaction(req.user, async q => {
    const meId = await resolveManagerEmp(q, req.user);
    const scope = await approvalTeamPredicate(q, c, meId, 'e.id', 'e.company_id');
    const today = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.parse(`${today}T00:00:00Z`) + 21 * 86400000).toISOString().slice(0, 10);
    const members = await q(
        `SELECT e.id, e.employee_number, e.display_name, rl.manager_employee_id
         FROM employees e
         LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id
         WHERE e.company_id=? AND e.status='Active' AND ${scope}
         ORDER BY e.employee_number ASC, e.display_name ASC LIMIT 250`,
        [c]
      );
    const leaveTypes = await q(
        "SELECT id, code, name, paid, tracks_balance FROM leave_types WHERE company_id=? AND status='Active' ORDER BY name",
        [c]
      );
    const rosters = await q(
        `SELECT r.id, r.employee_id, r.shift_date, r.shift_start, r.shift_end, m.code AS shift_code, m.name AS shift_name, e.display_name, e.employee_number
         FROM active_shift_rosters r
         JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id
         LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id
         WHERE r.company_id=? AND r.status='Published' AND r.shift_date>=? AND r.shift_date<=? AND ${scope} AND e.status='Active'
         ORDER BY r.shift_date ASC, e.employee_number ASC LIMIT 300`,
        [c, today, to]
      );
    return { members, leaveTypes, rosters };
    });
    res.json(result);
  }));

  app.post('/api/team/swaps/direct', auth, wrap(async (req, res) => {
    const canAdmin = req.user.permissions.includes('attendance.write');
    if (!req.user.roles.includes('manager') && !canAdmin) throw fail('Manager or attendance admin access required.', 403);
    const d = z.object({
      rosterAId: z.string().uuid(),
      rosterBId: z.string().uuid(),
      reason: z.string().trim().min(3).max(500),
    }).parse(req.body);
    if (d.rosterAId === d.rosterBId) throw fail('Select two different scheduled shifts to swap.', 400);

    await db.scopedTransaction(req.user, async q => {
      const c = req.user.company_id;
      const ra = (await q("SELECT * FROM active_shift_rosters WHERE id=? AND company_id=? AND status='Published'", [d.rosterAId, c]))[0];
      const rb = (await q("SELECT * FROM active_shift_rosters WHERE id=? AND company_id=? AND status='Published'", [d.rosterBId, c]))[0];
      if (!ra || !rb) throw fail('Both shifts must be active published rosters.', 404);
      if (ra.employee_id === rb.employee_id) throw fail('Choose shifts belonging to two different employees.', 400);
      if (!canAdmin) {
        const meId = await resolveManagerEmp(q, req.user);
        if (ra.employee_id === meId || rb.employee_id === meId) throw fail('You cannot directly swap your own shift.', 403);
        const scope = await approvalTeamPredicate(q, c, meId, 'x.id', 'x.company_id');
        const authRows = await q(`SELECT x.id FROM employees x WHERE x.company_id=? AND x.status='Active' AND x.id IN (?,?) AND ${scope}`, [c, ra.employee_id, rb.employee_id]);
        if (authRows.length !== 2) throw fail('Both employees must be active members of your reporting tree.', 403);
      }
      await assertPeriodOpen(q, c, ra.shift_date);
      await assertPeriodOpen(q, c, rb.shift_date);
      const leaveA = await q("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?", [c, ra.employee_id, rb.shift_date, rb.shift_date]);
      const leaveB = await q("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?", [c, rb.employee_id, ra.shift_date, ra.shift_date]);
      if (leaveA.length || leaveB.length) throw fail('Approved leave conflicts with the swapped shift date.', 409);
      if (ra.shift_date !== rb.shift_date) {
        const dupA = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=? AND id<>?', [c, ra.employee_id, rb.shift_date, ra.id]);
        const dupB = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=? AND id<>?', [c, rb.employee_id, ra.shift_date, rb.id]);
        if (dupA.length || dupB.length) throw fail('One of the employees already has a shift on the target date.', 409);
      }
      const now = new Date().toISOString();
      await q('UPDATE shift_rosters SET shift_date=?,shift_start=?,shift_end=?,capture_start=?,capture_end=?,grace_minutes=?,shift_master_id=?,shift_version=?,break_minutes=?,half_day_minutes=?,min_present_minutes=? WHERE id=? AND company_id=?',
        [rb.shift_date, rb.shift_start, rb.shift_end, rb.capture_start, rb.capture_end, rb.grace_minutes, rb.shift_master_id, rb.shift_version, rb.break_minutes, rb.half_day_minutes, rb.min_present_minutes, ra.id, c]);
      await q('UPDATE shift_rosters SET shift_date=?,shift_start=?,shift_end=?,capture_start=?,capture_end=?,grace_minutes=?,shift_master_id=?,shift_version=?,break_minutes=?,half_day_minutes=?,min_present_minutes=? WHERE id=? AND company_id=?',
        [ra.shift_date, ra.shift_start, ra.shift_end, ra.capture_start, ra.capture_end, ra.grace_minutes, ra.shift_master_id, ra.shift_version, ra.break_minutes, ra.half_day_minutes, ra.min_present_minutes, rb.id, c]);
      await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [randomUUID(), c, ra.id, JSON.stringify(ra), JSON.stringify({ swappedWith: rb.id, shift_date: rb.shift_date, shift_start: rb.shift_start }), `Direct manager swap: ${d.reason}`, req.user.id, now]);
      await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
        [randomUUID(), c, rb.id, JSON.stringify(rb), JSON.stringify({ swappedWith: ra.id, shift_date: ra.shift_date, shift_start: ra.shift_start }), `Direct manager swap: ${d.reason}`, req.user.id, now]);
      await audit(q, req.user, 'roster.direct_swap', `${ra.id}<>${rb.id}`);
    });
    res.status(201).json({ ok: true });
  }));

}
