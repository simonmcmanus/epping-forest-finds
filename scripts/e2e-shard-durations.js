'use strict';
// Rebuilds scripts/e2e-shard-durations.json, the per-test timings scripts/e2e-shard-plan.js
// balances CI's E2E and visual snapshot shards with, from the logs of those CI jobs.
//
// Download every "E2E tests" and "Visual snapshots" job log of one or more recent green runs (repeat -f for each job):
//   gh api repos/<owner>/<repo>/actions/jobs/<job-id>/logs > logs/<job-id>.log
// then run:
//   node scripts/e2e-shard-durations.js logs/*.log
// It reads the list reporter's lines ("✓  12 [mobile] › test/e2e/<file>:<line>:<col> › ... (3.4s)"),
// takes the median first-attempt duration for each stable project/file/full-title identity
// over the supplied recent green-run logs, and rewrites the JSON sorted by key, rounded to 0.1 s. Refresh it when
// shards drift apart again; a stale file only unbalances shards, it never skips a test.

const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, 'e2e-shard-durations.json');
const {timingKey} = require('./e2e-shard-plan.js');
const LINE = /[✓✘]\s+\d+ \[(\w+)\] › test\/e2e\/([^:\s]+):(\d+):\d+ › (.+) \((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/;

function seconds(value, unit) {
  const v = Number(value);
  return unit === 'm' ? v * 60 : unit === 'ms' ? v / 1000 : v;
}

// The list reporter includes full test titles. Skip retries and skipped tests; a
// completed visual pixel comparison can be marked ✘ even when its CI shard is green.
function durationsFromLogs(texts) {
  const observations = new Map();
  for (const text of texts) {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
      const m = line.match(LINE);
      if (!m || / \(retry #\d+\) /.test(line)) continue;
      const key = timingKey(m[1], m[2], m[4]);
      if (!observations.has(key)) observations.set(key, []);
      observations.get(key).push(seconds(m[5], m[6]));
    }
  }
  const out = {};
  for (const key of [...observations.keys()].sort()) {
    const samples = observations.get(key).sort((a, b) => a - b);
    const i = Math.floor(samples.length / 2);
    const median = samples.length % 2 ? samples[i] : (samples[i - 1] + samples[i]) / 2;
    out[key] = Math.round(median * 10) / 10 || 0.1;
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
