#!/usr/bin/env node
// Deterministic, read-only PR status collection. Only changed state needs an agent.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Read-only REST collection. GraphQL (`gh api graphql`) is refused in Claude Code sessions, so every
// read goes through `gh api <path>` and is shaped into the same pull-request object summarize() reads.
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

function api(run, endpoint) {
  return JSON.parse(run('gh', ['api', endpoint], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
}

// Walks every page; throws rather than returning a partial list, because a partial list looks clean.
function listAll(run, endpoint, pick = body => body) {
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const separator = endpoint.includes('?') ? '&' : '?';
    const batch = pick(api(run, `${endpoint}${separator}per_page=${PAGE_SIZE}&page=${page}`));
    items.push(...batch);
    if (batch.length < PAGE_SIZE) return items;
  }
  throw new Error(`${endpoint} exceeds ${MAX_PAGES * PAGE_SIZE} items; status is incomplete.`);
}

const upper = value => (value ? String(value).toUpperCase() : value);
const author = user => ({ login: user?.login || 'ghost', __typename: user?.type === 'Bot' ? 'Bot' : 'User' });

// GitHub leaves `mergeable` null until it has computed it; mergeable_state still says whether the branch merges.
function mergeability(pull) {
  if (pull.mergeable === false || pull.mergeable_state === 'dirty') return 'CONFLICTING';
  if (pull.mergeable === true) return 'MERGEABLE';
  if (pull.mergeable === null && ['clean', 'unstable', 'has_hooks', 'blocked', 'behind'].includes(pull.mergeable_state)) return 'MERGEABLE';
  return 'UNKNOWN';
}

// Approximation of GraphQL reviewDecision: branch protection is not consulted, so treat it as a hint.
function reviewDecisionFrom(reviews) {
  const latest = new Map();
  for (const review of reviews) {
    if (review.author && !['COMMENTED', 'PENDING', 'DISMISSED'].includes(review.state)) latest.set(review.author.login, review.state);
  }
  const states = [...latest.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  if (states.includes('APPROVED')) return 'APPROVED';
  return 'REVIEW_REQUIRED';
}

function collect({ number, repository, run = execFileSync }) {
  const [owner, name, extra] = String(repository).split('/');
  if (!REPOSITORY_PATTERN.test(String(repository)) || extra || !Number.isSafeInteger(number) || number < 1) {
    throw new Error('Use a positive PR number and owner/repository.');
  }
  const base = `repos/${owner}/${name}`;
  const readPull = () => api(run, `${base}/pulls/${number}`);
  const pull = readPull();
  const head = pull.head.sha;

  const checkRuns = listAll(run, `${base}/commits/${head}/check-runs`, body => body.check_runs || []);
  const statuses = listAll(run, `${base}/commits/${head}/statuses`);
  const contexts = [
    ...checkRuns.map(check => ({
      __typename: 'CheckRun', name: check.name, status: upper(check.status), conclusion: upper(check.conclusion),
      detailsUrl: check.html_url, checkSuite: { app: { slug: check.app?.slug || '' } },
    })),
    ...statuses.map(status => ({
      __typename: 'StatusContext', context: status.context, state: upper(status.state),
      targetUrl: status.target_url, creator: { login: status.creator?.login || '' },
    })),
  ];
  // Statuses are listed newest first; keep the latest per context so a re-run replaces the failure.
  const seenStatus = new Set();
  const latestContexts = contexts.filter(context => {
    if (context.__typename !== 'StatusContext') return true;
    if (seenStatus.has(context.context)) return false;
    seenStatus.add(context.context);
    return true;
  });

  const reviews = listAll(run, `${base}/pulls/${number}/reviews`).map(review => ({
    id: String(review.id), updatedAt: review.submitted_at, author: review.user ? author(review.user) : null,
    state: upper(review.state), commit: { oid: review.commit_id }, body: review.body,
  }));
  const comments = listAll(run, `${base}/issues/${number}/comments`).map(comment => ({
    id: String(comment.id), updatedAt: comment.updated_at, author: author(comment.user),
  }));
  const reviewComments = listAll(run, `${base}/pulls/${number}/comments`);
  const commentsById = new Map(reviewComments.map(comment => [comment.id, comment]));
  const threads = api(run, `${base}/pulls/${number}/ccr/review_threads`).map(thread => {
    const ids = thread.comment_ids || [];
    return {
      id: `thread:${ids.join(',')}`, isResolved: Boolean(thread.resolved), isOutdated: Boolean(thread.outdated),
      path: thread.path, line: thread.line,
      comments: { pageInfo: { hasNextPage: false }, nodes: ids.map(id => commentsById.get(id)).filter(Boolean).map(comment => ({
        id: String(comment.id), updatedAt: comment.updated_at, author: author(comment.user),
      })) },
    };
  });

  // Re-read the pull request: if the head moved while collecting, the snapshot mixes two heads.
  if (readPull().head.sha !== head) throw new Error('Head changed during collection; collect again.');

  return { data: { repository: { pullRequest: {
    number: pull.number, url: pull.html_url, state: pull.merged_at ? 'MERGED' : upper(pull.state), isDraft: Boolean(pull.draft),
    headRefOid: head, baseRefOid: pull.base.sha, mergeable: mergeability(pull), reviewDecision: reviewDecisionFrom(reviews),
    commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: latestContexts } } } }] },
    reviews: { pageInfo: { hasPreviousPage: false }, nodes: reviews },
    comments: { pageInfo: { hasPreviousPage: false }, nodes: comments },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes: threads },
  } } } };
}

