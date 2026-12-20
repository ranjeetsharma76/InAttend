import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];
const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

test('Employee 360 RBAC: manager subtree access, DOB year masking, compensation hiding, and confidential document filtering', async t => {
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
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(auth ? { cookie: auth } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const json = async p => {
    const r = await p;
    assert.ok(r.ok, `${r.url} -> ${r.status}: ${await r.clone().text()}`);
    return r.json();
  };

  // 1. Setup company and HR admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'InAttend RBAC Test Pvt Ltd',
    username: 'hradmin',
    displayName: 'Kavita HR',
    password: 'StrongPassword#1',
  }));
  const hrCookie = cookie(await req('/api/login', 'POST', { username: 'hradmin', password: 'StrongPassword#1' }));
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Test salary RBAC' }, hrCookie)).status, 204);

  const site = await json(req('/api/org/sites', 'POST', {
    code: 'PUN-01',
    name: 'Pune Operations Hub',
    city: 'Pune',
    timeZone: 'Asia/Kolkata',
  }, hrCookie));

  const mkEmp = (firstName, lastName, email, dateOfBirth) => json(req('/api/employees', 'POST', {
    firstName,
    lastName,
    email,
    hireDate: '2026-01-10',
    siteId: site.id,
    ...(dateOfBirth ? { dateOfBirth } : {}),
  }, hrCookie));

  // Pure Manager A (no people.read), Subtree Employee 1, Unrelated Employee 2
  const mgrA = await mkEmp('Arjun', 'Manager', 'arjun.mgr@inattend.in', '1988-05-14');
  const emp1 = await mkEmp('Neha', 'Engineer', 'neha.eng@inattend.in', '1994-12-19');
  const emp2 = await mkEmp('Siddharth', 'Finance', 'sid.fin@inattend.in', '1991-08-03');

  await json(req('/api/employee-accounts', 'POST', {
    employeeId: mgrA.id,
    username: 'arjun.mgr',
    password: 'StrongPassword#2',
    role: 'manager',
  }, hrCookie));
  await json(req('/api/employee-accounts', 'POST', {
    employeeId: emp1.id,
    username: 'neha.eng',
    password: 'StrongPassword#2',
    role: 'employee',
  }, hrCookie));

  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: emp1.id, managerEmployeeId: mgrA.id }, hrCookie)).status, 204);

  // Create salary template & assign salary structure to emp1
  const tpl = await json(req('/api/salary/templates', 'POST', {
    code: 'STD-ENG',
    name: 'Engineering Package',
    pfApplicable: true,
    pfWageCeiling: 15000,
    esiApplicable: false,
    ptApplicable: true,
    otMultiplier: 1.5,
    components: [
      { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 40, prorateOnLop: true },
      { code: 'HRA', name: 'HRA', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
      { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
    ],
  }, hrCookie));

  await json(req(`/api/salary/employees/${emp1.id}`, 'POST', {
    templateId: tpl.id,
    effectiveFrom: '2026-01-10',
    annualCtc: 1800000,
    payBasis: 'monthly',
    taxRegime: 'new',
    pfEnabled: true,
    pfCapped: true,
    pfBasis: 'inherit',
    esiEnabled: false,
    ptEnabled: true,
    otMultiplier: 1.5,
    revisionReason: 'Joining CTC',
  }, hrCookie));

  const emp1Cookie = cookie(await req('/api/login', 'POST', { username: 'neha.eng', password: 'StrongPassword#2' }));
  const mgrACookie = cookie(await req('/api/login', 'POST', { username: 'arjun.mgr', password: 'StrongPassword#2' }));

  // Upload one confidential doc (PAN Card) and one non-confidential doc (Certification) for emp1
  const panDoc = await json(req('/api/self/documents', 'POST', {
    category: 'PAN Card',
    title: 'Neha PAN Card',
    docNumber: 'ABCDE1234F',
    fileName: 'neha-pan.jpg',
    mimeType: 'image/jpeg',
    fileData: TINY_JPEG,
  }, emp1Cookie));
  const certDoc = await json(req('/api/self/documents', 'POST', {
    category: 'Education Certificate',
    title: 'AWS Solutions Architect',
    docNumber: 'CERT-9921',
    fileName: 'aws-cert.jpg',
    mimeType: 'image/jpeg',
    fileData: TINY_JPEG,
  }, emp1Cookie));

  // 2. Pure manager CAN view subtree employee (emp1) with masked DOB year, null compensation, null accountInfo
  const mgrEmp1 = await json(req(`/api/employees/${emp1.id}`, 'GET', undefined, mgrACookie));
  assert.equal(mgrEmp1.employee.display_name, 'Neha Engineer');
  assert.equal(mgrEmp1.employee.date_of_birth, null, 'Full DOB year must be stripped for pure manager');
  assert.equal(mgrEmp1.employee.birthday_mmdd, '12-19', 'Birthday MM-DD remains available for clean month/day display');

  const mgrEmp1_360 = await json(req(`/api/employees/${emp1.id}/profile-360`, 'GET', undefined, mgrACookie));
  assert.equal(mgrEmp1_360.compensation, null, 'Compensation must be omitted for pure manager');
  assert.equal(mgrEmp1_360.accountInfo, null, 'Account/session metadata must be omitted for pure manager');
  assert.ok(mgrEmp1_360.attendance && mgrEmp1_360.leave, 'Attendance and leave overview should still load for manager');
  assert.ok(mgrEmp1_360.liveStatus && Array.isArray(mgrEmp1_360.attendance.pulse14), 'Live status and 14-day pulse should load');
  assert.equal(mgrEmp1_360.attendance.pulse14.length, 14);
  assert.ok(mgrEmp1_360.attendance.pulse14.some(day => day.status === 'not_scheduled'), 'Unassigned working days must not be labeled absent');
  assert.ok(mgrEmp1_360.attendance.pulse14.filter(day => day.status === 'not_scheduled').every(day => day.shiftName === 'No assigned shift'));
  assert.ok(!mgrEmp1_360.readiness.items.some(i => i.key === 'compensation' || i.key === 'login'), 'Manager readiness must not expose salary/login checks');

  // 3. Pure manager sees only non-confidential documents and cannot download confidential PAN Card
  const mgrDocs = await json(req(`/api/employees/${emp1.id}/documents`, 'GET', undefined, mgrACookie));
  assert.equal(mgrDocs.length, 1);
  assert.equal(mgrDocs[0].id, certDoc.id);
  assert.equal(mgrDocs[0].doc_number, null, 'doc_number should be stripped in manager view');

  const okCertDl = await json(req(`/api/documents/${certDoc.id}/download`, 'GET', undefined, mgrACookie));
  assert.equal(okCertDl.fileName, 'aws-cert.jpg');

  const blockedPanDl = await req(`/api/documents/${panDoc.id}/download`, 'GET', undefined, mgrACookie);
  assert.equal(blockedPanDl.status, 403, 'Pure manager must not download confidential PAN Card');

  // 4. Pure manager CANNOT access unrelated employee (emp2) outside reporting subtree
  assert.equal((await req(`/api/employees/${emp2.id}`, 'GET', undefined, mgrACookie)).status, 403);
  assert.equal((await req(`/api/employees/${emp2.id}/profile-360`, 'GET', undefined, mgrACookie)).status, 403);
  assert.equal((await req(`/api/employees/${emp2.id}/documents`, 'GET', undefined, mgrACookie)).status, 403);

  // 5. HR admin sees full DOB, compensation, accountInfo, and confidential documents in HR scope,
  //    and respects ?scope=manager filtering when inspecting inside Manager Workspace
  const hrEmp1 = await json(req(`/api/employees/${emp1.id}`, 'GET', undefined, hrCookie));
  assert.equal(hrEmp1.employee.date_of_birth, '1994-12-19');

  const hrEmp1_360 = await json(req(`/api/employees/${emp1.id}/profile-360`, 'GET', undefined, hrCookie));
  assert.equal(hrEmp1_360.compensation.structure.annualCtc, 1800000);
  assert.equal(hrEmp1_360.accountInfo.username, 'neha.eng');
  assert.ok(hrEmp1_360.readiness.items.some(i => i.key === 'compensation') && hrEmp1_360.readiness.items.some(i => i.key === 'login'));

  const hrEmp1_MgrScope = await json(req(`/api/employees/${emp1.id}/profile-360?scope=manager`, 'GET', undefined, hrCookie));
  assert.equal(hrEmp1_MgrScope.compensation, null, '?scope=manager must strip compensation even for HR admin');
  assert.equal(hrEmp1_MgrScope.accountInfo, null, '?scope=manager must strip accountInfo even for HR admin');

  const hrDocsAll = await json(req(`/api/employees/${emp1.id}/documents`, 'GET', undefined, hrCookie));
  assert.equal(hrDocsAll.length, 2);
  assert.ok(hrDocsAll.some(d => d.category === 'PAN Card' && d.doc_number === 'ABCDE1234F'));

  const hrDocsManagerScoped = await json(req(`/api/employees/${emp1.id}/documents?includeMeta=1&scope=manager`, 'GET', undefined, hrCookie));
  assert.equal(hrDocsManagerScoped.documents.length, 1);
  assert.equal(hrDocsManagerScoped.documents[0].category, 'Education Certificate');
  assert.equal(hrDocsManagerScoped.documents[0].doc_number, null);

  // 6. Pass 2 checks: compensation.timeline, policySummary, managers-options, and optimistic locking (row_version)
  assert.ok(Array.isArray(hrEmp1_360.compensation.timeline) && hrEmp1_360.compensation.timeline.length === 1);
  assert.equal(hrEmp1_360.compensation.timeline[0].annualCtc, 1800000);
  assert.ok(hrEmp1_360.policySummary && hrEmp1_360.policySummary.siteName === 'Pune Operations Hub');
  assert.equal(hrEmp1.employee.row_version, 1);

  const mgrOpts = await json(req('/api/org/managers-options', 'GET', undefined, hrCookie));
  assert.ok(mgrOpts.some(m => m.id === mgrA.id), 'managers-options should include active manager Arjun');

  // Manager cannot call inline edit or inline placement endpoints
  assert.equal((await req(`/api/employees/${emp1.id}/placement`, 'PATCH', { siteId: site.id }, mgrACookie)).status, 403);
  assert.equal((await req(`/api/employees/${emp1.id}`, 'PATCH', { phone: '+91 90000 00001' }, mgrACookie)).status, 403);

  // Valid PATCH /api/employees/:id with rowVersion=1 succeeds and increments row_version -> 2
  const patchContactOk = await req(`/api/employees/${emp1.id}`, 'PATCH', { rowVersion: 1, phone: '+91 98220 11223', workModeDefault: 'Hybrid' }, hrCookie);
  assert.equal(patchContactOk.status, 204);

  // Stale rowVersion=1 must fail with 409 Conflict
  const patchContactStale = await req(`/api/employees/${emp1.id}`, 'PATCH', { rowVersion: 1, phone: '+91 98220 99999' }, hrCookie);
  assert.equal(patchContactStale.status, 409);

  // Valid PATCH /api/employees/:id/placement with rowVersion=2 updates site/manager & returns rowVersion=3
  const site2 = await json(req('/api/org/sites', 'POST', { code: 'BLR-01', name: 'Bengaluru Tech Hub', city: 'Bengaluru', timeZone: 'Asia/Kolkata' }, hrCookie));
  const patchPlaceOk = await json(req(`/api/employees/${emp1.id}/placement`, 'PATCH', {
    rowVersion: 2,
    siteId: site2.id,
    departmentId: null,
    designationId: null,
    managerEmployeeId: mgrA.id,
  }, hrCookie));
  assert.equal(patchPlaceOk.rowVersion, 3);

  // Stale rowVersion=2 on placement must fail with 409 Conflict
  const patchPlaceStale = await req(`/api/employees/${emp1.id}/placement`, 'PATCH', { rowVersion: 2, siteId: site.id }, hrCookie);
  assert.equal(patchPlaceStale.status, 409);

  const refreshedEmp1 = await json(req(`/api/employees/${emp1.id}`, 'GET', undefined, hrCookie));
  assert.equal(refreshedEmp1.employee.row_version, 3);
  assert.equal(refreshedEmp1.employee.phone, '+91 98220 11223');
  assert.equal(refreshedEmp1.employee.work_mode_default, 'Hybrid');
  assert.equal(refreshedEmp1.assignments[0].site_name, 'Bengaluru Tech Hub');
});
