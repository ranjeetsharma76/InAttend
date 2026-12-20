import { MODULE_BY_KEY, MODULE_BY_LEGACY, MODULE_CATALOG } from '../../../shared/modules/catalogData.js';

const CACHE_TTL_MS = 60_000;
const flagCache = new Map();

export function cacheKey(tenantId, companyId) {
  return `${tenantId}:${companyId || '__DEFAULT__'}`;
}

export function invalidateFlagsCache(tenantId, companyId = null) {
  if (!tenantId) {
    flagCache.clear();
    return;
  }
  const prefix = `${tenantId}:`;
  if (!companyId) {
    for (const k of flagCache.keys()) {
      if (k.startsWith(prefix)) flagCache.delete(k);
    }
    return;
  }
  flagCache.delete(cacheKey(tenantId, companyId));
}

function buildDefaultMap() {
  const map = new Map();
  for (const mod of MODULE_CATALOG) {
    map.set(mod.key, {
      moduleKey: mod.key,
      legacyKey: mod.legacyKey,
      isEntitled: Boolean(mod.defaultEntitled),
      isEnabled: Boolean(mod.defaultEnabled),
      modeCode: mod.defaultMode || null,
      effectiveFrom: null,
      disabledReason: null,
      rowVersion: 1,
      inheritedFromTenant: true,
      updatedBy: null,
      updatedAt: null,
    });
  }
  return map;
}

function applyLegacyFallback(map, legacyFeatures) {
  if (!legacyFeatures || typeof legacyFeatures !== 'object') return;
  const legacyMods = legacyFeatures.modules || {};
  for (const mod of MODULE_CATALOG) {
    if (mod.isCoreLocked) continue;
    const entry = map.get(mod.key);
    if (!entry) continue;
    if (mod.key === 'MOD_LEAVE') {
      if (legacyFeatures.leave === false || legacyMods.leave === false) entry.isEnabled = false;
    } else if (mod.key === 'MOD_PAYROLL') {
      const pm = legacyFeatures.payrollMode;
      const modeCode = pm === 'full' ? 'FULL_STATUTORY' : pm === 'basic' ? 'BASIC_NON_STAT' : 'NONE';
      entry.modeCode = modeCode;
      entry.isEnabled = legacyMods.payroll === false ? false : modeCode !== 'NONE';
    } else if (mod.legacyKey && legacyMods[mod.legacyKey] !== undefined) {
      entry.isEnabled = Boolean(legacyMods[mod.legacyKey]);
      if (mod.key === 'MOD_ASSETS' && legacyMods.assets === true) entry.isEntitled = true;
    }
  }
}

