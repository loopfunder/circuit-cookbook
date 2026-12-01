#!/usr/bin/env node
// Regenerate the base-branch work items from the fixed contracts below.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDS } from './circuit.mjs';

const warmupR = [1000, 1200, 1500, 1800, 2200, 2700, 3300, 3900, 4700, 5600, 6800, 8200, 10000, 12000, 15000, 18000, 22000, 27000, 33000];
const filterR = [100, 220, 470, 1000, 2200, 4700, 10000, 22000, 47000];
const filterC = [10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82, 100, 220, 470, 1000, 2200, 4700];
const filterL = [1000, 2200, 4700, 10000, 22000, 47000, 100000];
const allowed = (R, C = [], L = []) => ({ R, C, L });
const dc = (center) => ({ kind: 'divider', min_ppm: center - 5000, max_ppm: center + 5000 });
const ac = (kind, pass_omega, pass_min_ppm, stop_omega, stop_max_ppm) =>
  ({ kind, pass_omega, pass_min_ppm, stop_omega, stop_max_ppm });

function item(id, title, points, spec, hint) {
  const slot_path = `circuits/${id}.json`;
  const t = spec.target;
  const target = t.kind === 'divider'
    ? `DC gain from ${t.min_ppm} to ${t.max_ppm} ppm inclusive`
    : `${t.kind} gain at least ${t.pass_min_ppm} ppm at ${t.pass_omega} rad/s and at most ${t.stop_max_ppm} ppm at ${t.stop_omega} rad/s`;
  return {
    item_id: id,
    title,
    brief: [
      `Add one original circuit at ${slot_path} with ${target}. Gain is measured in parts per million of the input amplitude. Use at most ${spec.max_parts} parts including a single fixed source and only the values in this item's spec.allowed arrays.`,
      hint,
      `Read docs/FORMAT.md and run node tools/desk-check/local.mjs ${slot_path}. Your PR title is exactly ${id}.`,
    ].join('\n\n'),
    acceptance: `One new file at ${slot_path} within 4096 bytes. The deterministic check must prove ${target}, the part limits, valid and useful connections, and a distinct circuit.`,
    points,
    slot_path,
    check_kind: 'auto',
    depends_on: [],
    spec,
  };
}

export function makeItems() {
  const recipes = [
    ['Half-voltage divider', 10, 3, allowed(warmupR), dc(500000), 'Use a pair of equal resistors.'],
    ['AC coupling', 20, 5, allowed(filterR, filterC, filterL), ac('high-pass', 5000, 975000, 100, 100000), 'Put the capacitor between input and output, and the resistor from output to ground.'],
    ['Terminated coil filter', 30, 8, allowed(filterR, filterC, filterL), ac('low-pass', 1000, 910000, 50000, 50000), 'Use an inductive series section and a resistive load at the output.'],
  ];
  for (const resistance of warmupR.slice(0, 10)) {
    const ppm = Math.floor(1000000 * resistance / (10000 + resistance));
    recipes.push(['A warm-up', 10, 3, allowed(warmupR), dc(ppm),
      'Use two resistors and take the output at their junction. Start with a 10000 ohm resistor on the input side.']);
  }
  for (const capacitance of [100, 220, 470, 1000, 2200]) {
    const low = Math.floor(200000000 / (1000 * capacitance));
    const high = Math.ceil(5000000000 / (1000 * capacitance));
    recipes.push(
      ['One-pole low-pass', 20, 5, allowed(filterR, filterC, filterL), ac('low-pass', low, 975000, high, 200000),
        'Start with a series resistor and a capacitor from output to ground. The transition is near angular frequency 1/(R C) in SI units.'],
      ['One-pole high-pass', 20, 5, allowed(filterR, filterC, filterL), ac('high-pass', high, 975000, low, 200000),
        'Start with a series capacitor and a resistor from output to ground. The transition is near angular frequency 1/(R C) in SI units.'],
    );
  }
  for (const capacitance of filterC.slice(0, 10)) {
    const low = Math.floor(150000000 / (10000 * capacitance));
    const high = Math.ceil(4000000000 / (10000 * capacitance));
    recipes.push(['Steeper low-pass', 30, 8, allowed(filterR, filterC, filterL), ac('low-pass', low, 920000, high, 60000),
      'Try two series resistors, with a capacitor to ground at each intermediate or output node. The second section loads the first, so solve them together.']);
  }
  return recipes.map(([title, points, max_parts, values, target, hint], i) =>
    item(IDS[i], title, points, { max_parts, allowed: values, target }, hint));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = new URL('../../desk/items/', import.meta.url);
  for (const entry of makeItems()) {
    writeFileSync(new URL(`${entry.item_id}.json`, dir), `${JSON.stringify(entry, null, 2)}\n`);
  }
  console.log('Wrote 33 circuit items, including 3 seed contracts.');
}
