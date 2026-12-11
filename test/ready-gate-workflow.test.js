'use strict';
// Runs the real "Re-check required checks on the live head" step of
// .github/workflows/ready-gate.yml under bash with a fake `gh` first on PATH,
// and asserts what the step does: which calls it makes, with which token, its
// exit code, stdout and the job summary. The runner's `env:` mapping for the
// step is resolved from the workflow, so the token wiring is exercised too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const APP_TOKEN = 'APP-TOKEN';
const WORKFLOW_TOKEN = 'WORKFLOW-TOKEN';
const REPO = 'octo/forest';
const PR_NUMBER = '42';
const HEAD_SHA = 'abc123def456';
const NODE_ID = 'PR_node_42';

// Values the Actions runner would substitute into the step's `env:` expressions.
const EXPRESSIONS = {
  'steps.app-token.outputs.token': APP_TOKEN,
  'github.token': WORKFLOW_TOKEN,
  'github.repository': REPO,
  'github.event.workflow_run.pull_requests[0].number': PR_NUMBER,
  'github.event.workflow_run.head_sha': HEAD_SHA,
};

function loadStep() {
  const lines = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ready-gate.yml'), 'utf8').split('\n');
  const start = lines.findIndex(line => /^\s*- name: Re-check required checks on the live head\s*$/.test(line));
  assert.notEqual(start, -1, 'workflow step not found');
  const stepIndent = lines[start].match(/^\s*/)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() && lines[i].match(/^\s*/)[0].length <= stepIndent) { end = i; break; }
  }
  const step = lines.slice(start + 1, end);

  const env = {};
  const envAt = step.findIndex(line => /^\s*env:\s*$/.test(line));
  if (envAt !== -1) {
    const envIndent = step[envAt].match(/^\s*/)[0].length;
    for (let i = envAt + 1; i < step.length; i++) {
      const line = step[i];
      if (!line.trim()) continue;
      if (line.match(/^\s*/)[0].length <= envIndent) break;
      const m = line.match(/^\s*([A-Z0-9_]+):\s*(.*?)\s*$/);
      assert.ok(m, `unparsed env line: ${line}`);
      const expr = m[2].match(/^\$\{\{\s*(.+?)\s*\}\}$/);
      if (expr) {
        assert.ok(expr[1] in EXPRESSIONS, `unknown expression in env: ${expr[1]}`);
        env[m[1]] = EXPRESSIONS[expr[1]];
      } else {
        env[m[1]] = m[2];
      }
    }
  }

  const runAt = step.findIndex(line => /^\s*run:\s*\|\s*$/.test(line));
  assert.notEqual(runAt, -1, 'run block not found');
  const runIndent = step[runAt].match(/^\s*/)[0].length;
  const body = [];
  for (let i = runAt + 1; i < step.length; i++) {
    if (step[i].trim() && step[i].match(/^\s*/)[0].length <= runIndent) break;
    body.push(step[i]);
  }
  const bodyIndent = body.find(line => line.trim()).match(/^\s*/)[0].length;
  return {env, script: body.map(line => line.slice(bodyIndent)).join('\n') + '\n'};
}

const FAKE_GH = `#!/usr/bin/env bash
# Fake gh: record "token<US>arg<US>arg...<RS>" per call, serve canned data.
printf '%s\\x1f' "\${GH_TOKEN-}" "$@" >> "$FAKE_DIR/calls.log"
printf '\\x1e' >> "$FAKE_DIR/calls.log"
for arg in "$@"; do
  case "$arg" in body=@*) cp "\${arg#body=@}" "$FAKE_DIR/comment-body.md" ;; esac
done
[ "$1" = "api" ] || exit 99
case "$2" in
  graphql)
    if [ -n "\${FAKE_FAIL_GRAPHQL-}" ]; then echo "gh: Service Unavailable (HTTP 502)" >&2; exit 1; fi
    echo '{"data":{}}' ;;
  repos/*/pulls/*) cat "$FAKE_DIR/fixtures/pr.json" ;;
  repos/*/commits/*/check-runs*) cat "$FAKE_DIR/fixtures/check-runs.jsonl" ;;
  repos/*/issues/*/comments)
    if [ -n "\${FAKE_FAIL_COMMENT-}" ]; then echo "gh: Resource not accessible by integration (HTTP 403)" >&2; exit 1; fi
    echo '{"id":1}' ;;
  *) echo "fake gh: unexpected call $*" >&2; exit 98 ;;
esac
`;

