import { RefreshCw, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../api';
import { ErrorBoundary } from '../../../components/ErrorBoundary';
import { notifyToast } from '../../../components/Toast';
import { ErrorState, Loading, PageHeader, Panel, useData } from '../../../components/ui';
import { useApp } from '../../../lib/context';
import { DeploymentProfileSelector } from './DeploymentProfileSelector';
import { ModuleCategorySection } from './ModuleCategorySection';
import { ModuleSaveBar } from './ModuleSaveBar';
import { ModulesKpiRow } from './ModulesKpiRow';
import { PreDisableModal } from './PreDisableModal';
import { SetupHistoryPanel } from './SetupHistoryPanel';
import { SetupDraft } from '../../onboarding/SetupDraft';
import type {
  AdminModulesPayload,
  DraftFlagState,
  ModuleCategoryId,
  PayrollModeCode,
  ValidationImpactResult,
} from './types';

function buildDraftMap(data: AdminModulesPayload): Record<string, DraftFlagState> {
  const map: Record<string, DraftFlagState> = {};
  for (const f of data.flags) {
    map[f.moduleKey] = {
      enabled: Boolean(f.isEnabled),
      modeCode: f.modeCode,
      effectiveFrom: f.effectiveFrom,
    };
  }
  return map;
}

function ModulesConsole() {
  const { can, reloadIdentity } = useApp();
  const canEdit = can('company.configure');
  const [scope, setScope] = useState<'tenant' | 'company'>('tenant');
  const [targetCompanyId, setTargetCompanyId] = useState('');

  const data = useData(
    () =>
      api<AdminModulesPayload>(
        `/admin/modules?scope=${scope}${scope === 'company' && targetCompanyId ? `&companyId=${encodeURIComponent(targetCompanyId)}` : ''}`
      ),
    [scope, targetCompanyId]
  );

  const [draft, setDraft] = useState<Record<string, DraftFlagState>>({});
  const [setupMode, setSetupMode] = useState<'simple' | 'advanced'>('simple');
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [skippedNotice, setSkippedNotice] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusTab, setStatusTab] = useState<'all' | 'enabled' | 'disabled' | 'addons'>('all');
  const [categoryFilter, setCategoryFilter] = useState<ModuleCategoryId | 'ALL'>('ALL');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflictError, setConflictError] = useState(false);
  const [err, setErr] = useState('');
  const [impactModal, setImpactModal] = useState<{ open: boolean; impact: ValidationImpactResult | null }>({
    open: false,
    impact: null,
  });
  const [effectiveDates, setEffectiveDates] = useState<Record<string, string>>({});
  const [ackWarnings, setAckWarnings] = useState(false);
  const idempotencyKeyRef = useRef('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchInput.trim().toLowerCase()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!data.data) return;
    setDraft(buildDraftMap(data.data));
    setSetupMode(data.data.setupMode);
    setSelectedProfileId(null);
    setSkippedNotice([]);
    setConflictError(false);
    setErr('');
    idempotencyKeyRef.current = '';
  }, [data.data]);

  const flagsByKey = useMemo(
    () => Object.fromEntries((data.data?.flags || []).map(f => [f.moduleKey, f])),
    [data.data]
  );

  const dirtyChanges = useMemo(() => {
    const out: Record<string, { enabled: boolean; modeCode?: PayrollModeCode | null; effectiveFrom?: string | null }> = {};
    for (const f of data.data?.flags || []) {
      const d = draft[f.moduleKey];
      if (!d) continue;
      const changed =
        Boolean(d.enabled) !== Boolean(f.isEnabled) ||
        (f.moduleKey === 'MOD_PAYROLL' && (d.modeCode || 'NONE') !== (f.modeCode || 'NONE'));
      if (changed) {
        out[f.moduleKey] = {
          enabled: d.enabled,
          ...(f.moduleKey === 'MOD_PAYROLL' ? { modeCode: d.modeCode } : {}),
          ...(effectiveDates[f.moduleKey] ? { effectiveFrom: effectiveDates[f.moduleKey] } : {}),
        };
      }
    }
    return out;
  }, [data.data, draft, effectiveDates]);

  const dirtyCount = Object.keys(dirtyChanges).length;
  const setupModeDirty = Boolean(data.data && setupMode !== data.data.setupMode);

  const activeProfile = useMemo(() => {
    if (!data.data) return null;
    if (selectedProfileId) return data.data.profiles.find(p => p.id === selectedProfileId) || null;
    for (const prof of data.data.profiles) {
      const enableSet = new Set(prof.enable);
      const matches = data.data.catalog.every(mod => {
        if (mod.isCoreLocked || mod.key === 'MOD_ASSETS' || mod.implementationStatus === 'PLANNED') return true;
        const flag = flagsByKey[mod.key];
        if (!flag?.isEntitled) return true;
        const d = draft[mod.key];
        if (!d) return true;
        if (mod.key === 'MOD_PAYROLL') {
          return (d.enabled ? d.modeCode : 'NONE') === prof.payrollModeCode;
        }
        return Boolean(d.enabled) === enableSet.has(mod.key);
      });
      if (matches) return prof;
    }
    return null;
  }, [data.data, draft, flagsByKey, selectedProfileId]);

  const filteredByCategory = useMemo(() => {
    if (!data.data) return [];
    return data.data.categories.map(cat => {
      if (categoryFilter !== 'ALL' && cat.id !== categoryFilter) {
        return { category: cat, items: [] };
      }
      const items = data.data!.catalog.filter(item => {
        if (item.category !== cat.id) return false;
        const flag = flagsByKey[item.key];
        const d = draft[item.key];
        const isActive = item.isCoreLocked || (flag?.isEntitled && item.implementationStatus !== 'PLANNED' && d?.enabled && (item.key !== 'MOD_PAYROLL' || d?.modeCode !== 'NONE'));
        if (statusTab === 'enabled' && !isActive) return false;
        if (statusTab === 'disabled' && (isActive || !flag?.isEntitled || item.implementationStatus === 'PLANNED')) return false;
        if (statusTab === 'addons' && flag?.isEntitled && item.implementationStatus !== 'PLANNED') return false;
        if (debouncedQuery) {
          const hay = `${item.title} ${item.description} ${item.key} ${cat.title}`.toLowerCase();
          if (!hay.includes(debouncedQuery)) return false;
        }
        return true;
      });
      return { category: cat, items };
    });
  }, [data.data, categoryFilter, flagsByKey, draft, statusTab, debouncedQuery]);

  function handleSelectProfile(profileId: string) {
    if (!data.data) return;
    const prof = data.data.profiles.find(p => p.id === profileId);
    if (!prof) return;
    const enableSet = new Set(prof.enable);
    const next = { ...draft };
    const skipped: string[] = [];

    for (const mod of data.data.catalog) {
      if (mod.isCoreLocked || mod.key === 'MOD_ASSETS') continue;
      const flag = flagsByKey[mod.key];
      if (mod.implementationStatus === 'PLANNED' && !flag?.isEntitled) continue;
      const wantOn = enableSet.has(mod.key);
      if (wantOn && !flag?.isEntitled) {
        skipped.push(mod.title);
        continue;
      }
      if (mod.key === 'MOD_PAYROLL') {
        next[mod.key] = { ...next[mod.key], enabled: prof.payrollModeCode !== 'NONE', modeCode: prof.payrollModeCode };
      } else {
        next[mod.key] = { ...next[mod.key], enabled: wantOn };
      }
    }
    idempotencyKeyRef.current = '';
    setDraft(next);
    setSelectedProfileId(profileId);
    setSkippedNotice(skipped);
  }

  function handleToggle(moduleKey: string) {
    const cur = draft[moduleKey];
    if (!cur) return;
    idempotencyKeyRef.current = '';
    setSelectedProfileId(null);
    if (moduleKey === 'MOD_PAYROLL') {
      const nextOn = !cur.enabled || cur.modeCode === 'NONE';
      setDraft({ ...draft, MOD_PAYROLL: { ...cur, enabled: nextOn, modeCode: nextOn ? 'BASIC_NON_STAT' : 'NONE' } });
      return;
    }
    setDraft({ ...draft, [moduleKey]: { ...cur, enabled: !cur.enabled } });
  }

  function handlePayrollMode(modeCode: PayrollModeCode) {
    idempotencyKeyRef.current = '';
    setSelectedProfileId(null);
    setDraft({
      ...draft,
      MOD_PAYROLL: { ...(draft.MOD_PAYROLL || { enabled: false, modeCode: 'NONE', effectiveFrom: null }), enabled: modeCode !== 'NONE', modeCode },
    });
  }

  async function executeSave(ack = false) {
    if (!data.data || busy) return;
    setBusy(true);
    setErr('');
    try {
      if (!idempotencyKeyRef.current) idempotencyKeyRef.current = crypto.randomUUID();
      await api('/admin/modules', {
        method: 'PUT',
        headers: { 'Idempotency-Key': idempotencyKeyRef.current },
        body: JSON.stringify({
          scope,
          companyId: scope === 'company' ? targetCompanyId || data.data.companyId : null,
          profileId: selectedProfileId || null,
          setupMode,
          changes: dirtyChanges,
          rowVersions: data.data.rowVersions,
          acknowledgeWarnings: ack,
          reason: reason.trim(),
        }),
      });
      setImpactModal({ open: false, impact: null });
      setReason('');
      setAckWarnings(false);
      idempotencyKeyRef.current = '';
      notifyToast('Application modules configuration saved.', 'ok');
      await data.reload();
      reloadIdentity();
    } catch (e) {
      const message = (e as Error).message || 'Unable to save module changes.';
      if (message.toLowerCase().includes('conflict') || message.includes('another administrator')) {
        setConflictError(true);
      }
      setErr(message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewAndSave() {
    if (!data.data || !reason.trim() || busy) return;
    setErr('');
    setBusy(true);
    try {
      const impact = await api<ValidationImpactResult>('/admin/modules/validate-changes', {
        method: 'POST',
        body: JSON.stringify({
          scope,
          companyId: scope === 'company' ? targetCompanyId || data.data.companyId : null,
          changes: dirtyChanges,
        }),
      });
      if (!impact.ok || impact.warnings.length > 0 || impact.cutoverRequired.length > 0) {
        const defaults: Record<string, string> = { ...effectiveDates };
        for (const c of impact.cutoverRequired) {
          if (!defaults[c.moduleKey]) defaults[c.moduleKey] = c.defaultEffectiveFrom;
        }
        setEffectiveDates(defaults);
        setAckWarnings(false);
        setImpactModal({ open: true, impact });
        setBusy(false);
        return;
      }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
      return;
    }
    setBusy(false);
    await executeSave(true);
  }

  if (data.loading) return <Loading />;
  if (data.error || !data.data) return <ErrorState error={data.error || 'Failed to load modules'} retry={data.reload} />;

  const activeCompanyName = data.data.companies.find(c => c.id === data.data!.companyId)?.name || 'Current Entity';

  return (
    <div className="stack" style={{ paddingBottom: dirtyCount > 0 || setupModeDirty ? 88 : 12 }}>
      <PageHeader
        title="Application Modules"
        tag="Platform Setup"
        sub="3-layer module governance across Entitlements, Deployment Profiles, and Runtime Toggles with full auditability."
        actions={
          <button type="button" className="button" onClick={() => void data.reload()}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      {canEdit && <SetupDraft />}
      {err && <div className="alert error" role="alert">{err}</div>}

      <ModulesKpiRow
        activeProfile={activeProfile}
        flags={data.data.flags}
        draft={draft}
        setupMode={setupMode}
        scope={scope}
        companyName={activeCompanyName}
        dirtyCount={dirtyCount}
      />

      <DeploymentProfileSelector
        profiles={data.data.profiles}
        activeProfileId={activeProfile?.id || null}
        canEdit={canEdit}
        scope={scope}
        companyId={targetCompanyId || data.data.companyId}
        companies={data.data.companies}
        skippedNotice={skippedNotice}
        onScopeChange={(s, cid) => {
          setScope(s);
          if (cid) setTargetCompanyId(cid);
        }}
        onSelectProfile={handleSelectProfile}
      />

      <Panel
        title="Module Registry"
        sub="Grouped by domain boundary. Period Closing operates independently even when Payroll Engine is OFF."
      >
        <div className="toolbar">
          <div className="search">
            <Search size={14} />
            <input
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search modules by capability or key…"
              aria-label="Search modules"
            />
          </div>
          <div className="seg-filter" role="tablist" aria-label="Filter modules by status">
            {([
              ['all', 'All'],
              ['enabled', 'Enabled'],
              ['disabled', 'Disabled'],
              ['addons', 'Add-ons'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={statusTab === id}
                className={statusTab === id ? 'active' : ''}
                onClick={() => setStatusTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mod-cat-chips" role="group" aria-label="Filter by module category">
          <button
            type="button"
            className={`mod-cat-chip ${categoryFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setCategoryFilter('ALL')}
          >
            All Categories
          </button>
          {data.data.categories.map(cat => (
            <button
              key={cat.id}
              type="button"
              className={`mod-cat-chip ${categoryFilter === cat.id ? 'active' : ''}`}
              onClick={() => setCategoryFilter(cat.id)}
            >
              {cat.title}
            </button>
          ))}
        </div>

        <div className="panel-body stack" style={{ gap: 16 }}>
          {filteredByCategory.every(g => g.items.length === 0) ? (
            <div className="muted" style={{ padding: '14px 4px' }}>
              No modules match the current filter.
            </div>
          ) : (
            filteredByCategory.map(g => (
              <ModuleCategorySection
                key={g.category.id}
                category={g.category}
                items={g.items}
                flagsByKey={flagsByKey}
                draft={draft}
                canEdit={canEdit}
                onToggle={handleToggle}
                onPayrollMode={handlePayrollMode}
              />
            ))
          )}
        </div>
      </Panel>

      <SetupHistoryPanel
        setupMode={setupMode}
        canEdit={canEdit}
        history={data.data.history}
        onChangeSetupMode={m => {
          idempotencyKeyRef.current = '';
          setSetupMode(m);
        }}
      />

      <ModuleSaveBar
        dirtyCount={dirtyCount}
        setupModeDirty={setupModeDirty}
        reason={reason}
        busy={busy}
        conflictError={conflictError}
        onChangeReason={setReason}
        onReset={() => {
          if (!data.data) return;
          setDraft(buildDraftMap(data.data));
          setSetupMode(data.data.setupMode);
          setSelectedProfileId(null);
          setSkippedNotice([]);
          setReason('');
          setErr('');
        }}
        onSave={() => void handleReviewAndSave()}
        onReload={() => void data.reload()}
      />

      <PreDisableModal
        open={impactModal.open}
        impact={impactModal.impact}
        effectiveDates={effectiveDates}
        acknowledgeWarnings={ackWarnings}
        busy={busy}
        onChangeEffectiveDate={(k, d) => setEffectiveDates(cur => ({ ...cur, [k]: d }))}
        onChangeAcknowledge={setAckWarnings}
        onCancel={() => setImpactModal({ open: false, impact: null })}
        onConfirm={() => void executeSave(ackWarnings)}
      />
    </div>
  );
}

export function ModulesPage() {
  return (
    <ErrorBoundary>
      <ModulesConsole />
    </ErrorBoundary>
  );
}
