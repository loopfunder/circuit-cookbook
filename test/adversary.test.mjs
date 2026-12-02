import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactArithmetic } from '../tools/desk-check/lib/network.mjs';
import { evaluateGate } from '../tools/desk-check/gate.mjs';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonicalKey,
  checkCircuit,
  loadExistingKeys,
  loadSpec,
  parseCircuitData,
} from '../tools/desk-check/circuit.mjs';

const V = { type: 'V', a: 1, b: 0 };
const edge = (type, a, b, value) => ({ type, a, b, value });
const recipe = (parts, output = 2) => ({
  id: 'e004',
  title: 'Reference',
  purpose: 'Read the output.',
  output,
  parts: [V, ...parts],
});
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const seedIds = ['e001', 'e002', 'e003'];
const run = (data, spec, extra) =>
  checkCircuit(JSON.stringify(data), { expectedId: data.id, spec, ...extra });

// The two-root forest form of Kirchhoff's theorem. Each internal node belongs
// to exactly one rail's tree. Its voltage is the fraction of forest weight
// in which it belongs to the input tree. Keep polynomials in s, shifting
// each edge admittance by one power of s (all forests have the same size).
// Clear the edge denominators by multiplying EVERY forest by their product.
function forestTransfer(parts, output) {
  const edges = parts.filter((p) => p.type !== 'V');
  const nodes = 1 + Math.max(...edges.flatMap((p) => [p.a, p.b]), 1);
  const total = Array(2 * edges.length + 1).fill(0n);
  const hot = [...total];
  for (let mask = 0; mask < 2 ** edges.length; ++mask) {
    const tree = Array.from({ length: nodes }, (_, i) => i);
    let count = 0, power = 0, weight = 1n;
    for (const [i, p] of edges.entries()) {
      const v = BigInt(p.value);
      const denom = p.type === 'C' ? 1000000000n : v;
      if (!(mask & (1 << i))) {
        weight *= denom;
        continue;
      }
      const from = tree[p.a], to = tree[p.b];
      if (from === to) {
        weight = 0n;
        break;
      }
      for (let k = 0; k < nodes; k++) if (tree[k] === from) tree[k] = to;
      count++;
      power += { R: 1, C: 2, L: 0 }[p.type];
      weight *= p.type === 'L' ? 1000000n : p.type === 'C' ? v : 1n;
    }
    if (count !== nodes - 2 || tree[0] === tree[1]) continue;
    total[power] += weight;
    if (tree[output] === tree[1]) hot[power] += weight;
  }
  return { hot, total };
}

function product(a, b) {
  const result = Array(a.length + b.length - 1).fill(0n);
  for (const [i, x] of a.entries()) for (const [j, y] of b.entries()) result[i + j] += x * y;
  return result;
}

function norm(coefficients, omega) {
  let re = 0n, im = 0n;
  for (const c of coefficients.toReversed()) {
    [re, im] = [c - BigInt(omega) * im, BigInt(omega) * re];
  }
  return re * re + im * im;
}

function oracle(data, target) {
  const { parts, output } = data;
  // Independent connectivity test: remove reactive edges and flood from
  // each internal node individually until reaching a rail.
  const nodes = new Set(parts.flatMap((p) => [p.a, p.b]));
  for (const start of nodes) {
    const seen = new Set([start]);
    for (const n of seen) {
      for (const p of parts) {
        if (p.type !== 'R') continue;
        if (n === p.a) seen.add(p.b);
        if (n === p.b) seen.add(p.a);
      }
    }
    if (!seen.has(0) && !seen.has(1)) return null;
  }
  const base = forestTransfer(parts, output);
  for (const [i, p] of parts.entries()) {
    if (p.type === 'V') continue;
    // Transfer is fractional linear in one admittance. One finite change
    // detects dependence exactly by a polynomial identity, with no probes.
    const changed = forestTransfer(parts.with(i, { ...p, value: 2 * p.value }), output);
    const left = product(base.hot, changed.total), right = product(base.total, changed.hot);
    if (left.every((v, k) => v === right[k])) return null;
  }
  const dc = target.kind === 'divider';
  const points = dc ? [[0, target.min_ppm, target.max_ppm]] : [
    [target.pass_omega, target.pass_min_ppm, null],
    [target.stop_omega, 0, target.stop_max_ppm],
  ];
  const measurements = [];
  for (const [omega, min, max] of points) {
    // At DC all edges in this family are R, so the uniform power of s
    // cancels. Evaluating the constant ratio at s=j gives the DC gain.
    const num = 1000000000000n * norm(base.hot, omega || 1);
    const den = norm(base.total, omega || 1);
    assert.ok(den > 0n);
    if (num < den * BigInt(min) ** 2n || (max !== null && num > den * BigInt(max) ** 2n)) return null;
    let low = 0n, high = 1n;
    while (high * high * den <= num) high *= 2n;
    while (low + 1n < high) {
      const mid = (low + high) / 2n;
      if (mid * mid * den <= num) low = mid;
      else high = mid;
    }
    measurements.push({ omega, ppm: String(low) });
  }
  return measurements;
}

