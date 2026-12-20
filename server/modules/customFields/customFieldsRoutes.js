import {requestScopedDb} from '../../db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  CF_DATA_TYPES,
  CF_SLOTS,
  parseSelectOptions,
  validateCustomFieldValue,
} from '../../../shared/imports/customFieldValidator.js';
import { isManagerWorkspaceScope, loadCompanyCustomFieldDefs } from './employeeCustomFieldsHelper.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const slotSchema = z.enum(CF_SLOTS);

function formatDefinition(row, slotKey) {
  if (!row) {
    return {
      slotKey,
      label: `Custom Field ${slotKey.slice(3)}`,
      dataType: 'TEXT',
      selectOptions: [],
      isEnabled: false,
      isRequired: false,
      showInHeatmapFilter: false,
      showInManagerWorkspace: false,
      isSensitiveMasked: false,
      includeInExport: false,
      rowVersion: 1,
      updatedAt: null,
    };
  }
  return {
    id: row.id,
    slotKey: row.slot_key,
    label: row.label,
    dataType: row.data_type || 'TEXT',
    selectOptions: parseSelectOptions(row.select_options_json),
    isEnabled: Boolean(Number(row.is_enabled)),
    isRequired: Boolean(Number(row.is_required)),
    showInHeatmapFilter: Boolean(Number(row.show_in_heatmap_filter)),
    showInManagerWorkspace: Boolean(Number(row.show_in_manager_workspace)),
    isSensitiveMasked: Boolean(Number(row.is_sensitive_masked)),
    includeInExport: Boolean(Number(row.include_in_export)),
    rowVersion: Number(row.row_version || 1),
    updatedAt: row.updated_at || null,
  };
}

