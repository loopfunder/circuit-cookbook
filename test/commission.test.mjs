import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { checkCircuit, checkFile, loadSpec } from '../tools/desk-check/circuit.mjs';
import { loadProject, matchSlot } from '../tools/desk-check/lib/common.mjs';

const project = loadProject('desk/project.json');
const asText = data => JSON.stringify(data);
const slot = id => `circuits/${id}.json`;

test('the bounded circuit namespace maps each scheduled path to exactly its own id', () => {
  for (let n = 0; n <= 999; n++) {
    const id = 'e' + String(n).padStart(3, '0');
    assert.equal(matchSlot(project, slot(id))?.itemId, n >= 1 && n <= 241 ? id : undefined, id);
  }
});

test('expanded submissions require the base commission for their own slot', t => {
  const dir = mkdtempSync(resolve('.commission-test-'));
  t.after(() => rmSync(dir, {recursive:true}));
  const specsDir = join(dir, 'items');
  const existingDir = join(dir, 'circuits');
  mkdirSync(specsDir);
  mkdirSync(existingDir);
  cpSync('desk/legacy.json', join(dir, 'legacy.json'));
  const id = 'e241';
  // A bench-only parts kit and target for testing commission identity.
  const item = {spec:{max_parts:5, allowed:{R:[22,33,47,68,100],C:[],L:[]},
    target:{kind:'divider', min_ppm:200000,max_ppm:700000},
    quality:{branches:3,nodes:2,values:3,junctions:0,distance:12}}};
  const circuit = {id, title:'Bench divider', purpose:'Read the second tap.', output:3,
    parts:[{type:'V',a:1,b:0},{type:'R',a:1,b:2,value:22},
      {type:'R',a:2,b:3,value:47},{type:'R',a:3,b:0,value:68},{type:'R',a:2,b:0,value:100}]};
  const submit = data => checkFile({text:asText(data), itemId:id, existingDir, specsDir});
  const commission = (name, path) => writeFileSync(join(specsDir, name + '.json'),
    asText({...item, item_id:name, slot_path:path}));
  commission('e240', slot('e240'));
  assert.match(submit(circuit).reason, /missing base item/);
  assert.equal(checkCircuit(asText(circuit), {expectedId:id, spec:loadSpec(specsDir, 'e240')}).ok, false);
  commission(id, slot('e240'));
  assert.match(submit(circuit).reason, /slot_path/);
  commission(id, slot(id));
  assert.equal(submit(circuit).accepted, true);
  assert.match(submit({...circuit, id:'e240'}).reason, /slot id/);
  assert.match(submit({...circuit, output:1}).reason, /internal node/);
  const peer = {...circuit, id:'e240', parts:structuredClone(circuit.parts)};
  peer.parts[1].value = 33;
  const accepted = checkFile({text:asText(peer), itemId:'e240', existingDir, specsDir});
  assert.ok(accepted.accepted, accepted.reason);
  writeFileSync(join(existingDir, 'e240.json'), asText(peer));
  assert.match(submit(circuit).reason, /distance .*e240.*at least 12/);
});
