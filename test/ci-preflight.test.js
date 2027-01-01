'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {planFor, changedFiles, browserArgs, matchedTests, execute} = require('../scripts/ci-preflight.js');
const {requiredChecksFromCi, evaluateReadyGate} = require('../scripts/ready-gate.js');
const ROOT = path.join(__dirname, '..');
const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const job = name => ci.split(`\n  ${name}:\n`)[1].split(/\n  [\w-]+:\n/)[0];

test('changed domain adds boot plus navigation safety tests; docs-only skips', () => {
  const nav = planFor(['js/nav.js', 'css/inspector.css', 'docs/app.md']);
  assert.deepEqual(nav.domains, ['boot', 'navigation']);
  assert.ok(nav.smoke.some(r => r.title.includes('320 px')));
  assert.ok(nav.smoke.some(r => r.title.includes('keyboard')));
  assert.deepEqual(planFor(['README.md', 'docs/a.md']), {domains: [], units: [], smoke: [], unknown: []});
});
test('navigation preflight recognises actual keyboard and server-rendered link regressions', () => {
  const expected = [
    {project: 'desktop', file: '07-navigation.spec.js', title: 'the nav row stays reachable with a place selected, and the rail drops out of the order'},
    {project: 'desktop', file: '30-find-pages.spec.js', title: 'the top-level nav is real links that work with JavaScript disabled'},
  ];
  for (const changed of ['js/nav.js', 'app.html', 'test/e2e/30-find-pages.spec.js', 'scripts/generate-find-pages.js', 'scripts/generate-business-pages.js']) {
    const plan = planFor([changed]);
    assert.ok(plan.domains.includes('navigation'));
    // Generators affect multiple surfaces: unknown-input fallback stays conservative.
    if (changed.startsWith('scripts/')) assert.deepEqual(plan.domains, planFor(null).domains);
    const desktop = browserArgs(plan, 'desktop');
    for (const row of expected) {
      assert.ok(desktop.rows.some(actual => JSON.stringify(actual) === JSON.stringify(row)), row.title);
      assert.ok(desktop.args.includes(`test/e2e/${row.file}`));
    }
  }
  const map = planFor(['places-map/src/detail.js']);
  assert.ok(map.units.includes('test/places-map-wayside.test.js'));
});

test('3D, home, walks and offline changes get their own smoke plus boot, with no hidden coverage loss', () => {
  for (const [file, domain] of [['places-map/src/groves.js', 'map'], ['assets/home/story/stills.json', 'homepage'], ['js/walks.js', 'walks'], ['js/places-map-offline.js', 'offline']]) {
    const plan = planFor([file]);
    assert.ok(plan.domains.includes(domain));
    assert.ok(plan.domains.includes('boot'));
  }
  assert.ok(planFor(['js/places-map-offline.js']).domains.includes('map'), 'shared code selects both relevant domains');
  assert.ok(planFor(['test/e2e/137-places-map-3d.spec.js']).domains.includes('navigation'));
});
test('unknown, empty and unavailable base deliberately fall back to all smoke domains', () => {
  const all = planFor(null);
  assert.deepEqual(planFor([]).domains, all.domains);
  const unknown = planFor(['js/app.js']);
  assert.deepEqual(unknown.domains, all.domains);
  assert.deepEqual(unknown.unknown, ['js/app.js']);
  assert.equal(changedFiles('unknown', () => ({status: 1})), null);
  const args = [];
  const files = changedFiles('origin/main', (_, a) => {
    args.push(a);
    return {status: 0, stdout: ['base\n', 'css/inspector.css\0js/nav.js\0', 'new.js\0'][args.length - 1]};
  });
  assert.deepEqual(files, ['css/inspector.css', 'js/nav.js', 'new.js']);
  assert.deepEqual(args[1], ['diff','--no-renames','--name-only','-z','base','--']);
  assert.deepEqual(args[2], ['ls-files','--others','--exclude-standard','-z']);
});
test('actual Playwright list matching is project-specific and all planned rules must be found', () => {
  const plan = planFor(['index.html']);
  const browser = browserArgs(plan, 'mobile');
  assert.equal(browserArgs(plan, 'desktop'), null);
  assert.ok(browser.args.includes('snapshot:'));
  const report = {suites: [{specs: [{file: '01-boot-no-init-errors.spec.js', title: 'boots the map without start-up script errors', tests: [{projectName: 'mobile'}]}]}]};
  assert.deepEqual(matchedTests(report, browser.rows, 'mobile').map(r => r.file), ['18-homepage-story.spec.js']);
  const calls = [];
  const run = (_, args) => { calls.push(args); return {status: 0, stdout: JSON.stringify(report)}; };
  assert.throws(() => execute(plan, {listOnly: true, run}), /uncovered.*homepage|uncovered.*slow line/);
  assert.equal(calls.length, 1, 'does not enter browser run with a missing selector');
});
test('preflight fails immediately on a failed cheap unit command and never launches build or browser', () => {
  let calls = 0;
  assert.throws(() => execute(planFor(['js/nav.js']), {build: true, run: () => { calls++; return {status: 1}; }}), /Preflight failed/);
  assert.equal(calls, 1);
});
test('ready code PR preflight before fan-out, docs/main bypass, draft/closed scope unchanged', () => {
  assert.match(job('scope'), /draft == false && github.event.action != 'closed'/);
  assert.match(job('preflight'), /if: github.event_name == 'pull_request' && needs.scope.outputs.code == 'true'/);
  assert.match(job('preflight'), /fetch-depth: 2/);
  assert.match(job('preflight'), /npm run test:preflight -- --base HEAD\^1 --build/);
  for (const name of ['e2e', 'visual-snapshots']) {
    const text = job(name);
    assert.match(text, /needs: \[scope, preflight\]/);
    assert.match(text, /needs.scope.result == 'success'/);
    assert.match(text, /github.event_name != 'pull_request' \|\| needs.scope.outputs.code != 'true' \|\| needs.preflight.result == 'success'/);
  }
  assert.match(job('visual-snapshots'), /github.event_name != 'push'/);
  assert.match(job('unit'), /if: \$\{\{ always\(\) && needs.scope.result == 'success' \}\}/);
  assert.match(job('unit'), /if: github.event_name == 'pull_request' && needs.scope.outputs.code == 'true'/);
});
test('required Unit tests guard runs under actual shell and rejects any non-success preflight', () => {
  const guard = /name: Fail if the PR preflight did not pass[\s\S]*?run: \|\n([\s\S]*?)\n      - uses:/.exec(job('unit'))[1].split('\n').map(line => line.slice(10)).join('\n');
  for (const result of ['success', 'failure', 'cancelled', 'skipped', '']) {
    const actual = spawnSync('bash', ['-e', '-c', guard], {encoding: 'utf8', env: {...process.env, PREFLIGHT: result}});
    assert.equal(actual.status, result === 'success' ? 0 : 1, actual.stdout + actual.stderr);
  }
  const names = requiredChecksFromCi(ci);
  assert.ok(names.includes('Unit tests'));
  const runs = names.map(name => ({name, app: {slug: 'github-actions'}, status: 'completed', conclusion: name === 'Unit tests' ? 'failure' : 'success'}));
  assert.deepEqual(evaluateReadyGate(runs, names), {ok: false, blockers: ['Unit tests concluded failure']});
});
