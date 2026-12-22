import {neutralizeCsvCell as csvCell} from '../shared/imports/csvUtils.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from './database.js';
import { createEmployment, defaultSiteFor, advanceEmployeeCodeSeriesIfNeeded, nextAvailableEmployeeCode } from './organization.js';
import { initializePreboardingForEmployee } from './lifecycle-compliance.js';
import { hashPassword, tokenHash, validatePassword } from './security.js';
import { discoveredCompanyIdentity, requestScopedDb } from './db-scoped-view.js';
import {discover} from './bootstrap-discovery.js';
import {expireSharedSessions} from './auth-session-scope.js';
import { sendDirectSmtpEmail } from './analytics-alerts.js';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const IMPORT_KINDS = ['employees', 'leave_balances', 'device_mappings', 'rosters', 'salaries'];

const TEMPLATES = {
  employees: {
    filename: 'employees-import-template.csv',
    headers: ['employee_number', 'first_name', 'last_name', 'email', 'phone', 'site_code', 'department', 'designation', 'hire_date', 'work_mode'],
    sample: [
      ['EMP-2001', 'Kavita', 'Deshmukh', 'kavita.deshmukh@indozuki.example', '+91-9820112233', 'MAIN', 'Production', 'Shift Engineer', '2026-12-01', 'Site'],
      ['EMP-2002', 'Suresh', 'Patil', 'suresh.patil@indozuki.example', '+91-9820445566', 'MAIN', 'Quality', 'QA Analyst', '2026-12-01', 'Office'],
    ],
  },
  leave_balances: {
    filename: 'leave-balances-import-template.csv',
    headers: ['employee_number', 'leave_type_code', 'days', 'effective_date', 'reason'],
    sample: [
      ['EMP-001', 'EL', '12', '2026-01-01', 'Opening balance migration'],
      ['EMP-001', 'CL', '6', '2026-01-01', 'Opening balance migration'],
    ],
  },
  device_mappings: {
    filename: 'device-mappings-import-template.csv',
    headers: ['device_code', 'device_employee_code', 'employee_number'],
    sample: [
      ['GATE-01', '1001', 'EMP-001'],
      ['GATE-01', '1002', 'EMP-002'],
    ],
  },
  rosters: {
    filename: 'rosters-import-template.csv',
    headers: ['employee_number', 'shift_date', 'shift_code'],
    sample: [
      ['EMP-001', '2026-12-20', 'GEN'],
      ['EMP-002', '2026-12-20', 'MOR'],
    ],
  },
  salaries: {
    filename: 'salaries-import-template.csv',
    headers: ['employee_number', 'annual_ctc', 'effective_from', 'tax_regime', 'pf_enabled', 'esi_enabled', 'pt_enabled', 'bank_name', 'bank_ifsc', 'pan_number', 'uan_number'],
    sample: [
      ['EMP-001', '720000', '2026-12-01', 'new', '1', '0', '1', 'HDFC Bank', 'HDFC0001234', 'ABCDE1234F', '100987654321'],
    ],
  },
};



export function parseCsvText(input) {
  const text = String(input || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(c => c !== '')) rows.push(row);
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const records = rows.slice(1).map((cols, idx) => {
    const obj = { _row: idx + 2 };
    for (let i = 0; i < headers.length; i++) obj[headers[i]] = cols[i] ?? '';
    return obj;
  });
  return { headers, records };
}

function hhmmToMinutes(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function localTimeToUtcIso(dateStr, hhmm, offsetMinutes = 330, dayShift = 0) {
  const mins = hhmmToMinutes(hhmm);
  if (mins === null) return null;
  const baseMs = Date.parse(`${dateStr}T00:00:00.000Z`) + dayShift * 86400000;
  return new Date(baseMs + (mins - offsetMinutes) * 60000).toISOString();
}

function tzOffsetMinutes(tz) {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TIME_ZONE, timeZoneName: 'shortOffset' }).formatToParts(now);
    const label = parts.find(p => p.type === 'timeZoneName')?.value || 'GMT+5:30';
    const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(label);
    if (!m) return 330;
    const sign = m[1] === '-' ? -1 : 1;
    return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
  } catch {
    return 330;
  }
}

function importPermissionFor(kind) {
  if (kind === 'employees') return ['people.write'];
  if (kind === 'leave_balances') return ['leave.admin'];
  if (kind === 'device_mappings') return ['devices.manage'];
  if (kind === 'rosters') return ['attendance.write'];
  if (kind === 'salaries') return ['payroll.prepare', 'payroll.close'];
  return ['access.admins'];
}

function assertImportPermission(req, kind) {
  const needed = importPermissionFor(kind);
  const perms = req.user?.permissions || [];
  if (!needed.some(p => perms.includes(p))) {
    throw fail(`Missing required permission (${needed.join(' or ')}) for ${kind} bulk import.`, 403);
  }
}

