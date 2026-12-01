#!/usr/bin/env node
// Produce the static index from merged circuit files and the adding commits.
// Credit comes from the latest addition in topological history. Only the
// trusted desk App may credit a builder through a Builder: ~handle line.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCircuit, IDS, LIMITS, loadSpec } from '../desk-check/circuit.mjs';
import { exactArithmetic, gainPpm, solveNetwork } from '../desk-check/lib/network.mjs';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NOREPLY_RE = /^(?:[0-9]+\+)?([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})@users\.noreply\.github\.com$/i;
const DESK_APP_RE = /^\d+\+loopfunder-desk\[bot\]@users\.noreply\.github\.com$/;
const BUILDER_LINE_RE = /^Builder: ~([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/;

export function handleFrom({ email, name }) {
  const m = NOREPLY_RE.exec(email ?? '');
  if (m) return m[1].toLowerCase();
  if (typeof name === 'string' && HANDLE_RE.test(name)) return name.toLowerCase();
  return null;
}

export function authorFrom({ email, name, message }) {
  if (DESK_APP_RE.test(email ?? '')) {
    for (const line of String(message ?? '').split(/\r?\n/)) {
      const m = BUILDER_LINE_RE.exec(line);
      if (m) return `~${m[1].toLowerCase()}`;
    }
  }
  return handleFrom({ email, name });
}

// git log output, one record per adding commit ("e-mail NUL name NUL message RS"), newest first
// (--topo-order: a commit is listed before its ancestors whatever its date says). The commit that
// added the file as it exists now is the first record.
export function parseLog(out) {
  const records = String(out).split('\x1e').map((r) => r.replace(/^\n/, '')).filter((r) => r.trim());
  const newest = records[0];
  if (!newest) return {};
  const [email, name, message] = newest.split('\0');
  return { email, name, message };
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

export function buildCircuitsIndex(entries) {
  const circuits = [];
  const skipped = [];
  for (const e of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = e.file.replace(/\.json$/, '');
    try {
      const spec = loadSpec(join(ROOT, 'desk', 'items'), id);
      // Recheck historical item contracts independently. Cross-slot
      // de-duplication belongs to the PR check against the merge base.
      const result = checkCircuit(e.text, { expectedId: id, spec });
      if (!result.ok) throw new Error(result.errors[0]);
      circuits.push({
        ...result.data,
        author: authorFrom(e) ?? (SEEDS.includes(id) ? SEED_AUTHOR : 'unknown'),
        target: spec.target,
        stats: result.stats,
        response: responseFor(result.data, spec.target, result.stats.measurements),
      });
    } catch (error) {
      skipped.push({ file: e.file, reason: error.message });
    }
  }
  return { index: { version: 1, generated_by: 'tools/registry/build-circuits-index.mjs', circuits }, skipped };
}

export function addedBy(file, cwd = ROOT) {
  try {
    return parseLog(execFileSync('git', ['log', '--topo-order', '--diff-filter=A', '--format=%ae%x00%an%x00%B%x1e', '--', `circuits/${file}`], {
      cwd, stdio: ['ignore', 'pipe', 'ignore'],
    }).toString());
  } catch {
    return {};
  }
}

function main() {
  const args = new Set(process.argv.slice(2));
  const seedPreview = args.has('--seed-preview');
  const preview = seedPreview || args.has('--preview');
  const dir = join(ROOT, 'circuits');
  const knownFiles = (seedPreview ? SEEDS : IDS).map((id) => `${id}.json`);
  const files = readdirSync(dir).filter((file) => knownFiles.includes(file));
  const entries = files.map((file) => ({
    file, text: readFileSync(join(dir, file), 'utf8'), ...(preview ? {} : addedBy(file)),
  }));
  const { index, skipped } = buildCircuitsIndex(entries);
  if (skipped.length) {
    for (const s of skipped) console.error(`could not index ${s.file}: ${s.reason}`);
    process.exitCode = 1;
    return;
  }
  const target = seedPreview ? join(ROOT, 'src', 'seed-index.json') : join(dir, 'index.json');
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
