import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { before, after, test } from 'node:test';
import { IDS, loadSpec } from '../tools/desk-check/circuit.mjs';
import { slotPlate } from '../tools/make-thumbs.mjs';
import { loadProject, matchSlot } from '../tools/desk-check/lib/common.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const project = loadProject(join(root, 'desk/project.json'));
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const known = IDS.map(id => id + '.json');
import { scheduledItems } from '../tools/make-items.mjs';
const ordered = scheduledItems();
const slot = index => ordered[index].item_id;
// Exercise the full generator even when this suite runs after installation.
let baseline, cli;
before(() => {
  baseline = mkdtempSync(join(root, '.generator-base-'));
  cpSync(join(root, 'tools'), join(baseline, 'tools'), {recursive:true});
  for (const path of ['desk/items', 'circuits', 'thumbs', 'src']) mkdirSync(join(baseline,path), {recursive:true});
  for (const name of known) cpSync(join(root,'desk/items',name), join(baseline,'desk/items',name));
  for (const name of readdirSync(join(root, 'circuits')).filter(name => known.includes(name))) {
    cpSync(join(root,'circuits',name), join(baseline,'circuits',name));
  }
  for (const path of ['desk/legacy.json', 'desk/project.json', 'desk/kit.json', 'docs/seeds']) {
    cpSync(join(root,path), join(baseline,path), {recursive:true});
  }
  cli = join(baseline,'tools/make-items.mjs');
});
after(() => rmSync(baseline, {recursive:true}));

function temporary(t) {
  const dir = mkdtempSync(join(root, '.slot-test-'));
  t.after(() => {
    assert.equal(dirname(dir), resolve(root));
    assert.ok(basename(dir).startsWith('.slot-test-'));
    rmSync(dir, { recursive: true });
  });
  return dir;
}

function run(count, dir) {
  return spawnSync(process.execPath, [cli, '--count', String(count), '--out', dir],
    { encoding: 'utf8', windowsHide: true });
}

test('a longer dry run extends the same prefix, preserves bytes and skips identical files', t => {
  const dir = temporary(t);
  const firstRun = run(3, dir);
  assert.equal(firstRun.status, 0, firstRun.stderr);
  const files = [slot(0) + '.json', 'thumbs/slot-' + slot(0) + '.svg'].map(name => join(dir, name));
  const snapshot = () => files.map(path => [readFileSync(path), statSync(path).mtimeMs]);
  const before = snapshot();
  const extended = run(12, dir);
  assert.equal(extended.status, 0, extended.stderr);
  assert.equal(run(12, dir).status, 0);
  assert.deepEqual(snapshot(), before);
  const other = temporary(t);
  assert.equal(run(12, other).status, 0);
  for (let i = 0; i < 12; i++) {
    const name = slot(i) + '.json';
    const item = json(join(dir, name));
    assert.equal(item.item_id, slot(i));
    assert.deepEqual(readFileSync(join(dir, name)), readFileSync(join(other, name)));
    assert.equal(item.detail.preview, 'thumbs/slot-' + slot(i) + '.svg');
    assert.equal(readFileSync(join(dir, item.detail.preview), 'utf8'), slotPlate(item));
  }
});

test('a conflicting ticket or plate leaves the whole prefix alone', t => {
  for (const plate of [false, true]) {
    const dir = temporary(t);
    assert.equal(run(3, dir).status, 0);
    const path = join(dir, plate ? 'thumbs/slot-' + slot(5) + '.svg' : slot(5) + '.json');
    writeFileSync(path, 'reserved', {flag:'wx'});
    const names = () => [readdirSync(dir).sort(), readdirSync(join(dir, 'thumbs')).sort()];
    const before = names();
    assert.notEqual(run(6, dir).status, 0);
    assert.deepEqual(names(), before);
    assert.equal(readFileSync(path, 'utf8'), 'reserved');
  }
});

test('invalid, missing or exhausted counts explain the limit and leave dry output empty', t => {
  const dir = temporary(t);
  assert.notEqual(spawnSync(process.execPath, [cli, '--out', dir], {windowsHide:true}).status, 0);
  assert.notEqual(spawnSync(process.execPath, [cli, '--count', '1'], {windowsHide:true}).status, 0);
  for (const count of ['0', '-1', '1.5', '9999']) {
    const result = run(count, dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Usage:|additional designs are scheduled/);
    assert.deepEqual(readdirSync(dir), []);
  }
});

test('planning checks the accepted neighbors before allocating a new commission', t => {
  const dir = temporary(t);
  const installed = join(dir,'catalog');
  cpSync(baseline,installed,{recursive:true});
  writeFileSync(join(installed,'circuits/e033.json'),'{}',{flag:'wx'});
  const result = spawnSync(process.execPath,[join(installed,'tools/make-items.mjs'),'--count','1','--out',join(dir,'out')],
    {encoding:'utf8',windowsHide:true});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/could not verify base circuit circuits\/e033/);
});

