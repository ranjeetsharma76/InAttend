import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from '../../database.js';
import { requestScopedDb } from '../../db-scoped-view.js';
import { localPartsInZone } from '../../../shared/attendance/punchCalculator.js';
import { recordAttendancePunch } from './punchService.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const RUNTIME_QR_FALLBACK = randomBytes(32);
const QR_TTL_MS = 45000;
const QR_SKEW_MS = 10000;

function getQrSecret() {
  const raw = process.env.QR_KIOSK_SECRET || process.env.INATTEND_SECRET_KEY || '';
  return raw ? Buffer.from(raw, 'utf8') : RUNTIME_QR_FALLBACK;
}

export function mintRotatingQrToken({ tenantId, siteId, nowMs = Date.now() }) {
  const issuedAt = nowMs;
  const expiresAt = nowMs + QR_TTL_MS;
  const payloadObj = {
    tenantId,
    siteId,
    issuedAt,
    expiresAt,
    nonce: randomBytes(12).toString('base64url'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = createHmac('sha256', getQrSecret()).update(payloadB64).digest('base64url');
  return { token: `${payloadB64}.${sigB64}`, payload: payloadObj, ttlSeconds: 45 };
}

export function verifyRotatingQrToken(token, { nowMs = Date.now() } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) throw fail('Invalid QR token format.', 400, { code: 'QR_INVALID' });
  const [payloadB64, sigB64] = parts;
  const expected = createHmac('sha256', getQrSecret()).update(payloadB64).digest('base64url');
  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw fail('QR token signature verification failed.', 400, { code: 'QR_INVALID' });
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw fail('Malformed QR token payload.', 400, { code: 'QR_INVALID' });
  }
  if (!payload?.tenantId || !payload?.siteId || !payload?.nonce || !payload?.expiresAt || !payload?.issuedAt) {
    throw fail('Incomplete QR token payload.', 400, { code: 'QR_INVALID' });
  }
  if (nowMs > Number(payload.expiresAt) + QR_SKEW_MS) {
    throw fail('QR code has expired. Scan the newly refreshed QR code on the gate kiosk.', 400, { code: 'QR_EXPIRED' });
  }
  if (Number(payload.issuedAt) > nowMs + QR_SKEW_MS) {
    throw fail('QR token timestamp is invalid.', 400, { code: 'QR_INVALID' });
  }
  return payload;
}

export function registerQrKioskRoutes(app, { db, auth, wrap, audit, requireModule }) {
  const qrGuard = requireModule(db, 'MOD_QR_KIOSK');

  app.get('/api/qr-kiosk/token', auth, qrGuard, wrap(async (req, res) => {
    const siteId = z.string().uuid().parse(req.query.siteId);
    const c = req.user.company_id;
    const isAdmin = req.user.permissions.includes('kiosk.manage') || req.user.permissions.includes('devices.manage') || req.user.permissions.includes('attendance.write');
    const sitePerm = (req.user.sitePermissions?.['attendance.write'] || []).includes(siteId)
      || (req.user.sitePermissions?.['attendance.read'] || []).includes(siteId);
    if (!isAdmin && !sitePerm) {
      throw fail('Not authorized to host a rotating QR kiosk station for this site.', 403);
    }

    const sites = await requestScopedDb(db, req.user).query(
      "SELECT id, code, name, time_zone FROM sites WHERE id=? AND company_id=? AND status='Active'",
      [siteId, c]
    );
    if (!sites.length) {
      throw fail('Gate kiosk site not found within this organization.', 403, { code: 'QR_SITE_MISMATCH' });
    }
    const site = sites[0];
    const minted = mintRotatingQrToken({ tenantId: c, siteId: site.id });
    res.set('Cache-Control', 'no-store');
    res.json({
      token: minted.token,
      siteId: site.id,
      siteCode: site.code,
      siteName: site.name,
      timeZone: site.time_zone || DEFAULT_TIME_ZONE,
      issuedAt: minted.payload.issuedAt,
      expiresAt: minted.payload.expiresAt,
      ttlSeconds: minted.ttlSeconds,
      serverNow: new Date().toISOString(),
    });
  }));

  app.post('/api/qr-kiosk/scan', auth, qrGuard, wrap(async (req, res) => {
    const d = z.object({
      token: z.string().trim().min(10).max(2048),
      direction: z.enum(['IN', 'OUT']),
      workMode: z.enum(['Site', 'Office', 'Duty', 'Field']).optional().default('Site'),
      deviceId: z.string().trim().max(128).optional().nullable(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      accuracyM: z.number().min(0).max(50000).optional(),
      isMockLocation: z.boolean().optional().default(false),
      selfieData: z.string().max(160000).optional().nullable(),
      locationNote: z.string().trim().max(240).optional().nullable(),
    }).parse(req.body);

    const payload = verifyRotatingQrToken(d.token);
    const c = req.user.company_id;
    if (payload.tenantId !== c) {
      throw fail('QR code belongs to another organization.', 403, { code: 'QR_TENANT_MISMATCH' });
    }

    let result;
    await db.scopedTransaction(req.user, async q => {
      const empRows = await q(
        "SELECT e.id, e.display_name FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status='Active'",
        [req.user.id, c]
      );
      if (!empRows.length) throw fail('Active linked employee record required to scan QR gate pass.', 403);
      const emp = empRows[0];

      result = await recordAttendancePunch({
        q,
        req,
        audit,
        employeeId: emp.id,
        input: { ...d, qrTokenNonce: payload.nonce },
        endpoint: '/api/qr-kiosk/scan',
        source: 'QR Kiosk',
        captureMethod: 'ROTATING_QR',
        beforeInsertHook: async txQ => {
          const sites = await txQ(
            "SELECT id, time_zone FROM sites WHERE id=? AND company_id=? AND status='Active'",
            [payload.siteId, c]
          );
          if (!sites.length) throw fail('Kiosk site not found in your tenant.', 403, { code: 'QR_SITE_MISMATCH' });

          const siteDate = localPartsInZone(new Date().toISOString(), sites[0].time_zone || DEFAULT_TIME_ZONE).date;
          const assignments = await txQ(
            'SELECT id FROM employee_assignments WHERE company_id=? AND employee_id=? AND site_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) LIMIT 1',
            [c, emp.id, payload.siteId, siteDate, siteDate]
          );
          if (!assignments.length) {
            throw fail('You are not assigned to this kiosk gate site.', 403, { code: 'QR_SITE_MISMATCH' });
          }

          const existingNonce = await txQ(
            'SELECT id FROM qr_kiosk_nonces WHERE company_id=? AND employee_id=? AND nonce=?',
            [c, emp.id, payload.nonce]
          );
          if (existingNonce.length) {
            throw fail('This rotating QR token has already been used.', 409, { code: 'QR_REPLAYED' });
          }

          const windowBucket = Math.floor(Number(payload.issuedAt) / QR_TTL_MS);
          await txQ(
            'INSERT INTO qr_kiosk_nonces(id,company_id,site_id,employee_id,nonce,window_bucket,used_at) VALUES(?,?,?,?,?,?,?)',
            [randomUUID(), c, payload.siteId, emp.id, payload.nonce, windowBucket, new Date().toISOString()]
          );
        },
      });
    });

    res.status(result.status).json(result.body);
  }));
}
