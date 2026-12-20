import { CheckCircle2, MessageSquareText, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { notifyToast } from '../../components/Toast';
import { Dialog } from '../../components/ui';
import { dateTime } from '../../lib/time';
import type { ExitInterviewData, OffboardingCase } from './types';

const EXIT_REASONS = [
  'Career Growth & Role Progression',
  'Better Compensation & Benefits',
  'Relocation / Family Reasons',
  'Higher Education',
  'Manager / Team Alignment',
  'Work-Life Balance',
  'Health / Personal Reasons',
  'End of Contract / Tenure',
  'Performance / Policy Separation',
  'Other',
];

const RATING_DIMENSIONS: { key: keyof ExitInterviewData['ratings']; label: string; hint: string }[] = [
  { key: 'role', label: 'Role & Responsibilities', hint: 'Clarity, scope & growth opportunities' },
  { key: 'manager', label: 'Manager & Leadership', hint: 'Support, feedback & fairness' },
  { key: 'compensation', label: 'Compensation & Benefits', hint: 'Pay parity, perks & recognition' },
  { key: 'culture', label: 'Culture & Work Environment', hint: 'Team collaboration & inclusion' },
];

export function ExitInterviewModal({
  open,
  mode,
  offboardingCase,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: 'hr' | 'employee';
  offboardingCase: OffboardingCase | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const existing = offboardingCase?.exitInterview || null;
  const [primaryExitReason, setPrimaryExitReason] = useState(EXIT_REASONS[0]);
  const [ratings, setRatings] = useState<ExitInterviewData['ratings']>({
    role: 4,
    manager: 4,
    compensation: 3,
    culture: 4,
  });
  const [openFeedback, setOpenFeedback] = useState('');
  const [attritionType, setAttritionType] = useState<'Regrettable' | 'Non-Regrettable'>('Regrettable');
  const [eligibleForRehire, setEligibleForRehire] = useState<'Yes' | 'No' | 'Conditional'>('Yes');
  const [hrNotes, setHrNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    if (existing) {
      setPrimaryExitReason(existing.primaryExitReason || EXIT_REASONS[0]);
      setRatings({
        role: existing.ratings?.role || 4,
        manager: existing.ratings?.manager || 4,
        compensation: existing.ratings?.compensation || 3,
        culture: existing.ratings?.culture || 4,
      });
      setOpenFeedback(existing.openFeedback || '');
      setAttritionType(existing.attritionType === 'Non-Regrettable' ? 'Non-Regrettable' : 'Regrettable');
      setEligibleForRehire(
        existing.eligibleForRehire === 'No' || existing.eligibleForRehire === 'Conditional'
          ? existing.eligibleForRehire
          : 'Yes'
      );
      setHrNotes(existing.hrNotes || '');
    } else {
      setPrimaryExitReason(EXIT_REASONS[0]);
      setRatings({ role: 4, manager: 4, compensation: 3, culture: 4 });
      setOpenFeedback('');
      setAttritionType('Regrettable');
      setEligibleForRehire('Yes');
      setHrNotes('');
    }
  }, [open, offboardingCase?.id, existing?.updatedAt]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!offboardingCase) return;
    setBusy(true);
    setErr('');
    try {
      if (mode === 'employee') {
        await api('/self/resignation/exit-interview', {
          method: 'POST',
          body: JSON.stringify({
            primaryExitReason,
            ratings,
            openFeedback: openFeedback.trim() || null,
          }),
        });
        notifyToast('Exit interview feedback submitted for HR review.', 'ok');
      } else {
        await api(`/offboarding/${offboardingCase.id}/exit-interview`, {
          method: 'POST',
          body: JSON.stringify({
            primaryExitReason,
            ratings,
            openFeedback: openFeedback.trim() || null,
            attritionType,
            eligibleForRehire,
            hrNotes: hrNotes.trim() || null,
          }),
        });
        notifyToast('Exit interview saved and HR Admin clearance marked Cleared.', 'ok');
      }
      await onSaved();
      onClose();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      wide
      open={open}
      onClose={onClose}
      title={
        mode === 'employee'
          ? 'Pre-Fill Exit Interview'
          : `Exit Interview · ${offboardingCase?.display_name || ''}`
      }
      sub={
        mode === 'employee'
          ? 'Share candid feedback ahead of your exit discussion with Human Resources.'
          : 'Capture exit feedback, attrition classification & rehire eligibility to clear HR Admin.'
      }
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" form="exit-interview-form" className="button primary" disabled={busy}>
            <CheckCircle2 size={14} />{' '}
            {busy
              ? 'Saving…'
              : mode === 'employee'
                ? existing
                  ? 'Update Pre-Fill'
                  : 'Submit Feedback'
                : 'Complete & Clear HR Admin'}
          </button>
        </>
      }
    >
      <form id="exit-interview-form" onSubmit={e => void handleSubmit(e)} className="stack" style={{ gap: 14 }}>
        {err && <div className="alert error" role="alert">{err}</div>}

        {mode === 'hr' && existing?.submittedBySource === 'Employee' && (
          <div className="info-strip">
            <MessageSquareText size={15} />
            <span>
              <strong>Employee Self-Service Pre-Fill Received</strong> ({dateTime(existing.updatedAt)}). Review ratings below and complete Attrition Type, Rehire Eligibility, and HR notes.
            </span>
          </div>
        )}

        <label style={{ marginBottom: 0 }}>
          Primary Exit Reason
          <select value={primaryExitReason} onChange={e => setPrimaryExitReason(e.target.value)}>
            {EXIT_REASONS.map(r => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </label>

        <div>
          <div style={{ fontSize: 12, fontWeight: 650, color: 'var(--text-2)', marginBottom: 8 }}>
            Experience Ratings (1 = Needs Improvement · 5 = Excellent)
          </div>
          <div className="grid g-2">
            {RATING_DIMENSIONS.map(dim => {
              const val = ratings[dim.key];
              return (
                <div key={dim.key} className="offb-rating-card">
                  <div className="offb-rating-head">
                    <div>
                      <strong>{dim.label}</strong>
                      <small className="muted">{dim.hint}</small>
                    </div>
                    <span className="mono offb-rating-score">{val}/5</span>
                  </div>
                  <div className="offb-rating-scale" role="radiogroup" aria-label={`${dim.label} rating`}>
                    {[1, 2, 3, 4, 5].map(score => (
                      <button
                        key={score}
                        type="button"
                        role="radio"
                        aria-checked={val === score}
                        className={`offb-rate-btn${val === score ? ' is-selected' : ''}`}
                        onClick={() => setRatings(prev => ({ ...prev, [dim.key]: score }))}
                      >
                        {score}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <label style={{ marginBottom: 0 }}>
          Open Feedback (Employee / Discussion Summary)
          <textarea
            rows={3}
            maxLength={2000}
            value={openFeedback}
            onChange={e => setOpenFeedback(e.target.value)}
            placeholder="What worked well, key challenges, and what the organization could improve…"
          />
        </label>

        {mode === 'hr' && (
          <div className="offb-hr-box">
            <div className="offb-hr-box-head">
              <ShieldCheck size={15} /> HR Classification &amp; Confidential Notes
            </div>
            <div className="grid g-2">
              <div>
                <div className="offb-field-lbl">Attrition Type</div>
                <div className="offb-seg-choices" role="radiogroup" aria-label="Attrition Type">
                  {(['Regrettable', 'Non-Regrettable'] as const).map(opt => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={attritionType === opt}
                      className={attritionType === opt ? 'is-active' : ''}
                      onClick={() => setAttritionType(opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="offb-field-lbl">Eligible for Rehire</div>
                <div className="offb-seg-choices" role="radiogroup" aria-label="Eligible for Rehire">
                  {(['Yes', 'No', 'Conditional'] as const).map(opt => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={eligibleForRehire === opt}
                      className={eligibleForRehire === opt ? 'is-active' : ''}
                      onClick={() => setEligibleForRehire(opt)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label style={{ marginBottom: 0 }}>
              Internal HR Notes (never visible to employee)
              <textarea
                rows={2}
                maxLength={2000}
                value={hrNotes}
                onChange={e => setHrNotes(e.target.value)}
                placeholder="Retention attempt outcomes, notice waiver notes, or rehire conditions…"
              />
            </label>
          </div>
        )}
      </form>
    </Dialog>
  );
}
