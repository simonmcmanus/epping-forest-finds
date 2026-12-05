#!/usr/bin/env node
// Stacked-PR guard. A PR whose head contains another open PR's head commit is stacked on it
// (docs/agents/testing.md, "Never stack a PR on an unmerged branch").
// Usage: check-stacked-pr.js --number N --head SHA --base SHA --prs open-prs.json
// where open-prs.json is `gh pr list --state open --json number,headRefOid`.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');

// Returns the numbers of other open PRs whose head is an ancestor of this PR's head (or equal to it,
// a duplicate PR), ignoring heads already in the base branch.
// isAncestor(ancestor, descendant) is injected so the rule is testable without git.
function findStackedOn({ number, headSha, baseSha, otherOpenHeads, isAncestor }) {
  return otherOpenHeads
    .filter(pr => pr.number !== number && pr.headSha !== baseSha)
    .filter(pr => pr.headSha === headSha || !isAncestor(pr.headSha, baseSha))
    .filter(pr => pr.headSha === headSha || isAncestor(pr.headSha, headSha))
    .map(pr => pr.number);
}

// Exit 0 means ancestor. Any other status (including a head commit that was not fetched) is "no".
function gitIsAncestor(ancestor, descendant) {
  return spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { stdio: 'ignore' }).status === 0;
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  const { number, head, base, prs } = args;
  const fetchFailed = (args['fetch-failed'] || '').split(/\s+/).filter(Boolean);
  if (!number || !head || !base || !prs) throw new Error('Usage: --number N --head SHA --base SHA --prs FILE');
  const otherOpenHeads = JSON.parse(fs.readFileSync(prs, 'utf8'))
    .map(pr => ({ number: pr.number, headSha: pr.headRefOid }));
  const stacked = findStackedOn({
    number: Number(number), headSha: head, baseSha: base, otherOpenHeads, isAncestor: gitIsAncestor,
  });
  const headOf = new Map(otherOpenHeads.map(pr => [pr.number, pr.headSha]));
  for (const n of stacked) {
    console.log(headOf.get(n) === head
      ? `Open PR #${n} shares this PR's head commit (a duplicate PR): close one of them.`
      : `This PR is stacked on open PR #${n}: its head commit is in this branch's history.`);
  }
  if (stacked.length) {
    console.log('Rebase onto origin/main so the PR carries only its own commits.');
    process.exitCode = 1;
  } else if (fetchFailed.length) {
    // Fail closed: heads we could not fetch cannot be checked, so a pass would be unearned.
    console.error(`Stacked-PR check unavailable: could not fetch the head of ${fetchFailed.map(n => `#${n.replace(/^#/, '')}`).join(', ')}.`);
    process.exitCode = 2;
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`Stacked-PR check unavailable: ${error.message}`); process.exitCode = 2; }
}
module.exports = { findStackedOn };
