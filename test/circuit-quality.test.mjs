import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {canonicalKey,checkCircuit,loadSpec,publicationSpec} from '../tools/desk-check/circuit.mjs';
import {circuitDistance,circuitMeasures} from '../tools/desk-check/lib/quality.mjs';

const read = path => readFileSync(path,'utf8');
const references = JSON.parse(read('test/fixtures/historical/neighbors.json'));
function check(text, spec, existing = references) {
  const id = JSON.parse(text).id;
  return checkCircuit(text,{expectedId:id,spec,existing});
}

for (const id of ['e005','e014','e025']) {
  test(id + ' shortcut misses the tier floor cleared by the founding study', () => {
    const spec = loadSpec('desk/items', id);
    const {quality,...electrical} = spec;
    const study = {e005:'e001',e014:'e002',e025:'e003'}[id];
    const good = check(read('docs/seeds/'+study+'.json'),loadSpec('desk/items',study));
    assert.ok(good.ok,good.errors.join(' '));
    assert.ok(good.stats.quality.branches >= quality.branches);
    const shortcut = read('test/fixtures/lazy/'+id+'.json');
    assert.ok(check(shortcut,electrical,[]).ok);
    assert.match(check(shortcut,spec,[]).errors[0],/distinct typed branches, this slot needs at least/);
  });
}
test('all teaching seeds pass their current contracts and the six fixed historical neighbors', () => {
  for (const id of ['e001','e002','e003']) {
    const result = check(read('docs/seeds/'+id+'.json'),loadSpec('desk/items',id));
    assert.ok(result.ok,result.errors.join(' '));
  }
});
test('a typed branch counts once in parallel and only three distinct neighbors make a junction', () => {
  const data = JSON.parse(read('docs/seeds/e001.json'));
  data.parts.push({...data.parts[1],value:3300});
  assert.deepEqual(circuitMeasures(data),{branches:3,nodes:2,values:4,junctions:0});
});
test('the distance survives rewiring labels, uniform impedance scaling and a large one-value retune', () => {
  const data = JSON.parse(read('docs/seeds/e003.json'));
  const key = canonicalKey(data);
  const names = [0,1,4,2,3];
  const copy = { ...data,output:names[data.output],parts:data.parts.toReversed().map(p => p.type === 'V' ? p :
    {...p,a:names[p.b],b:names[p.a],value:p.value*(p.type==='C' ? 0.5 : 2)})};
  copy.parts[0].value *= 8;
  assert.equal(circuitDistance(key,canonicalKey(copy)),0);
  assert.equal(circuitDistance(canonicalKey(copy),key),0);
  const current = loadSpec('desk/items','e003');
  const close = check(JSON.stringify(data),current,[{name:'e033.json',key:canonicalKey(copy)}]);
  assert.match(close.errors[0],/distance 0.00.*e033.*at least 12/);
});
test('historical limits require exact bytes and the publication path', () => {
  const id = 'e001', text = read('test/fixtures/historical/e001.json'), spec = loadSpec('desk/items',id);
  assert.equal(check(text,spec,[]).ok,false);
  assert.equal(check(text,publicationSpec(spec,text,id,'desk'),[]).ok,true);
  assert.equal(publicationSpec(spec,text+' ',id,'desk'),spec);
});
test('parallel retuning can cross several ranks after a common scale change', () => {
  const bank = values => values.map(v => 'R:1:2:'+v).concat('R:0:2:1000').join('|');
  const before = bank([1000,3300,6800]);
  const after = 'R:1:2:6600|R:1:2:13600|R:1:2:18000|R:0:2:2000';
  assert.equal(circuitDistance(before,after),0);
  assert.equal(circuitDistance(after,before),0);
});
test('a peer can require more distance than the new slot', () => {
  const text = read('docs/seeds/e003.json');
  const spec = loadSpec('desk/items','e003');
  const peer = canonicalKey(JSON.parse(read('docs/seeds/e002.json')));
  assert.ok(check(text,spec,[{name:'study',key:peer}]).ok);
  assert.match(check(text,spec,[{name:'study',key:peer,distance:100}]).errors[0],/at least 100/);
});
