import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRetroArrearsPreview} from '../server/compensation-revisions.js';
import {computePayslipValues} from '../server/salary-payroll.js';
import {matchesRevisionQueue, validateRevisionSlips} from '../server/modules/payroll/revisionQueue.js';

const policy={calculationBasis:'statutory_ceiling',wageCeiling:15000};
const q=async()=>[{period:'2026-11',calendar_days:30,lop_days:0}];

test('mid-month PF compares monthly contributions across the configured ceiling', async()=>{
  for(const [oldBasic,newBasic,expected] of [[16000,17600,0],[14000,18000,120],[12000,14000,120],[16000,12000,-120]]){
    const [row]=await calculateRetroArrearsPreview(q,'c','e','2026-11-16',
      {monthlyGross:oldBasic,basicMonthly:oldBasic},{monthlyGross:newBasic,basicMonthly:newBasic},
      {pf_enabled:1,pf_capped:1},'full',policy);
    assert.equal(row.pfDelta,expected);
    assert.equal(row.netDelta,(newBasic-oldBasic)/2-expected);
  }
});

const structure={annual_ctc:360000, monthly_gross:30000, pf_enabled:0,esi_enabled:0,pt_enabled:0,
  monthly_tds_override:0, components_json:JSON.stringify([{code:'BASIC',name:'Basic',monthlyAmount:30000}])};

test('negative retroactive corrections retain their sign and must match exact queue entries',()=>{
  const pay=computePayslipValues({structure,calendarDays:30,retroArrearsAmount:-1000,retroPfDelta:-120,retroTdsDelta:-30});
  assert.equal(pay.arrearsPay,-1000);
  assert.equal(pay.netPay,29150);
  const row={id:'revision1',earnings_delta:-1000,pf_delta:-120,tds_delta:-30};
  const slip={bank_snapshot_json:JSON.stringify({revisionArrearsIds:[row.id]}),
    earnings_json:JSON.stringify(pay.earnings),deductions_json:JSON.stringify(pay.deductions)};
  assert.equal(matchesRevisionQueue(slip,[row]),true);
  for (const mismatch of [{id:'revision2'},{earnings_delta:1000},{pf_delta:0},{tds_delta:0}]){
    assert.equal(matchesRevisionQueue(slip,[{...row,...mismatch}]),false);
  }
  assert.equal(matchesRevisionQueue(slip,[]),false);
});

test('an unrecalculated revision blocks approval even without retroactive amounts',async()=>{
  const query=async sql=>{
    if(sql.includes('FROM payslips'))return [{employee_id:'e',salary_structure_id:'old'}];
    if(sql.includes('FROM employee_salary_structures'))return [{employee_id:'e',id:'new'}];
    return [];
  };
  await assert.rejects(validateRevisionSlips(query,'c',{period:'2026-12',id:'r'}),{status:409});
});
