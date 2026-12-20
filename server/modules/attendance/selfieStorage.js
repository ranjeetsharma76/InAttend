import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { validateSelfieData } from '../../field-kiosk.js';
import { requestScopedDb } from '../../db-scoped-view.js';
import { getEffectiveManagerEmployeeIds } from '../../security-governance.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const RUNTIME_FALLBACK_KEY = randomBytes(32);

function getSigningKey() {
  const raw = process.env.SELFIE_SIGNING_SECRET || process.env.INATTEND_SECRET_KEY || '';
  return raw ? Buffer.from(raw, 'utf8') : RUNTIME_FALLBACK_KEY;
}

export function getSelfieStorageRoot() {
  return path.resolve(process.env.SELFIE_STORAGE_DIR || '.data/private-selfies');
}

export function resolveConfinedSelfiePath(objectKey) {
  const root = getSelfieStorageRoot();
  const normalized = String(objectKey || '').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || !/^[A-Za-z0-9/_-]+\.(jpg|jpeg|png|webp)$/i.test(normalized)) {
    throw fail('Invalid selfie object key.', 400);
  }
  const abs = path.resolve(root, normalized);
  if (!abs.startsWith(root + path.sep)) {
    throw fail('Selfie path escapes storage root.', 403);
  }
  return abs;
}

const MIME_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export async function savePrivateSelfie({ companyId, punchId, selfieData, occurredAt }) {
  const clean = validateSelfieData(selfieData);
  if (!clean) return null;
  const m = clean.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/]+=*)$/i);
  if (!m) throw fail('Invalid selfie encoding.', 400);
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 130000) throw fail('Decoded selfie exceeds 130 KB limit.', 400);
  const ym = String(occurredAt || new Date().toISOString()).slice(0, 7).replace(/[^0-9-]/g, '') || 'current';
  const safeComp = String(companyId).replace(/[^A-Za-z0-9_-]/g, '');
  const safePunch = String(punchId).replace(/[^A-Za-z0-9_-]/g, '');
  const objectKey = `${safeComp}/${ym}/${safePunch}.${ext}`;
  const target = resolveConfinedSelfiePath(objectKey);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, buf, { mode: 0o600 });
  return objectKey;
}

export async function readPrivateSelfieBuffer(objectKey) {
  const abs = resolveConfinedSelfiePath(objectKey);
  const buf = await fs.readFile(abs);
  const ext = path.extname(abs).slice(1).toLowerCase();
  return { buffer: buf, mime: MIME_BY_EXT[ext] || 'image/jpeg' };
}

export function signSelfieToken({ punchId, companyId, objectKey, ttlSeconds = 300, nowSec = Math.floor(Date.now() / 1000) }) {
  const exp = Number(nowSec) + Math.max(30, Math.min(900, Number(ttlSeconds || 300)));
  const payload = Buffer.from(JSON.stringify({ punchId, companyId, objectKey, exp }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSigningKey()).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifySelfieToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) throw fail('Invalid selfie token.', 403, { code: 'INVALID_SELFIE_TOKEN' });
  const [payloadB64, sigB64] = parts;
  const expected = createHmac('sha256', getSigningKey()).update(payloadB64).digest('base64url');
  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw fail('Selfie token signature mismatch.', 403, { code: 'INVALID_SELFIE_TOKEN' });
  }
  const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (!parsed?.exp || Math.floor(Date.now() / 1000) > Number(parsed.exp)) {
    throw fail('Selfie URL has expired.', 403, { code: 'SELFIE_TOKEN_EXPIRED' });
  }
  return parsed;
}

