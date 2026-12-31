# Testing and PR evidence reference

Read the relevant headings for the current task. `spec/agents.md` and `docs/agents/review-contract.md` contain the active completion and evidence rules.


### Test quality: assert behaviour, never source text

A test exists to fail when the app misbehaves for a user, and to stay green through any refactor that leaves behaviour alone. Coverage of app functionality is the goal; a test that cannot catch a real regression is worse than none, because it reads as coverage.

**Do not write tests that:**
- Read a source file (`js/*.js`, `css/*`, `sw.js`, `app.html`, `server.js`, a Netlify function) and `assert.match` / `.includes` / `doesNotMatch` a regex or string against it. That pins how code is written, not what it does: it fails on a rename or reformat and stays green when the logic is wrong. Execute the code instead — call the function, run `sw.js` in a `vm` context against fake `caches`/`fetch` (see `test/service-worker.test.js`), drive the page in Playwright — and assert on the output, the network traffic, the cache contents, or the DOM a user sees.
- Assert that something was **removed** by grepping for its name (`doesNotMatch(html, /oldFeature/)`). Once removed it has no behaviour to test; a regression is caught by the e2e journey that would exercise it.
- Count markup or CSS (`stroke="currentColor"` tallies, pixel values in a stylesheet). Assert the rendered result (`boundingBox`, accessible role/name, visible text) or rely on the snapshot.
- Have no assertion, or assert something that is true by construction (the value the test just set, `assert.ok(true)`, `x === x`, a `toBeTruthy()` on a value that is always set when the code runs at all).
- Mirror the implementation: re-deriving the expected value with the same formula the code uses, or asserting call order inside a function body, rather than the observable outcome.

**Do:**
- Name the behaviour in the test title, as a user or caller would state it, and assert that outcome.
- Stub only at the boundary (network, `caches`, `navigator`, time), not internal helpers.
- Prove a new test is real: break the code on purpose and confirm the test fails, then restore it. A test that survives the mutation it claims to guard is deleted or rewritten.
- A data invariant that crosses files (every CSS file `app.html` links is listed in `APP_SHELL`) is a legitimate check, because it asserts a property of the shipped product, not a code pattern. Keep those, and say so in the title.
- In Playwright, a missing precondition is a failure, not a skip: do not `test.skip(!target, ...)` because the camera or fixture did not produce something. Position the camera deterministically or fail loudly. Reserve `test.skip` for project/viewport gating.
- Wait on state (`expect(locator)`, `waitForFunction`), never `page.waitForTimeout`. `test/e2e/helpers.js` has `waitForUiToSettle` (camera landed, finite animations done) for "let it finish moving" and `waitForFrames` for "nothing should happen" assertions. A test that measures a wall-clock animation samples inside the page with `sampleEvery` from `test/e2e/helpers.js` rather than waiting from the test side.

When removing a source-grep test, check that an executed test or e2e journey covers the behaviour; add one if not. Do not delete coverage — replace it.

### Unit tests (functional behaviour)
- Run: `npm run test:unit` (or `node test/forest-finds.test.js`).
- **Must pass before any task is considered complete.** Run after every code change and fix failures before finishing.
- Use BDD-style descriptions that mirror the spec wording.
- A passing run prints one dot per test and a `# N passed` summary, not a line per test. `TEST_VERBOSE=1` restores the per-test names; a failure always prints in full regardless.
- `test/service-worker.test.js` (run by `npm test`, `node --test test/service-worker.test.js`) executes the real `sw.js` against an in-memory Cache Storage and a scripted network. Add service-worker behaviour tests there, not as regexes over `sw.js`.
- `TEST_FILTER=<text>` runs only the tests whose name contains that text, case-insensitively — useful while iterating on one area. **It is never a substitute for the full run:** all unit tests share the single `app` instance built by `loadAppForTests()`, in registration order and with no per-test isolation, so a filtered subset starts from whatever state the skipped tests would have left. Finish on a full, unfiltered pass.

### BDD browser tests (user experience)
- Run one spec: `npx playwright test test/e2e/<file> --project=<desktop|mobile>`, narrowed
  further with `-g "<test name>"`. That is the local command. `npm run test:e2e` runs the whole
  suite, which is the PR's CI job's work — see "CI is the verdict" below before running it here.
- Located in `test/e2e/` — one file per user journey, using Playwright.
- **Both suites must pass before a task is considered complete** — the unit suite locally, the
  e2e suite on the PR.
