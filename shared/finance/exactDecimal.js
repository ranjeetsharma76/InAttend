// Zero-dependency exact decimal arithmetic using BigInt scaled integers.
// Eliminates IEEE-754 binary float rounding errors (e.g. 1.005 -> 1.00, 2.675 -> 2.67,
// 0.1 + 0.2 -> 0.30000000000000004) in payroll, statutory, and leave calculations.

const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const MAX_SAFE_BI = BigInt(Number.MAX_SAFE_INTEGER);

function toDecimalString(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError(`Invalid non-finite decimal value: ${value}`);
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (value === null || value === undefined || value === '') return '0';
  const s = String(value).trim();
  if (!s) return '0';
  return s;
}

function parseExact(value) {
  const s = toDecimalString(value);
  const m = s.match(DECIMAL_RE);
  if (!m) throw new RangeError(`Invalid decimal value: ${JSON.stringify(value)}`);
  const neg = m[1] === '-';
  const intPart = m[2];
  const fracPart = m[3] || '';
  const exp = m[4] ? Number(m[4]) : 0;
  let digits = BigInt(intPart + fracPart);
  let fracLen = fracPart.length - exp;
  if (fracLen < 0) {
    digits *= 10n ** BigInt(-fracLen);
    fracLen = 0;
  }
  if (neg && digits !== 0n) digits = -digits;
  return { digits, fracLen };
}

function assertScale(scale) {
  if (!Number.isInteger(scale) || scale < 0 || scale > 18) {
    throw new RangeError(`Invalid decimal scale: ${scale}`);
  }
}

function roundScaled(digits, fromFrac, toScale) {
  assertScale(toScale);
  if (fromFrac === toScale) return digits;
  if (fromFrac < toScale) return digits * (10n ** BigInt(toScale - fromFrac));
  const drop = fromFrac - toScale;
  const factor = 10n ** BigInt(drop);
  const neg = digits < 0n;
  const abs = neg ? -digits : digits;
  const q = abs / factor;
  const r = abs % factor;
  // Exact half-away-from-zero without floating-point or guard-digit double rounding.
  const rounded = r * 2n >= factor ? q + 1n : q;
  return neg ? -rounded : rounded;
}

