'use strict';
// Evaluates whether the required CI checks on a PR head are all green.
// Pure and dependency-free. CLI: node scripts/ready-gate.js <check-runs.jsonl>

const EXACT = [
  'Unit tests',
  'Visual snapshots (desktop + mobile)',
  'Inspect final PR head',
  'Claude PR review',
];
const E2E_PREFIX = 'E2E tests (';

function describe(run) {
  return run.status !== 'completed'
    ? `${run.name} is ${run.status || 'pending'}`
    : `${run.name} concluded ${run.conclusion}`;
}

function evaluateReadyGate(checkRuns) {
  const runs = Array.isArray(checkRuns) ? checkRuns : [];
  const blockers = [];
  const judge = group => {
    for (const run of group) {
      if (run.status !== 'completed' || run.conclusion !== 'success') blockers.push(describe(run));
    }
  };
  for (const name of EXACT) {
    const group = runs.filter(r => r.name === name);
    if (!group.length) blockers.push(`${name} is missing`);
    else judge(group);
  }
  const e2e = runs.filter(r => typeof r.name === 'string' && r.name.startsWith(E2E_PREFIX));
  if (!e2e.length) blockers.push('E2E tests are missing');
  else judge(e2e);
  return {ok: blockers.length === 0, blockers};
}

module.exports = {evaluateReadyGate};

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node scripts/ready-gate.js <check-runs.jsonl>');
    process.exit(2);
  }
  // JSON-lines: one compact check-run object per line (gh api --paginate --jq '.check_runs[] | @json').
  const runs = require('node:fs').readFileSync(file, 'utf8')
    .split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
  console.log(JSON.stringify(evaluateReadyGate(runs)));
}