export function registerCustomFieldsRoutes(app, { db, auth, can, wrap, audit }) {
  app.get('/api/custom-fields', auth, wrap(async (req, res) => {
    const c = req.user.company_id;
    const managerScoped = isManagerWorkspaceScope(req.user, req.query);
    const defs = await loadCompanyCustomFieldDefs(requestScopedDb(db,req.user).query, c);
    const bySlot = new Map(defs.map(d => [d.slot_key, d]));

    if (managerScoped) {
      const visible = defs
        .filter(d => Boolean(Number(d.is_enabled)) && Boolean(Number(d.show_in_manager_workspace)))
        .map(d => formatDefinition(d, d.slot_key));
      return res.json({ slots: visible, managerScoped: true });
    }

    const slots = CF_SLOTS.map(slot => formatDefinition(bySlot.get(slot), slot));
    res.json({ slots, managerScoped: false });
  }));

  app.put('/api/custom-fields/:slotKey', auth, can('org.write', 'company.configure', 'people.write'), wrap(async (req, res) => {
    const slotKey = slotSchema.parse(req.params.slotKey);
    const d = z.object({
      label: z.string().trim().min(1).max(120),
      dataType: z.enum(CF_DATA_TYPES).default('TEXT'),
      selectOptions: z.array(z.string().trim().min(1).max(80)).max(100).optional().default([]),
      isEnabled: z.boolean().default(true),
      isRequired: z.boolean().default(false),
      showInHeatmapFilter: z.boolean().default(false),
      showInManagerWorkspace: z.boolean().default(false),
      isSensitiveMasked: z.boolean().default(false),
      includeInExport: z.boolean().default(false),
      rowVersion: z.coerce.number().int().min(1).optional(),
    }).parse(req.body);

    if (d.dataType === 'SELECT' && d.isEnabled && !d.selectOptions.length) {
      throw fail('Select-type custom fields require at least one option.', 400);
    }

    const c = req.user.company_id;
    const tenantId = req.user.tenant_id||req.user.home_company_id|| c;
    const now = new Date().toISOString();
    let saved;

    await requestScopedDb(db,req.user).transaction(async q => {
      const existing = await q('SELECT * FROM custom_field_definitions WHERE company_id=? AND slot_key=?', [c, slotKey]);
      if (existing.length) {
        const curVer = Number(existing[0].row_version || 1);
        if (d.rowVersion !== undefined && curVer !== d.rowVersion) {
          throw fail('Custom field definition changed by another administrator. Refresh and retry.', 409, { code: 'VERSION_CONFLICT' });
        }
        await q(
          `UPDATE custom_field_definitions
           SET label=?, data_type=?, select_options_json=?, is_enabled=?, is_required=?,
               show_in_heatmap_filter=?, show_in_manager_workspace=?, is_sensitive_masked=?,
               include_in_export=?, row_version=?, updated_by=?, updated_at=?
           WHERE company_id=? AND slot_key=?`,
          [
            d.label, d.dataType, JSON.stringify(d.selectOptions),
            d.isEnabled ? 1 : 0, d.isRequired ? 1 : 0, d.showInHeatmapFilter ? 1 : 0,
            d.showInManagerWorkspace ? 1 : 0, d.isSensitiveMasked ? 1 : 0,
            d.includeInExport ? 1 : 0, curVer + 1, req.user.id, now, c, slotKey,
          ]
        );
      } else {
        await q(
          `INSERT INTO custom_field_definitions(
            id, company_id, tenant_id, slot_key, label, data_type, select_options_json,
            is_enabled, is_required, show_in_heatmap_filter, show_in_manager_workspace,
            is_sensitive_masked, include_in_export, row_version, updated_by, updated_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            randomUUID(), c, tenantId, slotKey, d.label, d.dataType, JSON.stringify(d.selectOptions),
            d.isEnabled ? 1 : 0, d.isRequired ? 1 : 0, d.showInHeatmapFilter ? 1 : 0,
            d.showInManagerWorkspace ? 1 : 0, d.isSensitiveMasked ? 1 : 0,
            d.includeInExport ? 1 : 0, 1, req.user.id, now,
          ]
        );
      }
      await audit(q, req.user, 'custom_field.updated', `${slotKey}:${d.label}`);
      const fresh = await q('SELECT * FROM custom_field_definitions WHERE company_id=? AND slot_key=?', [c, slotKey]);
      saved = formatDefinition(fresh[0], slotKey);
    });

    res.json(saved);
  }));

  app.patch('/api/employees/:id/custom-fields', auth, can('people.write'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = z.object({
      rowVersion: z.coerce.number().int().min(1).optional(),
      values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
    }).parse(req.body);

    const c = req.user.company_id;
    let nextVer = 1;
    await requestScopedDb(db,req.user).transaction(async q => {
      const emp = await q(`SELECT id, COALESCE(row_version,1) AS row_version, ${CF_SLOTS.join(', ')} FROM employees WHERE id=? AND company_id=?`, [id, c]);
      if (!emp.length) throw fail('Employee not found.', 404);
      const curVer = Number(emp[0].row_version || 1);
      if (body.rowVersion !== undefined && curVer !== body.rowVersion) {
        throw fail('Profile updated elsewhere. Refresh and try again.', 409, { code: 'VERSION_CONFLICT' });
      }
      const defs = await loadCompanyCustomFieldDefs(q, c);
      const defMap = new Map(defs.map(df => [df.slot_key, df]));
      const updates = {};
      for (const [slotKey, raw] of Object.entries(body.values)) {
        if (!CF_SLOTS.includes(slotKey)) throw fail(`Invalid custom field slot ${slotKey}.`, 400);
        const def = defMap.get(slotKey);
        if (!def || !Number(def.is_enabled)) throw fail(`Custom field ${slotKey} is not enabled.`, 400);
        const chk = validateCustomFieldValue(def, raw);
        if (!chk.ok) throw fail(chk.error, 400);
        updates[slotKey] = chk.value;
      }
      const cols = Object.keys(updates);
      if (cols.length) {
        const setSql = cols.map(col => `${col}=?`).join(', ');
        nextVer = curVer + 1;
        await q(`UPDATE employees SET ${setSql}, row_version=? WHERE id=? AND company_id=?`, [...cols.map(col => updates[col]), nextVer, id, c]);
        await audit(q, req.user, 'employee.custom_fields_updated', `${id}:${cols.join(',')}`);
      } else {
        nextVer = curVer;
      }
    });
    res.json({ ok: true, rowVersion: nextVer });
  }));

  app.post('/api/employees/:id/custom-fields/reveal', auth, can('people.read'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { slotKey, reason } = z.object({
      slotKey: slotSchema,
      reason: z.string().trim().max(240).optional().default('HR view inspection'),
    }).parse(req.body || {});
    const c = req.user.company_id;
    const defs = await requestScopedDb(db,req.user).query('SELECT * FROM custom_field_definitions WHERE company_id=? AND slot_key=? AND is_enabled=1', [c, slotKey]);
    if (!defs.length) throw fail('Custom field not found.', 404);
    if (isManagerWorkspaceScope(req.user, req.query) && !Number(defs[0].show_in_manager_workspace)) {
      throw fail('Custom field is hidden in Manager Workspace.', 403);
    }
    const rows = await requestScopedDb(db,req.user).query(`SELECT ${slotKey} AS val FROM employees WHERE id=? AND company_id=?`, [id, c]);
    if (!rows.length) throw fail('Employee not found.', 404);
    await audit(requestScopedDb(db,req.user).query, req.user, 'custom_field.pii_revealed', `${id}:${slotKey}:${reason.slice(0, 60)}`);
    res.json({ slotKey, value: rows[0].val ?? null });
  }));

  app.get('/api/employees/:id/relationships', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    if (!req.user.permissions.includes('people.read')) throw fail('Not permitted.', 403);
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT pr.id, pr.relationship_type, pr.source, pr.effective_from,
              m.id AS manager_employee_id, m.display_name AS manager_name,
              m.email AS manager_email, m.employee_number AS manager_code
       FROM person_relationships pr
       JOIN employees m ON m.id=pr.manager_employee_id AND m.company_id=pr.company_id
       WHERE pr.company_id=? AND pr.employee_id=? AND pr.effective_to IS NULL
       ORDER BY pr.relationship_type, m.display_name`,
      [c, id]
    );
    res.json(rows);
  }));
}
