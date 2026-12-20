import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Phase 6: Employee 360°, Bulk Manager Reassignment, External Payroll Export Templates, Admin Password Reset & Session Governance', async t => {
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
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
        ...extraHeaders,
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  const json = async p => {
    const r = await p;
    assert.ok(r.ok, `${r.url} -> ${r.status}: ${await r.clone().text()}`);
    return r.json();
  };

  // 1. Bootstrap company & super admin (holds hr_admin, attendance_admin, system_admin)
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'InAttend Enterprise Ltd',
    username: 'superadmin',
    displayName: 'Priya SuperAdmin',
    password: 'StrongPassword#1',
  }));
  const superAdmin = cookie(await req('/api/login', 'POST', { username: 'superadmin', password: 'StrongPassword#1' }, '', { 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/126.0' }));

  // Enable full payroll mode so compensation tab + templates with CTC work
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Enable full payroll for Phase 6 test' }, superAdmin)).status, 204);

  // Create dedicated HR-only admin to test separation of duties
  const hrOnly = await json(req('/api/admin-users', 'POST', {
    username: 'hronly', displayName: 'Neha HR', password: 'StrongPassword#9', roles: ['hr_admin'],
  }, superAdmin));
  const hrCookie = cookie(await req('/api/login', 'POST', { username: 'hronly', password: 'StrongPassword#9' }));

  const sites = await json(req('/api/org/sites', 'GET', undefined, superAdmin));
  const siteId = sites[0].id;
  const deptId = (await json(req('/api/org/masters', 'POST', { kind: 'department', code: 'ENG', name: 'Engineering' }, superAdmin))).id;
  const ccId = (await json(req('/api/org/masters', 'POST', { kind: 'cost_centre', code: 'CC-100', name: 'Product R&D' }, superAdmin))).id;
  const leaveTypeId = (await json(req('/api/leave/types', 'POST', { code: 'CL', name: 'Casual Leave', paid: true, tracksBalance: true }, superAdmin))).id;

  const mgrA = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'M001', displayName: 'Arjun ManagerA', email: 'arjun@inattend.test', siteId, departmentId: deptId, costCentreId: ccId, hireDate: '2024-01-10',
  }, superAdmin))).id;
  const mgrB = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'M002', displayName: 'Kavya ManagerB', email: 'kavya@inattend.test', siteId, departmentId: deptId, costCentreId: ccId, hireDate: '2024-02-15',
  }, superAdmin))).id;
  const emp1 = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E001', displayName: 'Dev Engineer', email: 'dev@inattend.test', siteId, departmentId: deptId, costCentreId: ccId, hireDate: '2025-01-05',
  }, superAdmin))).id;
  const emp2 = (await json(req('/api/employees', 'POST', {
    employeeNumber: 'E002', displayName: '=SUM(1,2) FormulaTest', email: 'formula@inattend.test', siteId, departmentId: deptId, costCentreId: ccId, hireDate: '2025-02-01',
  }, superAdmin))).id;

  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrA, username: 'arjun', password: 'StrongPassword#2', role: 'manager' }, superAdmin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: mgrB, username: 'kavya', password: 'StrongPassword#3', role: 'manager' }, superAdmin));
  const emp1Acct = await json(req('/api/employee-accounts', 'POST', { employeeId: emp1, username: 'dev.eng', password: 'StrongPassword#4', role: 'employee' }, superAdmin));

  // Assign salary structure + bank account for emp1 (verify masked bank in 360 & templates)
  await json(req(`/api/salary/employees/${emp1}`, 'POST', {
    annualCtc: 1200000, effectiveFrom: '2025-01-01',
    pfEnabled: true, pfCapped: true, esiEnabled: false, ptEnabled: true, taxRegime: 'new',
    bankName: 'HDFC Bank', bankIfsc: 'HDFC0001234', bankAccountNo: '50100998877665',
    panNumber: 'ABCDE1234F', uanNumber: '100987654321', revisionReason: 'Initial package',
  }, superAdmin));

  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, superAdmin)).status, 204);
  assert.equal((await req('/api/leave/balances/adjust', 'POST', { employeeId: emp1, leaveTypeId, days: 12, reason: 'Opening credit' }, superAdmin)).status, 204);

  // 2. Bulk Manager Reassignment (selected IDs, self-skip, circular prevention, by-manager transfer)
  const bulk1 = await json(req('/api/reporting-lines/bulk', 'PUT', {
    employeeIds: [emp1, emp2, mgrA], // mgrA cannot report to self -> skipped
    managerEmployeeId: mgrA,
    reason: 'Initial team assignment',
  }, superAdmin));
  assert.equal(bulk1.updated, 2);
  assert.equal(bulk1.skipped.length, 1);

  // Make mgrB report to mgrA, then verify making mgrA report to mgrB is blocked as a cycle
  await json(req('/api/reporting-lines/bulk', 'PUT', {
    employeeIds: [mgrB], managerEmployeeId: mgrA, reason: 'Org setup',
  }, superAdmin));
  const cycleAttempt = await json(req('/api/reporting-lines/bulk', 'PUT', {
    employeeIds: [mgrA], managerEmployeeId: mgrB, reason: 'Cycle check',
  }, superAdmin));
  assert.equal(cycleAttempt.updated, 0);
  assert.equal(cycleAttempt.skipped.length, 1);
  assert.match(cycleAttempt.skipped[0].error, /circular/i);

  // Detach mgrB from mgrA before moving mgrA's direct reports to mgrB? Wait: moving from mgrA -> mgrB will skip mgrB (self) and move emp1 & emp2!
  const transferAll = await json(req('/api/reporting-lines/bulk', 'PUT', {
    fromManagerEmployeeId: mgrA,
    managerEmployeeId: mgrB,
    reason: 'Manager A transitioning to new BU',
  }, superAdmin));
  assert.equal(transferAll.updated, 2);

  // 3. Employee 360° Rich Profile endpoint
  const p360 = await json(req(`/api/employees/${emp1}/profile-360`, 'GET', undefined, superAdmin));
  assert.equal(p360.accountInfo.username, 'dev.eng');
  assert.ok(Array.isArray(p360.leave.balances) && p360.leave.balances.length >= 1);
  assert.equal(p360.leave.balances[0].balance, 12);
  assert.ok(p360.compensation && p360.compensation.structure);
  assert.equal(p360.compensation.structure.annualCtc, 1200000);
  // Bank account must be masked (never return raw 14-digit account)
  assert.ok(!JSON.stringify(p360).includes('50100998877665'), 'raw bank account must never be leaked');
  assert.match(p360.compensation.structure.bankAccountMasked, /7665$/);

  const mgrB360 = await json(req(`/api/employees/${mgrB}/profile-360`, 'GET', undefined, superAdmin));
  assert.equal(mgrB360.directReportsList.length, 2);

  // 4. External Payroll Export Templates (presets, custom CRUD, CSV output, formula neutralization)
  const tplList = await json(req('/api/payroll/export-templates', 'GET', undefined, superAdmin));
  assert.ok(tplList.fields.length >= 20);
  assert.ok(tplList.templates.some(t => t.id === 'preset:keka'));
  assert.ok(tplList.templates.some(t => t.id === 'preset:greythr'));
  assert.ok(tplList.templates.some(t => t.id === 'preset:zoho'));
  assert.ok(tplList.templates.some(t => t.id === 'preset:tally'));
  assert.ok(tplList.templates.some(t => t.id === 'preset:adp'));

  const draft = await json(req('/api/payroll/drafts', 'POST', { period: '2026-08' }, superAdmin));
  const kekaRes = await req(`/api/payroll/drafts/${draft.id}/export-template/preset:keka.csv`, 'GET', undefined, superAdmin);
  assert.equal(kekaRes.status, 200);
  const kekaCsv = await kekaRes.text();
  assert.match(kekaCsv, /^"Employee Number","Employee Name","Pay Period"/);
  assert.match(kekaCsv, /"E001","Dev Engineer","2026-08"/);
  // Formula-injection safety on emp2 display name "=SUM(1,2) FormulaTest"
  assert.match(kekaCsv, /"'=SUM\(1,2\) FormulaTest"/);

  const createdTpl = await json(req('/api/payroll/export-templates', 'POST', {
    name: 'Acme Finance Semicolon Export',
    vendorPreset: 'custom',
    delimiter: ';',
    includeHeader: true,
    columns: [
      { field: 'employee_code', header: 'EMP_ID' },
      { field: 'employee_name', header: 'FULL_NAME' },
      { field: 'bank_account_masked', header: 'BANK_ACCT' },
      { field: 'payable_days', header: 'PAID_DAYS' },
    ],
  }, superAdmin));
  assert.ok(createdTpl.id);

  const customRes = await req(`/api/payroll/drafts/${draft.id}/export-template/${createdTpl.id}.csv`, 'GET', undefined, superAdmin);
  assert.equal(customRes.status, 200);
  const customCsv = await customRes.text();
  assert.match(customCsv, /^"EMP_ID";"FULL_NAME";"BANK_ACCT";"PAID_DAYS"/);
  assert.ok(!customCsv.includes('50100998877665'), 'exported template must mask bank account');

  assert.equal((await req(`/api/payroll/export-templates/${createdTpl.id}`, 'PATCH', {
    name: 'Acme Finance Updated',
    vendorPreset: 'tally',
    delimiter: ',',
    includeHeader: true,
    columns: [{ field: 'employee_code', header: 'CODE' }, { field: 'payable_days', header: 'DAYS' }],
  }, superAdmin)).status, 204);
  const afterPatch = await json(req('/api/payroll/export-templates', 'GET', undefined, superAdmin));
  assert.ok(afterPatch.templates.some(t => t.id === createdTpl.id && t.name === 'Acme Finance Updated'));
  assert.equal((await req(`/api/payroll/export-templates/${createdTpl.id}`, 'DELETE', undefined, superAdmin)).status, 204);

  // 5. Admin Password Reset & Active Session Management + Separation of Duties
  const empSess1 = cookie(await req('/api/login', 'POST', { username: 'dev.eng', password: 'StrongPassword#4' }, '', { 'user-agent': 'Mozilla/5.0 (Windows) Chrome/126.0' }));
  const empSess2 = cookie(await req('/api/login', 'POST', { username: 'dev.eng', password: 'StrongPassword#4' }, '', { 'user-agent': 'Mozilla/5.0 (Linux) Firefox/128.0' }));

  // Employee self-service sessions list shows both sessions and never leaks token_hash
  const selfSessionsRes = await json(req('/api/self/sessions', 'GET', undefined, empSess1));
  const selfSessions = selfSessionsRes.items;
  assert.equal(selfSessions.length, 2);
  assert.ok(!JSON.stringify(selfSessionsRes).includes('token_hash'));
  assert.equal(selfSessions.filter(s => s.isCurrent).length, 1);

  // Employee revokes other session
  const revokeOthers = await json(req('/api/self/sessions/revoke-others', 'POST', {}, empSess1));
  assert.equal(revokeOthers.revoked, 1);
  assert.equal((await req('/api/me', 'GET', undefined, empSess2)).status, 401);
  assert.equal((await req('/api/me', 'GET', undefined, empSess1)).status, 200);

  // HR-only admin can see employee sessions, NOT admin sessions, and is blocked (403) from resetting superadmin password
  const hrSessions = (await json(req('/api/access/sessions', 'GET', undefined, hrCookie))).items;
  assert.ok(hrSessions.every(s => !s.isAdmin), 'HR-only admin must not see admin sessions');
  const allSessionsRes = await json(req('/api/access/sessions', 'GET', undefined, superAdmin));
  const allSessions = allSessionsRes.items;
  assert.ok(allSessions.some(s => s.isAdmin));
  assert.ok(!JSON.stringify(allSessionsRes).includes('token_hash'));

  const superAdminRow = allSessions.find(s => s.username === 'superadmin');
  const forbiddenReset = await req(`/api/access/users/${superAdminRow.userId}/reset-password`, 'POST', {
    newPassword: 'AnotherStrong#Password1', reason: 'Unauthorized attempt',
  }, hrCookie);
  assert.equal(forbiddenReset.status, 403);

  // HR admin resets employee password -> existing empSess1 immediately invalidated, new password works
  const empReset = await json(req(`/api/access/users/${emp1Acct.id}/reset-password`, 'POST', {
    newPassword: 'ResetTempPassword#99', reason: 'Employee locked out',
  }, hrCookie));
  assert.equal(empReset.reset, true);
  assert.equal(empReset.revokedSessions, 1);
  assert.equal((await req('/api/me', 'GET', undefined, empSess1)).status, 401);

  const empNewLogin = await req('/api/login', 'POST', { username: 'dev.eng', password: 'ResetTempPassword#99' });
  assert.equal(empNewLogin.status, 200);
  const empNewCookie = cookie(empNewLogin);

  // System admin revokes specific session by public sessionId
  const refreshedSessions = (await json(req('/api/access/sessions', 'GET', undefined, superAdmin))).items;
  const targetSess = refreshedSessions.find(s => s.username === 'dev.eng');
  assert.ok(targetSess);
  assert.equal((await req(`/api/access/sessions/${targetSess.sessionId}`, 'DELETE', undefined, superAdmin)).status, 204);
  assert.equal((await req('/api/me', 'GET', undefined, empNewCookie)).status, 401);

  // System admin can reset HR admin password
  const hrReset = await json(req(`/api/access/users/${hrOnly.id}/reset-password`, 'POST', {
    newPassword: 'NewHrPassword#2026', reason: 'Routine admin credential rotation',
  }, superAdmin));
  assert.equal(hrReset.reset, true);
  assert.equal((await req('/api/me', 'GET', undefined, hrCookie)).status, 401);
});