- Every new user-facing behaviour or spec change needs a matching BDD test in `test/e2e/`.
- If a behaviour change is implementation-only with no user-visible effect, state this explicitly.
- Snapshots live in the flat `test/e2e/__screenshots__/` directory (per `snapshotPathTemplate` in `playwright.config.js`, keyed only on the `toHaveScreenshot()` name so a real visual diff stays a reviewable update instead of a delete+create pair). Every PR publishes its baseline/actual/diff candidates automatically in a trusted follow-up workflow; it never writes snapshot PNGs into the feature branch. A reporter in each visual shard records every outcome and newly generated baseline, and `.github/scripts/merge-visual-evidence.cjs` joins the shards into one folder per project (a shard that left no results is reported as missing). The PR description identifies the tested commit and CI run, summarises passed/changed/flaky/failed/skipped tests and added screenshots separately for mobile and desktop, and displays Before/After images at equal widths in top-aligned, equal-width table cells, with screen labels on their own rows and expandable pixel diffs. Thumbnails preserve aspect ratios and link to their full-resolution images. The block shows only what a person would notice and this PR could have caused: differences under 0.15% of a screenshot's pixels (measured from the exact changed-pixel count), every difference on a PR that changes no rendering files (the publisher passes the PR's file list; rendering files are the same set `ci.yml` lists, with `scripts/` narrowed to the generators), and anything past the eight largest are listed by name and share only, in a collapsed list, never silently dropped. Failed captures and missing evidence remain explicit; they never imply a visual pass. Untrusted snapshot labels and capture errors are rendered as text with GitHub mentions neutralised. Design system page screenshots (names starting `design-system-`) are never embedded or listed in the PR description or published to `visual-diffs`, though their tests, baselines and report artifacts are unchanged and a failed capture is still reported. Mobile and desktop HTML reports are retained separately. The publisher rechecks the open PR head before updating its description, reapplies visual sections to the latest body with up to three attempts after concurrent edits, and leaves the preview-links markers in place (the block itself is regenerated by `update-preview-links.yml`). Every push (and a PR becoming ready) also runs `reset-visual-evidence.yml` (`pull_request`, because GitHub blocks `pull_request_target` by default in public repositories; fork PRs are skipped as their token is read-only; default-branch checkout only, never PR code), which rebuilds the `Visual changes` table for the new head and replaces a `Visual review` block stamped with an older commit by a pending notice, so the description never shows screenshots from a superseded commit; a block stamped with the head commit is never touched. The pending notice reads that the section refills when CI finishes on that commit (draft pushes run no CI until the PR is marked ready). A block with no parseable commit stamp, or one already pending for the head commit, is left alone. A publisher still in flight for the previous head can write for a few seconds after the reset; this self-heals when CI finishes on the new head. The `Update Snapshots` workflow regenerates canonical baselines from `main` after merges and commits them directly to `main` through the protected-branch GitHub App path used by cache bumps; it remains manually dispatchable for another branch when needed. It renders in eight shards, one worker each, and commits from a separate job that runs no repository code. Every baseline a shard rewrote is committed even if some other snapshot test failed (the run still ends red); one failing test used to hold back all of them, which left the baselines days old. It is the only snapshot run on `main`: `ci.yml`'s visual jobs skip main pushes. Both `Update Snapshots` and the `Visual snapshots (desktop + mobile)` job run `npm run build` before taking screenshots, so baselines and PR renders come from the same generated pages. The generated pages are gitignored (the build also stamps the release version into tracked `app.html`, which `Update Snapshots` discards before it pushes), and the build changes what several pages render: bare `/nearby` keeps its server-rendered list ("within 30 min walk") only when the static index exists, and without it the header reads "within 5 min walk". A build step added to or removed from one workflow must change in the other too.
- **Never stack a PR on an unmerged branch.** Baselines are regenerated only after a change reaches `main`, so a branch cut from another open PR carries that PR's rendering changes and shows its snapshot diffs as its own. A workflow-only PR once listed 25 visual changes this way (it sat on top of two unmerged renderer commits). Branch from `origin/main`; before opening, check `git diff --stat origin/main...HEAD` lists only the files you meant to change. The `Visual snapshots` job summary lists the pixel-relevant files the PR touches.
- **Canvas screenshot diffs are non-deterministic on CI — re-run before you believe one.** On 2026-09-21, `02-overview.spec.js`'s snapshot reported a *stable* 17,206-pixel difference (ratio 0.07, seventy times the tolerance) on one run, then passed on the next two with byte-identical data and a byte-identical baseline. Playwright's own retry called the bad frame stable, so "it settled" is not evidence. The same class of flake recurred on 2026-10-01: two runs of one unchanged commit each failed exactly one of the six existing app snapshots, at a different pixel count each time, and a third run failed a *different* one of the six — while the other 104+ functional assertions in the same suite passed all three times. A data change near Loughton High Road *can* also legitimately change the overview image — the weekly ledger edits exactly there — so a real diff and a flake look alike and only a re-run tells them apart. This is why snapshot tests run as their own `Visual snapshots (desktop + mobile)` CI check (see below) rather than inside `E2E tests`: the trusted publisher records the diff for review, and the main-branch workflow commits regenerated canonical baselines directly to `main` after the source change merges. Live icon motion was one proven contributor: the config's reduced-motion setting was silently ignored (see "Reduced motion is applied through `contextOptions`"), so the selected tree's oak icon (map pin and sheet header, mobile `tree-detail`) kept swaying and each capture froze at a different phase, roughly 800 to 1,350 pixels apart between CI baseline refreshes, several times the 0.1% tolerance. Reduced motion now reaches the browser, which removes that one.
- **One real contributor, found and closed: `drawPngMapIcon` (`js/renderer.js`) silently skips an icon whose backing `Image` hasn't finished loading** (`if (!img.complete...) return false`), and that image's `onload` schedules a *second* draw via `requestDraw()`/`requestAnimationFrame` once it lands. A screenshot taken between those two draws depends on how fast that one icon's fetch happened to be -- unnoticeable on a quiet machine, a real source of the region-sized, load-dependent diffs described above on a contended CI runner. Map snapshots settle through `settleMapIconsAndDraw()` (`test/e2e/helpers.js`), which draws once, awaits every icon already in `mapImageCache` finishing (load or error), then draws again -- closing the race instead of outracing it with a longer wait. This does not retire the bullet above: it removes one proven cause, not a guarantee against every future one, so the dedicated check stays.
- **Three more contributors, found and closed.** (1) A free-pan wheel zoom clamped each notch with a floor read at the mid-glide screen centre (`freePanScaleFloor`, `js/app.js`), so the resting view depended on how many glide frames ran between notches: three runs of the `38-screen-snapshots.spec.js` 3D free-pan flow ended at scale 4224.7675, 4224.6710 and 4224.7572, and the snapshot failed 3 of 5 local runs (62k-84k px). The floor is now judged at the glide's anchor (`66-map-free-pan.spec.js`). (2) `settleMapIconsAndDraw` did not wait for the lazy routing graph, so a selected-place capture could show the straight-line chip ("2.8 km · 33 min", no route line) instead of the routed one ("3.2 km · 38 min"), as seen in `65-high-value-trees.spec.js` "snapshot: map, open first-location adventure tree pin is plain" under CPU contention. It now waits for the graph and the refit it triggers (`68-settled-map-render.spec.js`). (3) The two `38` free-pan snapshots stamped `state.compassLastEventAt` with their driven heading, which armed the stalled-compass watchdog (`recoverStalledCompass`): 15s later it cleared the heading, flipping the map from heading-up to north-up before, during or after the wheel glide depending on run speed (two resting views, tx 571.79 vs 532.47); the stamp is gone, the driven heading also starts the smoothing loop (`startCompassSmoothing`, as calibration does) because that loop is what turns the Nearby list's arrows, and each test asserts the heading-up rotation before its screenshot.
- `/api/cows` is always mocked via `test/e2e/fixtures/cows.json` — never hit the live Nofence API in tests.
- **Geolocation is always answered, one way or the other.** A spec that wants a position says so with `test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] })`; every other spec gets an immediate `PERMISSION_DENIED` from `denyGeolocationUnlessGranted` in `test/e2e/helpers.js`. Chromium answers an ungranted `getCurrentPosition` neither way — no success callback, no error callback, and the request's own `timeout` option does not start until the permission decision is made — so without this a spec that does not grant location sat through the app's whole boot-location bound on every page load, and whether it beat the test timeout depended on how loaded the machine was. That is what used to make whole spec files fail together on CI. The stub only replaces `getCurrentPosition`, and only when the permission has not been granted, so a granting spec keeps the real API and Playwright's mock position.
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE` (optional, unset by default) points Playwright at an existing Chromium binary instead of the one it downloads. It exists only for sandboxes that cannot reach `cdn.playwright.dev` and so cannot run `npx playwright install`; local Macs and CI are unaffected and keep using Playwright's own pinned browser. A mismatched Chromium build renders text differently, so `toHaveScreenshot()` failures under this var are environmental and must never be used to regenerate the committed snapshots.
- **One Playwright project per CI runner, more shards for the phone; two workers for E2E, one for snapshots.** A GitHub-hosted runner has 4 vCPUs for a public repository like this one (2 for a private one). A page drawing the map keeps a core busy, so three workers finish soonest on 4 cores (146 phone tests took 6.3 minutes with two workers, 5.2 with three and 5.7 with four), but CI runs two: with three, each of the first three full runs failed on a different test that lost a timing race. Too many workers per core is not only slower: it stretches the app's boot-and-draw cycle past the waits the specs bound it with and fails whole spec files together in `beforeEach`. That is starvation, not flakiness; if it appears, lower `workers` in `playwright.config.js`. The `E2E tests` job in `.github/workflows/ci.yml` lists its shards as `<project>, shard <n> of <total>`: 3 for desktop and 11 for mobile, which holds most of the test time, so that every job takes about as long (the slowest one sets the time for the whole run). `test/ci-shards.test.js` checks that no shard is missing. `playwright.config.js` sets `fullyParallel: true` so a shard's workers split even a slow spec file. Because shards are planned per test location, a describe group's tests can run on different shards: no spec may use `serial` or `mode: "default"` to share state between tests, or rely on another test having run first. This is a phone-first app, so the `desktop` project does not repeat what `mobile` runs (a project `grep` in `playwright.config.js`, locally as in CI). It runs every `"snapshot: ..."` test, every spec the mobile project's `testMatch` leaves out, and the tests in mobile specs tagged `@desktop` (`test("...", { tag: "@desktop" }, ...)`). Tag a test in a mobile spec when it is desktop behaviour: skipped on the phone at runtime, the desktop side of a project-name branch or per-size loop, mouse hover or wheel, desktop-width layout, or desktop-only UI (the side-panel inspector, the top-right nav). An untagged `test.skip` on mobile in a mobile spec never runs anywhere. `E2E_ALL_DESKTOP=1 npx playwright test --project=desktop` runs the whole suite on desktop, for example to check one untagged spec at desktop size. The repo is public on GitHub's free plan: minutes cost nothing, but the account runs at most 20 jobs at once, across every PR and `main`. A CI run asks for 23 (unit, 14 E2E, 8 visual), so three of them wait for a runner, and two PRs in CI at the same time each take more than twice as long. Closing or merging a PR cancels its run.
- **E2E and visual shards are balanced by recorded test duration, not test count.** Each `E2E tests` and `Visual snapshots` job lists its project's tests and runs only the locations `scripts/e2e-shard-plan.js` assigns to its shard from `scripts/e2e-shard-durations.json`; every job of a project computes the same plan, so every test runs exactly once. A test with no recorded time counts as the median. When shard times drift apart again (one shard several minutes longer than the rest), refresh the timings from a recent run's E2E and visual job logs together (`gh api repos/<owner>/<repo>/actions/jobs/<id>/logs`) with `node scripts/e2e-shard-durations.js <logs>`.
- **The behaviour tests have a time budget.** Shard 1 of each project adds up the recorded time of every test (`scripts/e2e-time-budget.js`) and puts a warning on the run when it passes `scripts/e2e-time-budget.json`. Most of a phone test's time is starting the app, so add a check to a test that already has that screen open before writing a new one. Raise the budget only on purpose, and say why in the PR.
- **`e2e` and `visual-snapshots` run in Microsoft's own Playwright container image, not the bare `ubuntu-latest` runner.** Both jobs set `container: image: mcr.microsoft.com/playwright:v1.61.1-noble` -- the exact tag Microsoft publishes for this repo's `@playwright/test` version (`package.json`) against `ubuntu-latest`'s codename (noble/24.04), with Chromium, Xvfb and every font/library `--with-deps` used to apt-install already baked in. This replaced a separate `npx playwright install --with-deps chromium` step that re-downloaded the browser and apt-installed from scratch on every single job (~25-30s, observed directly in CI logs), repeated across every Playwright job on every run. Beyond the time, that step was also a standing network dependency on cdn.playwright.dev and the apt mirrors that bought nothing but risk. Bump the tag only together with `@playwright/test` in `package.json` -- a mismatched tag's Chromium build can render text differently, the same risk `PLAYWRIGHT_CHROMIUM_EXECUTABLE` already carries. `update-snapshots.yml` uses the same image for the same reason.
- The visual job trusts only `$GITHUB_WORKSPACE` with Git immediately after checkout on every event it runs for (PR and manual run). The reporter reads tracked baselines before running tests, so container ownership differences must be handled before reporter startup; the changed-file summary stays PR-only. `python3 scripts/test_visual_workspace.py` exercises those event paths with Git ownership checks enabled and verifies unrelated repositories remain untrusted.
- **`E2E tests` never takes a screenshot.** Every `"snapshot: ..."` test is excluded from it with `--grep-invert "snapshot:"` and instead runs in the visual jobs, `--grep "snapshot:"`, four shards per Playwright project, each with `--workers=1` (two browsers drawing 3D in software on one runner starve each other past the 60 s test timeout): `Visual snapshots (<project>, shard <n> of 4)`, and `Visual snapshots (desktop + mobile)` joins the eight into the one required check and the one `playwright-visual-candidates` artifact the publisher reads. The desktop-only no-JavaScript snapshots live in `32-public-nojs-snapshots.spec.js`, which the mobile project's `testMatch` deliberately excludes. This keeps the two check names meaningfully different: a red `E2E tests (<project>, shard <n> of <total>)` is always a functional regression. The visual job uploads its candidate renders without changing the PR branch; a completed screenshot pixel/dimension mismatch with actual-image evidence is advisory, so there are no retries: a repeat cannot change the verdict, and running every changed screen twice once made this an hour-long job. The JSON result classifier blocks browser launch, setup, boot, nonvisual assertion, timeout, missing-report and all-skipped runs. Reports and failure traces are retained separately for both projects; dependency-installation and artifact-upload errors still fail normally. The trusted `Publish visual snapshots` workflow writes the baseline/actual/diff table into the PR, while the main-branch `Update Snapshots` workflow regenerates canonical baselines and commits them directly to `main` after a merge. PR-body updates are done by the publisher so the visual sections cannot overwrite each other.
- **Every screen has a snapshot, on both projects.** Each app screen and state a user can land on (map ready, Nearby, a tree, a place, an event, Filters, Search before and after typing, Settings, the update banner, Community, Feedback, onboarding, the far-from-the-forest notice) and each public page (homepage, ledger index and edition, Nearby category landings, terms, contribute) has a `"snapshot: ..."` test that runs on `desktop` and `mobile`, so any visible change surfaces as a diff in the PR description. A page that server-renders content for a no-JavaScript visitor (homepage, ledger, bare `/nearby`, `/nearby/<category>/`, `/find/<slug>/`) also has a no-JS snapshot in `32-public-nojs-snapshots.spec.js`; a static page that renders the same either way does not. Every admin screen is desktop only (the mobile project's `testMatch` excludes the admin specs); phone width is checked inside the desktop project with `page.setViewportSize` (390px). A new screen gets its snapshot in the same change. App snapshots whose journey spec is desktop-only live in `38-screen-snapshots.spec.js`, and any file holding app snapshots must be in the mobile project's `testMatch`, or its phone baseline is silently never taken. Never `mask` `#mapCanvas`: it fills the viewport, so the mask paints over everything on top of it too and the baseline becomes a solid block that can never show a change (`tree-detail` was that way until it was found). Freeze anything clock-dependent (`page.clock.setFixedTime`) so a baseline does not change with the day CI runs. Likewise pin network content that follows the data (the homepage's Ledger preview is routed to `test/e2e/fixtures/ledger-preview-*.html`) and assert its final state before the screenshot, so a new Ledger edition never changes the baseline.
- **Screen-state snapshot coverage.** "Every screen" means every screen *state*, not just every page. Any distinct rendering a user can reach and see counts: loading or checking, empty, error (with and without Retry), success or confirmation, disabled or armed controls, signed in, signed out or already linked, first versus return visit, permission granted versus denied, offline or stale, feature gated on or off, and a dark-mode variant where it renders differently. Rules:
  1. A change that adds a screen or a user-visible state adds its `"snapshot: <screen>, <state>"` test in the same change. A change that alters an existing state relies on that state's existing snapshot to show the diff; if none exists, it adds one.
  2. The test drives or deterministically sets up the state and asserts a precondition proving it is there (visible text, role or attribute) before calling `toHaveScreenshot()`.
  3. The screenshot name is unique across the suite, because baselines are keyed on the name alone.
  4. Network is mocked at the boundary, time-dependent content uses `page.clock.setFixedTime`, map screenshots settle icons with `settleMapIconsAndDraw()`, and nothing waits with `page.waitForTimeout`.
  5. Removing a state removes its snapshot test in the same change; CI owns the baseline PNGs.
  6. The lead selects `snapshot-reviewer` for any change that adds or alters a screen or a state of one. Its state table goes under the PR description's `## Visual changes` section, and its verdict in the `Specialist review` table. A reachable state with no covering snapshot is a major finding and blocks the ready gate.
  Exemption: dev-only tools that `server.js` (locally) or the deploy-preview build injects, and that players on production can never reach (the production build deletes the file), are exempt from snapshot coverage. Currently that is `dev/fake-tree.js` (spec in `test/e2e/91-dev-fake-tree.spec.js`). On a preview, open `<preview-url>/settings?fakeTree=1`; previews use separate branch-scoped Community stores.
  7. Native-only exception: native launch screens (the Android `SplashScreen` hold, the iOS storyboard splash) and the iOS App Clip's own SwiftUI screens (`native/ios/App/Clip/ClipRootView.swift`) cannot be reached by Playwright, so they have no `"snapshot:"` test. The stand-in is the manual device checklist in `spec/spec-native.md`.