async function validateImportRows(q, companyId, kind, records) {
  if (records.length > 500) throw fail('Maximum 500 rows allowed per bulk import batch.', 400);
  const results = [];

  if (kind === 'employees') {
    const existingEmps = await q('SELECT LOWER(employee_number) AS code, LOWER(email) AS email FROM employees WHERE company_id=?', [companyId]);
    const sites = await q("SELECT id, UPPER(code) AS code, name FROM sites WHERE company_id=? AND status='Active'", [companyId]);
    const masters = await q("SELECT id, kind, LOWER(name) AS name FROM org_masters WHERE company_id=? AND status='Active'", [companyId]);
    const codeSet = new Set(existingEmps.map(e => e.code));
    const siteMap = new Map(sites.map(s => [s.code, s]));
    const deptMap = new Map(masters.filter(m => m.kind === 'department').map(m => [m.name, m.id]));
    const desigMap = new Map(masters.filter(m => m.kind === 'designation').map(m => [m.name, m.id]));
    const seenCodes = new Set();

    for (const r of records) {
      const errors = [];
      const firstName = (r.first_name || '').trim();
      const lastName = (r.last_name || '').trim();
      const displayName = (r.display_name || `${firstName} ${lastName}`.trim()).trim();
      const email = (r.email || '').trim().toLowerCase();
      const empNo = (r.employee_number || '').trim();
      const siteCode = (r.site_code || '').trim().toUpperCase();
      const hireDate = (r.hire_date || new Date().toISOString().slice(0, 10)).trim();
      if (!displayName) errors.push('Missing first_name / display_name');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Valid email required');
      if (empNo) {
        const lower = empNo.toLowerCase();
        if (codeSet.has(lower)) errors.push(`Employee code ${empNo} already exists`);
        else if (seenCodes.has(lower)) errors.push(`Duplicate employee code ${empNo} in CSV`);
        seenCodes.add(lower);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) errors.push('hire_date must be YYYY-MM-DD');
      const site = siteCode ? siteMap.get(siteCode) : sites[0];
      if (siteCode && !site) errors.push(`Unknown active site_code "${siteCode}"`);
      const workMode = ['Site', 'Office', 'WFH', 'Duty'].includes(r.work_mode) ? r.work_mode : 'Site';

      results.push({
        row: r._row,
        status: errors.length ? 'error' : 'valid',
        errors,
        summary: `${empNo || '(Auto)'} · ${displayName || '—'} · ${email || '—'}`,
        normalized: errors.length ? null : {
          employeeNumber: empNo || null,
          firstName: firstName || displayName.split(/\s+/)[0],
          lastName: lastName || displayName.split(/\s+/).slice(1).join(' '),
          displayName,
          email,
          phone: (r.phone || '').trim() || null,
          siteId: site?.id || null,
          departmentId: deptMap.get((r.department || '').trim().toLowerCase()) || null,
          designationId: desigMap.get((r.designation || '').trim().toLowerCase()) || null,
          hireDate,
          workMode,
        },
      });
    }
  } else if (kind === 'leave_balances') {
    const emps = await q("SELECT id, UPPER(employee_number) AS code, display_name FROM employees WHERE company_id=? AND status='Active'", [companyId]);
    const types = await q("SELECT id, UPPER(code) AS code, name, tracks_balance FROM leave_types WHERE company_id=? AND status='Active'", [companyId]);
    const empMap = new Map(emps.map(e => [e.code, e]));
    const typeMap = new Map(types.map(t => [t.code, t]));

    for (const r of records) {
      const errors = [];
      const emp = empMap.get((r.employee_number || '').trim().toUpperCase());
      const lt = typeMap.get((r.leave_type_code || '').trim().toUpperCase());
      const days = Number(r.days);
      const effDate = (r.effective_date || new Date().toISOString().slice(0, 10)).trim();
      const reason = (r.reason || 'Bulk CSV opening balance').trim().slice(0, 400);
      if (!emp) errors.push(`Active employee "${r.employee_number || ''}" not found`);
      if (!lt) errors.push(`Active leave type "${r.leave_type_code || ''}" not found`);
      else if (!Number(lt.tracks_balance)) errors.push(`Leave type "${lt.code}" does not track balances`);
      if (!Number.isFinite(days) || days === 0 || Math.abs(days) > 365) errors.push('days must be a non-zero number (-365 to 365)');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effDate)) errors.push('effective_date must be YYYY-MM-DD');

      results.push({
        row: r._row,
        status: errors.length ? 'error' : 'valid',
        errors,
        summary: `${r.employee_number || '—'} · ${r.leave_type_code || '—'} · ${Number.isFinite(days) ? `${days > 0 ? '+' : ''}${days}d` : '—'}`,
        normalized: errors.length ? null : { employeeId: emp.id, leaveTypeId: lt.id, days: Math.round(days * 100) / 100, effectiveDate: effDate, reason },
      });
    }
  } else if (kind === 'device_mappings') {
    const devs = await q('SELECT id, UPPER(code) AS code, name, site_id FROM devices WHERE company_id=?', [companyId]);
    const emps = await q("SELECT id, UPPER(employee_number) AS code, display_name FROM employees WHERE company_id=? AND status='Active'", [companyId]);
    const devMap = new Map(devs.map(d => [d.code, d]));
    const empMap = new Map(emps.map(e => [e.code, e]));

    for (const r of records) {
      const errors = [];
      const dev = devMap.get((r.device_code || '').trim().toUpperCase());
      const emp = empMap.get((r.employee_number || '').trim().toUpperCase());
      const badge = (r.device_employee_code || '').trim();
      if (!dev) errors.push(`Device "${r.device_code || ''}" not found`);
      if (!badge || badge.length > 100) errors.push('device_employee_code is required');
      if (!emp) errors.push(`Active employee "${r.employee_number || ''}" not found`);

      results.push({
        row: r._row,
        status: errors.length ? 'error' : 'valid',
        errors,
        summary: `${r.device_code || '—'} · Badge ${badge || '—'} → ${emp ? `${emp.code} (${emp.display_name})` : (r.employee_number || '—')}`,
        normalized: errors.length ? null : { deviceId: dev.id, deviceEmployeeCode: badge, employeeId: emp.id },
      });
    }
  } else if (kind === 'rosters') {
    const emps = await q("SELECT e.id, UPPER(e.employee_number) AS code, e.display_name, (SELECT a.site_id FROM employee_assignments a WHERE a.company_id=e.company_id AND a.employee_id=e.id ORDER BY a.effective_from DESC LIMIT 1) AS site_id FROM employees e WHERE e.company_id=? AND e.status='Active'", [companyId]);
    const shifts = await q("SELECT id, UPPER(code) AS code, name, start_time, end_time, grace_minutes, overnight, capture_before_minutes, capture_after_minutes FROM shift_masters WHERE company_id=? AND status='Active' ORDER BY version DESC", [companyId]);
    const sites = await q('SELECT id, time_zone FROM sites WHERE company_id=?', [companyId]);
    const empMap = new Map(emps.map(e => [e.code, e]));
    const shiftMap = new Map();
    for (const s of shifts) if (!shiftMap.has(s.code)) shiftMap.set(s.code, s);
    const siteTz = new Map(sites.map(s => [s.id, s.time_zone || DEFAULT_TIME_ZONE]));

    for (const r of records) {
      const errors = [];
      const emp = empMap.get((r.employee_number || '').trim().toUpperCase());
      const sh = shiftMap.get((r.shift_code || '').trim().toUpperCase());
      const shiftDate = (r.shift_date || '').trim();
      if (!emp) errors.push(`Active employee "${r.employee_number || ''}" not found`);
      if (!sh) errors.push(`Active shift "${r.shift_code || ''}" not found`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(shiftDate)) errors.push('shift_date must be YYYY-MM-DD');

      let normalized = null;
      if (!errors.length) {
        const tz = siteTz.get(emp.site_id) || DEFAULT_TIME_ZONE;
        const off = tzOffsetMinutes(tz);
        const startMin = hhmmToMinutes(sh.start_time);
        const endMin = hhmmToMinutes(sh.end_time);
        const overnight = Number(sh.overnight) === 1 || (endMin !== null && startMin !== null && endMin <= startMin);
        const shiftStart = localTimeToUtcIso(shiftDate, sh.start_time, off, 0);
        const shiftEnd = localTimeToUtcIso(shiftDate, sh.end_time, off, overnight ? 1 : 0);
        const capBefore = Number(sh.capture_before_minutes ?? 60);
        const capAfter = Number(sh.capture_after_minutes ?? 90);
        const captureStart = new Date(Date.parse(shiftStart) - capBefore * 60000).toISOString();
        const captureEnd = new Date(Date.parse(shiftEnd) + capAfter * 60000).toISOString();
        normalized = {
          employeeId: emp.id,
          shiftDate,
          shiftMasterId: sh.id,
          shiftStart,
          shiftEnd,
          captureStart,
          captureEnd,
          graceMinutes: Number(sh.grace_minutes || 0),
        };
      }
      results.push({
        row: r._row,
        status: errors.length ? 'error' : 'valid',
        errors,
        summary: `${r.employee_number || '—'} · ${shiftDate || '—'} · ${sh ? `${sh.code} (${sh.start_time}–${sh.end_time})` : (r.shift_code || '—')}`,
        normalized,
      });
    }
  } else if (kind === 'salaries') {
    const emps = await q("SELECT id, UPPER(employee_number) AS code, display_name FROM employees WHERE company_id=? AND status='Active'", [companyId]);
    const empMap = new Map(emps.map(e => [e.code, e]));

    for (const r of records) {
      const errors = [];
      const emp = empMap.get((r.employee_number || '').trim().toUpperCase());
      const annualCtc = Number(r.annual_ctc);
      const effectiveFrom = (r.effective_from || new Date().toISOString().slice(0, 10)).trim();
      const taxRegime = (r.tax_regime || 'new').trim().toLowerCase() === 'old' ? 'old' : 'new';
      if (!emp) errors.push(`Active employee "${r.employee_number || ''}" not found`);
      if (!Number.isFinite(annualCtc) || annualCtc < 60000 || annualCtc > 100000000) errors.push('annual_ctc must be between 60,000 and 10,00,00,000');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) errors.push('effective_from must be YYYY-MM-DD');

      const monthlyGross = Math.round((annualCtc / 12) * 100) / 100;
      const basic = Math.round(monthlyGross * 0.45);
      const hra = Math.round(monthlyGross * 0.2);
      const special = Math.max(0, Math.round(monthlyGross - basic - hra));
      const pfEnabled = r.pf_enabled === '' ? true : !['0', 'false', 'no'].includes(String(r.pf_enabled).toLowerCase());
      const esiEnabled = r.esi_enabled === '' ? monthlyGross <= 21000 : ['1', 'true', 'yes'].includes(String(r.esi_enabled).toLowerCase());
      const ptEnabled = r.pt_enabled === '' ? true : !['0', 'false', 'no'].includes(String(r.pt_enabled).toLowerCase());

      results.push({
        row: r._row,
        status: errors.length ? 'error' : 'valid',
        errors,
        summary: `${r.employee_number || '—'} · CTC ₹${Number.isFinite(annualCtc) ? annualCtc.toLocaleString('en-IN') : '—'} · Gross ₹${Number.isFinite(monthlyGross) ? monthlyGross.toLocaleString('en-IN') : '—'}/mo`,
        normalized: errors.length ? null : {
          employeeId: emp.id,
          annualCtc,
          monthlyGross,
          effectiveFrom,
          taxRegime,
          pfEnabled,
          esiEnabled,
          ptEnabled,
          bankName: (r.bank_name || '').trim() || null,
          bankIfsc: (r.bank_ifsc || '').trim().toUpperCase() || null,
          panNumber: (r.pan_number || '').trim().toUpperCase() || null,
          uanNumber: (r.uan_number || '').trim() || null,
          components: [
            { code: 'BASIC', name: 'Basic Salary', monthlyAmount: basic },
            { code: 'HRA', name: 'House Rent Allowance', monthlyAmount: hra },
            { code: 'SPECIAL', name: 'Special Allowance', monthlyAmount: special },
          ],
        },
      });
    }
  }

  return results;
}

