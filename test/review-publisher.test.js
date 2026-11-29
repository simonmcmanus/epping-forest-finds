'use strict';
// Behaviour tests for the CI "Validate and publish pinned review" step: they run the
// workflow's own script against a mocked GitHub API and assert which review it would create.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);

function extractScript() {
  const lines = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8').split('\n');
  const step = lines.findIndex(l => /- name: Validate and publish pinned review\s*$/.test(l));
  assert.ok(step >= 0, 'publisher step present');
  const start = lines.findIndex((l, i) => i > step && /^\s*script: \|\s*$/.test(l));
  assert.ok(start > 0, 'script block present');
  const indent = lines[start].match(/^\s*/)[0].length;
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && l.match(/^\s*/)[0].length <= indent) break;
    out.push(l.slice(indent + 2));
  }
  return out.join('\n');
}

// File a.js: hunk "@@ -1,3 +1,4 @@": RIGHT lines 1..4 are context/added; line 2 is added.
const PATCH = '@@ -1,3 +1,4 @@\n ctx\n+added\n ctx2\n ctx3';

function finding(over = {}) {
  return {axis: 'Standards', priority: 1, path: 'a.js', side: 'RIGHT', line: 2, title: 'T', body: 'B', ...over};
}

async function run(findings, {raw} = {}) {
  const reviews = [];
  const pr = {state: 'open', head: {sha: HEAD, repo: {full_name: 'o/r'}}, base: {sha: BASE}, changed_files: 1};
  const github = {
    rest: {pulls: {
      get: async () => ({data: pr}),
      listFiles: {},
      listReviews: {},
      createReview: async r => { reviews.push(r); return {}; },
    }},
    paginate: async fn => (fn === github.rest.pulls.listFiles ? [{filename: 'a.js', patch: PATCH}] : []),
  };
  const core = {notice() {}, summary: {addRaw() { return this; }, async write() {}}};
  const context = {repo: {owner: 'o', repo: 'r'}, payload: {pull_request: {number: 7}, repository: {full_name: 'o/r'}}};
  Object.assign(process.env, {
    REVIEW_HEAD_SHA: HEAD, REVIEW_BASE_SHA: BASE, REVIEW_MODEL_RESULT: 'success', REVIEW_SESSION: 'sess_1',
    REVIEW_RESULT: raw ?? JSON.stringify({head_sha: HEAD, base_sha: BASE, complete: true, findings}),
  });
  const fn = new AsyncFunction('github', 'context', 'core', extractScript());
  let error = null;
  try { await fn(github, context, core); } catch (e) { error = e; }
  return {reviews, error};
}

test('one in-diff finding requests changes with one inline comment', async () => {
  const {reviews, error} = await run([finding()]);
  assert.equal(error, null);
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].event, 'REQUEST_CHANGES');
  assert.equal(reviews[0].comments.length, 1);
});

test('a finding outside the diff still publishes a review and lands in the body', async () => {
  const {reviews, error} = await run([finding(), finding({line: 99, title: 'Outside diff'})]);
  assert.equal(error, null);
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].event, 'REQUEST_CHANGES');
  assert.equal(reviews[0].comments.length, 1);
  assert.ok(reviews[0].body.includes('Outside diff'));
  assert.ok(reviews[0].body.includes('a.js:99'));
  assert.ok(!reviews[0].comments.some(c => c.body.includes('Outside diff')));
  assert.ok(reviews[0].body.includes(`<!-- CLAUDE_FINAL_REVIEW:${HEAD}:${BASE} -->`));
});

test('only outside-diff findings still request changes', async () => {
  const {reviews, error} = await run([finding({path: 'other.js', title: 'Elsewhere'})]);
  assert.equal(error, null);
  assert.equal(reviews[0].event, 'REQUEST_CHANGES');
  assert.equal(reviews[0].comments.length, 0);
});

test('a clean result approves with the marker', async () => {
  const {reviews, error} = await run([]);
  assert.equal(error, null);
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].event, 'APPROVE');
  assert.ok(reviews[0].body.includes(`<!-- CLAUDE_FINAL_REVIEW:${HEAD}:${BASE} -->`));
});

test('a malformed finding fails and creates no review', async () => {
  const {reviews, error} = await run([finding({priority: 9})]);
  assert.ok(error);
  assert.equal(reviews.length, 0);
});

test('a duplicate finding is skipped without failing', async () => {
  const {reviews, error} = await run([finding(), finding()]);
  assert.equal(error, null);
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].comments.length, 1);
});
