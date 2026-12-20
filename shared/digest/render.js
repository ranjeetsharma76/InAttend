// Pure rendering utilities. Callers must supply already-authorized site data.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]);

export function renderDigest({ company, site, date, metrics, whiteLabel = false }) {
  const safeCompany = String(company || 'inAttend').trim() || 'inAttend';
  const safeSite = String(site || 'All Sites').trim() || 'All Sites';
  const title = `${safeCompany} · ${safeSite} · ${date}`;
  const entries = Object.entries(metrics || {})
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => [key, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0)]);
  const text = [title, ...entries.map(([key, value]) => `${key}: ${value}`)].join('\n');
  const rows = entries
    .map(
      ([key, value], idx) => `<tr>
        <td style="padding:10px 14px;font-size:13px;font-weight:600;color:#475569;${idx > 0 ? 'border-top:1px solid #E2E8F0;' : ''}">${escapeHtml(key)}</td>
        <td align="right" style="padding:10px 14px;font-size:14px;font-weight:700;color:#0F172A;font-family:'JetBrains Mono',Consolas,monospace;${idx > 0 ? 'border-top:1px solid #E2E8F0;' : ''}">${value}</td>
      </tr>`
    )
    .join('');
  const badgeText = whiteLabel ? safeCompany.slice(0, 2).toUpperCase() : 'iA';
  const badgeMark = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td width="26" height="26" align="center" valign="middle" style="width:26px;height:26px;border-radius:6px;background:#0D9488;color:#FFFFFF;font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;font-size:11px;font-weight:800;line-height:26px;text-align:center;">${escapeHtml(badgeText)}</td></tr></table>`;
  const footerCopy = whiteLabel
    ? `${escapeHtml(safeCompany)} · Daily Site Attendance Digest`
    : `Sent by ${escapeHtml(safeCompany)} via <strong style="color:#0F172A;">inAttend</strong> · Daily Site Attendance Digest`;
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px 12px;background:#F4F7FA;font-family:'Plus Jakarta Sans',Inter,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0F172A;padding:16px 20px;border-bottom:3px solid #0D9488;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="vertical-align:middle;padding-right:10px;width:28px;">${badgeMark}</td>
            <td style="vertical-align:middle;">
              <div style="font-size:15px;font-weight:700;color:#FFFFFF;line-height:1.2;">${escapeHtml(safeCompany)}</div>
              <div style="font-size:11px;font-weight:600;color:#2DD4BF;letter-spacing:0.04em;">Daily Attendance Digest</div>
            </td>
            <td align="right" style="vertical-align:middle;">
              <span style="display:inline-block;padding:3px 9px;border-radius:6px;background:#134E4A;color:#2DD4BF;font-size:11px;font-weight:600;border:1px solid #0D9488;">${escapeHtml(date)}</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:20px;">
        <h2 style="margin:0 0 12px;font-size:17px;font-weight:700;color:#0F172A;">${escapeHtml(title)}</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E2E8F0;border-radius:8px;border-collapse:collapse;background:#F8FAFC;">
          ${rows}
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:12px 20px;background:#F8FAFC;border-top:1px solid #E2E8F0;font-size:11px;color:#64748B;">
        ${footerCopy}
      </td>
    </tr>
  </table>
</body>
</html>`;
  return { subject: `Attendance digest · ${safeSite} · ${date}`, text, html };
}
