'use strict';
// Run the actual workflow's inline pin, render artifact, provenance check and CAS push steps
// against temporary bare remotes and independent checkouts. No GitHub or Playwright is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const WORKFLOW = path.join(__dirname, '..', '.github', 'workflows', 'update-snapshots.yml');
const SHOT = 'test/e2e/__screenshots__/map.png';
const NEW_SHOT = 'test/e2e/__screenshots__/new-screen.png';
const SAME_SHOT = 'test/e2e/__screenshots__/unchanged.png';
const MARKER = 'js/app-cache-version.js';
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const png = (text) => Buffer.concat([PNG, Buffer.from(text)]);
const {createHash} = require('node:crypto');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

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


function fixture(t, {branch = 'main', changes = true} = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'update-snapshots-'));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const env = {...process.env, HOME: tmp, XDG_CONFIG_HOME: tmp, GIT_CONFIG_NOSYSTEM: '1'};
  for (const key of Object.keys(env)) if (key.startsWith('GIT_') && key !== 'GIT_CONFIG_NOSYSTEM') delete env[key];
  const git = (dir, ...args) => execFileSync('git', args, {cwd: dir, env, encoding: 'utf8', stdio: 'pipe'}).trim();
  const commit = (dir, message) => {
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', message);
  };
  const remote = path.join(tmp, 'remote.git');
  const seed = path.join(tmp, 'seed');
  const shard = path.join(tmp, 'shard');
  const work = path.join(tmp, 'work');
  const artifacts = path.join(tmp, 'artifacts');
  fs.mkdirSync(artifacts);
  git(tmp, 'init', '-q', '--bare', '--initial-branch=main', remote);
  git(tmp, 'clone', '-q', remote, seed);
  write(seed, 'app.html', 'unstamped\n');
  write(seed, MARKER, 'v1\n');
  write(seed, SHOT, png('old baseline'));
  write(seed, SAME_SHOT, png('same'));
  commit(seed, 'initial source');
  git(seed, 'push', '-q', 'origin', 'HEAD:main');
  if (branch !== 'main') {
    git(seed, 'checkout', '-qb', branch);
    git(seed, 'push', '-q', 'origin', 'HEAD:' + branch);
  }

  // The checkout action’s ref and fetch-depth are represented by independent, shallow clones.
  const clone = (dir) => git(tmp, 'clone', '-q', '--depth=1', '--branch', branch, 'file://' + remote, dir);
  clone(shard);
  clone(work);
  const bin = path.join(tmp, 'bin');
  write(bin, 'base64', '#!/usr/bin/env node\nprocess.stdout.write(require("fs").readFileSync(0).toString("base64"));\n');
  fs.chmodSync(path.join(bin, 'base64'), 0o755);
  const output = path.join(tmp, 'github-output');
  const stepEnv = {
    ...env,
    PATH: `${bin}${path.delimiter}${env.PATH}`,
    GITHUB_WORKSPACE: work,
    GITHUB_OUTPUT: output,
    SOURCE_BRANCH: branch,
    APP_TOKEN: 'APP-TOKEN',
    GITHUB_TOKEN: 'WORKFLOW-TOKEN',
    READ_TOKEN: 'READ-TOKEN',
    BASELINES: artifacts,
  };
  const result = () => Object.fromEntries(fs.readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')));
  const run = (name, cwd = work, extra = {}) => spawnSync('bash', ['-e', '-c', runScript(name)], {cwd, env: {...stepEnv, ...extra}, encoding: 'utf8'});
  const ok = (name, cwd = work, extra = {}) => {
    const r = run(name, cwd, extra);
    assert.equal(r.status, 0, `${name} failed:\n${r.stdout}${r.stderr}`);
    return r;
  };
  const fail = (name, pattern, cwd = work, extra = {}) => {
    const r = run(name, cwd, extra);
    assert.notEqual(r.status, 0, `${name} unexpectedly passed`);
    assert.match(r.stdout + r.stderr, pattern);
    return r;
  };
  ok('Record pinned revision', shard, {GITHUB_WORKSPACE: shard});
  const pinned = result();
  assert.equal(pinned.branch, branch);
  assert.equal(pinned.sha, git(seed, 'rev-parse', 'HEAD'));
  assert.equal(pinned.tree, git(seed, 'rev-parse', 'HEAD^{tree}'));
  stepEnv.PINNED_SHA = pinned.sha;
  stepEnv.PINNED_TREE = pinned.tree;
  // Every project/shard has its own artifact, even when no PNG changed.
  for (const project of ['mobile', 'desktop']) for (let i = 1; i <= 4; i++) {
    git(shard, 'reset', '--hard', pinned.sha);
    git(shard, 'clean', '-fd');
    ok('Verify pinned checkout', shard, {GITHUB_WORKSPACE: shard});
    write(shard, 'app.html', 'stamped by the build\n');
    if (changes && project === 'desktop' && i === 1) {
      write(shard, SHOT, png('new baseline'));
      write(shard, NEW_SHOT, png('first render'));
    }
    ok('Collect the rewritten baselines', shard, {GITHUB_WORKSPACE: shard, PROJECT: project, SHARD: String(i)});
    fs.renameSync(path.join(shard, 'new-baselines'), path.join(artifacts, 'baselines-' + project + '-' + i));
  }
  const dir = (project, shard) => path.join(artifacts, 'baselines-' + project + '-' + shard);
  const manifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const saveManifest = (dir, value) => write(dir, 'manifest.json', JSON.stringify(value));
  const verifyTarget = () => {
    ok('Verify target still matches the render');
    const target = result().sha;
    stepEnv.TARGET_SHA = target;
    return target;
  };
  const remoteBytes = (file, ref = branch) => execFileSync('git', ['show', ref + ':' + file], {cwd: remote, env});
  return {git, commit, write, ok, fail, result, verifyTarget, pinned, seed, work, shard, remote, branch, artifacts, dir, manifest, saveManifest, remoteBytes, stepEnv};
}

