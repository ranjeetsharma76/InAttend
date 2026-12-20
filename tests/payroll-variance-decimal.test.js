import test from 'node:test';
import assert from 'node:assert/strict';
import { netPayVariance } from '../server/modules/payroll/payrollVariance.js';

test('publish variance threshold is exact at fifty percent', () => {
  assert.deepEqual(netPayVariance('0.15', '0.10'), { exceedsThreshold: true, percent: 50 });
  assert.deepEqual(netPayVariance('0.1499', '0.10'), { exceedsThreshold: false, percent: 50 });
  assert.deepEqual(netPayVariance('0.05', '0.10'), { exceedsThreshold: true, percent: 50 });
  assert.equal(netPayVariance('100', '0'), null);
  assert.throws(() => netPayVariance('1', '70368744177664.01'), RangeError);
});
