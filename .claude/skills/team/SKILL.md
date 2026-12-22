---
name: team
description: "REQUIRED first step for ANY change to the Epping Forest Finds app or website: app code (js/, css/, app.html, sw.js), marketing pages (index.html, assets/home/), icons, tests, specs or place data. Use before editing any file for such a change, including small fixes and copy tweaks. Runs the lead playbook: plans the batch, dispatches scoped implementer/data-curator agents, selects risk reviewers, verifies, and opens one draft PR, marked ready once the /team gate passes. Skip only for questions with no file edits."
---

The lead dispatches; subagents do not spawn agents. Read `docs/agents/review-contract.md` for the
shared evidence/invalidation rules. The user's authorized scope takes precedence over routine
workflow suggestions; do not ask again for approval of already-authorized batch subtasks.

## 0. Decide as the senior engineer; ask only about the experience

The lead owns every technical decision and makes it without asking: code structure, naming, file
layout, libraries, test strategy, refactors, error-handling approach, batching, follow-up scope, and
any trade-off a user would not notice. Choose the option a strong senior engineer would defend, carry
on, and record each non-obvious choice as one line under "Decisions made" in the sticky ready-gate
comment (the choice and the reason). Never ask the owner about these.

Ask the owner only when a decision changes what a person sees, does or can rely on:

- wording, labels, headings or other copy a user reads;
- what a screen, panel, map or list shows, hides or orders, or which places appear at all;
- a flow, navigation path, permission ask, or error and recovery path;
- a feature's presence or behaviour, or a trade-off a user would feel (speed, offline availability,
  what is stored on the device, what is shared);
- a change to place data or content a user sees, beyond a plain factual correction.

When you ask, send one batched message. Each question names the options, puts your recommendation
first, and says what each option means for the user. Keep working on everything that does not depend
on the answer, and build the recommended option so the branch stays reviewable. An answer only
changes the part it affects.

## 1. Choose a coherent batch

Read referenced issues and state their titles. Classify code/test/spec/style work for `implementer`
and real-world place facts for `data-curator`. Batch related work into one branch/PR when it has one
clear subsystem or user goal, compatible rollback/risk, and a reviewable combined test plan. Include
associated specs, tests and review fixes. Do not turn each issue automatically into a PR.

Keep unrelated independently deployable features, incompatible migrations or changes whose combined
risk cannot be reviewed separately. If reviewers cannot explain the aggregate behavior, ownership and
rollback in a short summary, split it. This is a reviewability limit, not a target line count. Show the
batch plan and proceed within the user's authorization; ask only as section 0 allows, never another
go-ahead for routine parts of an approved batch.

Use one branch/worktree from `origin/main` for the batch. Allocate exclusive file ownership and
serialize hot-file changes (`app.html`, `js/app.js`, `sw.js`, `spec/*.md`, `test/forest-finds.test.js`).
Sequential agents may share the batch worktree. For independent parallel work use isolated worktrees
and integrate locally before aggregate review. Never stack a branch on an unmerged PR. At most three
implementers run at once; the lead owns integration and all pushes.

Name the batch before creating the branch: a short sentence-case title with no type prefix, in the
style of existing PR titles ("Raise repair-round cap from three to five"). The same words name three
things: the Claude Code session title (rename the session if it differs; `set_session_title` in a
cloud session), the PR title, and the branch, `claude/<slug>`. The slug is the title lowercased with
each run of non-alphanumerics collapsed to one hyphen, cut to 50 characters at a word boundary (add
`-2` if the name is taken). Choose the title once. If it changes after the branch is pushed, retitle
the session and the PR and keep the branch: renaming a branch under an open PR closes the PR. When
the platform has already assigned the branch and limits pushes to it (cloud sessions), keep that
branch and make the session and PR titles match each other; never push to a second branch without the
owner's permission. CI's issue agent keeps `claude/issue-<number>`, which it uses to find an existing
PR.

## 2. Implement locally

