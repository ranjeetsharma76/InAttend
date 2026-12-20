import { Check, Eye, Lock, Pencil, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../../api';
import { notifyToast } from '../../../components/Toast';
import { Pill } from '../../../components/ui';
import type { EmployeeCustomFieldValue } from './types';

export function EmployeeCustomFieldsCard({
  employeeId,
  rowVersion,
  customFields,
  isManagerWorkspace,
  canEdit,
  onUpdated,
}: {
  employeeId: string;
  rowVersion?: number;
  customFields: EmployeeCustomFieldValue[];
  isManagerWorkspace: boolean;
  canEdit: boolean;
  onUpdated: () => Promise<void> | void;
}) {
  const [revealed, setRevealed] = useState<Record<string, string | null>>({});
  const [revealingSlot, setRevealingSlot] = useState<string>('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    setRevealed({});
    setEditing(false);
    setErr('');
  }, [employeeId]);

  if (!customFields.length) return null;

  async function handleReveal(slotKey: string) {
    setRevealingSlot(slotKey);
    try {
      const res = await api<{ slotKey: string; value: string | null }>(
        `/employees/${employeeId}/custom-fields/reveal`,
        { method: 'POST', body: JSON.stringify({ slotKey, reason: 'Employee 360 inspection' }) }
      );
      setRevealed(prev => ({ ...prev, [slotKey]: res.value ?? '' }));
      notifyToast('Revealed masked attribute (recorded in audit log).', 'info');
    } catch (e) {
      notifyToast((e as Error).message, 'bad');
    } finally {
      setRevealingSlot('');
    }
  }

  function startEdit() {
    const next: Record<string, string> = {};
    for (const cf of customFields) {
      if (cf.isSensitiveMasked && cf.hasValue && revealed[cf.slotKey] === undefined) {
        next[cf.slotKey] = '';
      } else {
        next[cf.slotKey] = (revealed[cf.slotKey] ?? cf.value ?? '') || '';
      }
    }
    setDraft(next);
    setErr('');
    setEditing(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      const values: Record<string, string | null> = {};
      for (const cf of customFields) {
        const val = draft[cf.slotKey] ?? '';
        if (cf.isSensitiveMasked && cf.hasValue && !val && revealed[cf.slotKey] === undefined) continue;
        values[cf.slotKey] = val === '' ? null : val;
      }
      await api(`/employees/${employeeId}/custom-fields`, {
        method: 'PATCH',
        body: JSON.stringify({ rowVersion, values }),
      });
      setEditing(false);
      notifyToast('Custom fields updated.', 'ok');
      await onUpdated();
    } catch (ex) {
      setErr((ex as Error).message || 'Failed to save custom fields.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="e360-card" aria-label="Organization custom fields">
      <div className="e360-card-head">
        <div>
          <h4><SlidersHorizontal size={13} /> Organization Custom Attributes</h4>
          <p className="muted">
            {isManagerWorkspace ? 'Manager-approved custom fields' : '10-slot organization schema · Masked fields require audited reveal'}
          </p>
        </div>
        {canEdit && !isManagerWorkspace && !editing && (
          <button type="button" className="e360-pencil-btn" onClick={startEdit}>
            <Pencil size={12} /> <span>Edit</span>
          </button>
        )}
      </div>

      {editing ? (
        <form className="e360-inline-form" onSubmit={save}>
          <div className="e360-inline-fields">
            {customFields.map(cf => (
              <label key={cf.slotKey}>
                <span>
                  {cf.label}{cf.isRequired ? ' *' : ''}
                  {cf.isSensitiveMasked ? ' (Masked)' : ''}
                </span>
                {cf.dataType === 'SELECT' ? (
                  <select value={draft[cf.slotKey] ?? ''} onChange={e => setDraft(p => ({ ...p, [cf.slotKey]: e.target.value }))}>
                    <option value="">Not set</option>
                    {cf.selectOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                ) : cf.dataType === 'BOOLEAN' ? (
                  <select value={draft[cf.slotKey] ?? ''} onChange={e => setDraft(p => ({ ...p, [cf.slotKey]: e.target.value }))}>
                    <option value="">Not set</option>
                    <option value="true">Yes (true)</option>
                    <option value="false">No (false)</option>
                  </select>
                ) : (
                  <input
                    type={cf.dataType === 'DATE' ? 'date' : cf.dataType === 'NUMBER' ? 'number' : 'text'}
                    value={draft[cf.slotKey] ?? ''}
                    placeholder={cf.isSensitiveMasked && cf.hasValue ? 'Leave blank to keep masked value' : undefined}
                    onChange={e => setDraft(p => ({ ...p, [cf.slotKey]: e.target.value }))}
                  />
                )}
              </label>
            ))}
          </div>
          {err && <div className="alert error" role="alert" style={{ margin: 0 }}>{err}</div>}
          <div className="e360-inline-actions">
            <button type="button" className="button sm" disabled={busy} onClick={() => setEditing(false)}>
              <X size={12} /> Cancel
            </button>
            <button type="submit" className="button sm primary" disabled={busy}>
              <Check size={12} /> {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      ) : (
        <dl className="kv" style={{ margin: 0 }}>
          {customFields.map(cf => {
            const isRevealed = revealed[cf.slotKey] !== undefined;
            const displayVal = isRevealed ? revealed[cf.slotKey] : cf.value;
            return (
              <div key={cf.slotKey} style={{ display: 'contents' }}>
                <dt style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>{cf.label}</span>
                  {cf.isSensitiveMasked && <Lock size={11} className="muted" />}
                </dt>
                <dd style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="mono tabular-nums">{displayVal || '—'}</span>
                  {cf.isSensitiveMasked && cf.hasValue && !isRevealed && !isManagerWorkspace && (
                    <button
                      type="button"
                      className="button sm"
                      disabled={revealingSlot === cf.slotKey}
                      onClick={() => void handleReveal(cf.slotKey)}
                    >
                      <Eye size={11} /> {revealingSlot === cf.slotKey ? 'Revealing…' : 'Reveal'}
                    </button>
                  )}
                  {isRevealed && <Pill tone="warn">Revealed</Pill>}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