test('one pinned revision, all eight manifests, only changed/new baselines reach a cache-bumped main', t => {
  const f = fixture(t);
  const desktop = f.dir('desktop', 1);
  assert.deepEqual(fs.readdirSync(desktop).sort(), ['manifest.json', 'map.png', 'new-screen.png']);
  const meta = f.manifest(desktop);
  assert.equal(meta.source, f.pinned.sha);
  assert.equal(meta.tree, f.pinned.tree);
  assert.deepEqual(meta.files, [
    {name: 'map.png', sha256: digest(png('new baseline'))},
    {name: 'new-screen.png', sha256: digest(png('first render'))},
  ]);
  assert.deepEqual(f.manifest(f.dir('mobile', 1)).files, []);
  // The cache-marker bump is explicitly excluded from visual inputs; keep it intact.
  write(f.seed, MARKER, 'v2\n');
  f.commit(f.seed, 'cache version bump');
  f.git(f.seed, 'push', '-q', 'origin', 'HEAD:main');
  assert.equal(f.verifyTarget(), f.git(f.seed, 'rev-parse', 'HEAD'));
  f.ok('Copy the rewritten baselines into place');
  f.ok('Commit updated baselines');
  f.ok('Push updated baselines');
  assert.equal(f.result().changed, 'true');
  assert.deepEqual(f.remoteBytes(SHOT), png('new baseline'));
  assert.deepEqual(f.remoteBytes(NEW_SHOT), png('first render'));
  assert.deepEqual(f.remoteBytes(SAME_SHOT), png('same'));
  assert.equal(f.remoteBytes(MARKER).toString(), 'v2\n');
  assert.equal(f.remoteBytes('app.html').toString(), 'unstamped\n');
  assert.equal(f.git(f.remote, 'diff', '--name-only', 'main~1', 'main'), `${SHOT}\n${NEW_SHOT}`);
});

test('a changed source revision is refused before copying any screenshots', t => {
  const f = fixture(t);
  write(f.seed, 'app.html', 'concurrent merge\n');
  f.commit(f.seed, 'different visual inputs');
  f.git(f.seed, 'push', '-q', 'origin', 'HEAD:main');
  f.fail('Verify target still matches the render', /Stale snapshot render/);
  assert.deepEqual(f.remoteBytes(SHOT), png('old baseline'));
  assert.deepEqual(fs.readFileSync(path.join(f.work, SHOT)), png('old baseline'));
});

test('a concurrent baseline change cannot be overwritten by a render of old screenshots', t => {
  const f = fixture(t);
  write(f.seed, SHOT, png('newer baseline'));
  f.commit(f.seed, 'another baseline write');
  f.git(f.seed, 'push', '-q', 'origin', 'HEAD:main');
  f.fail('Verify target still matches the render', /Stale snapshot render/);
  assert.deepEqual(f.remoteBytes(SHOT), png('newer baseline'));
});

