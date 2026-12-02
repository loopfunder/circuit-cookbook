import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { planItems, scheduledItems } from '../tools/make-items.mjs';
import { checkFile } from '../tools/desk-check/circuit.mjs';

test('public planning returns only reproducible commission rows outside the reservations', () => {
  const rows = scheduledItems();
  const reserved = new Set(Array.from({length:33}, (_, i) => 'e' + String(i + 1).padStart(3, '0')));
  assert.equal(rows.length, 178);
  const originalDivider = JSON.parse(readFileSync('desk/items/e001.json')).spec.allowed.R;
  for (const row of rows) {
    if (row.spec.target.kind === 'divider') {
      assert.ok(row.spec.allowed.R.every(r => !originalDivider.includes(r)));
    }
    assert.ok(!reserved.has(row.item_id));
    assert.deepEqual(Object.keys(row.spec).sort(), ['allowed','max_parts','quality','target']);
    assert.deepEqual(Object.keys(row.detail).sort(), ['effort','needs','preview','summary','tier']);
  }
  if (!existsSync('desk/items/e034.json')) {
    const [first] = planItems(1);
    assert.deepEqual(Object.keys(first), Object.keys(rows[0]));
    assert.deepEqual(first, rows[0]);
  }
});

test('open-slot positive fixtures are excluded from the public tree', () => {
  for (const id of ['e005','e014','e025']) assert.equal(existsSync('test/fixtures/circuits/' + id + '.json'), false);
});

test('a worked teaching edition cannot be submitted to a different commission', () => {
  const data = JSON.parse(readFileSync('docs/seeds/e003.json'));
  for (const id of ['e025','e026','e027']) {
    for (const output of [2,3,4]) {
      const verdict = checkFile({text:JSON.stringify({...data, id, output}), itemId:id,
        specsDir:'desk/items', existingDir:'circuits'});
      assert.equal(verdict.accepted, false);
      assert.match(verdict.reason, /study-e003|passband|stopband/);
    }
  }
});
