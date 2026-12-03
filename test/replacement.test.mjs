import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drawer } from '../src/world.js';
import { readFileSync } from 'node:fs';

const id = 'e015', maker = '~returning-builder';
const minute = 60000;
const index = circuits => ({version:1,circuits});
const circuit = (title, seconds) => ({id, title, author:maker, installedAt:seconds});
const earlier = circuit('Earlier recipe',60);
const replacement = circuit('Replacement recipe',180);
const removed = {item_id:id,kind:'removed',seq:201,at:new Date(2*minute+100).toISOString(),handle:maker};
const accepted = {...removed,kind:'accepted',seq:202,at:new Date(3*minute+2000).toISOString()};
const page = events => ({cursor:'202',live:[],events});
const board = state => ({project:{slug:'circuit-cookbook',state:'open'},items:[{item_id:id,state,by:state === 'merged' ? maker : null}]});

test('a returning maker is restored after a cached open board in either delivery order', () => {
  for (const pagesFirst of [true,false]) {
    const d = new Drawer();
    if (pagesFirst) d.publish(index([replacement]),4*minute);
    d.activity(page([removed,accepted]));
    d.availability(board('open'));
    d.publish(index([replacement]),4*minute);
    d.activity(page([]));
    d.availability(board('merged'));
    assert.deepEqual(d.pieces(),[replacement]);
  }
});

test('a withdrawal survives cached artwork even after Pages has briefly shown its vacancy', () => {
  const d = new Drawer();
  d.publish(index([earlier]),minute);
  d.activity(page([removed]));
  d.availability(board('open'));
  d.publish(index([]),2*minute);
  d.publish(index([earlier]),3*minute);
  assert.deepEqual(d.pieces(),[]);
  d.activity(page([accepted]));
  d.availability(board('merged'));
  assert.deepEqual(d.pieces(),[]);
  d.publish(index([replacement]),4*minute);
  assert.deepEqual(d.pieces(),[replacement]);
});

test('a cached merged board cannot give the returning circuit to the previous maker', () => {
  const d = new Drawer(), oldMaker = '~earlier-builder';
  d.publish(index([replacement]),4*minute);
  d.activity(page([{...removed,handle:oldMaker},accepted]));
  d.availability({project:{slug:'circuit-cookbook',state:'open'},items:[{item_id:id,state:'merged',by:oldMaker}]});
  assert.deepEqual(d.pieces(),[replacement]);
  assert.equal(d.credit(id),maker);
});

test('a cached pre-upgrade index cannot resurrect a known, dated withdrawal', () => {
  const d = new Drawer();
  d.publish(index([earlier]),minute);
  d.activity(page([removed]));
  d.publish(index([]),2*minute);
  const legacy = {...earlier};
  delete legacy.installedAt;
  d.publish(index([legacy]),3*minute);
  assert.deepEqual(d.pieces(),[]);
});

test('desk-first replacement does not fall back to an undated prior installation', () => {
  const d = new Drawer();
  d.activity(page([removed,accepted]));
  d.publish(index([replacement]),4*minute);
  assert.deepEqual(d.pieces(),[replacement]);
  d.publish(index([]),5*minute);
  const legacy = {...earlier};
  delete legacy.installedAt;
  d.publish(index([legacy]),6*minute);
  assert.deepEqual(d.pieces(),[]);
});

test('previously served undated publication cannot undo a withdrawal before the first dated index', () => {
  // This archived contribution has the same undated fields as an existing Pages response.
  const served = JSON.parse(readFileSync(new URL('../src/seed-index.json',import.meta.url))).circuits[0];
  const retired = {...served, id, author:maker};
  assert.equal(retired.installedAt,undefined);
  for (const pagesFirst of [true,false]) {
    const d = new Drawer();
    if (pagesFirst) d.publish(index([retired]),minute);
    d.activity(page([removed]));
    if (!pagesFirst) d.publish(index([retired]),minute);
    d.publish(index([]),3*minute);
    d.publish(index([retired]),4*minute);
    assert.deepEqual(d.pieces(),[]);
    d.activity(page([accepted]));
    d.publish(index([retired]),5*minute);
    assert.deepEqual(d.pieces(),[]);
    d.publish(index([replacement]),6*minute);
    assert.deepEqual(d.pieces(),[replacement]);
  }
});

test('fresh matching GitHub attribution wins over a stale board for the former maker', () => {
  const d = new Drawer();
  const githubRecipe = {...replacement,author:'new-builder'};
  d.publish(index([githubRecipe]),4*minute);
  d.activity(page([{...removed,handle:'previous-builder'},{...accepted,handle:'new-builder'}]));
  d.availability({project:{slug:'circuit-cookbook',state:'open'},items:[{item_id:id,state:'merged',by:'previous-builder'}]});
  assert.equal(d.credit(id),'new-builder');
});

test('a newer installation recovers from a clipped acceptance once its merged board is confirmed', () => {
  for (const first of ['pages','desk']) {
    const d = new Drawer();
    const healthy = board('merged');
    d.activity(page([removed]));
    if (first === 'pages') d.publish(index([replacement]),4*minute);
    d.availability(board('open'));
    d.availability({project:healthy.project,items:[{...healthy.items[0],by:'~previous-maker'}]});
    if (first === 'desk') d.publish(index([replacement]),4*minute);
    assert.deepEqual(d.pieces(),[]);
    d.availability({project:healthy.project, items:[{...healthy.items[0],merged_at:new Date(minute).toISOString()}]});
    assert.deepEqual(d.pieces(),[]);
    d.availability(healthy);
    assert.deepEqual(d.pieces(),[replacement]);
    d.activity(page([]));
    d.availability(null);
    assert.deepEqual(d.pieces(),[replacement]);
    d.publish(index([earlier]),5*minute);
    assert.deepEqual(d.pieces(),[]);
    d.publish(index([replacement]),6*minute);
    d.activity(page([{...removed,seq:203,at:new Date(5*minute).toISOString()}]));
    d.availability(healthy);
    assert.deepEqual(d.pieces(),[]);
  }
});

test('board-first confirmation binds to the published Git installation', () => {
  const d = new Drawer();
  d.activity(page([removed]));
  d.availability(board('merged'));
  d.publish(index([earlier]),4*minute);
  assert.deepEqual(d.pieces(),[]);
  d.publish(index([replacement]),4*minute);
  assert.deepEqual(d.pieces(),[replacement]);
});
