import test from 'node:test';
import assert from 'node:assert/strict';
import { computePayslipValues, computeStructureBreakdown, estimateMonthlyTds, resolveEffectivePf } from '../server/salary-payroll.js';
import { resolveProfessionalTax } from '../server/statutory-helpers.js';

const structure = {
  annual_ctc: 1200, monthly_gross: 100, pf_enabled: 0, esi_enabled: 0, pt_enabled: 0,
  components_json: JSON.stringify([{ code: 'BASIC', name: 'Basic', monthlyAmount: 100 }]),
};

test('payslip attendance, arrears and encashment retain decimal boundaries', () => {
  const result = computePayslipValues({ structure, calendarDays: 30, unpaidLeaveDays: '0.1',
    confirmedAbsenceDays: '0.2', arrearsDays: '0.15', encashmentDays: '0.15', statutoryMode: 'attendance_only' });
  assert.equal(result.lopDays, 0.3);
  assert.equal(result.payableDays, 29.85);
  assert.equal(result.arrearsPay, 1);
  assert.equal(result.encashmentPay, 1);
  assert.equal(result.netPay, 101);
});

test('tax estimates and slab matching reject lossy decimal inputs', () => {
  const unsafe = '70368744177664.01';
  assert.throws(() => estimateMonthlyTds(unsafe), RangeError);
  assert.throws(() => estimateMonthlyTds('600000', 'old', unsafe), RangeError);
  assert.throws(() => resolveEffectivePf({ companyCeiling: unsafe }), RangeError);
  assert.throws(() => resolveProfessionalTax([], { stateCode: 'MH', monthlyGross: unsafe }), RangeError);
  assert.throws(() => resolveProfessionalTax([{ state_code: 'MH', min_gross: unsafe }],
    { stateCode: 'MH', monthlyGross: '1000' }), RangeError);
  const slab = resolveProfessionalTax([{ state_code: 'MH', min_gross: '0', tax_amount: '2.5' }],
    { stateCode: 'MH', monthlyGross: '1000.01' });
  assert.equal(slab.amount, 3);
});

test('salary calculations reject lossy decimal salary inputs', () => {
  const unsafe = '70368744177664.01';
  assert.throws(() => computeStructureBreakdown({ annualCtc: unsafe }), RangeError);
  assert.throws(() => computePayslipValues({ structure: { ...structure, annual_ctc: unsafe }, calendarDays: 30 }), RangeError);
  assert.throws(() => computePayslipValues({ structure: { ...structure, components_json: JSON.stringify([
    { code: 'BASIC', name: 'Basic', monthlyAmount: unsafe },
  ]) }, calendarDays: 30 }), RangeError);
});
