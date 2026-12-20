import { Lock, Sparkles } from 'lucide-react';
import { Pill } from '../../../components/ui';
import { fullDate } from '../../../lib/time';
import type { ModuleCatalogItem } from '../../../../shared/modules/moduleCatalog';
import type { DraftFlagState, ModuleFlagRecord, PayrollModeCode } from './types';

interface Props {
  item: ModuleCatalogItem;
  flag: ModuleFlagRecord;
  draft: DraftFlagState;
  allDraft: Record<string, DraftFlagState>;
  canEdit: boolean;
  onToggle: (moduleKey: string) => void;
  onPayrollMode: (modeCode: PayrollModeCode) => void;
}

export function ModuleCard({
  item,
  flag,
  draft,
  allDraft,
  canEdit,
  onToggle,
  onPayrollMode,
}: Props) {
  const isPlanned = item.implementationStatus === 'PLANNED';
  const isLockedAddon = !flag.isEntitled && !item.isCoreLocked && !isPlanned;
  const isEffectiveOn =
    item.isCoreLocked ||
    (flag.isEntitled &&
      !isPlanned &&
      draft.enabled &&
      (item.key !== 'MOD_PAYROLL' || draft.modeCode !== 'NONE'));

  const wasEffectiveOn =
    item.isCoreLocked ||
    (flag.isEntitled &&
      !isPlanned &&
      flag.isEnabled &&
      (item.key !== 'MOD_PAYROLL' || flag.modeCode !== 'NONE'));

  const modeChanged =
    item.key === 'MOD_PAYROLL' && (draft.modeCode || 'NONE') !== (flag.modeCode || 'NONE');
  const isDirty = isEffectiveOn !== wasEffectiveOn || modeChanged;

  const hrisActive = Boolean(allDraft.INT_HRIS_SYNC?.enabled);
  const softNotes: string[] = [];
  if (item.syncNoteWhen && hrisActive) softNotes.push(item.syncNoteWhen.note);
  if (item.softLinkNotes) {
    for (const sl of item.softLinkNotes) {
      const target = allDraft[sl.key];
      const targetOn =
        target?.enabled && (sl.key !== 'MOD_PAYROLL' || target.modeCode !== 'NONE');
      if (!targetOn) softNotes.push(sl.whenOff);
    }
  }

  return (
    <div
      className={`mod-card ${isEffectiveOn ? 'is-on' : 'is-off'} ${
        item.isCoreLocked ? 'is-core' : ''
      } ${isLockedAddon || isPlanned ? 'is-locked-addon' : ''} ${isDirty ? 'is-dirty' : ''}`}
    >
      <div className="mod-card-top">
        <div className="mod-card-main">
          <div className="mod-card-title-row">
            <strong>{item.title}</strong>
            {item.isCoreLocked && (
              <span className="mod-lock-tag">
                <Lock size={11} /> Locked
              </span>
            )}
            {isLockedAddon && (
              <span className="mod-addon-tag">
                <Sparkles size={11} /> Available Add-on
              </span>
            )}
            {isPlanned && <span className="mod-planned-tag">Planned</span>}
            {isDirty && (
              <Pill tone="warn">{isEffectiveOn ? 'Pending ON' : 'Pending OFF'}</Pill>
            )}
          </div>
          <p className="mod-card-desc">{item.description}</p>
        </div>

        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={isEffectiveOn}
          aria-label={item.title}
          disabled={!canEdit || item.isCoreLocked || isLockedAddon || isPlanned}
          onClick={() => onToggle(item.key)}
        />
      </div>

      {item.subModes && item.key === 'MOD_PAYROLL' && (
        <div className="mod-submodes" role="radiogroup" aria-label="Payroll engine mode">
          {item.subModes.map(sm => {
            const active = (draft.modeCode || 'NONE') === sm.code;
            return (
              <button
                key={sm.code}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!canEdit || isLockedAddon}
                className={`mod-submode-btn ${active ? 'is-selected' : ''}`}
                onClick={() => onPayrollMode(sm.code as PayrollModeCode)}
                title={sm.summary}
              >
                {sm.label}
              </button>
            );
          })}
        </div>
      )}

      {(softNotes.length > 0 || flag.effectiveFrom) && (
        <div className="mod-card-notes">
          {softNotes.map((n, i) => (
            <small key={i} className="mod-soft-note">
              {n}
            </small>
          ))}
          {flag.effectiveFrom && (
            <small className="mod-cutover-note mono">
              Cutover effective: {fullDate(flag.effectiveFrom)}
            </small>
          )}
        </div>
      )}
    </div>
  );
}