// The review publisher lists findings on unchanged lines in the review body, under this heading, because
// they have no review thread. Only the count leaves this function: the text is model-written from
// untrusted PR content, so the steward reads the body itself instead of receiving a copy of it.
// Each note is `**path:line** (head|base side, unchanged line)`, a newline, then the marker line
// (`.github/workflows/ci.yml` publishes it; `scripts/test_claude_pr_review.py` locks the format). A note
// is counted by that header-plus-marker pair, so a note that merely quotes the marker in its title or
// text is still one finding.
const BODY_FINDINGS_HEADING = 'Findings on unchanged lines:';
const BODY_FINDING_NOTE = /\((?:head|base) side, unchanged line\)\r?\nCLAUDE_REVIEW_FINDING\r?\n/g;
function bodyFindingCount(body) {
  if (typeof body !== 'string') return 0;
  const start = body.indexOf(BODY_FINDINGS_HEADING);
  return start < 0 ? 0 : (body.slice(start + BODY_FINDINGS_HEADING.length).match(BODY_FINDING_NOTE) || []).length;
}

// The publisher stamps `<!-- CLAUDE_FINAL_REVIEW:<head>:<base> -->` into each review body. A marker naming
// another head means the approval was written for different code, whatever commit GitHub attached it to.
function markedHead(body) {
  const match = typeof body === 'string' && body.match(/<!-- CLAUDE_FINAL_REVIEW:([0-9A-Za-z]+):[0-9A-Za-z]+ -->/);
  return match ? match[1] : null;
}

