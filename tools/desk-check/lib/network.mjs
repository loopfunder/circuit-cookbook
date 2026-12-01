// Gaussian rational arithmetic. A value is (re + im*i) / den, reduced
// together with a positive denominator. All operations use BigInt.
export const ZERO = [0n, 0n, 1n];
const ONE = [1n, 0n, 1n];
export const isZero = ([re, im]) => re === 0n && im === 0n;
const abs = (n) => n < 0n ? -n : n;

export function exactArithmetic({ reductions = 120000, gcdSteps = 1000000, hexDigits = 1024 } = {}) {
  function gcd(a, b) {
    while (b !== 0n) {
      if (--gcdSteps < 0) throw new Error('too large to verify: arithmetic step budget exhausted');
      [a, b] = [b, a % b];
    }
    return a;
  }

  function reduce(re, im, den) {
    if (--reductions < 0 || [re, im, den].some((n) => abs(n).toString(16).length > hexDigits)) {
      throw new Error('too large to verify: arithmetic budget exhausted');
    }
    if (den === 0n) throw new Error('singular circuit equations');
    if (re === 0n && im === 0n) return ZERO;
    if (den < 0n) [re, im, den] = [-re, -im, -den];
    const d = gcd(gcd(abs(re), abs(im)), den);
    return [re / d, im / d, den / d];
  }

  return {
    add: ([a, b, c], [d, e, f]) => reduce(a * f + d * c, b * f + e * c, c * f),
    sub: ([a, b, c], [d, e, f]) => reduce(a * f - d * c, b * f - e * c, c * f),
    mul: ([a, b, c], [d, e, f]) => reduce(a * d - b * e, a * e + b * d, c * f),
    div: ([a, b, c], [d, e, f]) => reduce(f * (a * d + b * e), f * (b * d - a * e), c * (d * d + e * e)),
  };
}

function admittance({ type, value }, omega) {
  const v = BigInt(value);
  if (type === 'R') return [1n, 0n, v];
  const w = BigInt(omega);
  if (type === 'C') return [0n, w * v, 1000000000n];
  return [0n, -1000000n, w * v];
}

// Caller validates at most five unknowns and seven passive branches. Forward
// and reciprocal output solves share the same elimination (two RHS columns).
export function solveNetwork(data, omega, math, reciprocal = false) {
  const n = Math.max(...data.parts.flatMap(({ a, b }) => [a, b])) - 1;
  const columns = n + (reciprocal ? 2 : 1);
  const matrix = Array.from({ length: n }, () => Array(columns).fill(ZERO));
  for (const p of data.parts) {
    if (p.type === 'V') continue;
    const y = admittance(p, omega);
    for (const [a, b] of [[p.a, p.b], [p.b, p.a]]) {
      if (a < 2) continue;
      const row = matrix[a - 2];
      row[a - 2] = math.add(row[a - 2], y);
      if (b === 1) row[n] = math.add(row[n], y);
      if (b >= 2) row[b - 2] = math.sub(row[b - 2], y);
    }
  }
  if (reciprocal) matrix[data.output - 2][n + 1] = ONE;

  for (let i = 0; i < n; i++) {
    const row = matrix[i];
    // The positive definite resistive part makes every leading principal
    // minor nonzero, so an exact zero here is an invariant failure.
    if (isZero(row[i])) throw new Error('singular circuit equations');
    for (let j = i + 1; j < n; j++) {
      if (isZero(matrix[j][i])) continue;
      const factor = math.div(matrix[j][i], row[i]);
      for (let k = i + 1; k < columns; k++) {
        matrix[j][k] = math.sub(matrix[j][k], math.mul(factor, row[k]));
      }
      matrix[j][i] = ZERO;
    }
  }
  function voltages(rhs, input) {
    const values = [ZERO, input, ...Array(n).fill(ZERO)];
    for (let i = n - 1; i >= 0; i--) {
      let right = matrix[i][rhs];
      for (let j = i + 1; j < n; j++) {
        right = math.sub(right, math.mul(matrix[i][j], values[j + 2]));
      }
      values[i + 2] = math.div(right, matrix[i][i]);
    }
    return values;
  }
  const forward = voltages(n, ONE);
  const adjoint = reciprocal ? voltages(n + 1, ZERO) : null;
  return { voltage: forward[data.output], forward, adjoint };
}

export function compareGain([re, im, den], ppm) {
  const actual = (re * re + im * im) * 1000000000000n;
  const limit = (den * BigInt(ppm)) ** 2n;
  return actual < limit ? -1 : actual > limit ? 1 : 0;
}

// Integer square root for reporting. No display rounding enters a verdict.
export function gainPpm([re, im, den]) {
  const value = (re * re + im * im) * 1000000000000n / (den * den);
  if (value <= 1n) return String(value);
  let estimate = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (let step = 0; step < 32; step++) {
    const next = (estimate + value / estimate) >> 1n;
    if (next >= estimate) return String(estimate);
    estimate = next;
  }
  throw new Error('too large to verify: gain reporting budget exhausted');
}
