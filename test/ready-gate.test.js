'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {evaluateReadyGate, requiredChecksFromCi} = require('../scripts/ready-gate.js');

const ACTIONS = {slug: 'github-actions'};
const ok = name => ({name, app: ACTIONS, status: 'completed', conclusion: 'success'});
const green = () => [
  ok('Unit tests'), ok('Visual snapshots (desktop + mobile)'),
  ...['desktop', 'mobile'].flatMap(p => [1, 2, 3, 4, 5].map(s => ok(`E2E tests (${p}, shard ${s})`))),
];

test('all required checks green passes the gate', () => {
  assert.deepEqual(evaluateReadyGate(green()), {ok: true, blockers: []});
});

test('a failing E2E shard blocks and is named', () => {
  const runs = green().map(r => r.name === 'E2E tests (mobile, shard 1)' ? {...r, conclusion: 'failure'} : r);
  const res = evaluateReadyGate(runs);
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('E2E tests (mobile, shard 1)')));
});

test('a missing required check blocks', () => {
  const res = evaluateReadyGate(green().filter(r => r.name !== 'Unit tests'));
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('Unit tests')));
});

test('missing E2E shards block', () => {
  const res = evaluateReadyGate(green().filter(r => !r.name.startsWith('E2E tests (')));
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('E2E tests')));
});

test('a pending required check blocks', () => {
  const runs = green().map(r => r.name === 'Unit tests' ? {name: r.name, app: ACTIONS, status: 'in_progress', conclusion: null} : r);
  const res = evaluateReadyGate(runs);
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('Unit tests')));
});

test('a failing non-required check does not block', () => {
  const runs = [...green(), {name: 'Netlify deploy preview', status: 'completed', conclusion: 'failure'}];
  assert.equal(evaluateReadyGate(runs).ok, true);
});

test('input that is not a list of check runs blocks every required check', () => {
  const res = evaluateReadyGate({name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'success'});
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('Unit tests')));
});

test('a cancelled or queued required check blocks', () => {
  const cancelled = green().map(r => r.name === 'Unit tests' ? {...r, conclusion: 'cancelled'} : r);
  assert.equal(evaluateReadyGate(cancelled).ok, false);
  const queued = green().map(r => r.name === 'Visual snapshots (desktop + mobile)' ? {...r, status: 'queued', conclusion: null} : r);
  assert.equal(evaluateReadyGate(queued).ok, false);
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const E2E_NAMES = ['desktop', 'mobile'].flatMap(p => [1, 2, 3, 4, 5].map(s => `E2E tests (${p}, shard ${s})`));
// Two "pages" of `gh api --paginate --jq '.check_runs[] | @json'` output, one object per line.
const jsonLines = skip => {
  const page1 = ['Unit tests', 'Visual snapshots (desktop + mobile)'];
  const page2 = E2E_NAMES.filter(n => n !== skip);
  return [...page1, ...page2].map(n => JSON.stringify(ok(n))).join('\n') + '\n';
};
const runCli = text => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-gate-'));
  const file = path.join(dir, 'check-runs.jsonl');
  fs.writeFileSync(file, text);
  const res = spawnSync('node', [path.join(__dirname, '..', 'scripts', 'ready-gate.js'), file], {encoding: 'utf8'});
  fs.rmSync(dir, {recursive: true, force: true});
  return res;
};

test('CLI reads paginated JSON-lines check runs and passes when all are green', () => {
  const res = runCli(jsonLines());
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), {ok: true, blockers: []});
});

test('CLI names the missing E2E shard from JSON-lines input', () => {
  const res = runCli(jsonLines('E2E tests (mobile, shard 3)'));
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.ok, false);
  assert.ok(out.blockers.some(b => b.includes('E2E tests (mobile, shard 3)')));
});

test('a single missing shard blocks even when other shards are green', () => {
  const res = evaluateReadyGate(green().filter(r => r.name !== 'E2E tests (desktop, shard 3)'));
  assert.deepEqual(res.blockers, ['E2E tests (desktop, shard 3) is missing']);
});

test('skipped and neutral required checks are open', () => {
  const expected = {skipped: 'Unit tests is missing', neutral: 'Unit tests concluded neutral'};
  for (const conclusion of ['skipped', 'neutral']) {
    const runs = green().map(r => r.name === 'Unit tests' ? {...r, conclusion} : r);
    assert.deepEqual(evaluateReadyGate(runs), {ok: false, blockers: [expected[conclusion]]});
  }
});

test('a skipped run newer than a real failure of the same name still blocks', () => {
  const runs = [
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'failure', id: 10},
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'skipped', id: 20},
    ...green().filter(r => r.name !== 'Unit tests'),
  ];
  assert.deepEqual(evaluateReadyGate(runs).blockers, ['Unit tests concluded failure']);
});

const CI_YML = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');

