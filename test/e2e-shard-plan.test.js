'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {listedTests, locationDurations, planShards, timingKey} = require('../scripts/e2e-shard-plan.js');
const {durationsFromLogs} = require('../scripts/e2e-shard-durations.js');

const t = (file, line, project = 'mobile') => ({file, line, project});
const loadOf = (shard, durations, project = 'mobile') =>
  shard.reduce((sum, loc) => sum + (durations[`${project}|${loc}`] || 0), 0);

test('every test location lands in exactly one shard', () => {
  const tests = [];
  for (let f = 0; f < 7; f++) for (let l = 1; l <= 30; l++) tests.push(t(`${f}-x.spec.js`, l));
  const plan = planShards(tests, {}, 5);
  const all = plan.flat();
  assert.equal(all.length, 7 * 30);
  assert.equal(new Set(all).size, all.length);
});

test('slow tests that sit together in one file are spread over the shards', () => {
  // The count-based split this replaces put a whole slow file in one shard.
  const tests = [];
  const durations = {};
  for (let l = 1; l <= 40; l++) {
    tests.push(t('a-fast.spec.js', l));
    durations[`mobile|a-fast.spec.js:${l}`] = 1;
  }
  for (let l = 1; l <= 10; l++) {
    tests.push(t('z-slow.spec.js', l));
    durations[`mobile|z-slow.spec.js:${l}`] = 30;
  }
  const plan = planShards(tests, durations, 5);
  const loads = plan.map(shard => loadOf(shard, durations));
  assert.equal(loads.reduce((a, b) => a + b), 340);
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 1, `loads ${loads}`);
  for (const shard of plan) assert.equal(shard.filter(loc => loc.startsWith('z-slow')).length, 2);
});

test('tests declared on one line stay together and their recorded time counts once', () => {
  const tests = [t('loop.spec.js', 5), t('loop.spec.js', 5), t('loop.spec.js', 5), t('b.spec.js', 1), t('b.spec.js', 2)];
  const durations = {'mobile|loop.spec.js:5': 6, 'mobile|b.spec.js:1': 4, 'mobile|b.spec.js:2': 4};
  assert.equal(locationDurations(tests, durations).groups.get('loop.spec.js:5'), 6);
  // Counted once (6 s), the loop shares a shard with neither 4 s test; counted three times (18 s)
  // the plan would be the same, so the split itself is asserted on the planned times above.
  const plan = planShards(tests, durations, 2);
  assert.deepEqual(plan.flat().sort(), ['b.spec.js:1', 'b.spec.js:2', 'loop.spec.js:5']);
  assert.equal(plan.flat().filter(loc => loc === 'loop.spec.js:5').length, 1);
});

test('a test with no recorded duration counts as the median per-test time, so new tests still spread out', () => {
  const tests = [t('known.spec.js', 1), t('known.spec.js', 2), t('known.spec.js', 3), t('loop.spec.js', 7), t('loop.spec.js', 7)];
  const durations = {'mobile|known.spec.js:1': 10, 'mobile|known.spec.js:2': 12, 'mobile|known.spec.js:3': 30};
  const {groups, unknown} = locationDurations(tests, durations);
  assert.equal(unknown, 1);
  assert.equal(groups.get('loop.spec.js:7'), 24, 'two unknown tests on one line, 12 s (the median) each');
  for (let l = 1; l <= 9; l++) tests.push(t('new.spec.js', l));
  for (const shard of planShards(tests, durations, 3)) assert.ok(shard.some(loc => loc.startsWith('new.spec.js')));
});

test('the plan is the same on every shard for the same list, whatever order the list comes in', () => {
  const tests = [];
  const durations = {};
  for (let l = 1; l <= 25; l++) {
    tests.push(t('s.spec.js', l));
    durations[`mobile|s.spec.js:${l}`] = (l * 7) % 11 + 1;
  }
  assert.deepEqual(planShards(tests, durations, 4), planShards([...tests].reverse(), durations, 4));
});

test('more shards than locations leaves the extra shards empty rather than failing', () => {
  const plan = planShards([t('one.spec.js', 1)], {}, 3);
  assert.deepEqual(plan.map(s => s.length), [1, 0, 0]);
});

test('the Playwright list report is read for the requested project only', () => {
  const report = {suites: [{suites: [{specs: [
    {file: 'a.spec.js', line: 3, tests: [{projectName: 'mobile'}, {projectName: 'desktop'}]},
  ]}], specs: [{file: 'b.spec.js', line: 9, tests: [{projectName: 'mobile'}]}]}]};
  assert.deepEqual(listedTests(report, 'mobile'), [t('b.spec.js', 9), t('a.spec.js', 3)]);
  assert.deepEqual(listedTests(report, 'desktop'), [t('a.spec.js', 3, 'desktop')]);
});