- **Reduced motion is applied through `contextOptions`.** `playwright.config.js` sets `use.contextOptions.reducedMotion: "reduce"`, so every spec runs with the reduced-motion preference on and screenshots show the stationary artwork. `reducedMotion` is a `browser.newContext()` option, not a Playwright test option: a top-level `use.reducedMotion` and `test.use({ reducedMotion })` are both silently ignored (no warning; the app just runs with motion on). A spec about motion opts in with `test.use({ contextOptions: { reducedMotion: "no-preference" } })` (a nested `test.use` replaces `contextOptions` as a whole, it does not merge) or with `page.emulateMedia({ reducedMotion: "no-preference" })`, which already worked. A spec that asserts a slide, a shake, a ghost count or a transform keyframe must opt in to motion, or it fails (or passes whatever the app does) under the default: see `41-nearby-reselect.spec.js` and the report-slide test in `62-nearby-missing.spec.js`. `66-reduced-motion-default.spec.js` fails if the default stops reaching the browser.
- **To hold a finger down (`:active` on touch), convert mouse input to touch over CDP:** `Emulation.setTouchEmulationEnabled`, then `Emulation.setEmitTouchEventsForMouse` (`configuration: "mobile"`), then `Input.dispatchMouseEvent` `mousePressed` / `mouseReleased`, not awaited because the converted event never answers. `Input.dispatchTouchEvent` (with or without radius, force, id or a small move) and `Input.synthesizeTapGesture` deliver `touchstart` but never `:active` while the finger is down. Example: "a finger held on a chip" in `71-nearby-category-strip.spec.js`.
- **To reproduce a CI-only failure locally, constrain the CPU:** `CI=1 taskset -c 0,1 npx playwright test --project=mobile`. Two cores and `CI=1` is what the runner actually gives a job, and it reproduces starvation failures that a 4-core box hides completely. Do this before concluding a CI failure is "environmental".
- **Specs say *what* they wait for; `playwright.config.js` says how long.** `expect.timeout` is 20s under CI and 5s elsewhere, so don't pass `{ timeout: N }` to an `expect()` assertion. An assertion's timeout bounds how long the UI may take to get somewhere — it is not a behaviour under test, and a genuinely broken UI still fails on the 60s test timeout. Roughly a hundred hard-coded few-second bounds were what turned a slow runner into a red suite; they are gone, and new ones should not appear. A deliberately long bound for something genuinely slow (the boot-location tests in `09-location`) is fine and stays explicit.
- `toHaveScreenshot()` allows `maxDiffPixelRatio: 0.001`. Even comparing against baselines CI generated itself on the same runner image, canvas antialiasing and font hinting came back ~28 pixels apart on a ~334k-pixel screenshot under load. 0.1% is ten times the headroom that noise needs and still catches any diff big enough to see. The `toHaveScreenshot()` stability timeout is 15s under CI (5s elsewhere) for the same reason.
- The main-push baseline refresh (`update-snapshots.yml`) runs `--update-snapshots=changed`: it rewrites only snapshots that fail the comparison and writes missing ones. `all` re-sampled every PNG's canvas/font noise each push, churning dozens of files and making unrelated PRs show a few pixels of drift. Sub-tolerance drift is left alone on purpose. A PR with merge conflicts keeps its old screenshots until the conflict is resolved.

