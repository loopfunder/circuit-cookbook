// End-to-end gate runs against real git repositories built in a temp folder,
// the way CI uses it: a merge commit whose first parent is base, a name-status
// listing written to a file, and the gate CLI reading the repository as data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'gate.mjs');
const CIRCUIT = join(dirname(fileURLToPath(import.meta.url)), '..', 'circuit.mjs');
const FINAL = join(dirname(fileURLToPath(import.meta.url)), '..', 'final.mjs');

// The starting kit can be verified without running a VCS executable.
const gitSkip = process.env.DESK_SKIP_NATIVE_GIT === '1' ? 'no git commands requested'
  : spawnSync('git', ['--version']).status !== 0 && 'git not installed';

const project = {
  slug: 'test-project',
  check_name: 'desk-check',
  slots: [{ pattern: '^circuits/(?<item>e[0-9]{3})\\.json$', item_id: '{item}', max_bytes: 4096 }],
  protected: ['tools/**', '.github/**', 'desk/**', 'package.json'],
};

const source = { type: 'V', a: 1, b: 0 };
const resistor = (a, b, value) => ({ type: 'R', a, b, value });
const BASE_CIRCUIT = {
  id: 'e001', title: 'Base circuit', purpose: 'Set a reference voltage.', output: 2,
  parts: [source, resistor(1, 2, 100), resistor(2, 0, 100)],
};
const GOOD_CIRCUIT = {
  ...BASE_CIRCUIT, id: 'e002', title: 'Test circuit',
  parts: [source, resistor(1, 3, 1000), resistor(3, 2, 1000), resistor(2, 0, 1000)],
};
const E002_ITEM = {
  item_id: 'e002', slot_path: 'circuits/e002.json',
  spec: { quality: { branches:3,nodes:2,values:1,junctions:0,distance:12 }, max_parts: 5, allowed: { R: [100, 1000], C: [], L: [] },
    target: { kind: 'divider', min_ppm: 330000, max_ppm: 340000 } },
};

