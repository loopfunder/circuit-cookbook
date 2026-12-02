#!/usr/bin/env node
// Materialize only open capacity in an explicitly selected output directory.
import {
  linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { IDS, loadExistingKeys, loadSpec, SLOT_IDS, VALUES } from './desk-check/circuit.mjs';
import { makeItems } from './desk-check/make-items.mjs';
import { slotPlate } from './make-thumbs.mjs';

import { cornerGrid } from "./desk-check/lib/corner.mjs";

const root = fileURLToPath(new URL('../', import.meta.url));
const baseDir = join(root, 'desk/items');
const circuitsDir = join(root, 'circuits');
const [starter, standard, showcase] = makeItems();
const millivolts = [50, 75, 165, 200, 300, 375, 425, 550, 600, 650, 700, 750, 800, 850, 900, 950];
// Twenty-four logarithmically spaced design bands. Units are radians per second.
const bands = Array.from({length: 8}, (_, decade) => [330, 470, 680].map(w =>
  Math.round(w * Math.pow(Math.sqrt(10), decade)))).flat();
// Use the six intermediate E12 values per decade, intersected with each component's legal range.
const preferred = new Set([1.2, 1.8, 2.7, 3.9, 5.6, 8.2].flatMap(mantissa =>
  [10, 100, 1000, 10000, 100000, 1000000].map(scale => Math.round(mantissa * scale))));
const kit = Object.fromEntries(Object.entries(VALUES).map(([type, values]) =>
  [type, values.filter(value => preferred.has(value))]));

const meterResistors = kit.R.filter(value => !starter.spec.allowed.R.includes(value));

function studies() {
  const list = [];
  for (const [i, omega] of bands.entries()) {
    if (i < millivolts.length) {
      const mv = millivolts[i];
      list.push({base: starter, title: `${mv} mV calibration tap`,
        summary: `Derive a ${mv} mV reference from the 1 V rail for an unloaded meter. Trace the voltage drops to the sense tap and keep its error within 2 mV.`,
        allowed: {R: meterResistors, C: [], L: []},
        target: {kind: 'divider', min_ppm: 1000 * mv - 2000, max_ppm: 1000 * mv + 2000}});
    }
    for (const base of [standard, showcase]) {
      for (const reactive of ['C', 'L']) {
        for (const kind of ['low-pass', 'high-pass']) {
          const steep = base === showcase;
          const lowPass = kind === 'low-pass';
          const low = Math.round(omega / (steep ? 8 : 6));
          const high = omega * (steep ? 5 : 6);
          const target = {kind, pass_omega: lowPass ? low : high, pass_min_ppm: steep ? 950000 : 900000,
            stop_omega: lowPass ? high : low, stop_max_ppm: steep ? 40000 : 150000};
          const family = reactive === 'C' ? 'RC' : 'RL';
          const task = lowPass ? 'ripple filter' : 'transient pickup';
          const signal = reactive === 'C'
            ? (lowPass ? 'divert ripple from a slow readout' : 'couple a transient into a resistively referenced input')
            : (lowPass ? 'limit fast current changes in a resistive termination' : 'give slow drift a low-impedance coil return');
          const load = steep ? 'Trace how loading at a three-way junction changes the final reading.'
            : 'Compare the two internal voltages to see how one section loads the other.';
          list.push({base, title: `${family} ${task} at ${target.pass_omega} rad/s`,
            summary: `Use ${family} sections to ${signal}. Measure the pass signal at ${target.pass_omega} rad/s and the residual at ${target.stop_omega} rad/s. ${load}`,
            target, allowed: {R: kit.R, C: reactive === 'C' ? kit.C : [], L: reactive === 'L' ? kit.L : []}});
        }
      }
    }
  }
  return list;
}

function ticket(id, {base, title, summary, allowed, target}) {
  const {tier, effort} = base.detail;
  const {quality, max_parts} = base.spec;
  const path = `circuits/${id}.json`;
  const gain = target.kind === 'divider' ? `Keep DC gain between ${target.min_ppm} and ${target.max_ppm} ppm.`
    : `Pass at least ${target.pass_min_ppm} ppm at ${target.pass_omega} rad/s. Stop at most ${target.stop_max_ppm} ppm at ${target.stop_omega} rad/s.`;
  const needs = [gain, ...base.detail.needs.slice(1)];
  if (target.corner_low) {
    const upper = cornerGrid[cornerGrid.indexOf(target.corner_low) + 1];
    needs.push(`Reference corner: ${target.corner_low}–${upper} rad/s at 0.707107 V/V.`);
  }
  const rules = needs.join(' ');
  return {item_id: id, title, brief: `Build the ${tier} recipe at ${path}. ${summary}\n\n${rules} See docs/FORMAT.md and docs/QUALITY.md. Run node tools/desk-check/local.mjs ${path} and title the pull request ${id}. Your name appears beside the published circuit diagram.`,
    acceptance: `One ${tier} recipe at ${path}, within 4096 bytes. ${rules} Use only allowed values and give every node a resistive reference.`,
    points: base.points, slot_path: path, check_kind: 'auto', depends_on: [],
    spec: {max_parts, allowed, target, quality},
    detail: {summary, tier, effort, preview: `thumbs/slot-${id}.svg`, needs}};
}

function contractKey({target, allowed}) {
  return [target.kind, target.min_ppm, target.max_ppm, target.pass_omega, target.pass_min_ppm,
    target.stop_omega, target.stop_max_ppm, Boolean(allowed.C.length), Boolean(allowed.L.length)].join('/');
}

const corners = JSON.parse(readFileSync(new URL('./filter-corners.json', import.meta.url), 'utf8'));
const schedule = studies().flatMap((study, i) => {
  const id = SLOT_IDS[IDS.length + i];
  if (study.target.kind === 'divider') return [ticket(id, study)];
  if (!Object.hasOwn(corners, id)) return [];
  return [ticket(id, {...study, target:{...study.target, corner_low:corners[id]}})];
});
export function scheduledItems() {
  return structuredClone(schedule);
}

export function planItems(count, catalogRoot = root) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Count must be a positive whole number');
  const baseDir = join(catalogRoot, 'desk/items');
  const circuitsDir = join(catalogRoot, 'circuits');
  const filenames = dir => readdirSync(dir).filter(name => /^e\d{3}\.json$/.test(name));
  const accepted = filenames(circuitsDir);
  if (accepted.some(name => !SLOT_IDS.includes(name.slice(0, -5)))) throw new Error('Checker cannot load all accepted neighbors');
  const rows = filenames(baseDir);
  const used = new Set(rows.map(name => contractKey(loadSpec(baseDir, name.slice(0, -5)))));
  const reserved = new Set(rows.concat(accepted));
  const lastReserved = [...reserved].sort().at(-1);
  const available = schedule.filter(item =>
    item.item_id + '.json' > lastReserved && !used.has(contractKey(item.spec)));
  if (count > available.length) throw new Error(`Only ${available.length} additional designs are scheduled in this snapshot`);
  loadExistingKeys(circuitsDir, {specsDir:baseDir});
  return structuredClone(available.slice(0, count));
}

