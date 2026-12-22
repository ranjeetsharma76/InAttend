import {bankExportAmount} from './statutoryExportAmounts.js';
import {roundExactString} from '../../../shared/finance/exactDecimal.js';

const cents = value => BigInt(roundExactString(value, 2).replace('.', ''));
const conflict = message => Object.assign(new Error(message), {status:409});

// Keep the pay-run beneficiary and work site even after a reassignment or salary revision.
export function snapshotRows(slips) {
  return slips.filter(s => s.status !== 'Hold').map(s => {
    const snap = JSON.parse(s.bank_snapshot_json || '{}');
    return {...s, employee_number:snap.employeeNumber, display_name:snap.displayName,
      email:snap.email, site_name:snap.siteName, site_state:snap.siteState,
      pan_number:snap.panNumber, uan_number:snap.uanNumber, esi_number:snap.esiNumber,
      bank_name:snap.bankName, bank_account_no:String(snap.bankAccountNo || '').trim(),
      bank_ifsc:String(snap.bankIfsc || '').trim().toUpperCase()};
  });
}

export function validDestination(account, ifsc) {
  return Boolean(account && /^[A-Za-z0-9]+$/.test(account) && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc));
}

export function reconcilePayout(run, slips) {
  const rows = slips.filter(s => s.status !== 'Hold' && bankExportAmount(s.net_pay) !== '0.00');
  const total = rows.reduce((sum,s) => sum + cents(s.net_pay), 0n);
  const missing = rows.filter(s => !s.display_name || !s.employee_number || !validDestination(s.bank_account_no,s.bank_ifsc)).length;
  const duplicate = new Set(rows.map(s => s.employee_number)).size !== rows.length;
  const balanced = total === cents(run.total_net_pay);
  const problem = !['Approved','Published'].includes(run.status) ? 'Approve payroll before exporting a payout file.'
    : !rows.length ? 'No positive payments are available.'
    : duplicate ? 'Duplicate employee codes in payout.'
    : !balanced ? 'Payout total differs from the payroll net. Review the pay run.'
    : missing ? 'Check beneficiary, account and IFSC details on ' + missing + ' payslip(s).'
    : '';
  return {count:rows.length, amount:(total/100n)+'.'+String(total%100n).padStart(2,'0'), balanced, missing, problem};
}

export function payoutRows(run, slips) {
  const {problem} = reconcilePayout(run, slips);
  if (problem) throw conflict(problem);
  return slips.filter(s => s.status !== 'Hold' && bankExportAmount(s.net_pay) !== '0.00');
}
