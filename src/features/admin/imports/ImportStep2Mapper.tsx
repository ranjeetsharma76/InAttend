import { ArrowLeft, ArrowRight, BookmarkPlus, FolderOpen, Plus } from 'lucide-react';
import { useState } from 'react';
import { DATASET_META } from '../../../../shared/imports/canonicalTemplates';
import { Panel } from '../../../components/ui';
import type { CustomFieldDef } from '../customFields/types';
import type { ColumnMapping, DatasetType, MappingProfile } from './types';

export function ImportStep2Mapper({
  datasetType,
  headers,
  sampleRows,
  mapping,
  customFields,
  profiles,
  onChangeMapping,
  onApplyProfile,
  onSaveProfile,
  onOpenConfigureCf,
  onBack,
  onRunPreview,
  busy,
}: {
  datasetType: DatasetType;
  headers: string[];
  sampleRows: Record<string, string>[];
  mapping: ColumnMapping;
  customFields: CustomFieldDef[];
  profiles: MappingProfile[];
  onChangeMapping: (next: ColumnMapping) => void;
  onApplyProfile: (profileId: string) => void;
  onSaveProfile: (name: string) => Promise<void>;
  onOpenConfigureCf: () => void;
  onBack: () => void;
  onRunPreview: () => void;
  busy: boolean;
}) {
  const [profileName, setProfileName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const coreFields = DATASET_META[datasetType].fields;
  const enabledCfs = customFields.filter(c => c.isEnabled);

  function setColTarget(header: string, target: string) {
    const cur = mapping[header] || { target: 'IGNORE' };
    const nextEntry = target === 'rel:MATRIX'
      ? { target, isMultiValue: true, delimiter: cur.delimiter || ';' }
      : { target };
    onChangeMapping({ ...mapping, [header]: nextEntry });
  }

  function setDelimiter(header: string, delimiter: string) {
    const cur = mapping[header] || { target: 'rel:MATRIX' };
    onChangeMapping({ ...mapping, [header]: { ...cur, isMultiValue: true, delimiter } });
  }

  async function handleSave() {
    if (!profileName.trim() || savingProfile) return;
    setSavingProfile(true);
    try {
      await onSaveProfile(profileName.trim());
      setProfileName('');
    } finally {
      setSavingProfile(false);
    }
  }

  return (
    <Panel
      title="Step 2 · Visual Column Mapper & Mapping Profiles"
      sub="Map uploaded CSV columns against canonical targets, relationships, watermarks, or custom fields."
      actions={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {datasetType === 'EMPLOYEES' && (
            <button type="button" className="button sm" onClick={onOpenConfigureCf}>
              <Plus size={13} /> Configure Custom Field
            </button>
          )}
        </div>
      }
    >
      <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', padding: 10, borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <FolderOpen size={14} className="muted" />
            <select
              aria-label="Load saved or built-in mapping profile"
              defaultValue=""
              onChange={e => {
                if (e.target.value) onApplyProfile(e.target.value);
                e.target.value = '';
              }}
              style={{ width: 'auto', minWidth: 230 }}
            >
              <option value="">Load Saved / Built-in Profile…</option>
              {profiles.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.isSystemTemplate ? 'Built-in' : 'Saved'})
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              value={profileName}
              onChange={e => setProfileName(e.target.value)}
              placeholder="New profile name…"
              style={{ width: 190 }}
            />
            <button type="button" className="button sm" disabled={savingProfile || profileName.trim().length < 2} onClick={() => void handleSave()}>
              <BookmarkPlus size={13} /> {savingProfile ? 'Saving…' : 'Save Profile'}
            </button>
          </div>
        </div>

        <div className="table-scroll" style={{ maxHeight: 400, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8 }}>
          <table>
            <thead>
              <tr>
                <th>CSV Source Header</th>
                <th>Sample Values (First 3 Rows)</th>
                <th>Target Field Mapping</th>
                <th>Delimiter</th>
              </tr>
            </thead>
            <tbody>
              {headers.map(hdr => {
                const entry = mapping[hdr] || { target: 'IGNORE' };
                const samples = sampleRows.slice(0, 3).map(r => r[hdr]).filter(Boolean);
                return (
                  <tr key={hdr}>
                    <td><strong className="mono">{hdr}</strong></td>
                    <td style={{ whiteSpace: 'normal', maxWidth: 280 }}>
                      {samples.length ? samples.join(' | ') : <span className="muted">—</span>}
                    </td>
                    <td>
                      <select aria-label={`Map ${hdr}`} value={entry.target} onChange={e => setColTarget(hdr, e.target.value)}>
                        <option value="IGNORE">Ignore column</option>
                        <optgroup label="Core Canonical Fields">
                          {coreFields.map(f => (
                            <option key={f.key} value={f.key}>{f.label}{f.required ? ' *' : ''}</option>
                          ))}
                        </optgroup>
                        {datasetType === 'EMPLOYEES' && (
                          <>
                            <optgroup label="Reporting Relationships">
                              <option value="rel:PRIMARY">Primary Manager Email (PRIMARY)</option>
                              <option value="rel:LOCAL_SITE">Local Site Manager Email</option>
                              <option value="rel:PR_ESCALATION">PR / Escalation Manager Email</option>
                              <option value="rel:MATRIX">Matrix Manager Emails (Multi-Value)</option>
                            </optgroup>
                            <optgroup label="Delta Sync Watermarks">
                              <option value="wm:LastModifiedDate">Watermark: LastModifiedDate</option>
                              <option value="wm:LastModifiedDatePR">Watermark: LastModifiedDatePR</option>
                              <option value="wm:LastModifiedDateMatrix">Watermark: LastModifiedDateMatrix</option>
                            </optgroup>
                            {enabledCfs.length > 0 && (
                              <optgroup label="Enabled Custom Fields">
                                {enabledCfs.map(cf => (
                                  <option key={cf.slotKey} value={`cf:${cf.slotKey}`}>{cf.label} ({cf.slotKey})</option>
                                ))}
                              </optgroup>
                            )}
                          </>
                        )}
                      </select>
                    </td>
                    <td>
                      {entry.target === 'rel:MATRIX' ? (
                        <input
                          value={entry.delimiter || ';'}
                          onChange={e => setDelimiter(hdr, e.target.value)}
                          style={{ width: 70, minWidth: 70 }}
                          aria-label={`Delimiter for ${hdr}`}
                        />
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <button type="button" className="button" onClick={onBack}>
            <ArrowLeft size={14} /> Back to Setup
          </button>
          <button type="button" className="button primary" disabled={busy} onClick={onRunPreview}>
            {busy ? 'Running Dry-Run…' : 'Run Dry-Run Preview'} <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </Panel>
  );
}
