import {computeWorkingDayCoverage} from './modules/attendance/analyticsCoverage.js';
import {employeeWeeklyOffMatrix} from './modules/onboarding/siteWeeklyOff.js';
import {localPartsInZone} from '../shared/attendance/punchCalculator.js';
import { createHmac, randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import https from 'node:https';
import {isIP} from 'node:net';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { tokenHash } from './security.js';
import { discoveredCompanyIdentity, requestScopedDb } from './db-scoped-view.js';
import { decryptSecret, encryptSecret } from './crypto-vault.js';
import { isFlagActive, loadMergedModuleFlags } from './modules/flags/flagsCache.js';
import { buildBrandedEmail, sanitizeDeliverySummary } from './modules/email/brandedEmailTemplate.js';
import { loadCompanyEmailContext } from './modules/branding/tenantBranding.js';
import { scheduledCompanyDb } from './modules/digest/scheduledCompanyDb.js';
import {discover} from './bootstrap-discovery.js';

const text = (min, max) => z.string().trim().min(min).max(max);

export const EVENT_TYPES = [
  'missing_punch_reminder',
  'pending_approvals_digest',
  'stale_biometric_device',
  'kiosk_terminal_offline',
  'payslip_published',
  'leave_decision',
  'roster_published',
  'expense_decision',
  'onboarding_welcome',
  'approval_escalated',
  'offboarding_initiated',
  'policy_signoff_reminder',
  'password_reset',
];

function isPrivateIpv4(host) {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some(n => n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (nums[2] === 0 || nums[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

export function isSafeWebhookUrl(urlStr) {
  try {
    const parsed = new URL(String(urlStr || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return false;
    }
    // Block integer/hex/octal obfuscated IPs (e.g. 2130706433, 0x7f000001)
    if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && isPrivateIpv4(host)) return false;
    // Block IPv6 loopback / private / link-local / IPv4-mapped
    if (host.includes(':')) {
      if (
        host === '::1' ||
        host === '::' ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe8') ||
        host.startsWith('fe9') ||
        host.startsWith('fea') ||
        host.startsWith('feb') ||
        host.includes('::ffff:')
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function isPublicIpAddress(ip) {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(clean)) return !isPrivateIpv4(clean);
  if (clean.includes(':')) {
    const mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return !isPrivateIpv4(mapped[1]);
    if (
      clean === '::1' ||
      clean === '::' ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe8') ||
      clean.startsWith('fe9') ||
      clean.startsWith('fea') ||
      clean.startsWith('feb') ||
      clean.startsWith('ff') ||
      clean.includes('::ffff:')
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export async function assertPublicHostname(hostname) {
  const clean = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!isSafeSmtpHost(clean)) {
    throw new Error('Outbound host is not permitted.');
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(clean) || clean.includes(':')) {
    if (!isPublicIpAddress(clean)) throw new Error('Outbound destination resolved to a restricted network address.');
    return [clean];
  }
  const records = await dnsLookup(clean, { all: true, verbatim: true });
  if (!records || !records.length) throw new Error('Outbound host could not be resolved.');
  for (const rec of records) {
    if (!isPublicIpAddress(rec.address)) {
      throw new Error('Outbound destination resolved to a private or restricted network address.');
    }
  }
  return records.map(r => r.address);
}

export function pinnedLookup(address) {
  const family=isIP(address);
  if(!family || !isPublicIpAddress(address)) throw new Error('Outbound destination is not a public IP address.');
  return (_hostname,options,callback)=>options?.all?callback(null,[{address,family}]):callback(null,address,family);
}

export function postPinnedHttps(url,headers,body,address,requestFn=https.request) {
  return new Promise((resolve,reject)=>{
    const request=requestFn(url,{method:'POST',headers,lookup:pinnedLookup(address),timeout:4000},response=>{
      response.resume();response.on('end',()=>resolve({status:response.statusCode,ok:response.statusCode>=200&&response.statusCode<300}));
    });
    request.on('timeout',()=>request.destroy(new Error('Outbound request timed out.')));
    request.on('error',reject);request.end(body);
  });
}

export function isSafeSmtpHost(hostStr) {
  const host = String(hostStr || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host.length > 253 || /[\s/\\:@?#]/.test(host)) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return false;
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && isPrivateIpv4(host)) return false;
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.includes('::ffff:')
    ) {
      return false;
    }
  }
  return true;
}

const SAMPLE_EVENTS = {
  'alert.test': user => ({
    subject: 'Live delivery connection test',
    summary: `Connection verified from InAttend by ${user.display_name}. Outbound delivery is ready.`,
    payload: { triggeredBy: user.username, testedAt: new Date().toISOString(), environment: process.env.NODE_ENV || 'production' },
  }),
  leave_decision: user => ({
    subject: 'Leave Approved: Ananya Rao (2026-12-18 to 2026-12-19)',
    summary: `Sample transactional alert triggered by ${user.display_name}: Ananya Rao's 2-day Earned Leave request was approved.`,
    payload: { employee: 'Ananya Rao', leaveType: 'Earned Leave', days: 2, decision: 'Approved', sample: true },
  }),
  roster_published: user => ({
    subject: 'Shift Roster Published: Bengaluru HQ (Dec 2026)',
    summary: `Sample transactional alert triggered by ${user.display_name}: 18 shift assignments published for Week 51.`,
    payload: { site: 'Bengaluru HQ', assignments: 18, period: '2026-12-14 to 2026-12-20', sample: true },
  }),
  payslip_published: user => ({
    subject: 'Payslips Published: November 2026 Pay Run',
    summary: `Sample transactional alert triggered by ${user.display_name}: Monthly payslips for November 2026 are now available in My Payslips.`,
    payload: { period: '2026-11', employeesNotified: 48, sample: true },
  }),
  expense_decision: user => ({
    subject: 'Expense Claim Approved: ₹4,850 Client Travel',
    summary: `Sample transactional alert triggered by ${user.display_name}: Claim EXP-2026-104 (₹4,850) approved and queued for reimbursement.`,
    payload: { claimNumber: 'EXP-2026-104', amount: 4850, currency: 'INR', decision: 'Approved', sample: true },
  }),
  onboarding_welcome: user => ({
    subject: 'Welcome to InAttend — Account Ready (EMP-1084)',
    summary: `Sample transactional alert triggered by ${user.display_name}: Employee self-service portal credentials provisioned for Rohan Mehta.`,
    payload: { employeeNumber: 'EMP-1084', username: 'rohan.mehta', role: 'employee', sample: true },
  }),
  approval_escalated: user => ({
    subject: 'Approval SLA Escalated to L2 (48h Threshold)',
    summary: `Sample transactional alert triggered by ${user.display_name}: High-value expense claim exceeded 48h L1 SLA and escalated to Finance Approver.`,
    payload: { module: 'expenses', slaHours: 48, escalatedTo: 'L2 Finance', sample: true },
  }),
  pending_approvals_digest: user => ({
    subject: 'Pending Approvals & SLA Digest',
    summary: `Sample scheduled digest triggered by ${user.display_name}: 9 pending approvals (4 leave, 2 regularizations, 2 expenses, 1 compensation revision · 3 past SLA).`,
    payload: { pendingLeave: 4, pendingRegularizations: 2, pendingExpenses: 2, pendingCompRevisions: 1, overdueTotal: 3, sample: true },
  }),
  missing_punch_reminder: user => ({
    subject: 'Missing Clock-Out Reminder',
    summary: `Sample scheduled reminder triggered by ${user.display_name}: 3 employee(s) clocked in today without a clock-out punch yet.`,
    payload: { missingOutCount: 3, date: new Date().toISOString().slice(0, 10), sample: true },
  }),
  stale_biometric_device: user => ({
    subject: 'Stale Biometric Terminal Alert',
    summary: `Sample scheduled alert triggered by ${user.display_name}: 1 biometric terminal (Gate-B Matrix Cosec) has not reported a heartbeat recently.`,
    payload: { staleCount: 1, devices: ['Gate-B Matrix Cosec'], sample: true },
  }),
  kiosk_terminal_offline: user => ({
    subject: 'Site Kiosk Terminal Offline Alert',
    summary: `Sample hardware alert triggered by ${user.display_name}: Site kiosk terminal (Plant-1 Reception) has not checked in within the configured threshold.`,
    payload: { offlineKiosks: 1, kiosks: ['Plant-1 Reception'], sample: true },
  }),
  offboarding_initiated: user => ({
    subject: 'Exit Clearance Initiated: Rohan Mehta (EMP-1084)',
    summary: `Sample lifecycle alert triggered by ${user.display_name}: Offboarding checklist opened across IT Assets, Access Revocation, Loans & Full-and-Final settlement.`,
    payload: { employee: 'Rohan Mehta', exitType: 'Resignation', lastWorkingDay: '2026-12-31', sample: true },
  }),
  policy_signoff_reminder: user => ({
    subject: 'Action Required: Pending Policy Sign-Off Reminder',
    summary: `Sample compliance reminder triggered by ${user.display_name}: 5 employee(s) have pending digital sign-off for Employee Handbook v2.0.`,
    payload: { policy: 'Employee Handbook', version: '2.0', pendingCount: 5, sample: true },
  }),
};

function safeParseJson(str, fallback = {}) {
  try {
    return JSON.parse(str || '{}');
  } catch {
    return fallback;
  }
}

function sanitizeChannelRow(row) {
  const cfg = safeParseJson(row.config_json, {});
  if (row.kind === 'webhook' || row.kind === 'slack') {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      status: row.status,
      config: {
        url: cfg.url || '',
        channelLabel: cfg.channelLabel || '',
        hasSecret: Boolean(cfg.secret || row.secret_hash),
      },
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  if (row.kind === 'whatsapp') {
    return {
      id: row.id,
      name: row.name,
      kind: 'whatsapp',
      status: row.status,
      config: {
        url: cfg.url || '',
        phoneNumberId: cfg.phoneNumberId || '',
        defaultRecipient: cfg.defaultRecipient || '',
        hasToken: Boolean(cfg.bearerToken || row.secret_hash),
      },
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  return {
    id: row.id,
    name: row.name,
    kind: 'smtp',
    status: row.status,
    config: {
      host: cfg.host || '',
      port: Number(cfg.port || 587),
      secure: Boolean(cfg.secure),
      user: cfg.user || '',
      fromAddress: cfg.fromAddress || '',
      hasPassword: Boolean(cfg.password),
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function dispatchToChannel(channelRow, { eventType, subject, summary, payload, recipients, companyContext = null, html = '', text = '' }) {
  const cfg = safeParseJson(channelRow.config_json, {});
  if (channelRow.kind === 'webhook' || channelRow.kind === 'slack' || channelRow.kind === 'whatsapp') {
    if (!isSafeWebhookUrl(cfg.url)) {
      return { status: 'Failed', detail: 'Blocked unsafe webhook URL.' };
    }
    let bodyObj;
    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'InAttend-Alerts/2.0',
      'X-InAttend-Event': eventType,
    };
    if (channelRow.kind === 'slack') {
      bodyObj = {
        text: `[InAttend] ${subject}: ${summary}`,
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: subject.slice(0, 140) } },
          { type: 'section', text: { type: 'mrkdwn', text: `*${summary}*` } },
          { type: 'context', elements: [{ type: 'mrkdwn', text: `Event: \`${eventType}\` · ${new Date().toISOString()}` }] },
        ],
      };
    } else if (channelRow.kind === 'whatsapp') {
      const toPhone = String(recipients || cfg.defaultRecipient || '').trim();
      bodyObj = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toPhone,
        type: 'text',
        text: { body: `[InAttend] ${subject}\n${summary}` },
        metadata: { event: eventType, phoneNumberId: cfg.phoneNumberId || undefined, data: payload },
      };
      const plainToken = decryptSecret(cfg.bearerToken);
      if (plainToken) headers.Authorization = `Bearer ${plainToken}`;
    } else {
      bodyObj = {
        event: eventType,
        timestamp: new Date().toISOString(),
        subject,
        summary,
        data: payload,
      };
    }
    const body = JSON.stringify(bodyObj);
    const plainSecret = decryptSecret(cfg.secret);
    if (plainSecret) {
      headers['X-InAttend-Signature'] = `sha256=${createHmac('sha256', plainSecret).update(body).digest('hex')}`;
    }
    let addresses;
    try {
      addresses=await assertPublicHostname(new URL(cfg.url).hostname);
    } catch (err) {
      return { status: 'Failed', detail: `Blocked unsafe webhook destination: ${String(err.message || 'restricted host').slice(0, 140)}` };
    }
    try {
      const resp = await postPinnedHttps(cfg.url,headers,body,addresses[0]);
      if (!resp.ok) return { status: 'Failed', detail: `${channelRow.kind.toUpperCase()} responded with HTTP ${resp.status}.` };
      return { status: 'Sent', detail: `${channelRow.kind.toUpperCase()} delivered (HTTP ${resp.status}).` };
    } catch (err) {
      return { status: 'Failed', detail: `${channelRow.kind.toUpperCase()} delivery failed: ${String(err.message || 'network error').slice(0, 180)}` };
    }
  }

  // SMTP channel via nodemailer
  if (!cfg.host || !cfg.fromAddress) {
    return { status: 'Failed', detail: 'SMTP host or from-address is missing.' };
  }
  if (!isSafeSmtpHost(cfg.host)) {
    return { status: 'Failed', detail: 'Blocked unsafe SMTP host (localhost, private, and link-local addresses are not permitted).' };
  }
  let smtpAddresses;
  try {
    smtpAddresses=await assertPublicHostname(cfg.host);
  } catch (err) {
    return { status: 'Failed', detail: `Blocked unsafe SMTP host: ${String(err.message || 'restricted host').slice(0, 140)}` };
  }
  const to = String(recipients || cfg.user || cfg.fromAddress).trim();
  const plainPassword = decryptSecret(cfg.password);
  try {
    const transporter = nodemailer.createTransport({
      host: smtpAddresses[0],
      tls: {servername: cfg.host},
      port: Number(cfg.port || 587),
      secure: Boolean(cfg.secure),
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 5000,
      ...(cfg.user ? { auth: { user: cfg.user, pass: plainPassword } } : {}),
    });
    const branded = buildBrandedEmail({
      companyName: companyContext?.companyName || 'inAttend',
      whiteLabel: Boolean(companyContext?.whiteLabel),
      eventType,
      subject,
      summary,
      payload,
    });
    await transporter.sendMail({
      from: cfg.fromAddress,
      to,
      subject: branded.subject,
      text: text || branded.text,
      html: html || branded.html,
    });
    return { status: 'Sent', detail: `Email dispatched to ${to.slice(0, 120)}.` };
  } catch (err) {
    return { status: 'Failed', detail: `SMTP error: ${String(err.message || 'connection failed').slice(0, 180)}` };
  }
}

/**
 * Triggers live transactional notifications (Email, Slack, WhatsApp, or signed Webhook)
 * for any enabled company alert rule subscribed to `eventType`. Logs every delivery attempt.
 */
export async function triggerTransactionalEvent(db, companyId, eventType, { subject, summary, recipientEmail = '', payload = {}, tenantId = null }) {
  try {
    const resolvedTenantId = tenantId ?? (db.trustedTenantId ? await db.trustedTenantId() : companyId);
    const modState = await loadMergedModuleFlags(db.query, resolvedTenantId, companyId);
    if (!isFlagActive(modState, 'MOD_ALERTS_DIGEST')) {
      return { triggered: 0, skippedReason: 'MODULE_DISABLED', results: [] };
    }
    const rules = await db.query(
      `SELECT r.id, r.channel_id, r.recipients, c.kind, c.config_json, c.secret_hash
       FROM alert_rules r
       JOIN alert_channels c ON c.id=r.channel_id AND c.company_id=r.company_id
       WHERE r.company_id=? AND r.event_type=? AND r.enabled=1 AND c.status='Active'`,
      [companyId, eventType]
    );
    if (!rules.length) return { triggered: 0, results: [] };

    const companyContext = await loadCompanyEmailContext(db.query, companyId);
    const now = new Date().toISOString();
    const safeSummary = sanitizeDeliverySummary(eventType, summary);
    const results = [];
    for (const r of rules) {
      const targetRecipients = [recipientEmail, r.recipients]
        .map(x => String(x || '').trim())
        .filter(Boolean)
        .join(', ');
      const outcome = await dispatchToChannel(
        { kind: r.kind, config_json: r.config_json, secret_hash: r.secret_hash },
        { eventType, subject, summary, payload, recipients: targetRecipients, companyContext }
      );
      await db.query('UPDATE alert_rules SET last_run_at=? WHERE id=? AND company_id=?', [now, r.id, companyId]).catch(() => {});
      await db.query(
        'INSERT INTO alert_deliveries(id,company_id,channel_id,rule_id,event_type,status,detail,payload_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(), companyId, r.channel_id, r.id, eventType, outcome.status, outcome.detail, safeSummary, now]
      ).catch(() => {});
      results.push({ ruleId: r.id, kind: r.kind, ...outcome });
    }
    return { triggered: results.length, results };
  } catch {
    return { triggered: 0, results: [] };
  }
}

export async function sendDirectSmtpEmail(db, companyId, { to, subject, summary, html = '', text = '', eventType = 'password_reset', payload = {} }) {
  try {
    if (!to) return { sent: false, detail: 'No recipient email address.' };
    const scopedDb = db?.provider === 'mssql' && db.trustedTenantRouting && typeof db.scopedTransaction === 'function' && !db.scopedIdentity
      ? requestScopedDb(db, await discoveredCompanyIdentity(db, companyId))
      : db;
    const [channels, companyContext] = await Promise.all([
      scopedDb.query(
        "SELECT id, kind, config_json, secret_hash FROM alert_channels WHERE company_id=? AND kind='smtp' AND status='Active' ORDER BY updated_at DESC LIMIT 1",
        [companyId]
      ),
      loadCompanyEmailContext(scopedDb.query, companyId),
    ]);
    if (!channels.length) return { sent: false, detail: 'No active SMTP channel configured.' };
    const ch = channels[0];
    const outcome = await dispatchToChannel(ch, { eventType, subject, summary, payload, recipients: to, companyContext, html, text });
    const now = new Date().toISOString();
    await scopedDb.query(
      'INSERT INTO alert_deliveries(id,company_id,channel_id,rule_id,event_type,status,detail,payload_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [randomUUID(), companyId, ch.id, null, eventType, outcome.status, outcome.detail, sanitizeDeliverySummary(eventType, summary), now]
    ).catch(() => {});
    return { sent: outcome.status === 'Sent', detail: outcome.detail };
  } catch (err) {
    return { sent: false, detail: String(err?.message || 'SMTP dispatch failed').slice(0, 180) };
  }
}

export function registerAnalyticsAlerts(app, { db, auth, can, wrap, audit }) {
  // ── Executive Workforce Analytics ──────────────────────────────────────────
  app.get('/api/analytics/workforce', auth, can('attendance.read', 'people.read'), wrap(async (req, res) => {
    const days = Math.min(180, Math.max(7, Number(req.query.days || 30) || 30));
    const siteFilter = req.query.siteId ? z.string().uuid().parse(req.query.siteId) : null;
    const companyId = req.user.company_id;

    const now = new Date();
    const loaded = await db.scopedTransaction(req.user, async q => {
      const chosenSite = siteFilter ? (await q('SELECT time_zone FROM sites WHERE company_id=? AND id=?', [companyId, siteFilter]))[0] : null;
      const endDay = localPartsInZone(now.toISOString(), chosenSite?.time_zone || process.env.INATTEND_DEFAULT_TIME_ZONE || 'Asia/Kolkata').date;
      const startDate = new Date(Date.parse(`${endDay}T00:00:00.000Z`) - (days - 1) * 86400000);
      const startDay = startDate.toISOString().slice(0, 10);
      const startIso = new Date(Date.parse(`${startDay}T00:00:00.000Z`) - 86400000).toISOString();
      const endIso = new Date(Date.parse(`${endDay}T23:59:59.999Z`) + 86400000).toISOString();
      const sites = await q("SELECT id,code,name,status FROM sites WHERE company_id=? AND status='Active' ORDER BY name", [companyId]);
      const employees = await q("SELECT id,employee_number,display_name,status FROM employees WHERE company_id=? AND status='Active'", [companyId]);
      const assignments = await q(
        'SELECT a.employee_id,a.site_id,s.name AS site_name,COALESCE(d.name,\'Unassigned\') AS department_name FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN org_masters d ON d.id=a.department_id AND d.company_id=a.company_id WHERE a.company_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)',
        [companyId, endDay, endDay]
      );
      const punches = await q(
        "SELECT employee_id,occurred_at,direction,source,geofence_status,review_status FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<=? AND (review_status IS NULL OR review_status<>'REJECTED')",
        [companyId, startIso, endIso]
      );
      const leaves = await q(
        "SELECT r.employee_id,r.start_date,r.end_date,r.leave_days,COALESCE(t.name,'General Leave') AS leave_type FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id WHERE r.company_id=? AND r.status='Approved' AND r.end_date>=? AND r.start_date<=?",
        [companyId, startDay, endDay]
      );
      const otRows = await q(
        "SELECT employee_id,work_date AS shift_date,approved_ot_minutes AS minutes FROM overtime_approvals WHERE company_id=? AND status='Approved' AND work_date>=? AND work_date<=?",
        [companyId, startDay, endDay]
      ).catch(() => []);
      const compRows = await q(
        "SELECT employee_id,monthly_gross,currency FROM employee_salary_structures WHERE company_id=? AND status='Active'",
        [companyId]
      ).catch(() => []);
      const pendingLeaves = await q("SELECT COUNT(*) AS c FROM leave_requests WHERE company_id=? AND status='Pending'", [companyId]);
      const pendingRegs = await q("SELECT COUNT(*) AS c FROM regularization_requests WHERE company_id=? AND status='Pending'", [companyId]);
      const historicalAssignments = await q('SELECT a.employee_id,a.site_id,a.effective_from,a.effective_to,s.time_zone FROM employee_assignments a JOIN sites s ON s.company_id=a.company_id AND s.id=a.site_id WHERE a.company_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) ORDER BY a.effective_from DESC', [companyId, endDay, startDay]);
      const zoneHistory = await q('SELECT site_id,effective_from,time_zone FROM site_time_zones WHERE company_id=? AND effective_from<=? ORDER BY effective_from DESC', [companyId, endDay]);
      const holidayRows = await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?', [companyId, startDay, endDay]);
      const employmentRows = await q('SELECT employee_id,start_date,end_date FROM employments WHERE company_id=? AND start_date<=? AND (end_date IS NULL OR end_date>=?)', [companyId, endDay, startDay]);
      const assignMapTmp = new Map();
      for (const a of assignments) assignMapTmp.set(a.employee_id, a);
      const histByEmpTmp = new Map();
      for (const a of historicalAssignments) { if (!histByEmpTmp.has(a.employee_id)) histByEmpTmp.set(a.employee_id, []); histByEmpTmp.get(a.employee_id).push(a); }
      const covIds = siteFilter
        ? employees.filter(e => (histByEmpTmp.get(e.id) || []).some(a => a.site_id === siteFilter)).map(e => e.id)
        : employees.map(e => e.id);
      const offMatrix = {};
      for (let i = 0; i < covIds.length; i += 500) {
        Object.assign(offMatrix, await employeeWeeklyOffMatrix(q, companyId, covIds.slice(i, i + 500), startDay, endDay));
      }
      return { endDay, startDate, startDay, sites, employees, assignments, punches, leaves, otRows, compRows, pendingLeaves, pendingRegs, historicalAssignments, zoneHistory, holidayRows, employmentRows, offMatrix };
    });
    const { endDay, startDate, startDay, sites, employees, assignments, punches, leaves, otRows, compRows, pendingLeaves, pendingRegs, historicalAssignments, zoneHistory, holidayRows, employmentRows, offMatrix } = loaded;

    const assignMap = new Map();
    for (const a of assignments) assignMap.set(a.employee_id, a);

    const compMap = new Map();
    let currency = 'INR';
    for (const c of compRows) {
      compMap.set(c.employee_id, Number(c.monthly_gross || 0));
      if (c.currency) currency = c.currency;
    }

    const activeEmpIds = new Set(
      employees
        .filter(e => {
          if (!siteFilter) return true;
          return assignMap.get(e.id)?.site_id === siteFilter;
        })
        .map(e => e.id)
    );

    const assignmentsByEmployee=new Map();for(const a of historicalAssignments){if(!assignmentsByEmployee.has(a.employee_id))assignmentsByEmployee.set(a.employee_id,[]);assignmentsByEmployee.get(a.employee_id).push(a)}
    const assignmentForDay=(id,date)=>(assignmentsByEmployee.get(id)||[]).find(x=>x.effective_from<=date&&(!x.effective_to||x.effective_to>=date));
    const coverageIds=siteFilter?employees.filter(e=>(assignmentsByEmployee.get(e.id)||[]).some(a=>a.site_id===siteFilter)).map(e=>e.id):[...activeEmpIds];const coverageIdSet=new Set(coverageIds);
    const localDay=p=>{const rows=assignmentsByEmployee.get(p.employee_id)||[];let date=String(p.occurred_at).slice(0,10),a=rows.find(x=>x.effective_from<=date&&(!x.effective_to||x.effective_to>=date));let zone=zoneHistory.find(z=>z.site_id===a?.site_id&&z.effective_from<=date)?.time_zone||a?.time_zone||'Asia/Kolkata';date=localPartsInZone(p.occurred_at,zone).date;a=rows.find(x=>x.effective_from<=date&&(!x.effective_to||x.effective_to>=date));zone=zoneHistory.find(z=>z.site_id===a?.site_id&&z.effective_from<=date)?.time_zone||a?.time_zone||'Asia/Kolkata';return localPartsInZone(p.occurred_at,zone).date;};
    const scopedPunches = punches.filter(p => {if(!coverageIdSet.has(p.employee_id))return false;const date=localDay(p);return date>=startDay&&date<=endDay&&(!siteFilter||assignmentForDay(p.employee_id,date)?.site_id===siteFilter)});
    const scopedLeaves = leaves.filter(l => coverageIdSet.has(l.employee_id));
    const scopedOt = otRows.filter(o => activeEmpIds.has(o.employee_id));

    // Build daily trend buckets
    const dailyMap = new Map();
    for (let i = 0; i < days; i++) {
      const d = new Date(startDate.getTime() + i * 86400000).toISOString().slice(0, 10);
      dailyMap.set(d, { date: d, presentSet: new Set(), punches: 0, onLeaveSet: new Set(), outsideGeofence: 0 });
    }

    let geoTagged = 0;
    let geoVerified = 0;
    let geoOutside = 0;

    for (const p of scopedPunches) {
      const day = localDay(p);
      const bucket = dailyMap.get(day);
      if (bucket) {
        bucket.presentSet.add(p.employee_id);
        bucket.punches += 1;
        if (p.geofence_status === 'outside') bucket.outsideGeofence += 1;
      }
      if (p.geofence_status === 'inside' || p.geofence_status === 'verified') {
        geoTagged++;
        geoVerified++;
      } else if (p.geofence_status === 'outside') {
        geoTagged++;
        geoOutside++;
      }
    }

    for (const l of scopedLeaves) {
      const from = l.start_date > startDay ? l.start_date : startDay;
      const to = l.end_date < endDay ? l.end_date : endDay;
      const cur = new Date(`${from}T00:00:00.000Z`);
      const last = new Date(`${to}T00:00:00.000Z`);
      while (cur <= last) {
        const key = cur.toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (bucket) bucket.onLeaveSet.add(l.employee_id);
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    const dailyTrend = [...dailyMap.values()].map(b => ({
      date: b.date,
      present: b.presentSet.size,
      onLeave: b.onLeaveSet.size,
      punches: b.punches,
      outsideGeofence: b.outsideGeofence,
    }));

    const scopedIds=coverageIds;
    const employmentMap=new Map();for(const e of employmentRows){if(!employmentMap.has(e.employee_id))employmentMap.set(e.employee_id,[]);employmentMap.get(e.employee_id).push(e)}
    const eligible=(id,date)=>(employmentMap.get(id)||[]).some(e=>e.start_date<=date&&(!e.end_date||e.end_date>=date))&&(!siteFilter||assignmentForDay(id,date)?.site_id===siteFilter);
    const coverage=computeWorkingDayCoverage([...dailyMap.values()],scopedIds,offMatrix,new Set(holidayRows.map(h=>h.holiday_date)),eligible);
    const compliancePct=coverage.percentage;

    // Site and department breakdowns
    const siteStats = new Map();
    for (const s of sites) {
      if (siteFilter && s.id !== siteFilter) continue;
      siteStats.set(s.id, {
        siteId: s.id,
        siteName: s.name,
        code: s.code,
        headcount: 0,
        punches: 0,
        overtimeMinutes: 0,
        estOvertimeCost: 0,
        leaveDays: 0,
        geoTagged: 0,
        geoVerified: 0,
      });
    }

    const deptStats = new Map();
    const ensureDept = name => {
      if (!deptStats.has(name)) {
        deptStats.set(name, { departmentName: name, headcount: 0, leaveDays: 0, overtimeMinutes: 0, estOvertimeCost: 0 });
      }
      return deptStats.get(name);
    };

    for (const empId of activeEmpIds) {
      const a = assignMap.get(empId);
      if (a && siteStats.has(a.site_id)) siteStats.get(a.site_id).headcount += 1;
      ensureDept(a?.department_name || 'Unassigned').headcount += 1;
    }

    for (const p of scopedPunches) {
      const a = assignMap.get(p.employee_id);
      if (a && siteStats.has(a.site_id)) {
        const st = siteStats.get(a.site_id);
        st.punches += 1;
        if (p.geofence_status === 'inside' || p.geofence_status === 'verified') { st.geoTagged++; st.geoVerified++; }
        else if (p.geofence_status === 'outside') { st.geoTagged++; }
      }
    }

    let totalOtMinutes = 0;
    let totalOtCost = 0;
    for (const o of scopedOt) {
      const mins = Number(o.minutes || 0);
      const monthlyGross = compMap.get(o.employee_id) || 45000;
      const hourlyRate = monthlyGross / 240;
      const cost = (mins / 60) * hourlyRate * 1.5;
      totalOtMinutes += mins;
      totalOtCost += cost;
      const a = assignMap.get(o.employee_id);
      if (a && siteStats.has(a.site_id)) {
        siteStats.get(a.site_id).overtimeMinutes += mins;
        siteStats.get(a.site_id).estOvertimeCost += cost;
      }
      const d = ensureDept(a?.department_name || 'Unassigned');
      d.overtimeMinutes += mins;
      d.estOvertimeCost += cost;
    }

    let totalLeaveDays = 0;
    const leaveByType = new Map();
    for (const l of scopedLeaves) {
      const dCount = Number(l.leave_days || 0);
      totalLeaveDays += dCount;
      const lt = l.leave_type || 'General Leave';
      const cur = leaveByType.get(lt) || { leaveType: lt, requests: 0, days: 0 };
      cur.requests += 1;
      cur.days += dCount;
      leaveByType.set(lt, cur);
      const a = assignMap.get(l.employee_id);
      if (a && siteStats.has(a.site_id)) siteStats.get(a.site_id).leaveDays += dCount;
      ensureDept(a?.department_name || 'Unassigned').leaveDays += dCount;
    }

    res.json({
      period: { days, startDay, endDay, siteId: siteFilter },
      currency,
      sites: sites.map(s => ({ id: s.id, code: s.code, name: s.name })),
      kpis: {
        activeHeadcount: activeEmpIds.size,
        compliancePct,
        totalPunches: scopedPunches.length,
        overtimeHours: Math.round((totalOtMinutes / 60) * 10) / 10,
        estOvertimeCost: Math.round(totalOtCost),
        leaveDays: Math.round(totalLeaveDays * 10) / 10,
        geofenceVerifiedPct: geoTagged ? Math.round((geoVerified / geoTagged) * 1000) / 10 : null,
        geofenceOutsideCount: geoOutside,
        pendingApprovals: Number(pendingLeaves[0]?.c || 0) + Number(pendingRegs[0]?.c || 0),
      },
      dailyTrend,
      siteBreakdown: [...siteStats.values()].map(s => ({
        siteId: s.siteId,
        siteName: s.siteName,
        code: s.code,
        headcount: s.headcount,
        punches: s.punches,
        overtimeHours: Math.round((s.overtimeMinutes / 60) * 10) / 10,
        estOvertimeCost: Math.round(s.estOvertimeCost),
        leaveDays: Math.round(s.leaveDays * 10) / 10,
        geofenceVerifiedPct: s.geoTagged ? Math.round((s.geoVerified / s.geoTagged) * 100) : null,
      })),
      departmentBreakdown: [...deptStats.values()]
        .map(d => ({
          departmentName: d.departmentName,
          headcount: d.headcount,
          leaveDays: Math.round(d.leaveDays * 10) / 10,
          overtimeHours: Math.round((d.overtimeMinutes / 60) * 10) / 10,
          estOvertimeCost: Math.round(d.estOvertimeCost),
        }))
        .sort((a, b) => b.headcount - a.headcount),
      leaveBreakdown: [...leaveByType.values()].sort((a, b) => b.days - a.days),
    });
  }));

  // ── Alert Channels (SMTP & Webhook) ────────────────────────────────────────
  app.get('/api/alerts/channels', auth, can('system.read', 'company.configure'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db, req.user).query(
      'SELECT id,name,kind,config_json,secret_hash,status,created_at,updated_at FROM alert_channels WHERE company_id=? ORDER BY created_at DESC',
      [req.user.company_id]
    );
    res.json(rows.map(sanitizeChannelRow));
  }));

  app.post('/api/alerts/channels', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const base = z.object({
      name: text(2, 120),
      kind: z.enum(['webhook', 'smtp', 'slack', 'whatsapp']),
      url: z.string().trim().max(500).optional(),
      secret: z.string().max(200).optional(),
      channelLabel: z.string().trim().max(100).optional(),
      phoneNumberId: z.string().trim().max(80).optional(),
      defaultRecipient: z.string().trim().max(40).optional(),
      bearerToken: z.string().max(400).optional(),
      host: z.string().trim().max(200).optional(),
      port: z.coerce.number().int().min(1).max(65535).optional(),
      secure: z.boolean().optional(),
      user: z.string().trim().max(200).optional(),
      password: z.string().max(200).optional(),
      fromAddress: z.string().trim().email().max(200).optional(),
    }).parse(req.body);

    let configObj;
    let secretHashVal = null;

    if (base.kind === 'webhook' || base.kind === 'slack') {
      if (!base.url || !isSafeWebhookUrl(base.url)) {
        return res.status(400).json({ error: 'Webhook URL must use HTTPS and point to a public host (private, localhost, and metadata addresses are blocked).' });
      }
      const cleanSecret = (base.secret || '').trim();
      configObj = { url: base.url, secret: cleanSecret ? encryptSecret(cleanSecret) : '', channelLabel: base.channelLabel || '' };
      if (cleanSecret) secretHashVal = tokenHash(cleanSecret);
    } else if (base.kind === 'whatsapp') {
      if (!base.url || !isSafeWebhookUrl(base.url)) {
        return res.status(400).json({ error: 'WhatsApp API endpoint must use HTTPS and point to a public host.' });
      }
      const cleanToken = (base.bearerToken || '').trim();
      configObj = {
        url: base.url,
        phoneNumberId: base.phoneNumberId || '',
        defaultRecipient: base.defaultRecipient || '',
        bearerToken: cleanToken ? encryptSecret(cleanToken) : '',
      };
      if (cleanToken) secretHashVal = tokenHash(cleanToken);
    } else {
      if (!base.host || !base.fromAddress) {
        return res.status(400).json({ error: 'SMTP host and from email address are required.' });
      }
      if (!isSafeSmtpHost(base.host)) {
        return res.status(400).json({ error: 'SMTP host must be a public hostname or IP (localhost, private, and metadata addresses are blocked).' });
      }
      configObj = {
        host: base.host,
        port: base.port || 587,
        secure: Boolean(base.secure),
        user: base.user || '',
        password: base.password ? encryptSecret(base.password) : '',
        fromAddress: base.fromAddress,
      };
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const created = await db.scopedTransaction(req.user, async q => {
      await q(
        'INSERT INTO alert_channels(id,company_id,name,kind,config_json,secret_hash,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        [id, req.user.company_id, base.name, base.kind, JSON.stringify(configObj), secretHashVal, 'Active', req.user.id, now, now]
      );
      await audit(q, req.user, 'alert.channel_created', id);
      return q('SELECT id,name,kind,config_json,secret_hash,status,created_at,updated_at FROM alert_channels WHERE id=? AND company_id=?', [id, req.user.company_id]);
    });
    res.status(201).json(sanitizeChannelRow(created[0]));
  }));

  app.put('/api/alerts/channels/:id', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const scoped = requestScopedDb(db, req.user);
    const existingRows = await scoped.query('SELECT * FROM alert_channels WHERE id=? AND company_id=?', [id, req.user.company_id]);
    if (!existingRows.length) return res.status(404).json({ error: 'Alert channel not found.' });
    const existing = existingRows[0];
    const prevCfg = safeParseJson(existing.config_json, {});

    const base = z.object({
      name: text(2, 120),
      kind: z.enum(['webhook', 'smtp', 'slack', 'whatsapp']).optional(),
      status: z.enum(['Active', 'Paused']).optional(),
      url: z.string().trim().max(500).optional(),
      secret: z.string().max(200).optional(),
      clearSecret: z.boolean().optional(),
      channelLabel: z.string().trim().max(100).optional(),
      phoneNumberId: z.string().trim().max(80).optional(),
      defaultRecipient: z.string().trim().max(40).optional(),
      bearerToken: z.string().max(400).optional(),
      host: z.string().trim().max(200).optional(),
      port: z.coerce.number().int().min(1).max(65535).optional(),
      secure: z.boolean().optional(),
      user: z.string().trim().max(200).optional(),
      password: z.string().max(200).optional(),
      fromAddress: z.string().trim().email().max(200).optional(),
    }).parse(req.body);

    const kind = base.kind || existing.kind;
    const status = base.status || existing.status || 'Active';
    let configObj;
    let secretHashVal = existing.secret_hash || null;

    if (kind === 'webhook' || kind === 'slack') {
      const nextUrl = (base.url ?? prevCfg.url ?? '').trim();
      if (!nextUrl || !isSafeWebhookUrl(nextUrl)) {
        return res.status(400).json({ error: 'Webhook URL must use HTTPS and point to a public host (private, localhost, and metadata addresses are blocked).' });
      }
      const typedSecret = (base.secret || '').trim();
      const rawSecret = base.clearSecret ? '' : (typedSecret || (existing.kind === kind ? decryptSecret(prevCfg.secret || '') : ''));
      const storedSecret = rawSecret ? encryptSecret(rawSecret) : '';
      configObj = { url: nextUrl, secret: storedSecret, channelLabel: base.channelLabel ?? (existing.kind === kind ? (prevCfg.channelLabel || '') : '') };
      secretHashVal = rawSecret ? tokenHash(rawSecret) : null;
    } else if (kind === 'whatsapp') {
      const nextUrl = (base.url ?? prevCfg.url ?? '').trim();
      if (!nextUrl || !isSafeWebhookUrl(nextUrl)) {
        return res.status(400).json({ error: 'WhatsApp API endpoint must use HTTPS and point to a public host.' });
      }
      const typedToken = (base.bearerToken || '').trim();
      const rawToken = base.clearSecret ? '' : (typedToken || (existing.kind === 'whatsapp' ? decryptSecret(prevCfg.bearerToken || '') : ''));
      const storedToken = rawToken ? encryptSecret(rawToken) : '';
      configObj = {
        url: nextUrl,
        phoneNumberId: base.phoneNumberId ?? (existing.kind === 'whatsapp' ? (prevCfg.phoneNumberId || '') : ''),
        defaultRecipient: base.defaultRecipient ?? (existing.kind === 'whatsapp' ? (prevCfg.defaultRecipient || '') : ''),
        bearerToken: storedToken,
      };
      secretHashVal = rawToken ? tokenHash(rawToken) : null;
    } else {
      const nextHost = (base.host ?? (existing.kind === 'smtp' ? prevCfg.host : '') ?? '').trim();
      const nextFrom = (base.fromAddress ?? (existing.kind === 'smtp' ? prevCfg.fromAddress : '') ?? '').trim();
      if (!nextHost || !nextFrom) {
        return res.status(400).json({ error: 'SMTP host and from email address are required.' });
      }
      if (!isSafeSmtpHost(nextHost)) {
        return res.status(400).json({ error: 'SMTP host must be a public hostname or IP (localhost, private, and metadata addresses are blocked).' });
      }
      const typedPass = base.password || '';
      const rawPass = base.clearSecret ? '' : (typedPass || (existing.kind === 'smtp' ? decryptSecret(prevCfg.password || '') : ''));
      const storedPass = rawPass ? encryptSecret(rawPass) : '';
      configObj = {
        host: nextHost,
        port: base.port ?? (existing.kind === 'smtp' ? Number(prevCfg.port || 587) : 587),
        secure: base.secure === undefined ? (existing.kind === 'smtp' ? Boolean(prevCfg.secure) : false) : Boolean(base.secure),
        user: base.user ?? (existing.kind === 'smtp' ? (prevCfg.user || '') : ''),
        password: storedPass,
        fromAddress: nextFrom,
      };
      secretHashVal = null;
    }

    const now = new Date().toISOString();
    const updated = await db.scopedTransaction(req.user, async q => {
      await q(
        'UPDATE alert_channels SET name=?,kind=?,config_json=?,secret_hash=?,status=?,updated_at=? WHERE id=? AND company_id=?',
        [base.name, kind, JSON.stringify(configObj), secretHashVal, status, now, id, req.user.company_id]
      );
      await audit(q, req.user, 'alert.channel_updated', id);
      return q('SELECT id,name,kind,config_json,secret_hash,status,created_at,updated_at FROM alert_channels WHERE id=? AND company_id=?', [id, req.user.company_id]);
    });
    res.json(sanitizeChannelRow(updated[0]));
  }));

  app.patch('/api/alerts/channels/:id/status', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { status } = z.object({ status: z.enum(['Active', 'Paused']) }).parse(req.body);
    const now = new Date().toISOString();
    const found = await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id FROM alert_channels WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) return false;
      await q('UPDATE alert_channels SET status=?,updated_at=? WHERE id=? AND company_id=?', [status, now, id, req.user.company_id]);
      await audit(q, req.user, 'alert.channel_status_changed', `${id}:${status}`);
      return true;
    });
    if (!found) return res.status(404).json({ error: 'Alert channel not found.' });
    res.json({ id, status });
  }));

  app.post('/api/alerts/verify-smtp', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const data = z.object({
      channelId: z.string().uuid().optional(),
      host: z.string().trim().min(1).max(200),
      port: z.coerce.number().int().min(1).max(65535).default(587),
      secure: z.boolean().optional().default(false),
      user: z.string().trim().max(200).optional(),
      password: z.string().max(200).optional(),
    }).parse(req.body);

    if (!isSafeSmtpHost(data.host)) {
      return res.status(400).json({ error: 'SMTP host must be a public hostname or IP (localhost, private, and metadata addresses are blocked).' });
    }

    let password = data.password || '';
    if (!password && data.channelId) {
      const existing = await requestScopedDb(db, req.user).query('SELECT kind,config_json FROM alert_channels WHERE id=? AND company_id=?', [data.channelId, req.user.company_id]);
      if (existing.length && existing[0].kind === 'smtp') {
        const prev = safeParseJson(existing[0].config_json, {});
        if (prev.password) password = decryptSecret(prev.password);
      }
    }

    const started = Date.now();
    try {
      const addresses=await assertPublicHostname(data.host);
      const transporter = nodemailer.createTransport({
        host: addresses[0],
        tls: {servername: data.host},
        port: data.port,
        secure: Boolean(data.secure),
        connectionTimeout: 4500,
        greetingTimeout: 4500,
        socketTimeout: 5000,
        ...(data.user ? { auth: { user: data.user, pass: password } } : {}),
      });
      await transporter.verify();
      const latencyMs = Date.now() - started;
      return res.json({
        ok: true,
        latencyMs,
        host: data.host,
        port: data.port,
        secure: Boolean(data.secure),
        detail: `SMTP handshake verified (${data.host}:${data.port} via ${data.secure ? 'TLS' : 'STARTTLS'} in ${latencyMs}ms).`,
      });
    } catch (err) {
      const latencyMs = Date.now() - started;
      return res.json({
        ok: false,
        latencyMs,
        host: data.host,
        port: data.port,
        secure: Boolean(data.secure),
        detail: `SMTP verification failed: ${String(err.message || 'unable to connect').slice(0, 200)}`,
      });
    }
  }));

  app.delete('/api/alerts/channels/:id', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id FROM alert_channels WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw Object.assign(new Error('Alert channel not found.'), { status: 404 });
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_alert_deliveries ?, ?', [id, req.user.company_id]);
      else await q('DELETE FROM alert_deliveries WHERE channel_id=? AND company_id=?', [id, req.user.company_id]);
      if (db.provider === 'mssql') {
        await q('EXEC dbo.inattend_scoped_delete_alert_rules_by_channel ?, ?', [id, req.user.company_id]);
        await q('EXEC dbo.inattend_scoped_delete_alert_channel ?, ?', [id, req.user.company_id]);
      } else {
        await q('DELETE FROM alert_rules WHERE channel_id=? AND company_id=?', [id, req.user.company_id]);
        await q('DELETE FROM alert_channels WHERE id=? AND company_id=?', [id, req.user.company_id]);
      }
      await audit(q, req.user, 'alert.channel_deleted', id);
    });
    res.status(204).end();
  }));

  // ── Alert Rules ────────────────────────────────────────────────────────────
  app.get('/api/alerts/rules', auth, can('system.read', 'company.configure'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db, req.user).query(
      'SELECT r.id,r.channel_id,c.name AS channel_name,c.kind AS channel_kind,r.event_type,r.enabled,r.threshold_value,r.recipients,r.last_run_at,r.created_at FROM alert_rules r JOIN alert_channels c ON c.id=r.channel_id AND c.company_id=r.company_id WHERE r.company_id=? ORDER BY r.created_at DESC',
      [req.user.company_id]
    );
    res.json(rows.map(r => ({
      id: r.id,
      channelId: r.channel_id,
      channelName: r.channel_name,
      channelKind: r.channel_kind,
      eventType: r.event_type,
      enabled: Boolean(r.enabled),
      thresholdValue: Number(r.threshold_value || 1),
      recipients: r.recipients || '',
      lastRunAt: r.last_run_at,
      createdAt: r.created_at,
    })));
  }));

  app.post('/api/alerts/rules', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const data = z.object({
      channelId: z.string().uuid(),
      eventType: z.enum(EVENT_TYPES),
      enabled: z.boolean().default(true),
      thresholdValue: z.coerce.number().int().min(1).max(1000).default(1),
      recipients: z.string().trim().max(400).optional(),
    }).parse(req.body);

    const id = randomUUID();
    const now = new Date().toISOString();
    await db.scopedTransaction(req.user, async q => {
      const ch = await q('SELECT id FROM alert_channels WHERE id=? AND company_id=?', [data.channelId, req.user.company_id]);
      if (!ch.length) throw Object.assign(new Error('Alert channel not found.'), { status: 404 });
      await q(
        'INSERT INTO alert_rules(id,company_id,channel_id,event_type,enabled,threshold_value,recipients,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [id, req.user.company_id, data.channelId, data.eventType, data.enabled ? 1 : 0, data.thresholdValue, data.recipients || null, req.user.id, now]
      );
      await audit(q, req.user, 'alert.rule_created', id);
    });
    res.status(201).json({ id });
  }));

  app.patch('/api/alerts/rules/:id', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const data = z.object({
      channelId: z.string().uuid().optional(),
      eventType: z.enum(EVENT_TYPES).optional(),
      enabled: z.boolean().optional(),
      thresholdValue: z.coerce.number().int().min(1).max(1000).optional(),
      recipients: z.string().trim().max(400).optional(),
    }).parse(req.body);

    await db.scopedTransaction(req.user, async q => {
      const existing = await q('SELECT id,channel_id,event_type,enabled,threshold_value,recipients FROM alert_rules WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!existing.length) throw Object.assign(new Error('Alert rule not found.'), { status: 404 });
      const row = existing[0];
      if (data.channelId && data.channelId !== row.channel_id) {
        const ch = await q('SELECT id FROM alert_channels WHERE id=? AND company_id=?', [data.channelId, req.user.company_id]);
        if (!ch.length) throw Object.assign(new Error('Target alert channel not found.'), { status: 404 });
      }
      await q(
        'UPDATE alert_rules SET channel_id=?,event_type=?,enabled=?,threshold_value=?,recipients=? WHERE id=? AND company_id=?',
        [
          data.channelId || row.channel_id,
          data.eventType || row.event_type,
          data.enabled === undefined ? row.enabled : (data.enabled ? 1 : 0),
          data.thresholdValue ?? row.threshold_value,
          data.recipients === undefined ? row.recipients : (data.recipients || null),
          id,
          req.user.company_id,
        ]
      );
      await audit(q, req.user, 'alert.rule_updated', id);
    });
    res.status(204).end();
  }));

  app.delete('/api/alerts/rules/:id', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    if (db.provider === 'mssql') await requestScopedDb(db, req.user).query('EXEC dbo.inattend_scoped_delete_alert_rule ?, ?', [id, req.user.company_id]);
    else await requestScopedDb(db, req.user).query('DELETE FROM alert_rules WHERE id=? AND company_id=?', [id, req.user.company_id]);
    res.status(204).end();
  }));

  // ── Test & Run Rule Checks ─────────────────────────────────────────────────
  app.post('/api/alerts/test/:channelId', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const channelId = z.string().uuid().parse(req.params.channelId);
    const body = z.object({
      recipients: z.string().trim().max(400).optional(),
      eventType: z.enum(['alert.test', ...EVENT_TYPES]).optional().default('alert.test'),
    }).parse(req.body || {});
    const scoped = requestScopedDb(db, req.user);
    const rows = await scoped.query('SELECT * FROM alert_channels WHERE id=? AND company_id=?', [channelId, req.user.company_id]);
    if (!rows.length) return res.status(404).json({ error: 'Alert channel not found.' });

    const builder = SAMPLE_EVENTS[body.eventType] || SAMPLE_EVENTS['alert.test'];
    const sample = builder(req.user);
    const companyContext = await loadCompanyEmailContext(scoped.query, req.user.company_id);
    const started = Date.now();
    const result = await dispatchToChannel(rows[0], {
      eventType: body.eventType,
      subject: sample.subject,
      summary: sample.summary,
      payload: sample.payload,
      recipients: body.recipients,
      companyContext,
    });
    const latencyMs = Date.now() - started;

    const delivId = randomUUID();
    const safeSummary = sanitizeDeliverySummary(body.eventType, sample.summary);
    await scoped.query(
      'INSERT INTO alert_deliveries(id,company_id,channel_id,rule_id,event_type,status,detail,payload_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [delivId, req.user.company_id, channelId, null, body.eventType, result.status, result.detail, safeSummary, new Date().toISOString()]
    );
    res.json({
      id: delivId,
      status: result.status,
      detail: result.detail,
      latencyMs,
      eventType: body.eventType,
      subject: sample.subject,
      summary: sample.summary,
    });
  }));

  app.post('/api/alerts/run-check', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const out = await evaluateCompanyAlertChecks(requestScopedDb(db, req.user), req.user.company_id, {
      tenantId: req.user.tenant_id || req.user.home_company_id || req.user.company_id,
    });
    res.json(out);
  }));

  // ── Automated Scheduler Config, SLA Digest Preview & Real-Time Hardware Monitor ──
  app.get('/api/alerts/scheduler', auth, can('system.read', 'company.configure'), wrap(async (req, res) => {
    const scoped = requestScopedDb(db, req.user);
    const tenantId = req.user.tenant_id || req.user.home_company_id || req.user.company_id;
    const cfg = await loadAlertSchedulerConfig(scoped, req.user.company_id);
    const [slaSnapshot, hardware] = await Promise.all([
      computeSlaDigestSnapshot(scoped, req.user.company_id, cfg.slaThresholdHours, tenantId),
      computeHardwareHealthSnapshot(scoped, req.user.company_id, {
        deviceOfflineMinutes: cfg.deviceOfflineMinutes,
        kioskOfflineMinutes: cfg.kioskOfflineMinutes,
      }),
    ]);
    res.json({ config: cfg, slaSnapshot, hardware });
  }));

  app.put('/api/alerts/scheduler', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const d = z.object({
      digestEnabled: z.boolean(),
      digestHourUtc: z.coerce.number().int().min(0).max(23).default(4),
      digestWeekdaysOnly: z.boolean().default(true),
      slaThresholdHours: z.coerce.number().int().min(1).max(720).default(48),
      deviceMonitorEnabled: z.boolean(),
      deviceOfflineMinutes: z.coerce.number().int().min(5).max(2880).default(60),
      kioskOfflineMinutes: z.coerce.number().int().min(5).max(1440).default(30),
    }).parse(req.body);

    const now = new Date().toISOString();
    const c = req.user.company_id;
    const scoped = requestScopedDb(db, req.user);
    await scoped.transaction(async q => {
      const existing = await q('SELECT company_id FROM alert_scheduler_config WHERE company_id=?', [c]);
      if (existing.length) {
        await q(
          `UPDATE alert_scheduler_config
           SET digest_enabled=?, digest_hour_utc=?, digest_weekdays_only=?, sla_threshold_hours=?,
               device_monitor_enabled=?, device_offline_minutes=?, kiosk_offline_minutes=?, updated_by=?, updated_at=?
           WHERE company_id=?`,
          [
            d.digestEnabled ? 1 : 0, d.digestHourUtc, d.digestWeekdaysOnly ? 1 : 0, d.slaThresholdHours,
            d.deviceMonitorEnabled ? 1 : 0, d.deviceOfflineMinutes, d.kioskOfflineMinutes, req.user.id, now, c,
          ]
        );
      } else {
        await q(
          `INSERT INTO alert_scheduler_config(company_id,digest_enabled,digest_hour_utc,digest_weekdays_only,sla_threshold_hours,device_monitor_enabled,device_offline_minutes,kiosk_offline_minutes,updated_by,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?)`,
          [
            c, d.digestEnabled ? 1 : 0, d.digestHourUtc, d.digestWeekdaysOnly ? 1 : 0, d.slaThresholdHours,
            d.deviceMonitorEnabled ? 1 : 0, d.deviceOfflineMinutes, d.kioskOfflineMinutes, req.user.id, now,
          ]
        );
      }
      await audit(q, req.user, 'alert.scheduler_updated', c);
    });
    res.json({ config: await loadAlertSchedulerConfig(scoped, c) });
  }));

  app.get('/api/alerts/sla-digest/preview', auth, can('system.read', 'company.configure', 'people.read'), wrap(async (req, res) => {
    const scoped = requestScopedDb(db, req.user);
    const tenantId = req.user.tenant_id || req.user.home_company_id || req.user.company_id;
    const cfg = await loadAlertSchedulerConfig(scoped, req.user.company_id);
    const hours = req.query.slaHours ? Math.max(1, Math.min(720, Number(req.query.slaHours) || cfg.slaThresholdHours)) : cfg.slaThresholdHours;
    res.json(await computeSlaDigestSnapshot(scoped, req.user.company_id, hours, tenantId));
  }));

  app.post('/api/alerts/run-device-check', auth, can('company.configure', 'access.admins', 'devices.manage'), wrap(async (req, res) => {
    const scoped = requestScopedDb(db, req.user);
    const tenantId = req.user.tenant_id || req.user.home_company_id || req.user.company_id;
    const cfg = await loadAlertSchedulerConfig(scoped, req.user.company_id);
    const out = await evaluateCompanyAlertChecks(scoped, req.user.company_id, {
      tenantId,
      onlyEvents: ['stale_biometric_device', 'kiosk_terminal_offline'],
      deviceOfflineMinutes: cfg.deviceOfflineMinutes,
      kioskOfflineMinutes: cfg.kioskOfflineMinutes,
    });
    const hardware = await computeHardwareHealthSnapshot(scoped, req.user.company_id, {
      deviceOfflineMinutes: cfg.deviceOfflineMinutes,
      kioskOfflineMinutes: cfg.kioskOfflineMinutes,
    });
    res.json({ ...out, hardware });
  }));

  app.get('/api/alerts/deliveries', auth, can('system.read', 'company.configure'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db, req.user).query(
      'SELECT d.id,d.channel_id,d.rule_id,c.name AS channel_name,c.kind AS channel_kind,d.event_type,d.status,d.detail,d.payload_summary,d.created_at FROM alert_deliveries d JOIN alert_channels c ON c.id=d.channel_id AND c.company_id=d.company_id WHERE d.company_id=? ORDER BY d.created_at DESC LIMIT 100',
      [req.user.company_id]
    );
    res.json(rows.map(r => ({
      id: r.id,
      channelId: r.channel_id,
      ruleId: r.rule_id,
      channelName: r.channel_name,
      channelKind: r.channel_kind,
      eventType: r.event_type,
      status: r.status,
      detail: r.detail,
      summary: r.payload_summary,
      createdAt: r.created_at,
    })));
  }));

  app.post('/api/alerts/deliveries/:id/retry', auth, can('company.configure', 'access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const scoped = requestScopedDb(db, req.user);
    const rows = await scoped.query(
      `SELECT d.id,d.channel_id,d.rule_id,d.event_type,d.payload_summary,
              c.kind,c.config_json,c.secret_hash,r.recipients
       FROM alert_deliveries d
       JOIN alert_channels c ON c.id=d.channel_id AND c.company_id=d.company_id
       LEFT JOIN alert_rules r ON r.id=d.rule_id AND r.company_id=d.company_id
       WHERE d.id=? AND d.company_id=?`,
      [id, req.user.company_id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Delivery record not found.' });
    const rec = rows[0];
    const companyContext = await loadCompanyEmailContext(scoped.query, req.user.company_id);
    const started = Date.now();
    const outcome = await dispatchToChannel(
      { kind: rec.kind, config_json: rec.config_json, secret_hash: rec.secret_hash },
      {
        eventType: rec.event_type,
        subject: `Retry: ${rec.event_type.replace(/_/g, ' ')}`,
        summary: rec.payload_summary || 'Retried notification delivery',
        payload: { retriedDeliveryId: rec.id, retriedBy: req.user.username, retriedAt: new Date().toISOString() },
        recipients: rec.recipients || undefined,
        companyContext,
      }
    );
    const latencyMs = Date.now() - started;
    const newId = randomUUID();
    const now = new Date().toISOString();
    await scoped.transaction(async q => {
      await q(
        'INSERT INTO alert_deliveries(id,company_id,channel_id,rule_id,event_type,status,detail,payload_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [newId, req.user.company_id, rec.channel_id, rec.rule_id, rec.event_type, outcome.status, `Retry · ${outcome.detail}`, rec.payload_summary, now]
      );
      await audit(q, req.user, 'alert.delivery_retried', `${rec.id}->${newId}`);
    });
    res.json({ id: newId, status: outcome.status, detail: outcome.detail, latencyMs });
  }));
}

