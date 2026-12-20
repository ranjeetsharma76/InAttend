import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { generateTotp } from '../server/security-governance.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Priority 1 E2E: Modular governance, 3-tier 2FA, full-day attendance regularization, and monthly roster copy', async t => {
  const db = await openDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' });
  const server = app.listen(0);
  t.after(() => new Promise(r => server.close(() => db.close().then(r))));
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (path, method = 'GET', body, auth = '') =>
    fetch(base + path, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  // 1. Bootstrap company & initial admin
  let r = await req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Modular Corp',
    username: 'admin',
    displayName: 'System & HR Admin',
    password: 'StrongPassword!123',
  });
  assert.equal(r.status, 201);
  r = await req('/api/login', 'POST', { username: 'admin', password: 'StrongPassword!123' });
  assert.equal(r.status, 200);
  const adminCookie = cookie(r);

  // Get default site
  r = await req('/api/org/sites', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const sites = await r.json();
  const siteId = sites[0].id;

  // Create Manager + Employee + Accounts + Reporting line
  r = await req('/api/employees', 'POST', {
    employeeNumber: 'EMP-MGR',
    displayName: 'Maya Manager',
    email: 'maya@modular.test',
    hireDate: '2024-01-01',
    siteId,
  }, adminCookie);
  assert.equal(r.status, 201);
  const mgrEmp = await r.json();

  r = await req('/api/employees', 'POST', {
    employeeNumber: 'EMP-001',
    displayName: 'Arjun Field',
    email: 'arjun@modular.test',
    hireDate: '2024-01-01',
    siteId,
  }, adminCookie);
  assert.equal(r.status, 201);
  const emp = await r.json();

  r = await req('/api/employee-accounts', 'POST', {
    employeeId: mgrEmp.id,
    username: 'maya.mgr',
    password: 'ManagerPassword!123',
    role: 'manager',
  }, adminCookie);
  assert.equal(r.status, 201);

  r = await req('/api/employee-accounts', 'POST', {
    employeeId: emp.id,
    username: 'arjun.field',
    password: 'EmployeePassword!123',
    role: 'employee',
  }, adminCookie);
  assert.equal(r.status, 201);
  const empAcct = await r.json();

  r = await req('/api/reporting-lines', 'PUT', {
    employeeId: emp.id,
    managerEmployeeId: mgrEmp.id,
  }, adminCookie);
  assert.equal(r.status, 204);

  // Login Manager and Employee
  r = await req('/api/login', 'POST', { username: 'maya.mgr', password: 'ManagerPassword!123' });
  assert.equal(r.status, 200);
  const mgrCookie = cookie(r);

  r = await req('/api/login', 'POST', { username: 'arjun.field', password: 'EmployeePassword!123' });
  assert.equal(r.status, 200);
  const empCookie = cookie(r);

  // ── A. Modular Enable/Disable Governance ───────────────────────────────────
  // 1. Core modules cannot be disabled
  r = await req('/api/org/features', 'PUT', {
    modules: { people: false },
    reason: 'Try disabling core people',
  }, adminCookie);
  assert.equal(r.status, 400);

  r = await req('/api/org/features', 'PUT', {
    modules: { attendance: false },
    reason: 'Try disabling core attendance',
  }, adminCookie);
  assert.equal(r.status, 400);

  // 2. Disable optional modules (shifts, devices, analytics, alerts, orgchart, payroll)
  r = await req('/api/org/features', 'PUT', {
    modules: { shifts: false, devices: false, analytics: false, alerts: false, orgchart: false, payroll: false },
    reason: 'Testing modular isolation',
  }, adminCookie);
  assert.equal(r.status, 204);

  // Optional APIs return 403
  assert.equal((await req('/api/shifts/masters', 'GET', undefined, adminCookie)).status, 403);
  assert.equal((await req('/api/devices', 'GET', undefined, adminCookie)).status, 403);
  assert.equal((await req('/api/analytics/workforce', 'GET', undefined, adminCookie)).status, 403);
  assert.equal((await req('/api/alerts/channels', 'GET', undefined, adminCookie)).status, 403);
  assert.equal((await req('/api/org/chart', 'GET', undefined, adminCookie)).status, 403);
  assert.equal((await req('/api/payroll-runs', 'GET', undefined, adminCookie)).status, 403);

  // Core People & Attendance APIs remain 200 OK
  assert.equal((await req('/api/employees', 'GET', undefined, adminCookie)).status, 200);
  assert.equal((await req('/api/punches/paged', 'GET', undefined, adminCookie)).status, 200);

  // Re-enable optional modules
  r = await req('/api/org/features', 'PUT', {
    modules: { shifts: true, devices: true, analytics: true, alerts: true, orgchart: true, payroll: true },
    reason: 'Restore optional modules',
  }, adminCookie);
  assert.equal(r.status, 204);
  assert.equal((await req('/api/shifts/masters', 'GET', undefined, adminCookie)).status, 200);
  assert.equal((await req('/api/org/chart', 'GET', undefined, adminCookie)).status, 200);

  // ── B. 3-Tier 2FA Governance ───────────────────────────────────────────────
  // Default: optional, not enforced
  r = await req('/api/me', 'GET', undefined, empCookie);
  let me = await r.json();
  const empUserId = me.user.id;
  assert.equal(me.user.mfaPolicy, 'inherit');
  assert.equal(me.user.mfaEnforcementRequired, false);

  // Require 2FA specifically for Arjun
  r = await req(`/api/security/users/${empUserId}/mfa-policy`, 'PUT', { policy: 'required' }, adminCookie);
  assert.ok(r.ok, `mfa-policy required -> ${r.status}`);

  r = await req('/api/me', 'GET', undefined, empCookie);
  me = await r.json();
  assert.equal(me.user.mfaPolicy, 'required');
  assert.equal(me.user.mfaRequired, true);
  assert.equal(me.user.mfaEnforcementRequired, true);

  // Arjun enrolls TOTP
  r = await req('/api/self/mfa/setup', 'POST', {}, empCookie);
  assert.equal(r.status, 200);
  const setup = await r.json();
  const totpCode = generateTotp(setup.secret);

  r = await req('/api/self/mfa/enable', 'POST', { code: totpCode }, empCookie);
  assert.equal(r.status, 200);

  // Enforcement gate is now satisfied
  r = await req('/api/me', 'GET', undefined, empCookie);
  me = await r.json();
  assert.equal(me.user.mfaEnabled, true);
  assert.equal(me.user.mfaEnforcementRequired, false);

  // Self-disable is blocked while required by policy (409)
  r = await req('/api/self/mfa/disable', 'POST', {
    currentPassword: 'EmployeePassword!123',
    code: generateTotp(setup.secret),
  }, empCookie);
  assert.equal(r.status, 409);

  // Admin 2FA Recovery Reset clears enrolled TOTP
  r = await req(`/api/security/users/${empUserId}/mfa-reset`, 'POST', {
    reason: 'Lost phone during client travel',
  }, adminCookie);
  assert.ok(r.ok, `mfa-reset -> ${r.status}`);

  r = await req('/api/self/mfa', 'GET', undefined, empCookie);
  let mfaStat = await r.json();
  assert.equal(mfaStat.enabled, false);
  assert.equal(mfaStat.mfaEnforcementRequired, true);

  // Company-wide requireAllMfa + per-user exempt override
  r = await req('/api/security/policy', 'PUT', { requireAdminMfa: true, requireAllMfa: true }, adminCookie);
  assert.ok(r.ok);

  r = await req(`/api/security/users/${empUserId}/mfa-policy`, 'PUT', { policy: 'exempt' }, adminCookie);
  assert.ok(r.ok, `mfa-policy exempt -> ${r.status}`);

  r = await req('/api/self/mfa', 'GET', undefined, empCookie);
  mfaStat = await r.json();
  assert.equal(mfaStat.companyRequiresMfa, true);
  assert.equal(mfaStat.policyRequiresMfa, false);
  assert.equal(mfaStat.mfaEnforcementRequired, false);

  // ── C. Unified Full-Day Attendance Regularization ──────────────────────────
  r = await req('/api/self/regularizations', 'POST', {
    requestMode: 'full_day',
    direction: 'IN',
    occurredAt: '2026-05-11T09:00:00.000Z',
    outOccurredAt: '2026-05-11T18:00:00.000Z',
    category: 'client_visit',
    locationNote: 'Tata Motors Plant, Pune',
    reason: 'Full day on-site client inspection and UAT sign-off',
  }, empCookie);
  assert.equal(r.status, 201);
  const regReq = await r.json();
  assert.ok(regReq.id);

  // Verify stored metadata on employee list
  r = await req('/api/self/regularizations', 'GET', undefined, empCookie);
  assert.equal(r.status, 200);
  const regList = await r.json();
  const savedReg = regList.find(x => x.id === regReq.id);
  assert.equal(savedReg.request_mode, 'full_day');
  assert.equal(savedReg.category, 'client_visit');
  assert.equal(savedReg.location_note, 'Tata Motors Plant, Pune');

  // Manager approves full-day regularization -> creates BOTH IN and OUT punches
  r = await req(`/api/team/regularizations/${regReq.id}/decision`, 'POST', {
    decision: 'Approved',
    reason: 'Confirmed with client project lead',
  }, mgrCookie);
  assert.equal(r.status, 204);

  r = await req('/api/self/punches', 'GET', undefined, empCookie);
  const punches = await r.json();
  const regPunches = punches.filter(p => p.source === 'Regularization');
  assert.equal(regPunches.length, 2);
  assert.deepEqual(regPunches.map(p => p.direction).sort(), ['IN', 'OUT']);

  // ── D. Monthly Team Roster Copy ────────────────────────────────────────────
  r = await req('/api/shifts/masters', 'POST', {
    code: 'GEN',
    name: 'General Day',
    startTime: '09:00',
    endTime: '18:00',
    graceMinutes: 15,
    halfDayMinutes: 240,
    minFullDayMinutes: 480,
    breakMinutes: 60,
    crossesMidnight: false,
    effectiveFrom: '2024-01-01',
    reason: 'Standard day shift',
  }, adminCookie);
  assert.equal(r.status, 201);
  const shift = await r.json();

  // Assign shifts in 2026-07
  r = await req('/api/rosters/from-master', 'POST', {
    employeeId: emp.id,
    shiftMasterId: shift.id,
    dates: ['2026-07-01', '2026-07-02', '2026-07-03'],
    status: 'Published',
  }, adminCookie);
  assert.equal(r.status, 201);

  // Copy 2026-07 -> 2026-08
  r = await req('/api/rosters/copy-month', 'POST', {
    sourceMonth: '2026-07',
    targetMonth: '2026-08',
    employeeIds: [emp.id],
    status: 'Draft',
  }, adminCookie);
  assert.equal(r.status, 200);
  const copyOut = await r.json();
  assert.equal(copyOut.copied, 3);
  assert.equal(copyOut.skipped, 0);
});
