'use strict';
// CI splits the browser tests into numbered shards. A shard missing from a workflow's list would drop its tests
// from every run with nothing turning red, so these read the shard lists CI will use. The scope step, which can
// skip all of those tests, is run for real under bash in temporary repositories.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');
const {requiredChecksFromCi} = require('../scripts/ready-gate.js');

const CI = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');

test('each project\'s E2E shards run from 1 to their stated total, with none missing or repeated', () => {
  const shards = {};
  for (const name of requiredChecksFromCi(CI).filter(n => n.startsWith('E2E tests ('))) {
    const m = name.match(/^E2E tests \((desktop|mobile), shard (\d+) of (\d+)\)$/);
    assert.ok(m, `unexpected E2E check name: ${name}`);
    (shards[m[1]] ||= []).push({shard: Number(m[2]), total: Number(m[3])});
  }
  assert.deepEqual(Object.keys(shards).sort(), ['desktop', 'mobile']);
  for (const [project, list] of Object.entries(shards)) {
    assert.deepEqual(list, list.map((_, i) => ({shard: i + 1, total: list.length})), project);
  }
});

test('the visual shards are split by as many as actually run, in CI and in the baseline refresh', () => {
  const refresh = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'update-snapshots.yml'), 'utf8');
  const visual = CI.slice(CI.indexOf('\n  visual-snapshots:\n'));
  for (const [where, text] of [['ci.yml', visual], ['update-snapshots.yml', refresh]]) {
    const running = text.match(/^ +shard: \[([\d, ]+)\]$/m)[1].split(',').map(Number);
    assert.deepEqual(running, running.map((_, i) => i + 1), where);
    const splitBy = text.match(/e2e-shard-plan\.js .*SHARD" (\d+)\)/)[1];
    assert.equal(running.length, Number(splitBy), `${where}: a shard is planned but never run`);
  }
  const joined = visual.match(/merge-visual-evidence\.cjs visual-candidates (\d+)/)[1];
  assert.equal(Number(joined), visual.match(/^ +shard: \[([\d, ]+)\]$/m)[1].split(',').length);
});

function scopeScript() {
  const lines = CI.split('\n');
  const start = lines.findIndex(line => line.trim() === '- name: Decide whether the change touches code');
  const runAt = lines.findIndex((line, i) => i > start && line.trim() === 'run: |');
  assert.ok(start !== -1 && runAt !== -1, 'scope step not found');
  const indent = lines[runAt].match(/^\s*/)[0].length;
  const body = [];
  for (let i = runAt + 1; i < lines.length; i++) {
    if (lines[i].trim() && lines[i].match(/^\s*/)[0].length <= indent) break;
    body.push(lines[i].slice(indent + 2));
  }
  return body.join('\n') + '\n';
}