### CI is the verdict, and the PR is how you get it

**Open the PR as soon as the lead session has pushed the reviewed work, and let its `E2E tests` shards and `Visual
snapshots (mobile)` be the one full run of the suite.** CI only fires on `pull_request` (plus a
push to `main` and a manual dispatch), so a branch pushed without a PR gets no checks at all —
and reaching for `workflow_dispatch` to fix that just means two runs of the same suite on the
same SHA. Open the PR instead.

**Do not run the full `npm run test:e2e` locally as well.** It is ~10-27 minutes that CI is
already going to spend, and it does not settle anything: the two disagree badly and routinely.
This suite has run 3-4 failures in a dev sandbox and 20-25 on a GitHub runner, because the
runner has slower cores and timing-sensitive specs (`beforeEach` waits, animation frames, paint
counts) fail there and nowhere else. A sandbox is just as capable of inventing a failure that
CI does not have: a full local run once reported `12-selected-route`'s "does not twitch once a
second" lurching 568px, purely because something else on the box was saturating the CPU at the
time; it passed on CI and on a re-run.

**Run the specs your change actually touches, and nothing else.** A single spec or a `-g`
filter is seconds, and it is what proves a new test is real — write the test, confirm it fails
against the unfixed code, confirm it passes against the fix. That is worth doing every time;
the full sweep is not.