test('required checks follow the ci.yml e2e matrix: two projects by five shards, no shard 6', () => {
  const names = requiredChecksFromCi(CI_YML);
  assert.equal(names.filter(n => n.startsWith('E2E tests (')).length, 10);
  assert.ok(names.includes('E2E tests (mobile, shard 5)'));
  assert.ok(!names.some(n => /shard (0|[6-9])\)/.test(n)));
  // The per-project visual jobs feed the one combined check; only that one is required.
  assert.ok(names.includes('Visual snapshots (desktop + mobile)'));
  assert.ok(!names.includes('Visual snapshots (mobile)') && !names.includes('Visual snapshots (desktop)'));
  assert.deepEqual(evaluateReadyGate(green()), {ok: true, blockers: []});
});

test('a skipped draft run beside a success of the same name passes', () => {
  const runs = [
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'skipped', id: 1},
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'success', id: 2},
    ...green().filter(r => r.name !== 'Unit tests'),
  ];
  assert.deepEqual(evaluateReadyGate(runs), {ok: true, blockers: []});
});

test('a skipped run listed after the success still passes', () => {
  const runs = [...green(), {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'skipped', id: 99}];
  assert.equal(evaluateReadyGate(runs).ok, true);
});

test('an older failure superseded by a newer success passes', () => {
  const runs = [
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'success', id: 20},
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'failure', id: 10},
    ...green().filter(r => r.name !== 'Unit tests'),
  ];
  assert.deepEqual(evaluateReadyGate(runs), {ok: true, blockers: []});
});

test('a newer failure after an older success blocks', () => {
  const runs = [
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'success', id: 10},
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'failure', id: 20},
    ...green().filter(r => r.name !== 'Unit tests'),
  ];
  assert.deepEqual(evaluateReadyGate(runs).blockers, ['Unit tests concluded failure']);
});

test('recency falls back to timestamps when ids are absent', () => {
  const runs = [
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'success', started_at: '2026-01-01T00:00:00Z'},
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'failure', started_at: '2026-01-02T00:00:00Z'},
    ...green().filter(r => r.name !== 'Unit tests'),
  ];
  assert.deepEqual(evaluateReadyGate(runs).blockers, ['Unit tests concluded failure']);
});

test('only skipped runs count as missing', () => {
  const runs = [
    {name: 'Unit tests', app: ACTIONS, status: 'completed', conclusion: 'skipped', id: 1},
    ...green().filter(r => r.name !== 'Unit tests'),
  ];
  assert.deepEqual(evaluateReadyGate(runs).blockers, ['Unit tests is missing']);
});

test('ci.yml parser reads a block-list matrix', () => {
  const yml = [
    'jobs:',
    '  e2e:',
    '    name: E2E tests (${{ matrix.project }}, shard ${{ matrix.shard }})',
    '    strategy:',
    '      matrix:',
    '        project:',
    '          - desktop',
    '          - mobile',
    '        shard:',
    '          - 1',
    '          - 2',
    '    steps: []',
    '  other:',
    '    strategy:',
    '      matrix:',
    '        shard: [9]',
  ].join('\n');
  const e2e = requiredChecksFromCi(yml).filter(n => n.startsWith('E2E tests ('));
  assert.deepEqual(e2e, [
    'E2E tests (desktop, shard 1)', 'E2E tests (desktop, shard 2)',
    'E2E tests (mobile, shard 1)', 'E2E tests (mobile, shard 2)',
  ]);
});

test('ci.yml parser throws when the e2e matrix is missing', () => {
  assert.throws(() => requiredChecksFromCi('jobs:\n  e2e:\n    name: E2E\n    steps: []\n'), /matrix/);
  assert.throws(() => requiredChecksFromCi('jobs:\n  unit:\n    steps: []\n'), /e2e/);
});

const E2E_YML = name => [
  'jobs:',
  '  e2e:',
  ...(name ? [`    name: ${name}`] : []),
  '    strategy:',
  '      matrix:',
  '        project: [desktop, mobile]',
  '        shard: [1, 2]',
  '    steps: []',
].join('\n');

test('E2E check names come from the e2e job name template in ci.yml', () => {
  const e2e = requiredChecksFromCi(E2E_YML('Playwright ${{ matrix.shard }} of ${{ matrix.project }}'))
    .filter(n => n.startsWith('Playwright'));
  assert.deepEqual(e2e, [
    'Playwright 1 of desktop', 'Playwright 2 of desktop',
    'Playwright 1 of mobile', 'Playwright 2 of mobile',
  ]);
});

test('an e2e job without a name or with an unknown matrix key throws', () => {
  assert.throws(() => requiredChecksFromCi(E2E_YML(null)), /name/);
  assert.throws(() => requiredChecksFromCi(E2E_YML('E2E ${{ matrix.browser }}')), /browser/);
});

