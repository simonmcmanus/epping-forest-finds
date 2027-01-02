# Before making a pull request ready

In a clean, installed checkout (`npm ci`, `npx playwright install chromium`), run
`npm run test:preflight` while the PR is still a draft. It compares the current
working tree, including uncommitted changes, to the merge-base with `origin/main`.
Use `-- --base <ref>` for a different base, `-- --all` for the whole smoke set,
`-- --plan` to see the selected domains, or `-- --list` to validate the actual
Playwright selection. `-- --build` additionally runs the CI build, which stamps
release and generated files: use it in a clean worktree. Otherwise the existing
Playwright global setup generates the pages it needs locally.

The smoke checks target recent failure classes: navigation geometry, keyboard
focus and first-frame continuity; the actual 3D engine/tilt/woodland transition;
marketing fallback, walk card stability and offline retry. Unknown changed files
or an unknown base select all smoke domains. Every planned browser rule must match
an actual test; stale selectors cannot silently yield an empty smoke run.

Ready code PR CI runs this same command before requesting the large E2E and
visual matrices. Drafts/closed PRs don't run CI; docs-only changes retain green
empty required checks; main pushes and manual runs are unchanged. An unsuccessful
preflight explicitly fails the existing Unit tests verdict, so a skipped shard
cannot make a failed preflight look green. A passing preflight does **not** replace
any required unit, E2E or visual check. This trades a short extra serial setup and
small duplicate smoke cost for avoiding a long queue of doomed expensive jobs.
