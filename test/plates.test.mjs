import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rmSync } from 'node:fs';
import { makeThumbs } from '../tools/make-thumbs.mjs';

test('a slot study becomes the accepted wiring plate and returns when reopened', t => {
  const root = mkdtempSync(join(tmpdir(), 'cookbook-thumbs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['circuits', 'desk/items']) mkdirSync(join(root, dir), { recursive: true });
  const id = 'e010';
  const item = {item_id:id, detail:{tier:'starter'}, spec:{target:{kind:'divider', min_ppm:230000,max_ppm:250000}}};
  const circuit = {id, title:'Rail and tap', output:2, parts:[
    {type:'V',a:1,b:0},{type:'R',a:1,b:2,value:3300},{type:'R',a:2,b:0,value:1000}]};
  writeFileSync(join(root, 'desk/items', id + '.json'), JSON.stringify(item));
  const read = name => readFileSync(join(root, 'thumbs', name + '.svg'), 'utf8');
  makeThumbs(root);
  const ghost = read('slot-' + id);
  assert.match(ghost, /STARTER/);
  assert.match(ghost, /230000.*250000/);
  const accepted = join(root, 'circuits', id + '.json');
  writeFileSync(accepted, JSON.stringify(circuit));
  makeThumbs(root);
  const plate = read(id);
  assert.ok(Buffer.byteLength(plate) < 20000);
  assert.match(plate, /3300/);
  assert.match(plate, /232.56 mV · OUT 2/);
  assert.equal(read('slot-' + id), plate);
  makeThumbs(root, { check:true });
  writeFileSync(accepted, JSON.stringify({...circuit,output:1}));
  assert.throws(() => makeThumbs(root,{check:true}), /stale/);
  rmSync(accepted);
  makeThumbs(root);
  assert.equal(read('slot-' + id), ghost);
  assert.throws(() => read(id), /ENOENT/);
});
