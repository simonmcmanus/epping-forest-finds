const { test } = require('node:test');
const assert = require('node:assert/strict');
const { collect, summarize, changedStatus } = require('../scripts/pr-status');

function response() {
  return { data: { repository: { pullRequest: {
    number: 1, url: 'https://github.com/example/repo/pull/1', state: 'OPEN', isDraft: false,
    headRefOid: 'head', baseRefOid: 'base', mergeable: 'MERGEABLE', reviewDecision: 'REVIEW_REQUIRED',
    commits: { nodes: [{ commit: { oid: 'head', statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [
      { __typename: 'CheckRun', name: 'Unit tests', status: 'COMPLETED', conclusion: 'SUCCESS', checkSuite: { app: { slug: 'actions' } } },
    ] } } } }] },
    reviews: { pageInfo: { hasPreviousPage: false }, nodes: [] },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] },
  } } } };
}
const pr = value => value.data.repository.pullRequest;

test('unchanged settled checks produce no new notification', () => {
  const data = response();
  const first = changedStatus(data);
  assert.equal(first.notify, true);
  assert.equal(first.snapshot.reviewDecision, 'REVIEW_REQUIRED');
  const second = changedStatus(data, first);
  assert.equal(second.changed, false);
  assert.equal(second.notify, false);
});
test('a completed failure wakes the steward but a new pending head waits', () => {
  const data = response();
  const check = pr(data).commits.nodes[0].commit.statusCheckRollup.contexts.nodes[0];
  check.status = 'IN_PROGRESS'; check.conclusion = null;
  const pending = changedStatus(data);
  assert.equal(pending.notify, false);
  assert.equal(pending.counts.pending, 1);
  check.status = 'COMPLETED'; check.conclusion = 'FAILURE';
  const failed = changedStatus(data, pending);
  assert.equal(failed.notify, true);
  assert.equal(failed.counts.failed, 1);
});
test('one failed required check wakes the steward while sibling checks are still running', () => {
  const data = response();
  const nodes = pr(data).commits.nodes[0].commit.statusCheckRollup.contexts.nodes;
  nodes.push({ __typename: 'CheckRun', name: 'E2E tests', status: 'IN_PROGRESS', conclusion: null, checkSuite: { app: { slug: 'actions' } } });
  const before = changedStatus(data);
  assert.equal(before.notify, false, 'pending checks alone stay quiet');
  nodes[0].status = 'COMPLETED'; nodes[0].conclusion = 'FAILURE';
  const early = changedStatus(data, before);
  assert.equal(early.counts.failed, 1);
  assert.equal(early.counts.pending, 1);
  assert.equal(early.notify, true, 'a red check must not wait for the rest of the rollup');
});
test('outdated unresolved findings remain visible and new threads change state', () => {
  const data = response();
  const before = changedStatus(data);
  pr(data).reviewThreads.nodes.push({ id: 'thread1', isResolved: false, isOutdated: true, path: 'js/app.js', line: 4 });
  const after = changedStatus(data, before);
  assert.equal(after.notify, true);
  assert.equal(after.snapshot.threads[0].outdated, true);
});
test('partial or inconsistent GitHub responses never establish a clean status', () => {
  const data = response();
  pr(data).reviewThreads.pageInfo.hasNextPage = true;
  assert.throws(() => summarize(data), /exceeds 100/);
  pr(data).reviewThreads.pageInfo.hasNextPage = false;
  pr(data).headRefOid = 'new-head';
  assert.throws(() => summarize(data), /Head changed/);
  assert.throws(() => summarize({ errors: [{ message: 'permission denied' }] }), /incomplete/);
});
test('bot approval is distinguished from a human and stale approval', () => {
  const data = response();
  pr(data).reviews.nodes.push(
    { author: { login: 'reviewer', __typename: 'User' }, state: 'APPROVED', commit: { oid: 'old' } },
    { author: { login: 'actions[bot]', __typename: 'Bot' }, state: 'APPROVED', commit: { oid: 'head' } },
  );
  assert.deepEqual(summarize(data).snapshot.reviews.map(({ bot, currentHead }) => [bot, currentHead]), [[true, true], [false, false]]);
});
test('legacy preview URLs and check-list ordering are stable', () => {
  const data = response();
  const nodes = pr(data).commits.nodes[0].commit.statusCheckRollup.contexts.nodes;
  nodes.push({ __typename: 'StatusContext', context: 'deploy/netlify', state: 'SUCCESS', targetUrl: 'https://preview.example/', creator: { login: 'netlify' } });
  const before = summarize(data);
  nodes.reverse();
  assert.equal(summarize(data).fingerprint, before.fingerprint);
  assert.equal(before.snapshot.preview, 'https://preview.example/');
});
// A fake GitHub REST API: routes each `gh api <path>` call to a canned body and records every call.
function fakeGitHub({ headAfterFirstRead, pull: pullOverrides = {}, reviews } = {}) {
  const calls = [];
  let pullReads = 0;
  const pull = {
    number: 5, html_url: 'https://github.com/example/repo/pull/5', state: 'open', draft: false,
    head: { sha: 'head1' }, base: { sha: 'base1' }, mergeable: false, mergeable_state: 'dirty', ...pullOverrides,
  };
  const routes = [
    [/^repos\/example\/repo\/pulls\/5$/, () => {
      pullReads += 1;
      const head = headAfterFirstRead && pullReads > 1 ? headAfterFirstRead : 'head1';
      return { ...pull, head: { sha: head } };
    }],
    [/^repos\/example\/repo\/commits\/head1\/check-runs$/, () => ({ check_runs: [
      { name: 'E2E tests (desktop, shard 1)', status: 'completed', conclusion: 'failure', app: { slug: 'github-actions' }, html_url: 'https://ci.example/1' },
      { name: 'Unit tests', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' }, html_url: 'https://ci.example/2' },
    ] })],
    [/^repos\/example\/repo\/commits\/head1\/statuses$/, () => [
      { context: 'deploy/netlify', state: 'success', target_url: 'https://preview.example/', creator: { login: 'netlify[bot]' } },
    ]],
    [/^repos\/example\/repo\/pulls\/5\/reviews$/, () => reviews || [
      { id: 1, user: { login: 'github-actions[bot]', type: 'Bot' }, state: 'CHANGES_REQUESTED', commit_id: 'head1', submitted_at: '2026-11-07T07:00:00Z' },
    ]],
    [/^repos\/example\/repo\/issues\/5\/comments$/, () => [
      { id: 9, user: { login: 'simonmcmanus', type: 'User' }, updated_at: '2026-11-07T08:00:00Z' },
    ]],
    [/^repos\/example\/repo\/pulls\/5\/comments$/, () => [
      { id: 77, user: { login: 'simonmcmanus', type: 'User' }, updated_at: '2026-11-07T08:30:00Z' },
    ]],
    [/^repos\/example\/repo\/pulls\/5\/ccr\/review_threads$/, () => [
      { resolved: false, outdated: false, path: 'js/app.js', line: 4, comment_ids: [77] },
    ]],
  ];
  const run = (command, args) => {
    assert.equal(command, 'gh');
    assert.equal(args[0], 'api');
    const [path, query = ''] = args[1].split('?');
    calls.push({ args, path, query });
    const route = routes.find(([pattern]) => pattern.test(path));
    if (!route) throw new Error(`unexpected GitHub call ${path}`);
    return JSON.stringify(route[1]());
  };
  return { run, calls };
}

test('collector only issues read requests and builds a full status from REST data', () => {
  const { run, calls } = fakeGitHub();
  const status = changedStatus(collect({ number: 5, repository: 'example/repo', run }));
  for (const call of calls) {
    assert.ok(!call.args.some(arg => /^(-X|--method|-f|-F|--field|--raw-field)$/.test(arg)), `write flag in ${call.path}`);
    assert.ok(!call.path.includes('graphql'), 'GraphQL must not be used');
  }
  assert.equal(status.notify, true);
  assert.equal(status.needsAttention, true);
  assert.equal(status.counts.failed, 1);
  assert.equal(status.counts.unresolvedThreads, 1);
  assert.equal(status.snapshot.mergeable, 'CONFLICTING');
  assert.equal(status.snapshot.reviewDecision, 'CHANGES_REQUESTED');
  assert.equal(status.snapshot.preview, 'https://preview.example/');
  assert.deepEqual(status.snapshot.reviews, [{ author: 'github-actions[bot]', bot: true, state: 'CHANGES_REQUESTED', currentHead: true }]);
  assert.ok(status.snapshot.discussion.some(item => item.kind === 'comment' && item.author === 'simonmcmanus'));
  assert.ok(status.snapshot.discussion.some(item => item.kind === 'thread-reply' && item.id === '77'));
});

test('a pull request GitHub has not finished computing is merged-clean when its state says so', () => {
  const { run } = fakeGitHub({ pull: { mergeable: null, mergeable_state: 'clean' } });
  assert.equal(collect({ number: 5, repository: 'example/repo', run }).data.repository.pullRequest.mergeable, 'MERGEABLE');
});

test('a head that moves during collection is never reported as a settled status', () => {
  const { run } = fakeGitHub({ headAfterFirstRead: 'head2' });
  assert.throws(() => collect({ number: 5, repository: 'example/repo', run }), /Head changed/);
});

test('collector validates positional inputs before calling GitHub', () => {
  const { run, calls } = fakeGitHub();
  assert.throws(() => collect({ number: 0, repository: 'example/repo', run }), /positive/);
  assert.throws(() => collect({ number: 5, repository: 'example', run }), /owner\/repository/);
  assert.equal(calls.length, 0);
});

test('a new human request wakes the steward while checks are still pending', () => {
  const data = response();
  pr(data).commits.nodes[0].commit.statusCheckRollup.contexts.nodes[0].status = 'IN_PROGRESS';
  pr(data).comments = { pageInfo: { hasPreviousPage: false }, nodes: [] };
  const before = changedStatus(data);
  pr(data).comments.nodes.push({ id: 'comment1', updatedAt: '2026-11-07T08:00:00Z', author: { login: 'human', __typename: 'User' } });
  const after = changedStatus(data, before);
  assert.equal(after.changed, true);
  assert.equal(after.notify, true);
  assert.equal(changedStatus(data, after).notify, false);
});

test('thread replies, edits and COMMENTED reviews remain observable without changed verdicts', () => {
  const data = response();
  const activity = { id: 'reply1', updatedAt: '2026-11-07T08:00:00Z', author: { login: 'human', __typename: 'User' } };
  pr(data).reviewThreads.nodes.push({ id: 'thread1', isResolved: false, isOutdated: false, path: 'js/app.js', line: 4, comments: { nodes: [] } });
  const before = changedStatus(data);
  pr(data).reviewThreads.nodes[0].comments.nodes.push(activity);
  const replied = changedStatus(data, before);
  assert.equal(replied.notify, true);
  activity.updatedAt = '2026-11-07T08:01:00Z';
  const edited = changedStatus(data, replied);
  assert.equal(edited.changed, true);
  pr(data).reviews.nodes.push({ ...activity, id: 'review1', state: 'COMMENTED', commit: { oid: 'head' } });
  const reviewed = changedStatus(data, edited);
  assert.equal(reviewed.notify, true);
});

// The review publisher puts findings on unchanged lines in the review body, which has no thread.
const notes = [
  '**js/app.js:12** (head side, unchanged line)\nCLAUDE_REVIEW_FINDING\n[P1] Leaky listener title\n\nSecret snippet text one.',
  '**css/app.css:7** (base side, unchanged line)\nCLAUDE_REVIEW_FINDING\n[P2] Spacing title\n\nSecret snippet text two.',
];
const reviewBody = (...found) => '<!-- CLAUDE_FINAL_REVIEW:head:base -->\nStandards: 1 (P1)\nSpec: 1 (P2)\n' +
  'Findings are listed below under Findings on unchanged lines.' +
  (found.length ? `\n\nFindings on unchanged lines:\n\n${found.join('\n\n')}` : '');
const botReview = (state, body, extra = {}) => ({
  id: 'review7', author: { login: 'github-actions[bot]', __typename: 'Bot' }, state, commit: { oid: 'head' }, body, ...extra,
});
const reviewOf = (data, login = 'github-actions[bot]') => summarize(data).snapshot.reviews.find(review => review.author === login);

test('a bot review carrying findings in its body reports how many, with its review id and no text', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', reviewBody(...notes)));
  const result = summarize(data);
  assert.equal(reviewOf(data).bodyFindings, 2);
  assert.equal(reviewOf(data).reviewId, 'review7');
  assert.equal(reviewOf(data).state, 'CHANGES_REQUESTED');
  const printed = JSON.stringify(result);
  for (const leaked of ['Leaky listener', 'Spacing title', 'Secret snippet', 'js/app.js:12', 'css/app.css', 'unchanged line', 'CLAUDE_REVIEW_FINDING']) {
    assert.ok(!printed.includes(leaked), `${leaked} must not enter the status output`);
  }
});
test('a body-only request for changes still marks the PR as needing attention', () => {
  const data = response();
  pr(data).reviewDecision = 'CHANGES_REQUESTED';
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', reviewBody(...notes)));
  assert.equal(summarize(data).needsAttention, true);
});
test('a bot review that points only at inline comments reports no body findings', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', '<!-- CLAUDE_FINAL_REVIEW:head:base -->\nStandards: 1 (P1)\nSpec: 0\nSee inline comments for details.'));
  const review = reviewOf(data);
  assert.deepEqual(review, { author: 'github-actions[bot]', bot: true, state: 'CHANGES_REQUESTED', currentHead: true });
  assert.ok(!('bodyFindings' in review) && !('reviewId' in review));
});
test('a clean bot approval whose body is only the marker reports no body findings', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('APPROVED', '<!-- CLAUDE_FINAL_REVIEW:head:base -->'));
  assert.deepEqual(reviewOf(data), { author: 'github-actions[bot]', bot: true, state: 'APPROVED', currentHead: true });
});
test('a human review whose text imitates the findings section is ignored', () => {
  const data = response();
  pr(data).reviews.nodes.push({ ...botReview('CHANGES_REQUESTED', reviewBody(...notes)), author: { login: 'reviewer', __typename: 'User' } });
  const review = reviewOf(data, 'reviewer');
  assert.equal(review.bot, false);
  assert.ok(!('bodyFindings' in review) && !('reviewId' in review));
});
test('a finding marker that appears before the unchanged-lines heading is not counted', () => {
  const data = response();
  const body = `<!-- CLAUDE_FINAL_REVIEW:head:base -->\nCLAUDE_REVIEW_FINDING quoted in the index\nStandards: 0\n${notes[0]}`;
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', body));
  assert.ok(!('bodyFindings' in reviewOf(data)));
  pr(data).reviews.nodes[0].body = `${body}\n\nFindings on unchanged lines:\n\n${notes[1]}`;
  assert.equal(reviewOf(data).bodyFindings, 1, 'only the note after the heading counts');
});
// Notes whose model-written title and text quote the marker (plausible: this repo's workflow, script and
// tests all contain it) are still one finding each.
const quotingNotes = [
  '**scripts/pr-status.js:117** (head side, unchanged line)\nCLAUDE_REVIEW_FINDING\n[P2] Counts CLAUDE_REVIEW_FINDING twice\n\nThe heading is followed by CLAUDE_REVIEW_FINDING in prose.',
  '**.github/workflows/ci.yml:327** (base side, unchanged line)\nCLAUDE_REVIEW_FINDING\n[P3] Marker line quoted\n\nThe publisher writes:\nCLAUDE_REVIEW_FINDING\n[P1] a quoted title',
];
test('a finding whose title or text quotes the marker is still counted once', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', reviewBody(...quotingNotes)));
  assert.equal(reviewOf(data).bodyFindings, 2);
  assert.equal(reviewOf(data).reviewId, 'review7');
});
test('findings are counted the same when GitHub returns the review body with CRLF line endings', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', reviewBody(...quotingNotes).replace(/\n/g, '\r\n')));
  assert.equal(reviewOf(data).bodyFindings, 2);
});
test('a bare marker line under the heading with no note header reports no body findings', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', `${reviewBody()}\n\nFindings on unchanged lines:\n\nCLAUDE_REVIEW_FINDING\n[P2] Stray marker\n\nNo note header precedes it.`));
  const review = reviewOf(data);
  assert.deepEqual(review, { author: 'github-actions[bot]', bot: true, state: 'CHANGES_REQUESTED', currentHead: true });
  assert.ok(!('bodyFindings' in review) && !('reviewId' in review));
});
test('a missing, null or non-string review body reports no body findings', () => {
  for (const body of [undefined, null, 42, { text: reviewBody(...notes) }, ['Findings on unchanged lines:\nCLAUDE_REVIEW_FINDING']]) {
    const data = response();
    pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', body));
    assert.ok(!('bodyFindings' in reviewOf(data)), `body ${JSON.stringify(body)}`);
  }
});
test('a body finding count change wakes the steward on the same head', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('CHANGES_REQUESTED', reviewBody(notes[0])));
  const one = changedStatus(data);
  assert.equal(changedStatus(data, one).changed, false);
  pr(data).reviews.nodes[0].body = reviewBody(...notes);
  const two = changedStatus(data, one);
  assert.equal(two.changed, true);
  assert.notEqual(two.fingerprint, one.fingerprint);
  assert.equal(two.snapshot.reviews[0].bodyFindings, 2);
});
test('a review without body notes keeps its fingerprint when the body text changes', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('APPROVED', '<!-- CLAUDE_FINAL_REVIEW:head:base -->'));
  const before = changedStatus(data);
  pr(data).reviews.nodes[0].body = '<!-- CLAUDE_FINAL_REVIEW:head:base -->\nedited';
  assert.equal(changedStatus(data, before).changed, false);
});
test('collector surfaces findings carried in a REST review body without copying their text', () => {
  const { run, calls } = fakeGitHub({ reviews: [
    { id: 41, user: { login: 'github-actions[bot]', type: 'Bot' }, state: 'CHANGES_REQUESTED', commit_id: 'head1', submitted_at: '2026-11-07T07:00:00Z', body: reviewBody(...notes).replace(':head:', ':head1:') },
  ] });
  const status = changedStatus(collect({ number: 5, repository: 'example/repo', run }));
  for (const call of calls) assert.ok(!call.args.some(arg => /^(-X|--method|-f|-F|--field|--raw-field)$/.test(arg)), `write flag in ${call.path}`);
  assert.deepEqual(status.snapshot.reviews, [{ author: 'github-actions[bot]', bot: true, state: 'CHANGES_REQUESTED', currentHead: true, bodyFindings: 2, reviewId: '41' }]);
  assert.equal(status.needsAttention, true);
  const printed = JSON.stringify(status);
  for (const leaked of ['Leaky listener', 'Spacing title', 'Secret snippet', 'CLAUDE_REVIEW_FINDING']) {
    assert.ok(!printed.includes(leaked), `${leaked} must not enter the status output`);
  }
});

test('bot conversation chatter does not change the status fingerprint', () => {
  const data = response();
  const before = changedStatus(data);
  pr(data).comments = { nodes: [{ id: 'bot1', updatedAt: '2026-11-07T08:00:00Z', author: { login: 'actions[bot]', __typename: 'Bot' } }] };
  assert.equal(changedStatus(data, before).changed, false);
});

test('a bot approval whose final-review marker names an older head is not current, even if its commit is the head', () => {
  const data = response();
  pr(data).reviews.nodes.push(botReview('APPROVED', '<!-- CLAUDE_FINAL_REVIEW:oldsha:base -->'));
  assert.equal(reviewOf(data).currentHead, false);
});
