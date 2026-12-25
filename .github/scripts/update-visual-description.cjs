// Executed only from the trusted workflow checkout.
const { isDesignSystem } = require('./render-visual-section.cjs');
const DIFFS = ['<!-- visual-diffs:start -->', '<!-- visual-diffs:end -->'];
const FAILURES = ['<!-- visual-failures:start -->', '<!-- visual-failures:end -->'];

const replaceSection = (body, [start, end], section) => {
  const marker = new RegExp(`${start}[\\s\\S]*?${end}`);
  const block = `${start}\n${section}\n${end}`;
  if (marker.test(body)) return body.replace(marker, () => block);
  if (!section) return body;
  return `${body.trim()}\n\n${block}\n`;
};

// Re-reads the PR, builds the "Visual changes" table for its current head, then writes
// `transform(body, visualSection, pr)` with the concurrent-edit retry loop. Returns false when
// the PR is closed or its head is not `expectedSha`.
async function writeVisualSections({ github, context, prNumber, expectedSha, log, transform }) {
  const request = { owner: context.repo.owner, repo: context.repo.repo, pull_number: prNumber };
  const { data: pr } = await github.rest.pulls.get(request);
  const current = (value) => value.state === 'open' && value.head.sha === expectedSha;
  const skip = () => { log('Skipping visual description update: PR is closed or its head changed.'); return false; };
  if (!current(pr)) return skip();
  const rawUrl = (repository, sha, file) =>
    `https://raw.githubusercontent.com/${repository}/${sha}/${file}`;
  const prefix = 'test/e2e/__screenshots__/';
  const files = await github.paginate(github.rest.pulls.listFiles, { ...request, per_page: 100 });
  const snapshots = files.filter((file) =>
    file.filename.startsWith(prefix) && file.filename.endsWith('.png')
      && !isDesignSystem(file.filename.slice(prefix.length)));
  const headRepository = pr.head.repo.full_name;

  const visualSection = snapshots.length
    ? [
        '### Visual changes',
        '',
        '| Snapshot | Before | After |',
        '| --- | --- | --- |',
        ...snapshots.map((file) => {
          const name = file.filename.slice(prefix.length, -'.png'.length);
          const before = file.status === 'added'
            ? '_new_'
            : `![before](${rawUrl(pr.base.repo.full_name, pr.base.sha, file.filename)})`;
          const after = file.status === 'removed'
            ? '_removed_'
            : `![after](${rawUrl(headRepository, pr.head.sha, file.filename)})`;
          return `| \`${name}\` | ${before} | ${after} |`;
        }),
      ].join('\n')
    : '';

  const apply = (body) => transform(replaceSection(body, DIFFS, visualSection), pr);
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Netlify or a person may have edited the body during file pagination. Always
    // reapply the visual sections to the newest body instead of discarding evidence.
    const { data: latest } = await github.rest.pulls.get(request);
    if (!current(latest)) return skip();
    const next = apply(latest.body || '');
    if (next === (latest.body || '')) return true;
    await github.rest.pulls.update({ ...request, body: next });
    const { data: verified } = await github.rest.pulls.get(request);
    if (!current(verified)) return skip();
    if (apply(verified.body || '') === (verified.body || '')) return true;
    log(`Visual sections were replaced by a concurrent body edit; attempt ${attempt} of 3.`);
  }
  throw new Error('Could not retain visual sections after three concurrent PR body edits.');
}

async function updateDescription({ github, context, prNumber, expectedSha, section, log = console.info }) {
  return writeVisualSections({
    github, context, prNumber, expectedSha, log,
    transform: (body) => replaceSection(body, FAILURES, section),
  });
}

// Runs on every push. Screenshots from an earlier commit must not stay in the description, so the
// "Visual changes" table is rebuilt for the new head and a "Visual review" block stamped with another
// commit becomes a pending notice. A block stamped with the head sha is fresh evidence and is kept,
// so this can never wipe what the publisher wrote if the two race. Absent blocks are not added.
async function resetStale({ github, context, prNumber, expectedSha, log = console.info }) {
  const pending = [
    '### Visual review',
    '',
    `_Pending: no visual run has finished on commit \`${expectedSha}\` yet. Screenshots from earlier commits were removed; this section refills when CI finishes on this commit (draft pushes run no CI until the PR is marked ready)._`,
  ].join('\n');
  const marker = new RegExp(`${FAILURES[0]}\\n?([\\s\\S]*?)\\n?${FAILURES[1]}`);
  return writeVisualSections({
    github, context, prNumber, expectedSha, log,
    transform: (body, pr) => {
      const existing = body.match(marker);
      if (!existing) return body;
      // Fresh evidence says "Tested commit: `sha`"; a pending notice says "on commit `sha` yet".
      const stamp = existing[1].match(/Tested commit:\s*`([^`]+)`/) || existing[1].match(/_Pending: no visual run has finished on commit `([^`]+)`/);
      // A block with no parseable stamp cannot be attributed to an older commit, so it is left alone.
      if (!stamp) return body;
      const head = pr.head.sha;
      if (head === stamp[1] || (stamp[1].length >= 7 && head.startsWith(stamp[1]))) return body;
      return replaceSection(body, FAILURES, pending);
    },
  });
}
module.exports = { updateDescription, resetStale };
