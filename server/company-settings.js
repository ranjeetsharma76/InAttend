// Compatibility adapter delegating to server/modules/flags/*.
import { loadMergedModuleFlags, toLegacyFeatures } from './modules/flags/flagsCache.js';
import { evaluateRouteModuleGate } from './modules/flags/requireModule.js';
import { registerModuleFlagRoutes } from './modules/flags/flagsRoutes.js';

export const CORE_MODULES = ['people', 'attendance'];
export const OPTIONAL_MODULES = [
  'shifts', 'leave', 'overtime', 'on_duty', 'period_close', 'payroll',
  'devices', 'analytics', 'alerts', 'orgchart', 'documents', 'expenses',
  'announcements', 'helpdesk', 'assets', 'payroll_connector',
];
export const PAYROLL_MODES = ['attendance_only', 'external', 'basic', 'full'];

export const salaryModuleEnabled = features =>
  features?.modules?.payroll !== false && ['basic', 'full'].includes(features?.payrollMode);

export const moduleBlockedForPath = (featuresOrState, path) => {
  if (featuresOrState?.byKey) return evaluateRouteModuleGate(featuresOrState, path);
  return { blocked: false };
};

export async function loadFeatures(db, companyId, tenantId = companyId) {
  const state = await loadMergedModuleFlags(db.query, tenantId, companyId);
  return toLegacyFeatures(state);
}

export function registerCompanySettings(app, deps) {
  registerModuleFlagRoutes(app, deps);
}