test('every scheduled commission installs with its own requirements and target artwork', async t => {
  const { planItems } = await import('../tools/make-items.mjs');
  const dir = temporary(t);
  for (const [count, written] of [[173, 173], [178, 5], [178, 0]]) {
    const result = run(count, dir);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('Wrote ' + written + ' new tickets.'));
    t.diagnostic('node tools/make-items.mjs --count ' + count + ' --out ' + basename(dir) + ' | ' + result.stdout.trim());
  }
  assert.equal(readdirSync(dir).filter(name => /^e\d{3}\.json$/.test(name)).length, 178);
  assert.equal(readdirSync(join(dir, 'thumbs')).length, 178);
  const baseItems = known.map(name => json(join(root, 'desk/items', name)));
  const targets = new Set(baseItems.map(item => JSON.stringify(item.spec.target)));
  const families = new Set();
  const titles = new Set(baseItems.map(item => item.title));
  const kinds = new Set();
  const tiers = {starter: [1, 6], standard: [3, 15], showcase: [6, 30]};
  const digest = createHash('sha256');
  let largestRow = 0;
  const plans = planItems(178, baseline);
  const specsDir = join(baseline,'desk/items');
  const existingDir = join(baseline,'circuits');
  const registry = (...args) => {
    const result = spawnSync(process.execPath, [join(baseline,'tools/registry/build-circuits-index.mjs'), ...args],
      {cwd:baseline, encoding:'utf8', windowsHide:true});
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return json(join(existingDir,'index.json'));
  };
  const originalIndex = registry();
  registry('--seed-preview');
  const drawings = new Set();
  assert.equal(plans.length, 178);
  for (const [index, item] of plans.entries()) {
    const {item_id, detail, spec} = item;
    assert.equal(matchSlot(project, item.slot_path)?.itemId, item_id);
    assert.equal(item_id, slot(index));
    assert.ok(!known.includes(item_id + '.json'));
    assert.equal(item.slot_path, 'circuits/' + item_id + '.json');
    const row = readFileSync(join(dir, item_id + '.json'));
    assert.deepEqual(JSON.parse(row), item);
    assert.ok(row.length <= 4096);
    largestRow = Math.max(largestRow, row.length);
    const svg = readFileSync(join(dir, detail.preview), 'utf8');
    assert.equal(svg, slotPlate(item));
    const drawing = svg.replace(/<title>.*?<\/title>|<text [^>]+>.*?<\/text>/g,'');
    assert.ok(!drawings.has(drawing), item_id + ' repeats a target drawing');
    drawings.add(drawing);
    digest.update(row).update(svg);
    assert.ok(!titles.has(item.title));
    titles.add(item.title);
    const target = JSON.stringify(spec.target);
    // RC and RL design exercises may share probe readings but require disjoint reactive kits.
    const familyTarget = target + '/' + Boolean(spec.allowed.C.length) + '/' + Boolean(spec.allowed.L.length);
    assert.ok(!targets.has(target) && !families.has(familyTarget));
    families.add(familyTarget);
    assert.deepEqual([item.points, detail.effort.minutes], tiers[detail.tier]);
    assert.ok(detail.effort.why.length && detail.effort.why.length <= 200);
    for (const requirement of detail.needs) {
      assert.ok(requirement.length <= 120 && item.brief.includes(requirement) && item.acceptance.includes(requirement));
    }
    assert.doesNotMatch(JSON.stringify(item), /!|\b(token|money|prizes?|sokoban)\b/i);
    kinds.add(detail.tier + '/' + spec.target.kind);
    cpSync(join(dir, item_id + '.json'), join(specsDir, item_id + '.json'), {force:false, errorOnExist:true});
    cpSync(join(dir, detail.preview), join(baseline, detail.preview), {force:false, errorOnExist:true});
    assert.deepEqual(loadSpec(specsDir, item_id), spec);
  }
  assert.equal(kinds.size, 5);
  t.diagnostic(JSON.stringify({largestRow, sha256: digest.digest('hex')}));
  // The live shelf must preserve the originals and expose every new brief.
  const installed = registry();
  assert.deepEqual(installed.circuits, originalIndex.circuits);
  assert.deepEqual(installed.studies, originalIndex.studies);
  assert.deepEqual(installed.slots, [...originalIndex.slots, ...plans.map(item =>
    ({id:item.item_id, title:item.title, detail:item.detail}))]);
  for (const item of plans) assert.equal(readFileSync(join(baseline,item.detail.preview),'utf8'), slotPlate(item));
  registry('--seed-preview','--check');
  registry('--seed-preview');
  registry('--seed-preview','--check');
  const fallback = json(join(baseline,'src/seed-index.json'));
  assert.deepEqual(fallback.slots, installed.slots);
  assert.equal(fallback.lastCommission, plans.at(-1).item_id);
});
