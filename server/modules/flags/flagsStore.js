import { randomUUID } from 'node:crypto';
import { DEPLOYMENT_PROFILES, MODULE_BY_KEY, MODULE_BY_LEGACY, MODULE_CATALOG, MODULE_CATEGORIES } from '../../../shared/modules/catalogData.js';
import { invalidateFlagsCache, loadMergedModuleFlags, toLegacyFeatures } from './flagsCache.js';
import { inspectModuleTransitionImpact, resolveProfileChanges } from './flagsValidation.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export async function seedNewTenantModuleFlags(q, tenantId, actorId = null) {
  const now = new Date().toISOString();
  for (const mod of MODULE_CATALOG) {
    const existing = await q(
      'SELECT id FROM tenant_module_flags WHERE tenant_id=? AND company_id IS NULL AND module_key=?',
      [tenantId, mod.key]
    );
    if (existing.length) continue;
    await q(
      `INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_by,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      [
        `${tenantId}:${mod.key}`,
        tenantId,
        null,
        mod.key,
        mod.defaultEntitled ? 1 : 0,
        mod.defaultEnabled ? 1 : 0,
        mod.defaultMode || null,
        1,
        actorId,
        now,
      ]
    );
  }
}

function resolveTenantContext(user, requestedScope = 'tenant', requestedCompanyId = null) {
  const tenantId = user.tenant_id||user.home_company_id|| user.company_id;
  const allowedCompanies = new Set(user.companies || [user.company_id]);
  const targetCompanyId = requestedScope === 'company' ? (requestedCompanyId || user.company_id) : null;
  if (targetCompanyId && !allowedCompanies.has(targetCompanyId)) {
    throw fail('Requested company is outside your authenticated session.', 403);
  }
  if (targetCompanyId && targetCompanyId !== user.company_id) {
    throw fail('Switch to the requested company before managing its modules.', 403);
  }
  const activeCompanyId = targetCompanyId || user.company_id;
  return { tenantId, scope: targetCompanyId ? 'company' : 'tenant', targetCompanyId, activeCompanyId };
}

export async function readModuleAuditHistory(q, tenantId, companyId) {
  const auditRows = await q(
    `SELECT id, tenant_id, company_id, actor_person_id, actor_name, actor_role, ip_address, before_json, after_json, reason, idempotency_key, created_at
     FROM module_flag_audit
     WHERE tenant_id=?
     ORDER BY created_at DESC LIMIT 50`,
    [tenantId]
  ).catch(() => []);

  const mapped = auditRows.map(r => {
    let changes = [];
    try {
      const before = JSON.parse(r.before_json);
      const after = JSON.parse(r.after_json);
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const k of keys) {
        if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
          changes.push({ feature: k, from: before[k], to: after[k] });
        }
      }
    } catch { /* ignore */ }
    return {
      id: r.id,
      at: r.created_at,
      by: r.actor_name,
      actorRole: r.actor_role,
      ipAddress: r.ip_address,
      scope: r.company_id ? 'company' : 'tenant',
      companyId: r.company_id || null,
      changes,
      reason: r.reason,
    };
  });

  if (mapped.length > 0) return mapped;

  const settingsRows = await q('SELECT data FROM company_settings WHERE company_id=?', [companyId]).catch(() => []);
  try {
    const parsed = settingsRows.length ? JSON.parse(settingsRows[0].data) : {};
    return (parsed.featureHistory || []).slice(-30).reverse();
  } catch {
    return [];
  }
}

export async function getAdminModulesPayload(db, user, requestedScope = 'tenant', requestedCompanyId = null) {
  const ctx = resolveTenantContext(user, requestedScope, requestedCompanyId);
  const state = await loadMergedModuleFlags(db.query, ctx.tenantId, ctx.activeCompanyId);
  const history = await readModuleAuditHistory(db.query, ctx.tenantId, ctx.activeCompanyId);
  const rowVersions = Object.fromEntries(state.list.map(f => [f.moduleKey, f.rowVersion]));
  const companies = [];
  for (const companyId of new Set(user.companies || [user.company_id])) {
    const identity = {...user,company_id:companyId};
    const rows = await db.scopedTransaction(identity,q=>q('SELECT id,name FROM companies WHERE id=?',[companyId]));
    if (rows[0]) companies.push(rows[0]);
  }
  companies.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));

  return {
    tenantId: ctx.tenantId,
    scope: ctx.scope,
    companyId: ctx.activeCompanyId,
    companies,
    setupMode: state.setupMode,
    catalog: MODULE_CATALOG,
    categories: MODULE_CATEGORIES,
    profiles: DEPLOYMENT_PROFILES,
    flags: state.list,
    rowVersions,
    features: toLegacyFeatures(state),
    history,
  };
}

function summarizeSnapshot(state) {
  const out = { setupMode: state.setupMode };
  for (const f of state.list) {
    out[f.moduleKey] = f.moduleKey === 'MOD_PAYROLL'
      ? `${f.isEnabled ? 'ON' : 'OFF'}:${f.modeCode || 'NONE'}`
      : (f.isEnabled ? 'ON' : 'OFF');
  }
  return out;
}

async function syncLegacyCompanySettings(q, companyId, userId, legacyFeatures, auditEntry) {
  const rows = await q('SELECT data FROM company_settings WHERE company_id=?', [companyId]);
  let data = {};
  if (rows.length) {
    try { data = JSON.parse(rows[0].data) || {}; } catch { data = {}; }
  }
  data.features = {
    leave: legacyFeatures.leave,
    payrollMode: legacyFeatures.payrollMode,
    setupMode: legacyFeatures.setupMode,
    modules: legacyFeatures.modules,
  };
  data.featureHistory = [...(data.featureHistory || []), auditEntry].slice(-100);
  const now = new Date().toISOString();
  if (rows.length) {
    await q('UPDATE company_settings SET data=?,updated_at=?,updated_by=? WHERE company_id=?', [JSON.stringify(data), now, userId, companyId]);
  } else {
    await q('INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)', [companyId, JSON.stringify(data), now, userId]);
  }
}

export async function saveAdminModuleChanges(db, req, input, { enforceCutover = true, enforceBlockers = true } = {}) {
  const idemKey = String(req.get('idempotency-key') || '').trim().slice(0, 128);
  const ctx = resolveTenantContext(req.user, input.scope, input.companyId);

  if (idemKey) {
    const replay = await db.query(
      'SELECT response_status, response_json FROM api_idempotency_keys WHERE company_id=? AND endpoint=? AND idem_key=?',
      [ctx.activeCompanyId, '/api/admin/modules', idemKey]
    ).catch(() => []);
    if (replay.length) {
      return { status: Number(replay[0].response_status), body: JSON.parse(replay[0].response_json), replayed: true };
    }
  }

  let responseBody;
  await db.transaction(async q => {
    invalidateFlagsCache(ctx.tenantId, ctx.scope === 'tenant' ? null : ctx.activeCompanyId);
    const current = await loadMergedModuleFlags(q, ctx.tenantId, ctx.activeCompanyId);

    // 1. Validate core modules cannot be disabled
    for (const coreKey of ['CORE_PEOPLE', 'CORE_ATTENDANCE_REG']) {
      if (input.changes?.[coreKey]?.enabled === false) {
        throw fail('Core Platform modules (People & Attendance) cannot be disabled.', 400);
      }
    }

    // 2. Optimistic locking check
    if (input.rowVersions) {
      for (const [k, expectedVer] of Object.entries(input.rowVersions)) {
        const cur = current.byKey[k];
        if (cur && Number(cur.rowVersion) !== Number(expectedVer)) {
          throw fail(`Conflict: module ${k} was modified by another administrator. Reload and retry.`, 409, { code: 'VERSION_CONFLICT', module: k });
        }
      }
    }

    // 3. Merge deployment profile updates + explicit overrides
    let mergedChanges = {};
    let skippedUnentitled = [];
    if (input.profileId) {
      const resolved = resolveProfileChanges(input.profileId, current);
      mergedChanges = { ...resolved.updates };
      skippedUnentitled = resolved.skippedUnentitled;
    }
    for (const [rawKey, patch] of Object.entries(input.changes || {})) {
      const key = MODULE_BY_KEY[rawKey]?.key || MODULE_BY_LEGACY[rawKey]?.key || rawKey;
      const mod = MODULE_BY_KEY[key];
      if (!mod) throw fail(`Unknown module key: ${rawKey}`, 400);
      if (mod.isCoreLocked && patch.enabled === false) {
        throw fail('Core Platform modules cannot be disabled.', 400);
      }
      mergedChanges[key] = { ...(mergedChanges[key] || {}), ...patch };
    }

    // 4. Entitlement enforcement (403 MODULE_NOT_ENTITLED)
    for (const [key, patch] of Object.entries(mergedChanges)) {
      const mod = MODULE_BY_KEY[key];
      const cur = current.byKey[key];
      if (!mod || mod.isCoreLocked) continue;
      const wantsEnable = patch.enabled === true || (key === 'MOD_PAYROLL' && patch.modeCode && patch.modeCode !== 'NONE' && patch.enabled !== false);
      if (wantsEnable && !cur?.isEntitled) {
        throw fail(`${mod.title} is not entitled under your current subscription plan.`, 403, { code: 'MODULE_NOT_ENTITLED', module: key });
      }
      if (wantsEnable && mod.implementationStatus === 'PLANNED') {
        throw fail(`${mod.title} is marked PLANNED and is not yet active in this environment.`, 400, { code: 'MODULE_PLANNED', module: key });
      }
    }

    // 5. Pre-disable blockers & cutover effective date enforcement
    const impact = await inspectModuleTransitionImpact(q, ctx.activeCompanyId, current, mergedChanges);
    if (enforceBlockers && !impact.ok) {
      throw fail(impact.blockers[0].message, 409, { code: 'MODULE_DISABLE_BLOCKED', blockers: impact.blockers });
    }
    if (enforceCutover && impact.cutoverRequired.length > 0) {
      for (const reqCutover of impact.cutoverRequired) {
        const eff = mergedChanges[reqCutover.moduleKey]?.effectiveFrom ?? input.effectiveFrom;
        if (!eff) {
          throw fail(`Effective cutover date is required when re-enabling ${reqCutover.title}.`, 400, { code: 'CUTOVER_DATE_REQUIRED', module: reqCutover.moduleKey });
        }
      }
    }

    // 6. Apply changes into tenant_module_flags
    const beforeSnap = summarizeSnapshot(current);
    const now = new Date().toISOString();
    const targetCompanyCol = ctx.scope === 'company' ? ctx.targetCompanyId : null;

    for (const [key, patch] of Object.entries(mergedChanges)) {
      const mod = MODULE_BY_KEY[key];
      if (!mod || mod.isCoreLocked) continue;
      const cur = current.byKey[key];
      let nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(cur?.isEnabled);
      let nextMode = patch.modeCode !== undefined ? patch.modeCode : (cur?.modeCode || mod.defaultMode || null);
      if (key === 'MOD_PAYROLL') {
        if (patch.modeCode === 'NONE') nextEnabled = false;
        else if (patch.modeCode && patch.modeCode !== 'NONE' && patch.enabled === undefined) nextEnabled = true;
        if (!nextEnabled) nextMode = 'NONE';
        else if (!nextMode || nextMode === 'NONE') nextMode = 'BASIC_NON_STAT';
      }
      const nextEff = patch.effectiveFrom !== undefined ? patch.effectiveFrom : (input.effectiveFrom || cur?.effectiveFrom || null);
      const nextReason = !nextEnabled ? (patch.disabledReason ?? input.reason) : null;

      if (Boolean(cur?.isEnabled) === nextEnabled && (cur?.modeCode || null) === (nextMode || null) && (cur?.effectiveFrom || null) === (nextEff || null)) {
        continue;
      }

      const existingRows = targetCompanyCol
        ? await q('SELECT id, row_version FROM tenant_module_flags WHERE tenant_id=? AND company_id=? AND module_key=?', [ctx.tenantId, targetCompanyCol, key])
        : await q('SELECT id, row_version FROM tenant_module_flags WHERE tenant_id=? AND company_id IS NULL AND module_key=?', [ctx.tenantId, key]);

      if (existingRows.length) {
        await q(
          `UPDATE tenant_module_flags
           SET is_enabled=?, mode_code=?, effective_from=?, disabled_reason=?, row_version=row_version+1, updated_by=?, updated_at=?
           WHERE id=?`,
          [nextEnabled ? 1 : 0, nextMode, nextEff, nextReason, req.user.id, now, existingRows[0].id]
        );
      } else {
        await q(
          `INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          [`${ctx.tenantId}:${targetCompanyCol || 'DEFAULT'}:${key}`, ctx.tenantId, targetCompanyCol, key, cur?.isEntitled ? 1 : 0, nextEnabled ? 1 : 0, nextMode, nextEff, nextReason, (cur?.rowVersion || 1) + 1, req.user.id, now]
        );
      }
    }

    // 7. Recompute & sync setupMode + legacy company_settings + audit trail
    invalidateFlagsCache(ctx.tenantId, ctx.scope === 'tenant' ? null : ctx.activeCompanyId);
    const updatedState = await loadMergedModuleFlags(q, ctx.tenantId, ctx.activeCompanyId);
    if (input.setupMode) updatedState.setupMode = input.setupMode;
    const afterSnap = summarizeSnapshot(updatedState);
    const legacyFeatures = toLegacyFeatures(updatedState);

    const legacyChanges = [];
    for (const k of new Set([...Object.keys(beforeSnap), ...Object.keys(afterSnap)])) {
      if (beforeSnap[k] !== afterSnap[k]) legacyChanges.push({ feature: k, from: beforeSnap[k], to: afterSnap[k] });
    }
    const auditEntry = { at: now, by: req.user.display_name, changes: legacyChanges, reason: input.reason };
    await syncLegacyCompanySettings(q, ctx.activeCompanyId, req.user.id, legacyFeatures, auditEntry);

    await q(
      `INSERT INTO module_flag_audit(id,tenant_id,company_id,actor_person_id,actor_name,actor_role,ip_address,before_json,after_json,reason,idempotency_key,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      [randomUUID(), ctx.tenantId, targetCompanyCol, req.user.id, req.user.display_name, (req.user.roles || [req.user.role]).join(','), String(req.ip || '').slice(0, 80), JSON.stringify(beforeSnap), JSON.stringify(afterSnap), input.reason, idemKey || null, now]
    );
    await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)', [randomUUID(), ctx.activeCompanyId, req.user.id, 'company.features_updated', ctx.activeCompanyId, now]);

    responseBody = {
      ok: true,
      scope: ctx.scope,
      companyId: ctx.activeCompanyId,
      setupMode: updatedState.setupMode,
      flags: updatedState.list,
      rowVersions: Object.fromEntries(updatedState.list.map(f => [f.moduleKey, f.rowVersion])),
      features: legacyFeatures,
      skippedUnentitled,
      warnings: impact.warnings,
    };

    if (idemKey) {
      await q(
        `INSERT INTO api_idempotency_keys(id,company_id,endpoint,idem_key,response_status,response_json,created_at)
         VALUES(?,?,?,?,?,?,?)`,
        [randomUUID(), ctx.activeCompanyId, '/api/admin/modules', idemKey, 200, JSON.stringify(responseBody), now]
      ).catch(() => {});
    }
  });

  invalidateFlagsCache(ctx.tenantId, ctx.scope === 'tenant' ? null : ctx.activeCompanyId);
  return { status: 200, body: responseBody, replayed: false };
}

export async function updateTenantEntitlements(db, req, targetTenantId, { entitlements, reason }) {
  const currentTenantId = req.user.tenant_id || req.user.home_company_id || req.user.company_id;
  if (targetTenantId !== currentTenantId) {
    throw fail('Cross-tenant entitlement changes are forbidden.', 403);
  }
  if (db.trustedTenantRouting && Object.values(entitlements || {}).some(value => !value)) {
    throw fail('Tenant-wide entitlement removal requires a verified cross-company operation.', 409);
  }
  const now = new Date().toISOString();
  await db.transaction(async q => {
    const current = await loadMergedModuleFlags(q, targetTenantId, req.user.company_id);
    const before = summarizeSnapshot(current);
    for (const [key, entitledVal] of Object.entries(entitlements || {})) {
      const mod = MODULE_BY_KEY[key];
      if (!mod) throw fail(`Unknown module key: ${key}`, 400);
      if (mod.isCoreLocked) continue;
      const entitled = Boolean(entitledVal);
      const rows = await q('SELECT id, is_enabled FROM tenant_module_flags WHERE tenant_id=? AND company_id IS NULL AND module_key=?', [targetTenantId, key]);
      if (rows.length) {
        const nextEnabled = entitled ? Number(rows[0].is_enabled) : 0;
        await q('UPDATE tenant_module_flags SET is_entitled=?, is_enabled=?, row_version=row_version+1, updated_by=?, updated_at=? WHERE id=?', [entitled ? 1 : 0, nextEnabled, req.user.id, now, rows[0].id]);
      } else {
        await q('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [`${targetTenantId}:${key}`, targetTenantId, null, key, entitled ? 1 : 0, 0, mod.defaultMode || null, 1, req.user.id, now]);
      }
      if (!entitled) {
        await q('UPDATE tenant_module_flags SET is_entitled=0, is_enabled=0, row_version=row_version+1, updated_by=?, updated_at=? WHERE tenant_id=? AND company_id IS NOT NULL AND module_key=?', [req.user.id, now, targetTenantId, key]);
      }
    }
    invalidateFlagsCache(targetTenantId);
    const afterState = await loadMergedModuleFlags(q, targetTenantId, req.user.company_id);
    await q('INSERT INTO module_flag_audit(id,tenant_id,company_id,actor_person_id,actor_name,actor_role,ip_address,before_json,after_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [randomUUID(), targetTenantId, null, req.user.id, req.user.display_name, (req.user.roles || [req.user.role]).join(','), String(req.ip || '').slice(0, 80), JSON.stringify(before), JSON.stringify(summarizeSnapshot(afterState)), `Entitlement update: ${reason}`, now]);
  });
  invalidateFlagsCache(targetTenantId);
  return loadMergedModuleFlags(db.query, targetTenantId, req.user.company_id);
}