Dispatch scoped work with base SHA, branch/worktree, owned files, requirements, neighboring journeys,
relevant spec headings, risk triggers and targeted checks. Load context by dependency; do not copy a
full repository briefing into every prompt. Agents commit locally and report commit SHAs, changes,
spec updates or the implementation-only reason, receipts and gaps. They do not push.

New regression tests fail on the unfixed code or a relevant mutant, then pass on the fix. Test and
spec updates belong with the batch. Browser runs have one owner and a CPU/port budget: parallel
worktrees must not each launch a full set of Playwright workers or reuse another worktree's server.

## 3. Review the aggregate head

Freeze the clean local head and dispatch the `reviewer` on the full aggregate head. This is mandatory on every head and is never skipped (see `docs/agents/review-contract.md`, "Mandatory local review"). The lead runs it automatically on the frozen aggregate head of every batch, without asking the owner first. Only the lead's own specialist selection below can mark other specialists `not selected`; the `reviewer` pass is never `not selected` and never skipped for convenience. It covers every changed file, Standards and Spec conformance, and security/data regressions. It also checks state transitions
and test contracts. Use the model-routing table and compact-brief format in
`docs/agents/review-contract.md`; routine checks stay with the existing Haiku execution task.
Record each selected specialist with its changed path/dependency and concrete risk question before
dispatch. An absent risk means no specialist invocation. Select additional lenses for concrete changed risks:

| Risk | Additional lens |
| --- | --- |
| Auth, server endpoints, uploads, private data, untrusted input or privileged workflows | `security-reviewer` |
| Cache/shell/data lists, fetch/failure path, outbox or native bundle | `offline-reviewer` |
| Per-frame, startup, data loading, payload or battery cost | `performance-reviewer` |
| Generated/static page markup, `app.html` initial state, boot/first-render takeover, script order or marketing load motion | `progressive-enhancement-reviewer` |
| A new or changed screen, panel, card, banner, modal, form or public page, or a new state of one (loading, empty, error, success, signed in/out, gated) | `snapshot-reviewer` |
| Screen switching, routing, inspector/panel chrome, list or rail rendering, camera moves or animation timing | `transition-reviewer` |
| Focus, accessible names, targets, contrast, zoom or motion accessibility | `accessibility-reviewer` |
| Significant visual hierarchy, layout, tokens or icon changes, or any CSS/markup change touching shared design-system components | `design-reviewer` |
| Public landing page markup or copy (`index.html`, `contribute/`, `terms.html`, reports, `/nearby/<slug>/`, `/find/<slug>/`), their generators, `<head>` tags, structured data, sitemap or robots rules | `seo-reviewer` |
| New journeys, navigation, permission asks, error recovery or action/copy mismatch | `ux-reviewer` |
| Added or changed historic facts or dates: plaque, heritage or folklore text in `data/**`, `data/landmark-corrections.json`, or history stated in marketing and app copy | `history-reviewer` |

For a small copy/style edit, the general reviewer can cover the relevant experience questions with
rendered evidence; do not spawn three experience specialists automatically. A data-only correction
still needs source provenance, format/ID/slug invariants and the general reviewer. Add offline/native
review when it changes file lists, formats or bundling. Paths are hints, not a reason to miss a risk.

`progressive-enhancement-reviewer` and `transition-reviewer` can run their existing focused specs
themselves. Give one of them the browser slot in its brief only while `test-runner` and every other
browser run is idle; otherwise it reviews statically and names the check for `test-runner`.

Collect concise structured findings with `proven-code`, `proven-test` or `needs-verification` evidence.
Deduplicate overlapping defects. Batch blockers/majors into one repair round. After fixes recompute
risk from the delta: rerun affected reviewers and newly implicated lenses; unaffected lens evidence
can carry forward only with an explicit dependency reason and its original SHA. Architecture, shared
contracts, broad conflict resolutions or uncertain impact require the full selected set again.
Use the contract's repair brief (previous/current SHA, delta, affected findings and dependencies)
instead of repeating the initial briefing. Retain the original requirements and evidence references.

The lead records attempts before dispatch. Stop after five unsuccessful repair rounds for the batch
and report open findings. A code change is not verified merely because a model completed its turn.

## 4. Verify the aggregate head