const allowed = {
  R: [10, 100, 1000, 10000, 1000000],
  C: [1, 100, 1000, 100000],
  L: [1, 1000, 10000, 1000000],
};
const dcSpec = {
  max_parts: 8,
  allowed: { ...allowed, C: [], L: [] },
  target: { kind: 'divider', min_ppm: 1, max_ppm: 999999 },
};
const filterSpec = (high = false) => ({
  max_parts: 8,
  allowed,
  target: {
    kind: high ? 'high-pass' : 'low-pass',
    pass_omega: high ? 1000000000 : 1,
    stop_omega: high ? 1 : 1000000000,
    pass_min_ppm: 500000,
    stop_max_ppm: 499999,
  },
});

test('960 generated circuits agree with a symbolic spanning-forest reference', (t) => {
  let state = 123456789;
  function pick(list) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return list[Math.floor((state / 2 ** 32) * list.length)];
  }
  // Every sampled resistor belongs to the bench kit outside the commissions.
  const kit = {...allowed, R:[10,68,680,68000,680000]};
  const counts = [[0, 0], [0, 0], [0, 0]];
  for (let i = 0; i < 960; i++) {
    const kind = i % 3, spec = kind === 0 ? {...dcSpec} : filterSpec(kind === 2);
    spec.allowed = kind === 0 ? {...kit, C:[], L:[]} : kit;
    const part = (type, a, b) => edge(type, a, b, pick(kit[type]));
    const nodes = pick([3, 4, 5, 6, 7]);
    const output = pick(Array.from({ length: nodes - 2 }, (_, n) => n + 2));
    const order = [1, ...Array.from({ length: nodes - 2 }, (_, n) => n + 2), 0];
    const parts = order.slice(1).map((b, j) => {
      const react = kind === 1 ? b === 0 : kind === 2 && j === 0;
      return part(react ? 'C' : 'R', order[j], b);
    });
    const extras = pick([0, 1, 2, 3]);
    for (let j = 0; j < extras && parts.length < 7; j++) {
      const a = pick(order), b = pick(order.filter((n) => n !== a));
      parts.push(part(kind ? pick(['R', 'C', 'L']) : 'R', a, b));
    }
    const data = recipe(parts, output);
    const expected = oracle(data, spec.target);
    const actual = run(data, spec);
    assert.equal(
      actual.ok,
      !!expected,
      'case ' + i + ': ' + JSON.stringify({ data, spec, errors: actual.errors }),
    );
    if (expected) assert.deepEqual(actual.stats.measurements, expected, 'case ' + i);
    counts[kind][Number(!!expected)]++;
  }
  t.diagnostic(
    ['divider', 'low-pass', 'high-pass'].map((name, i) =>
      name + ' ' + counts[i][1] + ' accepted, ' + counts[i][0] + ' rejected'
    ).join(' / '),
  );
  for (const pair of counts) assert.ok(pair.every((n) => n >= 10), JSON.stringify(counts));
});

function temp(t) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'cookbook-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function seedBase(t) {
  const dir = temp(t);
  for (const id of seedIds) {
    const name = `${id}.json`;
    cpSync(join('test/fixtures/historical', name), join(dir, name));
  }
  return loadExistingKeys(dir);
}

const cli = (entry, ...args) =>
  spawnSync(process.execPath, ['tools/desk-check/' + entry + '.mjs', ...args], {
    encoding: 'utf8',
    timeout: 20000,
  });

