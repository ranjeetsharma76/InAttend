import {DigestPreview} from './digest/DigestPreview';
import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Clock3,
  Code2,
  Copy,
  Eye,
  Mail,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  Webhook,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../api';
import { DataGrid, Dialog, ErrorState, Kpis, Loading, PageHeader, Panel, Pill, Tabs, useData } from '../components/ui';
import { InAttendLogo } from '../components/brand/InAttendLogo';
import { useApp } from '../lib/context';
import { dateTime } from '../lib/time';

type ChannelKind = 'smtp' | 'slack' | 'whatsapp' | 'webhook';
type ScreenTab = 'channels' | 'routing' | 'automation' | 'deliveries';

type SchedulerPayload = {
  config: {
    digestEnabled: boolean;
    digestHourUtc: number;
    digestWeekdaysOnly: boolean;
    slaThresholdHours: number;
    lastDigestRunAt: string | null;
    deviceMonitorEnabled: boolean;
    deviceOfflineMinutes: number;
    kioskOfflineMinutes: number;
    lastDeviceCheckAt: string | null;
  };
  slaSnapshot: {
    slaHours: number;
    cutoffIso: string;
    pendingTotal: number;
    overdueTotal: number;
    buckets: {
      leave: { pending: number; overdue: number };
      regularization: { pending: number; overdue: number };
      expenses: { pending: number; overdue: number };
      compensation: { pending: number; overdue: number };
    };
  };
  hardware: {
    checkedAt: string;
    deviceOfflineMinutes: number;
    kioskOfflineMinutes: number;
    devicesOnline: number;
    devicesOffline: number;
    kiosksOnline: number;
    kiosksOffline: number;
    devices: { id: string; code: string; name: string; vendor: string; siteName: string; lastHeartbeatAt: string | null; status: 'Online' | 'Offline' }[];
    kiosks: { id: string; siteId: string; siteName: string; siteCode: string; terminalLabel: string; lastSeenAt: string; status: 'Online' | 'Offline' }[];
  };
};

type Channel = {
  id: string;
  name: string;
  kind: ChannelKind;
  status: 'Active' | 'Paused' | string;
  config: {
    url?: string;
    hasSecret?: boolean;
    host?: string;
    port?: number;
    secure?: boolean;
    user?: string;
    fromAddress?: string;
    hasPassword?: boolean;
    channelLabel?: string;
    phoneNumberId?: string;
    defaultRecipient?: string;
    hasToken?: boolean;
  };
  createdAt: string;
  updatedAt: string;
};

type Rule = {
  id: string;
  channelId: string;
  channelName: string;
  channelKind: string;
  eventType: string;
  enabled: boolean;
  thresholdValue: number;
  recipients: string;
  lastRunAt: string | null;
};

type Delivery = {
  id: string;
  channelId?: string;
  ruleId?: string | null;
  channelName: string;
  channelKind: string;
  eventType: string;
  status: string;
  detail: string;
  summary: string;
  createdAt: string;
};

type VerifySmtpResult = {
  ok: boolean;
  latencyMs: number;
  host: string;
  port: number;
  secure: boolean;
  detail: string;
};

type TestDispatchResult = {
  id: string;
  status: string;
  detail: string;
  latencyMs?: number;
  eventType?: string;
  subject?: string;
  summary?: string;
};

const KIND_LABELS: Record<ChannelKind, string> = {
  smtp: 'SMTP Email',
  slack: 'Slack Webhook',
  whatsapp: 'WhatsApp Business',
  webhook: 'HTTPS Webhook',
};

type EventCatalogItem = {
  key: string;
  label: string;
  category: 'transactional' | 'scheduled';
  trigger: string;
  sampleSubject: string;
  sampleSummary: string;
  samplePayload: Record<string, unknown>;
};

const EVENT_CATALOG: EventCatalogItem[] = [
  {
    key: 'leave_decision',
    label: 'Leave approved or rejected',
    category: 'transactional',
    trigger: 'Fires immediately when a manager or HR approves or rejects a leave request.',
    sampleSubject: 'Leave Approved: Ananya Rao (2026-12-18 to 2026-12-19)',
    sampleSummary: "Ananya Rao's 2-day Earned Leave request (2026-12-18 to 2026-12-19) was approved.",
    samplePayload: { employee: 'Ananya Rao', leaveType: 'Earned Leave', days: 2, decision: 'Approved' },
  },
  {
    key: 'roster_published',
    label: 'Shift roster published',
    category: 'transactional',
    trigger: 'Fires when a manager or Attendance Admin publishes weekly or monthly shift schedules.',
    sampleSubject: 'Shift Roster Published: Bengaluru HQ (Dec 2026)',
    sampleSummary: '18 shift assignments published for Bengaluru HQ for Week 51 (14 Dec – 20 Dec 2026).',
    samplePayload: { site: 'Bengaluru HQ', assignments: 18, period: '2026-12-14 to 2026-12-20' },
  },
  {
    key: 'payslip_published',
    label: 'Payslip run published',
    category: 'transactional',
    trigger: 'Fires automatically when HR publishes a monthly salary pay run and unlocks payslips.',
    sampleSubject: 'Payslips Published: November 2026 Pay Run',
    sampleSummary: 'Monthly payslips for November 2026 are now ready to view and download in My Payslips.',
    samplePayload: { period: '2026-11', employeesNotified: 48, currency: 'INR' },
  },
  {
    key: 'expense_decision',
    label: 'Expense claim decided',
    category: 'transactional',
    trigger: 'Fires when a manager or Finance approves or rejects an employee expense reimbursement.',
    sampleSubject: 'Expense Claim Approved: ₹4,850 Client Travel',
    sampleSummary: 'Expense claim EXP-2026-104 (₹4,850) was approved and queued for reimbursement.',
    samplePayload: { claimNumber: 'EXP-2026-104', amount: 4850, currency: 'INR', decision: 'Approved' },
  },
  {
    key: 'onboarding_welcome',
    label: 'Employee onboarding welcome',
    category: 'transactional',
    trigger: 'Fires when HR creates a new self-service login account during employee onboarding.',
    sampleSubject: 'Welcome to InAttend — Account Ready (EMP-1084)',
    sampleSummary: 'Self-service account created for Rohan Mehta (username: rohan.mehta). Sign in and set your password.',
    samplePayload: { employeeNumber: 'EMP-1084', username: 'rohan.mehta', role: 'employee' },
  },
  {
    key: 'approval_escalated',
    label: 'Approval SLA escalated to L2',
    category: 'transactional',
    trigger: 'Fires when an unactioned L1 leave, expense, or advance request breaches its SLA window.',
    sampleSubject: 'Approval SLA Escalated to L2 (48h Threshold)',
    sampleSummary: 'High-value expense claim exceeded the 48h L1 SLA and was escalated to Finance Approver.',
    samplePayload: { module: 'expenses', slaHours: 48, escalatedTo: 'L2 Finance' },
  },
  {
    key: 'offboarding_initiated',
    label: 'Employee exit / offboarding initiated',
    category: 'transactional',
    trigger: 'Fires immediately when an employee submits resignation or HR initiates an offboarding clearance case.',
    sampleSubject: 'Exit Initiated: Vikram Joshi (EMP-1042)',
    sampleSummary: 'Resignation offboarding started for Vikram Joshi. Last working day: 2027-01-12 (30d notice). Clearance checklist is active.',
    samplePayload: { employeeNumber: 'EMP-1042', exitType: 'Resignation', lastWorkingDay: '2027-01-12' },
  },
  {
    key: 'policy_signoff_reminder',
    label: 'Mandatory policy sign-off reminder',
    category: 'transactional',
    trigger: 'Fires when HR sends a reminder to employees with unsigned mandatory handbooks or policies.',
    sampleSubject: 'Action Required: Sign "Employee Handbook 2026" (v2.0)',
    sampleSummary: '5 employee(s) have pending digital sign-off for "Employee Handbook 2026".',
    samplePayload: { title: 'Employee Handbook 2026', version: '2.0', pendingCount: 5 },
  },
  {
    key: 'pending_approvals_digest',
    label: 'Pending approvals & SLA digest',
    category: 'scheduled',
    trigger: 'Runs daily on schedule or on demand covering pending & SLA-overdue Leave, Regularization, Expenses, and Compensation Revisions.',
    sampleSubject: 'Pending Approvals & SLA Digest (9 pending, 3 overdue)',
    sampleSummary: '9 pending approval(s): 4 leave, 2 regularization, 2 expenses, 1 compensation revision (3 past 48h SLA).',
    samplePayload: { pendingTotal: 9, overdueTotal: 3, pendingLeave: 4, pendingRegularizations: 2, pendingExpenses: 2, pendingCompRevisions: 1 },
  },
  {
    key: 'missing_punch_reminder',
    label: 'Missing clock-out reminder',
    category: 'scheduled',
    trigger: 'Runs during scheduled checks when employees have clocked in without a matching clock-out.',
    sampleSubject: 'Missing Clock-Out Reminder',
    sampleSummary: '3 employee(s) clocked in today without a clock-out punch recorded yet.',
    samplePayload: { missingOutCount: 3, date: '2026-12-13' },
  },
  {
    key: 'stale_biometric_device',
    label: 'Biometric terminal offline alert',
    category: 'scheduled',
    trigger: 'Fires automatically when any registered site biometric terminal misses heartbeats beyond the configured threshold.',
    sampleSubject: 'Biometric Terminal Offline Alert (1 offline)',
    sampleSummary: '1 biometric terminal (Gate-B Matrix Cosec) has missed heartbeats for >60 min.',
    samplePayload: { staleCount: 1, thresholdMinutes: 60, devices: ['Gate-B Matrix Cosec'] },
  },
  {
    key: 'kiosk_terminal_offline',
    label: 'Site kiosk terminal offline alert',
    category: 'scheduled',
    trigger: 'Fires automatically when any active tablet/web Site Kiosk terminal stops sending live heartbeats.',
    sampleSubject: 'Site Kiosk Offline Alert (1 offline)',
    sampleSummary: '1 site kiosk terminal (Plant-2 · Web Site Kiosk) has missed check-in for >30 min.',
    samplePayload: { offlineCount: 1, thresholdMinutes: 30, kiosks: ['Plant-2 · Web Site Kiosk'] },
  },
];