export async function loadMergedModuleFlags(dbOrQuery, tenantId, companyId = null) {
  const q = typeof dbOrQuery === 'function' ? dbOrQuery : dbOrQuery.query;
  const effCompanyId = companyId || tenantId;
  const key = cacheKey(tenantId, effCompanyId);
  const now = Date.now();
  const cached = flagCache.get(key);
  if (cached && cached.expiresAt > now) return cached.value;

  const map = buildDefaultMap();
  const rows = await q(
    `SELECT module_key, company_id, is_entitled, is_enabled, mode_code, effective_from, disabled_reason, row_version, updated_by, updated_at
     FROM tenant_module_flags
     WHERE tenant_id=? AND (company_id IS NULL OR company_id=?)`,
    [tenantId, effCompanyId]
  );

  const settingsRows = await q('SELECT data FROM company_settings WHERE company_id=?', [effCompanyId]);
  let setupMode = 'simple';
  let legacyFeatures = null;
  if (settingsRows.length) {
    try {
      const parsed = JSON.parse(settingsRows[0].data);
      if (parsed?.features?.setupMode === 'advanced') setupMode = 'advanced';
      legacyFeatures = parsed?.features || null;
    } catch { /* ignore invalid json */ }
  }

  if (!rows.length && legacyFeatures) {
    applyLegacyFallback(map, legacyFeatures);
  } else {
    const tenantRows = rows.filter(r => !r.company_id);
    const companyRows = rows.filter(r => r.company_id === effCompanyId);
    for (const r of tenantRows) {
      const mod = MODULE_BY_KEY[r.module_key];
      if (!mod) continue;
      map.set(r.module_key, {
        moduleKey: r.module_key,
        legacyKey: mod.legacyKey,
        isEntitled: mod.isCoreLocked ? true : Boolean(Number(r.is_entitled)),
        isEnabled: mod.isCoreLocked ? true : (Boolean(Number(r.is_entitled)) && Boolean(Number(r.is_enabled))),
        modeCode: r.mode_code ?? mod.defaultMode ?? null,
        effectiveFrom: r.effective_from || null,
        disabledReason: r.disabled_reason || null,
        rowVersion: Number(r.row_version || 1),
        inheritedFromTenant: true,
        updatedBy: r.updated_by || null,
        updatedAt: r.updated_at || null,
      });
    }
    for (const r of companyRows) {
      const mod = MODULE_BY_KEY[r.module_key];
      if (!mod) continue;
      const base = map.get(r.module_key);
      const entitled = mod.isCoreLocked ? true : (base ? base.isEntitled : Boolean(Number(r.is_entitled)));
      map.set(r.module_key, {
        moduleKey: r.module_key,
        legacyKey: mod.legacyKey,
        isEntitled: entitled,
        isEnabled: mod.isCoreLocked ? true : (entitled && Boolean(Number(r.is_enabled))),
        modeCode: r.mode_code ?? base?.modeCode ?? mod.defaultMode ?? null,
        effectiveFrom: r.effective_from || null,
        disabledReason: r.disabled_reason || null,
        rowVersion: Number(r.row_version || 1),
        inheritedFromTenant: false,
        updatedBy: r.updated_by || null,
        updatedAt: r.updated_at || null,
      });
    }
  }

  const byKey = Object.fromEntries(map.entries());
  const state = { tenantId, companyId: effCompanyId, setupMode, byKey, list: MODULE_CATALOG.map(m => byKey[m.key]) };
  flagCache.set(key, { expiresAt: now + CACHE_TTL_MS, value: state });
  return state;
}

export function isFlagActive(state, moduleKeyOrLegacy) {
  const canonical = MODULE_BY_KEY[moduleKeyOrLegacy]?.key || MODULE_BY_LEGACY[moduleKeyOrLegacy]?.key || moduleKeyOrLegacy;
  const entry = state?.byKey?.[canonical];
  if (!entry) return true;
  if (!entry.isEntitled || !entry.isEnabled) return false;
  if (canonical === 'MOD_PAYROLL' && entry.modeCode === 'NONE') return false;
  return true;
}

export async function isModuleActive(dbOrQ, tenantId, companyId, moduleKey) {
  const state = await loadMergedModuleFlags(dbOrQ, tenantId, companyId || tenantId);
  return isFlagActive(state, moduleKey);
}

export function getPayrollModeString(state) {
  const payroll = state?.byKey?.MOD_PAYROLL;
  const connector = state?.byKey?.INT_PAYROLL_CONNECTOR;
  if (payroll && payroll.isEntitled && payroll.isEnabled) {
    if (payroll.modeCode === 'FULL_STATUTORY') return 'full';
    if (payroll.modeCode === 'BASIC_NON_STAT') return 'basic';
  }
  if (connector?.isEntitled && connector?.isEnabled) return 'external';
  return 'attendance_only';
}

export function toLegacyFeatures(state) {
  const modules = {};
  for (const mod of MODULE_CATALOG) {
    if (mod.isCoreLocked) continue;
    modules[mod.legacyKey] = isFlagActive(state, mod.key);
  }
  return {
    leave: isFlagActive(state, 'MOD_LEAVE'),
    payrollMode: getPayrollModeString(state),
    setupMode: state.setupMode === 'advanced' ? 'advanced' : 'simple',
    modules,
    canonical: Object.fromEntries(state.list.map(f => [f.moduleKey, {
      isEntitled: f.isEntitled,
      isEnabled: f.isEnabled,
      active: isFlagActive(state, f.moduleKey),
      modeCode: f.modeCode,
      effectiveFrom: f.effectiveFrom,
      rowVersion: f.rowVersion,
    }])),
  };
}
