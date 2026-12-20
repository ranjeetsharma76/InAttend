import { Check, Lock, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { Dialog } from '../../../components/ui';
import type { CustomFieldDataType, CustomFieldDef } from './types';

const TYPES: { value: CustomFieldDataType; label: string }[] = [
  { value: 'TEXT', label: 'Text' },
  { value: 'NUMBER', label: 'Number' },
  { value: 'DATE', label: 'Date (DD MMM YYYY)' },
  { value: 'BOOLEAN', label: 'Yes / No (Boolean)' },
  { value: 'SELECT', label: 'Dropdown Options (Select)' },
];

export function CustomFieldEditorModal({
  field,
  onClose,
  onSaved,
}: {
  field: CustomFieldDef | null;
  onClose: () => void;
  onSaved: (saved: CustomFieldDef) => void;
}) {
  const [label, setLabel] = useState('');
  const [dataType, setDataType] = useState<CustomFieldDataType>('TEXT');
  const [optionsText, setOptionsText] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [isRequired, setIsRequired] = useState(false);
  const [showInHeatmapFilter, setShowInHeatmapFilter] = useState(false);
  const [showInManagerWorkspace, setShowInManagerWorkspace] = useState(false);
  const [isSensitiveMasked, setIsSensitiveMasked] = useState(false);
  const [includeInExport, setIncludeInExport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!field) return;
    setLabel(field.label);
    setDataType(field.dataType);
    setOptionsText((field.selectOptions || []).join(', '));
    setIsEnabled(field.isEnabled);
    setIsRequired(field.isRequired);
    setShowInHeatmapFilter(field.showInHeatmapFilter);
    setShowInManagerWorkspace(field.showInManagerWorkspace);
    setIsSensitiveMasked(field.isSensitiveMasked);
    setIncludeInExport(field.includeInExport);
    setErr('');
  }, [field]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!field || busy) return;
    setErr('');
    setBusy(true);
    try {
      const selectOptions = optionsText
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean);
      const saved = await api<CustomFieldDef>(`/custom-fields/${field.slotKey}`, {
        method: 'PUT',
        body: JSON.stringify({
          label: label.trim(),
          dataType,
          selectOptions,
          isEnabled,
          isRequired,
          showInHeatmapFilter,
          showInManagerWorkspace,
          isSensitiveMasked,
          includeInExport,
          rowVersion: field.rowVersion,
        }),
      });
      notifyToast(`Saved ${saved.label} (${saved.slotKey}).`, 'ok');
      onSaved(saved);
    } catch (ex) {
      setErr((ex as Error).message || 'Failed to update custom field.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={Boolean(field)}
      onClose={onClose}
      title={field ? `Configure ${field.slotKey.toUpperCase()}` : 'Configure Custom Field'}
      sub="Map custom employee attributes across Employee 360°, CSV Importer, Heatmap filters, and exports."
      footer={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="cf-editor-form" className="button primary" disabled={busy}>
            <Check size={14} />
            {busy ? 'Saving…' : 'Save Field'}
          </button>
        </>
      }
    >
      <form id="cf-editor-form" onSubmit={save} style={{ display: 'grid', gap: 12 }}>
        <div className="sub-grid-2">
          <label>
            Field label
            <input
              required
              maxLength={120}
              value={label}
              onChange={e => setLabel(e.target.value)}
              placeholder="e.g. Band Grade, Medical Insurance Tier"
            />
          </label>
          <label>
            Data type
            <select value={dataType} onChange={e => setDataType(e.target.value as CustomFieldDataType)}>
              {TYPES.map(t => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {dataType === 'SELECT' && (
          <label>
            Dropdown options (comma or newline separated)
            <textarea
              rows={2}
              value={optionsText}
              onChange={e => setOptionsText(e.target.value)}
              placeholder="e.g. L1, L2, L3, Principal"
            />
          </label>
        )}

        <div style={{ display: 'grid', gap: 8, padding: 12, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input type="checkbox" checked={isEnabled} onChange={e => setIsEnabled(e.target.checked)} style={{ width: 'auto' }} />
            <span><strong>Enable slot</strong> — show in Employee 360° &amp; CSV Column Mapper</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input type="checkbox" checked={isRequired} onChange={e => setIsRequired(e.target.checked)} style={{ width: 'auto' }} />
            <span>Required when saving Employee Custom Fields</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input type="checkbox" checked={showInHeatmapFilter} onChange={e => setShowInHeatmapFilter(e.target.checked)} style={{ width: 'auto' }} />
            <span>Expose as filter chip on Extended Team Attendance Heatmap</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input type="checkbox" checked={showInManagerWorkspace} onChange={e => setShowInManagerWorkspace(e.target.checked)} style={{ width: 'auto' }} />
            <span>
              <strong>Visible in Manager Workspace</strong> (off by default — stripped from manager API payloads when unchecked)
            </span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input type="checkbox" checked={isSensitiveMasked} onChange={e => setIsSensitiveMasked(e.target.checked)} style={{ width: 'auto' }} />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Lock size={12} /> <strong>Mask Sensitive Value (PII)</strong> — requires audited Reveal click in Employee 360°
            </span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0, cursor: 'pointer' }}>
            <input type="checkbox" checked={includeInExport} onChange={e => setIncludeInExport(e.target.checked)} style={{ width: 'auto' }} />
            <span>Include column in CSV exports (masked values remain masked)</span>
          </label>
        </div>

        {isSensitiveMasked && !showInManagerWorkspace && (
          <div className="alert" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldAlert size={15} />
            <span>Managers will not see this field, and HR Reveal clicks are recorded in the Security Audit Trail.</span>
          </div>
        )}

        {err && <div className="alert error" role="alert" style={{ margin: 0 }}>{err}</div>}
      </form>
    </Dialog>
  );
}