Before every push, drafts included, the lead runs locally the checks CI would run on the head: the full
unit pass (`npm test`), the E2E and `snapshot:` specs covering the changed journeys and screens, and the
review inputs. Draft pushes run no CI (`.github/workflows/ci.yml` skips drafts), so these local runs are
the only test evidence until the PR is marked ready. Do not push a head that fails them just to see CI.

The `test-runner` audits the scenario plan and receipts and runs missing/invalid checks. Reuse checks
only when exact SHA, clean tree, dependencies, environment, command and generated/server inputs
match. Do not blindly rerun valid identical commands. A filtered unit run is never the full unit
pass. For code changes require full unfiltered unit coverage and affected Node/Python/E2E checks;
process-only changes require appropriate executable/config validation and explicitly state why
browser behavior is unaffected. One local full unit pass suffices; CI runs the full browser sweep.

Run reviews and tests concurrently on a frozen head only when CPU capacity allows. Any edits
invalidate affected evidence. CI-to-CI test ID/project/error comparison is required before declaring
failures pre-existing; a passing retry proves only intermittency. Preserve first-run failures.

Follow the flaky-test policy in `docs/agents/testing.md` ("Flaky tests"): record the first failure,
compare CI-to-CI, rerun only the failed jobs at most once per head, file or update one deduplicated
`Flaky test: <spec>:<line> <title>` issue, and repair repeat or PR-blocking flakes in a repair batch
(never skip, quarantine, loosen, raise timeouts or add retries).

## 5. One push and PR per reviewed batch

Once the batch is implemented and applicable local checks pass, push from the lead and open one
draft PR automatically, without asking the user, so the preview deploys. Draft pushes are for preview testing only and run no CI; the local checks in section 4 are the evidence until the PR is marked ready. Opening that draft is part of
the batch, not a separate request. Title it exactly with the batch title from section 1 (the branch slug
and session title come from the same words). Do not push partial items just to get CI. Keep pushing
repairs to that draft (each round batched into one push). Include one consolidated verification
report and representative preview flow. CI must still finish on its exact current head. Never
rebase, amend, force-push, approve or merge the PR.

Right after the draft PR is opened, subscribe the session to its events with `subscribe_pr_activity`
(`mcp__claude-code-remote__subscribe_pr_activity`) and write that the subscription is in place in the
sticky ready-gate comment. Events then arrive as turns, so the lead can end a turn while CI runs and
still handle the result. The hourly sweep in section 7 is the backstop when this session has ended.

Also turn on Auto-fix for that PR, every time, before ending the turn: call `mcp__ccd_pr__get_status`, bind
the PR with `mcp__ccd_pr__bind_pr` if the app did not pick it up, then call `mcp__ccd_pr__set_monitor` with the
PR `url`, `auto_fix: true` and `address_comments: true`. Auto-fix applies only to PRs the owner's GitHub account
opened, which covers every PR the lead opens. Note in the sticky ready-gate comment that Auto-fix is on.

Also write the owner line into that same sticky comment: `<!-- pr-owner-session: <this session's id> -->`.
The owner session is the agent that opened the PR. Section 7 sends repair work back to it first, so the
agent that wrote the change is the one that fixes its review findings and failing checks. Update the line
if a different session takes the PR over.

Do not wait for the whole rollup. A single red required check is news on its own: on each wake-up
(and on any check-run completion event) run `node scripts/pr-status.js` and act on the first failed
required check at once, while the other jobs are still running. Record the failed job name and time
in the sticky ready-gate comment straight away. If the subscription only delivers events when the whole
run completes, poll `pr-status.js` on a bounded platform wait while jobs are pending, so a failure is
still seen early. Never let a red check sit unread until the last job finishes.