So, before a PR is done — every time, no exceptions:

1. **After the first implementation push (opened as a draft PR; marked ready once the local review and test gates pass, which starts CI), the lead session reads the CI run for the head SHA.** `actions_list` →
   `list_workflow_runs` filtered to your branch, then `list_workflow_jobs`, then `get_job_logs`
   on each `E2E tests (<project>, shard <n> of <total>)` job and on `Visual snapshots (desktop + mobile)`. Read the
   `N failed / N passed` line and the failure list under it.
2. **Every `E2E tests` shard must be green.** Not "green apart from the environmental ones" —
   green. A warning from `Visual snapshots (desktop + mobile)` is a separate, narrower signal (see below) — it never
   excuses a red `E2E tests` shard, and a red `E2E tests` shard is never explained away as "just
   a snapshot issue".
3. **Never call a failure pre-existing on the basis of a local run.** Establish it CI-to-CI:
   pull the CI failure list for your merge-base commit (the run on `main` for the SHA you
   branched from) and diff the two lists by test name. A failure on your branch that is not on
   that list is yours, whatever it looks like.
4. **Keep local receipts and CI evidence distinct.** State exact local commands/counts as local
   evidence, and the CI run URL/pass-fail counts for the current head as the full-suite verdict.
   A local pass never substitutes for CI. If anything is red, name the failing tests and the
   merge-base CI run that establishes any pre-existing status.