export async function loadAlertSchedulerConfig(db, companyId) {
  const rows = await db.query('SELECT * FROM alert_scheduler_config WHERE company_id=?', [companyId]).catch(() => []);
  const r = rows[0];
  return {
    digestEnabled: Boolean(Number(r?.digest_enabled || 0)),
    digestHourUtc: r?.digest_hour_utc !== undefined ? Number(r.digest_hour_utc) : 4,
    digestWeekdaysOnly: r?.digest_weekdays_only !== undefined ? Boolean(Number(r.digest_weekdays_only)) : true,
    slaThresholdHours: Number(r?.sla_threshold_hours || 48),
    lastDigestRunAt: r?.last_digest_run_at || null,
    deviceMonitorEnabled: Boolean(Number(r?.device_monitor_enabled || 0)),
    deviceOfflineMinutes: Number(r?.device_offline_minutes || 60),
    kioskOfflineMinutes: Number(r?.kiosk_offline_minutes || 30),
    lastDeviceCheckAt: r?.last_device_check_at || null,
  };
}

export async function computeSlaDigestSnapshot(db, companyId, slaHours = 48, tenantId = null) {
  const cutoffIso = new Date(Date.now() - Math.max(1, slaHours) * 3600000).toISOString();
  const resolvedTenantId = tenantId ?? (db.trustedTenantId ? await db.trustedTenantId() : companyId);
  const modState = await loadMergedModuleFlags(db.query, resolvedTenantId, companyId);
  const leaveOn = isFlagActive(modState, 'MOD_LEAVE');
  const expensesOn = isFlagActive(modState, 'MOD_EXPENSES_LOANS');
  const payrollOn = isFlagActive(modState, 'MOD_PAYROLL');
  const [lv, reg, exp, comp] = await Promise.all([
    leaveOn
      ? db.query(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN submitted_at<=? THEN 1 ELSE 0 END) AS overdue FROM leave_requests WHERE company_id=? AND status IN ('Pending','L1 Approved')",
          [cutoffIso, companyId]
        ).catch(() => [{ total: 0, overdue: 0 }])
      : Promise.resolve([{ total: 0, overdue: 0 }]),
    db.query(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN created_at<=? THEN 1 ELSE 0 END) AS overdue FROM regularization_requests WHERE company_id=? AND status='Pending'",
      [cutoffIso, companyId]
    ).catch(() => [{ total: 0, overdue: 0 }]),
    expensesOn
      ? db.query(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN created_at<=? THEN 1 ELSE 0 END) AS overdue FROM expense_claims WHERE company_id=? AND status IN ('Pending','Manager Approved','L1 Approved')",
          [cutoffIso, companyId]
        ).catch(() => [{ total: 0, overdue: 0 }])
      : Promise.resolve([{ total: 0, overdue: 0 }]),
    payrollOn
      ? db.query(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN COALESCE(submitted_at,created_at)<=? THEN 1 ELSE 0 END) AS overdue FROM compensation_revisions WHERE company_id=? AND status IN ('Pending Approval','Manager Approved','HR Approved')",
          [cutoffIso, companyId]
        ).catch(() => [{ total: 0, overdue: 0 }])
      : Promise.resolve([{ total: 0, overdue: 0 }]),
  ]);
  const buckets = {
    leave: { pending: Number(lv[0]?.total || 0), overdue: Number(lv[0]?.overdue || 0) },
    regularization: { pending: Number(reg[0]?.total || 0), overdue: Number(reg[0]?.overdue || 0) },
    expenses: { pending: Number(exp[0]?.total || 0), overdue: Number(exp[0]?.overdue || 0) },
    compensation: { pending: Number(comp[0]?.total || 0), overdue: Number(comp[0]?.overdue || 0) },
  };
  const pendingTotal = buckets.leave.pending + buckets.regularization.pending + buckets.expenses.pending + buckets.compensation.pending;
  const overdueTotal = buckets.leave.overdue + buckets.regularization.overdue + buckets.expenses.overdue + buckets.compensation.overdue;
  return { slaHours, cutoffIso, pendingTotal, overdueTotal, buckets };
}