const EVENT_MAP = Object.fromEntries(EVENT_CATALOG.map(e => [e.key, e]));

const EVENT_LABELS: Record<string, string> = {
  ...Object.fromEntries(EVENT_CATALOG.map(e => [e.key, e.label])),
  'alert.test': 'Live delivery connection test',
};

const SMTP_PRESETS = [
  { id: 'o365', label: 'Microsoft 365', host: 'smtp.office365.com', port: 587, secure: false },
  { id: 'google', label: 'Google Workspace', host: 'smtp.gmail.com', port: 587, secure: false },
  { id: 'ses', label: 'Amazon SES', host: 'email-smtp.ap-south-1.amazonaws.com', port: 587, secure: false },
  { id: 'sendgrid', label: 'SendGrid', host: 'smtp.sendgrid.net', port: 587, secure: false },
  { id: 'postmark', label: 'Postmark', host: 'smtp.postmarkapp.com', port: 587, secure: false },
  { id: 'smtps', label: 'Implicit TLS (465)', host: '', port: 465, secure: true },
] as const;

const HMAC_VERIFY_SNIPPET = `import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyInAttendSignature(rawBody, headerSig, secret) {
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(headerSig || ''), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}`;

function channelIcon(kind: ChannelKind) {
  if (kind === 'smtp') return Mail;
  if (kind === 'slack') return MessageSquare;
  if (kind === 'whatsapp') return Smartphone;
  return Webhook;
}

