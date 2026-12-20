import { z } from 'zod';
import {requestScopedDb} from '../../db-scoped-view.js';
import { MODULE_BY_KEY, MODULE_BY_LEGACY } from '../../../shared/modules/catalogData.js';
import { loadMergedModuleFlags } from './flagsCache.js';
import {
  getAdminModulesPayload,
  saveAdminModuleChanges,
  updateTenantEntitlements,
} from './flagsStore.js';
import {
  adminSaveModulesSchema,
  inspectModuleTransitionImpact,
  updateEntitlementsSchema,
  validateChangesSchema,
} from './flagsValidation.js';

const legacyFeaturesSchema = z.object({
  leave: z.boolean().optional(),
  payrollMode: z.enum(['attendance_only', 'external', 'basic', 'full']).optional(),
  setupMode: z.enum(['simple', 'advanced']).optional(),
  modules: z.record(z.string(), z.boolean()).optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().min(1).max(500),
}).strict();

export function registerModuleFlagRoutes(app, { db, auth, can, wrap }) {
  app.get('/api/admin/modules', auth, can('company.configure', 'system.read'), wrap(async (req, res) => {
    const scope = req.query.scope === 'company' ? 'company' : 'tenant';
    const companyId = typeof req.query.companyId === 'string' && req.query.companyId ? req.query.companyId : null;
    const payload = await getAdminModulesPayload(requestScopedDb(db,req.user), req.user, scope, companyId);
    res.json(payload);
  }));

  app.post('/api/admin/modules/validate-changes', auth, can('company.configure'), wrap(async (req, res) => {
    const parsed = validateChangesSchema.parse(req.body);
    const tenantId = req.user.tenant_id||req.user.home_company_id|| req.user.company_id;
    const companyId = parsed.scope === 'company' && parsed.companyId ? parsed.companyId : req.user.company_id;
    if (parsed.companyId && parsed.companyId !== req.user.company_id) {
      return res.status(403).json({ error: 'Switch to the requested company before managing its modules.' });
    }
    const q=requestScopedDb(db,req.user).query;
    const current = await loadMergedModuleFlags(q, tenantId, companyId);
    const impact = await inspectModuleTransitionImpact(q, companyId, current, parsed.changes);
    res.json(impact);
  }));

  app.put('/api/admin/modules', auth, can('company.configure'), wrap(async (req, res) => {
    const parsed = adminSaveModulesSchema.parse(req.body);
    const result = await saveAdminModuleChanges(requestScopedDb(db,req.user), req, parsed, {
      enforceCutover: true,
      enforceBlockers: true,
    });
    res.status(result.status).json(result.body);
  }));

  app.put('/api/platform/tenants/:tenantId/entitlements', auth, can('company.configure', 'system.read'), wrap(async (req, res) => {
    const tenantId = z.string().uuid().parse(req.params.tenantId);
    const parsed = updateEntitlementsSchema.parse(req.body);
    const state = await updateTenantEntitlements(requestScopedDb(db,req.user), req, tenantId, parsed);
    res.json({ ok: true, tenantId, flags: state.list });
  }));

  // Legacy /api/org/features wrapper preserving existing contracts while persisting into tenant_module_flags
  app.get('/api/org/features', auth, wrap(async (req, res) => {
    const payload = await getAdminModulesPayload(requestScopedDb(db,req.user), req.user, 'tenant', null);
    res.json({
      features: payload.features,
      moduleCatalog: payload.catalog,
      modulesCatalog: payload.catalog,
      profiles: payload.profiles,
      history: payload.history,
      flags: payload.flags,
      rowVersions: payload.rowVersions,
    });
  }));

  app.put('/api/org/features', auth, can('company.configure'), wrap(async (req, res) => {
    const d = legacyFeaturesSchema.parse(req.body);
    const changes = {};

    if (d.modules) {
      for (const [legKey, val] of Object.entries(d.modules)) {
        const mod = MODULE_BY_KEY[legKey] || MODULE_BY_LEGACY[legKey];
        if (!mod) continue;
        if (mod.isCoreLocked && val === false) {
          return res.status(400).json({ error: 'Core modules (People & Attendance) cannot be disabled.' });
        }
        changes[mod.key] = { enabled: Boolean(val) };
      }
    }
    if (d.leave !== undefined) {
      changes.MOD_LEAVE = { ...(changes.MOD_LEAVE || {}), enabled: d.leave };
    }
    if (d.payrollMode !== undefined) {
      if (d.payrollMode === 'full') {
        changes.MOD_PAYROLL = { enabled: d.modules?.payroll !== false, modeCode: 'FULL_STATUTORY' };
      } else if (d.payrollMode === 'basic') {
        changes.MOD_PAYROLL = { enabled: d.modules?.payroll !== false, modeCode: 'BASIC_NON_STAT' };
      } else if (d.payrollMode === 'external') {
        changes.MOD_PAYROLL = { enabled: false, modeCode: 'NONE' };
        changes.INT_PAYROLL_CONNECTOR = { enabled: true };
      } else {
        changes.MOD_PAYROLL = { enabled: false, modeCode: 'NONE' };
      }
    }

    await saveAdminModuleChanges(requestScopedDb(db,req.user), req, {
      scope: 'tenant',
      setupMode: d.setupMode,
      changes,
      effectiveFrom: d.effectiveFrom || new Date().toISOString().slice(0, 10),
      reason: d.reason,
      acknowledgeWarnings: true,
    }, {
      // Legacy API accepts payrollMode updates directly without requiring an explicit cutover field
      enforceCutover: false,
      enforceBlockers: true,
    });
    res.status(204).end();
  }));
}
