// The circuit list credits the commit that added each file as it exists now. A
// circuit can be removed by the desk and later added again by someone else; the
// credit must follow the most recent addition, not the first one ever.
// The index builder also solves every circuit at build time and reports its
// parts, node count, exact contract measurements and response samples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedBy, authorFrom, buildCircuitsIndex, parseLog } from '../tools/registry/build-circuits-index.mjs';

const gitSkip = process.env.DESK_SKIP_NATIVE_GIT === '1' ? 'no git commands requested'
  : spawnSync('git', ['--version']).status !== 0 && 'git not installed';

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'circuits'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('the circuit index credits contributions and includes exact stats, component data and chart samples', () => {
  const seed = (id) => readFileSync(`test/fixtures/historical/${id}.json`, 'utf8');
  const { index, skipped } = buildCircuitsIndex([
    { file: 'e002.json', text: seed('e002'), email: BOB, name: 'Bob', message: 'e002 (#2)' },
    { file: 'e001.json', text: seed('e001'), email: ALICE, name: 'Alice', message: 'e001 (#1)' },
    { file: 'e003.json', text: seed('e003').replace('"output": 3', '"output": 1') },
    { file: 'e004.json', text: '{not json' },
  ]);
  assert.equal(index.version, 1);
  assert.equal(index.generated_by, 'tools/registry/build-circuits-index.mjs');
  assert.deepEqual(index.circuits.map(({ id, author }) => [id, author]), [['e001', 'alice'], ['e002', 'bob']]);
  const [dc, ac] = index.circuits;
  assert.equal(dc.title, 'Half-scale reference');
  assert.equal(dc.stats.parts, 3);
  assert.equal(dc.stats.nodes, 3);
  assert.deepEqual(dc.stats.measurements, [{ omega: 0, ppm: '500000' }]);
  assert.ok(dc.response.length >= 40 && dc.response.every(([, gain]) => gain === 500000));
  assert.ok(ac.response[0][1] < ac.response.at(-1)[1]);
  for (const { omega, ppm } of ac.stats.measurements) {
    assert.deepEqual(ac.response.find(([w]) => w === omega), [omega, Number(ppm)]);
  }
  assert.deepEqual(skipped.map((s) => s.file), ['e003.json', 'e004.json']);
});

test('history parser uses the newest adding record and ignores a forged credit line', () => {
  const log = `${BOB}\x00Bob\x00e004 (#3)\nBuilder: ~wrong\x1e\n${ALICE}\x00Alice\x00e004 (#1)\x1e`;
  assert.equal(authorFrom(parseLog(log)), 'bob');
  assert.deepEqual(parseLog(''), {});
});

test('authorFrom honours Builder: ~name only from the desk App', () => {
  assert.equal(authorFrom({ email: DESK, name: 'loopfunder-desk[bot]', message: 'e004 (#1)\n\nBuilder: ~carol' }), '~carol');
  assert.equal(authorFrom({ email: ALICE, name: 'Alice', message: 'e004 (#1)\n\nBuilder: ~carol' }), 'alice');
});

test('real git: a circuit removed by the desk and added again is credited to the newest adder', { skip: gitSkip }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'circuits', 'e004.json'), '{"id":"e004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'e004 (#1)');
    assert.equal(authorFrom(addedBy('e004.json', repo)), 'alice');
    assert.equal(addedBy('e004.json', repo).installedAt, Number(execFileSync('git', ['show','-s','--format=%ct','HEAD'], {cwd:repo})));

    rmSync(join(repo, 'circuits', 'e004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove e004 (#2)');
    writeFileSync(join(repo, 'circuits', 'e004.json'), '{"id":"e004","v":2}');
    // Credit follows history, not dates: a re-adding commit with an earlier date is still the newest addition.
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'e004 (#3)');
    assert.equal(authorFrom(addedBy('e004.json', repo)), 'bob');

    rmSync(join(repo, 'circuits', 'e004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove e004 (#4)');
    writeFileSync(join(repo, 'circuits', 'e004.json'), '{"id":"e004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'e004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('e004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a circuit never removed keeps its only adder, and a missing file gives no author', { skip: gitSkip }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'circuits', 'e004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'e004 (#1)');
    writeFileSync(join(repo, 'circuits', 'e004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit e004');
    assert.equal(authorFrom(addedBy('e004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('e099.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
