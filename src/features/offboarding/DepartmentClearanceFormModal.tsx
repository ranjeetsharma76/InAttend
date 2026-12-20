import { CheckSquare, ClipboardSignature, FileWarning, KeyRound, Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { notifyToast } from '../../components/Toast';
import { Dialog } from '../../components/ui';
import { dateTime } from '../../lib/time';
import type { KtChecklistItem, OffboardingCase, OffboardingTask } from './types';

const DEFAULT_KT_ITEMS: KtChecklistItem[] = [
  { id: 'proj_deliverables', label: 'Active project deliverables, timelines & status handed over', checked: true },
  { id: 'client_briefing', label: 'Client / stakeholder transition briefing completed', checked: true },
  { id: 'docs_repos', label: 'SOPs, shared drive folders & code repositories transferred', checked: true },
  { id: 'tickets_oncall', label: 'Open support tickets & recurring responsibilities reassigned', checked: false },
];

export function DepartmentClearanceFormModal({
  open,
  mode,
  offboardingCase,
  task,
  defaultSignerName,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: 'kt' | 'waive';
  offboardingCase: OffboardingCase | null;
  task: OffboardingTask | null;
  defaultSignerName: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [checklist, setChecklist] = useState<KtChecklistItem[]>(DEFAULT_KT_ITEMS);
  const [newItemText, setNewItemText] = useState('');
  const [credentialsTransferred, setCredentialsTransferred] = useState(true);
  const [remarks, setRemarks] = useState('');
  const [signerName, setSignerName] = useState(defaultSignerName || 'Reporting Manager');
  const [signedAt, setSignedAt] = useState('');

  const [waiverReason, setWaiverReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open || !task) return;
    setErr('');
    if (mode === 'kt') {
      const existing = task.formData;
      setChecklist(
        existing?.checklist?.length
          ? existing.checklist.map(item => ({ ...item }))
          : DEFAULT_KT_ITEMS.map(item => ({ ...item }))
      );
      setCredentialsTransferred(existing ? Boolean(existing.credentialsTransferred) : true);
      setRemarks(existing?.remarks || '');
      setSignerName(existing?.signerName || defaultSignerName || 'Reporting Manager');
      setSignedAt(existing?.signedAt || new Date().toISOString());
      setNewItemText('');
    } else {
      setWaiverReason(task.waiver_reason || '');
    }
  }, [open, mode, task?.id, defaultSignerName]);

  function toggleItem(id: string) {
    setChecklist(prev => prev.map(item => (item.id === id ? { ...item, checked: !item.checked } : item)));
  }

  function addChecklistItem() {
    const label = newItemText.trim();
    if (!label) return;
    setChecklist(prev => [...prev, { id: `custom_${Date.now()}`, label, checked: true }]);
    setNewItemText('');
  }

  async function submitKt(e: FormEvent) {
    e.preventDefault();
    if (!offboardingCase || !task) return;
    const signer = signerName.trim();
    if (signer.length < 2) {
      setErr('Please enter the signing manager or reviewer name.');
      return;
    }
    const ts = new Date().toISOString();
    setBusy(true);
    setErr('');
    try {
      await api(`/offboarding/${offboardingCase.id}/tasks/${task.id}`, {
        method: 'POST',
        body: JSON.stringify({
          status: 'Cleared',
          formData: {
            checklist,
            credentialsTransferred,
            remarks: remarks.trim() || null,
            signerName: signer,
            signedAt: ts,
          },
        }),
      });
      notifyToast('Manager / KT handover sign-off saved and marked Cleared.', 'ok');
      await onSaved();
      onClose();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitWaive(e: FormEvent) {
    e.preventDefault();
    if (!offboardingCase || !task) return;
    const trimmed = waiverReason.trim();
    if (trimmed.length < 3) {
      setErr('Please provide a clear HR override / waiver reason (at least 3 characters).');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await api(`/offboarding/${offboardingCase.id}/tasks/${task.id}`, {
        method: 'POST',
        body: JSON.stringify({
          status: 'Waived',
          waiverReason: trimmed,
        }),
      });
      notifyToast(`${task.department} clearance waived with HR override reason.`, 'info');
      await onSaved();
      onClose();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const completedCount = checklist.filter(i => i.checked).length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        mode === 'kt'
          ? `Manager / KT Handover Sign-Off · ${offboardingCase?.display_name || ''}`
          : `Waive Clearance · ${task?.department || ''}`
      }
      sub={
        mode === 'kt'
          ? 'Verify project transition, shared credentials & documentation handover before marking KT Cleared.'
          : task?.title || 'Mandatory HR override justification'
      }
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          {mode === 'kt' ? (
            <button type="submit" form="dept-kt-form" className="button primary" disabled={busy}>
              <ClipboardSignature size={14} /> {busy ? 'Saving…' : 'Sign Off & Mark Cleared'}
            </button>
          ) : (
            <button type="submit" form="dept-waive-form" className="button danger" disabled={busy || waiverReason.trim().length < 3}>
              <FileWarning size={14} /> {busy ? 'Applying…' : 'Confirm Waiver Override'}
            </button>
          )}
        </>
      }
    >
      {err && <div className="alert error" role="alert">{err}</div>}

      {mode === 'kt' ? (
        <form id="dept-kt-form" onSubmit={e => void submitKt(e)} className="stack" style={{ gap: 14 }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <CheckSquare size={14} /> Project &amp; Client Handover Checklist
              </strong>
              <span className="muted mono" style={{ fontSize: 11.5 }}>{completedCount}/{checklist.length} checked</span>
            </div>
            <div className="offb-checklist-box">
              {checklist.map(item => (
                <label key={item.id} className="offb-check-item">
                  <input type="checkbox" checked={item.checked} onChange={() => toggleItem(item.id)} />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                value={newItemText}
                onChange={e => setNewItemText(e.target.value)}
                maxLength={180}
                placeholder="Add custom project or client handover item…"
                style={{ flex: 1 }}
              />
              <button type="button" className="button sm" onClick={addChecklistItem} disabled={!newItemText.trim()}>
                <Plus size={13} /> Add
              </button>
            </div>
          </div>

          <div className="offb-toggle-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <KeyRound size={16} style={{ color: 'var(--accent)', flex: 'none' }} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 650 }}>Credentials &amp; Documentation Transferred</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Confirm service accounts, client portals, API keys, and runbooks are safely transferred.
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={credentialsTransferred}
              className={`geo-switch${credentialsTransferred ? ' is-on' : ''}`}
              onClick={() => setCredentialsTransferred(v => !v)}
              title="Toggle credentials & docs transferred"
            >
              <span className="geo-switch-knob" />
            </button>
          </div>

          <label style={{ marginBottom: 0 }}>
            Handover Remarks
            <textarea
              rows={3}
              maxLength={800}
              value={remarks}
              onChange={e => setRemarks(e.target.value)}
              placeholder="Summarize transition owner, pending backlog items, or sign-off notes…"
            />
          </label>

          <div className="grid g-2">
            <label style={{ marginBottom: 0 }}>
              Signer Name (Manager / Reviewer)
              <input
                required
                minLength={2}
                maxLength={120}
                value={signerName}
                onChange={e => setSignerName(e.target.value)}
                placeholder="Manager full name"
              />
            </label>
            <label style={{ marginBottom: 0 }}>
              Sign-Off Timestamp
              <input value={signedAt ? dateTime(signedAt) : 'Recorded on submit'} readOnly className="mono" />
            </label>
          </div>
        </form>
      ) : (
        <form id="dept-waive-form" onSubmit={e => void submitWaive(e)} className="stack" style={{ gap: 12 }}>
          <div className="alert warn" style={{ margin: 0 }}>
            Waiving <strong>{task?.department}</strong> marks this clearance requirement as bypassed in the audit trail. Provide a documented HR override justification.
          </div>
          <label style={{ marginBottom: 0 }}>
            Mandatory Waiver Reason
            <textarea
              required
              minLength={3}
              maxLength={400}
              rows={3}
              value={waiverReason}
              onChange={e => setWaiverReason(e.target.value)}
              placeholder="e.g. Approved by VP Engineering — employee worked on non-client internal R&D with no external handover required."
            />
          </label>
        </form>
      )}
    </Dialog>
  );
}
