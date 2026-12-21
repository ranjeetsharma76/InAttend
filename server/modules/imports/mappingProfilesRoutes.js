import {requestScopedDb} from '../../db-scoped-view.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BUILTIN_MAPPING_PROFILES, DATASET_META, DATASET_TYPES } from '../../../shared/imports/canonicalTemplates.js';
import { buildCsv, DATE_FORMATS } from '../../../shared/imports/csvUtils.js';
import { loadCompanyCustomFieldDefs } from '../customFields/employeeCustomFieldsHelper.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });

const mappingEntrySchema = z.object({
  target: z.string().trim().min(1).max(64),
  isMultiValue: z.boolean().optional(),
  delimiter: z.string().max(16).optional(),
});

const profileInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  datasetType: z.enum(DATASET_TYPES),
  sourceSystem: z.string().trim().min(1).max(32).default('CSV'),
  dateFormat: z.enum(DATE_FORMATS).default('YYYY-MM-DD'),
  mapping: z.record(z.string(), mappingEntrySchema),
  rowVersion: z.coerce.number().int().min(1).optional(),
});

export function registerMappingProfilesRoutes(app, { db, auth, can, wrap, audit }) {
  const canImport = can('people.write', 'attendance.write', 'leave.admin', 'payroll.prepare');

  app.get('/api/imports/profiles', auth, canImport, wrap(async (req, res) => {
    const c = req.user.company_id;
    const ds = req.query.datasetType ? z.enum(DATASET_TYPES).parse(req.query.datasetType) : null;
    const saved = await requestScopedDb(db,req.user).query(
      `SELECT id, name, dataset_type, source_system, date_format, mapping_json, row_version, updated_at
       FROM import_mapping_profiles
       WHERE company_id=?${ds ? ' AND dataset_type=?' : ''}
       ORDER BY updated_at DESC`,
      ds ? [c, ds] : [c]
    );

    const builtins = BUILTIN_MAPPING_PROFILES.filter(p => !ds || p.datasetType === ds);
    const custom = saved.map(r => ({
      id: r.id,
      name: r.name,
      datasetType: r.dataset_type,
      sourceSystem: r.source_system,
      dateFormat: r.date_format,
      isSystemTemplate: false,
      rowVersion: Number(r.row_version || 1),
      updatedAt: r.updated_at,
      mapping: JSON.parse(r.mapping_json || '{}'),
    }));

    res.json({ profiles: [...builtins, ...custom] });
  }));

  app.post('/api/imports/profiles', auth, canImport, wrap(async (req, res) => {
    const d = profileInputSchema.parse(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q => {
      await q(
        `INSERT INTO import_mapping_profiles(
          id, company_id, name, dataset_type, source_system, date_format, mapping_json,
          is_system_template, row_version, created_by, created_at, updated_by, updated_at
        ) VALUES(?,?,?,?,?,?,?,0,1,?,?,?,?)`,
        [id, req.user.company_id, d.name, d.datasetType, d.sourceSystem, d.dateFormat, JSON.stringify(d.mapping), req.user.id, now, req.user.id, now]
      );
      await audit(q, req.user, 'import.mapping_profile_created', `${d.datasetType}:${d.name}`);
    });
    res.status(201).json({ id, ...d, isSystemTemplate: false, rowVersion: 1, updatedAt: now });
  }));

  app.put('/api/imports/profiles/:id', auth, canImport, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const d = profileInputSchema.parse(req.body);
    const now = new Date().toISOString();
    let nextVer = 1;
    await requestScopedDb(db,req.user).transaction(async q => {
      const cur = await q('SELECT row_version FROM import_mapping_profiles WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!cur.length) throw fail('Mapping profile not found.', 404);
      const curVer = Number(cur[0].row_version || 1);
      if (d.rowVersion !== undefined && curVer !== d.rowVersion) {
        throw fail('Mapping profile updated elsewhere. Refresh and retry.', 409, { code: 'VERSION_CONFLICT' });
      }
      nextVer = curVer + 1;
      await q(
        `UPDATE import_mapping_profiles
         SET name=?, dataset_type=?, source_system=?, date_format=?, mapping_json=?, row_version=?, updated_by=?, updated_at=?
         WHERE id=? AND company_id=?`,
        [d.name, d.datasetType, d.sourceSystem, d.dateFormat, JSON.stringify(d.mapping), nextVer, req.user.id, now, id, req.user.company_id]
      );
      await audit(q, req.user, 'import.mapping_profile_updated', `${id}:${d.name}`);
    });
    res.json({ id, ...d, isSystemTemplate: false, rowVersion: nextVer, updatedAt: now });
  }));

  app.delete('/api/imports/profiles/:id', auth, canImport, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q => {
      const cur = await q('SELECT id FROM import_mapping_profiles WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!cur.length) throw fail('Mapping profile not found.', 404);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_import_mapping_profile ?, ?', [id, req.user.company_id]);
      else await q('DELETE FROM import_mapping_profiles WHERE id=? AND company_id=?', [id, req.user.company_id]);
      await audit(q, req.user, 'import.mapping_profile_deleted', id);
    });
    res.status(204).end();
  }));

  app.get('/api/imports/mapper/template.csv', auth, canImport, wrap(async (req, res) => {
    const datasetType = z.enum(DATASET_TYPES).parse(req.query.datasetType || 'EMPLOYEES');
    const profileId = String(req.query.profileId || '');
    const builtin = BUILTIN_MAPPING_PROFILES.find(p => p.id === profileId && p.datasetType === datasetType);

    if (builtin) {
      const headers = Object.keys(builtin.mapping);
      const sample = headers.map(h => (
        h === 'SFID' ? 'SF1001'
          : h === 'WorkerID' ? 'WD1001'
          : h === 'EmployeeEmail' || h === 'WorkEmail' ? 'asha.sharma@company.com'
          : h === 'EmployeeName' || h === 'FullName' ? 'Asha Sharma'
          : h === 'EmployeeStatus' || h === 'WorkerStatus' ? 'Active'
          : h.includes('Date') ? '2026-01-15'
          : h === 'MatrixManagerEmail' ? 'mgr1@company.com;mgr2@company.com'
          : ''
      ));
      const csv = buildCsv(headers, [sample]);
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="inattend-${builtin.sourceSystem.toLowerCase()}-template.csv"`);
      return res.send(csv);
    }

    const meta = DATASET_META[datasetType];
    const headers = meta.fields.map(f => f.key);
    if (datasetType === 'EMPLOYEES') {
      const defs = await loadCompanyCustomFieldDefs(requestScopedDb(db,req.user).query, req.user.company_id);
      for (const def of defs) {
        if (Number(def.is_enabled)) headers.push(def.label || def.slot_key);
      }
    }
    const sample = headers.map(h => (
      h === 'work_email' ? 'arjun.mehta@company.com'
        : h === 'full_name' ? 'Arjun Mehta'
        : h.includes('date') || h === 'effective_date' ? '2026-01-15'
        : h === 'period' ? '2026-01'
        : h === 'direction' ? 'IN'
        : h === 'record_type' ? 'OT'
        : h === 'status_code' ? 'P'
        : ''
    ));
    const csv = buildCsv(headers, [sample]);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="inattend-${datasetType.toLowerCase()}-template.csv"`);
    res.send(csv);
  }));
}