export async function computeHardwareHealthSnapshot(db, companyId, { deviceOfflineMinutes = 60, kioskOfflineMinutes = 30 } = {}) {
  const nowMs = Date.now();
  const devCutoff = new Date(nowMs - Math.max(5, deviceOfflineMinutes) * 60000).toISOString();
  const kioskCutoff = new Date(nowMs - Math.max(5, kioskOfflineMinutes) * 60000).toISOString();

  const [devRows, kioskRows] = await Promise.all([
    db.query(
      `SELECT d.id, d.code, d.name, d.vendor, s.name AS site_name,
              (SELECT MAX(h.received_at) FROM device_heartbeats h WHERE h.device_id=d.id AND h.company_id=d.company_id) AS last_heartbeat_at
       FROM devices d
       LEFT JOIN sites s ON s.id=d.site_id AND s.company_id=d.company_id
       WHERE d.company_id=?
       ORDER BY d.name ASC`,
      [companyId]
    ).catch(() => []),
    db.query(
      `SELECT k.id, k.site_id, k.terminal_label, k.last_seen_at, s.name AS site_name, s.code AS site_code
       FROM kiosk_heartbeats k
       JOIN sites s ON s.id=k.site_id AND s.company_id=k.company_id
       WHERE k.company_id=?
       ORDER BY k.last_seen_at DESC`,
      [companyId]
    ).catch(() => []),
  ]);

  const devices = devRows.map(d => {
    const online = Boolean(d.last_heartbeat_at && d.last_heartbeat_at >= devCutoff);
    return {
      id: d.id,
      code: d.code,
      name: d.name,
      vendor: d.vendor,
      siteName: d.site_name || 'Unassigned',
      lastHeartbeatAt: d.last_heartbeat_at || null,
      status: online ? 'Online' : 'Offline',
    };
  });

  const kiosks = kioskRows.map(k => {
    const online = Boolean(k.last_seen_at && k.last_seen_at >= kioskCutoff);
    return {
      id: k.id,
      siteId: k.site_id,
      siteName: k.site_name,
      siteCode: k.site_code,
      terminalLabel: k.terminal_label,
      lastSeenAt: k.last_seen_at,
      status: online ? 'Online' : 'Offline',
    };
  });

  return {
    checkedAt: new Date(nowMs).toISOString(),
    deviceOfflineMinutes,
    kioskOfflineMinutes,
    devicesOnline: devices.filter(d => d.status === 'Online').length,
    devicesOffline: devices.filter(d => d.status === 'Offline').length,
    kiosksOnline: kiosks.filter(k => k.status === 'Online').length,
    kiosksOffline: kiosks.filter(k => k.status === 'Offline').length,
    devices,
    kiosks,
  };
}