const runCliWith = (jsonl, ciYml) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-gate-'));
  const file = path.join(dir, 'check-runs.jsonl');
  const yml = path.join(dir, 'ci.yml');
  fs.writeFileSync(file, jsonl);
  fs.writeFileSync(yml, ciYml);
  const res = spawnSync('node', [path.join(__dirname, '..', 'scripts', 'ready-gate.js'), file, yml], {encoding: 'utf8'});
  fs.rmSync(dir, {recursive: true, force: true});
  return res;
};

test('CLI fails closed with a blocker when ci.yml cannot be read for required checks', () => {
  const res = runCliWith(jsonLines(), 'jobs:\n  e2e:\n    steps: []\n');
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.blockers.length, 1);
  assert.match(out.blockers[0], /^ready-gate could not read the required checks from ci\.yml: /);
  assert.doesNotMatch(out.blockers[0], / is (missing|queued|in_progress|waiting|requested|pending)$/);
});

test('CLI fails closed with a blocker when the check runs file is malformed', () => {
  const res = runCli(jsonLines() + '{not json\n');
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.blockers.length, 1);
  assert.match(out.blockers[0], /^ready-gate could not read the check runs: /);
  assert.doesNotMatch(out.blockers[0], / is (missing|queued|in_progress|waiting|requested|pending)$/);
});

const at = (name, id, status, conclusion) => ({name, app: ACTIONS, id, status, conclusion});
const withUnit = unit => [...green().filter(r => r.name !== 'Unit tests'), ...unit];

test('an earlier green run with a newer pending rerun passes', () => {
  const runs = withUnit([at('Unit tests', 1, 'completed', 'success'), at('Unit tests', 2, 'in_progress', null)]);
  assert.deepEqual(evaluateReadyGate(runs), {ok: true, blockers: []});
});

test('an earlier green run with a newer completed failure blocks', () => {
  const runs = withUnit([at('Unit tests', 1, 'completed', 'success'), at('Unit tests', 2, 'completed', 'failure')]);
  const res = evaluateReadyGate(runs);
  assert.equal(res.ok, false);
  assert.deepEqual(res.blockers, ['Unit tests concluded failure']);
});

test('a pending run with no earlier completed run blocks as pending', () => {
  const res = evaluateReadyGate(withUnit([at('Unit tests', 2, 'queued', null)]));
  assert.deepEqual(res.blockers, ['Unit tests is queued']);
});

test('an earlier failure with a newer success passes', () => {
  const runs = withUnit([at('Unit tests', 1, 'completed', 'failure'), at('Unit tests', 2, 'completed', 'success')]);
  assert.deepEqual(evaluateReadyGate(runs), {ok: true, blockers: []});
});

test('an earlier cancelled run, a green run, then a pending run passes; an earlier failure with a pending rerun still waits', () => {
  assert.equal(evaluateReadyGate(withUnit([
    at('Unit tests', 1, 'completed', 'cancelled'), at('Unit tests', 2, 'completed', 'success'), at('Unit tests', 3, 'queued', null),
  ])).ok, true);
  assert.deepEqual(evaluateReadyGate(withUnit([
    at('Unit tests', 1, 'completed', 'failure'), at('Unit tests', 2, 'queued', null),
  ])).blockers, ['Unit tests is queued']);
});

test('a success from another app does not make a required job green', () => {
  const other = {...at('Unit tests', 9, 'completed', 'success'), app: {slug: 'some-other-app'}};
  // With a pending Actions run the job stays pending, not green.
  assert.deepEqual(evaluateReadyGate(withUnit([other, at('Unit tests', 2, 'queued', null)])).blockers, ['Unit tests is queued']);
  // Alone it reads as missing.
  assert.deepEqual(evaluateReadyGate(withUnit([other])).blockers, ['Unit tests is missing']);
  // A run with no app is not an Actions run either.
  const {app, ...noApp} = other;
  assert.deepEqual(evaluateReadyGate(withUnit([noApp])).blockers, ['Unit tests is missing']);
});

test('a failure from another app does not block a green Actions job', () => {
  const other = {...at('Unit tests', 9, 'completed', 'failure'), app: {slug: 'some-other-app'}};
  assert.deepEqual(evaluateReadyGate(withUnit([at('Unit tests', 1, 'completed', 'success'), other])), {ok: true, blockers: []});
});

test('recency falls back to timestamps when ids are equal', () => {
  const run = (conclusion, started_at) => ({...at('Unit tests', 5, 'completed', conclusion), started_at});
  assert.deepEqual(evaluateReadyGate(withUnit([
    run('success', '2026-01-01T00:00:00Z'), run('failure', '2026-01-02T00:00:00Z'),
  ])).blockers, ['Unit tests concluded failure']);
  assert.deepEqual(evaluateReadyGate(withUnit([
    run('failure', '2026-01-01T00:00:00Z'), run('success', '2026-01-02T00:00:00Z'),
  ])), {ok: true, blockers: []});
});
