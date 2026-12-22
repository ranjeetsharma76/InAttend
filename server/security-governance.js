import {requestScopedDb} from './db-scoped-view.js';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import { hashPassword, safeEqual, verifyPassword } from './security.js';
import { decryptSecret, encryptSecret } from './crypto-vault.js';

const text = (min, max) => z.string().trim().min(min).max(max);
const fail = (message, status) => Object.assign(new Error(message), { status });

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteLen = 20) {
  const buf = randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotp(secretBase32, timeMs = Date.now(), stepSec = 30) {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', key).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

export function verifyTotp(secretBase32, code, timeMs = Date.now(), windowSteps = 1) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const expected = generateTotp(secretBase32, timeMs + delta * 30000);
    if (safeEqual(clean, expected)) return true;
  }
  return false;
}

function generateRecoveryCodes(count = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j++) raw += alphabet[bytes[j] % alphabet.length];
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function verifyMfaChallenge(mfaRow, code) {
  if (!mfaRow || !mfaRow.enabled) return { ok: true, usedRecovery: false };
  const raw = String(code || '').trim();
  if (!raw) return { ok: false, usedRecovery: false };
  const secret = decryptSecret(mfaRow.secret_base32);
  if (secret && verifyTotp(secret, raw)) {
    return { ok: true, usedRecovery: false };
  }
  const normalized = normalizeRecoveryCode(raw);
  if (normalized.length >= 8 && mfaRow.recovery_hashes_json) {
    let hashes = [];
    try { hashes = JSON.parse(mfaRow.recovery_hashes_json); } catch { hashes = []; }
    for (let i = 0; i < hashes.length; i++) {
      if (verifyPassword(normalized, hashes[i])) {
        const remaining = hashes.filter((_, idx) => idx !== i);
        return { ok: true, usedRecovery: true, remainingHashesJson: JSON.stringify(remaining) };
      }
    }
  }
  return { ok: false, usedRecovery: false };
}

