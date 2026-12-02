import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as desk from '../tools/desk-check/circuit.mjs';

const standard = { R: [100, 220, 470, 1000, 2200, 4700, 10000], C: [10, 100, 1000], L: [1000, 10000] };
const part = (type, a, b, value) => ({ type, a, b, value });
const source = { type: 'V', a: 1, b: 0 };
const circuit = (...passives) => ({
  id: 'e004', title: 'Bench example', purpose: 'Set the output voltage for a single input.',
  output: 2, parts: [source, ...passives],
});
const divider = (min = 490000, max = 510000) => ({
  max_parts: 8, allowed: { R: standard.R, C: [], L: [] },
  target: { kind: 'divider', min_ppm: min, max_ppm: max },
});
const filter = (pass = 900000, stop = 200000) => ({
  max_parts: 8, allowed: standard,
  target: { kind: 'low-pass', pass_omega: 100, pass_min_ppm: pass, stop_omega: 100000, stop_max_ppm: stop },
});
const check = (data, spec = divider(), options = {}) => desk.checkCircuit(
  typeof data === 'string' ? data : JSON.stringify(data), { expectedId: 'e004', spec, ...options },
);
const balanced = circuit(part('R', 1, 2, 1000), part('R', 2, 0, 1000));
const rc = circuit(part('R', 1, 2, 1000), part('C', 2, 0, 1000));

test('exact divider acceptance is inclusive at both limits', () => {
  assert.equal(typeof desk.checkCircuit, 'function');
  assert.equal(check(balanced, divider(500000, 500000)).ok, true);
  assert.match(check(balanced, divider(500001, 500001)).errors[0], /divider/);
  assert.match(check(balanced, divider(499999, 499999)).errors[0], /divider/);
});

test('a true RC low-pass passes and inverted frequency demands fail', () => {
  assert.equal(check(rc, filter()).ok, true);
  assert.match(check(rc, filter(999999)).errors[0], /passband/);
  assert.match(check(rc, filter(900000, 9000)).errors[0], /stopband/);
});

test('rejects ambiguous and extraneous JSON without executing or embedding it', () => {
  const json = JSON.stringify(balanced);
  for (const [data, reason] of [
    [json.replace('"id":', '"id":"e004","\\u0069d":'), /duplicate key/],
    [json.replace('"id":', '"__proto__":{},"id":'), /forbidden key/],
    [json + '{}', /trailing/],
    [json + ' '.repeat(4096), /4096/],
    ['['.repeat(5) + ']'.repeat(5), /nesting/],
    [json.replace('"value":1000', '"value":1000.00000000000001'), /integer/],
    [json.replace('"value":1000', '"value":1e3'), /integer/],
    [{ ...balanced, voltage: 5 }, /exact fields/],
    [{ ...balanced, id: 'e005' }, /slot/],
    [{ ...balanced, purpose: '   ' }, /purpose/],
    [{ ...balanced, title: 'A'.repeat(61) }, /title/],
    [{ ...balanced, title: '<script>alert(1)</script>' }, /title/],
    [{ ...balanced, purpose: 'see https://example.com' }, /purpose/],
    [{ ...balanced, purpose: 'a\u202eb' }, /purpose/],
    [{ ...balanced, output: '2' }, /output/],
    [{ ...balanced, output: 1 }, /output/],
    [{ ...balanced, output: 3 }, /output/],
    [{ ...balanced, parts: [] }, /parts/],
    [{ ...balanced, parts: [...balanced.parts, { ...source, value: 5 }] }, /fields/],
    [{ ...balanced, parts: balanced.parts.slice(1) }, /parts|source/],
    [{ ...balanced, parts: [...balanced.parts, source] }, /source/],
    [{ ...balanced, parts: [{ ...source, a: 0, b: 1 }, ...balanced.parts.slice(1)] }, /source/],
    [circuit(part('R', 1, 2, 91), part('R', 2, 0, 1000)), /allowed/],
    [circuit(part('R', 1, 2, 0), part('R', 2, 0, 1000)), /allowed/],
    [circuit(part('R', 1, 7, 1000), part('R', 2, 0, 1000)), /node/],
    [circuit(part('R', 2, 2, 1000), part('R', 2, 0, 1000)), /shorted/],
    [circuit(part('R', 1, 2, 1000), part('R', 2, 4, 1000), part('R', 4, 0, 1000)), /consecutive/],
    [circuit(part('R', 1, 2, 1000), part('R', 2, 0, 1000), part('R', 3, 4, 1000)), /floating/],
    [circuit(part('R', 1, 2, 1000), part('R', 2, 0, 1000), part('R', 0, 1, 1000)), /unused/],
    [circuit(part('R', 1, 2, 1000), part('R', 2, 0, 1000), part('R', 2, 3, 1000)), /unused/],
  ]) {
    const result = check(data);
    assert.equal(result.ok, false, reason.source);
    assert.match(result.errors[0], reason);
  }
});

