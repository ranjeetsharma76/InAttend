import test from 'node:test';
import assert from 'node:assert/strict';
import { computeEmployeeGratuity } from '../server/payroll-leave-automation.js';
import { decimalToNumberExact, mulDivExact, productDivExact } from '../shared/finance/exactDecimal.js';

test('gratuity uses the existing 15/26 formula without an intermediate floating-point rounding error', async () => {
  const query = async () => [{ id: 'employee', employee_number: 'E1', display_name: 'Example',
    hire_date: '2020-01-01', monthly_gross: '2.60',
    components_json: JSON.stringify([{ code: 'BASIC', monthlyAmount: 1.17 }]) }];
  const result = await computeEmployeeGratuity(query, 'company', 'employee', '2025-01-01');
  assert.equal(result.completedYears, 5);
  assert.equal(result.accruedProvision, 3.38);
});

test('annual bonus factors are rounded only after exact multiplication and division', () => {
  assert.equal(productDivExact(['6.25', 12, '0.26'], 100), 0.20);
  assert.equal(productDivExact(['-6.25', 12, '0.26'], 100), -0.20);
});

test('salary input conversion rejects decimal values changed by Number conversion', () => {
  assert.equal(decimalToNumberExact('1.17'), 1.17);
  assert.throws(() => decimalToNumberExact('70368744177664.01'), /losslessly/);
  assert.throws(() => decimalToNumberExact('not-a-decimal'), /Invalid decimal/);
});

test('exact multiply/divide rounds once and rejects division by zero', () => {
  assert.equal(mulDivExact('1.17', 75, 26), 3.38);
  assert.equal(mulDivExact('-1.17', 75, 26), -3.38);
  assert.equal(mulDivExact('1.005', 1, 1), 1.01);
  assert.throws(() => mulDivExact('1', 1, 0), /Division by zero/);
});

test('fallback basic pay uses an exact 45 percent calculation', async () => {
  const query = async () => [{ id: 'employee', employee_number: 'E1', display_name: 'Example',
    hire_date: '2020-01-01', monthly_gross: '2.60', components_json: '[]' }];
  const result = await computeEmployeeGratuity(query, 'company', 'employee', '2025-01-01');
  assert.equal(result.basicMonthly, 1.17);
  assert.equal(result.accruedProvision, 3.38);
});