test('base contract integers must survive parsing exactly', (t) => {
  const dir = temp(t);
  const file = 'e004.json';
  const source = readFileSync('desk/items/' + file, 'utf8');
  writeFileSync(join(dir, file), source.replace(/"max_parts": \d+/, '"max_parts": 5.00000000000000001'));
  assert.throws(() => loadSpec(dir, 'e004'), /integer/);
});

test('direct checker gives one negative verdict on ambiguous or invalid arguments', () => {
  for (const args of [['circuits/e001.json', 'circuits/e002.json'], ['--unknown']]) {
    const result = cli('circuit', ...args);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^REJECTED: /);
    assert.equal(result.stderr, '');
  }
});

test('gate change-list reader enforces a fixed byte bound before lookup', (t) => {
  const dir = temp(t), list = join(dir, 'name-status.z');
  writeFileSync(list, '');
  truncateSync(list, 8192);
  const result = cli(
    'gate',
    '--name-status',
    list,
    '--repo',
    dir,
    '--out',
    dir,
    '--project',
    'desk/project.json',
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /too large to verify/);
});

test('final step requires an explicit expected stage', (t) => {
  const dir = temp(t);
  writeFileSync(join(dir, 'verdict.json'), JSON.stringify({ accepted: true, item_id: 'e004' }));
  assert.equal(cli('final', '--out', dir).status, 1);
});

test('gate binds the removal branch to its base slot, with the exact desk suffix', () => {
  const project = json('desk/project.json');
  for (
    const [suffix, ok] of [['e004-deadbeef', true], ['e004', false], ['e004-abc123', false], ['e005-deadbeef', false], ['e0044-deadbeef', false]]
  ) {
    const result = evaluateGate({
      project,
      nameStatus: 'D\0circuits/e004.json\0',
      pr: {
        authorId: String(project.desk_bot_id),
        headRef: 'desk/remove-' + suffix,
        headRepo: 'a/b',
        baseRepo: 'a/b',
      },
      git: { existsOnBase: () => true, entryAt: () => null },
    });
    assert.equal(result.ok, ok, suffix);
  }
});