test('a balanced bridge has an electrically unused fifth resistor', () => {
  const bridge = circuit(part('R', 1, 2, 1000), part('R', 2, 0, 1000), part('R', 1, 3, 1000),
    part('R', 3, 0, 1000), part('R', 2, 3, 1000));
  assert.match(check(bridge).errors[0], /unused.*part 6/);
});

test('copies ignore labels, passive direction, part order and text, but preserve the output role', () => {
  const original = circuit(part('R', 1, 3, 1000), part('R', 3, 2, 1000), part('R', 2, 0, 1000));
  const copy = { ...original, title: 'Relabelled', output: 3, parts: [
    part('R', 0, 3, 1000), part('R', 3, 2, 1000), source, part('R', 2, 1, 1000),
  ] };
  const existing = [{ name: 'e001.json', key: desk.canonicalKey(original) }];
  assert.equal(desk.canonicalKey(original), desk.canonicalKey(copy));
  assert.notEqual(desk.canonicalKey(original), desk.canonicalKey({ ...original, output: 3 }));
  assert.match(check(copy, divider(300000, 400000), { existing }).errors[0], /circuits\/e001.json/);
});

// Independent oracle. Clear all branch denominators with a product, form a
// Gaussian-integer matrix, then enumerate the adjugate by Leibniz expansion.
// No Gaussian elimination, reduced fractions, derivative or probe grid from
// the checker is used. Changing a branch admittance by 2 tests relevance.
const plus = ([a, b], [c, d]) => [a + c, b + d];
const times = ([a, b], [c, d]) => [a * c - b * d, a * d + b * c];
const neg = ([a, b]) => [-a, -b];
const norm2 = ([a, b]) => a * a + b * b;
function determinant(matrix) {
  if (matrix.length === 0) return [1n, 0n];
  return matrix[0].reduce((sum, cell, j) => {
    const minor = matrix.slice(1).map((row) => row.filter((_, col) => col !== j));
    const term = times(cell, determinant(minor));
    return plus(sum, j % 2 ? neg(term) : term);
  }, [0n, 0n]);
}

function oracle(data, w, doubled = -1) {
  const omega = BigInt(w);
  const branches = data.parts.filter((p) => p.type !== 'V').map(({ type, a, b, value }, i) => {
    const v = BigInt(value);
    const multiplier = i === doubled ? 2n : 1n;
    if (type === 'R') return { a, b, y: [multiplier, 0n], d: v };
    if (type === 'C') return { a, b, y: [0n, multiplier * omega * v], d: 1000000000n };
    return { a, b, y: [0n, -multiplier * 1000000n], d: v * omega };
  });
  const n = Math.max(...branches.map(({ a, b }) => Math.max(a, b))) - 1;
  const scale = branches.reduce((product, p) => product * p.d, 1n);
  const emptyRow = () => Array.from({ length: n }, () => [0n, 0n]);
  const matrix = Array.from({ length: n }, emptyRow);
  const source = emptyRow();
  // Build using branch incidence outer products, rather than node stamping.
  for (const { a, b, y, d } of branches) {
    const weight = times(y, [scale / d, 0n]);
    const incidence = (node) => BigInt(Number(a === node) - Number(b === node));
    for (let row = 0; row < n; row++) {
      source[row] = plus(source[row], times(weight, [-incidence(row + 2) * incidence(1), 0n]));
      for (let col = 0; col < n; col++) {
        matrix[row][col] = plus(matrix[row][col], times(weight, [incidence(row + 2) * incidence(col + 2), 0n]));
      }
    }
  }
  const numerator = determinant(matrix.map((row, i) => row.map((v, j) => j === data.output - 2 ? source[i] : v)));
  return [numerator, determinant(matrix)];
}

