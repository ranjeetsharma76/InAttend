import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  ClipboardCheck,
  KeyRound,
  Laptop,
  MessageSquareText,
  Plus,
  RefreshCw,
  UserMinus,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { notifyToast } from '../components/Toast';
import { DataGrid, Dialog, ErrorState, Kpis, Loading, PageHeader, Panel, Pill, useData } from '../components/ui';
import { useApp } from '../lib/context';
import { shortDate } from '../lib/time';
import { ExitInterviewModal } from './offboarding/ExitInterviewModal';
import { OffboardingClearanceModal } from './offboarding/OffboardingClearanceModal';
import type { OffboardingCase, OffboardingPayload } from './offboarding/types';

const statusTone = (s: string) =>
  s === 'Completed' ? 'ok' : s === 'Ready for F&F' ? 'info' : s === 'Cancelled' ? 'neutral' : 'warn';

const taskTone = (s: string) =>
  s === 'Cleared' ? 'ok' : s === 'Waived' ? 'info' : 'warn';

function addDaysIso(days: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function OffboardingManagerPage({ params }: { params?: URLSearchParams }) {
  const { can, moduleOn } = useApp();
  const payrollEnabled = moduleOn('payroll');
  const canWrite = can('people.write');
  const canRevoke = can('people.write') || can('access.employees') || can('access.admins');
  const canPayroll = payrollEnabled && (can('payroll.close') || can('payroll.prepare'));

  const data = useData(() => api<OffboardingPayload>('/offboarding'), []);
  const me = useData(() => api<{ user?: { displayName?: string } }>('/me'), []);
  const [filter, setFilter] = useState<'all' | 'active' | 'ready' | 'completed'>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Create form state
  const [empId, setEmpId] = useState('');
  const [exitType, setExitType] = useState('Resignation');
  const [resignDate, setResignDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lwd, setLwd] = useState(() => addDaysIso(30));
  const [reason, setReason] = useState('');

  const cases = data.data?.cases || [];
  const summary = data.data?.summary || { active: 0, pendingAssets: 0, pendingAccessRevoke: 0, pendingFnf: 0, completed: 0 };
  const eligible = data.data?.eligibleEmployees || [];
  const exitTypes = data.data?.exitTypes || ['Resignation', 'Termination', 'Retirement', 'End of Contract', 'Absconding'];
  const currentUserName = me.data?.user?.displayName || 'HR Manager';

  const paramEmpId = params?.get('employeeId') || '';
  const handledParamEmpRef = useRef('');
  useEffect(() => {
    if (!paramEmpId) {
      handledParamEmpRef.current = '';
      return;
    }
    if (data.loading || handledParamEmpRef.current === paramEmpId) return;
    handledParamEmpRef.current = paramEmpId;
    const match =
      cases.find(c => c.employee_id === paramEmpId && c.status !== 'Cancelled') ||
      cases.find(c => c.employee_id === paramEmpId);
    if (match) {
      setSelectedId(match.id);
      return;
    }
    if (canWrite && eligible.some(e => e.id === paramEmpId)) {
      setErr('');
      setEmpId(paramEmpId);
      setCreateOpen(true);
    }
  }, [paramEmpId, data.loading, cases, eligible, canWrite]);

  const selected = cases.find(c => c.id === selectedId) || null;

  const filtered = cases.filter(c => {
    if (filter === 'active') return ['Initiated', 'In Clearance', 'Ready for F&F'].includes(c.status);
    if (filter === 'ready') return c.status === 'Ready for F&F';
    if (filter === 'completed') return c.status === 'Completed';
    return true;
  });

  function openCase(c: OffboardingCase) {
    setSelectedId(c.id);
  }

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (!empId) return;
    setBusy(true);
    setErr('');
    try {
      const res = await api<{ id: string }>('/offboarding', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: empId,
          exitType,
          resignationDate: resignDate,
          lastWorkingDay: lwd,
          reason: reason.trim() || null,
        }),
      });
      setCreateOpen(false);
      setEmpId('');
      setReason('');
      notifyToast('Offboarding clearance case initiated.', 'ok');
      await data.reload();
      setSelectedId(res.id);
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Offboarding & Exit Automation"
        tag="Lifecycle"
        sub="Coordinate resignations, IT asset returns, 1-click access revocation, loan foreclosure, Full & Final settlements, and relieving letter issuance."
        actions={
          <>
            <button type="button" className="button" onClick={() => void data.reload()}>
              <RefreshCw size={14} /> Refresh
            </button>
            {canWrite && (
              <button
                type="button"
                className="button primary"
                disabled={!eligible.length}
                onClick={() => {
                  setErr('');
                  setEmpId(eligible[0]?.id || '');
                  setCreateOpen(true);
                }}
              >
                <Plus size={14} /> Initiate Exit
              </button>
            )}
          </>
        }
      />

      {err && <div className="alert error" role="alert">{err}</div>}

      <Kpis
        label="Offboarding overview"
        items={[
          { label: 'Active exits', value: summary.active, tone: summary.active ? 'warn' : 'ok', sub: 'In clearance', icon: UserMinus, onClick: () => setFilter('active') },
          { label: 'Asset returns due', value: summary.pendingAssets, tone: summary.pendingAssets ? 'bad' : 'ok', sub: 'Unreturned IT hardware', icon: Laptop, onClick: () => setFilter('active') },
          { label: 'Access not revoked', value: summary.pendingAccessRevoke, tone: summary.pendingAccessRevoke ? 'warn' : 'ok', sub: 'Sessions, PIN & devices', icon: KeyRound, onClick: () => setFilter('active') },
          ...(payrollEnabled ? [{ label: 'Pending F&F approval', value: summary.pendingFnf, tone: summary.pendingFnf ? 'info' : 'ok', sub: 'Settlement & encashment', icon: Banknote, onClick: () => setFilter('ready') }] as const : []),
          { label: 'Completed exits', value: summary.completed, tone: 'neutral', sub: 'Relieving letter archived', icon: CheckCircle2, onClick: () => setFilter('completed') },
        ]}
      />

      <Panel
        title="Offboarding clearance register"
        sub="Review access, outstanding obligations and handover progress for each employee."
        actions={
          <div className="seg-filter" role="group" aria-label="Filter exit cases">
            {([['all', 'All'], ['active', 'Active'], ['ready', 'Ready for F&F'], ['completed', 'Completed']] as const).filter(([id]) => id !== 'ready' || payrollEnabled).map(([id, label]) => (
              <button key={id} type="button" className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
        }
      >
        {data.loading ? (
          <Loading rows={4} />
        ) : data.error ? (
          <ErrorState error={data.error} retry={data.reload} />
        ) : (
          <DataGrid
            label="Offboarding cases"
            rows={filtered}
            rowKey={c => c.id}
            empty="No offboarding cases found. Use Initiate Exit when an employee resigns or separates."
            exportTitle="Offboarding Clearance Register"
            exportFilename="offboarding-register"
            columns={[
              {
                id: 'emp',
                label: 'Employee',
                sortBy: c => c.display_name || '',
                exportValue: c => `${c.display_name || ''} (${c.employee_number || ''})`,
                render: c => (
                  <div>
                    <strong>{c.display_name}</strong>
                    <small className="mono muted" style={{ display: 'block' }}>
                      {c.employee_number}{c.department_name ? ` · ${c.department_name}` : ''}
                    </small>
                  </div>
                ),
              },
              {
                id: 'type',
                label: 'Exit Type',
                exportValue: c => `${c.exit_type} (${c.initiated_by_source})`,
                render: c => (
                  <div>
                    <span>{c.exit_type}</span>
                    <small className="muted" style={{ display: 'block' }}>By {c.initiated_by_source}</small>
                  </div>
                ),
              },
              {
                id: 'lwd',
                label: 'Last Working Day',
                sortBy: c => c.last_working_day,
                exportValue: c => c.last_working_day,
                render: c => (
                  <div>
                    <span className="mono">{shortDate(c.last_working_day)}</span>
                    <small className="muted" style={{ display: 'block' }}>{c.notice_period_days}d notice</small>
                  </div>
                ),
              },
              {
                id: 'checks',
                label: 'Automated Checks',
                exportValue: c =>
                  `Assets:${c.liveClearance.assetsCleared ? 'OK' : c.liveClearance.pendingAssets.length} | Access:${c.access_revoked ? 'Revoked' : 'Active'} | Loans:${c.liveClearance.loansCleared ? 'OK' : c.liveClearance.activeLoans.length}${payrollEnabled ? ' | F&F:' + (c.liveClearance.fnf?.status || 'None') : ''}`,
                render: c => (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    <Pill tone={c.liveClearance.assetsCleared ? 'ok' : 'bad'}>
                      Assets {c.liveClearance.assetsCleared ? '✓' : `(${c.liveClearance.pendingAssets.length})`}
                    </Pill>
                    <Pill tone={c.access_revoked ? 'ok' : 'warn'}>
                      Access {c.access_revoked ? '✓' : 'Open'}
                    </Pill>
                    <Pill tone={c.liveClearance.loansCleared ? 'ok' : 'warn'}>
                      Loans {c.liveClearance.loansCleared ? '✓' : `(${c.liveClearance.activeLoans.length})`}
                    </Pill>
                    {(payrollEnabled || c.liveClearance.fnf) && <Pill tone={c.liveClearance.fnf?.status === 'Approved' ? 'ok' : c.liveClearance.fnf ? 'info' : 'neutral'}>
                      F&amp;F {c.liveClearance.fnf ? c.liveClearance.fnf.status : 'Pending'}
                    </Pill>}
                  </div>
                ),
              },
              {
                id: 'prog',
                label: 'Clearance',
                sortBy: c => c.progressPct,
                exportValue: c => `${c.progressPct}% (${c.clearedCount}/${c.totalTasks})`,
                render: c => (
                  <div style={{ minWidth: 110 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                      <span className="mono">{c.clearedCount}/{c.totalTasks}</span>
                      <strong className="mono">{c.progressPct}%</strong>
                    </div>
                    <div className="bal-track" style={{ height: 6 }}>
                      <div className="bal-fill" style={{ width: `${c.progressPct}%`, background: c.progressPct === 100 ? 'var(--ok)' : 'var(--accent)' }} />
                    </div>
                  </div>
                ),
              },
              {
                id: 'status',
                label: 'Status',
                exportValue: c => c.status,
                render: c => <Pill tone={statusTone(c.status)}>{c.status}</Pill>,
              },
              {
                id: 'act',
                label: '',
                render: c => (
                  <button type="button" className="button sm primary" onClick={() => openCase(c)}>
                    <ClipboardCheck size={13} /> {c.status === 'Completed' ? 'View' : 'Manage'}
                  </button>
                ),
              },
            ]}
          />
        )}
      </Panel>

      {/* Initiate Exit Dialog */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Initiate Employee Offboarding"
        sub="Create a clearance checklist for this employee."
        footer={
          <>
            <button type="button" className="button" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button className="button primary" form="init-exit-form" disabled={busy || !empId}>
              <UserMinus size={14} /> {busy ? 'Initiating…' : 'Start Offboarding'}
            </button>
          </>
        }
      >
        <form id="init-exit-form" onSubmit={submitCreate} className="stack">
          <label>
            Employee
            <select required value={empId} onChange={e => setEmpId(e.target.value)}>
              <option value="">Select active employee…</option>
              {eligible.map(e => (
                <option key={e.id} value={e.id}>{e.display_name} ({e.employee_number})</option>
              ))}
            </select>
          </label>
          <div className="grid g-2">
            <label>
              Exit Type
              <select value={exitType} onChange={e => setExitType(e.target.value)}>
                {exitTypes.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label>
              Resignation / Initiation Date
              <input type="date" required value={resignDate} onChange={e => setResignDate(e.target.value)} />
            </label>
          </div>
          <label>
            Last Working Day (LWD)
            <input type="date" required min={resignDate} value={lwd} onChange={e => setLwd(e.target.value)} />
          </label>
          <label>
            Reason / Exit Notes (optional)
            <textarea rows={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} placeholder="Personal growth, relocation, retirement, or separation context…" />
          </label>
        </form>
      </Dialog>

      {/* Modular Clearance, KT Handover, Exit Interview & Indian-Standard Separation Letter Workflow */}
      <OffboardingClearanceModal
        selected={selected}
        canWrite={canWrite}
        canRevoke={canRevoke}
        canPayroll={canPayroll}
        currentUserName={currentUserName}
        onClose={() => setSelectedId(null)}
        onReload={data.reload}
      />
    </>
  );
}

export function MyResignationPanel() {
  const data = useData(() => api<{ employee: { display_name: string; employee_number: string }; activeCase: OffboardingCase | null; history: OffboardingCase[] }>('/self/resignation'), []);
  const [lwd, setLwd] = useState(() => addDaysIso(30));
  const [reason, setReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exitInterviewOpen, setExitInterviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submitResignation() {
    setBusy(true);
    setErr('');
    try {
      await api('/self/resignation', {
        method: 'POST',
        body: JSON.stringify({ lastWorkingDay: lwd, reason: reason.trim() }),
      });
      setConfirmOpen(false);
      setReason('');
      notifyToast('Resignation submitted. HR and your clearance checklist have been notified.', 'ok');
      await data.reload();
    } catch (ex) {
      setErr((ex as Error).message);
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  if (data.loading) return <Loading rows={3} />;
  if (data.error) return <ErrorState error={data.error} retry={data.reload} />;

  const active = data.data?.activeCase || null;

  return (
    <div className="stack" style={{ gap: 14 }}>
      {err && <div className="alert error" role="alert">{err}</div>}

      {active ? (
        <Panel
          title="My Exit & Clearance Progress"
          sub={`Submitted on ${shortDate(active.resignation_date)} · Last working day: ${shortDate(active.last_working_day)} (${active.notice_period_days} days notice)`}
          actions={
            <div className="inline-actions">
              {active.status !== 'Completed' && active.status !== 'Cancelled' && (
                <button
                  type="button"
                  className="button sm primary"
                  onClick={() => setExitInterviewOpen(true)}
                >
                  <MessageSquareText size={13} /> {active.exitInterview ? 'Update Exit Interview' : 'Pre-Fill Exit Interview'}
                </button>
              )}
              <Pill tone={statusTone(active.status)}>{active.status}</Pill>
            </div>
          }
        >
          <div className="panel-body stack">
            {active.exitInterview && (
              <div className="info-strip">
                <CheckCircle2 size={15} />
                <span>
                  Exit interview feedback submitted ({active.exitInterview.primaryExitReason}). HR will review during final clearance.
                </span>
              </div>
            )}

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                <span>Overall clearance completion</span>
                <strong className="mono">{active.clearedCount}/{active.totalTasks} tasks ({active.progressPct}%)</strong>
              </div>
              <div className="bal-track" style={{ height: 8 }}>
                <div className="bal-fill" style={{ width: `${active.progressPct}%`, background: active.progressPct === 100 ? 'var(--ok)' : 'var(--accent)' }} />
              </div>
            </div>

            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Department</th>
                    <th>Clearance Item</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {active.tasks.map(t => (
                    <tr key={t.id}>
                      <td><strong>{t.department}</strong></td>
                      <td>
                        <div>{t.title}</div>
                        {t.note && <small className="muted">{t.note}</small>}
                      </td>
                      <td><Pill tone={taskTone(t.liveStatus)}>{t.liveStatus}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Panel>
      ) : (
        <Panel
          title="Submit Formal Resignation"
          sub="Submitting your resignation starts a clearance checklist with HR."
        >
          <div className="panel-body stack" style={{ maxWidth: 620 }}>
            <div className="grid g-2">
              <label>
                Requested Last Working Day
                <input type="date" min={new Date().toISOString().slice(0, 10)} value={lwd} onChange={e => setLwd(e.target.value)} required />
              </label>
            </div>
            <label>
              Reason for Resignation
              <textarea
                rows={3}
                minLength={5}
                maxLength={500}
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="Share a brief reason and handover note for HR and your reporting manager…"
              />
            </label>
            <div>
              <button
                type="button"
                className="button danger"
                disabled={busy || reason.trim().length < 5}
                onClick={() => setConfirmOpen(true)}
              >
                <UserMinus size={14} /> Submit Resignation
              </button>
            </div>
          </div>
        </Panel>
      )}

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Resignation Submission"
        sub={`Requested Last Working Day: ${shortDate(lwd)}`}
        footer={
          <>
            <button type="button" className="button" onClick={() => setConfirmOpen(false)}>Cancel</button>
            <button type="button" className="button danger" disabled={busy} onClick={() => void submitResignation()}>
              <AlertTriangle size={14} /> {busy ? 'Submitting…' : 'Confirm & Submit'}
            </button>
          </>
        }
      >
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>
          This will notify HR and initiate your offboarding clearance checklist for last working day <strong>{shortDate(lwd)}</strong>. You can speak with HR if you need to adjust dates or withdraw your resignation.
        </p>
      </Dialog>

      <ExitInterviewModal
        open={exitInterviewOpen}
        mode="employee"
        offboardingCase={active}
        onClose={() => setExitInterviewOpen(false)}
        onSaved={data.reload}
      />
    </div>
  );
}