function PayloadPreviewBox({
  kind,
  eventKey,
  recipient,
  fromAddress,
  channelLabel,
  signed,
}: {
  kind: ChannelKind;
  eventKey: string;
  recipient?: string;
  fromAddress?: string;
  channelLabel?: string;
  signed?: boolean;
}) {
  const { companyName } = useApp();
  const item = EVENT_MAP[eventKey];
  const companyLabel = companyName || 'Organization';
  const subject = item ? item.sampleSubject : 'Live delivery connection test';
  const summary = item
    ? item.sampleSummary
    : 'Connection verified from InAttend. Outbound delivery is ready for automated workflows.';
  const payload = item
    ? item.samplePayload
    : { triggeredBy: 'admin', testedAt: '2026-12-13T10:30:00.000Z', environment: 'production' };

  if (kind === 'smtp') {
    return (
      <div className="delivery-preview-card">
        <div className="delivery-preview-meta">
          <span><strong>From:</strong> {fromAddress || 'inattend@company.com'}</span>
          <span><strong>To:</strong> {recipient || 'employee@company.com'}</span>
          <span><strong>Subject:</strong> [{companyLabel}] {subject}</span>
        </div>
        <div className="delivery-email-body">
          <div className="delivery-email-arc-head">
            <div className="delivery-email-arc-brand">
              <InAttendLogo variant="icon" size={24} />
              <div>
                <strong>{companyLabel}</strong>
                <span>Workforce &amp; Attendance</span>
              </div>
            </div>
            <span className="delivery-email-arc-badge">NOTIFICATION</span>
          </div>
          <h4>{subject}</h4>
          <p>{summary}</p>
          <div className="delivery-email-foot">
            Event: <code className="mono">{eventKey}</code> · Delivered via Verified Time-Arc SMTP template
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'slack') {
    return (
      <div className="delivery-preview-card">
        <div className="delivery-preview-meta">
          <span><strong>Slack Block Kit</strong> · {channelLabel || '#hr-notifications'}</span>
          <span className="mono">POST HTTPS</span>
        </div>
        <div className="delivery-slack-msg">
          <div className="delivery-slack-sender">
            <strong>InAttend</strong>
            <span className="muted">APP · Just now</span>
          </div>
          <div className="delivery-slack-head">{subject}</div>
          <p className="delivery-slack-text">{summary}</p>
          <div className="delivery-slack-ctx mono">Event: {eventKey} · Live Webhook</div>
        </div>
      </div>
    );
  }

  if (kind === 'whatsapp') {
    return (
      <div className="delivery-preview-card">
        <div className="delivery-preview-meta">
          <span><strong>WhatsApp Business Cloud API</strong></span>
          <span className="mono">To: {recipient || '+919876543210'}</span>
        </div>
        <div className="delivery-wa-bubble">
          <div className="delivery-wa-title">[InAttend] {subject}</div>
          <p>{summary}</p>
          <div className="delivery-wa-time mono">10:30 AM · Delivered</div>
        </div>
      </div>
    );
  }

  const webhookBody = JSON.stringify(
    {
      event: eventKey,
      timestamp: '2026-12-13T10:30:00.000Z',
      subject,
      summary,
      data: payload,
    },
    null,
    2
  );

  return (
    <div className="delivery-preview-card">
      <div className="delivery-preview-meta">
        <span className="mono">X-InAttend-Event: {eventKey}</span>
        <span className="mono">{signed ? 'X-InAttend-Signature: sha256=9f8a…c21e' : 'Unsigned payload'}</span>
      </div>
      <pre className="delivery-code-block mono">{webhookBody}</pre>
    </div>
  );
}

export function AlertsManagerPage() {
  const { can } = useApp();
  const canEdit = can('company.configure') || can('access.admins');
  const channels = useData(() => api<Channel[]>('/alerts/channels'), []);
  const rules = useData(() => api<Rule[]>('/alerts/rules'), []);
  const deliveries = useData(() => api<Delivery[]>('/alerts/deliveries'), []);
  const scheduler = useData(() => api<SchedulerPayload>('/alerts/scheduler'), []);

  const [tab, setTab] = useState<ScreenTab>('channels');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // Automated SLA Digest & Hardware Monitor form state
  const [digestEnabled, setDigestEnabled] = useState(false);
  const [digestHourUtc, setDigestHourUtc] = useState('4');
  const [digestWeekdaysOnly, setDigestWeekdaysOnly] = useState(true);
  const [slaThresholdHours, setSlaThresholdHours] = useState('48');
  const [deviceMonitorEnabled, setDeviceMonitorEnabled] = useState(false);
  const [deviceOfflineMinutes, setDeviceOfflineMinutes] = useState('60');
  const [kioskOfflineMinutes, setKioskOfflineMinutes] = useState('30');
  const [schedBusy, setSchedBusy] = useState(false);

  useEffect(() => {
    const cfg = scheduler.data?.config;
    if (!cfg) return;
    setDigestEnabled(cfg.digestEnabled);
    setDigestHourUtc(String(cfg.digestHourUtc));
    setDigestWeekdaysOnly(cfg.digestWeekdaysOnly);
    setSlaThresholdHours(String(cfg.slaThresholdHours));
    setDeviceMonitorEnabled(cfg.deviceMonitorEnabled);
    setDeviceOfflineMinutes(String(cfg.deviceOfflineMinutes));
    setKioskOfflineMinutes(String(cfg.kioskOfflineMinutes));
  }, [scheduler.data?.config]);

  // Channel create/edit modal state
  const [chOpen, setChOpen] = useState(false);
  const [editingCh, setEditingCh] = useState<Channel | null>(null);
  const [chName, setChName] = useState('');
  const [chKind, setChKind] = useState<ChannelKind>('smtp');
  const [chStatus, setChStatus] = useState<'Active' | 'Paused'>('Active');
  const [chUrl, setChUrl] = useState('');
  const [chSecret, setChSecret] = useState('');
  const [chClearSecret, setChClearSecret] = useState(false);
  const [chLabel, setChLabel] = useState('');
  const [chPhoneId, setChPhoneId] = useState('');
  const [chDefaultRecipient, setChDefaultRecipient] = useState('');
  const [chBearerToken, setChBearerToken] = useState('');
  const [smtpHost, setSmtpHost] = useState('smtp.office365.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyRes, setVerifyRes] = useState<VerifySmtpResult | null>(null);
  const [formErr, setFormErr] = useState('');

  // Rule create/edit modal state
  const [ruleOpen, setRuleOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [defaultRuleEvent, setDefaultRuleEvent] = useState('leave_decision');

  // Interactive Live Test modal state
  const [testCh, setTestCh] = useState<Channel | null>(null);
  const [testEvent, setTestEvent] = useState('alert.test');
  const [testRecipients, setTestRecipients] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<TestDispatchResult | null>(null);

  // Event payload preview modal state (from Routing tab)
  const [previewEventKey, setPreviewEventKey] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<ChannelKind>('smtp');

  // Delivery log filters & detail modal
  const [logStatus, setLogStatus] = useState<'all' | 'Sent' | 'Failed' | 'Skipped'>('all');
  const [logChannel, setLogChannel] = useState('all');
  const [logEvent, setLogEvent] = useState('all');
  const [logQuery, setLogQuery] = useState('');
  const [inspectDelivery, setInspectDelivery] = useState<Delivery | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  // HMAC docs helper
  const [showHmacGuide, setShowHmacGuide] = useState(false);
  const [copiedHmac, setCopiedHmac] = useState(false);

  async function refreshAll() {
    await Promise.all([channels.reload(), rules.reload(), deliveries.reload(), scheduler.reload()]);
  }

  async function saveSchedulerConfig(e: FormEvent) {
    e.preventDefault();
    setSchedBusy(true);
    setErr('');
    setMsg('');
    try {
      await api('/alerts/scheduler', {
        method: 'PUT',
        body: JSON.stringify({
          digestEnabled,
          digestHourUtc: Number(digestHourUtc || 4),
          digestWeekdaysOnly,
          slaThresholdHours: Number(slaThresholdHours || 48),
          deviceMonitorEnabled,
          deviceOfflineMinutes: Number(deviceOfflineMinutes || 60),
          kioskOfflineMinutes: Number(kioskOfflineMinutes || 30),
        }),
      });
      await scheduler.reload();
      setMsg('Automated SLA digest and real-time hardware monitor schedule saved.');
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setSchedBusy(false);
    }
  }

  async function runHardwareCheckNow() {
    setSchedBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await api<{ evaluated: number; results: { status: string }[] }>('/alerts/run-device-check', { method: 'POST', body: '{}' });
      await Promise.all([scheduler.reload(), deliveries.reload()]);
      const sent = res.results.filter(x => x.status === 'Sent').length;
      setMsg(`Hardware check evaluated ${res.evaluated} rule(s): ${sent} offline alert(s) dispatched.`);
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setSchedBusy(false);
    }
  }

  function openNewChannel(kind: ChannelKind = 'smtp') {
    setEditingCh(null);
    setChKind(kind);
    setChName('');
    setChStatus('Active');
    setChUrl('');
    setChSecret('');
    setChClearSecret(false);
    setChLabel('');
    setChPhoneId('');
    setChDefaultRecipient('');
    setChBearerToken('');
    setSmtpHost('smtp.office365.com');
    setSmtpPort('587');
    setSmtpSecure(false);
    setSmtpUser('');
    setSmtpPass('');
    setSmtpFrom('');
    setVerifyRes(null);
    setFormErr('');
    setChOpen(true);
  }

  function openEditChannel(c: Channel) {
    setEditingCh(c);
    setChKind(c.kind);
    setChName(c.name);
    setChStatus(c.status === 'Paused' ? 'Paused' : 'Active');
    setChUrl(c.config.url || '');
    setChSecret('');
    setChClearSecret(false);
    setChLabel(c.config.channelLabel || '');
    setChPhoneId(c.config.phoneNumberId || '');
    setChDefaultRecipient(c.config.defaultRecipient || '');
    setChBearerToken('');
    setSmtpHost(c.config.host || 'smtp.office365.com');
    setSmtpPort(String(c.config.port || 587));
    setSmtpSecure(Boolean(c.config.secure));
    setSmtpUser(c.config.user || '');
    setSmtpPass('');
    setSmtpFrom(c.config.fromAddress || '');
    setVerifyRes(null);
    setFormErr('');
    setChOpen(true);
  }

  function applySmtpPreset(preset: (typeof SMTP_PRESETS)[number]) {
    if (preset.host) setSmtpHost(preset.host);
    setSmtpPort(String(preset.port));
    setSmtpSecure(preset.secure);
    setVerifyRes(null);
  }

  async function handleVerifySmtp() {
    if (!smtpHost.trim()) {
      setFormErr('Enter an SMTP host before testing the connection.');
      return;
    }
    setVerifyBusy(true);
    setFormErr('');
    setVerifyRes(null);
    try {
      const res = await api<VerifySmtpResult>('/alerts/verify-smtp', {
        method: 'POST',
        body: JSON.stringify({
          channelId: editingCh?.kind === 'smtp' ? editingCh.id : undefined,
          host: smtpHost.trim(),
          port: Number(smtpPort || 587),
          secure: smtpSecure,
          user: smtpUser.trim() || undefined,
          password: smtpPass || undefined,
        }),
      });
      setVerifyRes(res);
    } catch (ex) {
      setFormErr((ex as Error).message);
    } finally {
      setVerifyBusy(false);
    }
  }

  async function saveChannel(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setFormErr('');
    setErr('');
    setMsg('');
    try {
      const body: Record<string, unknown> = {
        name: chName.trim(),
        kind: chKind,
      };
      if (editingCh) {
        body.status = chStatus;
        if (chClearSecret) body.clearSecret = true;
      }
      if (chKind === 'webhook') {
        body.url = chUrl.trim();
        if (chSecret) body.secret = chSecret;
      } else if (chKind === 'slack') {
        body.url = chUrl.trim();
        body.channelLabel = chLabel.trim();
      } else if (chKind === 'whatsapp') {
        body.url = chUrl.trim();
        body.phoneNumberId = chPhoneId.trim();
        body.defaultRecipient = chDefaultRecipient.trim();
        if (chBearerToken) body.bearerToken = chBearerToken;
      } else {
        body.host = smtpHost.trim();
        body.port = Number(smtpPort || 587);
        body.secure = smtpSecure;
        body.user = smtpUser.trim();
        if (smtpPass) body.password = smtpPass;
        body.fromAddress = smtpFrom.trim();
      }

      if (editingCh) {
        await api(`/alerts/channels/${editingCh.id}`, { method: 'PUT', body: JSON.stringify(body) });
        setMsg(`Updated delivery channel "${body.name}".`);
      } else {
        await api('/alerts/channels', { method: 'POST', body: JSON.stringify(body) });
        setMsg(`Saved delivery channel "${body.name}".`);
      }
      setChOpen(false);
      setEditingCh(null);
      await Promise.all([channels.reload(), rules.reload()]);
    } catch (ex) {
      setFormErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleChannelStatus(c: Channel) {
    const nextStatus = c.status === 'Paused' ? 'Active' : 'Paused';
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await api(`/alerts/channels/${c.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await channels.reload();
      setMsg(`Channel "${c.name}" is now ${nextStatus}.`);
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteChannel(c: Channel) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await api(`/alerts/channels/${c.id}`, { method: 'DELETE' });
      await refreshAll();
      setMsg(`Removed channel "${c.name}" and its bound rules.`);
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function openTestDialog(c: Channel) {
    setTestCh(c);
    setTestEvent('alert.test');
    setTestRecipients(
      c.kind === 'smtp'
        ? c.config.fromAddress || c.config.user || ''
        : c.kind === 'whatsapp'
          ? c.config.defaultRecipient || ''
          : ''
    );
    setTestResult(null);
    setErr('');
  }

  async function fireLiveTest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!testCh) return;
    setTestBusy(true);
    setTestResult(null);
    setErr('');
    try {
      const res = await api<TestDispatchResult>(`/alerts/test/${testCh.id}`, {
        method: 'POST',
        body: JSON.stringify({
          eventType: testEvent,
          recipients: testRecipients.trim() || undefined,
        }),
      });
      setTestResult(res);
      await deliveries.reload();
    } catch (ex) {
      setTestResult({ id: '', status: 'Failed', detail: (ex as Error).message });
    } finally {
      setTestBusy(false);
    }
  }

  function openNewRule(eventKey = 'leave_decision') {
    setEditingRule(null);
    setDefaultRuleEvent(eventKey);
    setFormErr('');
    setRuleOpen(true);
  }

  function openEditRule(r: Rule) {
    setEditingRule(r);
    setDefaultRuleEvent(r.eventType);
    setFormErr('');
    setRuleOpen(true);
  }

  async function saveRule(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setFormErr('');
    setErr('');
    setMsg('');
    try {
      const payload = {
        channelId: String(fd.get('channelId') || ''),
        eventType: String(fd.get('eventType') || ''),
        thresholdValue: Number(fd.get('thresholdValue') || 1),
        recipients: String(fd.get('recipients') || '').trim(),
        enabled: editingRule ? fd.has('enabled') : true,
      };
      if (editingRule) {
        await api(`/alerts/rules/${editingRule.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setMsg('Event routing rule updated.');
      } else {
        await api('/alerts/rules', { method: 'POST', body: JSON.stringify(payload) });
        setMsg('Event routing rule created.');
      }
      setRuleOpen(false);
      setEditingRule(null);
      await rules.reload();
    } catch (ex) {
      setFormErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleRule(r: Rule) {
    setBusy(true);
    setErr('');
    try {
      await api(`/alerts/rules/${r.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !r.enabled }) });
      await rules.reload();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteRule(id: string) {
    setBusy(true);
    setErr('');
    try {
      await api(`/alerts/rules/${id}`, { method: 'DELETE' });
      await rules.reload();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runChecksNow() {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const r = await api<{ evaluated: number; results: { status: string }[] }>('/alerts/run-check', { method: 'POST' });
      await refreshAll();
      const sent = r.results.filter(x => x.status === 'Sent').length;
      const skipped = r.results.filter(x => x.status === 'Skipped').length;
      setMsg(`Evaluated ${r.evaluated} scheduled rule(s): ${sent} sent, ${skipped} below threshold.`);
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function retryDelivery(d: Delivery) {
    setRetryingId(d.id);
    setErr('');
    setMsg('');
    try {
      const res = await api<{ id: string; status: string; detail: string; latencyMs?: number }>(`/alerts/deliveries/${d.id}/retry`, {
        method: 'POST',
      });
      await deliveries.reload();
      if (res.status === 'Sent') {
        setMsg(`Replay delivered (${res.latencyMs ?? 0}ms): ${res.detail}`);
      } else {
        setErr(`Replay failed: ${res.detail}`);
      }
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setRetryingId(null);
    }
  }

  function copyHmacSnippet() {
    navigator.clipboard?.writeText(HMAC_VERIFY_SNIPPET).then(() => {
      setCopiedHmac(true);
      setTimeout(() => setCopiedHmac(false), 1800);
    }).catch(() => {});
  }

  const chList = channels.data || [];
  const ruleList = rules.data || [];
  const delList = deliveries.data || [];

  const activeChannels = chList.filter(c => c.status !== 'Paused').length;
  const activeRules = ruleList.filter(r => r.enabled).length;
  const sentCount = delList.filter(d => d.status === 'Sent').length;
  const failedCount = delList.filter(d => d.status === 'Failed').length;
  const deliverySuccessPct = sentCount + failedCount > 0 ? Math.round((sentCount / (sentCount + failedCount)) * 100) : null;

  const rulesByEvent = useMemo(() => {
    const map = new Map<string, Rule[]>();
    for (const r of ruleList) {
      const list = map.get(r.eventType) || [];
      list.push(r);
      map.set(r.eventType, list);
    }
    return map;
  }, [ruleList]);

  const rulesCountByChannel = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of ruleList) {
      map.set(r.channelId, (map.get(r.channelId) || 0) + 1);
    }
    return map;
  }, [ruleList]);

  const filteredDeliveries = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return delList.filter(d => {
      if (logStatus !== 'all' && d.status !== logStatus) return false;
      if (logChannel !== 'all' && d.channelId !== logChannel && d.channelName !== logChannel) return false;
      if (logEvent !== 'all' && d.eventType !== logEvent) return false;
      if (q) {
        const hay = `${d.channelName} ${d.channelKind} ${d.eventType} ${EVENT_LABELS[d.eventType] || ''} ${d.summary} ${d.detail}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [delList, logStatus, logChannel, logEvent, logQuery]);

  const transactionalEvents = EVENT_CATALOG.filter(e => e.category === 'transactional');
  const scheduledEvents = EVENT_CATALOG.filter(e => e.category === 'scheduled');

  return (
    <>
      <PageHeader
        title="SMTP & Webhook Delivery"
        tag="Live Notifications"
        sub="Configure live SMTP mail servers, Slack Block Kit webhooks, WhatsApp Business Cloud API, and HMAC-signed webhooks for automated transactional emails and real-time operational alerts."
        actions={
          <>
            <button className="button" onClick={() => void refreshAll()}>
              <RefreshCw size={14} />
              Refresh
            </button>
            {canEdit && (
              <button className="button" disabled={busy || !activeRules} onClick={() => void runChecksNow()}>
                <Play size={14} />
                Run Scheduled Checks
              </button>
            )}
            {canEdit && (
              <button className="button primary" onClick={() => openNewChannel('smtp')}>
                <Plus size={14} />
                Add Channel
              </button>
            )}
          </>
        }
      />

      {err && (
        <div className="alert error" role="alert">
          {err}
        </div>
      )}
      {msg && (
        <div className="alert" role="status">
          {msg}
        </div>
      )}

      <Kpis
        items={[
          {
            label: 'Delivery channels',
            value: `${activeChannels}/${chList.length}`,
            sub: `${chList.filter(c => c.kind === 'smtp').length} SMTP · ${chList.filter(c => c.kind === 'slack').length} Slack · ${chList.filter(c => c.kind === 'whatsapp').length} WA · ${chList.filter(c => c.kind === 'webhook').length} Hook`,
            tone: 'info',
            icon: Server,
            onClick: () => setTab('channels'),
          },
          {
            label: 'Active event routes',
            value: activeRules,
            sub: `${ruleList.length} total rules across ${EVENT_CATALOG.length} events`,
            tone: 'accent',
            icon: Zap,
            onClick: () => setTab('routing'),
          },
          {
            label: 'Deliveries sent',
            value: sentCount,
            sub: deliverySuccessPct !== null ? `${deliverySuccessPct}% live success rate` : 'Recent 100 attempts',
            tone: 'ok',
            icon: CheckCircle2,
            onClick: () => {
              setLogStatus('Sent');
              setTab('deliveries');
            },
          },
          {
            label: 'Delivery failures',
            value: failedCount,
            sub: failedCount ? 'Click to inspect & replay' : 'Zero recent failures',
            tone: failedCount ? 'warn' : 'neutral',
            icon: AlertTriangle,
            onClick: () => {
              setLogStatus(failedCount ? 'Failed' : 'all');
              setTab('deliveries');
            },
          },
          {
            label: 'Transport security',
            value: 'Enforced',
            sub: 'Public HTTPS · SMTP host guard · HMAC',
            tone: 'ok',
            icon: ShieldCheck,
          },
        ]}
      />

      <Tabs
        value={tab}
        onChange={setTab}
        label="Delivery configuration sections"
        items={[
          { id: 'channels', label: `Channels & Providers (${chList.length})`, icon: Server },
          { id: 'routing', label: `Event Routing (${activeRules})`, icon: Bell },
          { id: 'automation', label: 'SLA Digests & Hardware Monitor', icon: Activity },
          { id: 'deliveries', label: `Delivery Log (${delList.length})`, icon: Send },
        ]}
      />

      {can('company.configure') && <DigestPreview />}
      {tab === 'channels' && (
        <div className="stack">
          {canEdit && (
            <div className="provider-launch-grid" role="region" aria-label="Quick connect delivery providers">
              <button type="button" className="provider-launch-card" onClick={() => openNewChannel('smtp')}>
                <div className="provider-launch-head">
                  <span className="provider-launch-icon tone-info"><Mail size={18} /></span>
                  <strong>SMTP Email Server</strong>
                </div>
                <p>Automated HTML emails for payslips, leave decisions, expense approvals, and onboarding welcome messages.</p>
                <span className="provider-launch-meta">Microsoft 365 · Gmail · AWS SES · SendGrid</span>
              </button>

              <button type="button" className="provider-launch-card" onClick={() => openNewChannel('slack')}>
                <div className="provider-launch-head">
                  <span className="provider-launch-icon tone-violet"><MessageSquare size={18} /></span>
                  <strong>Slack Incoming Webhook</strong>
                </div>
                <p>Real-time Slack Block Kit notifications posted to HR, Payroll, or site operations channels.</p>
                <span className="provider-launch-meta">Block Kit cards · Channel routing</span>
              </button>

              <button type="button" className="provider-launch-card" onClick={() => openNewChannel('whatsapp')}>
                <div className="provider-launch-head">
                  <span className="provider-launch-icon tone-ok"><Smartphone size={18} /></span>
                  <strong>WhatsApp Business Cloud</strong>
                </div>
                <p>Instant Meta Graph API messages to managers and field teams using E.164 phone numbers.</p>
                <span className="provider-launch-meta">Meta Cloud API v20.0 · Bearer auth</span>
              </button>

              <button type="button" className="provider-launch-card" onClick={() => openNewChannel('webhook')}>
                <div className="provider-launch-head">
                  <span className="provider-launch-icon tone-accent"><Webhook size={18} /></span>
                  <strong>Signed HTTPS Webhook</strong>
                </div>
                <p>Structured JSON event payloads signed with HMAC-SHA256 for MS Teams, ERP, or custom APIs.</p>
                <span className="provider-launch-meta">X-InAttend-Signature · Public HTTPS</span>
              </button>
            </div>
          )}

          <Panel
            title="Configured delivery channels"
            sub="Every channel supports live test dispatch, pause/resume without deleting rules, and editing without re-entering unchanged secrets."
            actions={
              canEdit && (
                <button className="button sm" onClick={() => setShowHmacGuide(v => !v)}>
                  <Code2 size={13} />
                  {showHmacGuide ? 'Hide HMAC Guide' : 'Webhook Signature Guide'}
                </button>
              )
            }
          >
            {channels.loading ? (
              <Loading />
            ) : channels.error ? (
              <ErrorState error={channels.error} retry={channels.reload} />
            ) : (
              <DataGrid
                label="Configured delivery channels"
                rows={chList}
                rowKey={c => c.id}
                empty="No delivery channels configured yet. Choose a provider above or click Add Channel to connect SMTP, Slack, WhatsApp, or a webhook."
                columns={[
                  {
                    id: 'name',
                    label: 'Channel',
                    render: c => {
                      const Icon = channelIcon(c.kind);
                      const count = rulesCountByChannel.get(c.id) || 0;
                      return (
                        <div className="ch-name-cell">
                          <span className="ch-mini-ico" aria-hidden="true">
                            <Icon size={14} />
                          </span>
                          <div>
                            <strong>{c.name}</strong>
                            <div className="ch-meta-line">
                              <span>{KIND_LABELS[c.kind] || c.kind}</span>
                              <span aria-hidden="true">·</span>
                              <span>{count} {count === 1 ? 'route' : 'routes'}</span>
                            </div>
                          </div>
                        </div>
                      );
                    },
                  },
                  {
                    id: 'target',
                    label: 'Endpoint / Server',
                    render: c =>
                      c.kind === 'webhook' || c.kind === 'slack' ? (
                        <div className="mono ch-endpoint" title={c.config.url || ''}>
                          {c.config.url}
                          {c.config.channelLabel ? ` · ${c.config.channelLabel}` : ''}
                        </div>
                      ) : c.kind === 'whatsapp' ? (
                        <div className="mono ch-endpoint">
                          {c.config.defaultRecipient || 'Per-rule recipient'} · Phone ID {c.config.phoneNumberId || '—'}
                        </div>
                      ) : (
                        <div className="mono ch-endpoint">
                          {c.config.host}:{c.config.port} · {c.config.fromAddress}
                        </div>
                      ),
                  },
                  {
                    id: 'sec',
                    label: 'Transport & Auth',
                    render: c =>
                      c.kind === 'webhook' ? (
                        <span className="ch-meta-line">
                          <span>HTTPS</span>
                          <span aria-hidden="true">·</span>
                          <span>{c.config.hasSecret ? 'HMAC-SHA256' : 'Unsigned'}</span>
                        </span>
                      ) : c.kind === 'slack' ? (
                        <span className="ch-meta-line">
                          <span>HTTPS</span>
                          <span aria-hidden="true">·</span>
                          <span>Block Kit</span>
                        </span>
                      ) : c.kind === 'whatsapp' ? (
                        <span className="ch-meta-line">
                          <span>Graph API</span>
                          <span aria-hidden="true">·</span>
                          <span>{c.config.hasToken ? 'Bearer token saved' : 'Token missing'}</span>
                        </span>
                      ) : (
                        <span className="ch-meta-line">
                          <span>{c.config.secure ? 'Implicit TLS' : 'STARTTLS'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{c.config.hasPassword ? 'Auth saved' : c.config.user ? 'Username only' : 'No auth'}</span>
                        </span>
                      ),
                  },
                  {
                    id: 'status',
                    label: 'Status',
                    render: c => (
                      <Pill tone={c.status === 'Paused' ? 'neutral' : 'ok'}>
                        {c.status === 'Paused' ? 'Paused' : 'Active'}
                      </Pill>
                    ),
                  },
                  {
                    id: 'act',
                    label: '',
                    render: c =>
                      canEdit && (
                        <span className="inline-actions">
                          <button className="button sm" disabled={busy} onClick={() => openTestDialog(c)}>
                            <Send size={12} />
                            Test
                          </button>
                          <button
                            className="button sm"
                            disabled={busy}
                            onClick={() => void toggleChannelStatus(c)}
                            title={c.status === 'Paused' ? 'Resume channel' : 'Pause channel'}
                          >
                            {c.status === 'Paused' ? <Play size={12} /> : <Pause size={12} />}
                            {c.status === 'Paused' ? 'Resume' : 'Pause'}
                          </button>
                          <button className="button sm" disabled={busy} onClick={() => openEditChannel(c)}>
                            <Pencil size={12} />
                            Edit
                          </button>
                          <button
                            className="button sm"
                            disabled={busy}
                            onClick={() => void deleteChannel(c)}
                            aria-label={`Delete ${c.name}`}
                          >
                            <Trash2 size={12} />
                          </button>
                        </span>
                      ),
                  },
                ]}
              />
            )}
          </Panel>

          {showHmacGuide && (
            <Panel
              title="Webhook HMAC-SHA256 verification"
              sub="Every signed HTTPS webhook includes X-InAttend-Event and X-InAttend-Signature headers so downstream receivers can verify payload authenticity."
              actions={
                <button className="button sm" onClick={copyHmacSnippet}>
                  {copiedHmac ? <Check size={13} /> : <Copy size={13} />}
                  {copiedHmac ? 'Copied' : 'Copy Node.js snippet'}
                </button>
              }
            >
              <div className="panel-body">
                <pre className="delivery-code-block mono">{HMAC_VERIFY_SNIPPET}</pre>
              </div>
            </Panel>
          )}
        </div>
      )}

      {tab === 'routing' && (
        <div className="stack">
          <Panel
            title="Real-time transactional event routing"
            sub="These workflows dispatch automatically the moment an approval, roster publish, pay run publish, onboarding, or SLA escalation occurs."
            actions={
              canEdit && (
                <button className="button sm primary" disabled={!chList.length} onClick={() => openNewRule('leave_decision')}>
                  <Plus size={13} />
                  Add Event Route
                </button>
              )
            }
          >
            {rules.loading ? (
              <Loading />
            ) : rules.error ? (
              <ErrorState error={rules.error} retry={rules.reload} />
            ) : (
              <div className="event-routing-list">
                {transactionalEvents.map(ev => {
                  const bound = rulesByEvent.get(ev.key) || [];
                  return (
                    <div key={ev.key} className="event-routing-row">
                      <div className="event-routing-info">
                        <div className="event-routing-title">
                          <strong>{ev.label}</strong>
                          <span className="mono event-routing-key">{ev.key}</span>
                        </div>
                        <p>{ev.trigger}</p>
                        {bound.length > 0 ? (
                          <div className="event-bound-list">
                            {bound.map(r => (
                              <div key={r.id} className="event-bound-item">
                                <span className="event-bound-main">
                                  <strong>{r.channelName}</strong>
                                  <span className="muted">· {KIND_LABELS[r.channelKind as ChannelKind] || r.channelKind}</span>
                                  {r.recipients && <span className="mono muted">· {r.recipients}</span>}
                                  <span className="muted">· {r.enabled ? 'Enabled' : 'Paused'}</span>
                                  {r.lastRunAt && <span className="mono muted">· Last {dateTime(r.lastRunAt)}</span>}
                                </span>
                                {canEdit && (
                                  <span className="inline-actions">
                                    <button className="button sm ghost" disabled={busy} onClick={() => openEditRule(r)}>
                                      <Pencil size={12} />
                                      Edit
                                    </button>
                                    <button className="button sm ghost" disabled={busy} onClick={() => void toggleRule(r)}>
                                      {r.enabled ? 'Pause' : 'Enable'}
                                    </button>
                                    <button
                                      className="button sm ghost"
                                      disabled={busy}
                                      onClick={() => void deleteRule(r.id)}
                                      aria-label="Delete rule"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="event-unbound-note">Not routed to any channel yet</div>
                        )}
                      </div>
                      <div className="event-routing-actions">
                        <button
                          className="button sm"
                          onClick={() => {
                            setPreviewEventKey(ev.key);
                            setPreviewKind('smtp');
                          }}
                        >
                          <Eye size={12} />
                          Preview
                        </button>
                        {canEdit && (
                          <button
                            className="button sm primary"
                            disabled={!chList.length}
                            onClick={() => openNewRule(ev.key)}
                            title={chList.length ? 'Route this event to a channel' : 'Add a delivery channel first'}
                          >
                            <Plus size={12} />
                            Route
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel
            title="Scheduled operational digests & monitors"
            sub="Evaluated against live attendance, approval queues, and biometric heartbeats whenever scheduled checks run."
            actions={
              canEdit && (
                <button className="button sm" disabled={busy || !activeRules} onClick={() => void runChecksNow()}>
                  <Play size={13} />
                  Evaluate Now
                </button>
              )
            }
          >
            <div className="event-routing-list">
              {scheduledEvents.map(ev => {
                const bound = rulesByEvent.get(ev.key) || [];
                return (
                  <div key={ev.key} className="event-routing-row">
                    <div className="event-routing-info">
                      <div className="event-routing-title">
                        <strong>{ev.label}</strong>
                        <span className="mono event-routing-key">{ev.key}</span>
                      </div>
                      <p>{ev.trigger}</p>
                      {bound.length > 0 ? (
                        <div className="event-bound-list">
                          {bound.map(r => (
                            <div key={r.id} className="event-bound-item">
                              <span className="event-bound-main">
                                <strong>{r.channelName}</strong>
                                <span className="muted">· {KIND_LABELS[r.channelKind as ChannelKind] || r.channelKind}</span>
                                <span className="mono muted">· Threshold ≥ {r.thresholdValue}</span>
                                {r.recipients && <span className="mono muted">· {r.recipients}</span>}
                                <span className="muted">· {r.enabled ? 'Enabled' : 'Paused'}</span>
                                {r.lastRunAt && <span className="mono muted">· Last {dateTime(r.lastRunAt)}</span>}
                              </span>
                              {canEdit && (
                                <span className="inline-actions">
                                  <button className="button sm ghost" disabled={busy} onClick={() => openEditRule(r)}>
                                    <Pencil size={12} />
                                    Edit
                                  </button>
                                  <button className="button sm ghost" disabled={busy} onClick={() => void toggleRule(r)}>
                                    {r.enabled ? 'Pause' : 'Enable'}
                                  </button>
                                  <button
                                    className="button sm ghost"
                                    disabled={busy}
                                    onClick={() => void deleteRule(r.id)}
                                    aria-label="Delete rule"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="event-unbound-note">Not scheduled on any channel yet</div>
                      )}
                    </div>
                    <div className="event-routing-actions">
                      <button
                        className="button sm"
                        onClick={() => {
                          setPreviewEventKey(ev.key);
                          setPreviewKind('slack');
                        }}
                      >
                        <Eye size={12} />
                        Preview
                      </button>
                      {canEdit && (
                        <button
                          className="button sm primary"
                          disabled={!chList.length}
                          onClick={() => openNewRule(ev.key)}
                          title={chList.length ? 'Attach a scheduled check' : 'Add a delivery channel first'}
                        >
                          <Plus size={12} />
                          Route
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>
      )}

      {tab === 'automation' && (
        <div className="stack">
          {scheduler.loading ? (
            <Panel><Loading rows={4} /></Panel>
          ) : scheduler.error ? (
            <Panel><ErrorState error={scheduler.error} retry={scheduler.reload} /></Panel>
          ) : scheduler.data ? (
            <>
              <div className="grid g-2">
                <Panel
                  title="Scheduled SLA Digest & Real-Time Monitor"
                  sub="Background scheduler runs every 15 minutes to deliver daily approval SLA digests and real-time offline hardware alerts via your routed channels."
                >
                  <form className="panel-body stack" onSubmit={saveSchedulerConfig}>
                    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12 }}>
                      <label className="chk-inline" style={{ marginBottom: 10 }}>
                        <input type="checkbox" disabled={!canEdit} checked={digestEnabled} onChange={e => setDigestEnabled(e.target.checked)} />
                        <strong>Enable Scheduled Daily Pending Approvals &amp; SLA Digest</strong>
                      </label>
                      <div className="grid g-2">
                        <label>
                          Daily Dispatch Hour (UTC, 0–23)
                          <input type="number" min={0} max={23} disabled={!canEdit} value={digestHourUtc} onChange={e => setDigestHourUtc(e.target.value)} />
                        </label>
                        <label>
                          Overdue SLA Threshold (hours)
                          <input type="number" min={1} max={720} disabled={!canEdit} value={slaThresholdHours} onChange={e => setSlaThresholdHours(e.target.value)} />
                        </label>
                      </div>
                      <label className="chk-inline" style={{ marginTop: 6 }}>
                        <input type="checkbox" disabled={!canEdit} checked={digestWeekdaysOnly} onChange={e => setDigestWeekdaysOnly(e.target.checked)} />
                        Send Monday–Friday only
                      </label>
                      {scheduler.data.config.lastDigestRunAt && (
                        <small className="muted mono" style={{ display: 'block', marginTop: 6 }}>
                          Last scheduled digest: {dateTime(scheduler.data.config.lastDigestRunAt)}
                        </small>
                      )}
                    </div>

                    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12 }}>
                      <label className="chk-inline" style={{ marginBottom: 10 }}>
                        <input type="checkbox" disabled={!canEdit} checked={deviceMonitorEnabled} onChange={e => setDeviceMonitorEnabled(e.target.checked)} />
                        <strong>Enable Real-Time Biometric &amp; Site Kiosk Offline Alerts</strong>
                      </label>
                      <div className="grid g-2">
                        <label>
                          Biometric Offline Alert After (mins)
                          <input type="number" min={5} max={2880} disabled={!canEdit} value={deviceOfflineMinutes} onChange={e => setDeviceOfflineMinutes(e.target.value)} />
                        </label>
                        <label>
                          Site Kiosk Offline Alert After (mins)
                          <input type="number" min={5} max={1440} disabled={!canEdit} value={kioskOfflineMinutes} onChange={e => setKioskOfflineMinutes(e.target.value)} />
                        </label>
                      </div>
                      {scheduler.data.config.lastDeviceCheckAt && (
                        <small className="muted mono" style={{ display: 'block', marginTop: 6 }}>
                          Last automated hardware scan: {dateTime(scheduler.data.config.lastDeviceCheckAt)}
                        </small>
                      )}
                    </div>

                    {canEdit && (
                      <div className="inline-actions">
                        <button type="submit" className="button primary" disabled={schedBusy}>
                          <Save size={14} /> {schedBusy ? 'Saving…' : 'Save Schedule'}
                        </button>
                        <button type="button" className="button" disabled={schedBusy || busy || !activeRules} onClick={() => void runChecksNow()}>
                          <Play size={14} /> Dispatch SLA Digest Now
                        </button>
                        <button type="button" className="button" disabled={schedBusy || !activeRules} onClick={() => void runHardwareCheckNow()}>
                          <Activity size={14} /> Run Hardware Check
                        </button>
                      </div>
                    )}
                  </form>
                </Panel>

                <Panel
                  title="Live Pending Approvals & SLA Snapshot"
                  sub={`Items older than ${scheduler.data.slaSnapshot.slaHours} hours are flagged overdue in the daily digest.`}
                  actions={
                    <Pill tone={scheduler.data.slaSnapshot.overdueTotal ? 'bad' : scheduler.data.slaSnapshot.pendingTotal ? 'warn' : 'ok'}>
                      {scheduler.data.slaSnapshot.pendingTotal} pending · {scheduler.data.slaSnapshot.overdueTotal} overdue
                    </Pill>
                  }
                >
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Approval Queue</th>
                          <th>Pending</th>
                          <th>Overdue (&gt;{scheduler.data.slaSnapshot.slaHours}h)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ['Leave Requests', scheduler.data.slaSnapshot.buckets.leave],
                          ['Attendance Regularizations', scheduler.data.slaSnapshot.buckets.regularization],
                          ['Expense Claims', scheduler.data.slaSnapshot.buckets.expenses],
                          ['Compensation Revisions', scheduler.data.slaSnapshot.buckets.compensation],
                        ].map(([label, bucket]) => {
                          const b = bucket as { pending: number; overdue: number };
                          return (
                            <tr key={String(label)}>
                              <td><strong>{String(label)}</strong></td>
                              <td className="mono">{b.pending}</td>
                              <td>
                                <Pill tone={b.overdue ? 'bad' : 'ok'}>{b.overdue} overdue</Pill>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="panel-body">
                    <small className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Clock3 size={13} /> Tip: Route the <code className="mono">pending_approvals_digest</code> event on the Event Routing tab to your HR/Manager SMTP or Slack channel.
                    </small>
                  </div>
                </Panel>
              </div>

              <div className="grid g-2">
                <Panel
                  title="Biometric Gateway Health"
                  sub={`Threshold: ${scheduler.data.hardware.deviceOfflineMinutes} min without heartbeat`}
                  actions={
                    <Pill tone={scheduler.data.hardware.devicesOffline ? 'bad' : 'ok'}>
                      {scheduler.data.hardware.devicesOnline} Online · {scheduler.data.hardware.devicesOffline} Offline
                    </Pill>
                  }
                >
                  <DataGrid
                    label="Biometric device status"
                    rows={scheduler.data.hardware.devices}
                    rowKey={d => d.id}
                    empty="No biometric devices registered."
                    columns={[
                      { id: 'name', label: 'Device', render: d => <div><strong>{d.name}</strong><small className="mono muted" style={{ display: 'block' }}>{d.code} · {d.siteName}</small></div> },
                      { id: 'hb', label: 'Last Heartbeat', render: d => <span className="mono">{d.lastHeartbeatAt ? dateTime(d.lastHeartbeatAt) : 'Never'}</span> },
                      { id: 'st', label: 'Status', render: d => <Pill tone={d.status === 'Online' ? 'ok' : 'bad'}>{d.status}</Pill> },
                    ]}
                  />
                </Panel>

                <Panel
                  title="Site Kiosk Terminal Health"
                  sub={`Threshold: ${scheduler.data.hardware.kioskOfflineMinutes} min without check-in`}
                  actions={
                    <Pill tone={scheduler.data.hardware.kiosksOffline ? 'warn' : 'ok'}>
                      {scheduler.data.hardware.kiosksOnline} Online · {scheduler.data.hardware.kiosksOffline} Offline
                    </Pill>
                  }
                >
                  <DataGrid
                    label="Site kiosk terminal status"
                    rows={scheduler.data.hardware.kiosks}
                    rowKey={k => k.id}
                    empty="No Site Kiosk terminals have checked in yet. Opening Operations → Site Kiosk registers a live heartbeat."
                    columns={[
                      { id: 'site', label: 'Site & Terminal', render: k => <div><strong>{k.siteName}</strong><small className="muted" style={{ display: 'block' }}>{k.terminalLabel}</small></div> },
                      { id: 'seen', label: 'Last Seen', render: k => <span className="mono">{dateTime(k.lastSeenAt)}</span> },
                      { id: 'st', label: 'Status', render: k => <Pill tone={k.status === 'Online' ? 'ok' : 'bad'}>{k.status}</Pill> },
                    ]}
                  />
                </Panel>
              </div>
            </>
          ) : null}
        </div>
      )}

      {tab === 'deliveries' && (
        <Panel
          title="Delivery log & diagnostics"
          sub="Latest 100 live transactional emails, Slack/WhatsApp dispatches, scheduled checks, and connection tests. Replay any failed delivery after updating credentials."
        >
          <div className="delivery-filter-bar">
            <div className="seg-filter" role="group" aria-label="Filter by delivery status">
              {(['all', 'Sent', 'Failed', 'Skipped'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  className={logStatus === st ? 'active' : ''}
                  onClick={() => setLogStatus(st)}
                >
                  {st === 'all' ? `All (${delList.length})` : `${st} (${delList.filter(d => d.status === st).length})`}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by channel"
              className="delivery-filter-select"
              value={logChannel}
              onChange={e => setLogChannel(e.target.value)}
            >
              <option value="all">All channels</option>
              {chList.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({KIND_LABELS[c.kind]})
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by event"
              className="delivery-filter-select"
              value={logEvent}
              onChange={e => setLogEvent(e.target.value)}
            >
              <option value="all">All events</option>
              <option value="alert.test">Live delivery connection test</option>
              {EVENT_CATALOG.map(ev => (
                <option key={ev.key} value={ev.key}>
                  {ev.label}
                </option>
              ))}
            </select>

            <div className="delivery-search-wrap">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={logQuery}
                onChange={e => setLogQuery(e.target.value)}
                placeholder="Search summary or diagnostic…"
                aria-label="Search delivery log"
              />
            </div>
          </div>

          {deliveries.loading ? (
            <Loading />
          ) : deliveries.error ? (
            <ErrorState error={deliveries.error} retry={deliveries.reload} />
          ) : (
            <DataGrid
              label="Alert deliveries"
              rows={filteredDeliveries}
              rowKey={d => d.id}
              empty={
                delList.length
                  ? 'No delivery entries match the current filters.'
                  : 'No deliveries recorded yet. Test any channel or trigger a workflow event to populate the log.'
              }
              columns={[
                { id: 'at', label: 'Timestamp', render: d => <span className="mono">{dateTime(d.createdAt)}</span> },
                {
                  id: 'ch',
                  label: 'Channel',
                  render: d => (
                    <>
                      <strong>{d.channelName}</strong>
                      <div className="ch-meta-line">{KIND_LABELS[d.channelKind as ChannelKind] || d.channelKind}</div>
                    </>
                  ),
                },
                {
                  id: 'ev',
                  label: 'Event',
                  render: d => (
                    <>
                      <div>{EVENT_LABELS[d.eventType] || d.eventType}</div>
                      <small className="mono muted">{d.eventType}</small>
                    </>
                  ),
                },
                {
                  id: 'st',
                  label: 'Outcome',
                  render: d => (
                    <Pill tone={d.status === 'Sent' ? 'ok' : d.status === 'Failed' ? 'bad' : 'neutral'}>
                      {d.status}
                    </Pill>
                  ),
                },
                {
                  id: 'sum',
                  label: 'Summary & response',
                  render: d => (
                    <div className="delivery-sum-cell">
                      <div>{d.summary}</div>
                      <small className="muted">{d.detail}</small>
                    </div>
                  ),
                },
                {
                  id: 'act',
                  label: '',
                  render: d => (
                    <span className="inline-actions">
                      <button className="button sm ghost" onClick={() => setInspectDelivery(d)}>
                        <Eye size={12} />
                        Inspect
                      </button>
                      {canEdit && (
                        <button
                          className="button sm"
                          disabled={retryingId === d.id}
                          onClick={() => void retryDelivery(d)}
                          title="Replay this delivery through its channel"
                        >
                          <RotateCcw size={12} />
                          {retryingId === d.id ? 'Replaying…' : 'Retry'}
                        </button>
                      )}
                    </span>
                  ),
                },
              ]}
            />
          )}
        </Panel>
      )}

      {/* ── Channel Create / Edit Dialog ───────────────────────────────────── */}
      <Dialog
        open={chOpen}
        wide
        onClose={() => {
          setChOpen(false);
          setEditingCh(null);
        }}
        title={editingCh ? `Edit delivery channel · ${editingCh.name}` : 'Configure delivery channel'}
        sub={
          editingCh
            ? 'Update endpoint, SMTP credentials, or status. Leave secret/password fields blank to retain stored credentials.'
            : 'Connect a live SMTP mail server, Slack incoming webhook, WhatsApp Business Cloud API, or HMAC-signed HTTPS endpoint.'
        }
        footer={
          <>
            <button
              type="button"
              className="button"
              onClick={() => {
                setChOpen(false);
                setEditingCh(null);
              }}
            >
              Cancel
            </button>
            {chKind === 'smtp' && (
              <button type="button" className="button" disabled={verifyBusy || busy} onClick={() => void handleVerifySmtp()}>
                <Zap size={14} />
                {verifyBusy ? 'Verifying handshake…' : 'Verify SMTP Connection'}
              </button>
            )}
            <button className="button primary" form="channel-form" disabled={busy}>
              {chKind === 'smtp' ? <Mail size={14} /> : chKind === 'whatsapp' ? <Smartphone size={14} /> : <MessageSquare size={14} />}
              {busy ? 'Saving…' : editingCh ? 'Save Changes' : 'Save Channel'}
            </button>
          </>
        }
      >
        <form id="channel-form" onSubmit={saveChannel}>
          <div className="form-section">
            <div className="grid g-2">
              <label>
                Channel name
                <input
                  required
                  maxLength={120}
                  value={chName}
                  onChange={e => setChName(e.target.value)}
                  placeholder="e.g. Corporate SMTP / HR Slack / Ops WhatsApp"
                />
              </label>
              <label>
                Delivery provider
                <select
                  value={chKind}
                  onChange={e => {
                    setChKind(e.target.value as ChannelKind);
                    setVerifyRes(null);
                    setFormErr('');
                  }}
                >
                  <option value="smtp">SMTP Email Server</option>
                  <option value="slack">Slack Incoming Webhook</option>
                  <option value="whatsapp">WhatsApp Business Cloud API</option>
                  <option value="webhook">Generic HTTPS Webhook (Teams / ERP / API)</option>
                </select>
              </label>
            </div>
            {editingCh && (
              <label>
                Channel status
                <select value={chStatus} onChange={e => setChStatus(e.target.value as 'Active' | 'Paused')}>
                  <option value="Active">Active (delivering notifications)</option>
                  <option value="Paused">Paused (temporarily muted without deleting rules)</option>
                </select>
              </label>
            )}
          </div>

          {chKind === 'smtp' && (
            <div className="form-section">
              <div className="smtp-preset-row">
                <span className="smtp-preset-label">Quick SMTP presets</span>
                <div className="smtp-preset-btns">
                  {SMTP_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className={`button sm ${smtpHost === p.host && Number(smtpPort) === p.port && smtpSecure === p.secure ? 'primary' : ''}`}
                      onClick={() => applySmtpPreset(p)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid g-2">
                <label>
                  SMTP host
                  <input
                    required
                    value={smtpHost}
                    onChange={e => setSmtpHost(e.target.value)}
                    placeholder="smtp.office365.com"
                  />
                </label>
                <label>
                  Port
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    required
                    value={smtpPort}
                    onChange={e => setSmtpPort(e.target.value)}
                  />
                </label>
              </div>
              <div className="grid g-2">
                <label>
                  SMTP username
                  <input
                    value={smtpUser}
                    onChange={e => setSmtpUser(e.target.value)}
                    placeholder="alerts@company.com"
                  />
                </label>
                <label>
                  SMTP password ({editingCh?.kind === 'smtp' && editingCh.config.hasPassword ? 'saved — leave blank to keep' : 'app password / secret'})
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={smtpPass}
                    onChange={e => setSmtpPass(e.target.value)}
                    placeholder={editingCh?.kind === 'smtp' && editingCh.config.hasPassword ? '•••••••• (unchanged)' : 'Enter SMTP password or app password'}
                  />
                </label>
              </div>
              <label>
                From email address
                <input
                  type="email"
                  required
                  value={smtpFrom}
                  onChange={e => setSmtpFrom(e.target.value)}
                  placeholder="inattend@company.com"
                />
              </label>
              <div className="delivery-check-row">
                <label className="chk-inline">
                  <input type="checkbox" checked={smtpSecure} onChange={e => setSmtpSecure(e.target.checked)} />
                  Use implicit TLS (recommended for port 465; leave unchecked for STARTTLS on 587)
                </label>
                {editingCh?.kind === 'smtp' && editingCh.config.hasPassword && (
                  <label className="chk-inline">
                    <input type="checkbox" checked={chClearSecret} onChange={e => setChClearSecret(e.target.checked)} />
                    Clear saved SMTP password
                  </label>
                )}
              </div>

              {verifyRes && (
                <div className={`alert ${verifyRes.ok ? '' : 'error'}`} role="status">
                  <strong>{verifyRes.ok ? 'Connection verified' : 'Handshake failed'}</strong> · {verifyRes.detail}
                </div>
              )}
            </div>
          )}

          {chKind === 'slack' && (
            <div className="form-section">
              <label>
                Slack Incoming Webhook URL (HTTPS)
                <input
                  type="url"
                  required
                  value={chUrl}
                  onChange={e => setChUrl(e.target.value)}
                  placeholder="https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXX"
                />
              </label>
              <label>
                Target Slack channel label (optional)
                <input
                  maxLength={80}
                  value={chLabel}
                  onChange={e => setChLabel(e.target.value)}
                  placeholder="e.g. #hr-alerts, #payroll-ops, or #site-managers"
                />
              </label>
            </div>
          )}

          {chKind === 'whatsapp' && (
            <div className="form-section">
              <label>
                WhatsApp Cloud API Messages URL (HTTPS)
                <input
                  type="url"
                  required
                  value={chUrl}
                  onChange={e => setChUrl(e.target.value)}
                  placeholder="https://graph.facebook.com/v20.0/123456789012345/messages"
                />
              </label>
              <div className="grid g-2">
                <label>
                  Meta Phone Number ID
                  <input
                    required
                    value={chPhoneId}
                    onChange={e => setChPhoneId(e.target.value)}
                    placeholder="e.g. 123456789012345"
                  />
                </label>
                <label>
                  Default recipient (E.164 format)
                  <input
                    required
                    value={chDefaultRecipient}
                    onChange={e => setChDefaultRecipient(e.target.value)}
                    placeholder="e.g. +919876543210"
                  />
                </label>
              </div>
              <label>
                Permanent Bearer Access Token ({editingCh?.kind === 'whatsapp' && editingCh.config.hasToken ? 'saved — leave blank to keep' : 'required'})
                <input
                  type="password"
                  required={!(editingCh?.kind === 'whatsapp' && editingCh.config.hasToken)}
                  autoComplete="new-password"
                  value={chBearerToken}
                  onChange={e => setChBearerToken(e.target.value)}
                  placeholder={editingCh?.kind === 'whatsapp' && editingCh.config.hasToken ? '•••••••• (unchanged)' : 'EAAG...'}
                />
              </label>
              {editingCh?.kind === 'whatsapp' && editingCh.config.hasToken && (
                <label className="chk-inline">
                  <input type="checkbox" checked={chClearSecret} onChange={e => setChClearSecret(e.target.checked)} />
                  Clear saved Bearer token
                </label>
              )}
            </div>
          )}

          {chKind === 'webhook' && (
            <div className="form-section">
              <label>
                Public HTTPS Endpoint URL
                <input
                  type="url"
                  required
                  value={chUrl}
                  onChange={e => setChUrl(e.target.value)}
                  placeholder="https://api.yourcompany.com/webhooks/inattend"
                />
              </label>
              <label>
                HMAC-SHA256 signing secret ({editingCh?.kind === 'webhook' && editingCh.config.hasSecret ? 'saved — leave blank to keep' : 'recommended'})
                <input
                  type="password"
                  autoComplete="new-password"
                  value={chSecret}
                  onChange={e => setChSecret(e.target.value)}
                  placeholder={
                    editingCh?.kind === 'webhook' && editingCh.config.hasSecret
                      ? '•••••••• (unchanged)'
                      : 'Generates X-InAttend-Signature: sha256=... header'
                  }
                />
              </label>
              {editingCh?.kind === 'webhook' && editingCh.config.hasSecret && (
                <label className="chk-inline">
                  <input type="checkbox" checked={chClearSecret} onChange={e => setChClearSecret(e.target.checked)} />
                  Clear saved HMAC secret
                </label>
              )}
            </div>
          )}

          {formErr && (
            <div className="alert error" role="alert">
              {formErr}
            </div>
          )}
        </form>
      </Dialog>

      {/* ── Live Test & Payload Preview Dialog ─────────────────────────────── */}
      <Dialog
        open={Boolean(testCh)}
        wide
        onClose={() => {
          setTestCh(null);
          setTestResult(null);
        }}
        title={testCh ? `Send live test · ${testCh.name}` : 'Send live test'}
        sub={
          testCh
            ? `Dispatch a real ${KIND_LABELS[testCh.kind]} message using any transactional or scheduled template and inspect the response.`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              className="button"
              onClick={() => {
                setTestCh(null);
                setTestResult(null);
              }}
            >
              Close
            </button>
            <button className="button primary" form="live-test-form" disabled={testBusy}>
              <Send size={14} />
              {testBusy ? 'Dispatching…' : 'Send Live Test'}
            </button>
          </>
        }
      >
        {testCh && (
          <form id="live-test-form" onSubmit={fireLiveTest} className="stack">
            <div className="form-section">
              <div className="grid g-2">
                <label>
                  Sample event template
                  <select value={testEvent} onChange={e => setTestEvent(e.target.value)}>
                    <option value="alert.test">Live delivery connection test</option>
                    <optgroup label="Real-Time Transactional Events">
                      {transactionalEvents.map(ev => (
                        <option key={ev.key} value={ev.key}>
                          {ev.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Scheduled Operational Checks">
                      {scheduledEvents.map(ev => (
                        <option key={ev.key} value={ev.key}>
                          {ev.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
                <label>
                  {testCh.kind === 'smtp'
                    ? 'Test recipient email'
                    : testCh.kind === 'whatsapp'
                      ? 'Test WhatsApp number (E.164)'
                      : 'Optional recipient metadata'}
                  <input
                    value={testRecipients}
                    onChange={e => setTestRecipients(e.target.value)}
                    placeholder={
                      testCh.kind === 'smtp'
                        ? 'you@company.com'
                        : testCh.kind === 'whatsapp'
                          ? '+919876543210'
                          : 'Leave blank for default webhook target'
                    }
                  />
                </label>
              </div>
            </div>

            <PayloadPreviewBox
              kind={testCh.kind}
              eventKey={testEvent}
              recipient={testRecipients}
              fromAddress={testCh.config.fromAddress}
              channelLabel={testCh.config.channelLabel}
              signed={Boolean(testCh.config.hasSecret)}
            />

            {testResult && (
              <div className={`alert ${testResult.status === 'Sent' ? '' : 'error'}`} role="status">
                <strong>{testResult.status}</strong>
                {typeof testResult.latencyMs === 'number' && <span className="mono"> ({testResult.latencyMs}ms)</span>}
                {' · '}
                {testResult.detail}
              </div>
            )}
          </form>
        )}
      </Dialog>

      {/* ── Event Payload Preview Dialog (from Routing tab) ────────────────── */}
      <Dialog
        open={Boolean(previewEventKey)}
        wide
        onClose={() => setPreviewEventKey(null)}
        title={previewEventKey ? `Payload preview · ${EVENT_LABELS[previewEventKey] || previewEventKey}` : 'Payload preview'}
        sub="Inspect the exact email layout, Slack Block Kit card, WhatsApp message, or HMAC-signed webhook payload emitted when this event fires."
        footer={
          <button type="button" className="button primary" onClick={() => setPreviewEventKey(null)}>
            Done
          </button>
        }
      >
        {previewEventKey && (
          <div className="stack">
            <div className="seg-filter" role="tablist" aria-label="Preview format">
              {(['smtp', 'slack', 'whatsapp', 'webhook'] as ChannelKind[]).map(k => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={previewKind === k}
                  className={previewKind === k ? 'active' : ''}
                  onClick={() => setPreviewKind(k)}
                >
                  {KIND_LABELS[k]}
                </button>
              ))}
            </div>
            <PayloadPreviewBox kind={previewKind} eventKey={previewEventKey} signed />
          </div>
        )}
      </Dialog>

      {/* ── Rule Create / Edit Dialog ──────────────────────────────────────── */}
      <Dialog
        open={ruleOpen}
        onClose={() => {
          setRuleOpen(false);
          setEditingRule(null);
        }}
        title={editingRule ? 'Edit event routing rule' : 'Create event routing rule'}
        sub="Bind any real-time transactional workflow or scheduled operational check to an active delivery channel."
        footer={
          <>
            <button
              type="button"
              className="button"
              onClick={() => {
                setRuleOpen(false);
                setEditingRule(null);
              }}
            >
              Cancel
            </button>
            <button className="button primary" form="rule-form" disabled={busy}>
              {busy ? 'Saving…' : editingRule ? 'Update Rule' : 'Save Rule'}
            </button>
          </>
        }
      >
        <form id="rule-form" key={editingRule?.id || `new-rule-${defaultRuleEvent}`} onSubmit={saveRule}>
          <div className="form-section">
            <label>
              Target delivery channel
              <select name="channelId" required defaultValue={editingRule?.channelId || chList[0]?.id || ''}>
                {chList.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({KIND_LABELS[c.kind] || c.kind}{c.status === 'Paused' ? ' · Paused' : ''})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Event trigger
              <select name="eventType" required defaultValue={editingRule?.eventType || defaultRuleEvent}>
                <optgroup label="Real-Time Transactional Workflows">
                  {transactionalEvents.map(ev => (
                    <option key={ev.key} value={ev.key}>
                      {ev.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Scheduled Operational Digests">
                  {scheduledEvents.map(ev => (
                    <option key={ev.key} value={ev.key}>
                      {ev.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <div className="grid g-2">
              <label>
                Threshold (scheduled checks)
                <input
                  name="thresholdValue"
                  type="number"
                  min={1}
                  max={1000}
                  defaultValue={editingRule?.thresholdValue ?? 1}
                  required
                />
              </label>
              <label>
                Extra recipients / phone (optional)
                <input
                  name="recipients"
                  defaultValue={editingRule?.recipients || ''}
                  placeholder="hr@company.com or +919876543210"
                />
              </label>
            </div>
            {editingRule && (
              <label className="chk-inline">
                <input type="checkbox" name="enabled" defaultChecked={editingRule.enabled} />
                Rule enabled
              </label>
            )}
          </div>
          {formErr && (
            <div className="alert error" role="alert">
              {formErr}
            </div>
          )}
        </form>
      </Dialog>

      {/* ── Delivery Detail Dialog ─────────────────────────────────────────── */}
      <Dialog
        open={Boolean(inspectDelivery)}
        onClose={() => setInspectDelivery(null)}
        title="Delivery diagnostic details"
        sub={inspectDelivery ? `${inspectDelivery.channelName} · ${dateTime(inspectDelivery.createdAt)}` : undefined}
        footer={
          <>
            <button type="button" className="button" onClick={() => setInspectDelivery(null)}>
              Close
            </button>
            {inspectDelivery && canEdit && (
              <button
                type="button"
                className="button primary"
                disabled={retryingId === inspectDelivery.id}
                onClick={async () => {
                  const target = inspectDelivery;
                  setInspectDelivery(null);
                  await retryDelivery(target);
                }}
              >
                <RotateCcw size={14} />
                Replay Delivery
              </button>
            )}
          </>
        }
      >
        {inspectDelivery && (
          <dl className="kv">
            <dt>Delivery ID</dt>
            <dd className="mono">{inspectDelivery.id}</dd>
            <dt>Timestamp</dt>
            <dd className="mono">{dateTime(inspectDelivery.createdAt)}</dd>
            <dt>Channel</dt>
            <dd>
              {inspectDelivery.channelName} ({KIND_LABELS[inspectDelivery.channelKind as ChannelKind] || inspectDelivery.channelKind})
            </dd>
            <dt>Event</dt>
            <dd>
              {EVENT_LABELS[inspectDelivery.eventType] || inspectDelivery.eventType}{' '}
              <span className="mono muted">({inspectDelivery.eventType})</span>
            </dd>
            <dt>Outcome</dt>
            <dd>
              <Pill tone={inspectDelivery.status === 'Sent' ? 'ok' : inspectDelivery.status === 'Failed' ? 'bad' : 'neutral'}>
                {inspectDelivery.status}
              </Pill>
            </dd>
            <dt>Summary</dt>
            <dd>{inspectDelivery.summary || '—'}</dd>
            <dt>Diagnostic detail</dt>
            <dd className="mono">{inspectDelivery.detail || '—'}</dd>
          </dl>
        )}
      </Dialog>
    </>
  );
}
