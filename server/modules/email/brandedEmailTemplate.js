export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeActionUrl(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('/#') || raw.startsWith('/')) return raw.startsWith('//') ? '' : raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return '';
  } catch {
    return '';
  }
}

export function sanitizeDeliverySummary(eventType, summary) {
  if (eventType === 'password_reset') {
    return 'Password reset instructions emailed to recipient (30m expiry).';
  }
  return String(summary ?? '').slice(0, 480);
}

function buildBadgeMark(text) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td width="26" height="26" align="center" valign="middle" style="width:26px;height:26px;border-radius:6px;background:#0D9488;color:#FFFFFF;font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;font-size:11px;font-weight:800;line-height:26px;text-align:center;">${escapeHtml(text)}</td></tr></table>`;
}

function buildPayloadRows(eventType, payload) {
  if (!payload || typeof payload !== 'object') return [];
  const skip = new Set(['sample', 'resetLink', 'actionUrl', 'rawToken', 'token']);
  return Object.entries(payload)
    .filter(([k, v]) => !skip.has(k) && !/(token|secret|password|authorization|credential|device.?id|biometric|salary|ctc|pan)/i.test(k) && v !== undefined && v !== null && typeof v !== 'object')
    .slice(0, 6)
    .map(([k, v]) => {
      const label = k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
      return [label, String(v)];
    });
}

export function buildBrandedEmail({
  companyName = 'inAttend',
  whiteLabel = false,
  eventType = 'notification',
  subject = 'Notification',
  summary = '',
  payload = {},
}) {
  const safeCompany = String(companyName || 'inAttend').replace(/[\r\n]+/g, ' ').trim() || 'inAttend';
  const showAppCredit = !whiteLabel && safeCompany.toLowerCase() !== 'inattend';
  const actionUrl = sanitizeActionUrl(payload?.resetLink || payload?.actionUrl || '');
  const ctaLabel = eventType === 'password_reset' ? 'Complete Password Reset' : 'Open Workspace';
  const metaRows = buildPayloadRows(eventType, payload);

  const headerSub = showAppCredit
    ? `<span style="color:#2DD4BF;font-size:11px;font-weight:600;letter-spacing:0.04em;">inAttend Workforce Suite</span>`
    : `<span style="color:#94A3B8;font-size:11px;font-weight:600;letter-spacing:0.04em;">Workforce Notification</span>`;

  const metaHtml = metaRows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 0;border:1px solid #E2E8F0;border-radius:8px;border-collapse:collapse;background:#F8FAFC;">
        ${metaRows.map(([k, v], i) => `<tr>
          <td style="padding:8px 12px;font-size:12px;font-weight:600;color:#64748B;${i > 0 ? 'border-top:1px solid #E2E8F0;' : ''}width:38%;">${escapeHtml(k)}</td>
          <td style="padding:8px 12px;font-size:12px;font-weight:600;color:#0F172A;${i > 0 ? 'border-top:1px solid #E2E8F0;' : ''}font-family:'JetBrains Mono',Consolas,monospace;">${escapeHtml(v)}</td>
        </tr>`).join('')}
      </table>`
    : '';

  const ctaHtml = actionUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 4px;"><tr>
        <td style="border-radius:8px;background:#0D9488;">
          <a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:10px 18px;font-size:13px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(ctaLabel)} &rarr;</a>
        </td>
      </tr></table>`
    : '';

  const footerAttribution = whiteLabel
    ? `${escapeHtml(safeCompany)} · Automated workforce notification`
    : `Sent by ${escapeHtml(safeCompany)} via <strong style="color:#0F172A;">inAttend</strong> · Verified Attendance &amp; Payroll`;

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px 12px;background:#F4F7FA;font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0F172A;padding:16px 22px;border-bottom:3px solid #0D9488;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="vertical-align:middle;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:10px;">
                    ${buildBadgeMark(whiteLabel ? safeCompany.slice(0, 2).toUpperCase() : 'iA')}
                  </td>
                  <td style="vertical-align:middle;">
                    <div style="font-size:15px;font-weight:700;color:#FFFFFF;letter-spacing:-0.01em;line-height:1.2;">${escapeHtml(safeCompany)}</div>
                    <div>${headerSub}</div>
                  </td>
                </tr>
              </table>
            </td>
            <td align="right" style="vertical-align:middle;">
              <span style="display:inline-block;padding:3px 9px;border-radius:6px;background:#134E4A;color:#2DD4BF;font-size:11px;font-weight:600;border:1px solid #0D9488;">${escapeHtml(eventType.replace(/_/g, ' '))}</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:22px;">
        <h2 style="margin:0 0 10px;font-size:18px;font-weight:700;color:#0F172A;line-height:1.35;">${escapeHtml(subject)}</h2>
        <p style="margin:0;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(summary)}</p>
        ${metaHtml}
        ${ctaHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:14px 22px;background:#F8FAFC;border-top:1px solid #E2E8F0;font-size:11px;color:#64748B;line-height:1.5;">
        ${footerAttribution}
      </td>
    </tr>
  </table>
</body>
</html>`;

  const lines = [
    `${safeCompany}${showAppCredit ? ' (via inAttend)' : ''}`,
    subject,
    '',
    summary,
    ...metaRows.map(([k, v]) => `${k}: ${v}`),
    ...(actionUrl ? [`Link: ${actionUrl}`] : []),
    '',
    `Event: ${eventType}`,
  ];

  const subjectPrefix = whiteLabel ? safeCompany : (safeCompany.toLowerCase() === 'inattend' ? 'inAttend' : `${safeCompany} · inAttend`);
  return {
    subject: `[${subjectPrefix}] ${subject}`,
    html,
    text: lines.join('\n'),
  };
}
