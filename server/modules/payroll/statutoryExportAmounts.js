import { ceilExact, ceilPercentOfExact, round0Exact, roundExactString } from '../../../shared/finance/exactDecimal.js';

// Monetary CSV fields remain decimal strings from input through formatting.
export function bankExportAmount(value) {
  const amount = roundExactString(value ?? 0, 2);
  return amount.startsWith('-') ? '0.00' : amount;
}

export function esicExportAmounts({ gross, employeeContribution, employerContribution }) {
  const roundedGross = round0Exact(gross ?? 0);
  const employee = ceilExact(employeeContribution ?? 0);
  // Preserve the existing fallback for a missing or numeric-zero employer amount.
  const employer = employerContribution
    ? ceilExact(employerContribution)
    : ceilPercentOfExact(roundedGross, 3.25);
  return { gross: roundedGross, employee, employer };
}
