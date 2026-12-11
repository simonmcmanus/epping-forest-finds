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

const DURATIONS = path.join(__dirname, 'e2e-shard-durations.json');

// Flattens Playwright's JSON list report into [{file, line, project}] for one project.
function listedTests(report, project) {
  const out = [];
  const walk = suite => {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        if (t.projectName === project) out.push({file: spec.file, line: spec.line, project});
      }
    }
    for (const child of suite.suites || []) walk(child);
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

// The time each location ("file:line") is planned at: its recorded duration, which already covers
// every test declared on that line, or the median per-test time for each of its tests.
// Returns {groups: Map(location -> seconds), unknown: locations with no recorded time}.
function locationDurations(tests, durations) {
  const counts = new Map();
  for (const t of tests) {
    const key = `${t.project}|${t.file}:${t.line}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const recorded = key => (typeof durations[key] === 'number' && durations[key] > 0 ? durations[key] : null);
  const fallback = median([...counts].filter(([key]) => recorded(key) !== null)
    .map(([key, n]) => recorded(key) / n));
  const groups = new Map();
  let unknown = 0;
  for (const [key, n] of counts) {
    const loc = key.slice(key.indexOf('|') + 1);
    if (recorded(key) === null) unknown++;
    groups.set(loc, (groups.get(loc) || 0) + (recorded(key) ?? fallback * n));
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
  const [listPath, project, shardArg, totalArg] = argv;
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
  for (const loc of planShards(tests, durations, total)[shard - 1]) {
    process.stdout.write(`test/e2e/${loc}\n`);
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}

module.exports = {listedTests, locationDurations, planShards};
