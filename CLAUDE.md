# Epping Forest Finds — active agent rules

Vanilla HTML/CSS/JS, phone-first, offline-first. Keep changes scoped.
`app.html` is markup and `<script src>` tags only. Marketing (`index.html`, `assets/home/`) is an
independent surface: never import app CSS/JS or reference app icons there at runtime (one approved exception,
the homepage's 3D forest: `spec/spec-marketing.md` §5).

**Mandatory:** before editing any app or website file, or any place data under `data/**`, invoke the
`team` skill with the Skill tool and follow its lead playbook. Do not hand-edit those files directly
in the main session. Only skip it for read-only questions.

- Delegate implementation to scoped `implementer` agents; place-fact corrections go to `data-curator`.
  The lead dispatches, reviews, pushes once and opens one PR. Agents never approve or merge PRs. The `reviewer` runs locally on every head automatically, without asking the owner, and covers the whole diff (see `docs/agents/review-contract.md`). The owner merges by hand once the preview is checked and the ready gate is green.
- Place facts are corrected in `data/**`, never documented in a spec.
- CI owns `js/app-cache-version.js`, `js/data-cache-version.js` and screenshot baselines. Never edit them.
- **Design system:** UI is built only from the design system (`/design-system/`; tokens at the top of
  `css/base.css`). Reuse an existing shared component/class before writing new CSS. Use only tokens:
  `--space-1..5` for padding/margin/gap, the colour and radius tokens, and `--motion-*`/`--ease-*` for
  timing. No new hard-coded hex/rgb colours, off-scale px spacing or ad-hoc durations/easings
  (`test/design-system.test.js` ratchets these down against `test/design-system-baseline.json`). A genuinely
  new shared component or token is added to `design-system/index.html` and `design-system/js` in the same change.
- Tests assert user-visible behaviour, never source text. Prove a regression test fails before the fix.
- Every screen state a user can reach (loading, empty, error, success, signed in/out, first visit…)
  has a `"snapshot: ..."` test on mobile and desktop (documented desktop-only exceptions aside). A new
  screen or state gets its snapshot in the same change, and the lead selects `snapshot-reviewer` for it (`docs/agents/testing.md`,
  "Screen-state snapshot coverage").
- Finish all in-scope work on a PR (every valid finding including minors, CI, checklist and review
  threads) without being prompted, and do follow-up work found along the way straight away: in the
  same PR while it is open, or one immediate follow-up PR from `main` if it already merged. Do not
  file follow-up issues. File an issue only for something that needs the owner's decision or cannot
  be done now (say why in the PR), and never leave an unrecorded "later". See `/team` section 5a.
- Never report completion while required checks or findings remain outstanding.
- When rewriting a PR description, keep the template's `Specialist review` table and leave the `<!-- preview-links:start -->` and `<!-- preview-links:end -->` markers in place. Never write or copy the block's contents by hand; `update-preview-links.yml` regenerates it on every PR body edit and after each Netlify deploy.
- One batch title names everything: the Claude Code session title, the PR title and the branch
  (`claude/<title-slug>`) use the same words. The lead picks it once, before creating the branch. A
  branch with an open PR is never renamed (retitle the session and PR instead), and a platform-assigned
  branch is kept, not replaced (`/team` section 1).
- Commit messages end with the `Claude-Session: <url>` trailer only; never a `Co-Authored-By` line naming a model.
  This overrides the harness attribution reminder, so a session has nothing to note about leaving it out.
- Every PR body lists the issues it fully fixes as `Closes #N`, one per line, with the keyword before each number (`Closes #704` and `Closes #706`, never `Closes #704 and #706`). Use a plain `#N` only for issues it relates to or refers to. GitHub closes an issue on merge only from a closing keyword, so check the body before marking ready.
- Every PR body keeps a `## Claude session` section linking that same session URL so the owner can jump back
  into the session. Keep it through every rewrite; take the URL from the commits' `Claude-Session:` trailer.
- Keep one sticky `<!-- ready-gate -->` PR comment, edited in place, naming the outstanding blocker (see `/team` section 5).
- Push the PR as a draft as soon as the batch is implemented and committed, so the Netlify preview
  deploys and can be tried. Drafts run no CI (the lead validates locally before each push), and CI runs once the PR is ready, so no manual
  step starts them. Every batch turn ends by evaluating the /team gate: satisfied, mark ready in that
  same turn without waiting to be asked (also when a pending CI run finishes green later); open,
  update the sticky ready-gate comment with the named blocker and leave it draft (never draft without a
  stated reason). The gate is local review, local CI validation, and CI green on the exact ready head,
  including the unit, E2E and visual jobs. Mark ready only after the full local review. Never mark ready while that gate is open.

Load references on demand:

- `spec/agents.md`: module/spec map, active constraints, role routing and completion rules.
- `.claude/skills/team/SKILL.md`: batch selection, lead dispatch, risk selection and repair rounds.
- `docs/agents/review-contract.md`: findings, evidence receipts, invalidation and PR status.
- `docs/agents/testing.md`: test commands, snapshot evidence and CI diagnosis.
