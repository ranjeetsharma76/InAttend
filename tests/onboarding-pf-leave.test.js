import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Employee code auto-series, First/Last name, DOB, PF Calculation Basis (3 modes) & Team Leave Balances', async t => {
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

  // Bootstrap company & admin
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'Apex Mfg India Pvt Ltd',
    username: 'hradmin',
    displayName: 'Meera HR',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'hradmin', password: 'StrongPassword#1' }));

  // 1. Default employee code series -> EMP-1001
  const s0 = await json(req('/api/org/employee-code-series', 'GET', undefined, admin));
  assert.equal(s0.prefix, 'EMP-');
  assert.equal(s0.nextNumber, 1001);
  assert.equal(s0.previewCode, 'EMP-1001');

  // Create employee with First/Last name + DOB and omitted employeeNumber -> auto EMP-1001
  const emp1 = await json(req('/api/employees', 'POST', {
    firstName: 'Aarav',
    lastName: 'Sharma',
    dateOfBirth: '1994-08-15',
    email: 'aarav@apex.in',
    hireDate: '2026-01-10',
  }, admin));
  assert.equal(emp1.employeeNumber, 'EMP-1001');
  assert.equal(emp1.displayName, 'Aarav Sharma');

  const emp1Detail = await json(req(`/api/employees/${emp1.id}`, 'GET', undefined, admin));
  assert.equal(emp1Detail.employee.first_name, 'Aarav');
  assert.equal(emp1Detail.employee.last_name, 'Sharma');
  assert.equal(emp1Detail.employee.date_of_birth, '1994-08-15');
  assert.equal(emp1Detail.employee.birthday_mmdd, '08-15');

  // 2. HR initiates a new employee code series -> IND-2026-0500
  const s1 = await json(req('/api/org/employee-code-series', 'PUT', {
    prefix: 'IND-2026-',
    nextNumber: 500,
    padding: 4,
  }, admin));
  assert.equal(s1.previewCode, 'IND-2026-0500');

  const emp2 = await json(req('/api/employees', 'POST', {
    firstName: 'Kavya',
    lastName: 'Nair',
    dateOfBirth: '1992-03-22',
    email: 'kavya@apex.in',
    hireDate: '2026-01-12',
  }, admin));
  assert.equal(emp2.employeeNumber, 'IND-2026-0500');

  const emp3 = await json(req('/api/employees', 'POST', {
    firstName: 'Rohan',
    lastName: 'Verma',
    email: 'rohan@apex.in',
    hireDate: '2026-01-15',
  }, admin));
  assert.equal(emp3.employeeNumber, 'IND-2026-0501');

  // 3. PF Calculation Basis modes in Payroll (Full mode)
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Enable full payroll for PF test' }, admin)).status, 204);

  // Default PF policy: statutory_ceiling ₹15,000
  const pol0 = await json(req('/api/salary/pf-policy', 'GET', undefined, admin));
  assert.equal(pol0.calculationBasis, 'statutory_ceiling');
  assert.equal(pol0.wageCeiling, 15000);

  // Preview on ₹12,00,000 CTC (40% Basic = ₹40,000/mo -> 12% of ₹15,000 = ₹1,800)
  const prevCapped = await json(req('/api/salary/preview', 'POST', {
    annualCtc: 1200000,
    pfEnabled: true,
    pfBasis: 'full_basic', // Company enforces statutory_ceiling, so this must be capped!
  }, admin));
  const pfCappedLine = prevCapped.deductions.find(d => d.code === 'PF_EE');
  assert.equal(pfCappedLine.amount, 1800);
  assert.equal(prevCapped.pfPolicyApplied.basisUsed, 'statutory_ceiling');

  // Switch company PF policy to full_basic -> 12% of ₹40,000 = ₹4,800
  const polFull = await json(req('/api/salary/pf-policy', 'PUT', {
    calculationBasis: 'full_basic',
    wageCeiling: 15000,
  }, admin));
  assert.equal(polFull.calculationBasis, 'full_basic');

  const prevFull = await json(req('/api/salary/preview', 'POST', {
    annualCtc: 1200000,
    pfEnabled: true,
    pfBasis: 'statutory_ceiling', // Company enforces full_basic!
  }, admin));
  const pfFullLine = prevFull.deductions.find(d => d.code === 'PF_EE');
  assert.equal(pfFullLine.amount, 4800);
  assert.equal(prevFull.pfPolicyApplied.basisUsed, 'full_basic');

  // Switch company PF policy to employee_specific -> Emp 1 capped (₹1,800), Emp 2 full basic (₹4,800) in the same pay run
  await json(req('/api/salary/pf-policy', 'PUT', {
    calculationBasis: 'employee_specific',
    wageCeiling: 15000,
  }, admin));

  await json(req(`/api/salary/employees/${emp1.id}`, 'POST', {
    effectiveFrom: '2026-01-01',
    annualCtc: 1200000,
    pfEnabled: true,
    pfCapped: true,
    pfBasis: 'statutory_ceiling',
    esiEnabled: false,
    ptEnabled: false,
    taxRegime: 'new',
  }, admin));

  await json(req(`/api/salary/employees/${emp2.id}`, 'POST', {
    effectiveFrom: '2026-01-01',
    annualCtc: 1200000,
    pfEnabled: true,
    pfCapped: false,
    pfBasis: 'full_basic',
    esiEnabled: false,
    ptEnabled: false,
    taxRegime: 'new',
  }, admin));

  const run = await json(req('/api/payroll-runs', 'POST', { period: '2026-02', label: 'Feb 2026 PF Basis Test' }, admin));
  const runDetail = await json(req(`/api/payroll-runs/${run.id}`, 'GET', undefined, admin));
  const slip1 = runDetail.payslips.find(p => p.employeeId === emp1.id);
  const slip2 = runDetail.payslips.find(p => p.employeeId === emp2.id);
  assert.ok(slip1 && slip2, 'Both employees should have generated payslips');
  const slip1Pf = slip1.deductions.find(d => d.code === 'PF_EE');
  const slip2Pf = slip2.deductions.find(d => d.code === 'PF_EE');
  assert.equal(slip1Pf.amount, 1800, 'Employee 1 with statutory_ceiling should have ₹1,800 PF');
  assert.equal(slip2Pf.amount, 4800, 'Employee 2 with full_basic should have ₹4,800 PF');

  // 4. Manager Team Leave Balances endpoint
  await json(req('/api/employee-accounts', 'POST', { employeeId: emp1.id, username: 'aarav.mgr', password: 'StrongPassword#2', role: 'manager' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: emp2.id, username: 'kavya.emp', password: 'StrongPassword#3', role: 'employee' }, admin));
  assert.equal((await req('/api/reporting-lines', 'PUT', { employeeId: emp2.id, managerEmployeeId: emp1.id }, admin)).status, 204);

  // Configure leave calendar, add a future company holiday, leave type & opening balance for emp2
  assert.equal((await req('/api/leave/calendar', 'PUT', { weeklyOffDays: [0, 6] }, admin)).status, 204);
  await json(req('/api/leave/holidays', 'POST', { date: '2028-08-15', name: 'Independence Day' }, admin));
  const lt = await json(req('/api/leave/types', 'POST', { code: 'CL', name: 'Casual Leave', paid: true, tracksBalance: true, annualEntitlement: 12 }, admin));
  const adjRes = await req('/api/leave/balances/adjust', 'POST', { employeeId: emp2.id, leaveTypeId: lt.id, days: 10, reason: 'Opening balance' }, admin);
  assert.ok(adjRes.ok, `adjust balance failed: ${adjRes.status}`);

  const mgrCookie = cookie(await req('/api/login', 'POST', { username: 'aarav.mgr', password: 'StrongPassword#2' }));
  const teamBals = await json(req('/api/team/leave-balances', 'GET', undefined, mgrCookie));
  assert.equal(teamBals.members.length, 1);
  assert.equal(teamBals.members[0].employeeId, emp2.id);
  const clBal = teamBals.members[0].balances.find(b => b.code === 'CL');
  assert.equal(clBal.balance, 10);
  assert.equal(clBal.available, 10);
  assert.ok(teamBals.upcomingHolidays.some(h => h.name === 'Independence Day'));
});
