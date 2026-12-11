'use strict';
// Evaluates whether the required CI checks on a PR head are all green.
// evaluateReadyGate is pure given its inputs; by default the required check names are read from
// .github/workflows/ci.yml (node:fs only, no packages).
// CLI: node scripts/ready-gate.js <check-runs.jsonl> [ci.yml]
// The CLI prints {ok, blockers} and exits 0, including when ci.yml cannot be read (fail closed).

const fs = require('node:fs');
const path = require('node:path');

const CI_YML = path.join(__dirname, '..', '.github', 'workflows', 'ci.yml');

// Reads the e2e job's `name:` template and strategy.matrix from ci.yml text: `key: [a, b]` flow
// lists and `key:` followed by `- a` block lists. Throws rather than returning nothing.
function e2eJob(yamlText) {
  const lines = String(yamlText).split(/\r?\n/).map(l => l.replace(/\s+#.*$/, '').replace(/^\s*#.*$/, ''));
  const indentOf = l => l.match(/^ */)[0].length;
  const start = lines.findIndex(l => /^\s+e2e:\s*$/.test(l));
  if (start < 0) throw new Error('ready-gate: no e2e job found in ci.yml');
  const jobIndent = indentOf(lines[start]);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() && indentOf(lines[i]) <= jobIndent) { end = i; break; }
  }
  const nameLine = lines.slice(start + 1, end)
    .find(l => indentOf(l) === jobIndent + 2 && /^\s+name:\s*\S/.test(l));
  if (!nameLine) throw new Error('ready-gate: the ci.yml e2e job has no name');
  const name = nameLine.replace(/^\s+name:\s*/, '').replace(/^(['"])(.*)\1$/, '$2').trim();
  const m = lines.slice(start + 1, end).findIndex(l => /^\s+matrix:\s*$/.test(l));
  if (m < 0) throw new Error('ready-gate: no matrix found in the ci.yml e2e job');
  const body = lines.slice(start + 1, end).slice(m);
  const matrixIndent = indentOf(body[0]);
  const matrix = {};
  let key = null;
  for (const line of body.slice(1)) {
    if (!line.trim()) continue;
    if (indentOf(line) <= matrixIndent) break;
    const flow = line.match(/^\s+([\w-]+):\s*\[(.*)\]\s*$/);
    const open = line.match(/^\s+([\w-]+):\s*$/);
    const item = line.match(/^\s+-\s+(.+?)\s*$/);
    if (flow) {
      key = null;
      matrix[flow[1]] = flow[2].split(',').map(v => v.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    } else if (open) {
      key = open[1];
      matrix[key] = [];
    } else if (item && key) {
      matrix[key].push(item[1].replace(/^['"]|['"]$/g, ''));
    }
  }
  if (!Object.keys(matrix).length || Object.values(matrix).some(v => !v.length)) {
    throw new Error('ready-gate: ci.yml e2e matrix has an empty or missing list');
  }
  return {name, matrix};
}

// Exactly the check names ci.yml produces: the fixed jobs plus the e2e job name template
// with each `${{ matrix.<key> }}` replaced for every matrix combination.
function requiredChecksFromCi(yamlText) {
  const {name, matrix} = e2eJob(yamlText);
  const refs = [...name.matchAll(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g)].map(m => m[1]);
  const unknown = refs.filter(k => !matrix[k]);
  if (unknown.length) {
    throw new Error(`ready-gate: the e2e job name uses matrix key(s) not in the matrix: ${[...new Set(unknown)].join(', ')}`);
  }
  if (/\$\{\{/.test(name.replace(/\$\{\{\s*matrix\.[\w-]+\s*\}\}/g, ''))) {
    throw new Error('ready-gate: the e2e job name uses an expression other than matrix keys');
  }
  const combos = Object.keys(matrix).reduce(
    (acc, key) => acc.flatMap(c => matrix[key].map(v => ({...c, [key]: v}))), [{}]);
  const e2e = [...new Set(combos.map(c => name.replace(
    /\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (_, k) => c[k])))];
  return ['Unit tests', 'Visual snapshots (desktop + mobile)', ...e2e];
}

const recency = run => {
  const t = Date.parse(run.completed_at || run.started_at || '');
  return [Number.isFinite(run.id) ? run.id : -Infinity, Number.isFinite(t) ? t : -Infinity];
};
const newer = (a, b) => {
  const [ai, at] = recency(a);
  const [bi, bt] = recency(b);
  return ai !== bi ? ai > bi : at > bt;
};

function describe(run) {
  return run.status !== 'completed'
    ? `${run.name} is ${run.status || 'pending'}`
    : `${run.name} concluded ${run.conclusion}`;
}

// Input should be every check run on the head (filter=all) so earlier completed runs are seen.
// Only runs from the github-actions app count: a same-named run from another app neither satisfies nor blocks.
// requiredNames defaults to the names derived from the repo's ci.yml.
function evaluateReadyGate(checkRuns, requiredNames) {
  const runs = Array.isArray(checkRuns) ? checkRuns : [];
  const names = requiredNames || requiredChecksFromCi(fs.readFileSync(CI_YML, 'utf8'));
  const blockers = [];
  for (const name of names) {
    // Skipped runs (draft pushes) say nothing; of the rest only the newest counts.
    const live = runs.filter(r => r && r.name === name && r.app && r.app.slug === 'github-actions' && r.conclusion !== 'skipped');
    if (!live.length) {
      blockers.push(`${name} is missing`);
      continue;
    }
    const latest = live.reduce((best, r) => (newer(r, best) ? r : best));
    if (latest.status === 'completed' && latest.conclusion === 'success') continue;
    // A newer attempt still running (a re-run, or a new CI run on the same head) does not undo an earlier completed
    // success on the head: judge the newest completed run instead. A completed failure or
    // cancellation newer than that success is the newest completed run, so it still blocks.
    if (latest.status !== 'completed') {
      const done = live.filter(r => r.status === 'completed');
      const lastDone = done.length ? done.reduce((best, r) => (newer(r, best) ? r : best)) : null;
      if (lastDone && lastDone.conclusion === 'success') continue;
    }
    blockers.push(describe(latest));
  }
  return {ok: blockers.length === 0, blockers};
}

module.exports = {evaluateReadyGate, requiredChecksFromCi};

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node scripts/ready-gate.js <check-runs.jsonl> [ci.yml]');
    process.exit(2);
  }
  // JSON-lines: one compact check-run object per line (gh api --paginate --jq '.check_runs[] | @json').
  let result;
  let runs;
  try {
    runs = fs.readFileSync(file, 'utf8')
      .split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
  } catch (err) {
    // Fail closed, as below: exiting non-zero would leave the PR ready under `set -euo pipefail`.
    result = {ok: false, blockers: [`ready-gate could not read the check runs: ${err.message}`]};
  }
  if (!result) {
    try {
      const names = requiredChecksFromCi(fs.readFileSync(process.argv[3] || CI_YML, 'utf8'));
      result = evaluateReadyGate(runs, names);
    } catch (err) {
      // Fail closed: a blocker (not a crash) so the workflow returns the PR to draft with the reason.
      // Deliberately not shaped like "<name> is <status>", so the workflow judges it immediately.
      result = {ok: false, blockers: [`ready-gate could not read the required checks from ci.yml: ${err.message}`]};
    }
  }
  console.log(JSON.stringify(result));
}