export async function canViewEmployeePunch(q, user, employeeId) {
  const c = user.company_id;
  if (user.permissions.includes('attendance.read') || user.permissions.includes('people.read')) return true;
  const selfRows = await q(
    "SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?",
    [c, user.id]
  );
  if (selfRows.some(r => r.employee_id === employeeId)) return true;
  if (user.roles.includes('manager') && selfRows[0]?.employee_id) {
    const mgrIds = await getEffectiveManagerEmployeeIds(q, c, selfRows[0].employee_id);
    const marks = mgrIds.map(() => '?').join(',');
    const lines = await q(
      `SELECT employee_id, manager_employee_id FROM reporting_lines WHERE company_id=?`,
      [c]
    );
    const byMgr = new Map();
    for (const l of lines) {
      if (!byMgr.has(l.manager_employee_id)) byMgr.set(l.manager_employee_id, []);
      byMgr.get(l.manager_employee_id).push(l.employee_id);
    }
    const visited = new Set(mgrIds);
    const stack = [...mgrIds];
    while (stack.length) {
      const cur = stack.pop();
      for (const kid of byMgr.get(cur) || []) {
        if (kid === employeeId) return true;
        if (!visited.has(kid)) { visited.add(kid); stack.push(kid); }
      }
    }
    void marks;
  }
  const siteScopes = [
    ...(user.sitePermissions?.['attendance.read'] || []),
    ...(user.sitePermissions?.['people.read'] || []),
  ];
  if (siteScopes.length) {
    const today = new Date().toISOString().slice(0, 10);
    const sMarks = siteScopes.map(() => '?').join(',');
    const match = await q(
      `SELECT id FROM employee_assignments WHERE company_id=? AND employee_id=? AND site_id IN (${sMarks}) AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) LIMIT 1`,
      [c, employeeId, ...siteScopes, today, today]
    );
    if (match.length) return true;
  }
  return false;
}

export function registerSelfieRoutes(app, { db, auth, wrap, requireModule }) {
  const coreGuard = requireModule(db, 'CORE_ATTENDANCE_REG');

  app.get('/api/attendance/punches/:id/selfie-url', auth, coreGuard, wrap(async (req, res) => {
    const punchId = z.string().uuid().parse(req.params.id);
    const c = req.user.company_id;
    const punch = await db.scopedTransaction(req.user, async q => {
      const rows = await q(
        'SELECT id, company_id, employee_id, selfie_object_key, selfie_data FROM punches WHERE id=? AND company_id=?',
        [punchId, c]
      );
      if (!rows.length) throw fail('Punch not found.', 404);
      const row = rows[0];
      if (!(await canViewEmployeePunch(q, req.user, row.employee_id))) {
        throw fail('Not authorized to view this punch selfie.', 403);
      }
      if (!row.selfie_object_key && !row.selfie_data) {
        throw fail('No selfie attached to this punch.', 404);
      }
      return row;
    });
    const { token, expiresAt } = signSelfieToken({
      punchId: punch.id,
      companyId: c,
      objectKey: punch.selfie_object_key || `legacy:${punch.id}`,
      ttlSeconds: 300,
    });
    const signedPath = `/api/attendance/selfies/signed?token=${encodeURIComponent(token)}`;
    res.json({ url: signedPath, signedUrl: signedPath, expiresAt });
  }));

  app.get('/api/attendance/selfies/signed', auth, coreGuard, wrap(async (req, res) => {
    const token = String(req.query.token || '');
    const claims = verifySelfieToken(token);
    if (claims.companyId !== req.user.company_id) {
      throw fail('Cross-tenant selfie access is forbidden.', 403);
    }
    const punch = await db.scopedTransaction(req.user, async q => {
      const rows = await q(
        'SELECT id, company_id, employee_id, selfie_object_key, selfie_data FROM punches WHERE id=? AND company_id=?',
        [claims.punchId, req.user.company_id]
      );
      if (!rows.length) throw fail('Punch not found.', 404);
      const row = rows[0];
      if (!(await canViewEmployeePunch(q, req.user, row.employee_id))) {
        throw fail('Not authorized to access this selfie.', 403);
      }
      return row;
    });
    res.set('Cache-Control', 'private, no-store');
    if (punch.selfie_object_key) {
      const { buffer, mime } = await readPrivateSelfieBuffer(punch.selfie_object_key);
      res.set('Content-Type', mime);
      return res.send(buffer);
    }
    if (punch.selfie_data) {
      const m = String(punch.selfie_data).match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/]+=*)$/i);
      if (m) {
        res.set('Content-Type', m[1]);
        return res.send(Buffer.from(m[2], 'base64'));
      }
    }
    throw fail('Selfie asset not available.', 404);
  }));
}
