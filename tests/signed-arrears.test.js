import test from 'node:test';
import assert from 'node:assert/strict';
import {computePayslipValues} from '../server/salary-payroll.js';
import {arrearsByEmployee} from '../server/approved-arrears.js';
import {createHash} from 'node:crypto';

const base = {
  structure: {
    annual_ctc: 360000, monthly_gross: 30000, ot_multiplier: 1.5,
    components_json: JSON.stringify([{code:'BASIC', name:'Basic', monthlyAmount:30000}]),
  },
  calendarDays: 30, statutoryMode: 'attendance_only',
  approvedOvertimeMinutes: 120, retroArrearsAmount: 400, loanEmiAmount: 500,
};

for (const sign of [-1, 1]) {
  test(`signed attendance correction ${sign} preserves ordinary OT, retro pay and EMI`, () => {
    const slip = computePayslipValues({...base, arrearsDays: sign, arrearsOvertimeMinutes: -60 * sign});
    assert.equal(slip.overtimePay, 375);
    assert.equal(slip.overtimeMinutes, 120);
    assert.equal(slip.earnings.find(x=>x.code==='OT_ARREARS').amount, -188 * sign);
    assert.equal(slip.arrearsPay, 400 + sign * 812);
    assert.equal(slip.netPay, 30275 + sign * 812);
  });
}

test('only corrections backed by the current sealed version contribute to pay', async () => {
  const payload = JSON.stringify({calculation:{records:[{employeeId:'e'}]}});
  const hash = createHash('sha256').update(payload).digest('hex');
  const row = {
    employee_id:'e', source_state:'Sealed', sealed_id:'s', sealed_calculation:'v', source_version_id:'v',
    calculation_payload:payload, calculation_sha:hash, sealed_payload:payload, sealed_sha:hash,
    payable_day_delta:1, overtime_minute_delta:-45,
  };
  const blockers = [];
  const totals = await arrearsByEmployee(async () => [
    row, {...row, payable_day_delta:-1}, {...row, source_state:'Reopened'},
    {...row, sealed_calculation:'new'}, {...row, employee_id:'missing'}, {...row, sealed_sha:'bad'},
  ], 'company', 'draft', blockers);
  assert.equal(blockers.length, 4);
  assert.deepEqual(totals.get('e'), {arrearsDays:0, arrearsOvertimeMinutes:-90});
});
