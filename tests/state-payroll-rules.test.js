import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveProfessionalTax,isLwfApplicableMonth} from '../server/statutory-helpers.js';
import {welfareForSite,loadPayrollStateRules} from '../server/payroll-state-rules.js';

test('professional tax respects category and month, independent of row order',()=>{
  const slabs = [['F',null,0],['M',null,200],['M',2,300]].map(([gender_filter,specific_month,tax_amount])=>({
    state_code:'MH',min_gross:10000.01,max_gross:25000,gender_filter,specific_month,tax_amount
  }));
  const amount=(ptCategory,monthNum)=>resolveProfessionalTax(slabs,{stateCode:'Maharashtra',monthlyGross:25000,ptCategory,monthNum}).amount;
  for (const order of [1,2]) {
    slabs.reverse();
    assert.equal(amount('M',2),300);
    assert.equal(amount('M',6),200);
    assert.equal(amount('F',2),0);
    assert.throws(()=>amount(null,2),{status:409});
  }
});

test('welfare overrides only apply to matching sites and contribution months',()=>{
  const base={state_code:'KA',enabled:1,applicable_months:'12',employee_contribution:50};
  const rules={welfare:{MH:{applicable_months:'6,12',employee_contribution:25}}};
  const ka=welfareForSite(base,rules,'Karnataka'), mh=welfareForSite(base,rules,'Maharashtra');
  assert.equal(ka.employee_contribution,50);
  assert.equal(mh.employee_contribution,25);
  assert.equal(isLwfApplicableMonth(ka,6),false);
  assert.equal(isLwfApplicableMonth(mh,6),true);
  assert.equal(isLwfApplicableMonth(mh,12),true);
  assert.throws(()=>welfareForSite(base,rules,null),{status:409});
  assert.equal(welfareForSite(base,null,'MH'),base);
});

test('payroll rejects invalid or repurposed custom field slots',async()=>{
  for(const ptCategorySlot of ['name','cf_10']){
    const q=async sql=>sql.includes('company_settings')?
      [{data:JSON.stringify({payrollStateRules:{ptCategorySlot}})}]:[{label:'Unrelated field'}];
    await assert.rejects(loadPayrollStateRules(q,'company'));
  }
});