function oracleVerdict(data, spec) {
  const t = spec.target;
  const dc = t.kind === 'divider';
  const exactCompare = (w, ppm) => {
    const [num, den] = oracle(data, w);
    return norm2(num) * 1000000n ** 2n - norm2(den) * BigInt(ppm) ** 2n;
  };
  const targets = dc ? exactCompare(0, t.min_ppm) >= 0n && exactCompare(0, t.max_ppm) <= 0n
    : exactCompare(t.pass_omega, t.pass_min_ppm) >= 0n && exactCompare(t.stop_omega, t.stop_max_ppm) <= 0n;
  if (!targets) return false;
  const different = ([[a, b], [c, d]], [[e, f], [g, h]]) => (
    norm2(plus(times([a, b], [g, h]), neg(times([e, f], [c, d])))) > 0n
  );
  const frequencies = dc ? [0] : [3, 83, 733, 1723, 5119, 8309, 17293, 50021, 98297, 720511, 3524483, 5924651, 21371203];
  const samples = frequencies.map((w) => oracle(data, w));
  return data.parts.slice(1).every((_, i) => frequencies.some((w, j) => different(samples[j], oracle(data, w, i))));
}

test('800 generated exact judgements agree with an independent determinant-and-perturbation oracle', () => {
  let seed = 0xba5ed123;
  const next = (max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 13) % max;
  };
  const kit = {...standard, R:[68,150,330,680,68000,330000,680000]};
  const p = (type, a, b) => part(type, a, b, kit[type][next(kit[type].length)]);
  let accepted = 0;
  for (let i = 0; i < 800; i++) {
    const kind = i % 8;
    const shapes = [
      () => [p('R', 1, 2), p('R', 2, 0)],
      () => [p('R', 1, 2), p('R', 2, 0), p('R', 1, 3), p('R', 3, 0), p('R', 2, 3)],
      () => [p('R', 1, 2), p('R', 2, 0), p('R', 2, 3)],
      () => [p('R', 1, 2), p('C', 2, 0)],
      () => [p('C', 1, 2), p('R', 2, 0)],
      () => [p('R', 1, 3), p('R', 3, 2), p('C', 3, 0), p('C', 2, 0)],
      () => [p('R', 1, 3), p('L', 3, 2), p('R', 2, 0), p('C', 2, 0)],
      () => [p('R', 1, 3), p('R', 3, 2), p('C', 3, 0), p('L', 2, 0), p('C', 1, 2)],
    ];
    const data = circuit(...shapes[kind]());
    const spec = kind <= 2 ? divider(100000 + 100000 * next(4), 500000 + 100000 * next(5))
      : filter(400000 + 50000 * next(12), 10000 + 30000 * next(12));
    spec.allowed = {...spec.allowed, R:kit.R};
    if (kind === 4 || kind === 7) {
      spec.target.kind = 'high-pass';
      [spec.target.pass_omega, spec.target.stop_omega] = [spec.target.stop_omega, spec.target.pass_omega];
    }
    const expected = oracleVerdict(data, spec);
    const result = check(data, spec);
    assert.equal(result.ok, expected, JSON.stringify({ i, data, spec, result }));
    accepted += Number(expected);
  }
  assert.ok(accepted > 150 && accepted < 650, `expected positives and negatives, got ${accepted} positives`);
});

test('budget exhaustion rejects instead of skipping verification', () => {
  for (const arithmeticLimits of [{ reductions: 0 }, { gcdSteps: 0 }, { hexDigits: 0 }]) {
    assert.match(check(balanced, divider(), { arithmeticLimits }).errors[0], /too large to verify/);
  }
  assert.match(check(balanced, divider(), { existing: Array(34).fill({}) }).errors[0], /too large to verify/);
});

