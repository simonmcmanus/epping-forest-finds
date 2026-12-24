'use strict';
// Runs the real "Bump only the versions affected by this merge" step of
// .github/workflows/cache-version-bump.yml under bash, against a local bare remote.
// Asserts which version markers reach main.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const WORKFLOW = process.env.CACHE_VERSION_WORKFLOW
  || path.join(__dirname, '..', '.github', 'workflows', 'cache-version-bump.yml');

function bumpScript() {
  const lines = fs.readFileSync(WORKFLOW, 'utf8').split('\n');
  const start = lines.findIndex(line => line.trim().startsWith('- name: Bump only the versions'));
  assert.notEqual(start, -1, 'bump step not found');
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

test('a merge with a very long list of changed files still moves both version markers', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-bump-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const env = {...process.env, HOME: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_NOSYSTEM: '1'};
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && key !== 'GIT_CONFIG_NOSYSTEM') delete env[key];
  const git = (dir, ...args) => execFileSync('git', args, {cwd: dir, env, encoding: 'utf8', stdio: 'pipe'}).trim();
  const commit = (dir, message) => {
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', message);
  };

  const remote = path.join(tmp, 'remote.git');
  const work = path.join(tmp, 'work');
  git(tmp, 'init', '-q', '--bare', '--initial-branch=main', remote);
  git(tmp, 'clone', '-q', remote, work);
  write(work, 'js/app-cache-version.js', 'const APP_CACHE_VERSION = "v7";\n');
  write(work, 'js/data-cache-version.js', 'const DATA_CACHE_VERSION = "v3";\n');
  commit(work, 'seed');
  git(work, 'push', '-q', 'origin', 'HEAD:main');
  const before = git(work, 'rev-parse', 'HEAD');

  // The app and data paths sort first, so a search stops long before the end of the list.
  write(work, 'app.html', 'changed\n');
  write(work, 'data/places.json', '{}\n');
  for (let i = 0; i < 3000; i++) write(work, `zz-docs/${'long-file-name-'.repeat(8)}${i}.md`, 'x\n');
  commit(work, 'large merge');
  git(work, 'push', '-q', 'origin', 'HEAD:main');

  const output = path.join(tmp, 'github-output');
  const res = spawnSync('bash', ['-e', '-c', bumpScript()], {
    cwd: work,
    env: {...env, EVENT_NAME: 'push', BEFORE: before, AFTER: git(work, 'rev-parse', 'HEAD'), GITHUB_OUTPUT: output},
    encoding: 'utf8',
  });

  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(git(remote, 'show', 'main:js/app-cache-version.js'), /"v8"/);
  assert.match(git(remote, 'show', 'main:js/data-cache-version.js'), /"v4"/);
  assert.equal(fs.readFileSync(output, 'utf8').trim(), 'bumped=true');
});