5. **A `Visual snapshots (desktop + mobile)` mismatch is a pixel diff, not a functional regression.** Its
   baseline, actual render and diff are published into the PR description automatically. Review the
   images before merging; the PR branch is never changed by snapshot publication, and the visual
   check reports screenshot differences as warnings rather than failing CI. The PR comparison table and Playwright artifacts remain available for review. After the merge, the main-branch
   workflow regenerates them directly on `main` through the protected-branch GitHub App path;
   that commit starts no run of its own. A new snapshot with no
   committed baseline yet is a warning too: its first render is published as the Actual, with
   "No baseline yet, first render" in the Baseline cell.

If a wait is unavoidable, wait: every E2E and visual shard is sized to take about the same time, and
CI's queueing and setup time comes on top. Reporting a task finished before its CI run exists is
reporting a guess. Two consecutive PRs were once handed over as done on the strength of a
green-ish local run while their CI job was red the whole time.

After opening a PR, keep monitoring it for reviewer feedback and requested changes. After every
push to the PR branch, address actionable feedback, run the relevant tests, push any resulting
update, and re-check the resulting CI and review state. Do not stop working or report the task
complete while the PR is awaiting review or has unresolved requested changes; continue until the
required reviewers have approved it, required checks are green, and no requested changes remain.
If approval is blocked by a permission problem or a decision needed from the user, report that
blocker explicitly.