const ok = name => ({name, app: {slug: 'github-actions'}, status: 'completed', conclusion: 'success'});
const E2E = ['desktop', 'mobile'].flatMap(p => [1, 2, 3, 4, 5].map(s => `E2E tests (${p}, shard ${s})`));
const GREEN = ['Unit tests', 'Visual snapshots (desktop + mobile)', ...E2E].map(ok);
// The gate is open: one required check missing, one E2E shard red.
const OPEN = GREEN
  .filter(run => run.name !== 'Visual snapshots (desktop + mobile)')
  .map(run => run.name === 'E2E tests (mobile, shard 1)' ? {...run, conclusion: 'failure'} : run);
const OPEN_BLOCKERS = ['Visual snapshots (desktop + mobile) is missing', 'E2E tests (mobile, shard 1) concluded failure'];

function runStep({runs = OPEN, pr = {}, failGraphql = false, failComment = false, runHeadSha} = {}) {
  const {env, script} = loadStep();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ready-gate-workflow-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    // Fixtures live apart from RUNNER_TEMP, which the step writes its own check-runs.jsonl into.
    const fixtures = path.join(dir, 'fixtures');
    fs.mkdirSync(fixtures);
    fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, {mode: 0o755});
    fs.writeFileSync(path.join(fixtures, 'pr.json'), JSON.stringify({state: 'open', draft: false, head: {sha: HEAD_SHA}, node_id: NODE_ID, ...pr}));
    fs.writeFileSync(path.join(fixtures, 'check-runs.jsonl'), runs.map(run => JSON.stringify(run)).join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'step.sh'), script);
    const summary = path.join(dir, 'summary.md');
    const res = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', path.join(dir, 'step.sh')], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        HOME: dir,
        ...env,
        ...(runHeadSha ? {RUN_HEAD_SHA: runHeadSha} : {}),
        RUNNER_TEMP: dir,
        GITHUB_STEP_SUMMARY: summary,
        FAKE_DIR: dir,
        ...(failGraphql ? {FAKE_FAIL_GRAPHQL: '1'} : {}),
        ...(failComment ? {FAKE_FAIL_COMMENT: '1'} : {}),
      },
    });
    const read = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
    const calls = read(path.join(dir, 'calls.log')).split('\x1e').filter(Boolean).map(record => {
      const [token, ...args] = record.split('\x1f');
      args.pop(); // trailing separator
      return {token, args, text: args.join(' ')};
    });
    return {
      status: res.status,
      stdout: res.stdout,
      stderr: res.stderr,
      calls,
      summary: read(summary),
      commentBody: read(path.join(dir, 'comment-body.md')),
      graphql: calls.filter(call => call.args[1] === 'graphql'),
      comments: calls.filter(call => /\/issues\/\d+\/comments$/.test(call.args[1] || '')),
      checkRunReads: calls.filter(call => /\/check-runs/.test(call.args[1] || '')),
    };
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

const lines = text => text.split('\n');

test('an open gate returns the PR to draft with the App token, then comments with the workflow token', () => {
  const res = runStep();
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.graphql.length, 1);
  assert.equal(res.graphql[0].token, APP_TOKEN);
  assert.match(res.graphql[0].text, /convertPullRequestToDraft/);
  assert.match(res.graphql[0].text, new RegExp(`id=${NODE_ID}`));
  assert.equal(res.comments.length, 1);
  assert.equal(res.comments[0].token, WORKFLOW_TOKEN);
  assert.ok(res.comments[0].args.includes(`repos/${REPO}/issues/${PR_NUMBER}/comments`));
  assert.ok(res.calls.indexOf(res.graphql[0]) < res.calls.indexOf(res.comments[0]), 'conversion happens before the comment');
  for (const blocker of OPEN_BLOCKERS) assert.ok(res.commentBody.includes(`- ${blocker}`), `comment lists: ${blocker}`);
  assert.ok(res.commentBody.includes(HEAD_SHA));
  assert.ok(res.commentBody.includes('_Generated by [Claude Code](https://claude.ai/code)_'));
  assert.ok(lines(res.stdout).includes(`Returned PR #${PR_NUMBER} to draft.`));
  assert.ok(!lines(res.stdout).some(line => line.startsWith('::warning::')), 'no warning when the comment posts');
});

