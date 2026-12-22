import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Points 1, 2, 3: Bulk CSV Imports, Password Reset, Backups, Auto-Shift/OT Caps, Contractors, Offline Kiosk Sync, Leave Accruals, Indian Statutory & Payroll Variance', async t => {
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

  // Bootstrap company & admin
  let r = await req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Indozuki Manufacturing Pvt Ltd',
    username: 'sysadmin',
    displayName: 'System Admin',
    password: 'StrongPassword!123',
  });
  assert.equal(r.status, 201);

  r = await req('/api/login', 'POST', { username: 'sysadmin', password: 'StrongPassword!123' });
  assert.equal(r.status, 200);
  const adminCookie = cookie(r);

  // Enable full payroll mode so payroll runs & statutory routes operate
  r = await req('/api/org/features', 'PUT', { leave: true, payrollMode: 'full', setupMode: 'advanced', reason: 'Enable full payroll for test' }, adminCookie);
  assert.ok(r.status === 200 || r.status === 204);

  // Fetch default site
  r = await req('/api/org/sites', 'GET', undefined, adminCookie);
  const sites = await r.json();
  assert.ok(sites.length >= 1);
  const site = sites[0];

  // ── POINT 1A: Bulk CSV Imports (employees, leave_balances, device_mappings, rosters, salaries) ──
  r = await req('/api/imports/templates/employees.csv', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const empTpl = await r.text();
  assert.match(empTpl, /employee_number/);

  const empCsv = [
    'employee_number,first_name,last_name,email,phone,site_code,department,designation,hire_date,work_mode',
    `EMP-101,Aarav,Patel,aarav@indozuki.test,9876543210,${site.code},Production,Plant Engineer,2020-01-15,onsite`,
    `EMP-102,Meera,Nair,meera@indozuki.test,9876543211,${site.code},Quality,QA Lead,2024-06-01,hybrid`,
    `EMP-BAD,,NoLast,bad-email,,${site.code},Ops,Staff,invalid-date,onsite`,
  ].join('\n');

  r = await req('/api/imports/employees/preview', 'POST', { csvText: empCsv }, adminCookie);
  assert.equal(r.status, 200);
  const empPrev = await r.json();
  assert.equal(empPrev.totalRows, 3);
  assert.equal(empPrev.validCount, 2);
  assert.equal(empPrev.errorCount, 1);

  r = await req('/api/imports/employees/apply', 'POST', { csv: empCsv, skipErrors: true }, adminCookie);
  assert.equal(r.status, 201);
  const empApply = await r.json();
  assert.equal(empApply.imported, 2);
  assert.equal(empApply.skipped, 1);

  // Create employee login for Aarav (to test RBAC 403 & password reset)
  r = await req('/api/employees', 'GET', undefined, adminCookie);
  const emps = await r.json();
  const aarav = emps.find(e => e.employee_number === 'EMP-101');
  const meera = emps.find(e => e.employee_number === 'EMP-102');
  assert.ok(aarav && meera);

  r = await req('/api/employee-accounts', 'POST', {
    employeeId: aarav.id,
    username: 'aarav.patel',
    password: 'StrongPassword!123',
    role: 'employee',
  }, adminCookie);
  assert.equal(r.status, 201);

  r = await req('/api/login', 'POST', { username: 'aarav.patel', password: 'StrongPassword!123' });
  assert.equal(r.status, 200);
  const staffCookie = cookie(r);

  // Regular employee must be rejected from admin bulk import & backup routes
  r = await req('/api/imports/employees/preview', 'POST', { csv: empCsv }, staffCookie);
  assert.equal(r.status, 403);
  r = await req('/api/system/maintenance/export-json', 'GET', undefined, staffCookie);
  assert.equal(r.status, 403);

  // Leave type + bulk leave balance import
  r = await req('/api/leave/types', 'POST', {
    code: 'EL', name: 'Earned Leave', paid: true, tracksBalance: true,
    annualEntitlement: 18, accrual: 'monthly', carryForwardMax: 15,
  }, adminCookie);
  assert.equal(r.status, 201);
  const elType = await r.json();

  const balCsv = [
    'employee_number,leave_type_code,days,effective_date,reason',
    'EMP-101,EL,20,2026-01-01,Opening balance',
    'EMP-102,EL,10,2026-01-01,Opening balance',
  ].join('\n');
  r = await req('/api/imports/leave_balances/apply', 'POST', { csv: balCsv, skipErrors: false }, adminCookie);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).imported, 2);

  // Bulk salary import
  const salCsv = [
    'employee_number,annual_ctc,effective_from,tax_regime,pf_enabled,esi_enabled,pt_enabled,bank_name,bank_ifsc,pan_number,uan_number',
    'EMP-101,960000,2026-01-01,new,true,false,true,HDFC Bank,HDFC0001234,ABCDE1234F,100123456789',
    'EMP-102,240000,2026-01-01,new,true,true,true,ICICI Bank,ICIC0004321,FGHIJ5678K,100987654321',
  ].join('\n');
  r = await req('/api/imports/salaries/apply', 'POST', { csv: salCsv, skipErrors: false }, adminCookie);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).imported, 2);

  // Shift master + bulk roster import
  r = await req('/api/shifts/masters', 'POST', {
    code: 'GEN', name: 'General Shift', startTime: '09:00', endTime: '18:00',
    breakMinutes: 60, graceMinutes: 15, halfDayMinutes: 240, minPresentMinutes: 480,
    overnight: false, captureBeforeMinutes: 120, captureAfterMinutes: 180, minRestHours: 10,
  }, adminCookie);
  assert.equal(r.status, 201);
  const genShift = await r.json();

  const rosterCsv = [
    'employee_number,shift_date,shift_code',
    'EMP-101,2026-07-01,GEN',
  ].join('\n');
  r = await req('/api/imports/rosters/apply', 'POST', { csv: rosterCsv, skipErrors: false }, adminCookie);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).imported, 1);

  // Device + bulk biometric mapping import
  r = await req('/api/devices', 'POST', { code: 'ESSL-01', name: 'Main Gate', siteId: site.id, vendor: 'eSSL' }, adminCookie);
  assert.equal(r.status, 201);
  const devMapCsv = [
    'device_code,device_employee_code,employee_number',
    'ESSL-01,1001,EMP-101',
  ].join('\n');
  r = await req('/api/imports/device_mappings/apply', 'POST', { csv: devMapCsv, skipErrors: false }, adminCookie);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).imported, 1);

  // ── POINT 1B: Self-Service Password Reset Token + Session Revocation ──
  r = await req('/api/forgot-password', 'POST', { identifier: 'aarav.patel', note: 'Forgot after laptop swap' });
  assert.equal(r.status, 200);
  const tokenRows = await db.query('SELECT * FROM password_reset_tokens');
  assert.equal(tokenRows.length, 1);
  // Insert a known raw token hash to verify /api/reset-password completion & session revocation
  const rawToken = 'reset-test-token-' + 'a'.repeat(32);
  const tokHash = createHash('sha256').update(rawToken).digest('hex');
  await db.query(
    'INSERT INTO password_reset_tokens(id,user_id,company_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',
    ['tok-test-1', tokenRows[0].user_id, tokenRows[0].company_id, tokHash, new Date(Date.now() + 1800_000).toISOString(), new Date().toISOString()]
  );

  // Invalid token rejected
  r = await req('/api/reset-password', 'POST', { token: 'invalid-token-00000000000000', newPassword: 'NewStrongPassword!456' });
  assert.equal(r.status, 400);

  // Valid token updates password and revokes prior sessions
  r = await req('/api/reset-password', 'POST', { token: rawToken, newPassword: 'NewStrongPassword!456' });
  assert.equal(r.status, 200);

  // Replay of same single-use token fails
  r = await req('/api/reset-password', 'POST', { token: rawToken, newPassword: 'AnotherPassword!789' });
  assert.equal(r.status, 400);

  // Old session cookie is now revoked
  r = await req('/api/me', 'GET', undefined, staffCookie);
  assert.equal(r.status, 401);

  // New password logs in cleanly
  r = await req('/api/login', 'POST', { username: 'aarav.patel', password: 'NewStrongPassword!456' });
  assert.equal(r.status, 200);
  const newStaffCookie = cookie(r);

  // ── POINT 1C: Backup Schedule, Restore Verification & Sanitized Company JSON Export ──
  r = await req('/api/system/maintenance/backup-schedule', 'PUT', {
    enabled: true, cadence: 'daily', retentionDays: 45, notifyEmail: 'it@indozuki.test',
  }, adminCookie);
  assert.equal(r.status, 200);
  const sched = await r.json();
  assert.equal(sched.cadence, 'daily');
  assert.equal(sched.retentionDays, 45);

  r = await req('/api/system/maintenance/verify-restore', 'POST', {}, adminCookie);
  assert.equal(r.status, 200);
  const ver = await r.json();
  assert.equal(ver.ok, true);
  assert.match(ver.checksum, /^[a-f0-9]{64}$/);

  r = await req('/api/system/health', 'GET', undefined, adminCookie);
  const health = await r.json();
  assert.equal(health.backup.configured, true);
  assert.equal(health.backup.cadence, 'daily');
  assert.ok(health.backup.lastVerifiedRestore);

  r = await req('/api/system/maintenance/export-json', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('x-backup-sha256') || '', /^[a-f0-9]{64}$/);
  const jsonArchive = await r.text();
  assert.ok(jsonArchive.includes('EMP-101'));
  assert.ok(!jsonArchive.includes('password_hash'), 'JSON export must never leak password_hash');
  assert.ok(!jsonArchive.includes('totp_secret'), 'JSON export must never leak totp_secret');

  // ── POINT 2A: Auto-Shift Detection & Overtime Policy Caps ──
  r = await req(`/api/shift-masters/${genShift.id}/auto-detect`, 'PATCH', {
    autoDetectEnabled: true, autoDetectWindowMinutes: 120,
  }, adminCookie);
  assert.equal(r.status, 200);

  // Insert an unrostered IN punch for Meera at 09:10 IST (03:40 UTC) on 2026-07-02
  await db.query(
    'INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',
    ['punch-auto-1', tokenRows[0].company_id, meera.id, '2026-07-02T03:40:00.000Z', 'IN', 'kiosk', new Date().toISOString()]
  );

  r = await req('/api/shifts/auto-detect/preview', 'POST', { from: '2026-07-02', to: '2026-07-02' }, adminCookie);
  assert.equal(r.status, 200);
  const adPrev = await r.json();
  assert.equal(adPrev.matches.length, 1);
  assert.equal(adPrev.matches[0].matchedShiftCode, 'GEN');

  r = await req('/api/shifts/auto-detect/apply', 'POST', { from: '2026-07-02', to: '2026-07-02' }, adminCookie);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).assigned, 1);

  // Overtime Policy daily cap enforcement
  r = await req('/api/overtime/policy', 'PUT', {
    dailyCapMinutes: 120, monthlyCapMinutes: 300, requirePreApproval: true, defaultMultiplier: 2,
  }, adminCookie);
  assert.equal(r.status, 200);

  // Exceeding 120m daily cap must fail with 400
  r = await req('/api/overtime/approvals', 'POST', {
    employeeId: aarav.id, workDate: '2026-07-05', recordedOtMinutes: 180, multiplier: 2, reason: 'Urgent line maintenance',
  }, adminCookie);
  assert.equal(r.status, 400);

  // Within cap succeeds
  r = await req('/api/overtime/approvals', 'POST', {
    employeeId: aarav.id, workDate: '2026-07-05', otMinutes: 120, multiplier: 2, reason: 'Scheduled line maintenance',
  }, adminCookie);
  assert.equal(r.status, 201);

  r = await req('/api/overtime/approvals', 'POST', {
    employeeId: aarav.id, workDate: '2026-07-06', otMinutes: 120, reason: 'Demo second shift',
  }, adminCookie);
  assert.equal(r.status, 201);
  r = await req('/api/overtime/approvals', 'POST', {
    employeeId: aarav.id, workDate: '2026-07-07', otMinutes: 61, reason: 'Demo monthly limit',
  }, adminCookie);
  assert.equal(r.status, 400);
  r = await req('/api/overtime/approvals', 'POST', {
    employeeId: aarav.id, workDate: '2026-07-07', otMinutes: 60, reason: 'Demo monthly boundary',
  }, adminCookie);
  assert.equal(r.status, 201);

  // ── POINT 2B: Contract / Vendor Workforce & Muster Roll + Safe CSV ──
  r = await req('/api/contractors/vendors', 'POST', {
    code: 'VEND-01', name: 'Apex Industrial Labour', licenseNumber: 'CLRA/KA/2026/001', siteId: site.id,
  }, adminCookie);
  assert.equal(r.status, 201);
  const vendor = await r.json();

  r = await req('/api/contractors/workers', 'POST', {
    vendorId: vendor.id, gatePassNumber: 'GP-9001', displayName: '=HYPERLINK("evil")',
    skillCategory: 'Skilled', dailyRate: 850, siteId: site.id, validUntil: '2027-12-31',
  }, adminCookie);
  assert.equal(r.status, 201);
  const worker = await r.json();

  r = await req('/api/contractors/muster', 'POST', {
    workerId: worker.id, workDate: '2026-07-06', inTime: '08:00', outTime: '17:00', status: 'Present',
  }, adminCookie);
  assert.equal(r.status, 201);

  r = await req('/api/contractors/muster.csv?from=2026-07-06&to=2026-07-06', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const musterCsv = await r.text();
  assert.ok(musterCsv.includes("'=HYPERLINK"), 'CSV export must neutralize formula injection');
  assert.ok(musterCsv.includes('850'));

  // ── POINT 2C: Offline Kiosk Batch Sync + Idempotency ──
  // Set kiosk PIN for Aarav via self-service
  r = await req('/api/self/kiosk-pin', 'POST', { pin: '2468' }, newStaffCookie);
  assert.equal(r.status, 200);

  const syncPayload = {
    punches: [
      { clientEventId: 'offline-p1', siteId: site.id, employeeNumber: 'EMP-101', pin: '2468', direction: 'IN', occurredAt: '2026-07-07T03:35:00.000Z' },
      { clientEventId: 'offline-bad', siteId: site.id, employeeNumber: 'EMP-101', pin: '9999', direction: 'IN', occurredAt: '2026-07-07T03:36:00.000Z' },
    ],
  };
  r = await req('/api/kiosk/punch/sync', 'POST', syncPayload, adminCookie);
  assert.equal(r.status, 200);
  const syncRes1 = await r.json();
  assert.equal(syncRes1.syncedCount, 1);
  assert.equal(syncRes1.rejectedCount, 1);

  // Re-submitting same clientEventId must deduplicate without double insert
  r = await req('/api/kiosk/punch/sync', 'POST', { punches: [syncPayload.punches[0]] }, adminCookie);
  assert.equal(r.status, 200);
  const syncRes2 = await r.json();
  assert.equal(syncRes2.duplicateCount, 1);

  // ── POINT 3A: Automated Leave Accrual & Year-End Rollover ──
  r = await req(`/api/leave/accrual-rules/${elType.id}`, 'PUT', {
    cadence: 'monthly', creditDays: 1.5, maxBalance: 30, carryForwardCap: 15, lapseExcess: true, enabled: true,
  }, adminCookie);
  assert.equal(r.status, 200);

  r = await req('/api/leave/accrual-rules/preview', 'POST', {
    leaveTypeId: elType.id, runKind: 'accrual', periodKey: '2026-07',
  }, adminCookie);
  assert.equal(r.status, 200);
  const accPrev = await r.json();
  assert.equal(accPrev.totalCredit, 3); // 1.5 x 2 active employees

  r = await req('/api/leave/accrual-rules/run', 'POST', {
    leaveTypeId: elType.id, runKind: 'accrual', periodKey: '2026-07',
  }, adminCookie);
  assert.equal(r.status, 201);

  // Replay of same accrual period must return 409
  r = await req('/api/leave/accrual-rules/run', 'POST', {
    leaveTypeId: elType.id, runKind: 'accrual', periodKey: '2026-07',
  }, adminCookie);
  assert.equal(r.status, 409);

  // Year-end rollover lapses Aarav's excess above 15d cap (20 + 1.5 = 21.5 -> lapses 6.5)
  r = await req('/api/leave/accrual-rules/run', 'POST', {
    leaveTypeId: elType.id, runKind: 'year_end_rollover', periodKey: '2026',
  }, adminCookie);
  assert.equal(r.status, 201);
  const rollover = await r.json();
  assert.equal(rollover.totalLapse, 6.5);

  // ── POINT 3B & 3C: LWF, Form 24Q, Gratuity, Statutory Bonus & Payroll Variance Audit ──
  // Generate two payroll runs (2026-06 and 2026-07) to test variance & Form 24Q
  r = await req('/api/payroll-runs', 'POST', { period: '2026-06' }, adminCookie);
  assert.equal(r.status, 201);
  const runJune = await r.json();

  r = await req('/api/payroll-runs', 'POST', { period: '2026-07' }, adminCookie);
  assert.equal(r.status, 201);
  const runJuly = await r.json();

  // Variance Audit
  r = await req(`/api/payroll-runs/${runJuly.id}/variance`, 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const variance = await r.json();
  assert.equal(variance.currentRun.period, '2026-07');
  assert.equal(variance.previousRun.period, '2026-06');
  assert.equal(variance.summary.currHeadcount, 2);

  r = await req(`/api/payroll-runs/${runJuly.id}/variance.csv`, 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /EMP-101/);

  // LWF config & report + CSV
  r = await req('/api/payroll/statutory/lwf-config', 'PUT', {
    stateCode: 'MH', employeeContribution: 25, employerContribution: 75, frequency: 'half_yearly', bonusPct: 8.33, bonusWageCeiling: 21000,
  }, adminCookie);
  assert.equal(r.status, 200);

  r = await req('/api/payroll/statutory/lwf', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const lwf = await r.json();
  assert.equal(lwf.config.stateCode, 'MH');
  assert.equal(lwf.totals.grandTotal, 200); // (25+75) * 2

  r = await req('/api/payroll/statutory/lwf.csv', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /EMP-101/);

  // Form 24Q Q1 (Apr-Jun covers 2026-06)
  r = await req('/api/payroll/statutory/form24q?fy=2026-27&quarter=Q1', 'GET', undefined, adminCookie);
  assert.equal((await r.json()).totals.deductees, 0);
  r = await req(`/api/payroll-runs/${runJune.id}/status`, 'POST',
    {status:'Approved', overrideReason:'Synthetic quarterly export regression test'}, adminCookie);
  assert.equal(r.status,204);
  r = await req('/api/payroll/statutory/form24q?fy=2026-27&quarter=Q1', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const q1 = await r.json();
  assert.equal(q1.totals.deductees, 0);
  assert.ok(q1.filing.blockers.includes('2026-06 has held or unpublished payroll.'));
  assert.deepEqual(q1.filing.monthly.map(row=>row.tds),[0,0,0]);
  const preview24 = await (await req('/api/payroll/statutory/form24q?fy=2026-2027&quarter=Q1&preview=1', 'GET', undefined, adminCookie)).json();
  assert.equal(preview24.totals.deductees, 2);
  assert.equal(preview24.totals.missingPanCount, preview24.rows.filter(r=>r.panNumber==='MISSING').length);
  assert.equal(preview24.yearTotals.grossPaid, 0);
  assert.equal(preview24.financialYear,'2026-27');
  assert.deepEqual(preview24.reconciliation[3].missingPeriods,['2027-01','2027-02','2027-03']);
  for(const query of ['fy=2026-28','quarter=Q5','fy=bad','quarter=']) {
    assert.equal((await req('/api/payroll/statutory/form24q.csv?'+query,'GET',undefined,adminCookie)).status,400);
  }

  // Gratuity Provision (Aarav hired 2020-01-15 has >= 5 years tenure -> eligible; Meera hired 2024 -> not yet eligible)
  r = await req('/api/payroll/statutory/gratuity', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const grat = await r.json();
  assert.equal(grat.totals.eligibleCount, 1);
  assert.ok(grat.totals.eligibleLiability > 0);

  // Statutory Bonus (Meera 240k/yr = 20k/mo <= 21k ceiling -> eligible; Aarav 960k/yr -> ineligible)
  r = await req('/api/payroll/statutory/bonus?fy=2026-27', 'GET', undefined, adminCookie);
  assert.equal(r.status, 200);
  const bonus = await r.json();
  assert.equal(bonus.totals.eligibleCount, 1);
  assert.ok(bonus.totals.totalBonusPayable > 0);
});