test('missing or malformed base targets, over-cap parts, invalid part types and values fail closed', () => {
  for (const spec of [{}, { ...divider(), max_parts: 20 }, { ...divider(), max_parts: 2 },
    { ...divider(), allowed: { ...standard, R: [100, 100] } }, { ...divider(), allowed: { ...standard, R: [99] } },
    { ...divider(), allowed: { ...standard, L: [] } }, divider(900000, 700000), filter(400, 900000),
    { ...filter(), target: { ...filter().target, stop_omega: 1 } }]) {
    assert.match(check(balanced, spec).errors[0], /item spec/);
  }
  assert.match(check({ ...balanced, parts: [...balanced.parts, ...balanced.parts, ...balanced.parts] }).errors[0], /parts/);
  assert.match(check(circuit(part('D', 1, 2, 1000), part('R', 2, 0, 1000))).errors[0], /part 2/);
  assert.match(check(circuit(part('R', 1, 2, '1000'), part('R', 2, 0, 1000))).errors[0], /allowed/);
  assert.match(check(rc).errors[0], /allowed/);
});

test('an undamped island and an AC dummy branch are rejected even if the target response is elsewhere', () => {
  const floating = { ...rc, parts: [...rc.parts, part('L', 2, 3, 1000), part('C', 3, 0, 1000)] };
  assert.match(check(floating, filter()).errors[0], /floating/);
  const dummy = { ...rc, parts: [...rc.parts, part('R', 0, 3, 1000), part('L', 3, 0, 1000)] };
  assert.match(check(dummy, filter()).errors[0], /unused/);
});

test('a balanced AC bridge is unused across frequencies and reactive parallel branches matter', () => {
  const bridge = { ...rc, parts: [...rc.parts, part('R', 1, 3, 1000), part('C', 3, 0, 1000), part('L', 2, 3, 1000)] };
  assert.match(check(bridge, filter()).errors[0], /unused.*part 6/);
  const parallel = { ...rc, parts: [...rc.parts, part('C', 2, 0, 100)] };
  assert.equal(check(parallel, filter()).ok, true);
});

test('exact AC comparison honors a Pythagorean magnitude at the pass and stop boundaries', () => {
  const pass = filter(800000);
  pass.target.pass_omega = 750; // |1/(1 + 0.75i)| = 4/5.
  assert.equal(check(rc, pass).ok, true);
  pass.target.pass_min_ppm++;
  assert.match(check(rc, pass).errors[0], /passband/);
  const stop = filter(850000, 800000);
  stop.target.stop_omega = 750;
  assert.equal(check(rc, stop).ok, true);
  stop.target.stop_max_ppm--;
  assert.match(check(rc, stop).errors[0], /stopband/);
});

test('all 24 permutations at the maximum node count produce the same graph key', () => {
  const original = {
    ...circuit(part('R', 1, 2, 680), part('R', 2, 3, 1000), part('R', 3, 4, 2200),
      part('R', 4, 5, 10000), part('R', 5, 6, 10000), part('C', 3, 0, 100), part('C', 6, 0, 10)),
    output: 6,
  };
  const spec = filter(750000, 10000);
  spec.allowed = {...standard, R:[...standard.R,680]};
  const text = JSON.stringify(original);
  const limit = text + ' '.repeat(4096 - Buffer.byteLength(text));
  assert.equal(check(limit, spec).ok, true);
  assert.match(check(limit + ' ', spec).errors[0], /4096/);
  const key = desk.canonicalKey(original);
  function permutations(list) {
    return list.length ? list.flatMap((value) => permutations(list.filter((other) => other !== value))
      .map((tail) => [value, ...tail])) : [[]];
  }
  const all = permutations([2, 3, 4, 5]);
  assert.equal(all.length, 24);
  for (const renumbering of all) {
    const names = [0, 1, ...renumbering, 6];
    const copy = { ...original, parts: original.parts.toReversed().map((p) =>
      p.type === 'V' ? p : { ...p, a: names[p.b], b: names[p.a] }) };
    assert.equal(desk.canonicalKey(copy), key);
  }
  const different = { ...original, parts: original.parts.map((p, i) => i === 3 ? { ...p, value: 470 } : p) };
  assert.notEqual(desk.canonicalKey(different), key);
});