Every batch turn ends with the lead evaluating the ready gate and recording exactly one outcome:
(a) gate satisfied: mark the PR ready in that same turn, without waiting to be asked, using
`gh api -X POST repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review` (or `update_pull_request` with
`draft: false`). Mark ready as soon as the last gate item turns green, including when a CI run that
was pending finishes green in a later turn; a PR left draft after its gate is satisfied is a
missed step, not a waiting state. `ready-gate.yml` leaves a ready PR ready when CI on it finishes
with a required check red or missing, and reports the outstanding checks in a PR comment (record them in the sticky comment), so validate locally before marking ready. (b) gate open:
update the sticky Ready gate comment (below) naming the single blocker or waiting state (for
example "open finding X", "CI pending on <sha>", "CI failed <job>") and leave the PR draft. Never
leave a PR draft with no stated reason. A waiting state must also name the next action and its owner.
The lead may not end its session on "CI pending" unless it stays subscribed and handles the
completion event, or records a hand-off to the section 7 sweep that is actually scheduled, naming where
(scheduled task id or loop). If no sweep is scheduled, stay in the session or record "no sweep
scheduled; needs human follow-up" in the sticky comment. An all-green draft with no recorded outcome is not a valid end state.

The ready gate is local review plus CI on the ready head: no open blockers/majors from local reviewers on
the aggregate head, required local verification complete, and every CI job that runs once the PR is ready (unit,
E2E, visual, Netlify) green on the exact
head. The native build (`native-build.yml`) is manual-only while it is disabled, so it is not part of the draft gate. The local `reviewer` receipt on the head is part of the gate,
not a post-ready step. A PR must not be marked ready while the `reviewer` pass on the current head is `not run`; the lead runs it automatically rather than waiting to be asked. Mark ready only when local review and local CI validation are complete; CI then runs on that head and `ready-gate.yml` judges it when that run completes. Never mark ready while local reviews or local verification are open.

