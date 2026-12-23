'use strict';
// Runs the real "Commit updated baselines" and "Push updated baselines" steps of
// .github/workflows/update-snapshots.yml under bash, in a temporary checkout of a
// local bare remote left the way `npm run build` leaves it: with a tracked file
// modified. Asserts what reaches the remote.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const WORKFLOW = path.join(__dirname, '..', '.github', 'workflows', 'update-snapshots.yml');
const SHOT = 'test/e2e/__screenshots__/map.png';

function runScript(name) {
  const lines = fs.readFileSync(WORKFLOW, 'utf8').split('\n');
  const start = lines.findIndex(line => line.trim() === `- name: ${name}`);
  assert.notEqual(start, -1, `workflow step not found: ${name}`);
  const runAt = lines.findIndex((line, i) => i > start && line.trim() === 'run: |');
  assert.notEqual(runAt, -1, 'run block not found');
  const indent = lines[runAt].match(/^\s*/)[0].length;
  const body = [];
  for (let i = runAt + 1; i < lines.length; i++) {
    if (lines[i].trim() && lines[i].match(/^\s*/)[0].length <= indent) break;
    body.push(lines[i]);
  }
  const bodyIndent = body.find(line => line.trim()).match(/^\s*/)[0].length;
  return body.map(line => line.slice(bodyIndent)).join('\n') + '\n';
}

function write(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
  fs.writeFileSync(path.join(dir, file), text);
}

test('new baselines reach main although the page build left a tracked file modified', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'update-snapshots-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  // HOME is the temp dir so the step's `git config --global` cannot touch the developer's config.
  const env = {...process.env, HOME: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_NOSYSTEM: '1'};
  // An exported GIT_DIR, GIT_WORK_TREE and the like would point these commands at a real repository.
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && key !== 'GIT_CONFIG_NOSYSTEM') delete env[key];
  const git = (dir, ...args) => execFileSync('git', args, {cwd: dir, env, encoding: 'utf8', stdio: 'pipe'});
  const commit = (dir, message) => {
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', message);
  };

  const remote = path.join(tmp, 'remote.git');
  const seed = path.join(tmp, 'seed');
  const work = path.join(tmp, 'work');
  git(tmp, 'init', '-q', '--bare', '--initial-branch=main', remote);
  git(tmp, 'clone', '-q', remote, seed);
  write(seed, 'app.html', 'unstamped\n');
  write(seed, SHOT, 'old baseline\n');
  commit(seed, 'seed');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  git(tmp, 'clone', '-q', remote, work);

  // Another merge lands while Playwright is running.
  write(seed, 'other.txt', 'concurrent\n');
  commit(seed, 'concurrent merge');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');

  write(work, 'app.html', 'stamped by the build\n');
  write(work, SHOT, 'new baseline\n');

  // GNU `base64 -w0` is what the runner has; keep the step runnable on macOS too.
  const bin = path.join(tmp, 'bin');
  write(bin, 'base64', '#!/usr/bin/env node\nprocess.stdout.write(require("fs").readFileSync(0).toString("base64"));\n');
  fs.chmodSync(path.join(bin, 'base64'), 0o755);
  const output = path.join(tmp, 'github-output');
  const stepEnv = {
    ...env,
    PATH: `${bin}${path.delimiter}${env.PATH}`,
    GITHUB_WORKSPACE: work,
    GITHUB_OUTPUT: output,
    SOURCE_BRANCH: 'main',
    TARGET_BRANCH: 'main',
    APP_TOKEN: 'APP-TOKEN',
    GITHUB_TOKEN: 'WORKFLOW-TOKEN',
  };
  for (const name of ['Commit updated baselines', 'Push updated baselines']) {
    const run = spawnSync('bash', ['-c', runScript(name)], {cwd: work, env: stepEnv, encoding: 'utf8'});
    assert.equal(run.status, 0, `${name} failed:\n${run.stdout}${run.stderr}`);
  }

  assert.match(fs.readFileSync(output, 'utf8'), /^changed=true$/m);
  assert.equal(git(remote, 'show', `main:${SHOT}`), 'new baseline\n');
  assert.equal(git(remote, 'show', 'main:app.html'), 'unstamped\n', 'the build output must never be committed');
  assert.equal(git(remote, 'show', 'main:other.txt'), 'concurrent\n');
  assert.equal(git(remote, 'diff', '--name-only', 'main~1', 'main').trim(), SHOT);
});
