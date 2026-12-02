import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { IDS, checkCircuit, loadSpec } from '../circuit.mjs';
import { makeItems } from '../make-items.mjs';
import { scheduledItems } from '../../make-items.mjs';
import { slotPlate, circuitPlate } from '../../make-thumbs.mjs';

test('all 33 item contracts and previews reproduce from the generator', () => {
  const items = makeItems();
  const inventory = readdirSync('desk/items').sort();
  const originals = IDS.map(id => id + '.json');
  assert.deepEqual(inventory.filter(name => originals.includes(name)), originals);
  const expansion = new Map(scheduledItems().map(item => [item.item_id + '.json', item]));
  for (const name of inventory.filter(name => !originals.includes(name))) {
    const expected = expansion.get(name);
    assert.ok(expected, name);
    assert.deepEqual(JSON.parse(readFileSync('desk/items/' + name)), expected);
    assert.deepEqual(loadSpec('desk/items', expected.item_id), expected.spec);
    const accepted = 'circuits/' + name;
    const plate = existsSync(accepted) ? circuitPlate(JSON.parse(readFileSync(accepted))) : slotPlate(expected);
    assert.equal(readFileSync(expected.detail.preview, 'utf8'), plate);
  }
  assert.deepEqual(items.map(item => item.item_id), IDS);
  assert.equal(new Set(items.map(item => item.title)).size, items.length);
  assert.equal(new Set(items.map(item => item.detail.summary)).size, items.length);
  for (const [i, item] of items.entries()) {
    const { item_id: id, points, brief, acceptance, slot_path, detail, spec } = item;
    const tier = i < 3 ? i : Math.floor((i - 3) / 10);
    assert.equal(slot_path, 'circuits/' + id + '.json');
    assert.equal(detail.tier, ['starter', 'standard', 'showcase'][tier]);
    assert.equal(points, [1, 3, 6][tier]);
    assert.deepEqual(Object.keys(detail).sort(), ['effort', 'needs', 'preview', 'summary', 'tier']);
    assert.deepEqual(Object.keys(detail.effort).sort(), ['minutes', 'model', 'why']);
    assert.ok(detail.summary.length >= 20 && detail.summary.length <= 600);
    assert.ok(Number.isInteger(detail.effort.minutes) && detail.effort.minutes >= 1 && detail.effort.minutes <= 600);
    assert.ok(['light', 'standard', 'heavy'].includes(detail.effort.model));
    assert.ok(detail.effort.why.length && detail.effort.why.length <= 200 && !detail.effort.why.includes('\n'));
    assert.ok(detail.needs.length >= 1 && detail.needs.length <= 8);
    assert.ok(detail.needs.every(need => need.length && need.length <= 120 && !need.includes('\n')));
    assert.equal(detail.preview, 'thumbs/' + (i < 3 ? '' : 'slot-') + id + '.svg');
    for (const prose of [brief, acceptance]) {
      assert.ok(prose.includes(slot_path) && prose.includes(detail.tier));
      for (const need of detail.needs) assert.ok(prose.includes(need), need);
    }
    assert.deepEqual(JSON.parse(readFileSync('desk/items/' + id + '.json')), item);
    assert.deepEqual(loadSpec('desk/items', id), spec);
  }
});

test('the format illustration delivers its historical divider gain and falls below the current floor', () => {
  const doc = readFileSync('docs/FORMAT.md', 'utf8');
  const [, example] = /```json\n([\s\S]+?)\n```/.exec(doc);
  const spec = loadSpec('desk/items', 'e004');
  const result = checkCircuit(example, { expectedId: 'e004', spec });
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /branch|node|value/);
  const circuit = JSON.parse(example);
  const [upper, lower] = circuit.parts.filter(part => part.type === 'R');
  assert.equal(Math.floor(1e6 * lower.value / (upper.value + lower.value)), 90909);
});
