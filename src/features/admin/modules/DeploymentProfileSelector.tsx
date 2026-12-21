import { AlertTriangle, Building2, Check, Layers } from 'lucide-react';
import { Panel } from '../../../components/ui';
import type { DeploymentProfileMeta } from '../../../../shared/modules/moduleCatalog';

interface Props {
  profiles: DeploymentProfileMeta[];
  activeProfileId: string | null;
  canEdit: boolean;
  scope: 'tenant' | 'company';
  companyId: string;
  companies: { id: string; name: string }[];
  skippedNotice: string[];
  onScopeChange: (scope: 'tenant' | 'company', companyId?: string) => void;
  onSelectProfile: (profileId: string) => void;
}

export function DeploymentProfileSelector({
  profiles,
  activeProfileId,
  canEdit,
  scope,
  companyId,
  companies,
  skippedNotice,
  onScopeChange,
  onSelectProfile,
}: Props) {
  const activeScopeLabel =
    scope === 'tenant'
      ? 'Tenant Default (All Entities)'
      : `Entity: ${companies.find(c => c.id === companyId)?.name || 'Selected company'}`;

  return (
    <Panel
      title="Deployment Profile & Scope"
      sub={`Active scope: ${activeScopeLabel}${activeProfileId ? '' : ' · Custom module mix'}`}
      actions={
        companies.length > 1 ? (
          <div className="mod-scope-bar">
            <Building2 size={14} />
            <select
              aria-label="Configuration scope"
              value={scope === 'tenant' ? 'tenant' : companyId}
              onChange={e => {
                const v = e.target.value;
                if (v === 'tenant') onScopeChange('tenant');
                else onScopeChange('company', v);
              }}
            >
              <option value="tenant">Tenant Default (All Entities)</option>
              {companies.map(c => (
                <option key={c.id} value={c.id}>
                  Override: {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : undefined
      }
    >
      <div className="panel-body stack" style={{ gap: 12 }}>
        <div className="mod-presets-grid" role="radiogroup" aria-label="Deployment profiles">
          {profiles.map(profile => {
            const active = activeProfileId === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={!canEdit}
                className={`mod-preset-card ${active ? 'is-selected' : ''}`}
                onClick={() => onSelectProfile(profile.id)}
              >
                <div className="mod-preset-head">
                  <span className="mod-preset-title">
                    <Layers size={14} />
                    <strong>{profile.title}</strong>
                  </span>
                  {active && (
                    <span className="mod-preset-active-badge">
                      <span className="mod-preset-check" aria-hidden="true">
                        <Check size={11} />
                      </span>
                      In use
                    </span>
                  )}
                </div>
                <p className="mod-preset-desc">{profile.summary}</p>
              </button>
            );
          })}
        </div>

        {skippedNotice.length > 0 && (
          <div className="info-strip warn" role="status" style={{ margin: 0 }}>
            <AlertTriangle size={15} />
            <span>
              Skipped unentitled add-on(s) while applying preset: <strong>{skippedNotice.join(', ')}</strong>.
            </span>
          </div>
        )}
      </div>
    </Panel>
  );
}
