import { ChevronDown, ChevronRight, Lock } from 'lucide-react';
import { useState } from 'react';
import type { ModuleCatalogItem, ModuleCategoryMeta } from '../../../../shared/modules/moduleCatalog';
import { ModuleCard } from './ModuleCard';
import type { DraftFlagState, ModuleFlagRecord, PayrollModeCode } from './types';

interface Props {
  category: ModuleCategoryMeta;
  items: ModuleCatalogItem[];
  flagsByKey: Record<string, ModuleFlagRecord>;
  draft: Record<string, DraftFlagState>;
  canEdit: boolean;
  onToggle: (moduleKey: string) => void;
  onPayrollMode: (modeCode: PayrollModeCode) => void;
}

export function ModuleCategorySection({
  category,
  items,
  flagsByKey,
  draft,
  canEdit,
  onToggle,
  onPayrollMode,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);

  if (items.length === 0) return null;

  const activeCount = items.filter(it => {
    if (it.isCoreLocked) return true;
    const f = flagsByKey[it.key];
    const d = draft[it.key];
    if (!f?.isEntitled || it.implementationStatus === 'PLANNED') return false;
    if (it.key === 'MOD_PAYROLL') return d?.enabled && d?.modeCode !== 'NONE';
    return Boolean(d?.enabled);
  }).length;

  return (
    <section className="mod-category-section" aria-label={category.title}>
      <button
        type="button"
        className="mod-category-head"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(c => !c)}
      >
        <div className="mod-category-title-wrap">
          {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          <div>
            <h3>
              {category.title}
              {category.lockedBadge && (
                <span className="mod-lock-tag" style={{ marginLeft: 8 }}>
                  <Lock size={11} /> {category.lockedBadge}
                </span>
              )}
            </h3>
            <small className="muted">{category.subtitle}</small>
          </div>
        </div>
        <span className="mod-category-count mono">
          {activeCount} / {items.length} active
        </span>
      </button>

      {!collapsed && (
        <div className="mod-cards-grid">
          {items.map(item => {
            const flag = flagsByKey[item.key];
            const d = draft[item.key] || {
              enabled: flag?.isEnabled ?? true,
              modeCode: flag?.modeCode ?? null,
              effectiveFrom: flag?.effectiveFrom ?? null,
            };
            if (!flag) return null;
            return (
              <ModuleCard
                key={item.key}
                item={item}
                flag={flag}
                draft={d}
                allDraft={draft}
                canEdit={canEdit}
                onToggle={onToggle}
                onPayrollMode={onPayrollMode}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
