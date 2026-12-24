import {
  Archive,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  FileSignature,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { notifyToast } from '../components/Toast';
import { DataGrid, Dialog, ErrorState, Kpis, Loading, PageHeader, Panel, Pill, Tabs, useData } from '../components/ui';
import { useApp } from '../lib/context';
import { dateTime, shortDate } from '../lib/time';

type CompanyPolicy = {
  id: string;
  title: string;
  category: string;
  version: string;
  summary: string | null;
  content: string;
  effective_date: string;
  mandatory: boolean;
  applies_to: 'All' | 'New Hires';
  status: 'Active' | 'Archived';
  targetCount: number;
  acknowledgedCount: number;
  pendingCount: number;
  compliancePct: number;
  updated_at: string;
};

type PoliciesPayload = {
  summary: {
    activePolicies: number;
    mandatoryPolicies: number;
    pendingMandatorySignoffs: number;
    totalAcknowledged: number;
  };
  policies: CompanyPolicy[];
  categories: string[];
};

type PolicyAuditDetail = {
  policy: CompanyPolicy;
  acknowledged: {
    id: string;
    employee_id: string;
    employee_number: string;
    display_name: string;
    email: string;
    signed_name: string;
    ip_address: string | null;
    acknowledged_at: string;
  }[];
  pending: { id: string; employee_number: string; display_name: string; email: string }[];
};

type PreboardingItem = {
  id: string;
  stage: string;
  category: string;
  title: string;
  required: boolean;
  status: 'Pending' | 'Submitted' | 'Verified' | 'Waived';
  employee_note: string | null;
  hr_note: string | null;
  completed_at: string | null;
  verified_at: string | null;
};

type PreboardingEmployee = {
  id: string;
  employee_number: string;
  display_name: string;
  email: string;
  hire_date: string | null;
  initialized: boolean;
  items: PreboardingItem[];
  totalItems: number;
  verifiedItems: number;
  submittedItems: number;
  progressPct: number;
  kycDocs: { total: number; verified: number };
  assignedAssets: number;
  mandatoryPoliciesSigned: number;
  mandatoryPoliciesTotal: number;
};

type PreboardingPayload = {
  summary: {
    trackedEmployees: number;
    fullyOnboarded: number;
    awaitingHrReview: number;
    uninitializedCount: number;
  };
  employees: PreboardingEmployee[];
};

type SelfPolicy = {
  id: string;
  title: string;
  category: string;
  version: string;
  summary: string | null;
  content: string;
  effective_date: string;
  mandatory: boolean;
  acknowledged: boolean;
  signedName: string | null;
  acknowledgedAt: string | null;
};

const itemTone = (s: string) =>
  s === 'Verified' ? 'ok' : s === 'Submitted' ? 'info' : s === 'Waived' ? 'neutral' : 'warn';

export function PoliciesPreboardingPage() {
  const { can } = useApp();
  const canWrite = can('people.write') || can('org.write');

  const [tab, setTab] = useState<'policies' | 'preboarding'>('policies');
  const polData = useData(() => api<PoliciesPayload>('/policies'), []);
  const preData = useData(() => api<PreboardingPayload>('/preboarding'), []);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Policy create/edit modal
  const [polOpen, setPolOpen] = useState(false);
  const [editingPol, setEditingPol] = useState<CompanyPolicy | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Handbook');
  const [version, setVersion] = useState('1.0');
  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [mandatory, setMandatory] = useState(true);
  const [summaryText, setSummaryText] = useState('');
  const [content, setContent] = useState('');

  // Policy Audit modal
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditDetail, setAuditDetail] = useState<PolicyAuditDetail | null>(null);

  // Pre-boarding review modal
  const [reviewEmpId, setReviewEmpId] = useState<string | null>(null);

  const policies = polData.data?.policies || [];
  const polSum = polData.data?.summary || { activePolicies: 0, mandatoryPolicies: 0, pendingMandatorySignoffs: 0, totalAcknowledged: 0 };
  const categories = polData.data?.categories || ['Handbook', 'Code of Conduct', 'IT & Security', 'Leave & Attendance', 'POSH / Compliance', 'Expense Policy', 'Other'];

  const preEmps = preData.data?.employees || [];
  const preSum = preData.data?.summary || { trackedEmployees: 0, fullyOnboarded: 0, awaitingHrReview: 0, uninitializedCount: 0 };
  const reviewEmp = preEmps.find(e => e.id === reviewEmpId) || null;

  function openNewPolicy() {
    setEditingPol(null);
    setTitle('');
    setCategory('Handbook');
    setVersion('1.0');
    setEffectiveDate(new Date().toISOString().slice(0, 10));
    setMandatory(true);
    setSummaryText('');
    setContent('');
    setErr('');
    setPolOpen(true);
  }

  function openEditPolicy(p: CompanyPolicy) {
    setEditingPol(p);
    setTitle(p.title);
    setCategory(p.category);
    setVersion(p.version);
    setEffectiveDate(p.effective_date);
    setMandatory(p.mandatory);
    setSummaryText(p.summary || '');
    setContent(p.content);
    setErr('');
    setPolOpen(true);
  }

  async function savePolicy(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const payload = {
        title: title.trim(),
        category,
        version: version.trim(),
        effectiveDate,
        mandatory,
        summary: summaryText.trim() || null,
        content: content.trim(),
      };
      if (editingPol) {
        await api(`/policies/${editingPol.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        notifyToast(`Updated policy "${payload.title}" (v${payload.version}).`, 'ok');
      } else {
        await api('/policies', { method: 'POST', body: JSON.stringify(payload) });
        notifyToast(`Published policy "${payload.title}" (v${payload.version}).`, 'ok');
      }
      setPolOpen(false);
      await Promise.all([polData.reload(), preData.reload()]);
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleArchivePolicy(p: CompanyPolicy) {
    const next = p.status === 'Active' ? 'Archived' : 'Active';
    setBusy(true);
    try {
      await api(`/policies/${p.id}`, { method: 'PATCH', body: JSON.stringify({ status: next }) });
      notifyToast(`Policy "${p.title}" marked ${next}.`, 'info');
      await polData.reload();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function openAudit(policyId: string) {
    setAuditOpen(true);
    setAuditLoading(true);
    setAuditDetail(null);
    try {
      const res = await api<PolicyAuditDetail>(`/policies/${policyId}/acknowledgements`);
      setAuditDetail(res);
    } catch (ex) {
      notifyToast((ex as Error).message, 'bad');
      setAuditOpen(false);
    } finally {
      setAuditLoading(false);
    }
  }

  async function sendReminder(p: { id: string; title: string }) {
    setBusy(true);
    try {
      const res = await api<{ pendingCount: number; notified: boolean }>(`/policies/${p.id}/remind`, { method: 'POST', body: '{}' });
      notifyToast(
        res.notified
          ? `Dispatched sign-off reminder to ${res.pendingCount} pending employee(s) for "${p.title}".`
          : `All active employees have already signed "${p.title}".`,
        res.notified ? 'ok' : 'info'
      );
    } catch (ex) {
      notifyToast((ex as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function initChecklist(empId: string) {
    setBusy(true);
    try {
      await api(`/preboarding/${empId}/initialize`, { method: 'POST', body: '{}' });
      notifyToast('Pre-boarding & Day-1 checklist initialized.', 'ok');
      await preData.reload();
      setReviewEmpId(empId);
    } catch (ex) {
      notifyToast((ex as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function updatePreItem(itemId: string, status: 'Pending' | 'Verified' | 'Waived') {
    setBusy(true);
    try {
      await api(`/preboarding/items/${itemId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      notifyToast(`Onboarding item marked ${status.toLowerCase()}.`, 'ok');
      await preData.reload();
    } catch (ex) {
      notifyToast((ex as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Policies & Pre-Boarding Compliance"
        tag="Governance"
        sub="Publish versioned employee handbooks with timestamped digital sign-offs and track pre-joining through Day-1 onboarding readiness."
        actions={
          <>
            <button type="button" className="button" onClick={() => void Promise.all([polData.reload(), preData.reload()])}>
              <RefreshCw size={14} /> Refresh
            </button>
            {canWrite && (
              <button type="button" className="button primary" onClick={openNewPolicy}>
                <Plus size={14} /> New Policy / Handbook
              </button>
            )}
          </>
        }
      />

      {err && <div className="alert error" role="alert">{err}</div>}

      <Tabs
        value={tab}
        onChange={setTab}
        label="Policies and pre-boarding sections"
        items={[
          { id: 'policies', label: `Company Policies & Sign-Offs (${polSum.activePolicies})`, icon: FileSignature },
          { id: 'preboarding', label: `Pre-Boarding & Day-1 Checklists (${preSum.trackedEmployees})`, icon: ClipboardCheck },
        ]}
      />

      {tab === 'policies' && (
        <div className="stack">
          <Kpis
            label="Policy sign-off overview"
            items={[
              { label: 'Active policies', value: polSum.activePolicies, tone: 'info', sub: 'Visible in employee vault', icon: FileText },
              { label: 'Mandatory policies', value: polSum.mandatoryPolicies, tone: 'violet', sub: 'Require digital sign-off', icon: ShieldCheck },
              { label: 'Pending sign-offs', value: polSum.pendingMandatorySignoffs, tone: polSum.pendingMandatorySignoffs ? 'warn' : 'ok', sub: 'Mandatory items unsigned', icon: Clock3 },
              { label: 'Total signed', value: polSum.totalAcknowledged, tone: 'ok', sub: 'Timestamped e-signatures', icon: CheckCircle2 },
            ]}
          />

          <Panel
            title="Versioned policies & handbooks"
            sub="Updating a policy version automatically prompts employees to re-acknowledge the latest revision."
          >
            {polData.loading ? (
              <Loading rows={4} />
            ) : polData.error ? (
              <ErrorState error={polData.error} retry={polData.reload} />
            ) : (
              <DataGrid
                label="Company policies"
                rows={policies}
                rowKey={p => p.id}
                empty="No company policies published yet. Click New Policy / Handbook to publish your Employee Handbook, Code of Conduct, or IT Security Policy."
                exportTitle="Company Policies & Sign-Off Compliance"
                exportFilename="company-policies-compliance"
                columns={[
                  {
                    id: 'title',
                    label: 'Policy',
                    sortBy: p => p.title,
                    exportValue: p => `${p.title} (v${p.version})`,
                    render: p => (
                      <div>
                        <strong>{p.title}</strong>
                        <small className="muted" style={{ display: 'block' }}>
                          {p.category} · Effective {shortDate(p.effective_date)}
                        </small>
                      </div>
                    ),
                  },
                  {
                    id: 'ver',
                    label: 'Version',
                    exportValue: p => `v${p.version}`,
                    render: p => (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <Pill tone="info">v{p.version}</Pill>
                        {p.mandatory && <Pill tone="warn">Mandatory</Pill>}
                        {p.status === 'Archived' && <Pill tone="neutral">Archived</Pill>}
                      </div>
                    ),
                  },
                  {
                    id: 'comp',
                    label: 'Sign-Off Compliance',
                    sortBy: p => p.compliancePct,
                    exportValue: p => `${p.acknowledgedCount}/${p.targetCount} (${p.compliancePct}%)`,
                    render: p => (
                      <div style={{ minWidth: 140 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                          <span className="mono">{p.acknowledgedCount}/{p.targetCount} signed</span>
                          <strong className="mono">{p.compliancePct}%</strong>
                        </div>
                        <div className="bal-track" style={{ height: 6 }}>
                          <div className="bal-fill" style={{ width: `${p.compliancePct}%`, background: p.compliancePct === 100 ? 'var(--ok)' : 'var(--accent)' }} />
                        </div>
                      </div>
                    ),
                  },
                  {
                    id: 'act',
                    label: '',
                    render: p => (
                      <span className="inline-actions">
                        <button type="button" className="button sm" onClick={() => void openAudit(p.id)}>
                          <Users size={12} /> Audit Trail
                        </button>
                        {canWrite && p.status === 'Active' && p.pendingCount > 0 && (
                          <button type="button" className="button sm" disabled={busy} onClick={() => void sendReminder(p)}>
                            <Bell size={12} /> Remind ({p.pendingCount})
                          </button>
                        )}
                        {canWrite && (
                          <>
                            <button type="button" className="button sm ghost" onClick={() => openEditPolicy(p)}>
                              <Pencil size={12} /> Edit
                            </button>
                            <button type="button" className="button sm ghost" disabled={busy} onClick={() => void toggleArchivePolicy(p)} title={p.status === 'Active' ? 'Archive policy' : 'Reactivate policy'}>
                              <Archive size={12} />
                            </button>
                          </>
                        )}
                      </span>
                    ),
                  },
                ]}
              />
            )}
          </Panel>
        </div>
      )}

      {tab === 'preboarding' && (
        <div className="stack">
          <Kpis
            label="Pre-boarding readiness"
            items={[
              { label: 'Tracked hires', value: preSum.trackedEmployees, tone: 'info', sub: 'Active onboarding checklists', icon: Users },
              { label: 'Fully onboarded', value: preSum.fullyOnboarded, tone: 'ok', sub: '100% tasks verified', icon: CheckCircle2 },
              { label: 'Awaiting HR review', value: preSum.awaitingHrReview, tone: preSum.awaitingHrReview ? 'warn' : 'ok', sub: 'Submitted by employees', icon: ClipboardCheck },
              { label: 'Uninitialized', value: preSum.uninitializedCount, tone: 'neutral', sub: 'Legacy employees without list', icon: Clock3 },
            ]}
          />

          <Panel
            title="Employee pre-joining & Day-1 readiness"
            sub="New hires receive a 6-step checklist automatically upon creation. Signing all mandatory policies auto-verifies Policy Sign-Off."
          >
            {preData.loading ? (
              <Loading rows={4} />
            ) : preData.error ? (
              <ErrorState error={preData.error} retry={preData.reload} />
            ) : (
              <DataGrid
                label="Pre-boarding checklists"
                rows={preEmps}
                rowKey={e => e.id}
                empty="No active employees found."
                exportTitle="Employee Pre-Boarding & Day-1 Readiness"
                exportFilename="preboarding-readiness"
                columns={[
                  {
                    id: 'emp',
                    label: 'Employee',
                    sortBy: e => e.display_name,
                    exportValue: e => `${e.display_name} (${e.employee_number})`,
                    render: e => (
                      <div>
                        <strong>{e.display_name}</strong>
                        <small className="mono muted" style={{ display: 'block' }}>
                          {e.employee_number}{e.hire_date ? ` · Joined ${shortDate(e.hire_date)}` : ''}
                        </small>
                      </div>
                    ),
                  },
                  {
                    id: 'signals',
                    label: 'Live Readiness Signals',
                    exportValue: e => `KYC ${e.kycDocs.verified}/${e.kycDocs.total} | Policies ${e.mandatoryPoliciesSigned}/${e.mandatoryPoliciesTotal} | Assets ${e.assignedAssets}`,
                    render: e => (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        <Pill tone={e.kycDocs.verified > 0 ? 'ok' : 'neutral'}>KYC {e.kycDocs.verified}/{e.kycDocs.total}</Pill>
                        <Pill tone={e.mandatoryPoliciesTotal === 0 || e.mandatoryPoliciesSigned >= e.mandatoryPoliciesTotal ? 'ok' : 'warn'}>
                          Policies {e.mandatoryPoliciesSigned}/{e.mandatoryPoliciesTotal}
                        </Pill>
                        <Pill tone={e.assignedAssets > 0 ? 'info' : 'neutral'}>Assets {e.assignedAssets}</Pill>
                      </div>
                    ),
                  },
                  {
                    id: 'prog',
                    label: 'Checklist Progress',
                    sortBy: e => e.progressPct,
                    exportValue: e => (e.initialized ? `${e.progressPct}% (${e.verifiedItems}/${e.totalItems})` : 'Not initialized'),
                    render: e =>
                      e.initialized ? (
                        <div style={{ minWidth: 120 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                            <span className="mono">{e.verifiedItems}/{e.totalItems}{e.submittedItems > 0 ? ` · ${e.submittedItems} to review` : ''}</span>
                            <strong className="mono">{e.progressPct}%</strong>
                          </div>
                          <div className="bal-track" style={{ height: 6 }}>
                            <div className="bal-fill" style={{ width: `${e.progressPct}%`, background: e.progressPct === 100 ? 'var(--ok)' : 'var(--accent)' }} />
                          </div>
                        </div>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>Not initialized</span>
                      ),
                  },
                  {
                    id: 'act',
                    label: '',
                    render: e =>
                      e.initialized ? (
                        <button type="button" className="button sm primary" onClick={() => setReviewEmpId(e.id)}>
                          <ClipboardCheck size={12} /> Review Checklist
                        </button>
                      ) : canWrite ? (
                        <button type="button" className="button sm" disabled={busy} onClick={() => void initChecklist(e.id)}>
                          <Plus size={12} /> Initialize Checklist
                        </button>
                      ) : null,
                  },
                ]}
              />
            )}
          </Panel>
        </div>
      )}

      {/* Create / Edit Policy Modal */}
      <Dialog
        wide
        open={polOpen}
        onClose={() => setPolOpen(false)}
        title={editingPol ? `Edit Policy · ${editingPol.title}` : 'Publish Company Policy / Handbook'}
        sub={editingPol ? 'Bumping the Version number (e.g. 1.0 → 2.0) requires all active employees to digitally re-sign.' : 'Employees will review the full text and sign digitally with timestamp and IP audit logging.'}
        footer={
          <>
            <button type="button" className="button" onClick={() => setPolOpen(false)}>Cancel</button>
            <button className="button primary" form="policy-form" disabled={busy}>
              <FileSignature size={14} /> {busy ? 'Saving…' : editingPol ? 'Save Policy Revision' : 'Publish Policy'}
            </button>
          </>
        }
      >
        <form id="policy-form" onSubmit={savePolicy} className="stack">
          <div className="grid g-2">
            <label>
              Policy Title
              <input required minLength={2} maxLength={180} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Employee Handbook 2026" />
            </label>
            <label>
              Category
              <select value={category} onChange={e => setCategory(e.target.value)}>
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>
          <div className="grid g-2">
            <label>
              Version
              <input required minLength={1} maxLength={24} value={version} onChange={e => setVersion(e.target.value)} placeholder="1.0" />
            </label>
            <label>
              Effective Date
              <input type="date" required value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)} />
            </label>
          </div>
          <label>
            Short Summary (optional)
            <input maxLength={400} value={summaryText} onChange={e => setSummaryText(e.target.value)} placeholder="Key workplace standards, working hours, leave & conduct guidelines." />
          </label>
          <label>
            Full Policy Text
            <textarea required minLength={10} maxLength={20000} rows={8} value={content} onChange={e => setContent(e.target.value)} placeholder="Paste or draft the full company policy document here…" />
          </label>
          <label className="chk-inline">
            <input type="checkbox" checked={mandatory} onChange={e => setMandatory(e.target.checked)} />
            Mandatory sign-off required from all active employees
          </label>
        </form>
      </Dialog>

      {/* Sign-Off Audit Trail Dialog */}
      <Dialog
        wide
        open={auditOpen}
        onClose={() => setAuditOpen(false)}
        title={auditDetail ? `Sign-Off Audit Trail · ${auditDetail.policy.title} (v${auditDetail.policy.version})` : 'Sign-Off Audit Trail'}
        sub={auditDetail ? `${auditDetail.acknowledged.length} signed · ${auditDetail.pending.length} pending` : ''}
        footer={
          <>
            <button type="button" className="button" onClick={() => setAuditOpen(false)}>Close</button>
            {canWrite && auditDetail && auditDetail.pending.length > 0 && (
              <button type="button" className="button primary" disabled={busy} onClick={() => void sendReminder(auditDetail.policy)}>
                <Bell size={14} /> Send Reminder to {auditDetail.pending.length} Pending
              </button>
            )}
          </>
        }
      >
        {auditLoading ? (
          <Loading rows={4} />
        ) : auditDetail ? (
          <div className="stack" style={{ gap: 16 }}>
            <div>
              <strong style={{ display: 'block', marginBottom: 6, fontSize: 13 }}>Digitally Signed ({auditDetail.acknowledged.length})</strong>
              {auditDetail.acknowledged.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Signed Name</th>
                        <th>Signed At</th>
                        <th>IP Address</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditDetail.acknowledged.map(a => (
                        <tr key={a.id}>
                          <td><strong>{a.display_name}</strong> <small className="mono muted">({a.employee_number})</small></td>
                          <td>{a.signed_name}</td>
                          <td className="mono">{dateTime(a.acknowledged_at)}</td>
                          <td className="mono muted">{a.ip_address || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>No employees have signed this version yet.</p>
              )}
            </div>

            <div>
              <strong style={{ display: 'block', marginBottom: 6, fontSize: 13 }}>Pending Sign-Off ({auditDetail.pending.length})</strong>
              {auditDetail.pending.length ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {auditDetail.pending.map(emp => (
                    <Pill key={emp.id} tone="warn">{emp.display_name} ({emp.employee_number})</Pill>
                  ))}
                </div>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>100% of active employees have acknowledged this policy.</p>
              )}
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* Pre-Boarding Checklist Review Dialog */}
      <Dialog
        wide
        open={Boolean(reviewEmp)}
        onClose={() => setReviewEmpId(null)}
        title={reviewEmp ? `Pre-Boarding Checklist · ${reviewEmp.display_name}` : 'Pre-Boarding Checklist'}
        sub={reviewEmp ? `${reviewEmp.employee_number} · ${reviewEmp.verifiedItems}/${reviewEmp.totalItems} verified (${reviewEmp.progressPct}%)` : ''}
        footer={<button type="button" className="button primary" onClick={() => setReviewEmpId(null)}>Done</button>}
      >
        {reviewEmp && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Task</th>
                  <th>Status</th>
                  {canWrite && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {reviewEmp.items.map(it => (
                  <tr key={it.id}>
                    <td><Pill tone="neutral">{it.stage}</Pill></td>
                    <td>
                      <strong>{it.category}</strong>
                      <div style={{ fontSize: 12.5 }}>{it.title}</div>
                      {it.employee_note && <small className="muted">Employee note: {it.employee_note}</small>}
                    </td>
                    <td><Pill tone={itemTone(it.status)}>{it.status}</Pill></td>
                    {canWrite && (
                      <td>
                        <span className="inline-actions">
                          {it.status !== 'Verified' && (
                            <button type="button" className="button sm primary" disabled={busy} onClick={() => void updatePreItem(it.id, 'Verified')}>Verify</button>
                          )}
                          {it.status !== 'Waived' && (
                            <button type="button" className="button sm ghost" disabled={busy} onClick={() => void updatePreItem(it.id, 'Waived')}>Waive</button>
                          )}
                          {it.status !== 'Pending' && (
                            <button type="button" className="button sm ghost" disabled={busy} onClick={() => void updatePreItem(it.id, 'Pending')}>Reopen</button>
                          )}
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Dialog>
    </>
  );
}

export function MyPoliciesAndOnboardingPanel() {
  const polData = useData(() => api<{ employee: { display_name: string }; pendingMandatoryCount: number; items: SelfPolicy[] }>('/self/policies'), []);
  const preData = useData(() => api<{ employee: { display_name: string }; items: PreboardingItem[]; progressPct: number; pendingCount: number }>('/self/preboarding'), []);

  const [viewing, setViewing] = useState<SelfPolicy | null>(null);
  const [signedName, setSignedName] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const policies = polData.data?.items || [];
  const preItems = preData.data?.items || [];

  function openPolicy(p: SelfPolicy) {
    setViewing(p);
    setSignedName(polData.data?.employee?.display_name || '');
    setConfirmed(false);
    setErr('');
  }

  async function signPolicy(e: FormEvent) {
    e.preventDefault();
    if (!viewing) return;
    setBusy(true);
    setErr('');
    try {
      await api(`/self/policies/${viewing.id}/acknowledge`, {
        method: 'POST',
        body: JSON.stringify({ version: viewing.version, signedName: signedName.trim(), confirmed: true }),
      });
      setViewing(null);
      notifyToast(`Digitally signed "${viewing.title}" (v${viewing.version}).`, 'ok');
      await Promise.all([polData.reload(), preData.reload()]);
    } catch (ex) {
      setErr((ex as Error).message);
      await polData.reload();
    } finally {
      setBusy(false);
    }
  }

  async function submitPreItem(itemId: string) {
    setBusy(true);
    try {
      await api(`/self/preboarding/${itemId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Completed via self-service portal' }),
      });
      notifyToast('Marked completed and sent to HR for verification.', 'ok');
      await preData.reload();
    } catch (ex) {
      notifyToast((ex as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Panel
        title="Company Policies & Digital Sign-Off"
        sub="Review official handbooks and policies. Digital sign-offs record your name and timestamp for compliance."
        actions={
          polData.data?.pendingMandatoryCount ? (
            <Pill tone="warn">{polData.data.pendingMandatoryCount} mandatory pending</Pill>
          ) : (
            <Pill tone="ok">All mandatory signed</Pill>
          )
        }
      >
        {polData.loading ? (
          <Loading rows={3} />
        ) : polData.error ? (
          <ErrorState error={polData.error} retry={polData.reload} />
        ) : (
          <DataGrid
            label="My company policies"
            rows={policies}
            rowKey={p => p.id}
            empty="No active company policies have been published yet."
            columns={[
              {
                id: 'title',
                label: 'Policy',
                render: p => (
                  <div>
                    <strong>{p.title}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {p.category} · v{p.version} · Effective {shortDate(p.effective_date)}
                    </small>
                  </div>
                ),
              },
              {
                id: 'req',
                label: 'Requirement',
                render: p => <Pill tone={p.mandatory ? 'warn' : 'neutral'}>{p.mandatory ? 'Mandatory' : 'Reference'}</Pill>,
              },
              {
                id: 'status',
                label: 'Sign-Off Status',
                render: p =>
                  p.acknowledged ? (
                    <div>
                      <Pill tone="ok">Signed</Pill>
                      <small className="mono muted" style={{ display: 'block' }}>{dateTime(p.acknowledgedAt)}</small>
                    </div>
                  ) : (
                    <Pill tone={p.mandatory ? 'bad' : 'neutral'}>{p.mandatory ? 'Action Required' : 'Unread'}</Pill>
                  ),
              },
              {
                id: 'act',
                label: '',
                render: p => (
                  <button type="button" className={`button sm ${p.acknowledged ? '' : 'primary'}`} onClick={() => openPolicy(p)}>
                    <FileSignature size={12} /> {p.acknowledged ? 'View Signed Copy' : 'Review & Sign'}
                  </button>
                ),
              },
            ]}
          />
        )}
      </Panel>

      <Panel
        title="My Pre-Joining & Day-1 Onboarding Checklist"
        sub="Track your joining tasks and mark completed items for HR verification."
        actions={preData.data ? <Pill tone={preData.data.progressPct === 100 ? 'ok' : 'info'}>{preData.data.progressPct}% Complete</Pill> : undefined}
      >
        {preData.loading ? (
          <Loading rows={3} />
        ) : preData.error ? (
          <ErrorState error={preData.error} retry={preData.reload} />
        ) : preItems.length === 0 ? (
          <div className="panel-body">
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>No pre-boarding checklist items assigned to your profile.</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Task</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {preItems.map(it => (
                  <tr key={it.id}>
                    <td><Pill tone="neutral">{it.stage}</Pill></td>
                    <td>
                      <strong>{it.category}</strong>
                      <div style={{ fontSize: 12.5 }}>{it.title}</div>
                    </td>
                    <td><Pill tone={itemTone(it.status)}>{it.status}</Pill></td>
                    <td>
                      {it.status === 'Pending' ? (
                        <button type="button" className="button sm primary" disabled={busy} onClick={() => void submitPreItem(it.id)}>
                          <CheckCircle2 size={12} /> Mark Completed
                        </button>
                      ) : (
                        <small className="muted">{it.status === 'Verified' ? 'Verified by HR' : it.status === 'Submitted' ? 'Awaiting HR review' : 'Waived'}</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Dialog
        wide
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing ? `${viewing.title} (v${viewing.version})` : 'Policy Document'}
        sub={viewing ? `${viewing.category} · Effective ${shortDate(viewing.effective_date)}` : ''}
        footer={
          <>
            <button type="button" className="button" onClick={() => setViewing(null)}>Close</button>
            {viewing && !viewing.acknowledged && (
              <button className="button primary" form="self-sign-policy" disabled={busy || !confirmed || signedName.trim().length < 2}>
                <FileSignature size={14} /> {busy ? 'Signing…' : 'Sign & Acknowledge'}
              </button>
            )}
          </>
        }
      >
        {viewing && (
          <div className="stack" style={{ gap: 14 }}>
            {err && <div className="alert error" role="alert">{err}</div>}
            {viewing.summary && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{viewing.summary}</p>}
            <div
              style={{
                border: '1px solid var(--line)',
                borderRadius: 10,
                padding: 16,
                background: 'var(--surface-2)',
                maxHeight: 320,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                fontSize: 13.5,
                lineHeight: 1.65,
              }}
            >
              {viewing.content}
            </div>

            {viewing.acknowledged ? (
              <div className="alert" role="status">
                Digitally signed as <strong>{viewing.signedName}</strong> on <span className="mono">{dateTime(viewing.acknowledgedAt)}</span>.
              </div>
            ) : (
              <form id="self-sign-policy" onSubmit={signPolicy} className="stack">
                <label>
                  Type your full legal name as digital signature
                  <input required minLength={2} maxLength={150} value={signedName} onChange={e => setSignedName(e.target.value)} placeholder="Your full name" />
                </label>
                <label className="chk-inline">
                  <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                  I confirm that I have read, understood, and agree to abide by <strong>{viewing.title} (v{viewing.version})</strong>.
                </label>
              </form>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
