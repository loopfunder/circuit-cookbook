import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { IDS, checkCircuit, loadExistingKeys, loadSpec } from '../circuit.mjs';
import { makeItems } from '../make-items.mjs';

const text = (id, folder) => readFileSync(`${folder}/${id}.json`, 'utf8');

test('33 deterministic item files agree with their generator and contain ten open slots per tier', () => {
  const items = makeItems();
  assert.deepEqual(readdirSync('desk/items').sort(), IDS.map((id) => `${id}.json`));
  assert.deepEqual(items.map((item) => item.item_id), IDS);
  for (const [i, item] of items.entries()) {
    const { item_id: id, title, points, brief, acceptance, slot_path } = item;
    if (i >= 3) assert.equal(points, 10 * Math.ceil((i - 2) / 10));
    assert.equal(slot_path, `circuits/${id}.json`);
    assert.ok(title && brief.includes(slot_path) && acceptance.includes(slot_path));
    assert.deepEqual(JSON.parse(text(id, 'desk/items')), item);
    assert.deepEqual(loadSpec('desk/items', id), item.spec);
  }
  for (const points of [10, 20, 30]) assert.equal(items.slice(3).filter((item) => item.points === points).length, 10);
});

test('the seed circuits pass their item limits and are distinct', () => {
  const seeds = IDS.slice(0, 3);
  for (const id of seeds) {
    const result = checkCircuit(text(id, 'circuits'), {
      expectedId: id, spec: loadSpec('desk/items', id), existing: loadExistingKeys('circuits', { skipName: `${id}.json` }),
    });
    assert.equal(result.ok, true, result.errors.join(' '));
  }
});

test('the complete contribution example in the format passes against the actual base', () => {
  const doc = readFileSync('docs/FORMAT.md', 'utf8');
  const [, example] = /\`\`\`json\n([\s\S]+?)\n\`\`\`/.exec(doc);
  const result = checkCircuit(example, {
    expectedId: 'e004', spec: loadSpec('desk/items', 'e004'), existing: loadExistingKeys('circuits'),
  });
  assert.equal(result.ok, true, result.errors.join(' '));
  assert.equal(result.stats.measurements[0].ppm, '90909');
});