test('the local wrapper rejects an executable slot before circuit analysis', {
  skip: process.platform === 'win32',
}, (t) => {
  // Private, self-contained installation so no live slot is ever touched.
  const dir = temp(t);
  for (const path of ['tools/desk-check', 'desk']) cpSync(path, join(dir, path), { recursive: true });
  mkdirSync(join(dir, 'circuits'));
  const file = join(dir, 'circuits/e004.json');
  writeFileSync(file, 'not circuit JSON');
  chmodSync(file, 0o755);
  const r = spawnSync(process.execPath, [join(dir, 'tools/desk-check/local.mjs'), file], {
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /REJECTED: .*executable/);
});

const split = recipe([edge('R', 1, 2, 1000), edge('R', 2, 0, 1000)]);

test('text and lexical JSON limits admit the last permitted spelling', () => {
  const wire = JSON.stringify(split);
  const check = (text) => checkCircuit(text, { expectedId: split.id, spec: dcSpec });
  for (const n of [4095, 4096]) assert.ok(check(wire.padEnd(n)).ok);
  assert.match(check(wire.padEnd(4097)).errors[0], /4096/);
  for (const [field, max] of [['title', 60], ['purpose', 200]]) {
    for (const value of ['0', 'X'.repeat(max - 1), '9'.repeat(max), "A .,'()&+%!?;-"]) {
      assert.ok(run({ ...split, [field]: value }, dcSpec).ok, field);
    }
    for (const value of ['', 'X'.repeat(max + 1), '.A', 'A ', 'A\tB', 'A\r', 'A\nB', 'µ', 'A.BIZ', 'A/B']) {
      assert.match(run({ ...split, [field]: value }, dcSpec).errors[0], new RegExp(field));
    }
  }
  assert.ok(check(wire.replace('"id"', '"\\u0069d"')).ok);
  for (const token of ['-0', '-1', '00', '01', '2.0', '2e0', '9007199254740992', '1'.repeat(100)]) {
    assert.equal(check(wire.replace('"output":2', '"output":' + token)).ok, false, token);
  }
  // A lexically safe but out-of-domain integer reaches node validation.
  assert.match(check(wire.replace('"output":2', '"output":9007199254740991')).errors[0], /internal node/);
  for (const key of ['__proto__', 'constructor', 'prototype', '\\u0069d']) {
    assert.match(check(wire.replace('{"id"', '{"' + key + '":0,"id"')).errors[0], /forbidden|duplicate/);
  }
  for (
    const text of [
      '',
      '[]',
      'null',
      wire.slice(0, -1),
      wire + '{}',
      wire.replace('"R"', '"\\x52"'),
      wire.replace('"output":2', '"output":2,'),
      '['.repeat(2048) + ']'.repeat(2048),
    ]
  ) {
    assert.equal(check(text).ok, false);
  }
});

test('real CLI bounds files before decoding or analysis', (t) => {
  const file = join(temp(t), 'e004.json');
  for (
    const [bytes, reason] of [
      [Buffer.from([0xc2]), /UTF-8/],
      [Buffer.from([0xc0, 0x80]), /UTF-8/],
      [Buffer.from([0xed, 0xa0, 0x80]), /UTF-8/],
      [Buffer.from([0xef, 0xbb, 0xbf]), /byte order mark/],
      [Buffer.from([0]), /NUL/],
      [Buffer.from('['.repeat(4096)), /nesting/],
    ]
  ) {
    writeFileSync(file, bytes);
    const result = cli('circuit', file);
    assert.equal(result.status, 1);
    assert.match(result.stdout, reason);
  }
  truncateSync(file, 64 * 1024 * 1024); // sparse regular file
  const large = cli('circuit', file);
  assert.equal(large.status, 1);
  assert.match(large.stdout, /4096/);
});

test('part vocabulary, field sets, slot ids, outputs and all preferred values', () => {
  const parse = (data, id = data.id) => parseCircuitData(JSON.stringify(data), id);
  for (const id of ['e001', 'e033']) parse({ ...split, id });
  for (const id of ['e000', 'e034', 'E004']) assert.throws(() => parse({ ...split, id }));
  assert.throws(() => parse(split, 'e005'));
  for (const k of Object.keys(split)) {
    const partial = { ...split };
    delete partial[k];
    assert.throws(() => parse(partial));
  }
  for (const n of [0, 1, 3, 7]) assert.throws(() => parse({ ...split, output: n }));
  for (
    const bad of [
      { ...V, a: 0, b: 1 },
      { ...V, value: 1 },
      { ...V, type: 'I' },
      { a: 1, b: 2 },
      null,
      edge('R', 2, 2, 10),
      edge('R', -1, 2, 10),
      edge('R', 2, 7, 10),
      edge('R', 1, 2, 0),
    ]
  ) {
    assert.throws(() => parse({ ...split, parts: [V, bad, split.parts[2]] }));
  }
  assert.throws(() => parse({ ...split, parts: [V, V, split.parts[2]] }));
  assert.throws(() => parse({ ...split, parts: [...split.parts.slice(1), split.parts[1]] }));
  assert.throws(() => parse(recipe([edge('R', 1, 3, 10), edge('R', 3, 0, 10)], 3)), /consecutively/);
  const mantissas = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
  for (const [type, min, max] of [['R', 10, 1000000], ['C', 1, 100000], ['L', 1, 1000000]]) {
    const withValue = (value) => recipe([edge(type, 1, 2, value), edge('R', 2, 0, 1000)]);
    for (let decade = 1; decade <= max / 10; decade *= 10) {
      for (const m of mantissas) if (m * decade <= max) parse(withValue(m * decade));
    }
    parse(withValue(min));
    for (const n of [min - 1, 11, max + 1]) assert.throws(() => parse(withValue(n)), /allowed/);
  }
  const line = recipe([
    edge('R', 1, 2, 10),
    edge('R', 2, 3, 10),
    edge('R', 3, 4, 10),
    edge('R', 4, 5, 10),
    edge('R', 5, 6, 10),
    edge('R', 6, 0, 10),
    edge('R', 6, 0, 10),
  ], 6);
  assert.ok(run(line, dcSpec).ok);
  assert.match(run({ ...line, parts: line.parts.concat(line.parts[1]) }, dcSpec).errors[0], /3 to 8/);
  assert.match(run({ ...split, parts: split.parts.slice(1) }, dcSpec).errors[0], /3 to 8/);
  assert.ok(run(split, { ...dcSpec, max_parts: 3 }).ok);
  assert.match(run(line, { ...dcSpec, max_parts: 7 }).errors[0], /3 to 7/);
});

test('contract endpoint validation is distinct from electrical failure', () => {
  const rc = recipe([edge('R', 1, 2, 1000), edge('C', 2, 0, 1000)]);
  for (const value of [1, 999999]) {
    assert.match(
      run(split, { ...dcSpec, target: { kind: 'divider', min_ppm: value, max_ppm: value } }).errors[0],
      /^divider gain/,
    );
  }
  for (const [min, max] of [[0, 500000], [500000, 1000000], [2, 1]]) {
    assert.match(
      run(split, { ...dcSpec, target: { kind: 'divider', min_ppm: min, max_ppm: max } }).errors[0],
      /item spec/,
    );
  }
  const base = filterSpec();
  for (
    const patch of [{ pass_min_ppm: 1, stop_max_ppm: 0 }, { pass_min_ppm: 1000000, stop_max_ppm: 999999 }]
  ) {
    assert.match(
      run(rc, { ...base, target: { ...base.target, ...patch } }).errors[0],
      /^(passband|stopband)/,
    );
  }
  for (
    const patch of [
      { pass_omega: 0 },
      { stop_omega: 1000000001 },
      { stop_omega: 1 },
      { kind: 'high-pass' },
      { pass_min_ppm: 0 },
      { pass_min_ppm: 1000001 },
      { stop_max_ppm: -1 },
      { stop_max_ppm: 500000 },
    ]
  ) {
    assert.match(run(rc, { ...base, target: { ...base.target, ...patch } }).errors[0], /item spec/);
  }
});

test('all three seeds remain duplicates when their representation changes', (t) => {
  const existing = seedBase(t);
  for (const id of seedIds) {
    const seed = json('test/fixtures/historical/' + id + '.json'), spec = json('desk/legacy.json')[id].spec;
    const rename = (n) => id === 'e003' && n >= 2 ? 5 - n : n;
    const data = {
      ...seed,
      id: 'e033',
      output: rename(seed.output),
      title: 'Another name',
      purpose: 'Another use.',
      parts: seed.parts.toReversed().map((p) =>
        p.type === 'V' ? p : { value: p.value, type: p.type, b: rename(p.a), a: rename(p.b) }
      ),
    };
    assert.equal(run(data, spec).ok, true);
    assert.match(run(data, spec, { existing }).errors[0], new RegExp('same circuit as circuits/' + id));
  }
});

test('the fetch checks the event revision and its base before using the change list', () => {
  const workflow = readFileSync('.github/workflows/desk-check.yml', 'utf8');
  for (const [flag, env, expression] of [
    ['base', 'EVENT_BASE', 'github.event.pull_request.base.sha'],
    ['head', 'EVENT_HEAD', 'github.event.pull_request.head.sha'],
    ['merge', 'EVENT_MERGE', 'github.sha'],
  ]) {
    assert.ok(workflow.includes(env + ': $' + '{{ ' + expression + ' }}'));
    assert.ok(workflow.includes('--' + flag + ' "$' + env + '"'));
  }
});

test('a low-pass item verifies its two points even for a response that rises again', (t) => {
  const data = recipe([edge('R', 1, 2, 680), edge('C', 2, 3, 68),
    edge('L', 3, 0, 15000), edge('R', 3, 0, 33000)]);
  const spec = {max_parts:5, allowed:{R:[680,33000], C:[68], L:[15000]},
    target:{kind:'low-pass',pass_omega:1000,pass_min_ppm:990000,stop_omega:32000,stop_max_ppm:40000}};
  const expected = oracle(data, spec.target);
  assert.deepEqual(expected, [{ omega: 1000, ppm: '998930' }, { omega: 32000, ppm: '31288' }]);
  assert.deepEqual(run(data, spec, { existing: seedBase(t) }).stats?.measurements, expected);
  const upper = oracle(data, { ...spec.target, kind: 'high-pass', pass_omega: 1000000000, pass_min_ppm:970000 });
  assert.equal(upper[0].ppm, '979809');
});

test('impedance-scaled seed has the same transfer and falls below the current floor', (t) => {
  const seed = json('test/fixtures/historical/e002.json');
  const data = {
    ...seed,
    id: 'e021',
    parts: seed.parts.map((p) =>
      p.type === 'R' ? { ...p, value: p.value * 10 } : p.type === 'C' ? { ...p, value: p.value / 10 } : p
    ),
  };
  const spec = loadSpec('desk/items', 'e021');
  const before = forestTransfer(seed.parts, seed.output);
  const after = forestTransfer(data.parts, data.output);
  assert.deepEqual(product(before.hot, after.total), product(after.hot, before.total));
  assert.match(run(data, spec, { existing: seedBase(t) }).errors[0], /distinct typed branches/);
});

test('arithmetic budgets admit their final operation and reject the next one', () => {
  const one = [1n, 0n, 1n], zero = [0n, 0n, 1n];
  const reductions = exactArithmetic({ reductions: 120000 });
  for (let i = 0; i < 120000; i++) reductions.add(zero, zero);
  assert.throws(() => reductions.add(zero, zero), /too large to verify/);
  const steps = exactArithmetic({ gcdSteps: 1000000, reductions: 1000001 });
  // Reducing unity takes one Euclidean remainder in gcd(1, 1).
  for (let i = 0; i < 1000000; i++) steps.add(one, zero);
  assert.throws(() => steps.add(one, zero), /too large to verify/);
  const bits = exactArithmetic();
  const largest = [(1n << 4096n) - 1n, 0n, 1n];
  assert.deepEqual(bits.add(largest, zero), largest);
  assert.throws(() => bits.add(largest, one), /too large to verify/);
});

test('resonance permits exact zero stop gain and exact unity pass gain', () => {
  const parallel = (a, b) => [edge('L', a, b, 1000), edge('C', a, b, 1)];
  for (
    const [data, target] of [
      [recipe([edge('R', 1, 2, 1000), ...parallel(2, 0)]), {
        kind: 'low-pass',
        pass_omega: 1000000,
        stop_omega: 1000000000,
        pass_min_ppm: 1000000,
        stop_max_ppm: 999999,
      }],
      [recipe([...parallel(1, 2), edge('R', 2, 0, 1000)]), {
        kind: 'low-pass',
        pass_omega: 1,
        stop_omega: 1000000,
        pass_min_ppm: 999999,
        stop_max_ppm: 0,
      }],
    ]
  ) {
    const expected = oracle(data, target);
    assert.ok(expected);
    assert.deepEqual(run(data, { ...filterSpec(), target }).stats?.measurements, expected);
  }
});

test('CI summary tells the contributor why the circuit was rejected', (t) => {
  const dir = temp(t);
  const path = join(dir, 'e004.json'), summary = join(dir, 'summary.md');
  writeFileSync(path, JSON.stringify({ ...split, title: '' }));
  const result = spawnSync(process.execPath, ['tools/desk-check/circuit.mjs', path], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
  });
  assert.equal(result.status, 1);
  assert.match(readFileSync(summary, 'utf8'), /title must be/);
});

test('all 120 internal relabellings, including moving the output, are still copies', () => {
  const data = recipe([
    edge('R', 1, 2, 100),
    edge('R', 2, 3, 1000),
    edge('R', 3, 4, 10),
    edge('R', 4, 5, 10000),
    edge('R', 5, 6, 100),
    edge('R', 6, 0, 1000000),
    edge('R', 6, 0, 1000000),
  ], 6);
  const existing = [{ name: 'e001.json', key: canonicalKey(data) }];
  assert.ok(run(data, dcSpec).ok);
  function visit(names, remaining) {
    if (remaining.length) {
      for (const next of remaining) visit([...names, next], remaining.filter((n) => n !== next));
      return;
    }
    const copy = {
      ...data,
      output: names[data.output],
      parts: data.parts.toReversed().map((p) => p.type === 'V' ? p : { ...p, a: names[p.b], b: names[p.a] }),
    };
    assert.match(run(copy, dcSpec, { existing }).errors[0], /same circuit/);
  }
  visit([0, 1], [2, 3, 4, 5, 6]);
  for (const other of [{ ...data, output: 2 }, { ...data, parts: data.parts.slice(0, -1) }]) {
    assert.ok(run(other, dcSpec, { existing }).ok);
  }
});
