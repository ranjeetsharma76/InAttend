import { MODULE_BY_KEY } from '../../../shared/modules/catalogData.js';
import { isFlagActive, loadMergedModuleFlags } from './flagsCache.js';
import {requestScopedDb} from '../../db-scoped-view.js';

const matchesPrefix = (path, prefixes) => prefixes.some(p => path === p || path.startsWith(p + '/') || path.startsWith(p + '-'));

const LEAVE_PREFIXES = ['/api/leave', '/api/self/leave', '/api/self/leave-balance', '/api/team/leave', '/api/self/holidays', '/api/team/holidays', '/api/optional-holidays', '/api/self/calendar', '/api/self/comp-off', '/api/team/comp-off', '/api/self/upcoming-holidays'];
const OVERTIME_PREFIXES = ['/api/overtime', '/api/self/overtime', '/api/team/overtime'];
const ON_DUTY_PREFIXES = ['/api/self/work-modes', '/api/team/work-modes', '/api/work-modes'];
const SHIFTS_PREFIXES = ['/api/shifts', '/api/rosters', '/api/self/rosters', '/api/self/published-rosters', '/api/self/swaps', '/api/team/rosters', '/api/team/swaps', '/api/attendance/shift-preview'];

// MOD_PERIOD_CLOSE stays accessible independently even when MOD_PAYROLL is NONE/OFF.
const PERIOD_CLOSE_PREFIXES = [
  '/api/payroll/drafts',
  '/api/payroll/periods',
  '/api/payroll/manual',
  '/api/payroll/reconciliation',
  '/api/payroll/calculation-versions',
  '/api/payroll/sealed',
  '/api/payroll/snapshots',
  '/api/payroll/arrears',
  '/api/payroll/absences',
  '/api/payroll/policies',
  '/api/payroll/site-',
];

const CONNECTOR_PREFIXES = ['/api/payroll/export-templates'];

const PAYROLL_ENGINE_PREFIXES = [
  '/api/salary',
  '/api/payroll-runs',
  '/api/compensation',
  '/api/self/payslips',
  '/api/self/compensation',
  '/api/self/form16',
  '/api/self/tax-declarations',
  '/api/payroll/statutory',
  '/api/payroll/runs',
  '/api/payroll/fnf',
  '/api/fnf',
  '/api/payroll/tax-declarations',
  '/api/tax-declarations',
  '/api/payroll/form16',
  '/api/statutory',
];

const EXPENSES_PREFIXES = ['/api/expenses', '/api/self/expenses', '/api/team/expenses', '/api/loans', '/api/self/loans', '/api/team/loans'];
const DEVICES_PREFIXES = ['/api/devices', '/api/device-mappings', '/api/kiosk'];
const ANALYTICS_PREFIXES = ['/api/analytics'];
const ALERTS_PREFIXES = ['/api/alerts'];
const ORGCHART_PREFIXES = ['/api/org/chart'];
const DOCUMENTS_PREFIXES = ['/api/documents', '/api/self/documents', '/api/letters'];
const NOTICEBOARD_PREFIXES = ['/api/announcements', '/api/self/announcements'];
const HELPDESK_PREFIXES = ['/api/helpdesk', '/api/self/helpdesk', '/api/self/tickets'];
const ASSETS_PREFIXES = ['/api/assets', '/api/self/assets'];
const QR_KIOSK_PREFIXES = ['/api/qr-kiosk'];

function deny(state, moduleKey) {
  const entry = state?.byKey?.[moduleKey];
  const mod = MODULE_BY_KEY[moduleKey];
  const notEntitled = entry && !entry.isEntitled;
  return {
    blocked: true,
    module: moduleKey,
    code: notEntitled ? 'MODULE_NOT_ENTITLED' : 'MODULE_DISABLED',
    message: notEntitled
      ? `${mod?.title || moduleKey} is not included in your organization plan.`
      : `${mod?.title || moduleKey} is turned off for this organization.`,
  };
}

