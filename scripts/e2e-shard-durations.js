'use strict';
// Rebuilds scripts/e2e-shard-durations.json, the per-test timings scripts/e2e-shard-plan.js
// balances CI's E2E and visual snapshot shards with, from the logs of those CI jobs.
//
// Download every "E2E tests" and "Visual snapshots" job log of one or more recent green runs (repeat -f for each job):
//   gh api repos/<owner>/<repo>/actions/jobs/<job-id>/logs > logs/<job-id>.log
// then run:
//   node scripts/e2e-shard-durations.js logs/*.log
// It reads the list reporter's lines ("✓  12 [mobile] › test/e2e/<file>:<line>:<col> › ... (3.4s)"),
// averages each test location's duration over the logs it appears in (tests sharing a line are
// summed within a log first), and rewrites the JSON sorted by key, rounded to 0.1 s. Refresh it when
// shards drift apart again; a stale file only unbalances shards, it never skips a test.

const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, 'e2e-shard-durations.json');
const LINE = /[✓✘-]\s+\d+ \[(\w+)\] › test\/e2e\/([^:\s]+):(\d+):\d+ › .* \((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/;

function seconds(value, unit) {
  const v = Number(value);
  return unit === 'm' ? v * 60 : unit === 'ms' ? v / 1000 : v;
}

// Returns {"<project>|<file>:<line>": averageSeconds} from the given log texts.
function durationsFromLogs(texts) {
  const sums = new Map();
  for (const text of texts) {
    const perLog = new Map();
    for (const raw of text.split(/\r?\n/)) {
      const m = raw.match(LINE);
      if (!m || / \(retry #\d+\) /.test(raw)) continue;
      const key = `${m[1]}|${m[2]}:${m[3]}`;
      perLog.set(key, (perLog.get(key) || 0) + seconds(m[4], m[5]));
    }
    for (const [key, s] of perLog) {
      const acc = sums.get(key) || {total: 0, n: 0};
      acc.total += s;
      acc.n += 1;
      sums.set(key, acc);
    }
  }
  const out = {};
  for (const key of [...sums.keys()].sort()) {
    const {total, n} = sums.get(key);
    out[key] = Math.round((total / n) * 10) / 10 || 0.1;
  }
  return out;
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) {
    process.stderr.write('usage: node scripts/e2e-shard-durations.js <job.log>...\n');
    process.exit(1);
  }
  const durations = durationsFromLogs(files.map(f => fs.readFileSync(f, 'utf8')));
  if (!Object.keys(durations).length) {
    process.stderr.write('e2e-shard-durations: no test timings found in those logs\n');
    process.exit(1);
  }
  fs.writeFileSync(OUT, JSON.stringify(durations, null, 0).replace(/,"/g, ',\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}\n'));
  process.stdout.write(`wrote ${Object.keys(durations).length} timings to ${path.relative(process.cwd(), OUT)}\n`);
}

module.exports = {durationsFromLogs};