export async function evaluateCompanyAlertChecks(db, companyId, options = {}) {
  const resolvedTenantId = options.tenantId ?? (db.trustedTenantId ? await db.trustedTenantId() : companyId);
  const modState = await loadMergedModuleFlags(db.query, resolvedTenantId, companyId);
  if (!isFlagActive(modState, 'MOD_ALERTS_DIGEST')) {
    return { checkedAt: new Date().toISOString(), evaluated: 0, skippedReason: 'MODULE_DISABLED', results: [] };
  }
  const devicesOn = isFlagActive(modState, 'MOD_BIOMETRIC_HW');
  const payrollOn = isFlagActive(modState, 'MOD_PAYROLL');
  const cfg = await loadAlertSchedulerConfig(db, companyId);
  const onlySet = options.onlyEvents ? new Set(options.onlyEvents) : null;
  const rules = await db.query(
    "SELECT r.id,r.channel_id,r.event_type,r.threshold_value,r.recipients,c.name AS channel_name,c.kind,c.config_json,c.secret_hash FROM alert_rules r JOIN alert_channels c ON c.id=r.channel_id AND c.company_id=r.company_id WHERE r.company_id=? AND r.enabled=1 AND c.status='Active'",
    [companyId]
  );

  const today = new Date().toISOString().slice(0, 10);
  const [slaSnap, hwSnap, todayPunches, publishedRuns] = await Promise.all([
    computeSlaDigestSnapshot(db, companyId, options.slaHours || cfg.slaThresholdHours, resolvedTenantId),
    computeHardwareHealthSnapshot(db, companyId, {
      deviceOfflineMinutes: options.deviceOfflineMinutes || cfg.deviceOfflineMinutes,
      kioskOfflineMinutes: options.kioskOfflineMinutes || cfg.kioskOfflineMinutes,
    }),
    db.query('SELECT employee_id,direction FROM punches WHERE company_id=? AND occurred_at>=?', [companyId, `${today}T00:00:00.000Z`]),
    db.query("SELECT period,published_at FROM payroll_runs WHERE company_id=? AND status='Published' ORDER BY published_at DESC LIMIT 3", [companyId]).catch(() => []),
  ]);

  const inOnlyEmployees = new Set();
  const outEmployees = new Set();
  for (const p of todayPunches) {
    if (p.direction === 'IN') inOnlyEmployees.add(p.employee_id);
    if (p.direction === 'OUT') outEmployees.add(p.employee_id);
  }
  let missingOutCount = 0;
  for (const empId of inOnlyEmployees) if (!outEmployees.has(empId)) missingOutCount++;

  const offlineDevices = hwSnap.devices.filter(d => d.status === 'Offline');
  const offlineKiosks = hwSnap.kiosks.filter(k => k.status === 'Offline');

  const results = [];
  const companyContext = rules.length ? await loadCompanyEmailContext(db.query, companyId) : null;
  const now = new Date().toISOString();

  for (const r of rules) {
    if (onlySet && !onlySet.has(r.event_type)) continue;
    let metric = 0;
    let subject = '';
    let summary = '';
    let payload = {};
    if (r.event_type === 'missing_punch_reminder') {
      metric = missingOutCount;
      subject = 'Missing clock-out reminder';
      summary = `${missingOutCount} employee(s) clocked in today without a clock-out punch yet.`;
      payload = { date: today, missingOutCount };
    } else if (r.event_type === 'pending_approvals_digest') {
      metric = slaSnap.pendingTotal;
      subject = `Pending Approvals & SLA Digest (${slaSnap.pendingTotal} pending${slaSnap.overdueTotal ? `, ${slaSnap.overdueTotal} overdue` : ''})`;
      summary = `${slaSnap.pendingTotal} pending approval(s): ${slaSnap.buckets.leave.pending} leave, ${slaSnap.buckets.regularization.pending} regularization, ${slaSnap.buckets.expenses.pending} expenses, ${slaSnap.buckets.compensation.pending} compensation revisions (${slaSnap.overdueTotal} past ${slaSnap.slaHours}h SLA).`;
      payload = {
        pendingTotal: slaSnap.pendingTotal,
        overdueTotal: slaSnap.overdueTotal,
        slaHours: slaSnap.slaHours,
        pendingLeave: slaSnap.buckets.leave.pending,
        pendingRegularizations: slaSnap.buckets.regularization.pending,
        pendingExpenses: slaSnap.buckets.expenses.pending,
        pendingCompRevisions: slaSnap.buckets.compensation.pending,
        buckets: slaSnap.buckets,
      };
    } else if (r.event_type === 'stale_biometric_device') {
      if (!devicesOn) continue;
      metric = offlineDevices.length;
      subject = `Biometric Terminal Offline Alert (${offlineDevices.length} offline)`;
      summary = `${offlineDevices.length} biometric terminal(s) have missed heartbeats for >${hwSnap.deviceOfflineMinutes} min: ${offlineDevices.slice(0, 5).map(d => d.name).join(', ') || 'None'}.`;
      payload = { staleCount: offlineDevices.length, thresholdMinutes: hwSnap.deviceOfflineMinutes, devices: offlineDevices.slice(0, 10).map(d => d.name) };
    } else if (r.event_type === 'kiosk_terminal_offline') {
      if (!devicesOn) continue;
      metric = offlineKiosks.length;
      subject = `Site Kiosk Offline Alert (${offlineKiosks.length} offline)`;
      summary = `${offlineKiosks.length} site kiosk terminal(s) have missed check-in for >${hwSnap.kioskOfflineMinutes} min: ${offlineKiosks.slice(0, 5).map(k => `${k.siteName} (${k.terminalLabel})`).join(', ') || 'None'}.`;
      payload = { offlineCount: offlineKiosks.length, thresholdMinutes: hwSnap.kioskOfflineMinutes, kiosks: offlineKiosks.slice(0, 10).map(k => `${k.siteName} · ${k.terminalLabel}`) };
    } else if (r.event_type === 'payslip_published') {
      if (!payrollOn) continue;
      metric = publishedRuns.length;
      subject = 'Payslips published notification';
      summary = publishedRuns.length
        ? `Latest published pay run: ${publishedRuns[0].period} (${publishedRuns.length} published period(s)).`
        : 'No published pay runs.';
      payload = { publishedPeriods: publishedRuns.map(p => p.period) };
    } else {
      continue;
    }

    let outcome;
    if (metric < Number(r.threshold_value || 1)) {
      outcome = { status: 'Skipped', detail: `Below threshold (${metric} < ${r.threshold_value}).` };
    } else {
      outcome = await dispatchToChannel(
        { kind: r.kind, config_json: r.config_json, secret_hash: r.secret_hash },
        { eventType: r.event_type, subject, summary, payload, recipients: r.recipients, companyContext }
      );
    }

    await db.query('UPDATE alert_rules SET last_run_at=? WHERE id=? AND company_id=?', [now, r.id, companyId]);
    await db.query(
      'INSERT INTO alert_deliveries(id,company_id,channel_id,rule_id,event_type,status,detail,payload_summary,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      [randomUUID(), companyId, r.channel_id, r.id, r.event_type, outcome.status, outcome.detail, sanitizeDeliverySummary(r.event_type, summary), now]
    );
    results.push({ ruleId: r.id, eventType: r.event_type, channelName: r.channel_name, metric, ...outcome });
  }

  return { checkedAt: now, evaluated: results.length, results };
}

