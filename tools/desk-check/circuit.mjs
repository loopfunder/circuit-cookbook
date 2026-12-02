#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseStrictJson } from './lib/strict-json.mjs';
import { decodeUtf8, finish, readBounded, summary } from './lib/common.mjs';
import { compareGain, exactArithmetic, gainPpm, isZero, solveNetwork } from './lib/network.mjs';

import { cornerBand, cornerGrid } from './lib/corner.mjs';
import { circuitDistance, circuitMeasures } from './lib/quality.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const stage = 'circuit';
export const LIMITS = Object.freeze({ maxBytes: 4096, maxParts: 8, maxNode: 6, maxOmega: 1000000000 });
export const IDS = Object.freeze(Array.from({ length: 33 }, (_, i) => `e${String(i + 1).padStart(3, '0')}`));
export const SLOT_IDS = Object.freeze(Array.from({ length: 241 }, (_, i) => `e${String(i + 1).padStart(3, '0')}`));
const slotFiles = new Set(SLOT_IDS.map(id => id + '.json'));
// Only the bounded base reader associates an extension spec with a slot.
const commissionIds = new WeakMap();
const baseValues = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82];
const series = (min, max) => [1, ...[1, 10, 100, 1000, 10000, 100000]
  .flatMap((factor) => baseValues.map((value) => value * factor))]
  .filter((value) => value >= min && value <= max);
// Enumerated preferred values in ohms, nanofarads and microhenries.
export const VALUES = Object.freeze({
  R: Object.freeze(series(10, 1000000)),
  C: Object.freeze(series(1, 100000)),
  L: Object.freeze(series(1, 1000000)),
});
const types = Object.keys(VALUES);
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const exactKeys = (o, keys) => o !== null && typeof o === 'object' && !Array.isArray(o)
  && Object.keys(o).length === keys.length && keys.every((key) => Object.hasOwn(o, key));
// Fingerprints of public worked netlists at outputs that fulfill other original briefs.
const workedExamples = new Set([
  "0e1bf39ea05dc6cbad2183b230cb8d6c2711f9db5f4fd002a1bf11210ef74d21",
  "8a3a4002f563223372cb5d42cd652ba203d98355fa917bd03018b4a29f66a209",
  "6be578d9519484fe26358ae230e4807a267f081c7cae9ac5420992452615a2d9",
  "b2b9b72e230608496660374064af473aea9d40979190c4c14ce477e5b7db83c3"
]);
const one = 1000000;
const fail = (message) => { throw new Error(message); };

function validateSpec(spec) {
  const fields = ['max_parts', 'allowed', 'target'];
  if (spec && Object.hasOwn(spec, 'quality')) {
    fields.push('quality');
    const limits = {branches:[1,7], nodes:[1,5], values:[1,7], junctions:[0,5], distance:[1,100]};
    if (!exactKeys(spec.quality, Object.keys(limits))
      || !Object.entries(limits).every(([key,range]) => integer(spec.quality[key],...range))) {
      fail('item spec needs valid quality minimums for branches, nodes, values, junctions and distance');
    }
  }
  if (!exactKeys(spec, fields)) fail('item spec must contain max_parts, allowed and target');
  if (!integer(spec.max_parts, 3, LIMITS.maxParts)) fail('item spec max_parts must be 3 to 8, including the source');
  if (!exactKeys(spec.allowed, types)) fail('item spec allowed must have R, C and L arrays');
  for (const type of types) {
    const values = spec.allowed[type];
    if (!Array.isArray(values) || values.length > VALUES[type].length
      || new Set(values).size !== values.length || !values.every((v) => VALUES[type].includes(v))) {
      fail(`item spec allowed.${type} must list distinct values in the documented series`);
    }
  }
  if (!spec.allowed.R.length) fail('item spec must allow at least one resistor value');
  const t = spec.target;
  if (t?.kind === 'divider') {
    if (!exactKeys(t, ['kind', 'min_ppm', 'max_ppm']) || !integer(t.min_ppm, 1, one - 1)
      || !integer(t.max_ppm, t.min_ppm, one - 1) || spec.allowed.C.length || spec.allowed.L.length) {
      fail('divider item spec needs ordered min_ppm and max_ppm between 1 and 999999 and only resistor values');
    }
    return;
  }
  const filterKeys = ['kind', 'pass_omega', 'pass_min_ppm', 'stop_omega', 'stop_max_ppm'];
  if (t && Object.hasOwn(t, 'corner_low')) {
    if (!cornerGrid.slice(0,-1).includes(t.corner_low)) fail('invalid reference corner band');
    filterKeys.push('corner_low');
  }
  if (!['low-pass', 'high-pass'].includes(t?.kind)
    || !exactKeys(t, filterKeys)
    || !integer(t.pass_omega, 1, LIMITS.maxOmega) || !integer(t.stop_omega, 1, LIMITS.maxOmega)
    || !integer(t.pass_min_ppm, 1, one) || !integer(t.stop_max_ppm, 0, t.pass_min_ppm - 1)
    || (t.kind === 'low-pass' ? t.pass_omega >= t.stop_omega : t.pass_omega <= t.stop_omega)
    || (!spec.allowed.C.length && !spec.allowed.L.length)) {
    fail('filter item spec needs ordered pass and stop angular frequencies, separated gains and reactive values');
  }
}