test('branch advancing after validation rejects publication without rebase or clobber', t => {
  const f = fixture(t);
  f.verifyTarget();
  f.ok('Copy the rewritten baselines into place');
  f.ok('Commit updated baselines');
  write(f.seed, 'app.html', 'new concurrent merge\n');
  f.commit(f.seed, 'concurrent after validation');
  f.git(f.seed, 'push', '-q', 'origin', 'HEAD:main');
  f.fail('Push updated baselines', /stale info|rejected/);
  assert.equal(f.git(f.remote, 'rev-parse', 'main'), f.git(f.seed, 'rev-parse', 'HEAD'));
  assert.deepEqual(f.remoteBytes(SHOT), png('old baseline'));
});

test('a target ref rewind is also rejected, rather than restoring the old target history', t => {
  const f = fixture(t);
  write(f.seed, MARKER, 'v2\n');
  f.commit(f.seed, 'cache version bump');
  f.git(f.seed, 'push', '-q', 'origin', 'HEAD:main');
  f.verifyTarget();
  f.ok('Copy the rewritten baselines into place');
  f.ok('Commit updated baselines');
  // Local test remote only: simulate an administrator rewinding the ref before the writer.
  f.git(f.seed, 'reset', '--hard', f.pinned.sha);
  f.git(f.seed, 'push', '--force', '-q', 'origin', 'HEAD:main');
  f.fail('Push updated baselines', /stale info|rejected/);
  assert.equal(f.git(f.remote, 'rev-parse', 'main'), f.pinned.sha);
  assert.deepEqual(f.remoteBytes(SHOT), png('old baseline'));
});

test('missing, mixed revision/tree, corrupt, duplicated and unlisted shard files all fail before copying', t => {
  const f = fixture(t);
  f.verifyTarget();
  const first = f.dir('mobile', 1), last = f.dir('desktop', 4);
  const pristine = f.manifest(last);
  const checkUnchanged = () => assert.deepEqual(fs.readFileSync(path.join(f.work, SHOT)), png('old baseline'));
  const rejectManifest = (update, pattern) => {
    f.saveManifest(last, {...pristine, ...update});
    f.fail('Copy the rewritten baselines into place', pattern);
    checkUnchanged();
    f.saveManifest(last, pristine);
  };
  fs.renameSync(first, first + '-missing');
  f.fail('Copy the rewritten baselines into place', /ENOENT|missing or invalid shard/);
  fs.renameSync(first + '-missing', first);
  checkUnchanged();
  fs.renameSync(path.join(last, 'manifest.json'), path.join(last, 'missing.json'));
  f.fail('Copy the rewritten baselines into place', /ENOENT|missing manifest/);
  fs.renameSync(path.join(last, 'missing.json'), path.join(last, 'manifest.json'));
  rejectManifest({source: 'wrong'}, /mismatched render revision/);
  rejectManifest({tree: 'wrong'}, /mismatched render tree/);
  rejectManifest({shard: 2}, /Expected values to be strictly equal/);
  rejectManifest({files: [{name: '../map.png', sha256: digest(png('x'))}]}, /did not match the regular expression/);
  const name = 'another.png';
  write(last, name, png('image'));
  rejectManifest({files: [{name, sha256: 'wrong'}]}, /checksum mismatch/);
  write(last, name, Buffer.from("not a PNG"));
  rejectManifest({files: [{name, sha256: digest(Buffer.from("not a PNG"))}]}, /invalid PNG/);
  fs.rmSync(path.join(last, name));
  rejectManifest({files: [{name: 'map.png', sha256: digest(png('new baseline'))}]}, /duplicate baseline/);
  write(last, 'evil.js', 'no');
  f.fail('Copy the rewritten baselines into place', /unlisted or missing shard files/);
  fs.rmSync(path.join(last, 'evil.js'));
  checkUnchanged();
  f.ok('Copy the rewritten baselines into place');
  assert.deepEqual(fs.readFileSync(path.join(f.work, SHOT)), png('new baseline'));
});

test('the first container Git command trusts only the exact checkout, then verifies its revision', t => {
  const f = fixture(t);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-container-home-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  // Git's ownership test flag reproduces the hosted container's different UID without chown.
  const extra = {HOME: home, XDG_CONFIG_HOME: home, GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GITHUB_WORKSPACE: f.shard};
  const env = {...f.stepEnv, ...extra};
  const untrusted = spawnSync('git', ['rev-parse', 'HEAD'], {cwd: f.shard, env, encoding: 'utf8'});
  assert.notEqual(untrusted.status, 0);
  assert.match(untrusted.stderr, /dubious ownership/);
  f.ok('Verify pinned checkout', f.shard, extra);
  assert.equal(execFileSync('git', ['config', '--global', '--get-all', 'safe.directory'], {cwd: f.shard, env, encoding: 'utf8'}).trim(), f.shard);
  f.fail('Verify pinned checkout', /Wrong snapshot checkout/, f.shard, {...extra, PINNED_SHA: 'wrong'});
  f.fail('Verify pinned checkout', /Wrong snapshot checkout/, f.shard, {...extra, PINNED_TREE: 'wrong'});
});

