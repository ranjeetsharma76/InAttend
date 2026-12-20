import { validateBinaryDataUrl } from '../../upload-validation.js';

const MAX_LOGO_BYTES = 512 * 1024;
const ALLOWED_MIME = ['image/png', 'image/webp'];

function safeParse(str) {
  try {
    return str ? JSON.parse(str) : {};
  } catch {
    return {};
  }
}

export function normalizeBranding(raw) {
  const b = raw && typeof raw === 'object' ? raw : {};
  const logoDataUrl =
    typeof b.logoDataUrl === 'string' && /^data:image\/(?:png|webp);base64,/i.test(b.logoDataUrl)
      ? b.logoDataUrl
      : null;
  return {
    logoDataUrl,
    shortLogoDataUrl: typeof b.shortLogoDataUrl === 'string' && /^data:image\/(?:png|webp);base64,/i.test(b.shortLogoDataUrl) ? b.shortLogoDataUrl : null,
    whiteLabel: Boolean(b.whiteLabel),
    updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : null,
  };
}

export async function loadCompanyBranding(query, companyId) {
  const rows = await query('SELECT data, updated_at FROM company_settings WHERE company_id=?', [companyId]);
  if (!rows.length) return normalizeBranding({});
  const data = safeParse(rows[0].data);
  const b = normalizeBranding(data.branding);
  return { ...b, updatedAt: b.updatedAt || rows[0].updated_at || null };
}

export async function loadPrimaryCompanyBranding(query) {
  const comp = await query('SELECT id, name FROM companies ORDER BY created_at ASC LIMIT 1');
  if (!comp.length) return { companyId: null, companyName: null, ...normalizeBranding({}) };
  const branding = await loadCompanyBranding(query, comp[0].id);
  return { companyId: comp[0].id, companyName: comp[0].name, ...branding };
}

export async function loadCompanyBrandingMap(query, companyIds) {
  if (!companyIds.length) return new Map();
  const marks = companyIds.map(() => '?').join(',');
  const rows = await query(
    `SELECT company_id, data, updated_at FROM company_settings WHERE company_id IN (${marks})`,
    companyIds
  );
  const map = new Map();
  for (const r of rows) {
    const data = safeParse(r.data);
    const b = normalizeBranding(data.branding);
    map.set(r.company_id, { ...b, updatedAt: b.updatedAt || r.updated_at || null });
  }
  return map;
}

export async function loadCompanyEmailContext(query, companyId) {
  if (!companyId) return { companyName: 'inAttend', whiteLabel: false };
  const [compRows, branding] = await Promise.all([
    query('SELECT name FROM companies WHERE id=?', [companyId]).catch(() => []),
    loadCompanyBranding(query, companyId).catch(() => normalizeBranding({})),
  ]);
  return {
    companyName: String(compRows[0]?.name || 'inAttend').replace(/[\r\n]+/g, ' ').trim() || 'inAttend',
    whiteLabel: Boolean(branding.whiteLabel),
  };
}

export async function saveCompanyBranding(q, { companyId, userId, logoDataUrl, shortLogoDataUrl, whiteLabel, audit }) {
  let validatedLogo = null;
  if (logoDataUrl !== undefined && logoDataUrl !== null && logoDataUrl !== '') {
    validateBinaryDataUrl(logoDataUrl, ALLOWED_MIME, MAX_LOGO_BYTES);
    validatedLogo = String(logoDataUrl);
  }
  let validatedShortLogo = null;
  if (shortLogoDataUrl !== undefined && shortLogoDataUrl !== null && shortLogoDataUrl !== '') {
    validateBinaryDataUrl(shortLogoDataUrl, ALLOWED_MIME, MAX_LOGO_BYTES);
    validatedShortLogo = String(shortLogoDataUrl);
  }
  const now = new Date().toISOString();
  const rows = await q('SELECT data FROM company_settings WHERE company_id=?', [companyId]);
  const data = rows.length ? safeParse(rows[0].data) : {};
  const prev = normalizeBranding(data.branding);
  const nextBranding = {
    logoDataUrl: logoDataUrl === undefined ? prev.logoDataUrl : validatedLogo,
    shortLogoDataUrl: shortLogoDataUrl === undefined ? prev.shortLogoDataUrl : validatedShortLogo,
    whiteLabel: whiteLabel === undefined ? prev.whiteLabel : Boolean(whiteLabel),
    updatedAt: now,
  };
  data.branding = nextBranding;
  if (rows.length) {
    await q(
      'UPDATE company_settings SET data=?, updated_at=?, updated_by=? WHERE company_id=?',
      [JSON.stringify(data), now, userId, companyId]
    );
  } else {
    await q(
      'INSERT INTO company_settings(company_id, data, updated_at, updated_by) VALUES(?,?,?,?)',
      [companyId, JSON.stringify(data), now, userId]
    );
  }
  if (audit) await audit(q, { company_id: companyId, id: userId }, 'settings.branding_updated', companyId);
  return nextBranding;
}