export function evaluateRouteModuleGate(state, path) {
  if (!state?.byKey) return { blocked: false };

  if (/^\/api\/integrations\/exports(?:\/|$)/.test(path)) {
    if (!isFlagActive(state, 'MOD_PERIOD_CLOSE')) return deny(state, 'MOD_PERIOD_CLOSE');
    if (!isFlagActive(state, 'INT_PAYROLL_CONNECTOR')) return deny(state, 'INT_PAYROLL_CONNECTOR');
    return { blocked: false };
  }
  if (/^\/api\/integrations\/code-mappings(?:\/|$)/.test(path)) {
    if (!isFlagActive(state, 'INT_HRIS_SYNC') && !isFlagActive(state, 'INT_PAYROLL_CONNECTOR')) {
      return deny(state, 'INT_HRIS_SYNC');
    }
    return { blocked: false };
  }
  if (/^\/api\/integrations(?:\/|$)/.test(path)) {
    if (!isFlagActive(state, 'INT_HRIS_SYNC')) return deny(state, 'INT_HRIS_SYNC');
    return { blocked: false };
  }
  if (/^\/api\/payroll\/drafts\/[^/]+\/export-template(?:\/|$)/.test(path) || matchesPrefix(path, CONNECTOR_PREFIXES)) {
    if (!isFlagActive(state, 'INT_PAYROLL_CONNECTOR')) return deny(state, 'INT_PAYROLL_CONNECTOR');
    return { blocked: false };
  }
  if (/^\/api\/offboarding\/[^/]+\/generate-fnf(?:\/|$)/.test(path) || matchesPrefix(path, PAYROLL_ENGINE_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_PAYROLL')) return deny(state, 'MOD_PAYROLL');
    return { blocked: false };
  }
  if (matchesPrefix(path, PERIOD_CLOSE_PREFIXES) || path === '/api/payroll') {
    if (!isFlagActive(state, 'MOD_PERIOD_CLOSE')) return deny(state, 'MOD_PERIOD_CLOSE');
    return { blocked: false };
  }
  if (matchesPrefix(path, LEAVE_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_LEAVE')) return deny(state, 'MOD_LEAVE');
    return { blocked: false };
  }
  if (matchesPrefix(path, OVERTIME_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_OVERTIME')) return deny(state, 'MOD_OVERTIME');
    return { blocked: false };
  }
  if (matchesPrefix(path, ON_DUTY_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_ON_DUTY')) return deny(state, 'MOD_ON_DUTY');
    return { blocked: false };
  }
  if (matchesPrefix(path, SHIFTS_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_SHIFTS_ROSTER')) return deny(state, 'MOD_SHIFTS_ROSTER');
    return { blocked: false };
  }
  if (matchesPrefix(path, EXPENSES_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_EXPENSES_LOANS')) return deny(state, 'MOD_EXPENSES_LOANS');
    return { blocked: false };
  }
  if (matchesPrefix(path, DEVICES_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_BIOMETRIC_HW')) return deny(state, 'MOD_BIOMETRIC_HW');
    return { blocked: false };
  }
  if (matchesPrefix(path, QR_KIOSK_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_QR_KIOSK')) return deny(state, 'MOD_QR_KIOSK');
    return { blocked: false };
  }
  if (matchesPrefix(path, ANALYTICS_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_ANALYTICS')) return deny(state, 'MOD_ANALYTICS');
    return { blocked: false };
  }
  if (matchesPrefix(path, ALERTS_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_ALERTS_DIGEST')) return deny(state, 'MOD_ALERTS_DIGEST');
    return { blocked: false };
  }
  if (matchesPrefix(path, ORGCHART_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_ORG_CHART')) return deny(state, 'MOD_ORG_CHART');
    return { blocked: false };
  }
  if (matchesPrefix(path, DOCUMENTS_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_DOCUMENTS')) return deny(state, 'MOD_DOCUMENTS');
    return { blocked: false };
  }
  if (matchesPrefix(path, NOTICEBOARD_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_NOTICEBOARD')) return deny(state, 'MOD_NOTICEBOARD');
    return { blocked: false };
  }
  if (matchesPrefix(path, HELPDESK_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_HELPDESK')) return deny(state, 'MOD_HELPDESK');
    return { blocked: false };
  }
  if (matchesPrefix(path, ASSETS_PREFIXES)) {
    if (!isFlagActive(state, 'MOD_ASSETS')) return deny(state, 'MOD_ASSETS');
    return { blocked: false };
  }
  return { blocked: false };
}

export function requireModule(db, moduleKey) {
  return async (req, res, next) => {
    try {
      const state = req.moduleState || await loadMergedModuleFlags(requestScopedDb(db,req.user).query, req.user.tenant_id||req.user.home_company_id|| req.user.company_id, req.user.company_id);
      if (!isFlagActive(state, moduleKey)) {
        const d = deny(state, moduleKey);
        return res.status(403).json({ error: d.message, code: d.code, module: d.module });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireModuleMode(db, moduleKey, allowedModes) {
  const allowSet = new Set(allowedModes);
  return async (req, res, next) => {
    try {
      const state = req.moduleState || await loadMergedModuleFlags(requestScopedDb(db,req.user).query, req.user.tenant_id||req.user.home_company_id|| req.user.company_id, req.user.company_id);
      const entry = state?.byKey?.[moduleKey];
      if (!isFlagActive(state, moduleKey) || !allowSet.has(entry?.modeCode)) {
        const d = deny(state, moduleKey);
        return res.status(403).json({ error: d.message, code: d.code, module: d.module });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
