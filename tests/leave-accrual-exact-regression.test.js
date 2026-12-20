import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRuleAccrualPlan, executeMonthlyCompanyAccrual } from '../server/leave-accrual-service.js';

function queryFixture() {
  return async sql => {
    if (sql.includes('FROM leave_accrual_rules r')) return [{ code: 'L', name: 'Leave', cadence: 'monthly', credit_days: '1.00', max_balance: 0, carry_forward_cap: 0, lapse_excess: 1, prorate_mid_period: 0 }];
    if (sql.includes('FROM leave_accrual_runs')) return [];
    if (sql.includes('FROM employees e')) return [{ id: 'e', employee_number: 'E', display_name: 'Synthetic', hire_date: '2020-01-01', end_date: null }];
    if (sql.includes('FROM leave_ledger')) return [{ employee_id: 'e', balance: '2.00' }];
    throw new Error(`Unexpected fixture query: ${sql}`);
  };
}

test('zero accrual and carry-forward caps are preserved instead of replaced by defaults', async () => {
  const q = queryFixture();
  const accrued = await computeRuleAccrualPlan(q, 'c', { leaveTypeId: 'l', runKind: 'accrual', periodKey: '2026-01' });
  assert.equal(accrued.items[0].delta, 0);
  const rollover = await computeRuleAccrualPlan(q, 'c', { leaveTypeId: 'l', runKind: 'year_end_rollover', periodKey: '2026' });
  assert.equal(rollover.items[0].delta, -2);
  assert.equal(rollover.items[0].projectedBalance, 0);
});

test('monthly accrual rejects decimal inputs that cannot be represented without loss', async () => {
  const makeQuery = (type, rule, balance = '0') => async sql => {
    if (sql.includes('FROM leave_types')) return [{ id: 'l', name: 'Leave', accrual: 'yearly', annual_entitlement: '12', ...type }];
    if (sql.includes('FROM leave_accrual_rules')) return rule ? [{ leave_type_id: 'l', ...rule }] : [];
    if (sql.includes('FROM employments')) return [{ employee_id: 'e', start_date: '2020-01-01', end_date: null }];
    if (sql.includes('FROM leave_ledger')) return [{ bal: balance }];
    throw new Error(`Unexpected fixture query: ${sql}`);
  };
  const options = { companyId: 'c', actorId: 'a', month: '2026-01' };
  const unsafe = '70368744177664.01';
  await assert.rejects(executeMonthlyCompanyAccrual(makeQuery({ annual_entitlement: unsafe }), options), RangeError);
  await assert.rejects(executeMonthlyCompanyAccrual(makeQuery({}, { credit_days: unsafe }), options), RangeError);
  await assert.rejects(executeMonthlyCompanyAccrual(makeQuery({}, { max_balance: unsafe }), options), RangeError);
  await assert.rejects(executeMonthlyCompanyAccrual(makeQuery({}, { max_balance: '30' }, unsafe), options), RangeError);
});
