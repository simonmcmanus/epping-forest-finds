'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {evaluateReadyGate} = require('../scripts/ready-gate.js');

const ok = name => ({name, status: 'completed', conclusion: 'success'});
const green = () => [
  ok('Unit tests'), ok('Visual snapshots (desktop + mobile)'), ok('Inspect final PR head'),
  ok('Claude PR review'), ok('E2E tests (desktop, shard 1)'), ok('E2E tests (mobile, shard 1)'),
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