After each pushed update, wait for the current deploy preview to be available. The final response
for that update must be a useful testing link into the current preview, using a representative
page or flow and including `nuke=true` in the URL (or `&nuke=true` when a query string already
exists). If the preview is unavailable, say so explicitly rather than presenting an unverified
link.

### Screenshots in every PR

Every PR needs at least one screenshot showing the change in the running app, not just prose
describing it — a reviewer should be able to see the result without pulling the branch.
- **UI/visual change:** capture before and after. Start the dev server (`npm run dev`) or drive
  the page with Playwright (`page.screenshot()`), screenshot the affected view, and embed both
  images directly in the PR description.
- **No visible UI effect** (data fix, backend-only logic, test-only, spec-only change): say so
  explicitly in the PR description instead of a screenshot — do not fabricate one.
- A committed Playwright baseline (`test/e2e/__screenshots__/`) is a CI regression artifact, not
  a substitute: it's pixel-exact to the unchanged parts of the page too, so it rarely shows the
  change on its own. Take a fresh screenshot for the PR body even when a baseline also changed.
- **Changed baselines get their diffs in the PR description.** When a PR changes any
  `toHaveScreenshot()` baseline, list every changed snapshot by name and embed its before and after
  images (`![before](...)`, `![after](...)`), each linked to the file at the commit it came from
  (`https://raw.githubusercontent.com/<owner>/<repo>/<sha>/test/e2e/__screenshots__/<name>.png`), so
  no separate hosting is needed. CI fills this section automatically; the **Update Snapshots** workflow
  is only a fallback for branches that are not in a PR.
- **The preview link stays in the PR description.** Keep the Netlify block between
  `<!-- preview-links:start -->` and `<!-- preview-links:end -->`. Leave both markers in place when a
  description is rewritten and never write or copy the block's contents by hand;
  `update-preview-links.yml` regenerates the block on every PR body edit and after each Netlify deploy.

### If the suite is already red when you arrive

Say so, with numbers, in your first report — do not absorb it silently and do not let it become
cover for your own failures. Then either fix it, or get a decision from the user about scope.
Shipping onto a red suite without flagging it is what let the failure count drift upward
unnoticed for a week.

### Changing a shared test helper

