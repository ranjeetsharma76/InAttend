import {requestScopedDb} from './db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { triggerTransactionalEvent } from './analytics-alerts.js';

const fail = (message, status) => Object.assign(new Error(message), { status });
const text = (min, max) => z.string().trim().min(min).max(max);
const optText = max => z.string().trim().max(max).optional().nullable().or(z.literal('').transform(() => null));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const DEFAULT_WORKFLOW_RULES = [
  {
    domain: 'expense',
    name: 'High-Value Expense Claims (L1 Manager → L2 Finance / HR)',
    thresholdValue: 10000,
    l2Role: 'finance_payroll',
    slaHours: 48,
    autoEscalate: true,
    enabled: true,
  },
  {
    domain: 'leave',
    name: 'Extended Leave Requests (> 5 Days → L2 HR Admin)',
    thresholdValue: 5,
    l2Role: 'hr_admin',
    slaHours: 48,
    autoEscalate: true,
    enabled: true,
  },
  {
    domain: 'loan',
    name: 'Salary Advances & Employee Loans (L1 → L2 Finance / HR)',
    thresholdValue: 1,
    l2Role: 'finance_payroll',
    slaHours: 48,
    autoEscalate: true,
    enabled: true,
  },
];

export async function ensureWorkflowRules(q, companyId) {
  const existing = await q(
    'SELECT * FROM approval_workflow_rules WHERE company_id=? ORDER BY domain ASC',
    [companyId]
  );
  const byDomain = new Map(existing.map(r => [r.domain, r]));
  const now = new Date().toISOString();
  for (const def of DEFAULT_WORKFLOW_RULES) {
    if (!byDomain.has(def.domain)) {
      const id = randomUUID();
      await q(
        `INSERT INTO approval_workflow_rules(id,company_id,domain,name,threshold_value,l2_role,sla_hours,auto_escalate,enabled,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        [id, companyId, def.domain, def.name, def.thresholdValue, def.l2Role, def.slaHours, def.autoEscalate ? 1 : 0, def.enabled ? 1 : 0, now]
      );
      byDomain.set(def.domain, {
        id,
        company_id: companyId,
        domain: def.domain,
        name: def.name,
        threshold_value: def.thresholdValue,
        l2_role: def.l2Role,
        sla_hours: def.slaHours,
        auto_escalate: def.autoEscalate ? 1 : 0,
        enabled: def.enabled ? 1 : 0,
        updated_at: now,
      });
    }
  }
  return [...byDomain.values()].map(r => ({
    id: r.id,
    domain: r.domain,
    name: r.name,
    thresholdValue: Number(r.threshold_value || 0),
    l2Role: r.l2_role || 'hr_admin',
    slaHours: Number(r.sla_hours || 48),
    autoEscalate: Boolean(Number(r.auto_escalate)),
    enabled: Boolean(Number(r.enabled)),
    updatedAt: r.updated_at,
  }));
}

export async function getWorkflowRule(q, companyId, domain) {
  const rules = await ensureWorkflowRules(q, companyId);
  return rules.find(r => r.domain === domain) || DEFAULT_WORKFLOW_RULES.find(r => r.domain === domain);
}

export async function getPendingEmployeeAssets(q, companyId, employeeId) {
  return q(
    `SELECT id, asset_tag, category, name, serial_number, purchase_value, assigned_at, condition_status
     FROM company_assets
     WHERE company_id=? AND assigned_employee_id=? AND status='Assigned'
     ORDER BY asset_tag ASC`,
    [companyId, employeeId]
  );
}

const ASSET_CATEGORIES = ['Laptop', 'Desktop / Monitor', 'ID Card', 'Mobile / SIM', 'Site Badge / Key', 'Headset / Accessory', 'Vehicle / Equipment', 'Other'];
const ASSET_CONDITIONS = ['New', 'Good', 'Fair', 'Damaged', 'Lost'];

export function registerEnterpriseOps(app, { db, auth, can, wrap, audit }) {
  const linked = async (q, user) => {
    const rows = await q(
      'SELECT e.id, e.employee_number, e.display_name, e.email FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',
      [user.id, user.company_id, 'Active']
    );
    if (!rows.length) throw fail('No active employee profile linked to this account.', 403);
    return rows[0];
  };

  // ==================== 1. MULTI-LEVEL APPROVAL WORKFLOWS & ESCALATION SLAS ====================
  app.get('/api/workflows/rules', auth, can('system.read', 'company.configure', 'access.admins', 'people.read', 'payroll.read'), wrap(async (req, res) => {
    const rules = await requestScopedDb(db,req.user).transaction(q => ensureWorkflowRules(q, req.user.company_id));
    res.json({ rules });
  }));

  app.put('/api/workflows/rules/:domain', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const domain = z.enum(['expense', 'leave', 'loan']).parse(req.params.domain);
    const d = z.object({
      name: text(2, 120).optional(),
      thresholdValue: z.coerce.number().min(0).max(10000000),
      l2Role: z.enum(['hr_admin', 'finance_payroll', 'l2_manager']).default('hr_admin'),
      slaHours: z.coerce.number().int().min(1).max(720).default(48),
      autoEscalate: z.boolean().default(true),
      enabled: z.boolean().default(true),
    }).parse(req.body);

    const now = new Date().toISOString();
    let updated;
    await requestScopedDb(db,req.user).transaction(async q => {
      await ensureWorkflowRules(q, req.user.company_id);
      const cur = (await q('SELECT * FROM approval_workflow_rules WHERE company_id=? AND domain=?', [req.user.company_id, domain]))[0];
      await q(
        `UPDATE approval_workflow_rules
         SET name=?, threshold_value=?, l2_role=?, sla_hours=?, auto_escalate=?, enabled=?, updated_by=?, updated_at=?
         WHERE company_id=? AND domain=?`,
        [d.name || cur.name, d.thresholdValue, d.l2Role, d.slaHours, d.autoEscalate ? 1 : 0, d.enabled ? 1 : 0, req.user.id, now, req.user.company_id, domain]
      );
      await audit(q, req.user, `workflow.rule_updated.${domain}`, cur.id);
      updated = {
        id: cur.id,
        domain,
        name: d.name || cur.name,
        thresholdValue: d.thresholdValue,
        l2Role: d.l2Role,
        slaHours: d.slaHours,
        autoEscalate: d.autoEscalate,
        enabled: d.enabled,
        updatedAt: now,
      };
    });
    res.json(updated);
  }));

  app.get('/api/workflows/pending-l2', auth, can('people.read', 'payroll.read', 'leave.admin', 'system.read', 'company.configure'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const [expenses, leaves, loans] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT x.id, x.title, x.claim_date, x.category, x.merchant, x.amount, x.currency, x.status, x.approval_stage,
                x.requires_l2, x.l1_approved_at, x.escalated_at, x.created_at, e.display_name, e.employee_number
         FROM expense_claims x
         JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id
         WHERE x.company_id=? AND (x.status='L1 Approved' OR (x.status='Pending' AND x.escalated_at IS NOT NULL))
         ORDER BY COALESCE(x.escalated_at, x.l1_approved_at, x.created_at) ASC`,
        [c]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT r.id, r.start_date, r.end_date, r.leave_days, r.reason, r.status, r.approval_stage,
                r.requires_l2, r.l1_approved_at, r.escalated_at, r.submitted_at, e.display_name, e.employee_number, t.name AS leave_type
         FROM leave_requests r
         JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id
         LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id
         WHERE r.company_id=? AND (r.status='L1 Approved' OR (r.status='Pending' AND r.escalated_at IS NOT NULL))
         ORDER BY COALESCE(r.escalated_at, r.l1_approved_at, r.submitted_at) ASC`,
        [c]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT l.id, l.loan_type, l.principal_amount, l.emi_amount, l.total_installments, l.status, l.approval_stage,
                l.requires_l2, l.l1_approved_at, l.escalated_at, l.created_at, e.display_name, e.employee_number
         FROM employee_loans l
         JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id
         WHERE l.company_id=? AND (l.status='L1 Approved' OR (l.status='Pending' AND l.escalated_at IS NOT NULL))
         ORDER BY COALESCE(l.escalated_at, l.l1_approved_at, l.created_at) ASC`,
        [c]
      ),
    ]);
    res.json({ expenses, leaves, loans });
  }));

  app.post('/api/workflows/escalate', auth, can('company.configure', 'access.admins', 'people.write', 'payroll.close', 'leave.admin'), wrap(async (req, res) => {
    const body = z.object({
      asOfIso: z.string().datetime({ offset: true }).optional(),
    }).parse(req.body || {});
    const nowMs = body.asOfIso ? Date.parse(body.asOfIso) : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const c = req.user.company_id;
    const escalated = { expenses: [], leaves: [], loans: [] };

    await requestScopedDb(db,req.user).transaction(async q => {
      const rules = await ensureWorkflowRules(q, c);
      const byDomain = new Map(rules.map(r => [r.domain, r]));

      const expRule = byDomain.get('expense');
      if (expRule?.enabled && expRule.autoEscalate) {
        const cutoff = new Date(nowMs - expRule.slaHours * 3600000).toISOString();
        const staleExp = await q(
          "SELECT id, amount, merchant FROM expense_claims WHERE company_id=? AND status='Pending' AND escalated_at IS NULL AND created_at<=?",
          [c, cutoff]
        );
        for (const row of staleExp) {
          await q(
            "UPDATE expense_claims SET escalated_at=?, approval_stage='Escalated_L2', requires_l2=1 WHERE id=? AND company_id=?",
            [nowIso, row.id, c]
          );
          await audit(q, req.user, 'workflow.expense_escalated', row.id);
          escalated.expenses.push(row.id);
        }
      }

      const leaveRule = byDomain.get('leave');
      if (leaveRule?.enabled && leaveRule.autoEscalate) {
        const cutoff = new Date(nowMs - leaveRule.slaHours * 3600000).toISOString();
        const staleLeave = await q(
          "SELECT id, leave_days FROM leave_requests WHERE company_id=? AND status='Pending' AND escalated_at IS NULL AND submitted_at<=?",
          [c, cutoff]
        );
        for (const row of staleLeave) {
          await q(
            "UPDATE leave_requests SET escalated_at=?, approval_stage='Escalated_L2', requires_l2=1 WHERE id=? AND company_id=?",
            [nowIso, row.id, c]
          );
          await audit(q, req.user, 'workflow.leave_escalated', row.id);
          escalated.leaves.push(row.id);
        }
      }

      const loanRule = byDomain.get('loan');
      if (loanRule?.enabled && loanRule.autoEscalate) {
        const cutoff = new Date(nowMs - loanRule.slaHours * 3600000).toISOString();
        const staleLoan = await q(
          "SELECT id, principal_amount FROM employee_loans WHERE company_id=? AND status='Pending' AND escalated_at IS NULL AND created_at<=?",
          [c, cutoff]
        );
        for (const row of staleLoan) {
          await q(
            "UPDATE employee_loans SET escalated_at=?, approval_stage='Escalated_L2', requires_l2=1 WHERE id=? AND company_id=?",
            [nowIso, row.id, c]
          );
          await audit(q, req.user, 'workflow.loan_escalated', row.id);
          escalated.loans.push(row.id);
        }
      }
    });

    const total = escalated.expenses.length + escalated.leaves.length + escalated.loans.length;
    if (total > 0) {
      void triggerTransactionalEvent(requestScopedDb(db,req.user), c, 'approval_escalated', {
        subject: `${total} overdue approval(s) escalated past SLA`,
        summary: `Escalated ${escalated.expenses.length} expense(s), ${escalated.leaves.length} leave request(s), and ${escalated.loans.length} salary advance(s) to L2 Finance/HR.`,
        payload: { escalated, evaluatedAt: nowIso },
      });
    }

    res.json({ evaluatedAt: nowIso, totalEscalated: total, escalated });
  }));

  // ==================== 2. IT & PHYSICAL ASSET TRACKING (ONBOARDING + EXIT CLEARANCE) ====================
  app.get('/api/assets', auth, can('people.read', 'org.read', 'payroll.read'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const statusFilter = typeof req.query.status === 'string' && req.query.status !== 'All' ? req.query.status : '';
    const employeeFilter = typeof req.query.employeeId === 'string' && req.query.employeeId ? req.query.employeeId : '';

    const clauses = ['a.company_id=?'];
    const params = [c];
    if (statusFilter) { clauses.push('a.status=?'); params.push(statusFilter); }
    if (employeeFilter) { clauses.push('a.assigned_employee_id=?'); params.push(employeeFilter); }

    const items = await requestScopedDb(db,req.user).query(
      `SELECT a.*, e.employee_number, e.display_name AS assigned_employee_name, e.status AS employee_status
       FROM company_assets a
       LEFT JOIN employees e ON e.id=a.assigned_employee_id AND e.company_id=a.company_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY CASE a.status WHEN 'Assigned' THEN 0 WHEN 'Available' THEN 1 ELSE 2 END, a.asset_tag ASC LIMIT 500`,
      params
    );

    const summary = {
      total: items.length,
      assigned: items.filter(x => x.status === 'Assigned').length,
      available: items.filter(x => x.status === 'Available').length,
      maintenanceOrRetired: items.filter(x => !['Assigned', 'Available'].includes(x.status)).length,
      exitClearancePending: items.filter(x => x.status === 'Assigned' && x.employee_status && x.employee_status !== 'Active').length,
      totalValue: Math.round(items.reduce((s, x) => s + Number(x.purchase_value || 0), 0) * 100) / 100,
    };

    res.json({
      categories: ASSET_CATEGORIES,
      summary,
      items: items.map(x => ({
        ...x,
        purchase_value: Number(x.purchase_value || 0),
      })),
    });
  }));

  app.post('/api/assets', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const d = z.object({
      assetTag: text(2, 64).transform(v => v.toUpperCase()),
      category: z.enum(ASSET_CATEGORIES),
      name: text(2, 140),
      serialNumber: optText(100),
      purchaseDate: isoDate.optional().nullable().or(z.literal('').transform(() => null)),
      purchaseValue: z.coerce.number().min(0).max(50000000).default(0),
      conditionStatus: z.enum(ASSET_CONDITIONS).default('Good'),
      assignedEmployeeId: z.string().uuid().optional().nullable().or(z.literal('').transform(() => null)),
      notes: optText(500),
    }).parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const dup = await q('SELECT id FROM company_assets WHERE company_id=? AND LOWER(asset_tag)=LOWER(?)', [c, d.assetTag]);
      if (dup.length) throw fail(`Asset tag ${d.assetTag} already exists.`, 409);

      let empId = null;
      let status = 'Available';
      let assignedAt = null;
      if (d.assignedEmployeeId) {
        const emp = await q("SELECT id FROM employees WHERE id=? AND company_id=? AND status='Active'", [d.assignedEmployeeId, c]);
        if (!emp.length) throw fail('Active employee not found for asset assignment.', 404);
        empId = d.assignedEmployeeId;
        status = 'Assigned';
        assignedAt = now;
      }

      await q(
        `INSERT INTO company_assets(id,company_id,asset_tag,category,name,serial_number,purchase_date,purchase_value,condition_status,status,assigned_employee_id,assigned_at,notes,created_by,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, c, d.assetTag, d.category, d.name, d.serialNumber || null, d.purchaseDate || null, Math.round(d.purchaseValue * 100) / 100, d.conditionStatus, status, empId, assignedAt, d.notes || null, req.user.id, now, now]
      );
      await q(
        'INSERT INTO asset_events(id,company_id,asset_id,employee_id,event_type,condition_status,note,actor_id,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(), c, id, empId, empId ? 'Assigned' : 'Registered', d.conditionStatus, d.notes || (empId ? 'Assigned during registration' : 'Added to asset inventory'), req.user.id, now]
      );
      await audit(q, req.user, 'asset.created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/assets/:id', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      assetTag: text(2, 64).transform(v => v.toUpperCase()).optional(),
      category: z.enum(ASSET_CATEGORIES).optional(),
      name: text(2, 140).optional(),
      serialNumber: z.union([z.string().trim().max(100), z.null()]).optional(),
      purchaseDate: isoDate.optional().nullable().or(z.literal('').transform(() => null)),
      purchaseValue: z.coerce.number().min(0).max(50000000).optional(),
      conditionStatus: z.enum(ASSET_CONDITIONS).optional(),
      status: z.enum(['Available', 'Maintenance', 'Retired']).optional(),
      notes: z.union([z.string().trim().max(500), z.null()]).optional(),
    }).parse(req.body);

    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM company_assets WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Asset not found.', 404);
      const cur = rows[0];
      const nextTag = d.assetTag ?? cur.asset_tag;
      if (nextTag.toLowerCase() !== cur.asset_tag.toLowerCase()) {
        const dup = await q('SELECT id FROM company_assets WHERE company_id=? AND LOWER(asset_tag)=LOWER(?) AND id<>?', [c, nextTag, id]);
        if (dup.length) throw fail(`Asset tag ${nextTag} already exists.`, 409);
      }
      if (d.status !== undefined && cur.status === 'Assigned') {
        throw fail('Return the asset from its current employee before changing its inventory status.', 409);
      }
      await q(
        `UPDATE company_assets SET asset_tag=?, category=?, name=?, serial_number=?, purchase_date=?, purchase_value=?, condition_status=?, status=?, notes=?, updated_at=? WHERE id=? AND company_id=?`,
        [
          nextTag,
          d.category ?? cur.category,
          d.name ?? cur.name,
          d.serialNumber !== undefined ? (d.serialNumber || null) : cur.serial_number,
          d.purchaseDate !== undefined ? (d.purchaseDate || null) : cur.purchase_date,
          d.purchaseValue !== undefined ? Math.round(d.purchaseValue * 100) / 100 : cur.purchase_value,
          d.conditionStatus ?? cur.condition_status,
          d.status ?? cur.status,
          d.notes !== undefined ? (d.notes || null) : cur.notes,
          now,
          id,
          c,
        ]
      );
      await audit(q, req.user, 'asset.updated', id);
    });
    res.status(204).end();
  }));

  app.delete('/api/assets/:id', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT id, asset_tag, status FROM company_assets WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Asset not found.', 404);
      if (rows[0].status === 'Assigned') {
        throw fail(`Cannot delete ${rows[0].asset_tag} while it is assigned to an employee. Record its return first.`, 409);
      }
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_asset_events ?, ?', [id, c]);
      else await q('DELETE FROM asset_events WHERE company_id=? AND asset_id=?', [c, id]);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_company_asset ?, ?', [id, c]);
      else await q('DELETE FROM company_assets WHERE id=? AND company_id=?', [id, c]);
      await audit(q, req.user, 'asset.deleted', id);
    });
    res.status(204).end();
  }));

  app.post('/api/assets/:id/assign', auth, can('people.write', 'org.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      employeeId: z.string().uuid(),
      conditionStatus: z.enum(ASSET_CONDITIONS).optional(),
      note: optText(400),
    }).parse(req.body);

    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM company_assets WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Asset not found.', 404);
      if (rows[0].status === 'Assigned') throw fail('Asset is already assigned. Record its return first.', 409);
      const emp = await q("SELECT id FROM employees WHERE id=? AND company_id=? AND status='Active'", [d.employeeId, c]);
      if (!emp.length) throw fail('Active employee not found.', 404);

      const cond = d.conditionStatus || rows[0].condition_status || 'Good';
      await q(
        "UPDATE company_assets SET status='Assigned', assigned_employee_id=?, assigned_at=?, returned_at=NULL, condition_status=?, updated_at=? WHERE id=? AND company_id=?",
        [d.employeeId, now, cond, now, id, c]
      );
      await q(
        'INSERT INTO asset_events(id,company_id,asset_id,employee_id,event_type,condition_status,note,actor_id,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(), c, id, d.employeeId, 'Assigned', cond, d.note || 'Assigned to employee', req.user.id, now]
      );
      await audit(q, req.user, 'asset.assigned', id);
    });
    res.status(204).end();
  }));

  app.post('/api/assets/:id/return', auth, can('people.write', 'org.write', 'payroll.close'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = z.object({
      returnCondition: z.enum(ASSET_CONDITIONS).default('Good'),
      nextStatus: z.enum(['Available', 'Maintenance', 'Retired']).optional(),
      note: optText(400),
    }).parse(req.body || {});

    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      const c = req.user.company_id;
      const rows = await q('SELECT * FROM company_assets WHERE id=? AND company_id=?', [id, c]);
      if (!rows.length) throw fail('Asset not found.', 404);
      if (rows[0].status !== 'Assigned') throw fail('Only assigned assets can be returned.', 409);

      const nextStatus = d.nextStatus || (d.returnCondition === 'Lost' ? 'Retired' : d.returnCondition === 'Damaged' ? 'Maintenance' : 'Available');
      await q(
        'UPDATE company_assets SET status=?, assigned_employee_id=NULL, returned_at=?, return_condition=?, return_note=?, condition_status=?, updated_at=? WHERE id=? AND company_id=?',
        [nextStatus, now, d.returnCondition, d.note || null, d.returnCondition, now, id, c]
      );
      await q(
        'INSERT INTO asset_events(id,company_id,asset_id,employee_id,event_type,condition_status,note,actor_id,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(), c, id, rows[0].assigned_employee_id, 'Returned', d.returnCondition, d.note || `Returned in ${d.returnCondition} condition`, req.user.id, now]
      );
      await audit(q, req.user, 'asset.returned', id);
    });
    res.status(204).end();
  }));

  app.get('/api/assets/:id/events', auth, can('people.read', 'org.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT ev.*, e.display_name AS employee_name, e.employee_number, u.display_name AS actor_name
       FROM asset_events ev
       LEFT JOIN employees e ON e.id=ev.employee_id AND e.company_id=ev.company_id
       LEFT JOIN users u ON u.id=ev.actor_id
       WHERE ev.company_id=? AND ev.asset_id=?
       ORDER BY ev.occurred_at DESC LIMIT 50`,
      [req.user.company_id, id]
    );
    res.json(rows);
  }));

  app.get('/api/employees/:id/asset-clearance', auth, can('people.read', 'payroll.read'), wrap(async (req, res) => {
    const empId = z.string().uuid().parse(req.params.id);
    const pending = await getPendingEmployeeAssets(requestScopedDb(db,req.user).query, req.user.company_id, empId);
    res.json({
      employeeId: empId,
      cleared: pending.length === 0,
      pendingCount: pending.length,
      pendingAssets: pending.map(a => ({ ...a, purchase_value: Number(a.purchase_value || 0) })),
    });
  }));

  app.get('/api/self/assets', auth, wrap(async (req, res) => {
    const emp = await linked(requestScopedDb(db,req.user).query, req.user);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT id, asset_tag, category, name, serial_number, condition_status, status, assigned_at, notes
       FROM company_assets
       WHERE company_id=? AND assigned_employee_id=? AND status='Assigned'
       ORDER BY assigned_at DESC`,
      [req.user.company_id, emp.id]
    );
    res.json(rows);
  }));
}
