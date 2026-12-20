import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAnnualTaxWithProofs } from '../server/statutory-helpers.js';
import { compareTaxRegimes } from '../server/statutory-finance.js';

test('taxable income uses exact decimal deductions at the half-rupee boundary', () => {
  const declaration = { sec_80c: '0.01', sec_80d: '0.02' };
  const result = computeAnnualTaxWithProofs({ annualGross: '550000.53', regime: 'old', declaration });
  assert.equal(result.taxableAnnualIncome, 500001);
  assert.equal(result.annualTax, 13000);
  const comparison = compareTaxRegimes('550000.53', declaration);
  assert.equal(comparison.oldRegime.taxableIncome, 500001);
});

test('statutory calculations refuse unsafe or invalid decimal inputs', () => {
  const unsafe = '70368744177664.01';
  assert.throws(() => computeAnnualTaxWithProofs({ annualGross: unsafe }), RangeError);
  assert.throws(() => computeAnnualTaxWithProofs({ annualGross: '600000', regime: 'old', declaration: { hra_annual: unsafe } }), RangeError);
  assert.throws(() => compareTaxRegimes(unsafe), RangeError);
  assert.throws(() => compareTaxRegimes('not-a-decimal'), RangeError);
});
