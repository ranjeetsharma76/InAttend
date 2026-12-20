import { AlertOctagon, AlertTriangle, CalendarCheck2, Save } from 'lucide-react';
import { Dialog } from '../../../components/ui';
import { fullDate } from '../../../lib/time';
import type { ValidationImpactResult } from './types';

interface Props {
  open: boolean;
  impact: ValidationImpactResult | null;
  effectiveDates: Record<string, string>;
  acknowledgeWarnings: boolean;
  busy: boolean;
  onChangeEffectiveDate: (moduleKey: string, date: string) => void;
  onChangeAcknowledge: (ack: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function PreDisableModal({
  open,
  impact,
  effectiveDates,
  acknowledgeWarnings,
  busy,
  onChangeEffectiveDate,
  onChangeAcknowledge,
  onCancel,
  onConfirm,
}: Props) {
  if (!impact) return null;

  const hasBlockers = impact.blockers.length > 0;
  const needsAck = !hasBlockers && impact.warnings.length > 0;
  const missingCutover = impact.cutoverRequired.some(c => !effectiveDates[c.moduleKey]);
  const canConfirm = !hasBlockers && (!needsAck || acknowledgeWarnings) && !missingCutover && !busy;

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={hasBlockers ? 'Action required before disabling module' : 'Confirm module transition'}
      sub="Pre-flight impact and cutover review. Existing operational records are never deleted."
      footer={
        <>
          <button type="button" className="button ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          {!hasBlockers && (
            <button
              type="button"
              className="button primary"
              disabled={!canConfirm}
              onClick={onConfirm}
            >
              <Save size={14} />
              {busy ? 'Applying…' : 'Confirm & Save'}
            </button>
          )}
        </>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        {impact.blockers.map((b, i) => (
          <div key={i} className="alert error" role="alert" style={{ margin: 0 }}>
            <AlertOctagon size={16} />
            <span>{b.message}</span>
          </div>
        ))}

        {impact.warnings.map((w, i) => (
          <div key={i} className="info-strip warn" style={{ margin: 0 }}>
            <AlertTriangle size={15} />
            <span>{w.message}</span>
          </div>
        ))}

        {needsAck && (
          <label className="mod-ack-row">
            <input
              type="checkbox"
              checked={acknowledgeWarnings}
              onChange={e => onChangeAcknowledge(e.target.checked)}
            />
            <span>I understand open queues will pause cleanly while historical records remain archived.</span>
          </label>
        )}

        {impact.cutoverRequired.map(req => {
          const val = effectiveDates[req.moduleKey] || req.defaultEffectiveFrom;
          return (
            <div key={req.moduleKey} className="mod-cutover-box">
              <div className="mod-cutover-head">
                <CalendarCheck2 size={15} />
                <strong>Cutover effective date — {req.title}</strong>
              </div>
              <small className="muted">{req.message}</small>
              <div className="mod-cutover-input">
                <input
                  type="date"
                  value={val}
                  onChange={e => onChangeEffectiveDate(req.moduleKey, e.target.value)}
                  aria-label={`Effective date for ${req.title}`}
                />
                {val && <span className="mono muted">{fullDate(val)}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