test('timings are read from CI list-reporter logs, first attempts only, and medians across runs', () => {
  const run1 = [
    '2026-12-11T04:09:45.6Z   ✓    1 [desktop] › test/e2e/34-admin.spec.js:1090:3 › Admin › signs in (1.9s)',
    '2026-12-11T04:09:46.0Z   ✓    2 [desktop] › test/e2e/34-admin.spec.js:1090:3 › Admin › signs in again (100ms)',
    '2026-12-11T04:09:47.0Z   ✘    3 [mobile] › test/e2e/66-pan.spec.js:707:5 › Pan › far (1.5m)',
    '2026-12-11T04:09:47.5Z   ✘    4 [mobile] › test/e2e/66-pan.spec.js:707:5 › Pan › far (retry #1) (1.5m)',
    '2026-12-11T04:09:48.0Z Running 365 tests using 2 workers',
  ].join('\n');
  const run2 = '   ✓    9 [desktop] › test/e2e/34-admin.spec.js:1090:3 › Admin › signs in (4.0s)\n';
  assert.deepEqual(durationsFromLogs([run1, run2]), {
    [timingKey('desktop', '34-admin.spec.js', 'Admin › signs in')]: 3,
    [timingKey('desktop', '34-admin.spec.js', 'Admin › signs in again')]: 0.1,
    [timingKey('mobile', '66-pan.spec.js', 'Pan › far')]: 90,
  });
});


test('moved cases keep their timings, including distinct loop cases on the new source line', () => {
  const cases = [
    {...t('a.spec.js', 900), title: 'suite › first'},
    {...t('a.spec.js', 900), title: 'suite › second'},
    {...t('b.spec.js', 4), title: 'new'},
  ];
  const timings = {
    [timingKey('mobile', 'a.spec.js', 'suite › first')]: 8,
    [timingKey('mobile', 'a.spec.js', 'suite › second')]: 20,
  };
  const {groups, unknown} = locationDurations(cases, timings);
  assert.equal(groups.get('a.spec.js:900'), 28);
  assert.equal(groups.get('b.spec.js:4'), 14);
  assert.equal(unknown, 1);
  assert.deepEqual(planShards(cases, timings, 2).flat().sort(), ['a.spec.js:900', 'b.spec.js:4']);
});

test('full list title excludes file suite but includes describes and reporter extra tags', () => {
  const report = {suites: [{title: 'a.spec.js', suites: [{title: 'outer', suites: [{title: 'inner', specs: [
    {title: 'case @slow', tags: ['slow', 'desktop'], file: 'a.spec.js', line: 99, tests: [{projectName: 'mobile'}]},
  ]}]}]}]};
  const cases = listedTests(report, 'mobile');
  assert.deepEqual(cases, [{...t('a.spec.js',99), title: 'outer › inner › case @slow @desktop'}]);
  const timings = durationsFromLogs(['  ✓  1 [mobile] › test/e2e/a.spec.js:1:1 › outer › inner › case @slow @desktop (2s)']);
  assert.equal(locationDurations(cases, timings).groups.get('a.spec.js:99'), 2);
});

test('median is robust to one anomalous slow observation and skips non-executed cases', () => {
  const logs = [2, 3, 90].map(n => `✓ 1 [mobile] › test/e2e/a.spec.js:1:1 › case (${n}s)`);
  logs.push('- 1 [mobile] › test/e2e/a.spec.js:1:1 › skipped (0ms)');
  logs.push('✘ 1 [mobile] › test/e2e/a.spec.js:1:1 › case (retry #1) (80s)');
  assert.deepEqual(durationsFromLogs(logs), {[timingKey('mobile', 'a.spec.js', 'case')]: 3});
});


test('functional fixture scope preserves every selected location on its original shard, never siblings',()=>{
  const {scopedLocations,planShards}=require('../scripts/e2e-shard-plan');
  const {scopeFromDiff}=require('../.github/scripts/functional-test-scope.cjs');
  const paths=['148-places-panel-entrance.spec.js','108-visit-log.spec.js','83-section-tabs.spec.js','40-native-shell.spec.js'];
  for(const project of ['mobile','desktop']) {
    const cases=paths.flatMap(file=>[1,2,2,3].map(line=>({file,line,project})));
    const full=planShards(cases,{},project==='mobile'?11:3);
    const spec='test/e2e/108-visit-log.spec.js test/e2e/83-section-tabs.spec.js';
    const target=full.flat().filter(x=>x.startsWith(paths[1]+':')||x.startsWith(paths[2]+':')).sort();
    assert.deepEqual(full.flatMap(x=>scopedLocations(x,spec)).sort(),target);
    assert.deepEqual(full.flatMap(x=>scopedLocations(x,'')).sort(),full.flat().sort());
    assert.throws(()=>scopedLocations(full[0],'test/e2e/helpers.js'));
  }
  assert.deepEqual(scopeFromDiff('pull_request','M\0test/e2e/148-places-panel-entrance.spec.js\0'),['test/e2e/148-places-panel-entrance.spec.js']);
  for(const status of ['A','D','R100','T']) assert.deepEqual(scopeFromDiff('pull_request',status+'\0test/e2e/148-places-panel-entrance.spec.js\0'),[]);
  assert.deepEqual(scopeFromDiff('push','M\0test/e2e/148-places-panel-entrance.spec.js\0'),[]);
  assert.deepEqual(scopeFromDiff('pull_request','M\0test/e2e/148-places-panel-entrance.spec.js'),[]);
});