function makeRepo(prChange, proj = project) {
  const root = mkdtempSync(join(tmpdir(), 'desk-gate-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const env = {
    ...process.env,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  git('init', '-q', '-b', 'main', '--template=');
  mkdirSync(join(repo, 'circuits'));
  writeFileSync(join(repo, 'circuits', 'e001.json'), JSON.stringify(BASE_CIRCUIT));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'pr');
  prChange(repo, git);
  git('add', '-A');
  git('commit', '-q', '-m', 'pr');
  git('checkout', '-q', '--detach', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
  const scratch = join(root, 'scratch');
  mkdirSync(scratch);
  writeFileSync(join(scratch, 'name-status.z'), execFileSync('git', ['diff', '--name-status', '-z', '--no-renames', 'HEAD^1', 'HEAD'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }));
  writeFileSync(join(root, 'project.json'), JSON.stringify(proj));
  return { root, repo, scratch };
}

function runGate({ root, repo, scratch }, title, facts = {}) {
  const r = spawnSync(process.execPath, [GATE, '--repo', join(repo, '.git'), '--name-status', join(scratch, 'name-status.z'), '--project', join(root, 'project.json'), '--out', scratch], {
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? tmpdir(), HOME: root, ...(title === undefined ? {} : { PR_TITLE: title }), ...facts },
    encoding: 'utf8',
  });
  return r;
}

// The two steps after the gate, as the workflow runs them: the circuit step only
// when the gate passed, the verdict step always.
function runRest({ root, scratch }, gateStatus, { existing, specs } = {}) {
  const opts = { env: { PATH: process.env.PATH }, encoding: 'utf8' };
  const baseCircuits = join(root, 'base-circuits');
  const baseSpecs = join(root, 'base-specs');
  mkdirSync(baseCircuits, { recursive: true });
  mkdirSync(baseSpecs, { recursive: true });
  writeFileSync(join(root,'legacy.json'), '{}');
  writeFileSync(join(baseSpecs,'e001.json'), JSON.stringify({...E002_ITEM,item_id:'e001',slot_path:'circuits/e001.json'}));
  for (const [name, text] of Object.entries(existing ?? { 'e001.json': JSON.stringify(BASE_CIRCUIT) })) {
    writeFileSync(join(baseCircuits, name), text);
  }
  for (const [name, text] of Object.entries(specs ?? { 'e002.json': JSON.stringify(E002_ITEM) })) {
    writeFileSync(join(baseSpecs, name), text);
  }
  const circuit =
    gateStatus === 0
      ? spawnSync(process.execPath, [CIRCUIT, '--gate', join(scratch, 'gate.json'), '--existing', baseCircuits, '--specs', baseSpecs, '--out', scratch], opts)
      : null;
  const final = spawnSync(process.execPath, [FINAL, '--out', scratch, '--stage', 'circuit'], opts);
  return { circuit, final };
}

test('real git: a single added circuit passes gate and is extracted as data', { skip: gitSkip }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'circuits', 'e002.json'), '{"id":"e002"}'));
  try {
    const r = runGate(ctx, 'e002');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: circuits\/e002\.json -> e002/m);
    assert.equal(readFileSync(join(ctx.scratch, 'submission.json'), 'utf8'), '{"id":"e002"}');
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.item_id, 'e002');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a symlink in the slot is rejected', { skip: gitSkip }, () => {
  const ctx = makeRepo((repo) => symlinkSync('/etc/passwd', join(repo, 'circuits', 'e002.json')));
  try {
    const r = runGate(ctx, 'e002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*regular file/m);
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.equal(v.accepted, false);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: modifying an existing circuit is rejected', { skip: gitSkip }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'circuits', 'e001.json'), '{"id":"e001","x":1}'));
  try {
    const r = runGate(ctx, 'e001');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*must be added/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a file name with a command substitution is rejected and nothing runs', { skip: gitSkip }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'circuits', '$(touch PWNED).json'), '{}'));
  try {
    const r = runGate(ctx, 'e002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*path/m);
    assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
    assert.equal(existsSync(join(ctx.scratch, 'PWNED')), false);
    assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: two files are rejected', { skip: gitSkip }, () => {
  const ctx = makeRepo((repo) => {
    writeFileSync(join(repo, 'circuits', 'e002.json'), '{}');
    writeFileSync(join(repo, 'package.json'), '{}');
  });
  try {
    const r = runGate(ctx, 'e002');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*exactly one file/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('gate CLI fails closed when the title is missing', { skip: gitSkip }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'circuits', 'e002.json'), '{}'));
  try {
    const r = runGate(ctx, undefined);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: /m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

// Removals by the desk.
const DESK_BOT_ID = '363262555';
const withBot = { ...project, desk_bot_id: Number(DESK_BOT_ID) };
const deskEnv = () => ({ PR_AUTHOR_ID: DESK_BOT_ID, PR_HEAD_REPO: 'loopfunder/circuit-cookbook', PR_BASE_REPO: 'loopfunder/circuit-cookbook', PR_HEAD_REF: 'desk/remove-e001-0a1b2c3d' });
const removeE001 = (repo) => rmSync(join(repo, 'circuits', 'e001.json'));

test('real git: a removal by the desk is accepted end to end (gate, circuit step, verdict)', { skip: gitSkip }, () => {
  const ctx = makeRepo(removeE001, withBot);
  try {
    const r = runGate(ctx, 'remove e001', deskEnv());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: removal of circuits\/e001\.json -> e001$/m);
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.kind, 'remove');
    assert.equal(gate.path, 'circuits/e001.json');
    assert.equal(gate.item_id, 'e001');
    assert.equal(gate.file, undefined, 'nothing is extracted for a removal');
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const { circuit, final } = runRest(ctx, r.status);
    assert.equal(circuit.status, 0, circuit.stdout + circuit.stderr);
    assert.match(circuit.stdout, /^ACCEPTED: removal of circuits\/e001\.json by the desk$/m);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.deepEqual([v.stage, v.accepted, v.kind], ['circuit', true, 'remove']);
    assert.equal(final.status, 0, final.stdout + final.stderr);
    assert.match(final.stdout, /^ACCEPTED: e001$/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a removal fails the check when any one condition fails', { skip: gitSkip }, () => {
  const cases = [
    ['wrong author id', withBot, { PR_AUTHOR_ID: '1' }, /author/],
    ['missing desk_bot_id', project, {}, /desk_bot_id/],
    ['a fork as head', withBot, { PR_HEAD_REPO: 'mallory/circuit-cookbook' }, /head repository/],
    ['a branch not starting with desk/remove-', withBot, { PR_HEAD_REF: 'remove-e001' }, /branch/],
    ['facts missing from env', withBot, { PR_AUTHOR_ID: undefined, PR_HEAD_REPO: undefined, PR_BASE_REPO: undefined, PR_HEAD_REF: undefined }, /author/],
    ['a malformed author id', withBot, { PR_AUTHOR_ID: `${DESK_BOT_ID}\n::error::forged` }, /author/],
    ['a malformed branch', withBot, { PR_HEAD_REF: 'desk/remove-$(touch PWNED)' }, /branch/],
  ];
  for (const [name, proj, override, reason] of cases) {
    const ctx = makeRepo(removeE001, proj);
    try {
      const env = { ...deskEnv(), ...override };
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
      const r = runGate(ctx, 'e001', env);
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1, name);
      assert.ok(!/^::/m.test(r.stdout), `${name}: no workflow command can be started from the output`);
      assert.equal(existsSync(join(ctx.scratch, 'gate.json')), false, name);
      assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
      assert.match(final.stdout, /^REJECTED: /m);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: two deleted files, a deleted non-slot file, and a delete plus an add are rejected', { skip: gitSkip }, () => {
  const cases = [
    ['two deleted files', (repo) => (writeFileSync(join(repo, 'circuits', 'e002.json'), '{}'), null), (repo) => (rmSync(join(repo, 'circuits', 'e001.json')), rmSync(join(repo, 'circuits', 'e002.json'))), /exactly one file/],
    ['a deleted file outside a slot', (repo) => writeFileSync(join(repo, 'NOTES.md'), 'x'), (repo) => rmSync(join(repo, 'NOTES.md')), /not a slot/],
    ['a delete plus an add', null, (repo) => (rmSync(join(repo, 'circuits', 'e001.json')), writeFileSync(join(repo, 'circuits', 'e002.json'), '{}')), /exactly one file/],
  ];
  for (const [name, extraBase, change, reason] of cases) {
    const ctx = makeRepo((repo, git) => {
      if (extraBase) {
        extraBase(repo);
        git('add', '-A');
        git('commit', '-q', '-m', 'more base');
        git('checkout', '-q', 'main');
        git('merge', '-q', '--ff-only', 'pr');
        git('checkout', '-q', 'pr');
      }
      change(repo);
    }, withBot);
    try {
      const r = runGate(ctx, 'e001', deskEnv());
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: an ordinary added circuit passes end to end (gate, circuit check, final)', { skip: gitSkip }, () => {
  const text = JSON.stringify(GOOD_CIRCUIT);
  for (const facts of [{}, deskEnv(), { PR_AUTHOR_ID: 'junk', PR_HEAD_REPO: 'mallory/fork', PR_BASE_REPO: '', PR_HEAD_REF: 'main' }]) {
    const ctx = makeRepo((repo) => writeFileSync(join(repo, 'circuits', 'e002.json'), text), withBot);
    try {
      const r = runGate(ctx, 'e002', facts);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /^GATE OK: circuits\/e002\.json -> e002/m);
      assert.equal(JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8')).kind, 'add');
      const rest = runRest(ctx, r.status);
      assert.equal(rest.circuit.status, 0, rest.circuit.stdout + rest.circuit.stderr);
      assert.match(rest.circuit.stdout, /^ACCEPTED: e002 \(4 parts, 4 nodes, 333333 ppm at DC\)$/m);
      assert.equal(rest.final.status, 0, rest.final.stdout + rest.final.stderr);
      assert.match(rest.final.stdout, /^ACCEPTED: e002$/m);
      // and the title rule still applies
      const bad = runGate(ctx, 'e003', facts);
      assert.notEqual(bad.status, 0);
      assert.match(bad.stdout, /title/);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: a relabelled copy of a merged circuit passes the gate but fails the check', { skip: gitSkip }, () => {
  const original = { ...GOOD_CIRCUIT, id: 'e001', title: 'Original circuit' };
  const copy = {
    ...GOOD_CIRCUIT, title: 'Relabelled circuit', output: 3,
    parts: [resistor(0, 3, 1000), source, resistor(3, 2, 1000), resistor(2, 1, 1000)],
  };
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'circuits', 'e002.json'), JSON.stringify(copy)));
  try {
    const r = runGate(ctx, 'e002');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const { circuit, final } = runRest(ctx, r.status, { existing: { 'e001.json': JSON.stringify(original) } });
    assert.notEqual(circuit.status, 0, circuit.stdout);
    assert.match(circuit.stdout, /^REJECTED: .*circuits\/e001\.json/m);
    assert.notEqual(final.status, 0);
    assert.match(final.stdout, /^REJECTED: .*circuits\/e001\.json/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('the circuit step refuses a gate.json of an unknown kind', () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-circuit-'));
  try {
    for (const gate of [{ kind: 'weird', item_id: 'e001' }, { kind: 'remove', item_id: 'e001' }, { kind: 'remove', path: 'circuits/e001.json' }]) {
      writeFileSync(join(root, 'gate.json'), JSON.stringify(gate));
      const r = spawnSync(process.execPath, [CIRCUIT, '--gate', join(root, 'gate.json'), '--out', root], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
      assert.notEqual(r.status, 0, JSON.stringify(gate));
      assert.match(r.stdout, /^REJECTED: /m);
      assert.equal(JSON.parse(readFileSync(join(root, 'verdict.json'), 'utf8')).accepted, false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