// Runs the step in a checkout as shallow as CI's: two commits, fetched from a real remote.
function scope(t, event, {changes, before, pilot = 'true'}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-scope-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const env = {...process.env, HOME: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_NOSYSTEM: '1'};
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && key !== 'GIT_CONFIG_NOSYSTEM') delete env[key];
  const seed = path.join(tmp, 'seed');
  const git = (dir, ...args) => execFileSync('git', args, {cwd: dir, env, encoding: 'utf8', stdio: 'pipe'}).trim();
  const commit = file => {
    fs.mkdirSync(path.dirname(path.join(seed, file)), {recursive: true});
    fs.appendFileSync(path.join(seed, file), 'x\n');
    git(seed, 'add', '-A');
    git(seed, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', file);
  };
  git(tmp, 'init', '-q', '--initial-branch=main', seed);
  git(seed, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  git(seed, 'config', 'uploadpack.allowFilter', 'true');
  commit('js/app.js');
  // Base contains the actual scope helper and the existing stand-alone spec files.
  fs.mkdirSync(path.join(seed,'.github/scripts'), {recursive:true});
  fs.copyFileSync(path.join(__dirname,'../.github/scripts/functional-test-scope.cjs'),path.join(seed,'.github/scripts/functional-test-scope.cjs'));
  git(seed,'add','-A');
  git(seed,'-c','user.name=Test','-c','user.email=test@example.com','commit','-qm','scope helper');
  for(const file of ['test/e2e/148-places-panel-entrance.spec.js','test/e2e/108-visit-log.spec.js','test/e2e/83-section-tabs.spec.js']) commit(file);
  const base = git(seed, 'rev-parse', 'HEAD');
  if (event === 'pull_request') {
    git(seed, 'checkout', '-qb', 'pr');
    changes.forEach(commit);
    // Main moves on after the PR branched: its changes are not the PR's.
    git(seed, 'checkout', '-q', 'main');
    commit('js/other.js');
    git(seed, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'merge', '-q', '--no-ff', '-m', 'merge', 'pr');
  } else {
    changes.forEach(commit);
  }
  const work = path.join(tmp, 'work');
  git(tmp, 'clone', '-q', '--depth=2', `file://${seed}`, work);
  const output = path.join(tmp, 'output');
  const run = spawnSync('bash', ['-e', '-c', scopeScript()], {
    cwd: work, encoding: 'utf8', env: {...env, EVENT: event, BEFORE: before ?? base, FUNCTIONAL_FIXTURE_SCOPE: pilot, GITHUB_OUTPUT: output},
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return fs.readFileSync(output, 'utf8').trim();
}

test('a PR that only changes documentation skips the test steps, even after main has moved on', t => {
  assert.equal(scope(t, 'pull_request', {changes: ['docs/a.md', 'README.md']}), 'code=false');
});

test('a PR that touches anything else runs the tests', t => {
  assert.equal(scope(t, 'pull_request', {changes: ['js/app.js', 'docs/a.md']}), 'code=true');
  assert.equal(scope(t, 'pull_request', {changes: ['spec/map.md']}), 'code=true');
});

test('a main push is judged on every commit in it, not only the last one', t => {
  assert.equal(scope(t, 'push', {changes: ['docs/a.md', 'docs/b.md', 'docs/c.md']}), 'code=false');
  assert.equal(scope(t, 'push', {changes: ['js/app.js', 'docs/b.md', 'docs/c.md']}), 'code=true');
});

test('a run whose starting point is unknown runs the tests', t => {
  assert.equal(scope(t, 'push', {changes: ['docs/a.md'], before: '0'.repeat(40)}), 'code=true');
  assert.equal(scope(t, 'workflow_dispatch', {changes: ['docs/a.md'], before: ''}), 'code=true');
});

test('only modified known fixture specs narrow functional scope, keeping all original check names',t=>{
  assert.equal(scope(t,'pull_request',{changes:['test/e2e/148-places-panel-entrance.spec.js'],pilot:''}),'code=true');
  assert.equal(scope(t,'pull_request',{changes:['test/e2e/148-places-panel-entrance.spec.js']}),'code=true\nfunctional_specs=test/e2e/148-places-panel-entrance.spec.js');
  assert.equal(scope(t,'pull_request',{changes:['test/e2e/108-visit-log.spec.js','test/e2e/83-section-tabs.spec.js']}),'code=true\nfunctional_specs=test/e2e/108-visit-log.spec.js test/e2e/83-section-tabs.spec.js');
  assert.equal(scope(t,'pull_request',{changes:['test/e2e/148-places-panel-entrance.spec.js','test/e2e/helpers.js']}),'code=true');
  assert.equal(scope(t,'pull_request',{changes:['test/e2e/148-places-panel-entrance.spec.js','js/app.js']}),'code=true');
  assert.equal(scope(t,'pull_request',{changes:['test/e2e/99-other.spec.js']}),'code=true');
  assert.equal(scope(t,'push',{changes:['test/e2e/148-places-panel-entrance.spec.js']}),'code=true');
});