A helper like `tiltTo` in `test/e2e/13-tilt-3d.spec.js` sets up the state that every test in the
file then measures. Changing it changes what all of them are looking at, and a change that fixes
the one test you had in mind can silently break another on a viewport you did not run. If only
one test needs different setup, give that test its own helper rather than editing the shared one.
If you do edit a shared one, re-run every spec that uses it, on **every** Playwright project
(`--project=desktop` and `--project=mobile`), and then confirm in CI.

### Completion checklist for every task
1. `node --test test/forest-finds.test.js` passes.
2. The e2e specs your change touches pass locally — that spec file, or a `-g` filter within it,
   not the whole suite. A new test is confirmed to fail against the unfixed code first. Chasing
   a failure CI has and you do not? `CI=1 taskset -c 0-3 npx playwright test --project=<name>`
   reproduces the runner's 4 vCPUs and worker count; use `0,1` to make starvation worse on purpose.
3. Relevant `spec/` file is updated, or reason documented.
4. Create a commit with a good concise description summarising the change.
5. After implementation, the lead session pushes and opens a draft PR (marking it ready once the review and test gates pass) with screenshots of the change in its description (see "Screenshots in
   every PR" above), then confirm every `E2E tests (<project>, shard <n> of <total>)` job is **green on
   your branch**, and review warnings from `Visual snapshots (desktop + mobile)` — per "CI is the verdict"
   above. That PR run is the full sweep; do not also run the suite locally or dispatch CI by
   hand. The task is not finished until `E2E tests` is green, and the report says what CI said.


### Flaky tests

A failure that passes on rerun is a flake to repair, not noise to tolerate. Precedents, not repeated
here: the canvas screenshot flake and `settleMapIconsAndDraw` (above), the 2-worker CI starvation
(above), and the pin-fade test that pressed Back after a fixed number of frames (fixed by waiting
for the fade to reach zero).

- **Record short-lived animations and states in the page.** Install a listener before the action (for
  example `animationstart`) and read what it recorded afterwards, never poll while it runs. Precedent:
  `watchForSheetShake` in `test/e2e/41-nearby-reselect.spec.js`.
- **Record the first failure and keep it:** test ID, project, shard, error signature, run URL, head
  SHA and attempt. A rerun never replaces it.
- **Compare CI-to-CI** against `main` and recent runs by test ID, project and error signature.
- **Rerun only the failed/cancelled jobs, at most once per head** (the lead reruns failed jobs with
  `actions_run_trigger` rerun-failed-jobs). A passing rerun means "intermittent", never "fixed" or
  "unrelated". The job stays open until the PR carries the record defined under "Green" in
  `.claude/skills/team/SKILL.md` section 5 (a cancellation needs only the earlier run URL and the
  rerun result; a test failure also needs the first-failure signature, issue link and dependency reason).
  A second failure on the head is a regression until proven otherwise.
- **One deduplicated issue per intermittent test**, titled `Flaky test: <spec>:<line> <title>`, holding
  the signatures, run URLs and occurrence count. Search first and comment on the existing issue on
  repeats; never file one per PR.
- **Dispatch a fix session every time.** As soon as a test failure is filed as a `Flaky test:` issue, the
  lead starts a new session for the repair (`mcp__claude-code-remote__create_session` in cloud sessions,
  tagged `flaky-test`, with the issue link, first-failure run URL and this section in its prompt) without
  waiting to be asked, and links the issue and the session on the PR. The repair never goes into the PR
  that happened to hit the flake. The new session runs the `/team` playbook on its own branch from
  `main`. If a session for that issue already exists (`list_sessions` with the tag), message it with the
  new occurrence instead of starting a second one.
- **Repair flakes.** On a second occurrence, or when a flake blocks a PR, the lead batches flake issues
  by subsystem into a repair batch through the normal `/team` playbook. Fix the cause: wait on
  observable state instead of fixed frame counts, sleeps or timeouts; settle async loads; remove
  shared-state or CPU-starvation assumptions. Never skip, quarantine, loosen assertions, raise timeouts
  blindly or add blanket retries.
- **Regression proof:** reproduce under constrained CPU with repeated runs (for example
  `CI=1 taskset -c 0,1 npx playwright test <spec> --project=<name> --repeat-each=20`), failing before
  the fix and passing after, with both counts recorded. If it cannot be reproduced, say so and rely on
  the code-level race analysis, labelled unproven.

### Lightweight failure diagnostics

CI retains the first failed attempt’s action/network trace and a final screenshot. Continuous DOM
snapshots and screencast recording are disabled: capturing this canvas app on every Playwright
action added enough observer work to reproduce a keyboard-visibility failure on two CPUs and can
outlast held-request deadlines. Enable full tracing only for a focused diagnosis, not the whole
functional suite. Preserve the original assertions and report instrumentation when comparing runs.