function readText(bytes) {
  const decoded = decodeUtf8(bytes);
  if (decoded.reason) fail(decoded.reason);
  return decoded.text;
}

export function loadSpec(dir, id) {
  if (!SLOT_IDS.includes(id)) fail('item id must be e001 through e241');
  const filename = `${id}.json`;
  try {
    const item = parseStrictJson(readText(readBounded(join(dir, filename), LIMITS.maxBytes)), { maxDepth: 5, integerOnly: true });
    if (item?.item_id !== id || item.slot_path !== `circuits/${filename}`) fail('item id or slot_path does not match');
    validateSpec(item.spec);
    if (!item.spec.quality) fail('item spec needs quality minimums');
    commissionIds.set(item.spec, id);
    return item.spec;
  } catch (error) {
    if (error.code === 'ENOENT') fail(`missing base item desk/items/${filename}`);
    fail(`invalid base item desk/items/${filename}: ${error.message}`);
  }
}

function plainText(data, field, max) {
  const value = data[field];
  if (typeof value !== 'string' || value.length > max || value.trim() !== value
    || !/^[A-Za-z0-9][A-Za-z0-9 .,'()&+%!?;-]*$/.test(value)
    || /(?:\b[a-z0-9-]+\.)+[a-z]{2,}\b/i.test(value)) {
    fail(`${field} must be 1 to ${max} characters of single-line plain text with no links (see FORMAT.md)`);
  }
}

export function parseCircuitData(text, expectedId, spec) {
  if (typeof text !== 'string' || text.length > LIMITS.maxBytes || Buffer.byteLength(text) > LIMITS.maxBytes) {
    fail(`write one UTF-8 JSON file within ${LIMITS.maxBytes} bytes`);
  }
  const data = parseStrictJson(text, { maxDepth: 3, maxLength: LIMITS.maxBytes, integerOnly: true });
  if (!exactKeys(data, ['id', 'title', 'purpose', 'output', 'parts'])) {
    fail('circuit must have the exact fields id, title, purpose, output and parts');
  }
  const commissionedId = commissionIds.get(spec);
  if (data.id !== expectedId || (commissionedId === undefined ? !IDS.includes(data.id) : commissionedId !== data.id)) {
    fail('id must equal the commissioned slot id from the filename');
  }
  plainText(data, 'title', 60);
  plainText(data, 'purpose', 200);
  if (!integer(data.output, 2, LIMITS.maxNode)) fail('output must be an internal node from 2 to 6');
  const maxParts = spec?.max_parts ?? LIMITS.maxParts;
  if (!Array.isArray(data.parts) || !integer(data.parts.length, 3, maxParts)) {
    fail(`parts must contain 3 to ${maxParts} entries, including the source`);
  }
  const nodes = new Set();
  let sources = 0;
  for (const [i, p] of data.parts.entries()) {
    const number = i + 1;
    if (p?.type === 'V') {
      if (!exactKeys(p, ['type', 'a', 'b'])) fail(`source at part ${number} must have only fields type, a and b`);
      if (p.a !== 1 || p.b !== 0) fail(`source at part ${number} must have positive node a=1 and ground node b=0`);
      sources++;
    } else {
      if (!exactKeys(p, ['type', 'a', 'b', 'value']) || !types.includes(p.type)) {
        fail(`part ${number} must be R, C or L with the exact fields type, a, b and value, or the V source`);
      }
      if (!integer(p.a, 0, LIMITS.maxNode) || !integer(p.b, 0, LIMITS.maxNode)) {
        fail(`part ${number} node numbers must be integers from 0 to ${LIMITS.maxNode}`);
      }
      if (p.a === p.b) fail(`part ${number} is shorted: connect it between two different nodes`);
      if (!(spec?.allowed ?? VALUES)[p.type].includes(p.value)) fail(`part ${number} value is not allowed for ${p.type}; use a value in the item spec`);
    }
    nodes.add(p.a);
    nodes.add(p.b);
  }
  if (sources !== 1) fail('include exactly one V source');
  if (!nodes.has(data.output)) fail('the output node must occur in the parts list');
  for (let node = 0; node < nodes.size; node++) {
    if (!nodes.has(node)) fail('number the nodes consecutively starting at 0');
  }
  return data;
}

function checkStructure(data) {
  // A resistive path to either fixed node gives every unknown a reference
  // and makes the real part of the nodal matrix positive definite.
  const referenced = new Set([0, 1]);
  for (let pass = 0; pass < LIMITS.maxNode - 1; pass++) {
    for (const { type, a, b } of data.parts) {
      if (type !== 'R') continue;
      if (referenced.has(a)) referenced.add(b);
      if (referenced.has(b)) referenced.add(a);
    }
  }
  for (const { a, b } of data.parts) {
    for (const node of [a, b]) {
      if (!referenced.has(node)) fail(`node ${node} is floating in the resistive network; give it a path of resistors to node 0 or 1`);
    }
  }
}

function checkRelevance(data, spec, math) {
  const needed = new Set(data.parts.keys());
  needed.delete(data.parts.findIndex(({ type }) => type === 'V'));
  const dc = spec.target.kind === 'divider';
  const internal = Math.max(...data.parts.flatMap(({ a, b }) => [a, b])) - 1;
  // For AC, multiplying the nodal equations by s makes every matrix entry
  // degree <=2. Cramer's rule bounds each voltage-difference numerator by
  // 2*internal. Their product is therefore zero identically if it vanishes
  // at all 4*internal+1 distinct, nonsingular probes.
  const probes = dc ? [0] : Array.from({ length: 4 * internal + 1 }, (_, i) => 10 * (i + 1));
  for (const omega of probes) {
    if (!needed.size) break;
    const { forward, adjoint } = solveNetwork(data, omega, math, true);
    for (const i of needed) {
      const { a, b } = data.parts[i];
      if (!isZero(math.sub(forward[a], forward[b])) && !isZero(math.sub(adjoint[a], adjoint[b]))) {
        needed.delete(i);
      }
    }
  }
  if (needed.size) fail(`unused passive part ${needed.values().next().value + 1}: changing its value cannot change the output transfer; remove it or change its connections`);
}

export function canonicalKey(data) {
  const free = [...new Set(data.parts.flatMap(({ a, b }) => [a, b]))]
    .filter((node) => node > 1 && node !== data.output);
  const names = [0, 1];
  names[data.output] = 2;
  let key;
  // At most four free nodes, so the entire search has at most 4! leaves.
  function visit(left, label) {
    if (left.length) {
      for (const node of left) {
        names[node] = label;
        visit(left.filter((other) => other !== node), label + 1);
      }
      return;
    }
    const edges = data.parts.filter(({ type }) => type !== 'V').map(({ type, a, b, value }) => {
      const x = names[a];
      const y = names[b];
      return `${type}:${Math.min(x, y)}:${Math.max(x, y)}:${value}`;
    }).sort().join('|');
    if (key === undefined || edges < key) key = edges;
  }
  visit(free, 3);
  return key;
}

export function loadExistingKeys(dir, { skipName, specsDir } = {}) {
  if (!lstatSync(dir).isDirectory()) fail('the base circuit directory is missing or invalid');
  const result = [];
  for (const id of SLOT_IDS) {
    const name = `${id}.json`;
    if (name === skipName) continue;
    try {
      const path = join(dir, name);
      if (!lstatSync(path, {throwIfNoEntry:false})) continue;
      const text = readText(readBounded(path, LIMITS.maxBytes));
      const baseSpec = specsDir ? loadSpec(specsDir, id) : undefined;
      const key = canonicalKey(parseCircuitData(text, id, IDS.includes(id) ? undefined : baseSpec));
      let distance = 0;
      if (specsDir) {
        const peer = publicationSpec(baseSpec, text, id, dirname(specsDir));
        distance = peer.quality?.distance ?? 0;
      }
      result.push({ name, key, distance });
    } catch (error) {
      fail(`could not verify base circuit circuits/${name}: ${error.message}`);
    }
  }
  return result;
}

export function checkCircuit(text, { expectedId, spec, existing = [], arithmeticLimits } = {}) {
  try {
    validateSpec(spec);
    const data = parseCircuitData(text, expectedId, spec);
    checkStructure(data);
    const math = exactArithmetic(arithmeticLimits);
    const t = spec.target;
    const measure = (omega) => solveNetwork(data, omega, math).voltage;
    const stats = { parts: data.parts.length, nodes: Math.max(...data.parts.flatMap(({ a, b }) => [a, b])) + 1, measurements: [] };
    if (t.kind === 'divider') {
      const measured = measure(0);
      const ppm = gainPpm(measured);
      if (compareGain(measured, t.min_ppm) < 0 || compareGain(measured, t.max_ppm) > 0) {
        fail(`divider gain is ${ppm} ppm rounded down; adjust resistors for ${t.min_ppm} to ${t.max_ppm} ppm exactly`);
      }
      stats.measurements.push({ omega: 0, ppm });
    } else {
      const pass = measure(t.pass_omega);
      const stop = measure(t.stop_omega);
      if (compareGain(pass, t.pass_min_ppm) < 0) fail(`passband at ${t.pass_omega} rad/s needs at least ${t.pass_min_ppm} ppm gain; measured ${gainPpm(pass)} ppm rounded down`);
      if (compareGain(stop, t.stop_max_ppm) > 0) fail(`stopband at ${t.stop_omega} rad/s needs at most ${t.stop_max_ppm} ppm gain; measured ${gainPpm(stop)} ppm rounded down`);
      stats.measurements.push({ omega: t.pass_omega, ppm: gainPpm(pass) }, { omega: t.stop_omega, ppm: gainPpm(stop) });
    }
    if (t.corner_low !== undefined) {
      if (cornerBand(data, t.kind, math) !== t.corner_low)
        fail(`the reference corner must lie in the specified band beginning at ${t.corner_low} rad/s`);
      stats.corner = {low:t.corner_low, high:cornerGrid[cornerGrid.indexOf(t.corner_low) + 1]};
    }
    checkRelevance(data, spec, math);
    if (existing.length > IDS.length) {
      if (existing.length > SLOT_IDS.length) fail('too large to verify: existing circuit limit exceeded');
      // The larger budget is for distinct, named members of the bounded catalog.
      const names = new Set(existing.map(peer => peer.name));
      if (names.size !== existing.length || existing.some(peer => !slotFiles.has(peer.name) || !peer.key)) {
        fail('too large to verify: expected distinct base circuits');
      }
    }
    const key = canonicalKey(data);
    const copy = existing.find((entry) => entry.key === key);
    if (copy) fail(`this is the same circuit as circuits/${copy.name} after node relabelling; design an original circuit`);
    if (spec.quality) {
      const labels = {branches:'distinct typed branches',nodes:'internal nodes',values:'different component values',junctions:'internal three-neighbor junctions'};
      stats.quality = circuitMeasures(data);
      for (const [name,value] of Object.entries(stats.quality)) {
        const need = spec.quality[name];
        if (value < need) fail(`${value} ${labels[name]}, this slot needs at least ${need} (add ${need-value})`);
      }
      for (const peer of existing) {
        const distance = circuitDistance(key, peer.key);
        const minimum = Math.max(spec.quality.distance, peer.distance ?? 0);
        if (distance < minimum) fail(`distance ${distance.toFixed(2)} from circuits/${peer.name}, this slot needs at least ${minimum} out of 100; change the wiring or several component proportions`);
      }
    }
    if (commissionIds.has(spec) && !IDS.slice(0, 3).includes(expectedId)) {
      if (workedExamples.has(createHash('sha256').update(key).digest('hex')))
        fail('this wiring and output reproduce a published worked example; submit your own design');
      // Teaching editions are public worked examples. Keep them on their own shelf.
      for (const studyId of IDS.slice(0, 3)) {
        const bytes = readBounded(join(root, 'docs/seeds', studyId + '.json'), LIMITS.maxBytes);
        const study = parseCircuitData(readText(bytes), studyId);
        const taps = new Set(study.parts.flatMap(part => [part.a, part.b]).filter(node => node >= 2));
        for (const output of taps) {
          const studyKey = canonicalKey({...study, output});
          if (circuitDistance(key, studyKey) < spec.quality.distance) {
            fail(`too close to study-${studyId}, this slot needs at least ${spec.quality.distance} out of 100`);
          }
        }
      }
    }
    return { ok: true, data, stats, errors: [] };
  } catch (error) {
    return { ok: false, data: null, stats: null, errors: [error.message] };
  }
}

export function statsSummary(id, stats) {
  if (!stats) return id;
  const gains = stats.measurements.map(({ omega, ppm }) => `${ppm} ppm at ${omega ? `${omega} rad/s` : 'DC'}`);
  return `${id} (${stats.parts} parts, ${stats.nodes} nodes, ${gains.join(', ')})`;
}

// Historical limits apply only to an exact file being rebuilt for publication.
export function publicationSpec(spec, text, id, deskDir) {
  const records = parseStrictJson(readText(readBounded(join(deskDir,'legacy.json'), 65536)));
  const record = records[id];
  return record && createHash('sha256').update(text).digest('hex') === record.sha256 ? record.spec : spec;
}

export function checkFile({ text, itemId, existingDir, specsDir, skipName, publishing = false }) {
  const verdict = { stage, item_id: itemId };
  try {
    let spec = loadSpec(specsDir, itemId);
    if (publishing) spec = publicationSpec(spec,text,itemId,dirname(specsDir));
    const existing = loadExistingKeys(existingDir, { skipName, specsDir });
    const result = checkCircuit(text, { expectedId: itemId, spec, existing });
    return {
      ...verdict, accepted: result.ok, reason: result.errors[0], stats: result.stats,
      summary: result.ok ? statsSummary(itemId, result.stats) : undefined,
    };
  } catch (error) {
    return { ...verdict, accepted: false, reason: error.message };
  }
}

function main() {
  let out = null;
  let verdict;
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { gate: { type: 'string' }, out: { type: 'string' }, id: { type: 'string' }, existing: { type: 'string' }, specs: { type: 'string' } },
    });
    out = values.out ? resolve(values.out) : null;
    if (positionals.length > (values.gate ? 0 : 1)) fail('provide exactly one circuit file or one gate receipt');
    let file = positionals[0];
    let itemId = values.id ?? basename(file ?? '', '.json');
    let receipt;
    if (values.gate) {
      receipt = parseStrictJson(readText(readBounded(values.gate, LIMITS.maxBytes)));
      if (!['remove', 'add'].includes(receipt?.kind)) fail('gate.json has an unknown kind');
      itemId = receipt.item_id;
      if (!SLOT_IDS.includes(itemId) || receipt.path !== `circuits/${itemId}.json`) {
        fail('gate.json has a missing or invalid path or item id');
      }
      if (receipt.kind === 'remove') {
        loadSpec(values.specs ?? join(root, 'desk', 'items'), itemId);
        const message = `removal of ${receipt.path} by the desk`;
        summary(`### desk-check: ${message} accepted`);
        process.exitCode = finish(out, { stage, kind: 'remove', accepted: true, item_id: itemId, summary: message });
        return;
      }
      if (!values.existing || !values.specs) fail('the circuit step requires --existing and --specs from the base checkout');
      if (receipt.file !== 'submission.json') fail('gate.json must name the fixed extracted submission.json');
      file = join(dirname(values.gate), receipt.file);
    }
    if (!file) fail('usage: node tools/desk-check/circuit.mjs <file.json> [--id e004] [--existing circuits] [--specs desk/items]');
    const bytes = readBounded(file, LIMITS.maxBytes);
    if (receipt && (receipt.bytes !== bytes.length || receipt.sha256 !== createHash('sha256').update(bytes).digest('hex'))) {
      fail('extracted submission does not match the gate receipt');
    }
    const existingDir = values.existing ?? join(root, 'circuits');
    // A local check of a checked-in seed skips only that very file. A copy
    // elsewhere with the same basename is still compared with the base seed.
    const skipName = !receipt && resolve(dirname(file)) === resolve(existingDir) ? basename(file) : undefined;
    verdict = checkFile({ text: readText(bytes), itemId, existingDir, specsDir: values.specs ?? join(root, 'desk', 'items'), skipName });
  } catch (error) {
    let reason = error.message;
    if (error.code) reason = error.code.startsWith('ERR_PARSE_ARGS') ? 'invalid checker arguments' : `could not read check input (${error.code})`;
    verdict = { stage, accepted: false, reason };
  }
  summary(`### desk-check circuit ${verdict.accepted ? 'accepted' : 'rejected'}\n\n${verdict.summary ?? verdict.reason}`);
  process.exitCode = finish(out, verdict);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