export function normalizeIp(ip) {
  let s = String(ip || '').trim();
  if (s.includes(',')) s = s.split(',')[0].trim();
  if (s.startsWith('::ffff:')) s = s.slice(7);
  return s;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

export function isValidIpOrCidr(entry) {
  const s = String(entry || '').trim();
  if (!s || s.length > 80) return false;
  if (s.includes('/')) {
    const [ip, prefixStr] = s.split('/');
    if (!/^\d{1,2}$/.test(prefixStr)) return false;
    const prefix = Number(prefixStr);
    if (prefix < 0 || prefix > 32) return false;
    return ipv4ToInt(ip) !== null;
  }
  if (ipv4ToInt(s) !== null) return true;
  // Basic IPv6 validation
  return /^[0-9a-fA-F:]{2,45}$/.test(s) && s.includes(':');
}

export function ipMatchesRule(clientIp, cidrOrIp) {
  const ip = normalizeIp(clientIp);
  const rule = normalizeIp(cidrOrIp);
  if (!ip || !rule) return false;
  if (rule.includes('/')) {
    const [net, prefixStr] = rule.split('/');
    const ipInt = ipv4ToInt(ip);
    const netInt = ipv4ToInt(net);
    const prefix = Number(prefixStr);
    if (ipInt === null || netInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
    const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
    return (ipInt & mask) === (netInt & mask);
  }
  return ip.toLowerCase() === rule.toLowerCase();
}

export function isIpAllowed(clientIp, activeRuleStrings) {
  if (!activeRuleStrings || activeRuleStrings.length === 0) return true;
  return activeRuleStrings.some(rule => ipMatchesRule(clientIp, rule));
}

export async function checkCompanyIpAllowlist(db, companyId, clientIp) {
  const rules = await db.query(
    "SELECT cidr_or_ip FROM company_ip_allowlist WHERE company_id=? AND status='Active'",
    [companyId]
  );
  if (!rules.length) return true;
  return isIpAllowed(clientIp, rules.map(r => r.cidr_or_ip));
}

export async function getEffectiveManagerEmployeeIds(q, companyId, delegateEmpId, dayStr = new Date().toISOString().slice(0, 10)) {
  const rows = await q(
    "SELECT manager_employee_id FROM approval_delegations WHERE company_id=? AND delegate_employee_id=? AND status='Active' AND start_date<=? AND end_date>=?",
    [companyId, delegateEmpId, dayStr, dayStr]
  );
  return [...new Set([delegateEmpId, ...rows.map(r => r.manager_employee_id)])];
}

export async function isEmployeeInManagerSubtree(q, user, targetEmployeeId) {
  if (!user?.roles?.includes('manager')) return false;
  const meRows = await q(
    "SELECT a.employee_id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status='Active'",
    [user.id, user.company_id]
  );
  if (!meRows.length) return false;
  const roots = await getEffectiveManagerEmployeeIds(q, user.company_id, meRows[0].employee_id);
  const lines = await q('SELECT employee_id, manager_employee_id FROM reporting_lines WHERE company_id=?', [user.company_id]);
  const children = new Map();
  for (const l of lines) {
    if (!children.has(l.manager_employee_id)) children.set(l.manager_employee_id, []);
    children.get(l.manager_employee_id).push(l.employee_id);
  }
  const visited = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    const cur = queue.shift();
    for (const kid of children.get(cur) || []) {
      if (kid === targetEmployeeId) return true;
      if (!visited.has(kid)) {
        visited.add(kid);
        queue.push(kid);
      }
    }
  }
  return false;
}

export async function resolveUserMfaStatus(q, companyId, userId, roles = [], identityQuery=q,identityCompany=companyId) {
  const mfaRows=await identityQuery('SELECT enabled,enrolled_at,recovery_hashes_json FROM user_mfa WHERE user_id=? AND company_id=?', [userId,identityCompany]);
  const polRows=await q('SELECT require_admin_mfa,require_all_mfa FROM company_security_policies WHERE company_id=?', [companyId]);
  const userRows=await identityQuery('SELECT mfa_policy FROM users WHERE id=? AND company_id=?', [userId,identityCompany]);
  const row = mfaRows[0];
  let remaining = 0;
  if (row?.recovery_hashes_json) {
    try { remaining = JSON.parse(row.recovery_hashes_json).length; } catch { remaining = 0; }
  }
  const pol = polRows[0] || { require_admin_mfa: 0, require_all_mfa: 0 };
  const userPolicy = ['required', 'exempt', 'inherit'].includes(userRows[0]?.mfa_policy) ? userRows[0].mfa_policy : 'inherit';
  const isAdmin = (roles || []).some(r => ['hr_admin', 'attendance_admin', 'system_admin'].includes(r));
  const companyRequires = Boolean(pol.require_all_mfa || (pol.require_admin_mfa && isAdmin));
  const effectiveRequired = userPolicy === 'required' ? true : userPolicy === 'exempt' ? false : companyRequires;
  const enabled = Boolean(row?.enabled);
  return {
    enabled,
    enrolledAt: row?.enrolled_at || null,
    recoveryCodesRemaining: remaining,
    mfaPolicy: userPolicy,
    companyRequiresMfa: companyRequires,
    policyRequiresMfa: effectiveRequired,
    mfaEnforcementRequired: effectiveRequired && !enabled,
  };
}

// MFA belongs to the verified home account; enforcement belongs to the active company.
export function resolveScopedUserMfaStatus(db,user){
  const home=user.home_company_id||user.company_id;
  const homeDb=requestScopedDb(db,{company_id:home,companies:user.companies,...(user.tenant_id?{tenant_id:user.tenant_id}:{})});
  const activeDb=requestScopedDb(db,user);
  return resolveUserMfaStatus(activeDb.query,user.company_id,user.id,user.roles,homeDb.query,home);
}

export function registerSecurityGovernance(app, { db, auth, can, wrap, audit }) {
  const lockMfaAccount=async(q,userId,companyId)=>{
    await q('UPDATE users SET display_name=display_name WHERE id=? AND company_id=?',[userId,companyId]);
  };
  const linked = async (q, user) => {
    const rows = await q(
      "SELECT e.id,e.display_name,e.employee_number FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status='Active'",
      [user.id, user.company_id]
    );
    if (!rows.length) throw fail('No active employee is linked to this account.', 403);
    return rows[0];
  };

  async function targetIsAdmin(q, companyId, userId, baseRole) {
    if (baseRole === 'admin') return true;
    const grants = await q(
      "SELECT role FROM role_assignments WHERE user_id=? AND company_id=? AND role IN ('hr_admin','attendance_admin','system_admin')",
      [userId, companyId]
    );
    return grants.length > 0;
  }

  // ── Personal TOTP 2FA Self-Service ─────────────────────────────────────────
  app.get('/api/self/mfa', auth, wrap(async (req, res) => {
    res.json(await resolveScopedUserMfaStatus(db,req.user));
  }));

  app.post('/api/self/mfa/setup', auth, wrap(async (req, res) => {
    const secret = generateBase32Secret(20);
    const label = encodeURIComponent(`InAttend:${req.user.username}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=InAttend&digits=6&period=30`;
    const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { width: 220, margin: 1 });
    const now = new Date().toISOString();

    const encryptedSecret = encryptSecret(secret);
    const home=req.user.home_company_id||req.user.company_id,homeUser={...req.user,company_id:home};
    await db.scopedTransaction(homeUser,async q => {
      await lockMfaAccount(q,req.user.id,home);
      const existing = await q('SELECT user_id,enabled FROM user_mfa WHERE user_id=? AND company_id=?', [req.user.id,home]);
      if (existing.length) {
        if(Number(existing[0].enabled))throw fail('Disable the existing authenticator before starting a new setup.',409);
        await q('UPDATE user_mfa SET secret_base32=?,enabled=0,recovery_hashes_json=NULL,enrolled_at=NULL,updated_at=? WHERE user_id=? AND company_id=?', [encryptedSecret, now, req.user.id,home]);
      } else {
        await q('INSERT INTO user_mfa(user_id,company_id,secret_base32,enabled,updated_at) VALUES(?,?,?,?,?)', [req.user.id, home, encryptedSecret, 0, now]);
      }
      await audit(q, homeUser, 'security.mfa_setup_started', req.user.id);
    });

    res.json({ secret, otpauthUrl, qrDataUrl });
  }));

  app.post('/api/self/mfa/enable', auth, wrap(async (req, res) => {
    const data = z.object({ code: text(6, 12) }).parse(req.body);
    let recoveryCodes = [];
    const home=req.user.home_company_id||req.user.company_id,homeUser={...req.user,company_id:home};
    await db.scopedTransaction(homeUser,async q => {
      await lockMfaAccount(q,req.user.id,home);
      const rows = await q('SELECT secret_base32,enabled FROM user_mfa WHERE user_id=? AND company_id=?', [req.user.id,home]);
      if (!rows.length) throw fail('Start 2FA setup first before verifying a code.', 400);
      if(Number(rows[0].enabled))throw fail('Two-factor authentication is already enabled.',409);
      const secret = decryptSecret(rows[0].secret_base32);
      if (!secret || !verifyTotp(secret, data.code)) {
        throw fail('Invalid 6-digit authenticator code. Check your device clock and try again.', 400);
      }
      recoveryCodes = generateRecoveryCodes(8);
      const hashes = recoveryCodes.map(c => hashPassword(normalizeRecoveryCode(c)));
      const now = new Date().toISOString();
      await q(
        'UPDATE user_mfa SET enabled=1,recovery_hashes_json=?,enrolled_at=?,updated_at=? WHERE user_id=? AND company_id=?',
        [JSON.stringify(hashes), now, now, req.user.id,home]
      );
      await audit(q, homeUser, 'security.mfa_enabled', req.user.id);
    });
    res.json({ enabled: true, recoveryCodes });
  }));

  app.post('/api/self/mfa/disable', auth, wrap(async (req, res) => {
    const data = z.object({
      currentPassword: z.string().min(1).max(256),
      code: text(6, 32),
    }).parse(req.body);

    if(req.user.companies.length!==1)throw fail('An administrator must reset the authenticator for accounts with access to multiple companies.',409);
    await db.scopedTransaction(req.user,async q => {
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      await lockMfaAccount(q,req.user.id,req.user.company_id);
      const mfaStatus = await resolveUserMfaStatus(q, req.user.company_id, req.user.id, req.user.roles);
      if (mfaStatus.policyRequiresMfa) {
        throw fail('Two-factor authentication is required for your account by policy. Contact an administrator to change your 2FA policy.', 409);
      }
      const uRows = await q('SELECT password_hash FROM users WHERE id=? AND company_id=?', [req.user.id, req.user.company_id]);
      if (!uRows.length || !verifyPassword(data.currentPassword, uRows[0].password_hash)) {
        throw fail('Current password is incorrect.', 403);
      }
      const mRows = await q('SELECT secret_base32,enabled,recovery_hashes_json FROM user_mfa WHERE user_id=?', [req.user.id]);
      if (!mRows.length || !mRows[0].enabled) throw fail('Two-factor authentication is not enabled.', 400);
      const check = verifyMfaChallenge(mRows[0], data.code);
      if (!check.ok) throw fail('Invalid authenticator or recovery code.', 400);
      if (db.singleIdentityRouting) await q("UPDATE user_mfa SET secret_base32='',enabled=0,recovery_hashes_json=NULL,enrolled_at=NULL,updated_at=? WHERE user_id=? AND company_id=?",[new Date().toISOString(),req.user.id,req.user.company_id]);
      else if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_user_mfa ?, ?', [req.user.id, req.user.company_id]);
      else await q('DELETE FROM user_mfa WHERE user_id=?', [req.user.id]);
      await audit(q, req.user, 'security.mfa_disabled', req.user.id);
    });
    res.status(204).end();
  }));

  // ── Per-User 2FA Policy Override & Admin 2FA Recovery Reset ────────────────
  app.put('/api/security/users/:userId/mfa-policy', auth, can('access.employees', 'access.admins'), wrap(async (req, res) => {
    const targetUserId = z.string().uuid().parse(req.params.userId);
    const data = z.object({
      policy: z.enum(['inherit', 'required', 'exempt']),
      reason: z.string().trim().max(400).optional(),
    }).parse(req.body);
    await db.scopedTransaction(req.user,async q => {
      await lockMfaAccount(q,targetUserId,req.user.company_id);
      const rows = await q('SELECT id,role FROM users WHERE id=? AND company_id=?', [targetUserId, req.user.company_id]);
      if (!rows.length) throw fail('User account not found.', 404);
      const isTargetAdmin = await targetIsAdmin(q, req.user.company_id, targetUserId, rows[0].role);
      if (isTargetAdmin && !req.user.permissions.includes('access.admins')) {
        throw fail('Only a System Administrator can change 2FA enforcement for an administrator account.', 403);
      }
      await q('UPDATE users SET mfa_policy=? WHERE id=?', [data.policy, targetUserId]);
      await audit(q, req.user, `security.user_mfa_policy_${data.policy}`, targetUserId);
    });
    res.status(204).end();
  }));

  app.post('/api/security/users/:userId/mfa-reset', auth, can('access.employees', 'access.admins'), wrap(async (req, res) => {
    const targetUserId = z.string().uuid().parse(req.params.userId);
    if (targetUserId === req.user.id) throw fail('Use My Account to manage your own 2FA device.', 400);
    z.object({ reason: text(3, 500) }).parse(req.body);
    await db.scopedTransaction(req.user,async q => {
      await lockMfaAccount(q,targetUserId,req.user.company_id);
      const rows = await q('SELECT id,role FROM users WHERE id=? AND company_id=?', [targetUserId, req.user.company_id]);
      if (!rows.length) throw fail('User account not found.', 404);
      const isTargetAdmin = await targetIsAdmin(q, req.user.company_id, targetUserId, rows[0].role);
      if (isTargetAdmin && !req.user.permissions.includes('access.admins')) {
        throw fail('Only a System Administrator can reset 2FA for an administrator account.', 403);
      }
      if (db.singleIdentityRouting) await q("UPDATE user_mfa SET secret_base32='',enabled=0,recovery_hashes_json=NULL,enrolled_at=NULL,updated_at=? WHERE user_id=? AND company_id=?",[new Date().toISOString(),targetUserId,req.user.company_id]);
      else if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_user_mfa ?, ?', [targetUserId, req.user.company_id]);
      else await q('DELETE FROM user_mfa WHERE user_id=?', [targetUserId]);
      await audit(q, req.user, 'security.mfa_reset_by_admin', targetUserId);
    });
    res.status(204).end();
  }));

  // ── Company Security Policy & IP Allowlist ─────────────────────────────────
  app.get('/api/security/policy', auth, can('access.admins', 'system.read'), wrap(async (req, res) => {
    const [polRows, allowRows, mfaCount] = await Promise.all([
      requestScopedDb(db,req.user).query('SELECT require_admin_mfa,require_all_mfa,updated_at FROM company_security_policies WHERE company_id=?', [req.user.company_id]),
      requestScopedDb(db,req.user).query("SELECT COUNT(*) AS c FROM company_ip_allowlist WHERE company_id=? AND status='Active'", [req.user.company_id]),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS c FROM user_mfa WHERE company_id=? AND enabled=1', [req.user.company_id]),
    ]);
    res.json({
      requireAdminMfa: Boolean(polRows[0]?.require_admin_mfa),
      requireAllMfa: Boolean(polRows[0]?.require_all_mfa),
      updatedAt: polRows[0]?.updated_at || null,
      activeAllowlistCount: Number(allowRows[0]?.c || 0),
      enrolledMfaUsers: Number(mfaCount[0]?.c || 0),
      clientIp: normalizeIp(req.ip),
    });
  }));

  app.put('/api/security/policy', auth, can('access.admins'), wrap(async (req, res) => {
    const data = z.object({
      requireAdminMfa: z.boolean(),
      requireAllMfa: z.boolean().default(false),
    }).parse(req.body);
    const now = new Date().toISOString();
    await db.scopedTransaction(req.user, async q => {
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const existing = await q('SELECT company_id FROM company_security_policies WHERE company_id=?', [req.user.company_id]);
      if (existing.length) {
        await q(
          'UPDATE company_security_policies SET require_admin_mfa=?,require_all_mfa=?,updated_at=?,updated_by=? WHERE company_id=?',
          [data.requireAdminMfa ? 1 : 0, data.requireAllMfa ? 1 : 0, now, req.user.id, req.user.company_id]
        );
      } else {
        await q(
          'INSERT INTO company_security_policies(company_id,require_admin_mfa,require_all_mfa,updated_at,updated_by) VALUES(?,?,?,?,?)',
          [req.user.company_id, data.requireAdminMfa ? 1 : 0, data.requireAllMfa ? 1 : 0, now, req.user.id]
        );
      }
      await audit(q, req.user, 'security.policy_updated', req.user.company_id);
    });
    res.status(204).end();
  }));

  app.get('/api/security/ip-allowlist', auth, can('access.admins', 'system.read'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      'SELECT id,label,cidr_or_ip,status,created_at FROM company_ip_allowlist WHERE company_id=? ORDER BY created_at DESC',
      [req.user.company_id]
    );
    res.json({
      clientIp: normalizeIp(req.ip),
      items: rows.map(r => ({
        id: r.id,
        label: r.label,
        cidrOrIp: r.cidr_or_ip,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  }));

  app.post('/api/security/ip-allowlist', auth, can('access.admins'), wrap(async (req, res) => {
    const data = z.object({
      label: text(2, 120),
      cidrOrIp: text(3, 80),
    }).parse(req.body);
    if (!isValidIpOrCidr(data.cidrOrIp)) {
      return res.status(400).json({ error: 'Enter a valid IPv4 address, IPv4 CIDR (e.g. 203.0.113.0/24), or IPv6 address.' });
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    await db.scopedTransaction(req.user, async q => {
      await q(
        'INSERT INTO company_ip_allowlist(id,company_id,label,cidr_or_ip,status,created_by,created_at) VALUES(?,?,?,?,?,?,?)',
        [id, req.user.company_id, data.label, data.cidrOrIp, 'Active', req.user.id, now]
      );
      await audit(q, req.user, 'security.ip_allowlist_added', id);
    });
    res.status(201).json({ id });
  }));

  app.delete('/api/security/ip-allowlist/:id', auth, can('access.admins'), wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id FROM company_ip_allowlist WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Allowlist entry not found.', 404);
      if (db.provider === 'mssql') await q('EXEC dbo.inattend_scoped_delete_company_ip_allowlist ?, ?', [id, req.user.company_id]);
      else await q('DELETE FROM company_ip_allowlist WHERE id=? AND company_id=?', [id, req.user.company_id]);
      await audit(q, req.user, 'security.ip_allowlist_removed', id);
    });
    res.status(204).end();
  }));

  // ── Manager Out-of-Office Approval Delegation ──────────────────────────────
  app.get('/api/team/delegations', auth, wrap(async (req, res) => {
    const isMgr = req.user.roles.includes('manager');
    const isAdmin = req.user.permissions.includes('access.employees');
    if (!isMgr && !isAdmin) return res.status(403).json({ error: 'Manager access required.' });

    const emp = isMgr ? await linked(requestScopedDb(db,req.user).query, req.user).catch(() => null) : null;
    const companyId = req.user.company_id;

    const [allRows, mgrRows] = await Promise.all([
      requestScopedDb(db,req.user).query(
        `SELECT d.id,d.manager_employee_id,m.display_name AS manager_name,d.delegate_employee_id,g.display_name AS delegate_name,d.start_date,d.end_date,d.reason,d.status,d.created_at
         FROM approval_delegations d
         JOIN employees m ON m.id=d.manager_employee_id AND m.company_id=d.company_id
         JOIN employees g ON g.id=d.delegate_employee_id AND g.company_id=d.company_id
         WHERE d.company_id=?
         ORDER BY d.created_at DESC LIMIT 100`,
        [companyId]
      ),
      requestScopedDb(db,req.user).query(
        `SELECT DISTINCT e.id,e.display_name,e.employee_number
         FROM employees e
         JOIN employee_accounts a ON a.employee_id=e.id AND a.company_id=e.company_id
         JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id
         LEFT JOIN role_assignments r ON r.user_id=u.id AND r.company_id=a.company_id AND r.role='manager'
         WHERE e.company_id=? AND e.status='Active' AND (u.role='manager' OR r.role='manager')
         ORDER BY e.display_name`,
        [companyId]
      ),
    ]);

    const fmt = r => ({
      id: r.id,
      managerEmployeeId: r.manager_employee_id,
      managerName: r.manager_name,
      delegateEmployeeId: r.delegate_employee_id,
      delegateName: r.delegate_name,
      startDate: r.start_date,
      endDate: r.end_date,
      reason: r.reason || '',
      status: r.status,
      createdAt: r.created_at,
    });

    res.json({
      myEmployeeId: emp?.id || null,
      outgoing: emp ? allRows.filter(r => r.manager_employee_id === emp.id).map(fmt) : allRows.map(fmt),
      incoming: emp ? allRows.filter(r => r.delegate_employee_id === emp.id && r.status === 'Active').map(fmt) : [],
      eligibleManagers: mgrRows
        .filter(m => !emp || m.id !== emp.id)
        .map(m => ({ id: m.id, displayName: m.display_name, employeeNumber: m.employee_number })),
    });
  }));

  app.post('/api/team/delegations', auth, wrap(async (req, res) => {
    if (!req.user.roles.includes('manager')) return res.status(403).json({ error: 'Manager access required.' });
    const data = z.object({
      delegateEmployeeId: z.string().uuid(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reason: z.string().trim().max(400).optional(),
    }).parse(req.body);
    if (data.endDate < data.startDate) {
      return res.status(400).json({ error: 'End date must be on or after start date.' });
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    await db.scopedTransaction(req.user, async q => {
      const me = await linked(q, req.user);
      if (me.id === data.delegateEmployeeId) throw fail('You cannot delegate approvals to yourself.', 400);
      const validMgr = await q(
        `SELECT e.id FROM employees e
         JOIN employee_accounts a ON a.employee_id=e.id AND a.company_id=e.company_id
         JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id
         LEFT JOIN role_assignments r ON r.user_id=u.id AND r.company_id=a.company_id AND r.role='manager'
         WHERE e.company_id=? AND e.id=? AND e.status='Active' AND (u.role='manager' OR r.role='manager')`,
        [req.user.company_id, data.delegateEmployeeId]
      );
      if (!validMgr.length) throw fail('Selected colleague must be an active manager.', 400);
      await q(
        'INSERT INTO approval_delegations(id,company_id,manager_employee_id,delegate_employee_id,start_date,end_date,reason,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        [id, req.user.company_id, me.id, data.delegateEmployeeId, data.startDate, data.endDate, data.reason || null, 'Active', req.user.id, now]
      );
      await audit(q, req.user, 'team.delegation_created', id);
    });
    res.status(201).json({ id });
  }));

  app.delete('/api/team/delegations/:id', auth, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.scopedTransaction(req.user, async q => {
      const rows = await q('SELECT id,manager_employee_id,created_by FROM approval_delegations WHERE id=? AND company_id=?', [id, req.user.company_id]);
      if (!rows.length) throw fail('Delegation not found.', 404);
      const isAdmin = req.user.permissions.includes('access.employees');
      const me = await linked(q, req.user).catch(() => null);
      if (!isAdmin && rows[0].created_by !== req.user.id && (!me || rows[0].manager_employee_id !== me.id)) {
        throw fail('You can only revoke your own approval delegations.', 403);
      }
      await q("UPDATE approval_delegations SET status='Revoked' WHERE id=? AND company_id=?", [id, req.user.company_id]);
      await audit(q, req.user, 'team.delegation_revoked', id);
    });
    res.status(204).end();
  }));
}
