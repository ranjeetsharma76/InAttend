import { RotateCcw, Save } from 'lucide-react';

interface Props {
  dirtyCount: number;
  setupModeDirty: boolean;
  reason: string;
  busy: boolean;
  conflictError: boolean;
  onChangeReason: (val: string) => void;
  onReset: () => void;
  onSave: () => void;
  onReload: () => void;
}

export function ModuleSaveBar({
  dirtyCount,
  setupModeDirty,
  reason,
  busy,
  conflictError,
  onChangeReason,
  onReset,
  onSave,
  onReload,
}: Props) {
  const totalChanges = dirtyCount + (setupModeDirty ? 1 : 0);
  if (totalChanges === 0 && !conflictError) return null;

  return (
    <div className="mod-save-bar" role="region" aria-label="Pending module changes">
      <div className="mod-save-meta">
        <strong>
          {conflictError
            ? 'Configuration updated in another session'
            : `${totalChanges} pending change${totalChanges === 1 ? '' : 's'}`}
        </strong>
        <small className="muted">
          {conflictError
            ? 'Reload the latest configuration before saving your edits.'
            : 'Changes take effect immediately across navigation, dashboards, cron jobs, and API routes.'}
        </small>
      </div>

      {conflictError ? (
        <div className="mod-save-actions">
          <button type="button" className="button primary" onClick={onReload}>
            <RotateCcw size={14} /> Reload latest state
          </button>
        </div>
      ) : (
        <div className="mod-save-actions">
          <input
            type="text"
            className="mod-reason-input"
            value={reason}
            onChange={e => onChangeReason(e.target.value)}
            placeholder="Audit note (e.g. Enable Core Payroll Q1)…"
            aria-label="Audit reason for module changes"
            maxLength={500}
          />
          <button type="button" className="button ghost" disabled={busy} onClick={onReset}>
            <RotateCcw size={14} /> Discard
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy || !reason.trim()}
            onClick={onSave}
          >
            <Save size={14} />
            {busy ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      )}
    </div>
  );
}
