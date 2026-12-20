import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';

const origin = 'http://localhost:3000';
const cookie = r => (r.headers.get('set-cookie') || '').split(';')[0];

test('Salary Structure, Pay Runs, Payslips, Mode Toggle & Access Control', async t => {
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

  // Bootstrap company, admin, and two employees
  await json(req('/api/setup', 'POST', {
    setupKey: '0123456789abcdef0123456789abcdef',
    companyName: 'TestCorp India Pvt Ltd',
    username: 'admin1',
    displayName: 'Priya Admin',
    password: 'StrongPassword#1',
  }));
  const admin = cookie(await req('/api/login', 'POST', { username: 'admin1', password: 'StrongPassword#1' }));

  const empA = (await json(req('/api/employees', 'POST', { employeeNumber: 'E001', displayName: 'Asha Rao', email: 'asha@testcorp.in', hireDate: '2025-04-01' }, admin))).id;
  const empB = (await json(req('/api/employees', 'POST', { employeeNumber: 'E002', displayName: 'Dev Patel', email: 'dev@testcorp.in', hireDate: '2025-04-01' }, admin))).id;
  await json(req('/api/employee-accounts', 'POST', { employeeId: empA, username: 'asha', password: 'StrongPassword#2', role: 'employee' }, admin));
  await json(req('/api/employee-accounts', 'POST', { employeeId: empB, username: 'dev', password: 'StrongPassword#3', role: 'employee' }, admin));
  const asha = cookie(await req('/api/login', 'POST', { username: 'asha', password: 'StrongPassword#2' }));
  const dev = cookie(await req('/api/login', 'POST', { username: 'dev', password: 'StrongPassword#3' }));

  // 1. Default mode is attendance_only -> salary routes must be blocked (403)
  assert.equal((await req('/api/salary/employees', 'GET', undefined, admin)).status, 403);
  assert.equal((await req('/api/self/payslips', 'GET', undefined, asha)).status, 403);

  // 2. Enable Full Payroll mode in Company Settings
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'full', reason: 'Enable internal payroll & payslips' }, admin)).status, 204);

  // 3. Components auto-seed + create CTC template
  const comps = await json(req('/api/salary/components', 'GET', undefined, admin));
  assert.ok(comps.some(c => c.code === 'BASIC'));
  assert.ok(comps.some(c => c.code === 'PF_EE'));

  const tpl = await json(req('/api/salary/templates', 'POST', {
    code: 'STD-TECH',
    name: 'Standard Tech Package',
    pfApplicable: true,
    pfWageCeiling: 15000,
    esiApplicable: true,
    ptApplicable: true,
    otMultiplier: 1.5,
    components: [
      { code: 'BASIC', name: 'Basic Salary', calcType: 'percent_of_ctc', value: 40, prorateOnLop: true },
      { code: 'HRA', name: 'HRA', calcType: 'percent_of_basic', value: 50, prorateOnLop: true },
      { code: 'SPL', name: 'Special Allowance', calcType: 'balance', value: 0, prorateOnLop: true },
    ],
  }, admin));
  assert.ok(tpl.id);

  // 4. Assign salary structures + verify revision history
  await json(req(`/api/salary/employees/${empA}`, 'POST', {
    templateId: tpl.id,
    effectiveFrom: '2025-04-01',
    annualCtc: 1200000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: true,
    ptEnabled: true,
    taxRegime: 'new',
    bankName: 'HDFC Bank',
    bankAccountNo: '50100012345678',
    bankIfsc: 'HDFC0000148',
    panNumber: 'ABCDE1234F',
    uanNumber: '101999888777',
    revisionReason: 'Initial package',
  }, admin));
  await json(req(`/api/salary/employees/${empA}`, 'POST', {
    templateId: tpl.id,
    effectiveFrom: '2026-04-01',
    annualCtc: 1500000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: true,
    ptEnabled: true,
    taxRegime: 'new',
    bankName: 'HDFC Bank',
    bankAccountNo: '50100012345678',
    bankIfsc: 'HDFC0000148',
    panNumber: 'ABCDE1234F',
    uanNumber: '101999888777',
    revisionReason: 'Annual appraisal',
  }, admin));
  await json(req(`/api/salary/employees/${empB}`, 'POST', {
    templateId: tpl.id,
    effectiveFrom: '2026-04-01',
    annualCtc: 900000,
    pfEnabled: true,
    pfCapped: true,
    esiEnabled: true,
    ptEnabled: true,
    taxRegime: 'new',
    bankName: 'ICICI Bank',
    bankAccountNo: '004700987654',
    bankIfsc: 'ICIC0000047',
  }, admin));

  const hist = await json(req(`/api/salary/employees/${empA}/history`, 'GET', undefined, admin));
  assert.equal(hist.length, 2);
  assert.equal(hist[0].status, 'Active');
  assert.equal(hist[1].status, 'Superseded');

  // Employee cannot access admin salary endpoints
  assert.equal((await req('/api/salary/employees', 'GET', undefined, asha)).status, 403);

  // 5. Generate monthly pay run, adjust bonus, verify unpublished slips hidden from employee
  const run = await json(req('/api/payroll-runs', 'POST', { period: '2026-05', payDate: '2026-05-31', notes: 'May payroll' }, admin));
  assert.equal(run.generatedCount, 2);

  // Unpublished Draft slips must NOT appear in employee self-service
  const beforePub = await json(req('/api/self/payslips', 'GET', undefined, asha));
  assert.equal(beforePub.payslips.length, 0);

  const runDetail = await json(req(`/api/payroll-runs/${run.id}`, 'GET', undefined, admin));
  const ashaSlip = runDetail.payslips.find(p => p.employeeId === empA);
  const devSlip = runDetail.payslips.find(p => p.employeeId === empB);
  assert.ok(ashaSlip && devSlip);

  // Add bonus to Asha
  assert.equal((await req(`/api/payroll-runs/${run.id}/payslips/${ashaSlip.id}`, 'PATCH', {
    bonusAmount: 10000,
    reimbursementAmount: 2500,
    adjustmentNote: 'Spot award + travel',
  }, admin)).status, 204);

  // Approve -> Publish
  const overrideReason = 'Automated test suite approval without sealed attendance draft';
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 409, 'must approve first');
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Approved', overrideReason }, admin)).status, 204);
  assert.equal((await req(`/api/payroll-runs/${run.id}/status`, 'POST', { status: 'Published', overrideReason }, admin)).status, 204);

  // 6. Verify exports (Register, NEFT Bank File, Statutory CSV)
  const regRes = await req(`/api/payroll-runs/${run.id}/register.csv`, 'GET', undefined, admin);
  assert.equal(regRes.status, 200);
  assert.ok((await regRes.text()).includes('Asha Rao'));
  const bankRes = await req(`/api/payroll-runs/${run.id}/bank-file.csv`, 'GET', undefined, admin);
  assert.equal(bankRes.status, 200);
  assert.ok((await bankRes.text()).includes('HDFC0000148'));
  const statRes = await req(`/api/payroll-runs/${run.id}/statutory.csv`, 'GET', undefined, admin);
  assert.equal(statRes.status, 200);
  assert.ok((await statRes.text()).includes('101999888777'));

  // 7. Verify employee self-service isolation (Asha sees own slip, blocked from Dev's slip)
  const ashaSlips = await json(req('/api/self/payslips', 'GET', undefined, asha));
  assert.equal(ashaSlips.payslips.length, 1);
  const ashaDoc = await json(req(`/api/self/payslips/${ashaSlips.payslips[0].id}`, 'GET', undefined, asha));
  assert.equal(ashaDoc.employee.employeeNumber, 'E001');
  assert.ok(ashaDoc.earnings.some(e => e.code === 'BONUS' && e.amount === 10000));
  assert.equal((await req(`/api/self/payslips/${devSlip.id}`, 'GET', undefined, asha)).status, 404, 'cannot view another employee payslip');
  assert.equal((await req(`/api/self/payslips/${ashaSlip.id}`, 'GET', undefined, dev)).status, 404, 'cross-employee isolation');

  // 8. Hiding module (switch back to attendance_only) blocks access cleanly, and re-enabling preserves all records!
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'attendance_only', reason: 'Temporarily hide salary module' }, admin)).status, 204);
  assert.equal((await req('/api/self/payslips', 'GET', undefined, asha)).status, 403);
  assert.equal((await req('/api/org/features', 'PUT', { payrollMode: 'basic', reason: 'Re-enable in basic mode' }, admin)).status, 204);
  const restored = await json(req('/api/self/payslips', 'GET', undefined, asha));
  assert.equal(restored.payslips.length, 1, 'historical payslips preserved across mode switches');
});