function summarize(data) {
  if (data.errors?.length) throw new Error('GitHub returned GraphQL errors; status is incomplete.');
  const pr = data.data?.repository?.pullRequest;
  if (!pr) throw new Error('Pull request was not returned by GitHub.');
  const commit = pr.commits?.nodes?.[0]?.commit;
  if (commit?.oid !== pr.headRefOid) throw new Error('Head changed during collection; collect again.');
  const contexts = commit.statusCheckRollup?.contexts;
  if (contexts?.pageInfo?.hasNextPage || pr.reviews?.pageInfo?.hasPreviousPage || pr.comments?.pageInfo?.hasPreviousPage || pr.reviewThreads?.pageInfo?.hasNextPage || pr.reviewThreads?.nodes?.some(thread => thread.comments?.pageInfo?.hasNextPage)) {
    throw new Error('Status exceeds 100 checks, reviews, comments or threads; inspect paginated GitHub data before acting.');
  }
  const checks = (contexts?.nodes || []).map(check => check.__typename === 'CheckRun'
    ? { name: check.name, provider: check.checkSuite?.app?.slug || '', state: check.status === 'COMPLETED' ? check.conclusion : check.status, url: check.detailsUrl || null }
    : { name: check.context, provider: check.creator?.login || '', state: check.state, url: check.targetUrl || null }
  ).sort((a, b) => `${a.name}:${a.provider}`.localeCompare(`${b.name}:${b.provider}`));
  const latest = new Map();
  for (const review of pr.reviews?.nodes || []) {
    if (review.author && review.state !== 'COMMENTED' && review.state !== 'PENDING') {
      const bot = review.author.__typename === 'Bot';
      // Keys are added only when notes exist, so a review without them keeps its shape and fingerprint.
      const bodyFindings = bot ? bodyFindingCount(review.body) : 0;
      latest.set(review.author.login, {
        author: review.author.login, bot,
        state: review.state, currentHead: review.commit?.oid === pr.headRefOid && (!bot || (markedHead(review.body) ?? pr.headRefOid) === pr.headRefOid),
        ...(bodyFindings > 0 && { bodyFindings, reviewId: String(review.id) }),
      });
    }
  }
  const reviews = [...latest.values()].sort((a, b) => a.author.localeCompare(b.author));
  const threads = (pr.reviewThreads?.nodes || []).filter(thread => !thread.isResolved)
    .map(({ id, isOutdated, path: file, line }) => ({ id, outdated: isOutdated, file, line }))
    .sort((a, b) => a.id.localeCompare(b.id));
  // Bodies stay in GitHub (a bot review's note count above is the one exception, and it is a count);
  // identities and edit times are enough to wake the steward for human feedback, including comments
  // that do not change a verdict.
  const humanActivity = (nodes, kind) => (nodes || [])
    .filter(item => item.author?.__typename === 'User')
    .map(item => ({ kind, id: item.id, updatedAt: item.updatedAt, author: item.author.login }));
  const discussion = [
    ...humanActivity(pr.comments?.nodes, 'comment'),
    ...humanActivity(pr.reviews?.nodes, 'review'),
    ...(pr.reviewThreads?.nodes || []).flatMap(thread => humanActivity(thread.comments?.nodes, 'thread-reply')),
  ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
  const pending = checks.filter(check => ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED', 'EXPECTED'].includes(check.state));
  const failed = checks.filter(check => ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(check.state));
  const unknown = checks.filter(check => !['SUCCESS', 'NEUTRAL', 'SKIPPED', ...pending.map(c => c.state), ...failed.map(c => c.state)].includes(check.state));
  const snapshot = {
    number: pr.number, url: pr.url, head: pr.headRefOid, base: pr.baseRefOid,
    state: pr.state, draft: pr.isDraft, mergeable: pr.mergeable, reviewDecision: pr.reviewDecision,
    checks, reviews, threads, discussion,
    preview: checks.find(check => check.name === 'deploy/netlify' && check.state === 'SUCCESS')?.url || null,
  };
  const fingerprint = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  return { snapshot, fingerprint, counts: { checks: checks.length, pending: pending.length, failed: failed.length, unknown: unknown.length, unresolvedThreads: threads.length },
    needsAttention: pr.state === 'OPEN' && (failed.length > 0 || unknown.length > 0 || threads.length > 0 || pr.mergeable === 'CONFLICTING' || pr.reviewDecision === 'CHANGES_REQUESTED'),
    checksSettled: checks.length > 0 && !pending.length && !unknown.length,
  };
}

function changedStatus(data, previous) {
  const result = summarize(data);
  const changed = result.fingerprint !== previous?.fingerprint;
  const feedbackChanged = result.snapshot.discussion.length > 0 &&
    JSON.stringify(result.snapshot.discussion) !== JSON.stringify(previous?.snapshot?.discussion || []);
  return { changed, notify: changed && (result.needsAttention || result.checksSettled || feedbackChanged || result.snapshot.state !== 'OPEN'), ...result };
}

// `gh repo view` uses GraphQL, so take owner/repository from the checkout's origin remote instead.
function repositoryFromOrigin() {
  const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const match = remote.replace(/\.git$/, '').match(/([^/:]+\/[^/:]+)$/);
  if (!match || !REPOSITORY_PATTERN.test(match[1])) throw new Error('Cannot infer owner/repository from the origin remote; pass --repo owner/repo.');
  return match[1];
}

function main(args) {
  const number = Number(args.shift());
  let repository;
  let stateFile;
  while (args.length) {
    const option = args.shift();
    if (option === '--repo') repository = args.shift();
    else if (option === '--state') stateFile = args.shift();
    else throw new Error('Usage: node scripts/pr-status.js <PR> [--repo owner/repo] [--state /tmp/pr-state.json]');
    if (!repository && option === '--repo' || !stateFile && option === '--state') throw new Error(`Missing value for ${option}`);
  }
  if (!repository) repository = repositoryFromOrigin();
  let previous;
  if (stateFile && fs.existsSync(stateFile)) previous = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const result = changedStatus(collect({ number, repository }), previous);
  if (stateFile) {
    fs.mkdirSync(path.dirname(path.resolve(stateFile)), { recursive: true });
    const temporary = `${stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ fingerprint: result.fingerprint, head: result.snapshot.head, snapshot: { discussion: result.snapshot.discussion } }), { mode: 0o600 });
    fs.renameSync(temporary, stateFile);
  }
  // A no-op emits no repeated checks, logs or conversation context.
  console.log(JSON.stringify(result.changed ? result : { changed: false, notify: false, head: result.snapshot.head }));
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`PR status unavailable: ${error.message}`); process.exitCode = 1; }
}
module.exports = { collect, summarize, changedStatus };
