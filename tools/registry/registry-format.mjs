#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Produce the static index from merged circuit files and the adding commits.
// Credit comes from the latest addition in topological history. Only the
// trusted desk App may credit a builder through a Builder: ~handle line.
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCircuit, IDS, SLOT_IDS, LIMITS, loadSpec, publicationSpec } from '../desk-check/circuit.mjs';
import { makeThumbs } from '../make-thumbs.mjs';
import { exactArithmetic, gainPpm, solveNetwork } from '../desk-check/lib/network.mjs';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

const SEEDS = IDS.slice(0, 3);
const SEED_AUTHOR = 'msanchezgrice';

function responseFor(data, target, measurements) {
  const divider = target.kind === 'divider';
  const low = divider ? 1 : Math.max(1, Math.floor(Math.min(target.pass_omega, target.stop_omega) / 10));
  const high = divider ? 1000000 : Math.min(LIMITS.maxOmega, Math.max(target.pass_omega, target.stop_omega) * 10);
  const unique = new Set(divider ? [] : [target.pass_omega, target.stop_omega]);
  for (let i = 0; i <= 48; i++) unique.add(Math.round(low * (high / low) ** (i / 48)));
  const math = exactArithmetic();
  return [...unique].sort((a, b) => a - b).map((omega) => [
    omega,
    Number(divider ? measurements[0].ppm : gainPpm(solveNetwork(data, omega, math).voltage)),
  ]);
}

const itemFor = id => JSON.parse(readFileSync(join(ROOT, 'desk/items', id + '.json'), 'utf8'));

function commissionedIds() {
  const dir = join(ROOT, 'desk/items');
  return SLOT_IDS.filter(id => {
    if (!IDS.includes(id) && !lstatSync(join(dir, id + '.json'), {throwIfNoEntry:false})) return false;
    loadSpec(dir, id);
    return true;
  });
}

function measurements(text, id, spec) {
  const result = checkCircuit(text, { expectedId:id, spec });
  if (!result.ok) throw new Error(result.errors[0]);
  return { ...result.data, target:spec.target, stats:result.stats,
    response:responseFor(result.data,spec.target,result.stats.measurements) };
}

export function buildCircuitsIndex(entries, { seedPreview = false, occupiedIds, lastCommission } = {}) {
  const circuits = [];
  const skipped = [];
  for (const e of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = e.file.replace(/\.json$/, '');
    try {
      const spec = loadSpec(join(ROOT, 'desk', 'items'), id);
      const admittedSpec = publicationSpec(spec, e.text, id, join(ROOT,'desk'));
      const archived = admittedSpec !== spec;
      circuits.push({
        ...measurements(e.text,id,admittedSpec),
        author: authorFrom(e) ?? (SEEDS.includes(id) ? SEED_AUTHOR : 'unknown'),
        ...(e.installedAt ? { installedAt:e.installedAt } : {}),
        admission: archived ? 'archive' : itemFor(id).detail.tier,
        preview: `thumbs/${id}.svg`
      });
    } catch (error) {
      skipped.push({ file: e.file, reason: error.message });
    }
  }
  const filled = new Set(occupiedIds ?? circuits.map(circuit => circuit.id));
  const catalog = commissionedIds();
  // A bundled snapshot records the shelf at build time. The original snapshot
  // predates extensions. Live indexes always use the complete installed shelf.
  const last = seedPreview ? lastCommission ?? catalog.at(-1) : catalog.at(-1);
  if (!catalog.includes(last) || last < IDS.at(-1)) throw new Error('invalid snapshot commission range');
  const slots = catalog.filter(id => id <= last && !filled.has(id) && !SEEDS.includes(id)).map(id => {
    const { title, detail } = itemFor(id);
    return { id, title, detail };
  });
  const studies = SEEDS.map(id => {
    const text = readFileSync(join(ROOT,'docs/seeds',id + '.json'),'utf8');
    return { ...measurements(text,id,loadSpec(join(ROOT,'desk/items'),id)), key:'study-' + id,
      author:'Cookbook editors', admission:'study', tier:itemFor(id).detail.tier, preview:`thumbs/study-${id}.svg` };
  });
  return { index: { version:1, generated_by:'tools/registry/build-circuits-index.mjs',
    circuits, studies, slots, seedPreview, ...(seedPreview ? {occupiedIds:[...filled].sort()} : {}),
    ...(seedPreview && last > IDS.at(-1) ? {lastCommission:last} : {}) }, skipped };
}

export function addedBy(file, cwd = ROOT) {
  const path = 'circuits/' + file;
  const record = addedCredit(path, cwd);
  if (!record.email) return record;
  // The kit owns credit parsing. Only this catalogue needs installation time.
  try {
    const seconds = execFileSync('git', ['--literal-pathspecs', 'log', '-1', '--topo-order',
      '--diff-filter=A', '--format=%ct', '--', path], {
      cwd, encoding:'utf8', stdio:['ignore','pipe','ignore'], timeout:10000,
    }).trim();
    const installedAt = Number(seconds);
    if (Number.isSafeInteger(installedAt) && installedAt > 0) return {...record,installedAt};
  } catch {}
  return record;
}

export function main() {
  const args = new Set(process.argv.slice(2));
  const seedPreview = args.has('--seed-preview');
  const preview = seedPreview || args.has('--preview');
  const dir = join(ROOT, 'circuits');
  const knownFiles = (seedPreview ? SEEDS : SLOT_IDS).map((id) => `${id}.json`);
  const readdir = readdirSync(dir);
  const files = readdir.filter((file) => knownFiles.includes(file));
  const entries = files.map((file) => ({
    file, text: readFileSync(join(dir, file), 'utf8'), ...(preview ? {} : addedBy(file)),
  }));
  const target = seedPreview ? join(ROOT, 'src', 'seed-index.json') : join(dir, 'index.json');
  let occupiedIds, lastCommission;
  if (seedPreview) {
    occupiedIds = SLOT_IDS.filter(id => readdir.includes(id + '.json'));
    if (args.has('--check')) {
      // This offline snapshot keeps its occupancy as of generation. Validate all
      // briefs and measurements without depending on later independent merges.
      const snapshot = JSON.parse(readFileSync(target,'utf8'));
      lastCommission = snapshot.lastCommission ?? IDS.at(-1);
      occupiedIds = snapshot.occupiedIds;
      if (!Array.isArray(occupiedIds) || !SEEDS.every(id => occupiedIds.includes(id)) ||
          occupiedIds.some(id => !SLOT_IDS.includes(id) || id > lastCommission) || new Set(occupiedIds).size !== occupiedIds.length) {
        throw new Error('invalid snapshot of occupied slots');
      }
    }
  }
  const { index, skipped } = buildCircuitsIndex(entries, {seedPreview, occupiedIds, lastCommission});
  if (skipped.length) {
    for (const s of skipped) console.error(`could not index ${s.file}: ${s.reason}`);
    process.exitCode = 1;
    return;
  }
  if (!seedPreview) makeThumbs(ROOT, {check:args.has('--check')});
  const next = `${JSON.stringify(index)}\n`;
  if (args.has('--check')) {
    let current;
    try { current = readFileSync(target, 'utf8'); } catch {}
    if (current !== next) {
      console.error('circuit index is out of date');
      process.exitCode = 1;
    }
    return;
  }
  writeFileSync(target, next);
  console.log(`${index.circuits.length} circuits indexed.`);
}