function scaledToString(scaled, scale) {
  if (scaled === 0n) return scale === 0 ? '0' : `0.${'0'.repeat(scale)}`;
  const neg = scaled < 0n;
  const absStr = (neg ? -scaled : scaled).toString();
  if (scale === 0) return `${neg ? '-' : ''}${absStr}`;
  const padded = absStr.padStart(scale + 1, '0');
  return `${neg ? '-' : ''}${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
}

function fromScaled(scaled, scale) {
  if (scaled === 0n) return 0;
  const abs = scaled < 0n ? -scaled : scaled;
  if (abs > MAX_SAFE_BI) {
    throw new RangeError(`Exact decimal result exceeds Number.MAX_SAFE_INTEGER precision: ${scaledToString(scaled, scale)}`);
  }
  if (scale === 0) return Number(scaled);
  const text = scaledToString(scaled, scale);
  const num = Number(text);
  // Reject values (e.g. 70368744177664.01) that pass the scaled MAX_SAFE_INTEGER check
  // yet silently round in IEEE-754 binary64 (to 70368744177664.02).
  const rt = parseExact(num);
  if (rt.fracLen > scale || roundScaled(rt.digits, rt.fracLen, scale) !== scaled) {
    throw new RangeError(`Exact decimal result cannot be represented losslessly as a JS Number: ${text}`);
  }
  return num;
}

/** Convert to a number only if its decimal value survives the conversion. */
export function decimalToNumberExact(value) {
  const original = parseExact(value);
  const result = Number(toDecimalString(value));
  if (!Number.isFinite(result)) throw new RangeError('Decimal value cannot be represented as a finite number.');
  const converted = parseExact(result);
  const scale = Math.max(original.fracLen, converted.fracLen);
  if (original.digits * (10n ** BigInt(scale - original.fracLen)) !== converted.digits * (10n ** BigInt(scale - converted.fracLen))) {
    throw new RangeError('Decimal value cannot be represented losslessly as a JS Number.');
  }
  return result;
}

/** Exact half-away-from-zero rounding to `scale` decimal places. */
export function roundExact(value, scale = 2) {
  const { digits, fracLen } = parseExact(value);
  return fromScaled(roundScaled(digits, fracLen, scale), scale);
}

/** Exact half-away-from-zero rounding returning a lossless fixed-scale decimal string. */
export function roundExactString(value, scale = 2) {
  const { digits, fracLen } = parseExact(value);
  return scaledToString(roundScaled(digits, fracLen, scale), scale);
}

export const round2Exact = value => roundExact(value, 2);
export const round0Exact = value => roundExact(value, 0);

function addScaled(values, scale) {
  assertScale(scale);
  let maxFrac = scale;
  const parsed = values.map(v => {
    const p = parseExact(v);
    if (p.fracLen > maxFrac) maxFrac = p.fracLen;
    return p;
  });
  let sum = 0n;
  for (const p of parsed) sum += p.digits * (10n ** BigInt(maxFrac - p.fracLen));
  return roundScaled(sum, maxFrac, scale);
}

/** Exact addition of decimal values rounded once at `scale` decimals (throws if exceeding safe integer precision). */
export function addExact(values, scale = 2) {
  return fromScaled(addScaled(values, scale), scale);
}

/** Exact addition returning a lossless fixed-scale decimal string (supports arbitrary integer magnitudes). */
export function addExactString(values, scale = 2) {
  return scaledToString(addScaled(values, scale), scale);
}

/** Exact subtraction (a - b) rounded to `scale` decimals. */
export function subExact(a, b, scale = 2) {
  const pa = parseExact(a), pb = parseExact(b);
  const maxFrac = Math.max(scale, pa.fracLen, pb.fracLen);
  const diff = pa.digits * (10n ** BigInt(maxFrac - pa.fracLen)) - pb.digits * (10n ** BigInt(maxFrac - pb.fracLen));
  return fromScaled(roundScaled(diff, maxFrac, scale), scale);
}

/** Exact subtraction returning a lossless fixed-scale decimal string. */
export function subExactString(a, b, scale = 2) {
  const pa = parseExact(a), pb = parseExact(b);
  const maxFrac = Math.max(scale, pa.fracLen, pb.fracLen);
  const diff = pa.digits * (10n ** BigInt(maxFrac - pa.fracLen)) - pb.digits * (10n ** BigInt(maxFrac - pb.fracLen));
  return scaledToString(roundScaled(diff, maxFrac, scale), scale);
}

/** Exact multiplication (a * b) rounded to `scale` decimals. */
export function mulExact(a, b, scale = 2) {
  const pa = parseExact(a), pb = parseExact(b);
  return fromScaled(roundScaled(pa.digits * pb.digits, pa.fracLen + pb.fracLen, scale), scale);
}

/** Exact multiplication returning a lossless fixed-scale decimal string. */
export function mulExactString(a, b, scale = 2) {
  const pa = parseExact(a), pb = parseExact(b);
  return scaledToString(roundScaled(pa.digits * pb.digits, pa.fracLen + pb.fracLen, scale), scale);
}

/** Exact percentage calculation: (base * percent / 100) rounded to `scale` decimals. */
export function percentOfExact(base, percent, scale = 2) {
  const pb = parseExact(base), pp = parseExact(percent);
  return fromScaled(roundScaled(pb.digits * pp.digits, pb.fracLen + pp.fracLen + 2, scale), scale);
}

/** Exact percentage returning a lossless fixed-scale decimal string. */
export function percentOfExactString(base, percent, scale = 2) {
  const pb = parseExact(base), pp = parseExact(percent);
  return scaledToString(roundScaled(pb.digits * pp.digits, pb.fracLen + pp.fracLen + 2, scale), scale);
}

function divScaled(a, b, scale) {
  assertScale(scale);
  const pa = parseExact(a), pb = parseExact(b);
  if (pb.digits === 0n) throw new RangeError('Division by zero in exact decimal calculation.');
  // Single-step integer division at exact target scale: eliminates guard-digit double rounding.
  const shift = scale + pb.fracLen - pa.fracLen;
  const num = shift >= 0 ? pa.digits * (10n ** BigInt(shift)) : pa.digits;
  const den = shift >= 0 ? pb.digits : pb.digits * (10n ** BigInt(-shift));
  const neg = (num < 0n) !== (den < 0n);
  const absNum = num < 0n ? -num : num;
  const absDen = den < 0n ? -den : den;
  const q = absNum / absDen;
  const r = absNum % absDen;
  const rounded = r * 2n >= absDen ? q + 1n : q;
  return rounded === 0n ? 0n : (neg ? -rounded : rounded);
}

/** Exact single-step division (a / b) rounded half-away-from-zero to `scale` decimals. */
export function divExact(a, b, scale = 2) {
  return fromScaled(divScaled(a, b, scale), scale);
}

/** Multiply and divide exactly, rounding only once at the final scale. */
export function mulDivExact(a, b, divisor, scale = 2) {
  return productDivExact([a, b], divisor, scale);
}

/** Multiply decimal factors and divide, rounding only the final result. */
export function productDivExact(values, divisor, scale = 2) {
  const productParts = values.map(parseExact);
  const digits = productParts.reduce((product, value) => product * value.digits, 1n);
  const fractionalDigits = productParts.reduce((sum, value) => sum + value.fracLen, 0);
  const product = scaledToString(digits, fractionalDigits);
  return fromScaled(divScaled(product, divisor, scale), scale);
}

/** Exact single-step division returning a lossless fixed-scale decimal string. */
export function divExactString(a, b, scale = 2) {
  return scaledToString(divScaled(a, b, scale), scale);
}

/** Exact ceiling toward +Infinity to `scale` decimals (e.g. statutory ESI ceiling). */
export function ceilExact(value, scale = 0) {
  assertScale(scale);
  const { digits, fracLen } = parseExact(value);
  if (fracLen <= scale) return fromScaled(digits * (10n ** BigInt(scale - fracLen)), scale);
  const factor = 10n ** BigInt(fracLen - scale);
  const q = digits / factor;
  const r = digits % factor;
  const ceiled = r > 0n ? q + 1n : q;
  return fromScaled(ceiled, scale);
}

/** Exact percentage rounded UP toward +Infinity to `scale` decimals (e.g. ESI 0.75% / 3.25%). */
export function ceilPercentOfExact(base, percent, scale = 0) {
  assertScale(scale);
  const pb = parseExact(base), pp = parseExact(percent);
  const num = pb.digits * pp.digits;
  const fracLen = pb.fracLen + pp.fracLen + 2;
  if (fracLen <= scale) return fromScaled(num * (10n ** BigInt(scale - fracLen)), scale);
  const factor = 10n ** BigInt(fracLen - scale);
  const q = num / factor;
  const r = num % factor;
  return fromScaled(r > 0n ? q + 1n : q, scale);
}
