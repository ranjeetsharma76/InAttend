import { ShieldCheck } from 'lucide-react';
import { Panel } from '../../../components/ui';
import { fullDate, time } from '../../../lib/time';
import type { ModuleAuditEntry } from './types';

interface Props {
  setupMode: 'simple' | 'advanced';
  canEdit: boolean;
  history: ModuleAuditEntry[];
  onChangeSetupMode: (mode: 'simple' | 'advanced') => void;
}

export function SetupHistoryPanel({
  setupMode,
  canEdit,
  history,
  onChangeSetupMode,
}: Props) {
  return (
    <div className="stack">
      <Panel
        title="Organization setup mode"
        sub="Controls whether advanced accounting and team dimensions appear across HR & Organization forms."
      >
        <div className="panel-body stack" style={{ gap: 12 }}>
          <div className="mode" role="radiogroup" aria-label="Setup mode">
            {(['simple', 'advanced'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={setupMode === mode}
                aria-pressed={setupMode === mode}
                disabled={!canEdit}
                onClick={() => onChangeSetupMode(mode)}
              >
                {mode === 'simple' ? 'Simple' : 'Advanced'}
              </button>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
            {setupMode === 'simple'
              ? 'Simple mode shows Sites, Departments, and Designations while hiding Cost Centres, Employment Types, and Teams for cleaner day-to-day entry.'
              : 'Advanced mode exposes all organization dimensions (Cost Centres, Employment Types, and Teams) across onboarding, transfers, and payroll exports.'}
          </p>
          <div className="info-strip" style={{ margin: 0 }}>
            <ShieldCheck size={15} />
            <span>
              All entitlement, profile, and module flag changes are recorded immutably with actor identity, role, IP, diff, and audit note.
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        title="Configuration change history"
        sub="Recent module, deployment profile, and entitlement governance entries."
      >
        {history.length === 0 ? (
          <div className="panel-body muted">
            No module governance changes recorded yet.
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Administrator</th>
                  <th>Scope</th>
                  <th>Diff</th>
                  <th>Audit note</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={h.id || i}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {h.at ? `${fullDate(h.at.slice(0, 10))} · ${time(h.at)}` : '—'}
                    </td>
                    <td>
                      <strong>{h.by}</strong>
                      {h.actorRole && <small className="muted">{h.actorRole}</small>}
                    </td>
                    <td className="mono">{h.scope === 'company' ? 'Company override' : 'Tenant default'}</td>
                    <td style={{ whiteSpace: 'normal', maxWidth: 360 }}>
                      {h.changes.map(c => `${c.feature}: ${String(c.from)} → ${String(c.to)}`).join('; ') || 'Preset aligned'}
                    </td>
                    <td style={{ whiteSpace: 'normal' }}>{h.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
