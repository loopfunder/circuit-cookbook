import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduledItems } from '../tools/make-items.mjs';
import { Drawer, marker } from '../src/world.js';

test('filter briefs specify a single common-grid corner interval per family and direction', () => {
  const keys = new Set(), dividers = [];
  for (const item of scheduledItems()) {
    const {target, allowed} = item.spec;
    if (target.kind === 'divider') { dividers.push(target); continue; }
    const band = target.corner_low;
    assert.ok(Number.isSafeInteger(band),item.item_id);
    const key = [target.kind, allowed.C.length ? 'RC' : 'RL', band].join('/');
    assert.ok(!keys.has(key),key); keys.add(key);
    assert.ok(item.detail.needs.some(line=>line.includes('corner') && line.includes(String(band))));
  }
  for(const left of dividers) for(const right of dividers) if(left!==right)
    assert.ok(left.min_ppm>right.max_ppm || right.min_ppm>left.max_ppm);
  assert.ok(keys.size + dividers.length>=100);
});

test('only a matching open desk row enables a source commission to be claimed', () => {
  const drawer = new Drawer();
  const {item_id:id,title,detail} = scheduledItems()[0];
  drawer.publish({version:1,circuits:[],slots:[{id,title,detail}]},0);
  const project={slug:'circuit-cookbook',state:'open'};
  const ticket={item_id:id,title,detail,state:'open',slot_path:'circuits/'+id+'.json',live_agents:0};
  assert.match(marker(drawer.status(id)),/unconfirmed/i);
  drawer.availability({project,items:[]});
  assert.match(marker(drawer.status(id)),/study/i);
  drawer.availability({project,items:[ticket]});
  assert.equal(drawer.status(id),null);
  for(const changed of [{title:'Different task'},{slot_path:'other'},{detail:{...detail,summary:'Changed'}},{live_agents:1},{state:'taken'},{state:'merged'}]){
    drawer.availability({project,items:[{...ticket,...changed}]});
    assert.ok(drawer.status(id));
  }
  drawer.availability(null);
  assert.match(marker(drawer.status(id)),/unconfirmed/i);
});

test('only desk acceptance can give a bare name a verified account marker', async () => {
  const { placed, handle } = await import('../src/world.js');
  assert.equal(placed('book-editor', false), 'Git author · book-editor');
  assert.equal(placed('book-editor', true), 'Placed by @book-editor');
  assert.equal(placed('~desk-editor', false), 'Placed by ~desk-editor');
  assert.equal(handle('reader'), 'reader');
});