test('render itself refuses mismatched pinned checkout, even before artifact collection', t => {
  const f = fixture(t);
  f.fail('Verify pinned checkout', /./, f.shard, {PINNED_SHA: 'wrong'});
  f.fail('Collect the rewritten baselines', /Expected values to be strictly equal/, f.shard, {PINNED_TREE: 'wrong', GITHUB_WORKSPACE: f.shard, PROJECT: 'mobile', SHARD: '1'});
});

test('all eight empty manifests are complete evidence; no unnecessary baseline commit', t => {
  const f = fixture(t, {changes: false});
  f.verifyTarget();
  f.ok('Copy the rewritten baselines into place');
  f.ok('Commit updated baselines');
  assert.equal(f.result().changed, 'false');
  assert.equal(f.git(f.work, 'rev-parse', 'HEAD'), f.pinned.sha);
});

test('manual branch publication stays on that branch and leaves main alone', t => {
  const f = fixture(t, {branch: 'test/manual-baselines'});
  f.verifyTarget();
  f.ok('Copy the rewritten baselines into place');
  f.ok('Commit updated baselines');
  f.ok('Push updated baselines');
  assert.deepEqual(f.remoteBytes(SHOT), png('new baseline'));
  assert.deepEqual(f.remoteBytes(SHOT, 'main'), png('old baseline'));
});

test('workflow resolves one ref, uses only pinned SHA checkouts and keeps render failure reporting', () => {
  const yaml = fs.readFileSync(WORKFLOW, 'utf8');
  assert.equal((yaml.match(/ref: \$\{\{ needs\.resolve\.outputs\.sha \}\}/g) || []).length, 2);
  assert.match(yaml, /render:\n    needs: resolve/);
  const verify = runScript('Verify pinned checkout');
  const trust = verify.indexOf('git config --global --add safe.directory "$GITHUB_WORKSPACE"');
  assert.ok(trust >= 0 && trust < verify.indexOf('git rev-parse HEAD'), 'trust the exact workspace before its first Git command');
  assert.match(yaml, /update:\n    name: Commit snapshot baselines\n    needs: \[resolve, render\]/);
  assert.match(yaml, /Collect the rewritten baselines\n        if: \$\{\{ !cancelled\(\) \}\}/);
  assert.match(yaml, /Upload the rewritten baselines\n        if: \$\{\{ !cancelled\(\) \}\}/);
  assert.match(yaml, /Fail if any test had a non-screenshot failure\n        if: needs\.render\.result != 'success'/);
  assert.match(yaml, /--update-snapshots=changed --workers=1/);
});

test('only a newer automatic main snapshot render cancels an in-progress automatic render', () => {
  const yaml = fs.readFileSync(WORKFLOW, 'utf8');
  const concurrency = yaml.match(/^concurrency:\n([\s\S]*?)(?=\n\S)/m)?.[1];
  assert.ok(concurrency, 'workflow concurrency is explicit');
  assert.match(concurrency, /group: snapshot-baselines-\$\{\{ github\.event_name == 'push' && 'automatic-main' \|\| format\('manual-\{0\}', github\.event\.inputs\.branch \|\| 'main'\) \}\}/);
  assert.match(concurrency, /cancel-in-progress: \$\{\{ github\.event_name == 'push' \}\}/);
  // A normal main source push still runs a full latest-main render. Cache-only and baseline-only
  // bot pushes retain their exclusions, so they cannot cancel the automatic render.
  assert.match(yaml, /push:\n    branches: \[main\][\s\S]*?paths-ignore:\n      - js\/app-cache-version\.js\n      - js\/data-cache-version\.js\n      - test\/e2e\/__screenshots__\/\*\*/);
  assert.match(yaml, /workflow_dispatch:\n    inputs:\n      branch:/);
  assert.match(yaml, /matrix:\n        project: \[mobile, desktop\]\n        shard: \[1, 2, 3, 4\]/);
  assert.match(yaml, /if: \$\{\{ !cancelled\(\) && needs\.resolve\.result == 'success' && needs\.render\.result != 'skipped' \}\}/);
  // Manual and automatic writers still validate the same pinned source and CAS before publication.
  assert.match(runScript('Verify target still matches the render'), /Stale snapshot render/);
  assert.match(runScript('Push updated baselines'), /--force-with-lease/);
});