export async function runBackgroundAlertTick(db) {
    try {
      const configs = await discover(db,'alertCompanies');
      const now = new Date();
      const nowIso = now.toISOString();
      const utcDay = now.getUTCDay();
      const utcHour = now.getUTCHours();
      const todayKey = nowIso.slice(0, 10);

      for (const candidate of configs) {
        try {
        const companyDb = scheduledCompanyDb(db, candidate.company_id);
        const rows = await companyDb.query('SELECT * FROM alert_scheduler_config WHERE company_id=? AND (digest_enabled=1 OR device_monitor_enabled=1)', [candidate.company_id]);
        const cfg = rows[0];
        if (!cfg) continue;
        const modState = await loadMergedModuleFlags(companyDb.query, await companyDb.trustedTenantId(), cfg.company_id);
        if (!isFlagActive(modState, 'MOD_ALERTS_DIGEST')) continue;
        if (Number(cfg.digest_enabled) === 1) {
          const isWeekday = utcDay >= 1 && utcDay <= 5;
          const alreadyRanToday = cfg.last_digest_run_at && String(cfg.last_digest_run_at).slice(0, 10) === todayKey;
          if ((!Number(cfg.digest_weekdays_only) || isWeekday) && utcHour === Number(cfg.digest_hour_utc) && !alreadyRanToday) {
            await evaluateCompanyAlertChecks(companyDb, cfg.company_id, {
              onlyEvents: ['pending_approvals_digest', 'missing_punch_reminder'],
              slaHours: Number(cfg.sla_threshold_hours || 48),
            });
            await companyDb.query('UPDATE alert_scheduler_config SET last_digest_run_at=? WHERE company_id=?', [nowIso, cfg.company_id]).catch(() => {});
          }
        }
        if (Number(cfg.device_monitor_enabled) === 1 && isFlagActive(modState, 'MOD_BIOMETRIC_HW')) {
          const lastCheckMs = cfg.last_device_check_at ? Date.parse(cfg.last_device_check_at) : 0;
          if (!lastCheckMs || Date.now() - lastCheckMs >= 15 * 60 * 1000) {
            await evaluateCompanyAlertChecks(companyDb, cfg.company_id, {
              onlyEvents: ['stale_biometric_device', 'kiosk_terminal_offline'],
              deviceOfflineMinutes: Number(cfg.device_offline_minutes || 60),
              kioskOfflineMinutes: Number(cfg.kiosk_offline_minutes || 30),
            });
            await companyDb.query('UPDATE alert_scheduler_config SET last_device_check_at=? WHERE company_id=?', [nowIso, cfg.company_id]).catch(() => {});
          }
        }
        } catch { /* One company's failed connection must not block other companies. */ }
      }
    } catch {
      // Non-fatal background tick
    }
}

export function startBackgroundAlertScheduler(db) {
  if (process.env.NODE_ENV === 'test') return () => {};
  const timer = setInterval(() => {
    runBackgroundAlertTick(db).catch((err) => {
      console.error('[inAttend] Alert scheduler tick error:', err?.message || err);
    });
  }, 15 * 60 * 1000);
  timer.unref?.();
  return () => clearInterval(timer);
}

