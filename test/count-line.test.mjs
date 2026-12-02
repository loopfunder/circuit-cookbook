import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countLine, readBoard } from '../src/count-line.js';
import { COUNT_WORDS, SEED_IDS } from '../src/count-words.js';

const kit = JSON.parse(readFileSync(new URL('../desk/kit.json', import.meta.url), 'utf8'));
const [a, b, c] = kit.seedIds;
const prefix = a.replace(/\d+$/, '');
const id = (n) => prefix + String(n).padStart(3, '0');

test('founding ids on the site match the desk kit seed list', () => {
  assert.deepEqual([...SEED_IDS].sort(), [...kit.seedIds].sort());
});

test('count line splits founding from contributors and takes open and tickets from the board', () => {
  const board = {
    counters: { open: 3, merged: 2 },
    items: [
      { item_id: id(4), state: 'merged' },
      { item_id: id(5), state: 'merged' },
      { item_id: id(6), state: 'open' },
      { item_id: id(7), state: 'open' },
      { item_id: id(8), state: 'open' },
    ],
  };
  const line = countLine([a, b, c, id(4), id(5)], board, COUNT_WORDS, SEED_IDS);
  assert.equal(line.built, 5);
  assert.equal(line.founding, 3);
  assert.equal(line.contributors, 2);
  assert.equal(line.open, 3);
  assert.equal(line.tickets, 5);
  assert.match(line.text, /^5 \S.* 3 founding, 2 by contributors · 3 open of 5 /);
  assert.deepEqual([...line.builtIds].sort(), [a, b, c, id(4), id(5)].sort());
});

test('a repository piece whose ticket is not merged on the board is not counted as built', () => {
  const board = { counters: { open: 1 }, items: [{ item_id: id(4), state: 'open' }] };
  const line = countLine([a, b, c, id(4)], board, COUNT_WORDS, SEED_IDS);
  assert.equal(line.built, 3);
  assert.equal(line.contributors, 0);
  assert.equal(line.builtIds.has(id(4)), false);
});

test('without a board read the line keeps the built and founding part and no open or ticket numbers', () => {
  const line = countLine([a, b, c, id(4)], null, COUNT_WORDS, SEED_IDS);
  assert.equal(line.board, false);
  assert.match(line.text, /^4 .*, 3 founding$/);
  assert.doesNotMatch(line.text, /open|of \d/);
});

test('a failed or foreign board read resolves to null', async () => {
  assert.equal(await readBoard('x', async () => ({ ok: false })), null);
  assert.equal(await readBoard('x', async () => { throw Error('offline'); }), null);
  assert.equal(await readBoard('x', async () => ({ ok: true, json: async () => ({ project: 'y', items: [] }) })), null);
  assert.equal(await readBoard('x', async () => ({ ok: true, json: async () => ({ project: { slug: 'y' }, items: [] }) })), null);
  const board = { project: { slug: 'x' }, items: [] };
  assert.deepEqual(await readBoard('x', async () => ({ ok: true, json: async () => board })), board);
});
