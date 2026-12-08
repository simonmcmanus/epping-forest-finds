# Review and verification contract

Read this contract once per role. Load only the spec headings and dependencies relevant to the task.
The lead supplies immutable base/head SHAs, worktree/branch, owned files, requirements, changed
journeys, selected risk lenses and evidence paths. Expand context when a dependency requires it;
do not paste a complete repository briefing into every agent message.

## Findings and evidence

Each finding contains: priority (`blocker`, `major`, `minor`), reviewed head SHA, `file:line`,
triggering input/state, expected versus actual behavior, evidence and verification needed. Report
only concrete defects; keep optional observations separate and deduplicate overlapping findings.

Label the evidence:

- `proven-code`: a complete reachable code path establishes the defect.
- `proven-test`: a named executed test, measurement or rendered artifact establishes it; cite the receipt.
- `needs-verification`: a plausible concern needs a named check. This is an open verification task,
  not a claim that a runtime property has been verified or a speculative blocking finding.

Static reviewers cannot measure rendering, actual focus, contrast over rendered backgrounds, frame
timings or offline execution. Ask the test-runner for the smallest missing check and reuse its
artifacts. Say what remains unverified. A runtime claim required for acceptance stays open until
proved; absence of static findings alone does not prove it. End with a short verdict and outstanding
verification, not a restatement of the diff. Target 300 words per report unless findings require more.

## Test receipts

The agent that actually runs a check records:

```json
{
  "headSha": "full commit SHA",
  "worktree": "/absolute/task/worktree",
  "treeState": "clean",
  "command": "exact command, including filters and projects",
  "environment": {"node": "version", "browser": "version", "CI": "value", "workers": 2},
  "result": {"passed": 0, "failed": 0, "skipped": 0},
  "failures": [],
  "evidence": "log or artifact path/URL"
}
```

Capture the working-tree status before and after execution, including generated/untracked inputs;
record relevant environment variables, dependency/lockfile version, clock/fixtures and server/build
identity. If tests run against uncommitted work, record a content fingerprint and rerun on the final
clean committed tree before accepting it. Record zero skips only when the runner proves that count;
otherwise report it as unknown. Preserve the first failure when rerunning a suspected flake.

Reuse a receipt only when commit, clean tree, dependencies, relevant environment, command, fixtures
and generated/server inputs match. A dirty tree, changed SHA or environment invalidates it. Never
reuse a filtered unit run as a full unfiltered pass. The test-runner audits scenario coverage and
receipt provenance and runs missing/invalid checks; it does not repeat identical valid commands just
to provide a second narrator. CI results are separate receipts tied to the current PR head.

## Mandatory local review

Every batch head gets one full-scope `reviewer` run before it is pushed for ready and before a ready
PR receives a repair push. The lead never selects or skips it. It is not a delta review: it covers the
whole aggregate diff against base, every changed file, Standards and Spec conformance, and
security/data regressions. The CI reviewer it replaces did the same on every push. Its receipt (head
SHA, base SHA, changed files reviewed out of the changed-file count, `complete`, open findings) goes in
the sticky ready-gate comment. Post the receipt as a PR comment containing `<!-- local-review-receipt: <head sha> -->` and the line `complete: true`; `ready-gate.yml` checks for that comment on the head and returns the PR to draft without it. A receipt for an earlier head never satisfies the gate. Specialists stay
risk-selected on top of it.

## Review invalidation

After any fix, inspect the delta from the previously reviewed head and recompute risk. Rerun the
general reviewer on the full aggregate head (always, see "Mandatory local review") and each specialist whose inputs or
dependencies changed, including newly relevant specialists. Unaffected lens evidence can carry
forward with an explicit dependency reason and its original reviewed SHA; never silently relabel it
as a review of the new head. Shared contracts, architecture, broad conflict resolutions or uncertain
dependency impact require the full selected set again. The final gate records the current head and
the evidence/invalidation decisions on which it relies.

For a repair review, supply both the previous reviewed SHA and current SHA, the intervening delta,
open finding IDs and affected dependencies. Review that delta and recheck affected findings against
the original requirements. Do not resend unchanged diffs or rerun unaffected specialists. A new
reviewer without the previous evidence, or uncertain impact, requires the full applicable range.

