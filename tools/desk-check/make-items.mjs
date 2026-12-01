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

// The studies follow the original electrical contracts in shelf order.
const studies = [
  ['Midrail reference', 'Make a half-scale reference for a meter with a high input impedance. The midpoint is a useful check on how the cookbook measures an unloaded tap.'],
  ['Coupling a changing signal', 'Carry a changing input into a resistively referenced output. Let readers compare the retained swing at the top probe with the slow offset that leaks through.'],
  ['Terminating a coil section', 'Build a low-pass network that preserves the 1000 rad/s reading while suppressing the 50000 rad/s reading. Show how the signal reaches the termination so readers can trace the loading between stages.'],
  ['Low-range meter tap', 'Make a roughly 91 mV test signal from the fixed input. This is the smallest tap in the divider series and gives the meter a reading near the bottom of its scale.'],
  ['Offset injection tap', 'Set an unloaded tap near 107 mV to model a small offset for a measurement input. The extra junction lets readers trace which resistances set the offset.'],
  ['Sensor zero-check reference', 'Provide about 130 mV for a sensor zero-check fixture. Show where to probe so a reader can recover the specified fraction from the resistance on either side.'],
  ['Lower threshold reference', 'Build a roughly 153 mV reference for a threshold detector with a high input impedance. Mark the sense node so the quiet side of the resistive network is easy to follow.'],
  ['Recorder span check', 'Give a recorder input a steady level near 180 mV. The cookbook can use this trace as a low-amplitude comparison when readers switch from a divider to a filter.'],
  ['Trim-range reference', 'Center a high-impedance trim monitor near 213 mV. Describe how loading the sense point would affect the reading so the ideal tap has a clear use.'],
  ['Quarter-scale calibration', 'Bring the probe just below quarter scale, near 248 mV. This tap lets a reader compare a discrete resistor design with the familiar one-quarter ratio.'],
  ['Bias monitor tap', 'Set a bias monitor near 281 mV from the fixed supply. Give the probe a defined DC path and make the intermediate voltage drops easy to trace.'],
  ['Near-third-scale reference', 'Aim for about 320 mV at a high-impedance input. The reference gives readers a point just below one third of the source for checking a meter scale.'],
  ['Upper calibration tap', 'Derive about 359 mV for the highest tap in the warm-up series. Trace the tap back to both rails so readers can compare its division with the low-range meter recipe.'],
  ['Fast envelope readout', 'Pass the envelope at the lower probe and attenuate the faster carrier at the upper probe. This opens the fastest of the paired RC-frequency studies in the cookbook.'],
  ['Impact pickup coupling', 'Extract fast changes from a pickup while reducing its slow baseline. Pair the trace with the envelope readout to show the opposite response at the same two probes.'],
  ['Control-voltage ripple filter', 'Keep the slow control voltage and reduce the ripple at the upper probe. Show a reader how the second node changes the signal on its way to the output.'],
  ['Edge monitor coupling', 'Send quick transitions to an edge monitor while reducing the slowly varying input. The two probe readings show how much baseline persists before the useful signal comes through.'],
  ['Tachometer averaging stage', 'Keep the slow variation in a simulated speed signal and attenuate faster chatter. The trace gives the cookbook a low-pass example at the middle pair of test frequencies.'],
  ['Tachometer pulse pickup', 'Favor fast pickup pulses over slow changes in offset. The matching averaging stage on the neighboring shelf makes the two ways of reading a speed signal comparable.'],
  ['Slow sensor readout', 'Pass the lower-frequency sensor excursion into a high-impedance readout. The upper probe measures how much faster ripple survives the loaded network.'],
  ['Vibration baseline rejection', 'Recover the quicker part of a vibration signal from a drifting baseline. Keep a resistive reference at each internal node so the modeled probe has a defined voltage.'],
  ['Trend recorder input', 'Retain slow changes at the lowest pass probe of the paired filter studies. Show how the parts attenuate the upper test frequency before it reaches the recorder.'],
  ['Motion transient pickup', 'Pick out quick motion above the slow trend at the low probe. This last high-pass study offers a counterpart to the adjacent trend recorder input.'],
  ['Fast ramp conditioning', 'Preserve the fastest pass probe in the steep-filter series and reject upper-band ripple. Bring the intermediate junctions into the drawing so a reader can follow the loaded ramp path.'],
  ['Carrier residue filter', 'Keep the changing envelope while suppressing carrier residue at the upper probe. Give readers a sequence of distinct loading points to inspect between the source and envelope readout.'],
  ['Reference ripple cleanup', 'Filter an alternating disturbance from a slowly moving reference. Show where the unwanted signal is diverted before it reaches the final reference node.'],
  ['Position readout smoothing', 'Build a steep low-pass path for the slow part of a position readout. The upper test point measures the suppression available to a probe at the end of the loaded stages.'],
  ['Command smoothing ladder', 'Pass a slow command waveform while limiting its faster modulation. Place the output beyond a working junction so the drawing explains which stages set the final amplitude.'],
  ['Supply monitor conditioning', 'Preserve the slow variation of an ideal supply monitor and cut its faster ripple. The midpoint of the steep-filter series provides a comparison with the simpler control-voltage filter.'],
  ['Sweep monitor low-pass', 'Feed a sweep monitor with its slowly changing component. Show how current divides on the way to the final probe so readers can distinguish this circuit from a single smoothing section.'],
  ['Drift measurement filter', 'Retain the slow drift that a high-impedance meter should display. The stop reading reveals how much of a faster disturbance would appear beside that drift.'],
  ['Servo feedback conditioning', 'Pass a low-frequency feedback signal with little loss at the lower probe. The cookbook can use this response to illustrate how several passive stages share the required attenuation.'],
  ['Long-trend filter', 'Build the slowest steep-filter study for a trend recorder. Give readers both the pass reading and the residual ripple so they can compare this endpoint with the fast ramp recipe.'],
];