export async function issuePasswordResetToken(db, { user, email, originUrl = '', note = '' }) {
  const rawToken = randomBytes(24).toString('base64url');
  const hash = tokenHash(rawToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  await db.transaction(async q => {
    if (db.singleIdentityRouting) {
      await q('UPDATE password_reset_tokens SET used_at=? WHERE user_id=? AND company_id=? AND used_at IS NULL',[new Date().toISOString(),user.id,user.company_id]);
    } else if (db.provider === 'mssql') {
      await q('EXEC dbo.inattend_scoped_invalidate_password_resets ?, ?, 1', [user.id, user.company_id]);
    } else {
      await q('DELETE FROM password_reset_tokens WHERE user_id=? AND company_id=? AND used_at IS NULL', [user.id,user.company_id]);
    }
    await q(
      'INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',
      [randomUUID(), user.company_id, user.id, hash, expiresAt, nowIso]
    );
  });
  let emailSent = false;
  let emailDetail = 'No recipient email on file.';
  if (email) {
    const link = originUrl ? `${originUrl.replace(/\/$/, '')}/#reset-token=${rawToken}` : rawToken;
    const company = (await db.query('SELECT name FROM companies WHERE id=?', [user.company_id]))[0];
    const branding = String(company?.name || 'inAttend').replace(/[\r\n]+/g, ' ').trim() || 'inAttend';
    const outcome = await sendDirectSmtpEmail(db, user.company_id, {
      to: email,
      eventType: 'password_reset',
      subject: `Password Reset Instructions — ${branding}`,
      summary: `A password reset was requested for ${user.username}. Use reset code ${rawToken} (valid for 30 minutes) on the InAttend sign-in screen to set a new password.`,
      payload: { username: user.username, expiresAt, resetLink: link, note: note || undefined },
    });
    emailSent = outcome.sent;
    emailDetail = outcome.detail;
  }
  return { rawToken, expiresAt, emailSent, emailDetail };
}

export function registerBulkImportsAndBackups(app, { db, auth, can, wrap, audit, limit }) {
  // ── 1. Download CSV Template ────────────────────────────────────────────────
  app.get('/api/imports/templates/:kind.csv', auth, wrap(async (req, res) => {
    const kind = String(req.params.kind || '').trim();
    if (!IMPORT_KINDS.includes(kind)) return res.status(404).json({ error: 'Unknown import template.' });
    assertImportPermission(req, kind);
    const tpl = TEMPLATES[kind];
    const lines = [tpl.headers.map(csvCell).join(','), ...tpl.sample.map(r => r.map(csvCell).join(','))];
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${tpl.filename}"`);
    res.send(lines.join('\r\n') + '\r\n');
  }));

  // ── 2. Preview CSV Import (Dry-run Validation) ──────────────────────────────
  app.post('/api/imports/:kind/preview', auth, wrap(async (req, res) => {
    const kind = String(req.params.kind || '').trim();
    if (!IMPORT_KINDS.includes(kind)) return res.status(404).json({ error: 'Unsupported import kind.' });
    assertImportPermission(req, kind);
    const parsed = z.object({
      csvText: z.string().min(1).max(1_500_000).optional(),
      csv: z.string().min(1).max(1_500_000).optional(),
    }).parse(req.body);
    const csvText = parsed.csvText ?? parsed.csv;
    if (!csvText) return res.status(400).json({ error: 'CSV content is required.' });
    const { headers, records } = parseCsvText(csvText);
    if (!records.length) return res.status(400).json({ error: 'CSV contains no data rows.' });
    const rows = await validateImportRows(requestScopedDb(db, req.user).query, req.user.company_id, kind, records);
    const validCount = rows.filter(r => r.status === 'valid').length;
    const errorCount = rows.length - validCount;
    res.json({
      kind,
      headers,
      totalRows: rows.length,
      validCount,
      errorCount,
      rows: rows.map(({ normalized: _n, ...pub }) => pub),
    });
  }));

  // ── 3. Apply CSV Import (Transactional) ─────────────────────────────────────
  app.post('/api/imports/:kind/apply', auth, wrap(async (req, res) => {
    const kind = String(req.params.kind || '').trim();
    if (!IMPORT_KINDS.includes(kind)) return res.status(404).json({ error: 'Unsupported import kind.' });
    assertImportPermission(req, kind);
    const parsed = z.object({
      csvText: z.string().min(1).max(1_500_000).optional(),
      csv: z.string().min(1).max(1_500_000).optional(),
      skipErrors: z.boolean().optional().default(true),
    }).parse(req.body);
    const csvText = parsed.csvText ?? parsed.csv;
    const skipErrors = parsed.skipErrors;
    if (!csvText) return res.status(400).json({ error: 'CSV content is required.' });

    const { records } = parseCsvText(csvText);
    if (!records.length) return res.status(400).json({ error: 'CSV contains no data rows.' });

    const now = new Date().toISOString();
    let imported = 0;
    let skipped = 0;
    const batchId = randomUUID();

    await db.scopedTransaction(req.user, async q => {
      const validated = await validateImportRows(q, req.user.company_id, kind, records);
      const invalid = validated.filter(r => r.status !== 'valid');
      if (invalid.length && !skipErrors) {
        throw fail(`${invalid.length} row(s) failed validation. Fix them or enable skipErrors.`, 400);
      }
      const validRows = validated.filter(r => r.status === 'valid');
      skipped = invalid.length;

      for (const item of validRows) {
        const d = item.normalized;
        if (kind === 'employees') {
          const empId = randomUUID();
          let code = d.employeeNumber;
          if (!code) {
            const next = await nextAvailableEmployeeCode(q, req.user.company_id);
            code = next.previewCode;
          }
          await q(
            'INSERT INTO employees(id,company_id,employee_number,first_name,last_name,display_name,email,phone,work_mode_default,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
            [empId, req.user.company_id, code, d.firstName, d.lastName, d.displayName, d.email, d.phone, d.workMode, 'Active', now]
          );
          await advanceEmployeeCodeSeriesIfNeeded(q, req.user.company_id, code);
          await createEmployment(q, req.user, empId, {
            hireDate: d.hireDate,
            siteId: d.siteId || await defaultSiteFor(q, req.user.company_id),
            departmentId: d.departmentId,
            designationId: d.designationId,
          });
          await initializePreboardingForEmployee(q, req.user.company_id, empId);
          imported++;
        } else if (kind === 'leave_balances') {
          const idem = `csv-import:${batchId}:${item.row}`;
          await q(
            "INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,idempotency_key,reason,created_at,actor_id) VALUES(?,?,?,?,'Adjustment',?,?,?,?,?,?,?)",
            [randomUUID(), req.user.company_id, d.employeeId, d.leaveTypeId, d.days, d.effectiveDate, d.effectiveDate.slice(0, 7), idem, d.reason, now, req.user.id]
          );
          imported++;
        } else if (kind === 'device_mappings') {
          const prev = await q(
            'SELECT employee_id FROM device_employee_mappings WHERE company_id=? AND device_id=? AND device_employee_code=?',
            [req.user.company_id, d.deviceId, d.deviceEmployeeCode]
          );
          const oldEmpId = prev[0]?.employee_id || null;
          if (oldEmpId !== d.employeeId) {
            if (prev.length) {
              await q(
                'UPDATE device_employee_mappings SET employee_id=? WHERE company_id=? AND device_id=? AND device_employee_code=?',
                [d.employeeId, req.user.company_id, d.deviceId, d.deviceEmployeeCode]
              );
            } else {
              await q(
                'INSERT INTO device_employee_mappings(device_id,company_id,device_employee_code,employee_id) VALUES(?,?,?,?)',
                [d.deviceId, req.user.company_id, d.deviceEmployeeCode, d.employeeId]
              );
            }
            await q(
              'INSERT INTO device_mapping_history(id,company_id,device_id,device_employee_code,old_employee_id,new_employee_id,changed_at,changed_by) VALUES(?,?,?,?,?,?,?,?)',
              [randomUUID(), req.user.company_id, d.deviceId, d.deviceEmployeeCode, oldEmpId, d.employeeId, now, req.user.id]
            );
          }
          imported++;
        } else if (kind === 'rosters') {
          const existing = await q(
            'SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date=?',
            [req.user.company_id, d.employeeId, d.shiftDate]
          );
          if (existing.length) {
            await q(
              'UPDATE shift_rosters SET shift_start=?,shift_end=?,capture_start=?,capture_end=?,grace_minutes=?,shift_master_id=? WHERE id=? AND company_id=?',
              [d.shiftStart, d.shiftEnd, d.captureStart, d.captureEnd, d.graceMinutes, d.shiftMasterId, existing[0].id, req.user.company_id]
            );
          } else {
            await q(
              'INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,shift_master_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
              [randomUUID(), req.user.company_id, d.employeeId, d.shiftDate, d.shiftStart, d.shiftEnd, d.captureStart, d.captureEnd, d.graceMinutes, d.shiftMasterId, now, req.user.id]
            );
          }
          imported++;
        } else if (kind === 'salaries') {
          const prevActive = await q(
            "SELECT id, effective_from, bank_account_no FROM employee_salary_structures WHERE company_id=? AND employee_id=? AND status='Active'",
            [req.user.company_id, d.employeeId]
          );
          const preservedAcct = prevActive.find(p => p.bank_account_no)?.bank_account_no || null;
          for (const prev of prevActive) {
            const endDay = d.effectiveFrom > prev.effective_from
              ? new Date(Date.parse(`${d.effectiveFrom}T00:00:00.000Z`) - 86400000).toISOString().slice(0, 10)
              : prev.effective_from;
            await q("UPDATE employee_salary_structures SET status='Superseded', effective_to=? WHERE id=? AND company_id=?", [endDay, prev.id, req.user.company_id]);
          }
          await q(
            `INSERT INTO employee_salary_structures(
              id,company_id,employee_id,template_id,effective_from,effective_to,annual_ctc,monthly_gross,currency,pay_basis,
              pf_enabled,pf_capped,pf_basis,esi_enabled,pt_enabled,tax_regime,monthly_tds_override,ot_multiplier,components_json,
              bank_name,bank_account_no,bank_ifsc,pan_number,uan_number,revision_reason,status,created_at,created_by
            ) VALUES(?,?,?,NULL,?,NULL,?,?,'INR','monthly',?,1,'inherit',?,?,?,NULL,1.5,?,?,?,?,?,?,'Bulk CSV Import','Active',?,?)`,
            [
              randomUUID(), req.user.company_id, d.employeeId, d.effectiveFrom,
              d.annualCtc, d.monthlyGross,
              d.pfEnabled ? 1 : 0, d.esiEnabled ? 1 : 0, d.ptEnabled ? 1 : 0, d.taxRegime,
              JSON.stringify(d.components), d.bankName, preservedAcct, d.bankIfsc, d.panNumber, d.uanNumber,
              now, req.user.id,
            ]
          );
          imported++;
        }
      }
      await audit(q, req.user, `import.${kind}_applied`, `imported:${imported};skipped:${skipped}`);
    });

    res.status(201).json({ kind, imported, skipped, batchId });
  }));

  // ── 4. Self-Service Password Reset Completion ───────────────────────────────
  app.post('/api/reset-password', limit, wrap(async (req, res) => {
    const data = z.object({
      token: z.string().trim().min(16).max(200),
      newPassword: z.string().min(12).max(256).refine(validatePassword, 'Password must be at least 12 characters with mixed case, number, and symbol.'),
    }).parse(req.body);

    const hash = tokenHash(data.token);
    const rows = await discover(db,'reset',[hash]);
    if (!rows.length) return res.status(400).json({ error: 'Invalid or expired reset code.' });
    const rec = rows[0];

    const resetIdentity=await discoveredCompanyIdentity(db,rec.company_id);
    await db.scopedTransaction(resetIdentity,async q => {
      // Serialize reset attempts for this account, then recheck the token under
      // the lock. Two concurrent submissions must not both consume it.
      await q('UPDATE users SET password_hash=password_hash WHERE id=? AND company_id=?',[rec.user_id,rec.company_id]);
      const current=await q('SELECT t.id,t.used_at,t.expires_at,u.status,u.username FROM password_reset_tokens t JOIN users u ON u.id=t.user_id AND u.company_id=t.company_id WHERE t.id=? AND t.company_id=? AND t.user_id=? AND t.token_hash=?',[rec.id,rec.company_id,rec.user_id,hash]);
      const lockedNow=new Date().toISOString();
      if(!current.length||current[0].used_at||current[0].expires_at<=lockedNow)throw fail('This password reset code has expired or was already used.',400);
      if((current[0].status||'Active')!=='Active')throw fail('This account has been disabled and cannot reset its password.',403);
      await q('UPDATE users SET password_hash=? WHERE id=? AND company_id=?', [hashPassword(data.newPassword), rec.user_id,rec.company_id]);
      await q('UPDATE password_reset_tokens SET used_at=? WHERE id=? AND company_id=? AND user_id=?', [lockedNow,rec.id,rec.company_id,rec.user_id]);
      if (db.singleIdentityRouting) await expireSharedSessions(q,{companyId:rec.company_id,userId:rec.user_id});
      else if (db.provider === 'mssql') await q('EXEC dbo.inattend_revoke_user_sessions ?, ?', [rec.user_id, rec.company_id]);
      else await q('DELETE FROM sessions WHERE user_id=?', [rec.user_id]);
      await audit(q, { company_id: rec.company_id, id: rec.user_id }, 'auth.password_reset_completed', `user:${current[0].username.slice(0, 80)}`);
    });

    res.json({ ok: true, message: 'Password updated. All prior sessions have been signed out; please sign in with your new password.' });
  }));

  // ── 5. Scheduled Backups, Integrity Verification & Safe JSON Export ─────────
  app.get('/api/system/maintenance/backup-schedule', auth, can('system.read', 'access.admins'), wrap(async (req, res) => {
    const rows = await requestScopedDb(db, req.user).query('SELECT * FROM backup_schedules WHERE company_id=?', [req.user.company_id]);
    const row = rows[0];
    res.json({
      enabled: Boolean(row?.enabled),
      cadence: row?.cadence || 'daily',
      retentionDays: Number(row?.retention_days || 30),
      notifyEmail: row?.notify_email || '',
      lastRunAt: row?.last_run_at || null,
      lastVerifiedRestoreAt: row?.last_verified_restore_at || null,
      lastChecksum: row?.last_checksum || null,
      updatedAt: row?.updated_at || null,
    });
  }));

  app.put('/api/system/maintenance/backup-schedule', auth, can('system.read'), can('access.admins'), wrap(async (req, res) => {
    if(db.provider==='mssql')throw fail('Manage SQL Server backup schedules through SQL Server Agent or your database administrator.',409);
    const data = z.object({
      enabled: z.boolean(),
      cadence: z.enum(['daily', 'weekly']).default('daily'),
      retentionDays: z.coerce.number().int().min(7).max(365).default(30),
      notifyEmail: z.string().trim().email().max(200).optional().or(z.literal('')).default(''),
    }).parse(req.body);
    const now = new Date().toISOString();
    await db.scopedTransaction(req.user, async q => {
      const existing = await q('SELECT company_id FROM backup_schedules WHERE company_id=?', [req.user.company_id]);
      if (existing.length) {
        await q(
          'UPDATE backup_schedules SET enabled=?,cadence=?,retention_days=?,notify_email=?,updated_by=?,updated_at=? WHERE company_id=?',
          [data.enabled ? 1 : 0, data.cadence, data.retentionDays, data.notifyEmail || null, req.user.id, now, req.user.company_id]
        );
      } else {
        await q(
          'INSERT INTO backup_schedules(company_id,enabled,cadence,retention_days,notify_email,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)',
          [req.user.company_id, data.enabled ? 1 : 0, data.cadence, data.retentionDays, data.notifyEmail || null, req.user.id, now]
        );
      }
      await audit(q, req.user, 'system.backup_schedule_updated', `${data.enabled ? data.cadence : 'disabled'}:${data.retentionDays}d`);
    });
    res.json({ ok: true, ...data, updatedAt: now });
  }));

  app.post('/api/system/maintenance/verify-restore', auth, can('system.read'), can('access.admins'), wrap(async (req, res) => {
    if(db.provider==='mssql')throw fail('Verify SQL Server recovery by restoring a backup to an isolated database.',409);
    const now = new Date().toISOString();
    const { integrity, checksum, summary } = await db.scopedTransaction(req.user, async q => {
      let integ = 'ok';
      if (db.provider === 'sqlite') {
        const check = await q('PRAGMA integrity_check');
        integ = String(check[0]?.integrity_check || 'ok');
      } else {
        await q('SELECT 1 AS ok');
      }
      const empCount = await q('SELECT COUNT(*) AS n FROM employees WHERE company_id=?', [req.user.company_id]);
      const punchCount = await q('SELECT COUNT(*) AS n FROM punches WHERE company_id=?', [req.user.company_id]);
      const ledgerCount = await q('SELECT COUNT(*) AS n FROM leave_ledger WHERE company_id=?', [req.user.company_id]);
      const runCount = await q('SELECT COUNT(*) AS n FROM payroll_runs WHERE company_id=?', [req.user.company_id]).catch(() => [{ n: 0 }]);
      const sum = {
        companyId: req.user.company_id,
        verifiedAt: now,
        integrity: integ,
        counts: {
          employees: Number(empCount[0]?.n || 0),
          punches: Number(punchCount[0]?.n || 0),
          leaveLedgerEntries: Number(ledgerCount[0]?.n || 0),
          payrollRuns: Number(runCount[0]?.n || 0),
        },
      };
      const hash = createHash('sha256').update(JSON.stringify(sum)).digest('hex');
      const existing = await q('SELECT company_id FROM backup_schedules WHERE company_id=?', [req.user.company_id]);
      if (existing.length) {
        await q(
          'UPDATE backup_schedules SET last_verified_restore_at=?, last_checksum=?, updated_by=?, updated_at=? WHERE company_id=?',
          [now, hash, req.user.id, now, req.user.company_id]
        );
      } else {
        await q(
          "INSERT INTO backup_schedules(company_id,enabled,cadence,retention_days,last_verified_restore_at,last_checksum,updated_by,updated_at) VALUES(?,0,'daily',30,?,?,?,?)",
          [req.user.company_id, now, hash, req.user.id, now]
        );
      }
      await audit(q, req.user, 'system.backup_verified', hash.slice(0, 16));
      return { integrity: integ, checksum: hash, summary: sum };
    });
    res.json({ ok: integrity.toLowerCase() === 'ok', checksum, ...summary });
  }));

  app.get('/api/system/maintenance/export-json', auth, can('system.read'), can('access.admins'), wrap(async (req, res) => {
    const c = req.user.company_id;
    const { jsonStr, sha256 } = await db.scopedTransaction(req.user, async q => {
      const company = await q('SELECT id, name, created_at FROM companies WHERE id=?', [c]);
      const sites = await q('SELECT id, code, name, time_zone, status, latitude, longitude, geofence_radius_m, require_geofence, require_selfie FROM sites WHERE company_id=?', [c]);
      const orgMasters = await q('SELECT id, kind, code, name, status FROM org_masters WHERE company_id=?', [c]);
      const employees = await q('SELECT id, employee_number, display_name, email, phone, status, work_mode_default, created_at FROM employees WHERE company_id=?', [c]);
      const shifts = await q('SELECT id, code, version, name, start_time, end_time, break_minutes, grace_minutes, overnight, status, auto_detect_enabled, auto_detect_window_minutes FROM shift_masters WHERE company_id=?', [c]);
      const leaveTypes = await q('SELECT id, code, name, paid, tracks_balance, status FROM leave_types WHERE company_id=?', [c]);
      const devices = await q('SELECT id, code, name, vendor, connection_method, serial_number, model_name, tz_offset, site_id, created_at FROM devices WHERE company_id=?', [c]);
      const policies = await q('SELECT id, title, category, version, effective_date, mandatory, status FROM company_policies WHERE company_id=?', [c]).catch(() => []);
      const payload = {
        schema: 'inattend.company.export.v1',
        exportedAt: new Date().toISOString(),
        exportedBy: req.user.username,
        company: company[0] || { id: c },
        data: { sites, orgMasters, employees, shifts, leaveTypes, devices, policies },
      };
      const str = JSON.stringify(payload, null, 2);
      const hash = createHash('sha256').update(str).digest('hex');
      const now = new Date().toISOString();
      const existing = await q('SELECT company_id FROM backup_schedules WHERE company_id=?', [c]);
      if (existing.length) {
        await q('UPDATE backup_schedules SET last_run_at=?, last_checksum=?, updated_by=?, updated_at=? WHERE company_id=?', [now, hash, req.user.id, now, c]);
      } else {
        await q("INSERT INTO backup_schedules(company_id,enabled,cadence,retention_days,last_run_at,last_checksum,updated_by,updated_at) VALUES(?,0,'daily',30,?,?,?,?)", [c, now, hash, req.user.id, now]);
      }
      await audit(q, req.user, 'system.json_export_downloaded', `sha256:${hash.slice(0, 16)}`);
      return { jsonStr: str, sha256: hash };
    });
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'application/json; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="inattend-company-export-${stamp}.json"`);
    res.set('X-Backup-SHA256', sha256);
    res.send(jsonStr);
  }));
}