function isMissing(path, expected) {
  const stat = lstatSync(path, {throwIfNoEntry: false});
  if (!stat) return true;
  if (!stat.isFile() || stat.size !== Buffer.byteLength(expected) || !readFileSync(path).equals(Buffer.from(expected))) {
    throw new Error(`Existing output differs at ${path}`);
  }
  return false;
}

function emit(count, out) {
  const plans = planItems(count);
  const dir = resolve(out);
  // Keep both known source trees out of dry output, including directory aliases.
  let ancestor = dir;
  while (!lstatSync(ancestor, {throwIfNoEntry:false})) ancestor = dirname(ancestor);
  const dest = resolve(realpathSync(ancestor), relative(ancestor, dir));
  for (const protectedDir of [baseDir, circuitsDir, join(root, 'thumbs')]) {
    const rel = relative(realpathSync(protectedDir), dest);
    if (!rel || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))) {
      throw new Error('Choose a dry output directory outside the source catalogs');
    }
  }
  const plates = join(dir, 'thumbs');
  const plateDir = lstatSync(plates, {throwIfNoEntry:false});
  if (plateDir && (!plateDir.isDirectory() || realpathSync(plates) === realpathSync(join(root, 'thumbs')))) {
    throw new Error('Choose a separate dry thumbnail directory');
  }
  const files = [];
  for (const item of plans) {
    const row = JSON.stringify(item, null, 2) + '\n';
    if (Buffer.byteLength(row) > 4096) throw new Error(`Ticket ${item.item_id} exceeds the item loader limit`);
    files.push([join(dir, item.detail.preview), slotPlate(item)], [join(dir, item.item_id + '.json'), row]);
  }
  const missing = files.filter(([path, data]) => isMissing(path, data));
  let written = 0;
  if (missing.length) {
    mkdirSync(plates, {recursive: true});
    // Link complete files exclusively. Interrupted batches can be resumed from their prefix.
    const staging = mkdtempSync(join(dir, '.slot-write-'));
    const temp = join(staging, 'file');
    try {
      for (const [path, data] of missing) {
        try {
          writeFileSync(temp, data, {flag: 'wx'});
          linkSync(temp, path);
          if (path.endsWith('.json')) written++;
        } catch (error) {
          if (error.code !== 'EEXIST' || isMissing(path, data)) throw error;
        } finally {
          if (lstatSync(temp, {throwIfNoEntry: false})) unlinkSync(temp);
        }
      }
    } finally {
      rmdirSync(staging);
    }
  }
  console.log(`Planned ${count} commissions. Wrote ${written} new tickets.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const usage = 'Usage: node tools/make-items.mjs --count N --out DIRECTORY';
  try {
    const {values} = parseArgs({options: {count: {type:'string'}, out: {type:'string'}, 'out-dir': {type:'string'}}});
    if (!/^[1-9]\d*$/.test(values.count ?? '') || !(values.out || values['out-dir']) || (values.out && values['out-dir'])) {
      throw new Error(usage);
    }
    emit(Number(values.count), values.out ?? values['out-dir']);
  } catch (error) {
    if (error.code?.startsWith('ERR_PARSE_ARGS')) console.error(usage);
    else console.error(error.code ? `Generator failed (${error.code})` : error.message);
    process.exitCode = 1;
  }
}