const tiers = [
  { tier: 'starter', points: 1, cap: 5, quality: { branches: 3, nodes: 2, values: 3, junctions: 0, distance: 12 },
    effort: { minutes: 6, model: 'light', why: 'Choose several resistor values and solve one DC ratio at the tap.' } },
  { tier: 'standard', points: 3, cap: 6, quality: { branches: 4, nodes: 2, values: 4, junctions: 0, distance: 12 },
    effort: { minutes: 15, model: 'standard', why: 'Tune a loaded network at two frequencies and check that each branch changes the output.' } },
  { tier: 'showcase', points: 6, cap: 8, quality: { branches: 6, nodes: 3, values: 5, junctions: 1, distance: 12 },
    effort: { minutes: 30, model: 'heavy', why: 'Design a branching network and iterate the interacting stages until both gain limits hold.' } },
];

export function makeItems() {
  const contracts = [
    [0, allowed(warmupR), dc(500000)],
    [1, allowed(filterR, filterC, filterL), ac('high-pass', 5000, 975000, 100, 100000)],
    [2, allowed(filterR, filterC, filterL), ac('low-pass', 1000, 910000, 50000, 50000)],
  ];
  for (const resistance of warmupR.slice(0, 10)) {
    contracts.push([0, allowed(warmupR), dc(Math.floor(1000000 * resistance / (10000 + resistance)))]);
  }
  for (const capacitance of [100, 220, 470, 1000, 2200]) {
    const low = Math.floor(200000000 / (1000 * capacitance));
    const high = Math.ceil(5000000000 / (1000 * capacitance));
    contracts.push(
      [1, allowed(filterR, filterC, filterL), ac('low-pass', low, 975000, high, 200000)],
      [1, allowed(filterR, filterC, filterL), ac('high-pass', high, 975000, low, 200000)],
    );
  }
  for (const capacitance of filterC.slice(0, 10)) {
    const low = Math.floor(150000000 / (10000 * capacitance));
    const high = Math.ceil(4000000000 / (10000 * capacitance));
    contracts.push([2, allowed(filterR, filterC, filterL), ac('low-pass', low, 920000, high, 60000)]);
  }
  return contracts.map(([level, values, target], i) => {
    const id = IDS[i];
    const slot_path = `circuits/${id}.json`;
    const [title, concept] = studies[i];
    const { tier, points, quality, effort, cap } = tiers[level];
    const dc = target.kind === 'divider';
    const gain = dc ? `Keep DC gain between ${target.min_ppm} and ${target.max_ppm} ppm.`
      : `Pass ≥${target.pass_min_ppm} ppm at ${target.pass_omega} rad/s. Stop ≤${target.stop_max_ppm} ppm at ${target.stop_omega} rad/s.`;
    const summary = dc ? concept : concept + ` Test at ${target.pass_omega} and ${target.stop_omega} rad/s for pass and stop respectively.`;
    const needs = [
      gain,
      `Use ≥${quality.branches} distinct branches, ≥${quality.nodes} internal nodes and ≥${quality.values} distinct type/value pairs.`,
      ...(quality.junctions ? ['Connect at least one internal junction to three different neighboring nodes.'] : []),
      `Use at most ${cap} parts including the 1 V source. Every passive must affect the output.`,
      `Keep a wiring distance of at least ${quality.distance} out of 100 from each accepted circuit.`,
    ];
    const rules = needs.join(' ');
    return {
      item_id: id, title,
      brief: `Build the ${tier} recipe at ${slot_path}. ${summary}\n\n${rules} Use the values listed in spec.allowed.\n\nRead docs/QUALITY.md and docs/FORMAT.md. Run node tools/desk-check/local.mjs ${slot_path} and title the pull request ${id}.`,
      acceptance: `One ${tier} recipe at ${slot_path}, within 4096 bytes. ${rules} Use only allowed values and give every node a resistive reference.`,
      points, slot_path, check_kind: 'auto', depends_on: [],
      spec: { max_parts: cap, allowed: values, target, quality },
      detail: { summary, tier, effort, preview: `thumbs/${i < 3 ? '' : 'slot-'}${id}.svg`, needs },
    };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = new URL('../../desk/items/', import.meta.url);
  for (const entry of makeItems()) {
    writeFileSync(new URL(`${entry.item_id}.json`, dir), `${JSON.stringify(entry, null, 2)}\n`);
  }
  console.log('Wrote 33 circuit items, including 3 seed contracts.');
}
