import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRuleAccrualPlan, executeMonthlyCompanyAccrual, lapseExpiredLeaveAndCompOff } from '../server/leave-accrual-service.js';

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

test('accrual rules enforce cadence, eligibility, disabled and zero values', async () => {
  const input = { leaveTypeId:'l', runKind:'accrual', periodKey:'2026-13' };
  const rule = { cadence:'monthly', credit_days:1, enabled:1, max_balance:12 };
  const q = async sql => {
    if (sql.includes('FROM leave_accrual_rules')) return [{ ...rule, leave_type_id:'l' }];
    if (sql.includes('FROM leave_types')) return [{ id:'l', accrual:'monthly', annual_entitlement:12 }];
    if (sql.includes('FROM employments') && !sql.includes('FROM employees e')) return [{ employee_id:'e', start_date:'2026-01-01' }];
    if (sql.includes('FROM employees e')) return [{ id:'e', hire_date:'2026-04-01' }];
    if (sql.includes('SUM(days)')) return [{ bal:0 }];
    if (sql.includes('FROM leave_accrual_runs')) return [];
    throw Error(sql);
  };
  const batch = () => executeMonthlyCompanyAccrual(q, { companyId:'c', month:'2026-01' });
  await assert.rejects(computeRuleAccrualPlan(q,'c',input), /YYYY-MM/);
  input.periodKey='2026-01';
  rule.enabled=0;
  await assert.rejects(computeRuleAccrualPlan(q,'c',input), /Enable/);
  assert.equal((await batch()).credited,0);
  rule.enabled=1;
  rule.max_balance=0;
  assert.equal((await batch()).credited,0);
  rule.max_balance=12;
  rule.credit_days=0;
  assert.equal((await batch()).credited,0);
  rule.credit_days=1;
  rule.cadence='quarterly';
  input.periodKey='2026-Q1';
  assert.equal((await computeRuleAccrualPlan(q,'c',input)).totalCredit,0);
  input.periodKey='2026-Q2';
  const plan=await computeRuleAccrualPlan(q,'c',input);
  assert.equal(plan.effectiveDate,'2026-04-01');
  assert.equal(plan.totalCredit,1);
});

test('expiring a spent comp-off preserves the newer half-day credit', async () => {
  const q = async sql => {
    if (sql.includes("code='CO'")) return [{ id:'co' }];
    if (sql.includes('SUM(credit_days)')) return [{ days:0.5 }];
    if (sql.includes('FROM comp_off_requests')) return [{ id:'old', employee_id:'e', credit_days:1 }];
    if (sql.includes('SUM(days)')) return [{ bal:0.5 }];
    if (sql.includes('UPDATE comp_off_requests') || sql.includes('FROM leave_types')) return [];
    throw Error(sql);
  };
  const result=await lapseExpiredLeaveAndCompOff(q,{ companyId:'c', asOfDate:'2026-05-01' });
  assert.equal(result.compOffExpiredCount,1);
  assert.equal(result.compOffDaysLapsed,0);
});
