'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {checkBudget} = require('../scripts/e2e-time-budget.js');

const t = line => ({file: 'a.spec.js', line, project: 'mobile'});
const durations = {'mobile|a.spec.js:1': 60, 'mobile|a.spec.js:2': 120};

test('a suite within its budget is not flagged', () => {
  assert.deepEqual(checkBudget([t(1), t(2)], durations, 3), {tests: 2, minutes: 3, unknown: 0, over: false});
});

test('new tests count before they have a recorded time, so the PR that adds them is the one flagged', () => {
  const result = checkBudget([t(1), t(2), t(3)], durations, 3);
  assert.equal(result.minutes, 4.5);
  assert.equal(result.over, true);
});

test('a removed test stops counting although its time is still recorded', () => {
  assert.equal(checkBudget([t(1)], durations, 1).over, false);
});