test('a refused comment after the PR is back in draft does not fail the job and keeps the blockers in the log', () => {
  const res = runStep({failComment: true});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.graphql.length, 1);
  assert.equal(res.comments.length, 1);
  assert.match(res.stderr, /HTTP 403/);
  const warnings = lines(res.stdout).filter(line => line.startsWith('::warning::'));
  assert.equal(warnings.length, 1);
  assert.ok(!OPEN_BLOCKERS.some(blocker => warnings[0].includes(blocker)), 'blocker text stays off the workflow-command line');
  assert.ok(!warnings[0].includes(HEAD_SHA));
  for (const blocker of OPEN_BLOCKERS) assert.ok(res.summary.includes(`- ${blocker}`), `summary lists: ${blocker}`);
  assert.ok(res.summary.includes('returned to draft'));
  assert.ok(lines(res.stdout).includes(`Returned PR #${PR_NUMBER} to draft.`));
});

test('a failed conversion fails the job and posts no comment', () => {
  const res = runStep({failGraphql: true});
  assert.notEqual(res.status, 0);
  assert.equal(res.graphql.length, 1);
  assert.equal(res.comments.length, 0);
  assert.ok(!lines(res.stdout).includes(`Returned PR #${PR_NUMBER} to draft.`));
});

test('a green gate leaves the PR ready and posts nothing', () => {
  const res = runStep({runs: GREEN});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.graphql.length, 0);
  assert.equal(res.comments.length, 0);
  assert.ok(lines(res.stdout).some(line => line.startsWith('::notice::Required checks are green on ')));
  assert.equal(res.summary, '');
});

test('a PR that is already a draft or closed is left alone without reading check runs', () => {
  for (const pr of [{draft: true}, {state: 'closed'}]) {
    const res = runStep({pr});
    assert.equal(res.status, 0, res.stderr);
    assert.ok(lines(res.stdout).includes('PR is closed or already a draft; nothing to do.'));
    assert.equal(res.checkRunReads.length, 0);
    assert.equal(res.graphql.length, 0);
    assert.equal(res.comments.length, 0);
  }
});

test('the guard reads every check-run attempt (filter=all) so a pending re-run is not hidden', () => {
  const res = runStep({runs: GREEN});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.checkRunReads.length, 1);
  assert.match(res.checkRunReads[0].args[1], /[?&]filter=all(&|$)/);
});

const pending = name => ({name, app: {slug: 'github-actions'}, status: 'queued', conclusion: null});

test('a check still queued leaves the ready PR alone after one read, without waiting', () => {
  const runs = GREEN.map(run => run.name === 'E2E tests (desktop, shard 2)' ? pending(run.name) : run);
  const res = runStep({runs});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.checkRunReads.length, 1);
  assert.equal(res.graphql.length, 0);
  assert.equal(res.comments.length, 0);
  assert.ok(lines(res.stdout).includes(`CI has not finished on ${HEAD_SHA}; the guard judges it when that run completes.`));
});

test('a failed check drafts the PR once nothing is pending', () => {
  const failed = GREEN.map(run => run.name === 'Unit tests' ? {...run, conclusion: 'failure'} : run);
  const res = runStep({runs: failed});
  assert.equal(res.graphql.length, 1);
  assert.ok(res.commentBody.includes('- Unit tests concluded failure'));
});

test('a missing check is a blocker when the finished run was for the live head', () => {
  const res = runStep({runs: GREEN.filter(run => run.name !== 'Unit tests')});
  assert.equal(res.graphql.length, 1);
  assert.ok(res.commentBody.includes('- Unit tests is missing'));
});

test('a missing check after an older head\'s run waits for the live head\'s run', () => {
  const res = runStep({runs: GREEN.filter(run => run.name !== 'Unit tests'), runHeadSha: 'older000sha'});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.graphql.length, 0);
  assert.equal(res.comments.length, 0);
  assert.ok(lines(res.stdout).includes(`CI has not finished on ${HEAD_SHA}; the guard judges it when that run completes.`));
});

test('a failed check with another still queued waits for that run, which judges both', () => {
  const runs = GREEN.map(run => run.name === 'Unit tests' ? {...run, conclusion: 'failure'}
    : run.name === 'E2E tests (mobile, shard 3)' ? pending(run.name) : run);
  const res = runStep({runs});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.graphql.length, 0);
  assert.equal(res.comments.length, 0);
  assert.ok(lines(res.stdout).includes(`CI has not finished on ${HEAD_SHA}; the guard judges it when that run completes.`));
});