**Specialist reviews are the lead's call, never a gate by themselves.** The general `reviewer` is not a specialist: it runs on every head and always counts. Only the reviews the lead
selected under section 3 count as "local reviews". A specialist the lead judged unnecessary is recorded
as `not selected` with a one-line reason (in the PR's `Specialist review` table or the sticky comment)
and is closed, not outstanding. "Specialist reviews haven't been run" is never a blocker: if the lead
decided none (or only some) were needed, the gate is satisfied once the selected ones are done, so mark
the PR ready. Only a specialist the lead selected and has not yet run, or one with open findings, blocks.

"Ready" means the local gate plus CI green on the exact ready head. Merging is manual: the owner checks the preview and the green gate, then merges by hand. No workflow merges or arms auto-merge, and agents never merge. The owner may apply `verified` as a personal sign-off; no workflow reads it.

**Ready gate comment.** The lead keeps one sticky PR comment starting with `<!-- ready-gate -->`.
Create it once; every later turn find it by that marker (`pull_request_read` method `get_comments`; create it with
`add_issue_comment` and record the comment id; edit it with `update_issue_comment` using that id), never a new comment per push. It is the recorded outcome in (b) and is also
updated when the gate is satisfied. Content:

- head SHA it describes;
- checklist: the `reviewer` receipt for the current head (files reviewed, `complete`, open findings); each selected specialist with reviewed SHA vs current head; local verification; each
  CI job on the exact head (green as
  defined below); unresolved threads; base staleness decision; visual-review reconciliation;
- the section 5a statement: in-scope items closed, follow-up issues filed (numbers, or none), nothing
  outstanding;
- the single named blocker with next action and owner (or "gate satisfied, marked ready"; if the
  CI is still running, the blocker is "CI pending on <sha>").

The lead updates it at the end of every batch turn; the section 7 sweep reads it.

PR body rule: any description you write or rewrite keeps the template's `Specialist review` table
(updating status, reviewed SHA and verdict) and leave the preview-links markers in place without hand-writing the block (see the `pr` skill).

**Review risk label.** Every PR carries exactly one of the existing `risk:high`, `risk:medium` or
`risk:low` labels (see `spec/spec-issue-workflow.md`), rated from how likely the change is to alter what
users see or do. The lead applies it to its own PRs and re-checks it after a repair round whose delta
changes what users see. Issue-agent PRs get it from their `Review risk:` line.

**Green** (defined here once) means the latest attempt of every required CI job on the exact
current head SHA is `success`, and, if an earlier attempt of that job failed or was cancelled, the PR
records the earlier run URL and the rerun result. If a test failed, the record must also carry the
first-failure signature, the `Flaky test:` issue link and the lead's dependency reason why the failing
test cannot be affected by this change. For a cancellation with no failing test the run URL and rerun
result suffice and no flake issue is filed. Without the record the job stays open even if the rerun
passed; no human waiver is needed. A second failure on the head is a regression until proven
otherwise; a repeated cancellation is a named blocker (suspected infrastructure) for the lead to
investigate. A job whose latest attempt is `cancelled`, `timed_out`, `skipped`, `neutral` where a result is required, or a MISSING job all count as open.
A visual-snapshot warning is a separate decision (see `docs/agents/testing.md`), not a red job.

No CI on the head (only Netlify ran): use `actions_list` for runs on that head SHA. If a run is
queued, waiting or action_required, name that as the blocker. If a run on that SHA is cancelled or
failed, rerun it with `actions_run_trigger` (rerun or rerun-failed-jobs). If no run exists, record
"no CI on <sha>", name the trigger as the blocker and ask a human. Never push an empty commit and
never rerun a run for a different SHA.

Before marking ready, reconcile the PR description with the CI "Visual review" block: if the
description says no baselines or visuals changed but the block lists changed screenshots, fix the
description or name the unexplained diff as a blocker.

Before marking ready, compare the head's base SHA with current `main`. If behind, record it and
decide explicitly: update the branch or state why the existing CI evidence still applies. Never skip
silently. `update_pull_request_branch` is merge-based only (never rebase or force-push), counts as the
batch's repair push and moves the head, so rerun affected local review/verification on the new head
before marking ready, or state why existing evidence still applies. A merge conflict goes to the lead
as a repair batch. Only the lead calls it; the sweep and steward never do.

There is no PR-level AI reviewer. Each head is reviewed locally, in full, before it is pushed for ready and before any repair push to a ready PR (see `docs/agents/review-contract.md`, "Mandatory local review"). Marking ready starts CI on that head, and `ready-gate.yml` judges it when that run completes. A repair push to a ready PR reruns CI automatically. Do not claim completion until CI is green and the `reviewer` receipt is on the current head.

## 5a. Finish the PR's scope without being prompted

A PR is not done while any in-scope work is outstanding. The lead (and the sweep's resume path)
drives every open item to a resolved state on its own; a human should never have to ask "did you
finish X?". In-scope work is anything needed for the PR's stated request, its linked issues or its
acceptance criteria, plus everything raised against it:

- every blocker, major, minor and nit finding from local reviewers and bot
  or human review threads that is valid and touches this change;
- failing, cancelled or missing CI, visual decisions, preview verification and base staleness;
- unmet items in the PR description's checklist or test plan, missing specs/tests/BDD journeys, and
  spec or description drift;
- human comments and small asks on the PR.

Work this list down in repair rounds (section 3 limits still apply) without waiting for a prompt.
Do not end a turn with a list of "remaining items" or ask whether to continue; either do them or
record a named blocker (section 5) and its owner.

Work that is NOT specific to the PR's request (pre-existing bugs found on the way, adjacent
refactors, broader improvements, optional enhancements, scope-expanding ideas, a finding that
predates the change and does not interact with it) is follow-up. Do not grow the PR for it and do
not leave it only in a comment. Create one GitHub issue per follow-up (`gh issue create`, or `issue_write` in cloud sessions; search open issues first to
dedupe; update the existing issue instead of duplicating), with: what and why, the evidence or
file/line, the originating PR link, and a suggested scope. Then link the issue(s) in the PR
description under "Follow-ups" and in the outcome comment. When unsure whether an item is in scope,
it is in scope if the PR's request would be incorrect, incomplete or unsafe without it; otherwise
it is follow-up. Decide it yourself; ask the user only as section 0 allows.

Before the lead records its outcome (section 5) it states: in-scope items closed, follow-up issues
filed (numbers), and nothing outstanding. Never mark ready, or claim a PR satisfied, with an unfiled
follow-up or an unaddressed in-scope item. Once the PR merges, section 8 works these follow-ups.

## 6. Coordinate the PR without no-op model turns

Collect compact status with `node scripts/pr-status.js <PR> --state <scratch>/<batch>-pr-state.json`.
It reads only through the REST API (`gh api`), so it works in cloud sessions too, where GraphQL is
refused. It prints the head, every check with its run URL, mergeable state, reviews (with how many
findings a bot review carries in its body, `bodyFindings`, since findings on unchanged lines have no
thread), unresolved threads and human discussion, and prints only `{"changed":false}` when nothing
moved since the state file.
`mergeable: UNKNOWN` means GitHub has not computed mergeability yet: retry later and never treat it as clean.
Subscribe to events with `subscribe_pr_activity` (section 5 requires this right after the PR is opened)
and record that the subscription is in place; otherwise use bounded platform waits and state that limitation.
Dispatch `pr-steward` only for an actionable change. A failed, cancelled, timed-out or missing required
check is actionable as soon as it completes, even while other checks on the head are still pending:

- a failed, cancelled, timed-out or missing required check on the current head;
- a head with no CI (only Netlify ran);
- new unresolved review threads or human comments;
- a conflict (`mergeable_state` dirty), or `behind` with no base-staleness decision recorded on the
  PR (`unstable` alone is ordinary pending CI; a completed failing check is the first bullet);
- a draft that is all-green with no recorded outcome;
- a `reviewer` receipt missing for the current head, or open blockers/majors in it;
- `bodyFindings` greater than zero on a bot review of the current head (new or changed count);
- outstanding in-scope work (section 5a) or a follow-up not yet filed as an issue.

Unchanged pending CI stays non-actionable. Fetch full logs only for
failures; unchanged states do not need a new LLM review.

The steward is the single post-push repair coordinator. It batches validated findings and routes
fixes, including conflicts and small human asks, back through local review/test gates. Resolve bot
threads only after the specific defect is verified fixed on the current head, affected reviews are
complete and required CI is green. Do not resolve a human thread without their authorization.

Report batch branch/worktree, current head, selected verdicts, verification counts/run URLs, visual
acceptance and preview link with `nuke=true`. Separate CI and unresolved findings.
Do not claim completion while any required gate remains open (including a missing or open `reviewer` receipt
or open reviewer findings); give a named waiting/blocker state and record it in the sticky ready-gate comment.
Never edit cache markers, screenshot baselines, disable tests or put place facts into specs.

## 7. Open-PR sweep

A periodic pass (scheduled task or `/loop`; the lead schedules it before ending any session that leaves a PR open) over every open PR, so a PR whose lead session ended is
still followed up. Per PR collect: head SHA, draft state, check runs on that SHA, the sticky `<!-- ready-gate -->`
comment (the recorded outcome), and base staleness against current `main`. Classify:

- satisfied: the sticky `<!-- ready-gate -->` comment records a head SHA equal to the CURRENT head (an
  older SHA does not count) and records local
  review and verification complete (specialists recorded `not selected` count as complete; never treat
  an unrun specialist the lead did not select as a blocker) with no open findings and the PR description reconciled with the
  Visual review block, CI is green (section 5) on that head, and base staleness is recorded
  and decided (or the base is current). `actionable`
  takes precedence if both classes match. The sweep may mark ready (`update_pull_request`
  `draft: false`) and records it;
- waiting: a valid named waiting state with next action/owner, no action;
- actionable (any section 6 trigger, a stale base with no recorded decision, no sticky ready-gate
  comment, or outstanding in-scope work per section 5a: open review threads or findings, unchecked
  description/test-plan items, or unfiled follow-ups): dispatch `pr-steward` and record the owner and next action in the sticky comment (for a
  missing or stale sticky comment, "needs a lead session to resume"). Repairs still go through the lead's gates.

The sweep does not leave outstanding in-scope work for a human to notice: an actionable PR gets
a steward report listing each open in-scope item and a lead session is resumed (or "needs a lead
session to resume" is recorded in the sticky comment) so section 5a is carried out. The sweep may also file deduplicated
follow-up issues for items the steward classifies as out of scope.

The sweep may only read, edit the sticky comment in place (`update_issue_comment`, to record its own
outcome, filed follow-up issue numbers or that it marked ready; the steward only replies to threads, never edits it and has no issue tools), file follow-up issues and mark ready as above. It never pushes, approves, merges, rebases,
force-pushes, calls `update_pull_request_branch`, resolves human threads or changes the branch.
The hourly sweep is a scheduled task that starts a fresh session on each run. Each run reads every
open PR with the section 6 script and classifies it from that snapshot. A fresh session has no earlier
state file, so the sweep does not depend on the delta: it acts on what the snapshot says now, and it
spends no LLM turn on a PR that is satisfied or waiting. Per open PR:

- satisfied (the rules above): if still a draft, mark it ready with
  `gh api -X POST repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review`;
- actionable (a merge conflict, a failed, cancelled or missing check, an unresolved thread, a
  `CHANGES_REQUESTED` review, or a draft that is all green with no recorded outcome), routed to the owner
  first:
  1. Read the `<!-- pr-owner-session: ... -->` line from the sticky comment. If it names a session, send it
     the actionable items with `send_message`, asking it to act as the PR's lead under this playbook (repair
     round, local gates, sections 3 to 5a, then its own outcome in the sticky comment). If that session is
     archived, `unarchive_session` it first. If the session is already working on this PR (status working),
     do nothing this run.
  2. Only when no owner is recorded, or the owner cannot be reached, and no session tagged `pr-lead:<n>` is
     working or blocked (`list_sessions` with that tag), start a lead session with `create_session`, tagged
     `pr-lead` and `pr-lead:<n>`, with the same instructions. Record its id as the owner line in the sticky
     comment, so the next run routes to it.
  Repairs still go through the gates; the sweep never pushes;
- green but awaiting the owner's manual merge (ready, checks green, mergeable): report it
  only, so the owner can review and merge;
- waiting or unknown (pending checks, `mergeable: UNKNOWN`): no action this run.

The sweep reports one line per open PR in its final message and fetches logs only for failures. It never
approves, merges, force-pushes, calls `update_pull_request_branch` or resolves a human thread.

## 8. After merge: follow-up work, then archive

A merge ends the PR's in-scope work, not the session. The lead session stays subscribed to the PR
(section 5) and, as soon as the merge event arrives (or the first `pr-status.js` run shows the PR
merged), carries out the steps below without waiting for a prompt:

1. Record the merge in the sticky ready-gate comment: merged head SHA, merge commit, and the follow-up
   issue numbers from section 5a (or "none").
2. Work each open follow-up issue linked from the PR, in the order it was filed. Claim it first
   (`docs/agents/issue-tracker.md`). Run each one through this playbook from section 1: one batch
   per issue, or one batch for issues that share a subsystem and risk. Branch from current `main`.
   Never stack a follow-up on an unmerged PR; if it depends on one, wait for that merge.
   Route place-fact corrections to `data-curator`. Make scope calls yourself; ask the user only as section 0 allows.
3. Each follow-up PR is owned by this session: write its `<!-- pr-owner-session: ... -->` line into its
   sticky comment, subscribe to it, and follow sections 5 to 5a through to its merge. Link each follow-up
   PR from the original PR's sticky comment and from its issue. Use `Closes #n` in the follow-up PR body
   so the merge closes its issue.
4. When each follow-up PR merges, repeat step 1 for it and start the next follow-up, if any remain.
5. Archive this session with `archive_session` once both hold: every follow-up PR from this session is
   merged, and every follow-up issue linked from the original PR is closed. Before archiving, record
   "all follow-up work merged" in the original PR's sticky comment. With no follow-ups, archive right
   after step 1. If any PR this session opened is still open, or any follow-up is unfiled, keep the
   session and name that blocker in the sticky comment.

A session that ends before its PR merges records "follow-up pass pending: resume on merge" in the sticky
comment. The section 7 sweep covers open PRs only, so a merged PR is resumed by its owner session through
`unarchive_session` and this section, not by the sweep.
