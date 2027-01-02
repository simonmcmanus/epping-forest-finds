'use strict';
// Splits one Playwright project's E2E tests across CI shards by recorded duration, not by count.
//
// Playwright's own --shard=N/M cuts the test list, in file order, into M runs of equal test COUNT.
// The slow spec files sit together in that order, so one shard got 22 minutes of tests while
// another got 10, and the slowest shard decides how long CI takes. This plans the split from
// scripts/e2e-shard-durations.json instead: each test location goes, longest first, to the shard
// with the least recorded time so far (the "longest processing time" rule). A test with no
// recorded duration counts as the project's median, so new tests are still spread out and stale
// durations only make the balance worse, never drop a test.
//
// Every shard computes the same plan from the same list, so the shards are disjoint and together
// run every test exactly once. Tests sharing a source line (a loop that declares tests) stay
// together, because a file:line filter selects them all. A describe group's tests can land on
// different shards, so no spec may rely on `serial` mode or state shared between its tests.
//
// CLI: node scripts/e2e-shard-plan.js <list.json> <project> <shard> <total>
//   <list.json> is `npx playwright test --list --reporter=json` output for that project.
//   Prints the shard's `test/e2e/<file>:<line>` filters, one per line (nothing for an empty shard).

const fs = require('node:fs');
const path = require('node:path');
const {scopedPaths} = require('../.github/scripts/functional-test-scope.cjs');

const DURATIONS = path.join(__dirname, 'e2e-shard-durations.json');

// Flattens Playwright's JSON list report into [{file, line, project}] for one project.
function listedTests(report, project) {
  const out = [];
  const walk = (suite, parents = []) => {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        if (t.projectName === project) {
          let title = spec.title === undefined ? undefined : [...parents, spec.title].join(' › ');
          // Playwright's list reporter appends tags absent from the full title.
          if (title !== undefined) {
            const tags = (spec.tags || []).map(tag => tag.startsWith('@') ? tag : '@' + tag).filter(tag => !title.includes(tag) && !(report.config?.tags || []).includes(tag));
            if (tags.length) title += ' ' + tags.join(' ');
          }
          out.push({file: spec.file, line: spec.line, project, ...(title === undefined ? {} : {title})});
        }
      }
    }
    for (const child of suite.suites || []) walk(child, [...parents, ...(child.title ? [child.title] : [])]);
  };
  for (const suite of report.suites || []) walk(suite);
  return out;
}

const median = values => {
  if (!values.length) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// Reporter identity is stable when a test moves lines. Use the full describe/test title,
// not just the final test name; selection still uses the current file:line so tests
// declared by a loop on one line are never split.
function timingKey(project, file, title) {
  return JSON.stringify([project, file, title]);
}

function locationDurations(tests, durations) {
  const byLocation = new Map();
  for (const t of tests) {
    const key = `${t.project}|${t.file}:${t.line}`;
    if (!byLocation.has(key)) byLocation.set(key, []);
    byLocation.get(key).push(t);
  }
  const recorded = key => typeof durations[key] === 'number' && durations[key] > 0 ? durations[key] : null;
  const samples = [];
  const values = new Map();
  for (const [key, cases] of byLocation) {
    // Recognise the old location-level table during migration and for historical comparisons.
    // Stable tables contain only title keys; never silently match a moved case to an old line.
    const legacy = recorded(key);
    const times = cases.map(t => t.title === undefined ? null : recorded(timingKey(t.project, t.file, t.title)));
    if (legacy !== null && times.every(time => time === null)) {
      times.fill(legacy / cases.length);
    }
    samples.push(...times.filter(time => time !== null));
    values.set(key, times);
  }
  const fallback = median(samples);
  const groups = new Map();
  let unknown = 0;
  for (const [key, times] of values) {
    if (times.some(time => time === null)) unknown++;
    const loc = key.slice(key.indexOf('|') + 1);
    groups.set(loc, (groups.get(loc) || 0) + times.reduce((sum, time) => sum + (time ?? fallback), 0));
  }
  return {groups, unknown};
}

// Returns `total` arrays of locations ("file:line"). Deterministic for the same inputs.
function planShards(tests, durations, total) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`e2e-shard-plan: bad shard total ${total}`);
  const {groups} = locationDurations(tests, durations);
  const order = [...groups].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const shards = Array.from({length: total}, () => ({load: 0, locations: []}));
  for (const [loc, d] of order) {
    let best = 0;
    for (let i = 1; i < total; i++) if (shards[i].load < shards[best].load) best = i;
    shards[best].load += d;
    shards[best].locations.push(loc);
  }
  return shards.map(s => s.locations.sort());
}

function main(argv) {
  const [listPath, project, shardArg, totalArg, functionalScope=''] = argv;
  const shard = Number(shardArg);
  const total = Number(totalArg);
  if (!listPath || !project || !Number.isInteger(shard) || shard < 1 || shard > total) {
    throw new Error('usage: node scripts/e2e-shard-plan.js <list.json> <project> <shard> <total>');
  }
  const tests = listedTests(JSON.parse(fs.readFileSync(listPath, 'utf8')), project);
  if (!tests.length) throw new Error(`e2e-shard-plan: no ${project} tests in ${listPath}`);
  const durations = JSON.parse(fs.readFileSync(DURATIONS, 'utf8'));
  const {groups, unknown} = locationDurations(tests, durations);
  // stderr, so the plan on stdout stays clean: a growing count says the timings need a refresh.
  process.stderr.write(`e2e-shard-plan: ${project} ${groups.size} locations, ${unknown} without a recorded time\n`);
  for (const loc of scopedLocations(planShards(tests, durations, total)[shard - 1], functionalScope)) {
    process.stdout.write(`test/e2e/${loc}\n`);
  }
}

// Filter only after the unchanged full assignment: file:line siblings stay together,
// the required check names stay fixed, and no other project/shard semantics change.
function scopedLocations(locations, scope) {
  const selected = new Set(scopedPaths(scope));
  return selected.size ? locations.filter(loc=>selected.has('test/e2e/'+loc.slice(0,loc.lastIndexOf(':')))) : locations;
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}

module.exports = {listedTests, locationDurations, planShards, timingKey, scopedLocations};
