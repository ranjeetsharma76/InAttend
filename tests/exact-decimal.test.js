import test from 'node:test';
import assert from 'node:assert/strict';
import {
  round2Exact,
  round0Exact,
  roundExactString,
  addExact,
  addExactString,
  subExact,
  subExactString,
  mulExact,
  mulExactString,
  divExact,
  divExactString,
  percentOfExact,
  percentOfExactString,
  ceilExact,
  ceilPercentOfExact,
} from '../shared/finance/exactDecimal.js';

test('exact decimal rounding fixes classic IEEE-754 half-cent failures and rejects invalid inputs', () => {
  assert.equal(round2Exact(1.005), 1.01);
  assert.equal(round2Exact('1.005'), 1.01);
  assert.equal(round2Exact(2.675), 2.68);
  assert.equal(round2Exact(35.855), 35.86);
  assert.equal(round2Exact(1.255), 1.26);
  assert.equal(round2Exact(-1.005), -1.01);
  assert.equal(Object.is(round2Exact(-0.001), 0), true);
  assert.equal(round0Exact(2.5), 3);
  assert.equal(round0Exact(-2.5), -3);
  assert.throws(() => round2Exact('not-a-number'), RangeError);
  assert.throws(() => round2Exact(Infinity), RangeError);
  assert.throws(() => divExact(10000, 0, 2), RangeError);
});

test('exact decimal rejects values that pass MAX_SAFE_INTEGER scaled yet lose IEEE-754 precision', () => {
  // 70368744177664 = 2^46; spacing at 2^46 is 2^-6 = 0.015625, so .01 rounds to .02 in binary64.
  assert.throws(() => round2Exact('70368744177664.01'), RangeError);
  assert.throws(() => addExact(['70368744177664.00', '0.01'], 2), RangeError);
  assert.throws(() => subExact('70368744177664.02', '0.01', 2), RangeError);
  assert.throws(() => mulExact('70368744177664.01', '1', 2), RangeError);
  assert.throws(() => divExact('70368744177664.01', '1', 2), RangeError);
  // String-returning helpers remain 100% lossless at arbitrary magnitudes.
  assert.equal(roundExactString('70368744177664.01', 2), '70368744177664.01');
  assert.equal(addExactString(['70368744177664.00', '0.01'], 2), '70368744177664.01');
  assert.equal(subExactString('70368744177664.02', '0.01', 2), '70368744177664.01');
  assert.equal(mulExactString('70368744177664.01', '1', 2), '70368744177664.01');
  assert.equal(percentOfExactString('7036874417766401', '1', 2), '70368744177664.01');
  assert.equal(divExactString('70368744177664.01', '1', 2), '70368744177664.01');
});

test('exact decimal divExact avoids double-rounding and guards safe integer precision', () => {
  // Regression: 1 / 200.0000001 = 0.0049999975... must round to 0.00 (NOT 0.01)
  assert.equal(divExact('1', '200.0000001', 2), 0);
  assert.equal(divExactString('1', '200.0000001', 2), '0.00');
  assert.equal(divExact('1', '200', 2), 0.01);
  assert.equal(divExact('-1', '200', 2), -0.01);
  assert.equal(divExact('-1', '200.0000001', 2), 0);
  // Large integer sums fail closed as Number and stay exact as string
  assert.throws(() => addExact(['9007199254740992', '1'], 0), RangeError);
  assert.equal(addExactString(['9007199254740992', '1'], 0), '9007199254740993');
});

test('exact decimal add/sub/mul/div/percent/ceil eliminate binary float drift', () => {
  assert.equal(addExact([0.1, 0.2]), 0.3);
  assert.equal(addExact(Array(120).fill(0.1)), 12);
  assert.equal(subExact(10.1, 0.2), 9.9);
  assert.equal(subExact(1.005, 0.005), 1);
  assert.equal(mulExact(19.99, 100), 1999);
  assert.equal(divExact(10000, 3, 2), 3333.33);
  assert.equal(percentOfExact(10000, 0.75), 75);
  assert.equal(percentOfExact(15000, 3.25), 487.5);
  assert.equal(percentOfExact(100.5, 1, 2), 1.01);
  assert.equal(ceilExact('150.00000000000001', 0), 151);
  assert.equal(ceilExact(150.0, 0), 150);
  assert.equal(ceilPercentOfExact(20000, 0.75, 0), 150);
  assert.equal(ceilPercentOfExact(14000, 0.75, 0), 105);
  assert.equal(ceilPercentOfExact(14001, 0.75, 0), 106);
  assert.equal(ceilPercentOfExact(16000, 3.25, 0), 520);
});
