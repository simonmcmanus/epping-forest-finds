'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {evaluateReadyGate} = require('../scripts/ready-gate.js');

const ok = name => ({name, status: 'completed', conclusion: 'success'});
const green = () => [
  ok('Unit tests'), ok('Visual snapshots (desktop + mobile)'), ok('Inspect final PR head'),
  ok('Claude PR review'),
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
  const res = evaluateReadyGate(green().filter(r => r.name !== 'Claude PR review'));
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('Claude PR review')));
});

test('missing E2E shards block', () => {
  const res = evaluateReadyGate(green().filter(r => !r.name.startsWith('E2E tests (')));
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('E2E tests')));
});

test('a pending required check blocks', () => {
  const runs = green().map(r => r.name === 'Unit tests' ? {name: r.name, status: 'in_progress', conclusion: null} : r);
  const res = evaluateReadyGate(runs);
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('Unit tests')));
});

test('a failing non-required check does not block', () => {
  const runs = [...green(), {name: 'Netlify deploy preview', status: 'completed', conclusion: 'failure'}];
  assert.equal(evaluateReadyGate(runs).ok, true);
});

test('input that is not a list of check runs blocks every required check', () => {
  const res = evaluateReadyGate({name: 'Unit tests', status: 'completed', conclusion: 'success'});
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(b => b.includes('Unit tests')));
});

test('a cancelled or queued required check blocks', () => {
  const cancelled = green().map(r => r.name === 'Unit tests' ? {...r, conclusion: 'cancelled'} : r);
  assert.equal(evaluateReadyGate(cancelled).ok, false);
  const queued = green().map(r => r.name === 'Claude PR review' ? {...r, status: 'queued', conclusion: null} : r);
  assert.equal(evaluateReadyGate(queued).ok, false);
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const E2E_NAMES = ['desktop', 'mobile'].flatMap(p => [1, 2, 3, 4, 5].map(s => `E2E tests (${p}, shard ${s})`));
// Two "pages" of `gh api --paginate --jq '.check_runs[] | @json'` output, one object per line.
const jsonLines = skip => {
  const page1 = ['Unit tests', 'Visual snapshots (desktop + mobile)', 'Inspect final PR head'];
  const page2 = ['Claude PR review', ...E2E_NAMES.filter(n => n !== skip)];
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
  const res = evaluateReadyGate(green().filter(r => r.name !== 'E2E tests (desktop, shard 5)'));
  assert.deepEqual(res.blockers, ['E2E tests (desktop, shard 5) is missing']);
});

test('skipped and neutral required checks are open', () => {
  for (const conclusion of ['skipped', 'neutral']) {
    const runs = green().map(r => r.name === 'Unit tests' ? {...r, conclusion} : r);
    assert.equal(evaluateReadyGate(runs).ok, false);
  }
});
