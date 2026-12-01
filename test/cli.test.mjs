import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const check = resolve('tools/desk-check/circuit.mjs');
const final = resolve('tools/desk-check/final.mjs');
const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
const read = (id) => readFileSync(`test/fixtures/historical/${id}.json`);
const itemSpec = (id) => readFileSync(`desk/items/${id}.json`, 'utf8');

test('checker and final stage consume the gate receipt and fixed base paths', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'circuit-cli-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const existingDir = join(dir, 'base-circuits');
  const specsDir = join(dir, 'base-specs');
  mkdirSync(existingDir);
  mkdirSync(specsDir);
  writeFileSync(join(dir, 'legacy.json'), '{}');
  writeFileSync(join(specsDir, 'e001.json'), itemSpec('e001'));
  const bytes = readFileSync('docs/seeds/e002.json');
  const receipt = { kind: 'add', item_id: 'e002', path: 'circuits/e002.json', file: 'submission.json',
    bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const gate = join(dir, 'gate.json');
  const submission = join(dir, receipt.file);
  const output = (...args) => run(check, '--gate', gate, '--out', dir, ...args);
  const both = ['--existing', existingDir, '--specs', specsDir];
  const result = () => JSON.parse(readFileSync(join(dir, 'verdict.json'), 'utf8'));
  const finalStatus = () => run(final, '--stage', 'circuit', '--out', dir).status;

  const setGate = (record) => writeFileSync(gate, JSON.stringify(record));
  setGate(receipt);
  writeFileSync(submission, bytes);
  // A PR-adjacent item with permissive limits never substitutes for base.
  writeFileSync(join(dir, 'e002.json'), itemSpec('e002'));
  assert.match(output(...both).stdout, /missing base item/);
  assert.equal(finalStatus(), 1);
  assert.match(output('--specs', specsDir).stdout, /requires --existing and --specs/);
  assert.match(output('--existing', existingDir).stdout, /requires --existing and --specs/);
  const incomplete = JSON.parse(itemSpec('e002'));
  delete incomplete.spec.quality;
  writeFileSync(join(specsDir, 'e002.json'), JSON.stringify(incomplete));
  assert.match(output(...both).stdout, /needs quality minimums/);
  writeFileSync(join(specsDir, 'e002.json'), itemSpec('e002'));
  assert.match(output(...both).stdout, /^ACCEPTED: e002 \(5 parts, 4 nodes, /);
  assert.equal(finalStatus(), 0);
  assert.equal(run(final, '--stage', 'gate', '--out', dir).status, 1);

  setGate({ ...receipt, file: '../circuits/e002.json' });
  assert.match(output(...both).stdout, /fixed extracted submission/);
  setGate({ ...receipt, sha256: 'a'.repeat(64) });
  assert.match(output(...both).stdout, /does not match the gate receipt/);
  setGate(receipt);

  writeFileSync(join(existingDir, 'e001.json'), 'broken base data');
  assert.match(output(...both).stdout, /could not verify base circuit/);
  writeFileSync(join(existingDir, 'e001.json'), bytes.toString().replace('e002', 'e001'));
  assert.match(output(...both).stdout, /same circuit as circuits\/e001.json/);
  assert.equal(finalStatus(), 1);

  setGate({ kind: 'remove', path: 'circuits/e002.json', item_id: 'e002' });
  rmSync(submission);
  assert.match(output().stdout, /^ACCEPTED: removal of circuits\/e002.json by the desk/);
  assert.equal(result().kind, 'remove');
  assert.equal(finalStatus(), 0);
  setGate({ kind: 'remove', path: 'circuits/e003.json', item_id: 'e002' });
  assert.match(output().stdout, /invalid path or item id/);
  assert.equal(finalStatus(), 1);
});

test('direct checker rejects a byte order mark, invalid UTF-8, raw NUL and oversize data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'circuit-bytes-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = join(dir, 'e002.json');
  for (const [bytes, reason] of [
    [Buffer.from([0xef, 0xbb, 0xbf, 0x7b]), /byte order mark/],
    [Buffer.from([0xbf]), /valid UTF-8/],
    [Buffer.from([0]), /NUL/],
    [Buffer.alloc(4097, 32), /4096/],
  ]) {
    writeFileSync(file, bytes);
    const result = run(check, file);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, reason);
  }
});

test('a direct checker input cannot redirect through a symlink', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'circuit-link-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = join(dir, 'e002.json');
  symlinkSync(resolve('circuits/e002.json'), file);
  assert.match(run(check, file).stdout, /regular file/);
});

test('the contribution CLI and checked-in site snapshot are usable without a repository history', (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'circuit-preview-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  for (const path of ['tools/desk-check', 'tools/registry', 'tools/make-thumbs.mjs', 'docs/seeds', 'desk']) {
    cpSync(path, join(dir, path), { recursive: true });
  }
  mkdirSync(join(dir, 'circuits'));
  mkdirSync(join(dir, 'src'));
  for (const id of ['e001', 'e002', 'e003']) {
    writeFileSync(join(dir, `circuits/${id}.json`), read(id));
  }
  cpSync('src/seed-index.json', join(dir, 'src/seed-index.json'));

  writeFileSync(join(dir, 'circuits/e003.json'), readFileSync('docs/seeds/e003.json'));
  const local = run(join(dir, 'tools/desk-check/local.mjs'), join(dir, 'circuits/e003.json'));
  assert.equal(local.status, 0, local.stdout + local.stderr);
  assert.match(local.stdout, /^ACCEPTED: e003 /m);
  writeFileSync(join(dir, 'circuits/e003.json'), read('e003'));
  const snapshot = run(join(dir, 'tools/registry/build-circuits-index.mjs'), '--seed-preview', '--check');
  assert.equal(snapshot.status, 0, snapshot.stdout + snapshot.stderr);
});
