import {
  Banknote,
  CheckCircle2,
  ClipboardSignature,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  KeyRound,
  Laptop,
  MessageSquareText,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { notifyToast } from '../../components/Toast';
import { Dialog, Pill } from '../../components/ui';
import { fmtMoney } from '../../lib/money';
import { go } from '../../lib/router';
import { dateTime, shortDate } from '../../lib/time';
import { DepartmentClearanceFormModal } from './DepartmentClearanceFormModal';
import { ExitInterviewModal } from './ExitInterviewModal';
import { SeparationLetterModal } from './SeparationLetterModal';
import type { OffboardingCase, OffboardingTask } from './types';

const taskTone = (s: string) =>
  s === 'Cleared' ? 'ok' : s === 'Waived' ? 'info' : 'warn';

export function OffboardingClearanceModal({
  selected,
  canWrite,
  canRevoke,
  canPayroll,
  currentUserName,
  onClose,
  onReload,
}: {
  selected: OffboardingCase | null;
  canWrite: boolean;
  canRevoke: boolean;
  canPayroll: boolean;
  currentUserName: string;
  onClose: () => void;
  onReload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [dialogErr, setDialogErr] = useState('');

  // F&F generation overrides
  const [showFnfForm, setShowFnfForm] = useState(false);
  const [workedDays, setWorkedDays] = useState('');
  const [leaveEncashDays, setLeaveEncashDays] = useState('');
  const [gratuity, setGratuity] = useState('0');
  const [bonus, setBonus] = useState('0');
  const [noticeRecovery, setNoticeRecovery] = useState('0');
  const [otherDed, setOtherDed] = useState('');
  const [forceWithoutFnf, setForceWithoutFnf] = useState(false);
  const [completeNote, setCompleteNote] = useState('');

  // View Check popover state for live auto-check tasks
  const [openCheckTaskId, setOpenCheckTaskId] = useState<string | null>(null);

  // Nested modals
  const [deptForm, setDeptForm] = useState<{ mode: 'kt' | 'waive'; task: OffboardingTask } | null>(null);
  const [exitInterviewOpen, setExitInterviewOpen] = useState(false);
  const [letterOpen, setLetterOpen] = useState(false);

  useEffect(() => {
    if (!selected) return;
    setDialogErr('');
    setShowFnfForm(false);
    setOpenCheckTaskId(null);
    setWorkedDays(String(Math.min(31, Number(selected.last_working_day.slice(8, 10)) || 15)));
    setLeaveEncashDays(String(selected.liveClearance.encashableDays));
    setGratuity('0');
    setBonus('0');
    setNoticeRecovery('0');
    const loanRecovery = selected.liveClearance.totalLoanBalance || selected.liveClearance.foreclosedLoanRecovery || 0;
    setOtherDed(String(loanRecovery));
    setForceWithoutFnf(false);
    setCompleteNote('');
  }, [selected?.id]);

  async function reopenTask(caseId: string, taskId: string) {
    setBusy(true);
    setDialogErr('');
    try {
      await api(`/offboarding/${caseId}/tasks/${taskId}`, {
        method: 'POST',
        body: JSON.stringify({ status: 'Pending' }),
      });
      notifyToast('Clearance task reopened to Pending.', 'info');
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function clearGenericTask(caseId: string, taskId: string, department: string) {
    setBusy(true);
    setDialogErr('');
    try {
      await api(`/offboarding/${caseId}/tasks/${taskId}`, {
        method: 'POST',
        body: JSON.stringify({ status: 'Cleared' }),
      });
      notifyToast(`${department} clearance marked Cleared.`, 'ok');
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeAccess(c: OffboardingCase) {
    setBusy(true);
    setDialogErr('');
    try {
      const res = await api<{ sessionsRevoked: number; mappingsRemoved: number }>(`/offboarding/${c.id}/revoke-access`, {
        method: 'POST',
        body: JSON.stringify({ clearDeviceMappings: true }),
      });
      notifyToast(`Revoked ${res.sessionsRevoked} session(s), cleared Kiosk PIN, and removed ${res.mappingsRemoved} device mapping(s).`, 'ok');
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function forecloseLoans(c: OffboardingCase) {
    setBusy(true);
    setDialogErr('');
    try {
      const res = await api<{ foreclosedCount: number; recoveredBalance: number }>(`/offboarding/${c.id}/foreclose-loans`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notifyToast(`Foreclosed ${res.foreclosedCount} loan(s). Recovery balance: ${fmtMoney(res.recoveredBalance, c.liveClearance.currency)}.`, 'ok');
      setOtherDed(String(res.recoveredBalance || 0));
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function generateFnf(e: FormEvent, c: OffboardingCase) {
    e.preventDefault();
    setBusy(true);
    setDialogErr('');
    try {
      const res = await api<{ netPayable: number; currency: string }>(`/offboarding/${c.id}/generate-fnf`, {
        method: 'POST',
        body: JSON.stringify({
          workedDays: workedDays !== '' ? Number(workedDays) : undefined,
          leaveEncashmentDays: leaveEncashDays !== '' ? Number(leaveEncashDays) : undefined,
          gratuityAmount: Number(gratuity || 0),
          bonusAmount: Number(bonus || 0),
          noticeRecoveryDays: Number(noticeRecovery || 0),
          otherDeductions: otherDed !== '' ? Number(otherDed) : undefined,
        }),
      });
      setShowFnfForm(false);
      notifyToast(`Draft F&F settlement generated (${fmtMoney(res.netPayable, res.currency)} net payable).`, 'ok');
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function completeExit(c: OffboardingCase) {
    setBusy(true);
    setDialogErr('');
    try {
      await api(`/offboarding/${c.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ forceWithoutFnf, note: completeNote.trim() || null }),
      });
      notifyToast(`${c.display_name} marked Separated and Relieving Letter archived.`, 'ok');
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancelExit(c: OffboardingCase) {
    setBusy(true);
    setDialogErr('');
    try {
      await api(`/offboarding/${c.id}/cancel`, { method: 'POST', body: '{}' });
      notifyToast('Offboarding case cancelled.', 'info');
      onClose();
      await onReload();
    } catch (ex) {
      setDialogErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function renderAutoCheckPopover(c: OffboardingCase, t: OffboardingTask) {
    if (t.auto_check_key === 'assets') {
      return (
        <div className="offb-check-popover" role="region" aria-label="IT Assets verification details">
          <div className="offb-check-pop-head">
            <strong>Live Check · IT &amp; Physical Assets</strong>
            <button type="button" className="link" onClick={() => setOpenCheckTaskId(null)}>Close</button>
          </div>
          {c.liveClearance.pendingAssets.length > 0 ? (
            <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 12 }}>
              {c.liveClearance.pendingAssets.map(a => (
                <li key={a.id}>
                  <span className="mono">{a.asset_tag}</span> · {a.name} ({a.category}) — {fmtMoney(a.purchase_value, c.liveClearance.currency)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Verified 0 unreturned IT assets assigned to {c.display_name}.
            </p>
          )}
        </div>
      );
    }
    if (t.auto_check_key === 'access') {
      return (
        <div className="offb-check-popover" role="region" aria-label="IT Access verification details">
          <div className="offb-check-pop-head">
            <strong>Live Check · IT Access &amp; Devices</strong>
            <button type="button" className="link" onClick={() => setOpenCheckTaskId(null)}>Close</button>
          </div>
          <div className="offb-check-grid">
            <span>Active sessions: <strong className="mono">{c.liveClearance.activeSessions}</strong></span>
            <span>Kiosk PIN: <strong>{c.liveClearance.hasKioskPin ? 'Set' : 'Cleared'}</strong></span>
            <span>Biometric mappings: <strong className="mono">{c.liveClearance.deviceMappings}</strong></span>
            <span>Revoked: <strong>{c.access_revoked ? (c.access_revoked_at ? dateTime(c.access_revoked_at) : 'Yes') : 'Not yet'}</strong></span>
          </div>
        </div>
      );
    }
    if (t.auto_check_key === 'loans') {
      return (
        <div className="offb-check-popover" role="region" aria-label="Finance and Loans verification details">
          <div className="offb-check-pop-head">
            <strong>Live Check · Loans &amp; Advances</strong>
            <button type="button" className="link" onClick={() => setOpenCheckTaskId(null)}>Close</button>
          </div>
          {c.liveClearance.activeLoans.length > 0 ? (
            <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 12 }}>
              {c.liveClearance.activeLoans.map(l => (
                <li key={l.id}>
                  {l.loan_type} ({l.status}) · Remaining: <strong className="mono">{fmtMoney(l.remaining_balance, c.liveClearance.currency)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              No open loans.{c.liveClearance.foreclosedLoanRecovery ? ` Foreclosed F&F recovery: ${fmtMoney(c.liveClearance.foreclosedLoanRecovery, c.liveClearance.currency)}.` : ''}
            </p>
          )}
        </div>
      );
    }
    if (t.auto_check_key === 'fnf') {
      return (
        <div className="offb-check-popover" role="region" aria-label="Leave and Payroll verification details">
          <div className="offb-check-pop-head">
            <strong>Live Check · Leave &amp; F&amp;F Settlement</strong>
            <button type="button" className="link" onClick={() => setOpenCheckTaskId(null)}>Close</button>
          </div>
          <div className="offb-check-grid">
            <span>Encashable leave: <strong className="mono">{c.liveClearance.encashableDays}d</strong></span>
            <span>Monthly gross: <strong className="mono">{fmtMoney(c.liveClearance.monthlyGross, c.liveClearance.currency)}</strong></span>
            <span>F&amp;F status: <strong>{c.liveClearance.fnf?.status || 'Not Generated'}</strong></span>
            {c.liveClearance.fnf && (
              <span>Net payable: <strong className="mono">{fmtMoney(c.liveClearance.fnf.net_payable, c.liveClearance.fnf.currency)}</strong></span>
            )}
          </div>
        </div>
      );
    }
    return null;
  }

  return (
    <>
      <Dialog
        wide
        open={Boolean(selected)}
        onClose={onClose}
        title={selected ? `Offboarding Clearance · ${selected.display_name}` : 'Offboarding Clearance'}
        sub={selected ? `${selected.employee_number} · ${selected.exit_type} · LWD ${shortDate(selected.last_working_day)} (${selected.notice_period_days}d notice)` : ''}
        footer={
          selected && (
            <>
              <button type="button" className="button" onClick={onClose}>Close</button>
              <button
                type="button"
                className="button"
                onClick={() => setLetterOpen(true)}
              >
                <FileText size={14} /> Generate Experience &amp; Relieving Letter
              </button>
              {canWrite && selected.status !== 'Completed' && selected.status !== 'Cancelled' && (
                <>
                  <button type="button" className="button danger" disabled={busy} onClick={() => void cancelExit(selected)}>
                    <XCircle size={14} /> Cancel Case
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy || selected.last_working_day > new Date().toISOString().slice(0, 10)}
                    onClick={() => void completeExit(selected)}
                  >
                    <CheckCircle2 size={14} /> {busy ? 'Finalizing…' : 'Finalize Separation'}
                  </button>
                </>
              )}
            </>
          )
        }
      >
        {selected && (
          <div className="stack" style={{ gap: 14 }}>
            {dialogErr && <div className="alert error" role="alert">{dialogErr}</div>}

            {selected.status === 'Completed' && (
              <div className="alert" role="status">
                <strong>Separation Completed</strong> on {dateTime(selected.completed_at)}. Employment and site assignments were closed on {shortDate(selected.last_working_day)}, and a verified Relieving Letter was archived in the employee document vault.
              </div>
            )}

            {/* 4 Automated Clearance Pillars */}
            <div className="grid g-2">
              {/* 1. IT Assets */}
              <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, background: 'var(--surface)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <Laptop size={15} /> IT &amp; Physical Assets
                  </strong>
                  <Pill tone={selected.liveClearance.assetsCleared ? 'ok' : 'bad'}>
                    {selected.liveClearance.assetsCleared ? 'All Returned' : `${selected.liveClearance.pendingAssets.length} Held`}
                  </Pill>
                </div>
                {selected.liveClearance.pendingAssets.length > 0 ? (
                  <>
                    <ul style={{ margin: '0 0 10px', paddingLeft: 18, fontSize: 12.5 }}>
                      {selected.liveClearance.pendingAssets.map(a => (
                        <li key={a.id}>
                          <span className="mono">{a.asset_tag}</span> · {a.name} ({a.category})
                        </li>
                      ))}
                    </ul>
                    <button type="button" className="button sm" onClick={() => { onClose(); go('hr', 'assets', { q: selected.employee_number || selected.display_name || '', status: 'Assigned' }); }}>
                      <ExternalLink size={12} /> Open IT Assets to Mark Returned
                    </button>
                  </>
                ) : (
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>No unreturned laptops, SIMs, or ID badges are assigned to this employee.</p>
                )}
              </div>

              {/* 2. IT Access & Sessions */}
              <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, background: 'var(--surface)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <ShieldAlert size={15} /> IT Access &amp; Device Revocation
                  </strong>
                  <Pill tone={selected.access_revoked ? 'ok' : 'warn'}>
                    {selected.access_revoked ? 'Revoked' : 'Active Access'}
                  </Pill>
                </div>
                <p className="muted" style={{ margin: '0 0 10px', fontSize: 12.5 }}>
                  Active sessions: <strong className="mono">{selected.liveClearance.activeSessions}</strong> · Kiosk PIN: <strong>{selected.liveClearance.hasKioskPin ? 'Set' : 'None'}</strong> · Biometric mappings: <strong className="mono">{selected.liveClearance.deviceMappings}</strong>
                </p>
                {canRevoke && !selected.access_revoked && selected.status !== 'Completed' && selected.status !== 'Cancelled' && (
                  <button type="button" className="button sm primary" disabled={busy} onClick={() => void revokeAccess(selected)}>
                    <KeyRound size={12} /> Revoke Sessions, PIN &amp; Mappings
                  </button>
                )}
                {selected.access_revoked && selected.access_revoked_at && (
                  <small className="muted mono">Revoked at {dateTime(selected.access_revoked_at)}</small>
                )}
              </div>

              {/* 3. Pending Loans */}
              <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, background: 'var(--surface)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <Banknote size={15} /> Loans &amp; Salary Advances
                  </strong>
                  <Pill tone={selected.liveClearance.loansCleared ? 'ok' : 'warn'}>
                    {selected.liveClearance.loansCleared ? 'Cleared' : `${selected.liveClearance.activeLoans.length} Open`}
                  </Pill>
                </div>
                {selected.liveClearance.activeLoans.length > 0 ? (
                  <>
                    <p style={{ margin: '0 0 8px', fontSize: 12.5 }}>
                      Outstanding balance: <strong className="mono">{fmtMoney(selected.liveClearance.totalLoanBalance, selected.liveClearance.currency)}</strong> across {selected.liveClearance.activeLoans.length} loan(s).
                    </p>
                    {(canPayroll || canWrite) && selected.status !== 'Completed' && selected.status !== 'Cancelled' && (
                      <button type="button" className="button sm primary" disabled={busy} onClick={() => void forecloseLoans(selected)}>
                        Foreclose Loans for F&amp;F Recovery
                      </button>
                    )}
                  </>
                ) : (
                  <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>No active or paused employee loans remaining.</p>
                )}
              </div>

              {/* 4. Leave Encashment & F&F */}
              {(selected.liveClearance.payrollEnabled || selected.liveClearance.fnf) && <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, background: 'var(--surface)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <FileCheck2 size={15} /> Full &amp; Final Settlement
                  </strong>
                  <Pill tone={selected.liveClearance.fnf?.status === 'Approved' ? 'ok' : selected.liveClearance.fnf ? 'info' : 'neutral'}>
                    {selected.liveClearance.fnf ? selected.liveClearance.fnf.status : 'Not Generated'}
                  </Pill>
                </div>
                <p className="muted" style={{ margin: '0 0 8px', fontSize: 12.5 }}>
                  Encashable leave: <strong className="mono">{selected.liveClearance.encashableDays}d</strong> · Monthly gross: <strong className="mono">{fmtMoney(selected.liveClearance.monthlyGross, selected.liveClearance.currency)}</strong>
                </p>
                {selected.liveClearance.fnf ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12.5 }}>
                      Net payable: <strong className="mono">{fmtMoney(selected.liveClearance.fnf.net_payable, selected.liveClearance.fnf.currency)}</strong>
                    </span>
                    <button type="button" className="button sm" onClick={() => { onClose(); go('hr', 'payroll', { section: 'statutory', sub: 'fnf' }); }}>
                      <ExternalLink size={12} /> Open Statutory &amp; F&amp;F
                    </button>
                  </div>
                ) : canPayroll && selected.status !== 'Completed' && selected.status !== 'Cancelled' ? (
                  <button type="button" className="button sm primary" onClick={() => setShowFnfForm(v => !v)}>
                    {showFnfForm ? 'Hide F&F Calculator' : 'Auto-Generate F&F Settlement'}
                  </button>
                ) : (
                  <small className="muted">Payroll team can auto-generate F&amp;F once salary structure is assigned.</small>
                )}
              </div>}
            </div>

            {/* Inline F&F Generator Form */}
            {canPayroll && showFnfForm && !selected.liveClearance.fnf && (
              <form
                onSubmit={e => void generateFnf(e, selected)}
                style={{ border: '1px solid var(--accent)', borderRadius: 10, padding: 14, background: 'var(--surface-2)' }}
              >
                <strong style={{ display: 'block', marginBottom: 10, fontSize: 13 }}>Auto-Calculate Full &amp; Final Settlement</strong>
                <div className="sub-grid-3" style={{ marginBottom: 10 }}>
                  <label>Worked days (final month)
                    <input type="number" min={0} max={31} step="0.5" value={workedDays} onChange={e => setWorkedDays(e.target.value)} />
                  </label>
                  <label>Leave encashment days
                    <input type="number" min={0} max={365} step="0.5" value={leaveEncashDays} onChange={e => setLeaveEncashDays(e.target.value)} />
                  </label>
                  <label>Notice recovery days
                    <input type="number" min={0} max={180} step="0.5" value={noticeRecovery} onChange={e => setNoticeRecovery(e.target.value)} />
                  </label>
                </div>
                <div className="sub-grid-3" style={{ marginBottom: 12 }}>
                  <label>Gratuity ({selected.liveClearance.currency})
                    <input type="number" min={0} step="0.01" value={gratuity} onChange={e => setGratuity(e.target.value)} />
                  </label>
                  <label>Bonus / Arrears ({selected.liveClearance.currency})
                    <input type="number" min={0} step="0.01" value={bonus} onChange={e => setBonus(e.target.value)} />
                  </label>
                  <label>Loan / Other deductions
                    <input type="number" min={0} step="0.01" value={otherDed} onChange={e => setOtherDed(e.target.value)} />
                  </label>
                </div>
                <div className="inline-actions">
                  <button type="submit" className="button sm primary" disabled={busy}>
                    <Banknote size={13} /> {busy ? 'Generating…' : 'Create Draft F&F'}
                  </button>
                  <button type="button" className="button sm" onClick={() => setShowFnfForm(false)}>Cancel</button>
                </div>
              </form>
            )}

            {/* Departmental Clearance Checklist */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 10, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13 }}>Departmental Clearance Tasks ({selected.clearedCount}/{selected.totalTasks})</strong>
                {selected.separationLetterSummary?.publishedDocId && (
                  <small className="muted mono">
                    Letter Published: {selected.separationLetterSummary.referenceNo}
                  </small>
                )}
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Department</th>
                      <th>Clearance Item</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.tasks.map(t => {
                      const isKt = t.department === 'Manager / KT';
                      const isHrAdmin = t.department === 'HR Admin';
                      const isClosed = selected.status === 'Completed' || selected.status === 'Cancelled';
                      const canAct = !isClosed && (canWrite || canRevoke || canPayroll);
                      const checkOpen = openCheckTaskId === t.id;

                      return (
                        <tr key={t.id}>
                          <td><strong>{t.department}</strong></td>
                          <td style={{ whiteSpace: 'normal', minWidth: 260 }}>
                            <div>{t.title}</div>
                            {t.note && <small className="muted">{t.note}</small>}
                            {t.waiver_reason && t.liveStatus === 'Waived' && !t.note?.includes(t.waiver_reason) && (
                              <small className="muted">Waiver reason: {t.waiver_reason}</small>
                            )}
                            {checkOpen && t.auto_check_key && renderAutoCheckPopover(selected, t)}
                          </td>
                          <td><Pill tone={taskTone(t.liveStatus)}>{t.liveStatus}</Pill></td>
                          <td>
                            {t.auto_check_key ? (
                              <button
                                type="button"
                                className={`button sm${checkOpen ? ' primary' : ''}`}
                                onClick={() => setOpenCheckTaskId(cur => (cur === t.id ? null : t.id))}
                              >
                                <Eye size={12} /> View Check
                              </button>
                            ) : canAct ? (
                              <span className="inline-actions">
                                {isKt && (
                                  <button
                                    type="button"
                                    className="button sm primary"
                                    disabled={busy}
                                    onClick={() => setDeptForm({ mode: 'kt', task: t })}
                                  >
                                    <ClipboardSignature size={12} /> {t.liveStatus === 'Cleared' && t.formData ? 'View / Edit KT' : 'Fill KT Form'}
                                  </button>
                                )}
                                {isHrAdmin && (
                                  <button
                                    type="button"
                                    className="button sm primary"
                                    disabled={busy}
                                    onClick={() => setExitInterviewOpen(true)}
                                  >
                                    <MessageSquareText size={12} /> {selected.exitInterview ? 'View / Edit Exit Interview' : 'Exit Interview'}
                                  </button>
                                )}
                                {!isKt && !isHrAdmin && t.liveStatus !== 'Cleared' && (
                                  <button
                                    type="button"
                                    className="button sm"
                                    disabled={busy}
                                    onClick={() => void clearGenericTask(selected.id, t.id, t.department)}
                                  >
                                    Clear
                                  </button>
                                )}
                                {t.liveStatus !== 'Waived' && (
                                  <button
                                    type="button"
                                    className="button sm ghost"
                                    disabled={busy}
                                    onClick={() => setDeptForm({ mode: 'waive', task: t })}
                                  >
                                    Waive
                                  </button>
                                )}
                                {t.liveStatus !== 'Pending' && (
                                  <button
                                    type="button"
                                    className="button sm ghost"
                                    disabled={busy}
                                    onClick={() => void reopenTask(selected.id, t.id)}
                                  >
                                    Reopen
                                  </button>
                                )}
                              </span>
                            ) : (
                              <span className="inline-actions">
                                {isKt && t.formData && (
                                  <button type="button" className="button sm" onClick={() => setDeptForm({ mode: 'kt', task: t })}>
                                    View KT
                                  </button>
                                )}
                                {isHrAdmin && selected.exitInterview && (
                                  <button type="button" className="button sm" onClick={() => setExitInterviewOpen(true)}>
                                    View Interview
                                  </button>
                                )}
                                {!((isKt && t.formData) || (isHrAdmin && selected.exitInterview)) && (
                                  <small className="muted">Closed</small>
                                )}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Finalize options */}
            {canWrite && selected.status !== 'Completed' && selected.status !== 'Cancelled' && (
              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, display: 'grid', gap: 8 }}>
                {selected.last_working_day > new Date().toISOString().slice(0, 10) && <p>Finalize separation on or after {shortDate(selected.last_working_day)}.</p>}
                {selected.liveClearance.fnf && selected.liveClearance.fnf.status !== 'Approved' && (
                  <label className="chk-inline">
                    <input type="checkbox" checked={forceWithoutFnf} onChange={e => setForceWithoutFnf(e.target.checked)} />
                    Allow finalizing separation while linked F&amp;F settlement is still Draft (payroll will settle separately)
                  </label>
                )}
                <label style={{ marginBottom: 0 }}>
                  Relieving letter / final exit note (optional)
                  <input value={completeNote} onChange={e => setCompleteNote(e.target.value)} maxLength={400} placeholder="All clearances verified; eligible for rehire." />
                </label>
              </div>
            )}
          </div>
        )}
      </Dialog>

      {/* Structured Manager / KT Handover & Mandatory Waiver Dialog */}
      <DepartmentClearanceFormModal
        open={Boolean(deptForm)}
        mode={deptForm?.mode || 'kt'}
        offboardingCase={selected}
        task={deptForm?.task || null}
        defaultSignerName={currentUserName}
        onClose={() => setDeptForm(null)}
        onSaved={onReload}
      />

      {/* Exit Interview Modal */}
      <ExitInterviewModal
        open={exitInterviewOpen}
        mode="hr"
        offboardingCase={selected}
        onClose={() => setExitInterviewOpen(false)}
        onSaved={onReload}
      />

      {/* Experience & Relieving Letter Generator */}
      <SeparationLetterModal
        open={letterOpen}
        offboardingCase={selected}
        canWrite={canWrite}
        onClose={() => setLetterOpen(false)}
        onPublished={onReload}
      />
    </>
  );
}
