import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotRows, payoutRows, reconcilePayout} from '../server/modules/payroll/payout.js';

const run = {status:'Published', total_net_pay:'123.45'};
const snapshot = {employeeNumber:'D1', displayName:'Synthetic Employee', bankAccountNo:'00000001',
  bankIfsc:'hdfc0000000', siteName:'Main', siteState:'KA'};
const slip = {status:'Published', net_pay:'123.45', bank_snapshot_json:JSON.stringify(snapshot)};
const active = snapshotRows([slip])[0];

test('payment reconciliation uses saved bank and site data and excludes holds and zero amounts', () => {
  const rows = snapshotRows([{...slip,bank_account_no:'different',site_state:'MH'},
    {...slip,status:'Hold'}, {...slip,net_pay:'0'}]);
  const [payment] = payoutRows(run,rows);
  assert.equal(payment.site_state,'KA');
  assert.equal(payment.bank_account_no,'00000001');
  assert.equal(payment.bank_ifsc,'HDFC0000000');
  assert.deepEqual(reconcilePayout(run, rows), {count:1, amount:'123.45', balanced:true, missing:0, problem:''});
});

test('bank payout rejects drafts, incomplete beneficiaries, duplicates and even a one-paise mismatch', () => {
  for (const [header, rows] of [
    [{...run,status:'Draft'},[active]],
    [run,[{...active,bank_account_no:''}]],
    [run,[{...active,bank_ifsc:'INVALID'}]],
    [run,[{...active,net_pay:'123.44'}]],
    [{...run,total_net_pay:'246.90'},[active,active]],
    [{...run,total_net_pay:'0.00'},[{...active,net_pay:'-1.00'}]],
    [run,[{...active,status:'Hold'}]],
  ]) assert.throws(()=>payoutRows(header,rows), {status:409});
});

test('bank reconciliation preserves paise across multiple payments and large totals', () => {
  const rows = [{...active,net_pay:'70368744177664.01'}, {...active,employee_number:'D2',net_pay:'0.09'}];
  const header = {status:'Approved', total_net_pay:'70368744177664.10'};
  assert.equal(payoutRows(header,rows).length,2);
  assert.equal(reconcilePayout(header,rows).amount,header.total_net_pay);
});
