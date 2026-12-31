# Pull Request Review and Merge Gate

Review happens locally, before a PR is marked ready. There is no PR-level AI reviewer and no
workflow merges a PR. The owner merges by hand.

## Flow

1. **Local review, mandatory on every head.** The lead freezes the aggregate head and runs the
   `reviewer` agent on the whole diff (`.claude/agents/reviewer.md`, "Coverage every head must have").
   Its receipt (head SHA, base SHA, changed files reviewed out of the changed-file count, `complete`,
   open findings) goes in the sticky ready-gate comment. Risk-selected specialists run on top of it. See
   `docs/agents/review-contract.md`, "Mandatory local review".
2. **Local CI validation before every push.** The lead runs the checks CI would run (unit, E2E and
   `snapshot:` specs for the changed journeys) locally, then pushes. Draft pushes run no CI.
3. **Mark ready.** Once local review and local validation are complete, the PR is marked ready.
4. **CI on the ready head.** `.github/workflows/ci.yml` triggers on `ready_for_review` and on every
   push to a ready PR. Its unit, E2E and visual-snapshot jobs skip while the PR is a draft.
5. **Ready gate.** `.github/workflows/ready-gate.yml` runs each time a CI run on a ready
   same-repository PR completes (`workflow_run`; skipped draft runs and cancelled, superseded runs
   start no job). It reads the live head's check runs once and evaluates them with
   `scripts/ready-gate.js`. A required check still queued or running means CI has not finished, so it
   leaves the PR alone; that run's completion starts the guard again. A failed required check, or one
   missing after CI finished on the live head, leaves the PR ready and names the blockers in a PR comment. It
   never waits inside the job, so it holds no runner slot while CI runs.
6. **Merge.** The owner reviews the preview and the green gate, then merges by hand. No workflow
   merges or arms auto-merge. The `verified` label has no workflow effect and may be used as the
   owner's personal sign-off.

## Required checks on a ready PR

`scripts/ready-gate.js` requires these checks on the head:

- `Unit tests`
- `Visual snapshots (desktop + mobile)`
- the `E2E tests (<project>, shard <n> of <total>)` checks, named from the `ci.yml` e2e job and its matrix
  (currently 3 desktop and 11 mobile shards)

The guard reads every check run on the head with `filter=all`. The commit's check runs already span every
workflow run (check suite) on the head, including the skipped draft run; `filter=all` also keeps re-run
attempts of a job within one suite, which `filter=latest` would collapse. Only runs from the
`github-actions` app count for the required jobs, so a same-named run from another app neither satisfies
nor blocks a check.

A check is green when its newest completed run is `success`, even if the `ready_for_review` CI run started
a newer attempt that is still pending, so a head already green in an earlier run is not reported while that
rerun queues. A newer completed failure or cancellation still blocks, and a pending check with no earlier
completed success waits as before. A check whose newest completed run is not `success`, or one still
missing or pending with no earlier success after the wait, is a blocker. Checks not in this list (for
example a Netlify deploy preview) do not block.

Trade-off: when the head already has a completed green run of a required job, the guard does not wait for
a newer run of that job started by the ready event. If that newer run later fails, the red check is
visible on the PR, and that run's completion starts the guard again, which reports it; the PR stays ready.

## Removed

The CI Claude reviewer is removed: its `claude-review-model` and `claude-review` jobs, the
`Inspect final PR head` and `Claude PR review` checks, its `CLAUDE_FINAL_REVIEW` approval marker, and
its publisher test. `.github/workflows/auto-merge.yml` is removed, so nothing arms or merges
automatically. The local `reviewer` replaces the reviewer's coverage (see the agent definition).

## Repository settings

- Keep the required status checks listed above on `main`.
- Do not require an approving review. No agent approves, so a required approval blocks the manual merge.
- Auto-merge may stay off.

## Specialist record on the PR

The PR template has a **Specialist review** table. For each specialist the lead records status (run,
not selected with a reason, or not run), the head SHA it reviewed, and its verdict or comment link. A
push that changes the head makes earlier rows stale: rerun the affected specialists, then update the SHA.

The lead chooses the standalone `design-system-reviewer` for shared token/component reuse, changes
touching shared UI, catalogue parity, shared variants or icon/asset contracts. The visual
`design-reviewer` remains a separate lens for hierarchy, appearance and brand presentation. Select
each only for its applicable concrete risk; the mandatory general review is unchanged. The new
specialist can also be requested on a ready PR with `@claude review design-system-reviewer`.

`.github/workflows/claude-specialist.yml` runs one read-only specialist on demand. A repository writer
(OWNER, MEMBER or COLLABORATOR) comments `@claude review <specialist-name>` on an open, non-draft PR.
The name must be one of the read-only reviewers on the workflow's allow-list (each defined in
`.claude/agents/`); anything else is ignored.

- The reviewer definition is read from the default branch checkout, and the diff is read from the PR
  head checkout. The job holds no write token for the repository and does not execute PR code.
- Tools are limited to Read, Glob, Grep and read-only git commands, with Edit, Write, Agent and Task
  disallowed.
- Before running, the job skips when a result for that name and head already exists, identified by the
  marker `<!-- CLAUDE_SPECIALIST:<name>:<sha> -->`. The run ends its comment with that marker. If a run
  does not write the marker, a repeat request runs again; this is a duplicate cost, not a gate.
- "Not selected" is a valid verdict. The specialist states that its risk does not apply, with the
  reason, rather than inventing findings.

These comments are advisory evidence for the lead. They do not replace the local `reviewer` receipt or a
runtime check. The trust model matches the read-only PR explainer: PR content is untrusted, and only
writers can start the job.

## One remediation owner

`pr-steward` is the sole remediation coordinator. It batches validated findings and routes fixes back
through the lead's local review and test gates. It resolves a bot thread only after the specific defect
is verified fixed on the current head and required checks are green. Human threads and decisions remain
human-owned. Workflow, guidance and dependency changes go through the normal reviewed branch rather than
an unattended bot fixer.
