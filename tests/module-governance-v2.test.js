import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { runScheduledMaintenanceTick } from '../server/scheduler.js';
import { computeSlaDigestSnapshot, evaluateCompanyAlertChecks } from '../server/analytics-alerts.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Enterprise Module Governance v2: Profiles, Entitlements, 4 Hard Gates, Optimistic Lock, Idempotency & Audit', async t => {
  const db = await openDatabase({ sqlitePath: ':memory:' });
  const app = createApp(db, { setupKey: '0123456789abcdef0123456789abcdef' });
  const server = app.listen(0);
  t.after(() => new Promise(r => server.close(() => db.close().then(r))));
  const base = `http://127.0.0.1:${server.address().port}`;

  const req = (path, method = 'GET', body, auth = '', extraHeaders = {}) =>
    fetch(base + path, {
      method,
      headers: {
        origin,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
        ...extraHeaders,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  const json = async p => {
    const r = await p;
    assert.ok(r.ok, `${r.url} -> ${r.status}: ${await r.clone().text()}`);
    if (r.status === 204) return null;
    return r.json();
  };

  // 1. Setup tenant & admin + employee
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'inAttend Governance Corp',
    username: 'sys.admin',
    displayName: 'Meera Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'sys.admin', password: 'StrongPassword#1' }));
  const bootstrap0 = await json(req('/api/session/bootstrap', 'GET', undefined, admin));
  const tenantId = bootstrap0.company.id;
  assert.equal(bootstrap0.features.modules.assets, false, 'MOD_ASSETS must default to OFF/unentitled for new tenants');

  const sites = await json(req('/api/org/sites', 'GET', undefined, admin));
  const siteId = sites[0].id;
  const empRes = await json(req('/api/employees', 'POST', {
    employeeNumber: 'EMP-1001',
    displayName: 'Asha Employee',
    email: 'asha@inattend.test',
    siteId,
  }, admin));
  await json(req('/api/employee-accounts', 'POST', {
    employeeId: empRes.id,
    username: 'asha.emp',
    password: 'StrongPassword#1',
    role: 'employee',
  }, admin));
  const empCookie = cookie(await req('/api/login', 'POST', { username: 'asha.emp', password: 'StrongPassword#1' }));

  // Helper to get fresh rowVersions map
  const getAdminState = () => json(req('/api/admin/modules', 'GET', undefined, admin));

  // 2. Test all 5 Deployment Profiles & Attendance Closing independence
  const applyProfile = async (profileId, reason, extra = {}) => {
    const cur = await getAdminState();
    return req('/api/admin/modules', 'PUT', {
      scope: 'tenant',
      profileId,
      rowVersions: cur.rowVersions,
      reason,
      ...extra,
    }, admin);
  };

  // Profile: attendance_lite -> MOD_PAYROLL=NONE, MOD_PERIOD_CLOSE active
  const rLite = await json(applyProfile('attendance_lite', 'Apply Attendance Lite'));
  assert.equal(rLite.features.payrollMode, 'attendance_only');
  assert.equal(rLite.flags.find(f => f.moduleKey === 'MOD_PERIOD_CLOSE').isEnabled, true);
  assert.equal(rLite.flags.find(f => f.moduleKey === 'MOD_PAYROLL').isEnabled, false);
  assert.equal((await req('/api/payroll/periods/overview', 'GET', undefined, admin)).status, 200);
  assert.equal((await req('/api/payroll/drafts', 'GET', undefined, admin)).status, 200);
  const salaryBlocked = await req('/api/salary/employees', 'GET', undefined, admin);
  assert.equal(salaryBlocked.status, 403);
  assert.equal((await salaryBlocked.json()).code, 'MODULE_DISABLED');

  // Profile: hris_edge -> MOD_PAYROLL=NONE, MOD_DOCUMENTS=OFF, INT_PAYROLL_CONNECTOR=ON, MOD_PERIOD_CLOSE active
  const rHris = await json(applyProfile('hris_edge', 'Apply HRIS Edge'));
  assert.equal(rHris.features.payrollMode, 'external');
  assert.equal(rHris.flags.find(f => f.moduleKey === 'MOD_LEAVE').isEnabled, true);
  assert.equal(rHris.flags.find(f => f.moduleKey === 'MOD_DOCUMENTS').isEnabled, false);
  assert.equal(rHris.flags.find(f => f.moduleKey === 'MOD_PAYROLL').isEnabled, false);
  assert.equal(rHris.flags.find(f => f.moduleKey === 'MOD_PAYROLL').modeCode, 'NONE');
  assert.equal((await req('/api/payroll/drafts', 'GET', undefined, admin)).status, 200);
  assert.equal((await req('/api/payroll-runs', 'GET', undefined, admin)).status, 403);

  // Profile: external_connector -> MOD_PAYROLL=NONE, INT_PAYROLL_CONNECTOR active, MOD_PERIOD_CLOSE active
  const rExt = await json(applyProfile('external_connector', 'Apply External Payroll Connector'));
  assert.equal(rExt.features.payrollMode, 'external');
  assert.equal(rExt.flags.find(f => f.moduleKey === 'INT_PAYROLL_CONNECTOR').isEnabled, true);
  assert.equal(rExt.flags.find(f => f.moduleKey === 'MOD_PERIOD_CLOSE').isEnabled, true);
  assert.equal((await req('/api/payroll/export-templates', 'GET', undefined, admin)).status, 200);
  assert.equal((await req('/api/payroll/periods/overview', 'GET', undefined, admin)).status, 200);
  assert.equal((await req('/api/payroll/statutory/summary', 'GET', undefined, admin)).status, 403);

  // Profile: core_payroll -> MOD_PAYROLL=BASIC_NON_STAT (requires cutover effectiveFrom when re-enabling MOD_PAYROLL)
  const rCoreMissingCutover = await applyProfile('core_payroll', 'Enable Core Payroll without cutover');
  assert.equal(rCoreMissingCutover.status, 400);
  assert.equal((await rCoreMissingCutover.json()).code, 'CUTOVER_DATE_REQUIRED');

  const rCore = await json(applyProfile('core_payroll', 'Apply Core Payroll with cutover', { effectiveFrom: '2026-04-01' }));
  assert.equal(rCore.features.payrollMode, 'basic');
  assert.equal(rCore.flags.find(f => f.moduleKey === 'MOD_PAYROLL').modeCode, 'BASIC_NON_STAT');
  assert.equal((await req('/api/salary/employees', 'GET', undefined, admin)).status, 200);

  // Profile: full_enterprise -> MOD_PAYROLL=FULL_STATUTORY, and MOD_ASSETS must NOT be auto-enabled!
  const rFull = await json(applyProfile('full_enterprise', 'Apply Full Enterprise Payroll'));
  assert.equal(rFull.features.payrollMode, 'full');
  const assetsInFull = rFull.flags.find(f => f.moduleKey === 'MOD_ASSETS');
  assert.equal(assetsInFull.isEntitled, false);
  assert.equal(assetsInFull.isEnabled, false, 'full_enterprise must NEVER auto-enable MOD_ASSETS');
  assert.equal((await req('/api/payroll/statutory/summary?period=2026-04', 'GET', undefined, admin)).status, 200);

  // 3. Entitlement Gate: MOD_ASSETS blocked until licensed
  let cur = await getAdminState();
  const unentitledTry = await req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_ASSETS: { enabled: true } },
    reason: 'Try enabling unentitled asset module',
  }, admin);
  assert.equal(unentitledTry.status, 403);
  const unentitledBody = await unentitledTry.json();
  assert.equal(unentitledBody.code, 'MODULE_NOT_ENTITLED');
  assert.equal(unentitledBody.module, 'MOD_ASSETS');
  assert.equal((await req('/api/assets', 'GET', undefined, admin)).status, 403);

  await json(req(`/api/platform/tenants/${tenantId}/entitlements`, 'PUT', {
    entitlements: { MOD_ASSETS: true },
    reason: 'Customer purchased Assets add-on',
  }, admin));
  cur = await getAdminState();
  await json(req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_ASSETS: { enabled: true } },
    reason: 'Activate licensed Assets add-on',
  }, admin));
  assert.equal((await req('/api/assets', 'GET', undefined, admin)).status, 200);

  // 4. Optimistic locking (409 VERSION_CONFLICT) & Idempotency-Key safe replay
  const staleVersions = { ...cur.rowVersions };
  const idemKey = `save-idem-${randomUUID()}`;
  cur = await getAdminState();
  const firstIdem = await json(req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_OVERTIME: { enabled: false } },
    reason: 'Disable Overtime via idempotent request',
  }, admin, { 'Idempotency-Key': idemKey }));
  assert.equal(firstIdem.ok, true);

  const auditCountAfterFirst = Number((await db.query('SELECT COUNT(*) AS n FROM module_flag_audit WHERE tenant_id=?', [tenantId]))[0].n);
  const replayIdem = await json(req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_OVERTIME: { enabled: false } },
    reason: 'Disable Overtime via idempotent request',
  }, admin, { 'Idempotency-Key': idemKey }));
  assert.deepEqual(replayIdem.rowVersions, firstIdem.rowVersions);
  const auditCountAfterReplay = Number((await db.query('SELECT COUNT(*) AS n FROM module_flag_audit WHERE tenant_id=?', [tenantId]))[0].n);
  assert.equal(auditCountAfterReplay, auditCountAfterFirst, 'Replaying Idempotency-Key must not create duplicate audit rows');

  // Stale rowVersions without idempotency key returns 409 VERSION_CONFLICT
  const conflictRes = await req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: staleVersions,
    changes: { MOD_ASSETS: { enabled: false } },
    reason: 'Stale write should be rejected',
  }, admin);
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).code, 'VERSION_CONFLICT');

  // 5. Route enforcement for MOD_OVERTIME, MOD_ON_DUTY, MOD_PERIOD_CLOSE, MOD_PAYROLL
  // MOD_OVERTIME is currently disabled
  for (const path of ['/api/overtime/approvals', '/api/self/overtime']) {
    const r = await req(path, 'GET', undefined, path.includes('/self/') ? empCookie : admin);
    assert.equal(r.status, 403, `${path} should be blocked when MOD_OVERTIME is OFF`);
    assert.equal((await r.json()).code, 'MODULE_DISABLED');
  }

  // Disable MOD_ON_DUTY and MOD_PERIOD_CLOSE + MOD_PAYROLL together
  cur = await getAdminState();
  await json(req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: {
      MOD_ON_DUTY: { enabled: false },
      MOD_PERIOD_CLOSE: { enabled: false },
      MOD_PAYROLL: { enabled: false, modeCode: 'NONE' },
    },
    reason: 'Verify strict route gating across On-Duty, Period Close, and Payroll',
  }, admin));

  for (const [path, c] of [
    ['/api/self/work-modes', empCookie],
    ['/api/team/work-modes', admin],
    ['/api/payroll/drafts', admin],
    ['/api/payroll/periods/overview', admin],
    ['/api/salary/employees', admin],
    ['/api/payroll-runs', admin],
    ['/api/payroll/statutory/summary?period=2026-04', admin],
  ]) {
    const r = await req(path, 'GET', undefined, c);
    assert.equal(r.status, 403, `${path} should return 403 when disabled`);
    assert.equal((await r.json()).code, 'MODULE_DISABLED');
  }

  // 6. Pre-disable blocker & Cutover date on MOD_LEAVE + Cron Scheduler & Alerts/Notifications gating
  // Enable MOD_LEAVE first and create a pending leave request + accrual rule + alert rule
  cur = await getAdminState();
  assert.equal(cur.flags.find(f => f.moduleKey === 'MOD_LEAVE').isEnabled, true);
  await json(req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0] }, admin));
  const mgrRes = await json(req('/api/employees', 'POST', {
    employeeNumber: 'EMP-1002',
    displayName: 'Rohan Manager',
    email: 'rohan@inattend.test',
    siteId,
  }, admin));
  await db.query(
    'INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',
    [empRes.id, tenantId, mgrRes.id]
  );

  let leaveTypes = await json(req('/api/leave/types', 'GET', undefined, admin));
  if (!leaveTypes.length) {
    await json(req('/api/leave/types', 'POST', {
      code: 'CL',
      name: 'Casual Leave',
      paid: true,
      tracksBalance: true,
      annualEntitlement: 12,
    }, admin));
    leaveTypes = await json(req('/api/leave/types', 'GET', undefined, admin));
  }
  const leaveTypeId = leaveTypes[0].id;
  await json(req('/api/leave/balances/credit', 'POST', {
    employeeId: empRes.id,
    leaveTypeId,
    days: 10,
    reason: 'Initial seed balance',
  }, admin));
  const pendingLeave = await json(req('/api/self/leave', 'POST', {
    leaveTypeId,
    from: '2026-05-11',
    to: '2026-05-12',
    reason: 'Family travel',
  }, empCookie));

  // Notification summary includes pending leave when MOD_LEAVE=ON
  const notifOn = await json(req('/api/notifications/summary', 'GET', undefined, admin));
  assert.ok(notifOn.badges.hrLeave >= 1, 'Pending leave should contribute to notification summary when MOD_LEAVE is ON');

  // Trying to disable MOD_LEAVE while leave request is Pending returns 409 MODULE_DISABLE_BLOCKED
  cur = await getAdminState();
  const blockedLeaveDisable = await req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_LEAVE: { enabled: false } },
    reason: 'Should fail due to pending leave request',
  }, admin);
  assert.equal(blockedLeaveDisable.status, 409);
  assert.equal((await blockedLeaveDisable.json()).code, 'MODULE_DISABLE_BLOCKED');

  // Reject pending leave request, then disable MOD_LEAVE + MOD_ALERTS_DIGEST cleanly
  await json(req(`/api/leave/requests/${pendingLeave.id}/decision`, 'POST', {
    decision: 'Rejected',
    reason: 'Clearing queue before disabling Leave module',
  }, admin));

  // Configure an enabled accrual rule via API so scheduler runs only when MOD_LEAVE is active
  await json(req(`/api/leave/accrual-rules/${leaveTypeId}`, 'PUT', {
    cadence: 'monthly',
    creditDays: 1.5,
    maxBalance: 24,
    carryForwardCap: 10,
    lapseExcess: true,
    enabled: true,
  }, admin));

  cur = await getAdminState();
  await json(req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_LEAVE: { enabled: false }, MOD_ALERTS_DIGEST: { enabled: false } },
    reason: 'Disable Leave & Alerts to verify scheduler and digest gates',
  }, admin));

  // Cron scheduler must skip leave_accrual & leave_expiry_lapse when MOD_LEAVE is OFF
  const tickOff = await runScheduledMaintenanceTick(db, { now: new Date('2026-06-01T02:00:00.000Z') });
  assert.equal(tickOff.accrualsExecuted, 0);
  const leaveSchedRunsOff = await db.query(
    "SELECT COUNT(*) AS n FROM scheduler_runs WHERE company_id=? AND job_name IN ('leave_accrual','leave_expiry_lapse')",
    [tenantId]
  );
  assert.equal(Number(leaveSchedRunsOff[0].n), 0, 'Scheduler must not record leave_accrual or leave_expiry_lapse when MOD_LEAVE is OFF');

  // Alert evaluator skips when MOD_ALERTS_DIGEST is OFF
  const alertSkip = await evaluateCompanyAlertChecks(db, tenantId);
  assert.equal(alertSkip.skippedReason, 'MODULE_DISABLED');
  assert.equal(alertSkip.evaluated, 0);

  // Notifications summary & bootstrap reflect disabled modules
  const [notifOff, bootstrapOff] = await Promise.all([
    json(req('/api/notifications/summary', 'GET', undefined, admin)),
    json(req('/api/session/bootstrap', 'GET', undefined, admin)),
  ]);
  assert.equal(notifOff.badges.hrLeave, 0);
  assert.equal(notifOff.notices.some(n => n.id === 'adm'), false);
  assert.equal(bootstrapOff.features.modules.leave, false);
  assert.equal(bootstrapOff.features.modules.overtime, false);
  assert.equal(bootstrapOff.features.modules.on_duty, false);
  assert.equal(bootstrapOff.features.modules.period_close, false);

  // Re-enabling MOD_LEAVE requires cutover effectiveFrom (400 CUTOVER_DATE_REQUIRED), succeeds with effectiveFrom
  cur = await getAdminState();
  const reenableNoDate = await req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_LEAVE: { enabled: true }, MOD_ALERTS_DIGEST: { enabled: true } },
    reason: 'Missing cutover date on Leave re-enable',
  }, admin);
  assert.equal(reenableNoDate.status, 400);
  assert.equal((await reenableNoDate.json()).code, 'CUTOVER_DATE_REQUIRED');

  await json(req('/api/admin/modules', 'PUT', {
    scope: 'tenant',
    rowVersions: cur.rowVersions,
    changes: { MOD_LEAVE: { enabled: true }, MOD_ALERTS_DIGEST: { enabled: true } },
    effectiveFrom: '2026-06-01',
    reason: 'Re-enable Leave & Alerts with cutover date',
  }, admin));

  // Now scheduler executes leave_accrual and leave_expiry_lapse!
  const tickOn = await runScheduledMaintenanceTick(db, { now: new Date('2026-06-01T02:00:00.000Z') });
  assert.equal(tickOn.accrualsExecuted, 1);
  const leaveSchedRunsOn = await db.query(
    "SELECT job_name FROM scheduler_runs WHERE company_id=? AND job_name IN ('leave_accrual','leave_expiry_lapse')",
    [tenantId]
  );
  assert.equal(leaveSchedRunsOn.length, 2);

  // SLA digest snapshot zeroes out disabled MOD_PAYROLL / MOD_EXPENSES_LOANS buckets when disabled
  const slaSnap = await computeSlaDigestSnapshot(db, tenantId, 48);
  assert.equal(slaSnap.buckets.expenses.pending, 0);
  assert.equal(slaSnap.buckets.compensation.pending, 0);

  // 7. Immutable audit trail check
  const audits = await db.query(
    'SELECT actor_person_id, actor_role, ip_address, before_json, after_json, reason FROM module_flag_audit WHERE tenant_id=? ORDER BY created_at DESC',
    [tenantId]
  );
  assert.ok(audits.length >= 6, 'Expected multiple immutable module_flag_audit entries');
  for (const row of audits) {
    assert.ok(row.actor_person_id, 'actor_person_id must be recorded');
    assert.ok(row.actor_role, 'actor_role must be recorded');
    assert.ok(row.ip_address !== null && row.ip_address !== undefined, 'ip_address must be recorded');
    assert.ok(JSON.parse(row.before_json), 'before_json must be valid JSON');
    assert.ok(JSON.parse(row.after_json), 'after_json must be valid JSON');
    assert.ok(row.reason && row.reason.length > 0, 'reason must be recorded');
  }
});
