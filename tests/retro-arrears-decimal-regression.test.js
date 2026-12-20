import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRetroArrearsPreview } from '../server/compensation-revisions.js';

const q = async () => [{ period: '2026-01', calendar_days: 30, lop_days: 0 }];
const current = { monthlyGross: '1000', basicMonthly: '400' };
const policy = { calculationBasis: 'statutory_ceiling', wageCeiling: 15000 };

test('mid-month retroactive arrears round the exact proration once', async () => {
  const rows = await calculateRetroArrearsPreview(q, 'c', 'e', '2026-01-16', current,
    { monthlyGross: '1001', basicMonthly: '400' }, {}, 'basic', policy);
  assert.deepEqual(rows, [{ sourcePeriod: '2026-01', earningsDelta: 1, pfDelta: 0, tdsDelta: 0, netDelta: 1 }]);
});

test('retroactive arrears reject a salary value that loses decimal precision', async () => {
  await assert.rejects(calculateRetroArrearsPreview(q, 'c', 'e', '2026-01-16', current,
    { monthlyGross: '70368744177664.01', basicMonthly: '400' }, {}, 'basic', policy), RangeError);
});
