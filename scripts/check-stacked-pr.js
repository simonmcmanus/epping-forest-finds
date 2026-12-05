#!/usr/bin/env node
// Stacked-PR guard. A PR whose head contains another open PR's head commit is stacked on it
// (docs/agents/testing.md, "Never stack a PR on an unmerged branch").
// Usage: check-stacked-pr.js --number N --head SHA --base SHA --prs open-prs.json
// where open-prs.json is `gh pr list --state open --json number,headRefOid`.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');

// Returns the numbers of other open PRs whose head is an ancestor of this PR's head.
// isAncestor(ancestor, descendant) is injected so the rule is testable without git.
function findStackedOn({ number, headSha, baseSha, otherOpenHeads, isAncestor }) {
  return otherOpenHeads
    .filter(pr => pr.number !== number && pr.headSha !== baseSha)
    .filter(pr => isAncestor(pr.headSha, headSha))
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
  if (!number || !head || !base || !prs) throw new Error('Usage: --number N --head SHA --base SHA --prs FILE');
  const otherOpenHeads = JSON.parse(fs.readFileSync(prs, 'utf8'))
    .map(pr => ({ number: pr.number, headSha: pr.headRefOid }));
  const stacked = findStackedOn({
    number: Number(number), headSha: head, baseSha: base, otherOpenHeads, isAncestor: gitIsAncestor,
  });
  for (const n of stacked) console.log(`This PR is stacked on open PR #${n}: its head commit is in this branch's history.`);
  if (stacked.length) {
    console.log('Rebase onto origin/main so the PR carries only its own commits.');
    process.exitCode = 1;
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`Stacked-PR check unavailable: ${error.message}`); process.exitCode = 2; }
}
module.exports = { findStackedOn };