Batch validated findings into one repair round. The lead records an attempt before dispatching;
count real repair attempts, not prose comments. Stop after five unsuccessful rounds on one batch
and report the remaining issues. Never push to use CI as a substitute for the local gate.

## PR status and one repair owner

The lead collects status deterministically: head SHA, checks with run URLs, unresolved thread IDs,
review state, findings carried in a review body (findings on unchanged lines have no thread; the
status gives their count and the review id, and the body is read from GitHub), draft/ready state,
visual decision and preview state. CI runs once a PR is ready, on every push to it; drafts run none. A draft PR must carry a stated blocker or waiting reason; a ready PR with open reviewer findings stays ready and reports them as the named blocker. Compare this tuple with the previous snapshot.
The lead records the outcome in one sticky `<!-- ready-gate -->` PR comment, edited in place each batch turn (content in `team/SKILL.md` section 5). Any PR description rewrite must keep the template's `Specialist review` table (updated status, reviewed SHA, verdict) and leave the preview-links markers in place without hand-writing the block.
Dispatch the steward only on an actionable change (the list in `team/SKILL.md` section 6), not for
unchanged running/pending states. The periodic open-PR sweep
(`team/SKILL.md` section 7) applies the same rule to PRs whose lead session has ended. Fetch detailed logs only for failing jobs. Keep a bounded safety check for missed events;
if subscriptions are unavailable, report that and use the platform's supported wait/poll facility.
Do not claim a permanent event subscription exists merely because the playbook requests one.

`pr-steward` is the sole post-push repair coordinator; a second per-comment automatic fixer must not
race it. It verifies and batches findings, returns edits/conflict resolutions to the lead for the
same review/test gates, and never treats a push as proof of a fix. Resolve a bot thread only after
the specific defect is verified fixed on the current head, required checks are green and the
affected review is complete. Never resolve another person's thread without their authorization.

Compare base/head CI failures by test ID, project and error signature. A red check on both commits
can contain different failures. One passing rerun proves intermittency, not that the change is
unrelated. Unknown base evidence remains unknown; record a blocker rather than dismissing it.
Flaky-test handling is in `docs/agents/testing.md` "Flaky tests". Classify each failure as
regression, intermittent, pre-existing-with-evidence or unknown.
"Green", including the flake-record condition and the no-CI rule, is defined once in
`team/SKILL.md` section 5.

CI success, local review findings, the `reviewer` receipt and visual acceptance are separate fields. A
waiting state is not completion; avoid repeated LLM wakeups while waiting on a person.

## Model routing and compact briefs

| Task | Route |
| --- | --- |
| Status collection and comparison | Run `scripts/pr-status.js`; no model needed for unchanged status |
| Lead-specified test execution, receipt checks and mechanical documentation/data checks | Existing Haiku `test-runner`, within its tools; lead runs other commands directly |
| Correctness, spec/test adequacy, security and specialist verdicts, including documentation/data changes | Sonnet `reviewer` and only specialists with a concrete changed risk |
| Unresolved judgment after a concrete failed attempt | Lead may escalate with the question and evidence |

Mechanical checks verify explicit rules (for example, a supplied schema or link checklist); they
do not decide whether requirements are adequate or a change is safe. Escalate ambiguity to Sonnet.
Combine these checks with an existing execution task rather than adding a second model pass.

Keep the initial review brief to about 500 words, excluding necessary findings. Supply immutable
base/head SHAs, requirements, changed paths, relevant spec headings, risk triggers and evidence
paths/receipts. Point to diffs, source and logs rather than pasting whole files, full CI logs or prior
conversations. Reviewers read the diff first, then relevant line ranges and callers; expand context
whenever needed to establish a reachable path. Compact context must not omit changed files or
required verification. Specialists receive their risk question and dependencies, not every other
specialist's briefing. Reports follow the findings format above and omit a narration of the diff.

## Cost measurement

For the next 20 comparable PRs, record model, task type, reviewed SHA, invocation/round counts,
actual input/output/cache-read usage where available, declined/duplicate findings, escaped defects
and no-change repair sessions. Keep deterministic execution/status jobs on the cheaper model and
judgment-heavy reviews on Sonnet; escalate to a stronger model for a concrete unresolved problem.
Do not claim a percentage saving from prompt length alone.
