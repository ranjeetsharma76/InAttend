import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { registerStatutoryFinance } from '../server/statutory-finance.js';
import { bankExportAmount, esicExportAmounts } from '../server/modules/payroll/statutoryExportAmounts.js';
import { parseCsv } from '../shared/imports/csvUtils.js';

test('bank and ESI export amounts retain decimal input and statutory rounding', () => {
  assert.equal(bankExportAmount('70368744177664.01'), '70368744177664.01');
  assert.equal(bankExportAmount('1.005'), '1.01');
  assert.equal(bankExportAmount('-0.01'), '0.00');
  assert.deepEqual(esicExportAmounts({ gross: '20000.50', employeeContribution: '1.0000000000000001' }),
    { gross: 20001, employee: 2, employer: 651 });
  assert.deepEqual(esicExportAmounts({ gross: '20000', employeeContribution: '0', employerContribution: '0' }),
    { gross: 20000, employee: 0, employer: 0 });
});

test('statutory HTTP exports preserve bank decimals and neutralize formula fields', async t => {
  const company = '11111111-1111-4111-8111-111111111111';
  const slip = { bank_snapshot_json: JSON.stringify({employeeNumber:'E1', displayName:'=formula', bankAccountNo:'123', bankIfsc:'HDFC0000001', esiNumber:'1234567890'}),
    net_pay: '70368744177664.01', gross_earnings: '20000.50', payable_days: 30,
    earnings_json: '[]', deductions_json: '[{"code":"ESI","amount":"1.0000000000000001"}]', employer_contrib_json: '[]' };
  const q = async sql => {
    if (sql.includes('FROM payroll_runs')) return [{ id: 'r', period: '2026-01', currency: 'INR', status:'Approved', total_net_pay:slip.net_pay }];
    if (sql.includes('FROM payslips')) return [slip];
    if (sql.includes('FROM fnf_settlements')) return [{ status: 'Draft', net_payable: '0.10' }, { status: 'Draft', net_payable: '0.20' }, { status: 'Draft', net_payable: '0.005' }];
    if (sql.includes('FROM tax_declarations')) return [];
    throw new Error(`Unexpected query: ${sql}`);
  };
  const db = { scopedTransaction: async (_identity, fn) => fn(q) };
  const auth = (req, _res, next) => { req.user = { id: 'operator', company_id: company, companies: [company] }; next(); };
  const app = express();
  registerStatutoryFinance(app, { db, auth, can: () => (_req, _res, next) => next(),
    wrap: fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next), audit: async () => {} });
  const server = app.listen(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const bank = await fetch(`${base}/api/payroll/runs/r/bank-advice/hdfc.csv`);
  assert.equal(bank.status, 200);
  const bankRows = parseCsv(await bank.text()).rows;
  assert.equal(bankRows[0][3], '70368744177664.01');
  assert.equal(bankRows[0][4], "'=formula");
  const esi = await fetch(`${base}/api/payroll/runs/r/statutory/esic.csv`);
  assert.equal(esi.status, 200);
  const esiRows = parseCsv(await esi.text()).rows;
  assert.deepEqual(esiRows[0].slice(3, 6), ['20001', '2', '651']);
  const summary = await fetch(`${base}/api/payroll/statutory/summary`);
  assert.equal(summary.status, 200);
  assert.equal((await summary.json()).fnfTotalPayable, 0.31);
});
