import { decimalToNumberExact, mulExact, productDivExact, subExact } from '../../../shared/finance/exactDecimal.js';

// Keep the publish threshold exact; round only the percentage shown to a reviewer.
export function netPayVariance(current, previous) {
  const prior = decimalToNumberExact(previous ?? 0);
  if (prior <= 0) return null;
  const difference = Math.abs(subExact(current ?? 0, prior, 6));
  return {
    exceedsThreshold: difference >= mulExact(prior, '0.5', 6),
    percent: productDivExact([difference, 100], prior, 0),
  };
}
