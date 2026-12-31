# Epping Forest Finds — AI Session Guidelines

## Spec Synchronisation
Update the relevant spec file(s) with every code change that adds, removes, or alters behaviour.

- `spec/spec.md` — product overview, data sources, UX, features
- `spec/spec-data-fetching.md` — loading, normalisation, AppData interface
- `spec/spec-data-rendering.md` — drawing, interaction, inspector, UI state
- `spec/spec-admin.md` — admin dashboard, tracking data API, Netlify routing
- `spec/spec-native.md` — iOS/Android native wrapper (Capacitor shell, `js/native.js`, native heading/permissions, bundled data + delta updates, store requirements)
- `spec/spec-weekly-report.md` — weekly Epping Forest Ledger report generator (`scripts/report/`)
- `spec/spec-icons.md` — icon registry, icon rendering, generated icon asset requirements
- `spec/spec-community.md` — community verification: report statuses, overlay, outbox, scoring, upstream export (proposed)
- `spec/spec-alpha-access.md` — closed alpha gate, `/` vs `/app` URL split, shared secret link, service-worker navigation scope
- `spec/spec-marketing.md` — positioning, approved phrase bank, marketing homepage at `/`, mailing-list sign-up, social sharing assets
- `spec/spec-issue-workflow.md` — GitHub issue clarification automation (`.github/workflows/issue-clarify.yml`)
- `spec/spec-claude-pr-review.md` — ready-only CI, the mandatory local reviewer receipt, specialist records and the manual merge
- `spec/glossary.md` — product terminology

Update the affected section only; do not pad.

Do not consider a behaviour change complete until the matching spec update is included in the same change set. If no spec update is needed, state the reason in the final response.

A correction to a specific place's real-world facts (it closed, renamed, moved, or is mis-categorised) is a data change, not a behaviour change: fix the data file directly and leave the spec alone. Only touch a spec file when the change alters what the app does or how it is structured — a spec file must never carry a specific place's name, status, or coordinates as documentation. When addressing a reported issue, fix the underlying cause (the data, the code) rather than writing the specific detail into a spec file.

Before finishing any implementation task:
- Check `git diff --name-only`.
- Map changed files to the relevant `spec/` document.
- Update the spec or explicitly document why the change is implementation-only.

## Agent skills

Skills live in `.claude/skills/` (Claude Code) and `.agents/skills/` (Codex). Use them as part of the normal workflow:

- **Non-trivial feature or ambiguous request:** start with `/grill-with-docs` (it uses the repo's `grilling` skill), then `/to-spec`. Specs go into the matching `spec/*.md` file, not only an issue. These and `/implement` only run when typed, so suggest the command to the user instead of skipping the step.
- **Implementation:** `/implement` or `/tdd`. A new user-facing behaviour still needs its BDD test in `test/e2e/`.
- **Bug, failing or flaky test:** `/diagnosing-bugs`; establish CI-to-CI whether a failure is pre-existing (see Testing).
- **Pull request body:** follow `/pr`, but `.github/pull_request_template.md`, the screenshot rules and the preview-links block win where they differ.
- **Throwaway UX/logic experiment:** `/prototype`. Delete the prototype code before committing.
- **Code review:** use independent `reviewer` plus selected risk lenses from `/team`; keep Standards
  and Spec as separate questions without automatically launching another duplicate review team.
- **Wrap-up (optional):** `/retro`.

### Issue tracker

GitHub Issues via `gh`. See `docs/agents/issue-tracker.md`.

### Domain docs

Glossary and decisions live in `spec/`, not `GLOSSARY.md`/`docs/adr/`. See `docs/agents/domain.md`.

## Team of agents

Any change to the app or website (code, markup, styles, icons, tests, specs or `data/**`) starts with
the `team` skill via the Skill tool; it is the default workflow, not an optional one. Only read-only
questions skip it. Use the lead's `/team` playbook for a coherent batch of related work. A branch and
PR represent the batch, not necessarily one issue. Include associated specs, tests and review fixes
together; separate unrelated, independently deployable or incompatible-risk changes. The user can authorize an overall
batch once; do not ask again for its routine subtasks. Serialize hot-file changes within the batch.

The definitions in `.claude/agents/` are short-lived custom subagents. The
`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` setting enables persistent team capability; it does not
create a team or turn each subagent call into a teammate. Use persistent teams only when independent
long-lived work needs direct coordination. Use Sonnet for judgment and Haiku for bounded execution;
agent frontmatter sets the normal model and turn budget. Escalate for a concrete unresolved problem.

- `implementer`: a scoped code/test/spec part of the batch; commits locally, never pushes.
- `data-curator`: place-fact correction in the authoritative data source and regenerated outputs, including each place's sourced `era` (`plaque.era` and top-level `era` in the folklore dataset, `data/landmark-corrections.json` and `data/local-landmarks-historic.geojson` for OSM historic features). An implementer changes how the era is shown (`spec/spec-data-rendering.md`, "Place era badge"), never its facts; `test/era-data.test.js` guards the data's shape.
- `reviewer`: independent correctness, state-transition regression and test-contract review.
- Conditional reviewers: `security-reviewer` for auth, endpoints, uploads, private data and privileged
  workflows; `offline-reviewer` for caching, fetch/failure paths, outbox and native parity;
  `performance-reviewer` for frame/startup/payload risks; `progressive-enhancement-reviewer` for
  the no-JS to JS handoff (generated pages, initial markup, boot/first render, script order),
  running the existing focused no-JS/boot specs when the lead grants it the browser slot;
  `transition-reviewer` for continuity between app states (screen/panel slides, selection, routes,
  rail and list patches, the accompanying camera move), on the same browser-slot terms;
  `snapshot-reviewer` whenever a change adds or alters a screen or a screen state (loading, empty,
  error, success, signed in/out and the like), to confirm each one has a `"snapshot: ..."` test that
  reaches it on both projects;
  `seo-reviewer` for search optimisation of the public landing pages (titles, descriptions,
  canonicals, headings, structured data, social tags, sitemap/robots and crawl paths), read-only and
  static, leaving ranking claims `needs-verification`;
  `history-reviewer` whenever a change adds or alters a historic fact or date (plaque, heritage or folklore
  text in `data/**`, or history stated in copy), read-only, checking claims against cited and public
  sources and leaving unconfirmed ones `needs-verification` (locally it can search the web; the
  on-demand CI run has no web tools, so it checks source support and consistency only);
  `apple-reviewer` for App Store rules on native, permission, account, data, reward and
  community changes, and as a whole-app readiness audit before a submission, with proposals for Apple
  features worth adding (the on-demand CI run has no web tools, so it marks guideline claims it cannot
  read `needs-verification`);
  `accessibility-reviewer`, `design-reviewer` and `ux-reviewer` when their specific risk changes.
  Do not launch every specialist for every edit.
- `test-runner`: validates receipt provenance and coverage, executes missing or invalid checks and
  reports counts. It does not repeat identical valid checks merely to produce another report.
- `pr-steward`: single post-push repair coordinator. It returns every edit/conflict resolution through
  the lead's review/test gates and resolves only verified bot findings after current-head checks.
  There is no PR-level AI reviewer. The `reviewer` runs locally on every head, in full scope (see
  `docs/agents/review-contract.md`, "Mandatory local review"). The owner merges by hand after checking the
  preview and a green ready gate. Nothing in the repository approves or merges a PR, and agents never merge.

The lead dispatches; subagents report back without spawning. Default implementation goes through
these roles when available. If the agents are unavailable, say so and perform the authorized work
through available tools. Review before pushing, including later fixes and conflict resolutions.

Use one task branch/worktree from `origin/main` per batch, named `claude/<title-slug>` from the batch
title that is also the PR title and the Claude Code session title (`/team` section 1). Sequential scoped agents may share that
batch worktree with exclusive ownership; concurrent agents must own disjoint files and use separate
worktrees when isolation is needed. Never edit the same hot file concurrently (`app.html`,
`js/app.js`, `sw.js`, `spec/*.md`, `test/forest-finds.test.js`). Do not stack on an open PR.
The lead alone assembles/reviews the aggregate delta, pushes the batch as a draft PR once implemented and checked, and, at the end of every batch turn, either marks it ready (local gate plus CI green on the exact ready head) or records the named blocker on the PR and leaves it draft.

The lead supplies immutable base/head SHAs, branch/worktree, requirements, file ownership, relevant
spec headings, risk triggers and test/artifact paths. Reports name findings, reviewed SHA and evidence;
use `docs/agents/review-contract.md` for the shared format, receipt validity and rerun rules. After
fixes, rerun affected lenses and tests based on dependencies; architecture/shared-contract changes
or uncertain impact require the full selected review set. Stop after five unsuccessful repair rounds.

Use `node scripts/pr-status.js <PR> --state /tmp/<batch>-pr-state.json` for compact status deltas;
wake the steward only for an actionable change, not unchanged pending checks.
Read failure logs selectively. If subscriptions are unavailable, use supported bounded waits and say
so. Never claim completion while required checks, actionable findings or the local `reviewer` receipt remain open.

## Design system

UI is built only from the design system: the `/design-system/` page (`design-system/index.html`, `.js`, `.css`) and the shared tokens and classes it showcases (tokens at the top of `css/base.css`).

- Reuse an existing shared component/class before writing new CSS.
- Use tokens only: `--space-1..5` for padding, margin and gap; the colour and radius tokens; `--motion-fast/base/slow` and `--ease-*` for timing. No new hard-coded hex/rgb colours, off-scale px spacing or ad-hoc durations/easings.
- A genuinely new shared component or token is added to `design-system/index.html` and the relevant catalogue JS in the same change.
- `test/design-system.test.js` counts hard-coded colours, off-scale spacing and raw durations in `css/*.css` (not `admin.css`) against `test/design-system-baseline.json`. Counts may only go down; after removing violations run `UPDATE_DESIGN_BASELINE=1 node --test test/design-system.test.js` to lock them in.
- The `implementer` cites the design-system components and tokens it reused. The lead selects the standalone `design-system-reviewer` for any CSS or markup change touching shared components or another concrete shared-system risk. It checks tokens, reuse, component/catalogue parity, shared variants and icon/asset contracts. The separate `design-reviewer` judges visual hierarchy, appearance and brand presentation; select both only if both risks apply.

## Marketing and app surfaces

- `index.html` (marketing homepage, `/`) and `assets/home/**` are a separate surface from the app (`app.html`, `js/**`, `css/**`). Marketing must not import app CSS/JS or reference app icons at runtime; small brand assets are independent copies in `assets/home/`. One approved exception, the homepage's 3D forest (`/data/places-map/**` and `assets/home/forest-3d.js`), is set out in `spec/spec-marketing.md` §5.
- `/`, `/app`, `/reports/`, `/terms.html`, and `/api/subscribe` are the integration contract between the two surfaces.
- `assets/home/**` is outside the app cache and the app-release workflow's watched paths — marketing-only edits need no app cache/version bump; app changes retain the cache-release rules below.

## Project Structure
- `index.html` — the public marketing homepage at `/`. Static content, its own `assets/home/` styles, scripts and images, no app code (bar the 3D forest exception above)
- `assets/home/story.js`, `story.css` — the homepage's scroll story; `forest-3d.js` is its built 3D bundle (never edited by hand); `scripts/build-home-story.js` writes the story's figures and files (`spec/spec-marketing.md` §4, §5)
- `app.html` — the map application, served at `/app`. Markup only: head tags, DOM skeleton, and the `<script src>` list. No logic, no inline `<script>` body
- `netlify/edge-functions/alpha-gate.js` — closed alpha gate on `/app` (see `spec/spec-alpha-access.md`)
- `netlify/edge-functions/native-cors.js` — CORS on `/api/*` for the native app's two WebView origins only (see `spec/spec-native.md`)
- `js/native.js` — native capability layer, loaded first: the only client file that knows about Capacitor (see `spec/spec-native.md`)
- `js/widget-state.js` — tells the iPhone widget the saved filters, visits and walk under way (does nothing elsewhere); the stores call `widgetStateChanged()` when they write. Loaded before `app.js` (see `spec/spec-native.md` "iPhone widgets")
- `native/` — Capacitor shell for the App Store / Google Play: its own `package.json`, `scripts/sync-www.js` (allowlisted bundle of the client), committed `ios/` and `android/` projects; the iPhone widget extension is `ios/App/EFFWidgets` and its data is built by `scripts/build-widget-data.js`; the expanded tree alert is `ios/App/EFFNotification`
- `netlify/functions/subscribe.js` — mailing-list sign-up endpoint for the homepage
- `js/app.js` — application state, boot sequence and wiring (compass, camera, canvas, boot-time handlers). Loaded last, after every other `js/*.js`
- `js/entrance.js` — the first-load entrance on Nearby (spec-data-rendering.md, "First-load entrance") and on the Places panel ("Places panel entrance"): a blocking `<head>` script; `js/app.js` cues the map part and `js/renderer.js` reads the pin, ring and ripple progress
- `js/shared.js` — helpers both the app and the admin page use (`escapeHtml`, `clamp`, the GeoJSON coordinate walkers). Loaded first
- `js/ui.js` — shared UI builders: the element helper (`uiEl`), the banner card (`uiBannerCard`), the modal card and its keyboard behaviour (`uiModalCard`, `uiModalBehaviour`), the Nearby loading skeleton (`uiNearbySkeletonHtml`, `uiNearbySkelListHtml`), the empty screen (`uiEmptyStateHtml`) and confetti (`confettiPieceEl`, `confettiColours`, `walkConfettiBurst`). Loaded after `shared.js`
- `js/permission-asks.js` — the consent and permission prompts (location, analytics, motion, the first-visit card). Loaded before `app.js`
- `js/tree-guide.js` — the tree "How to identify" card: the `TREE_GUIDES` species data (names, cues, photos and credits, links), the photo viewer, the open/close and scroll-hold animation, and the species lens helpers (`treeGuideFor`, `treeGuideSpeciesTrees`). Loaded before `app.js`
- `js/tree-photos.js` — "Your photos" on a veteran tree's page: the section, the camera and photo dialog and the device-only photo store (spec.md "Tree photos"); shares in the app through `Native.shareFile`. Loaded before `app.js`
- `js/map-search.js` — map search: the search index, ranking and results. Loaded before `app.js`
- `js/router.js` — URL routing: screen routes, hash and history entries, query-string arrivals. Loaded before `app.js`
- `js/native-index.js` — the walk list and Spotlight entries the iPhone app hands to Siri (spec/spec-native.md "Siri, Shortcuts and Spotlight"); no-op outside the iPhone app. Loaded before `app.js`
- `js/location-smoothing.js` — GPS smoothing: fix ingestion, the glide that eases the You marker toward the newest fix, and the heading-up camera that follows it while it glides. Loaded before `app.js`
- `js/tilt.js` — tilt camera state and geometry, and the 3D ground projection. Loaded before `app.js`
- `js/event-alert.js` — nearby-event proximity check and banner. Loaded before `app.js`
- `js/heads-up.js` — heads-up ordering of the nearby list (skipped while a town category is showing). Loaded before `app.js`
- `js/nearby-ahead.js` — the ahead view: which finds Nearby shows with a live compass (`chooseAheadFinds`, pure), when it chooses again, and the ease into and out of the view. Loaded before `app.js`
- `js/ahead-hint.js` — what the ahead view leaves out: the pill beside the dot (`#aheadHint`) and the Nearby list's line about filters hiding something closer. Loaded after `nearby-ahead.js`
- `js/section-tabs.js` — the one shared tab strip (forest Nearby | Places | Walks, town About | Nearby | Walks) (`sectionTabsMarkup`, and the one tab-switch slide `installSectionTabSlide`), called by `townTabsMarkup`, the forest panel, the forest-wide Nearby screen and `/walks`; the homepage mirrors it in `assets/home/home.css`. Pure; loaded before `towns.js`
- `js/towns.js` — the pure town rules shared by the app and the build (`require`d by `scripts/lib/towns.js`, `scripts/lib/town-categories.js` and the generators): point-in-border (`townForPoint`), the town category definitions, paths, wording, markup builders (breadcrumb, tab strip, About, explore and neighbour links, sheet line), the place index (`townPlaceIndex`), the Places list's nearest-first order (`townsNearestFirst`, `nextTownAnchor`), and the registry of towns the app has loaded (`setLoadedTowns`). No DOM, no network. Loaded before `app.js`
- `js/walks.js` — the walks the app has loaded (`data/walks.json`), their ordering by start distance, stop and place matching, and the walk card, thumbnail and progress-ring markup, and what the card entrance adds to a route (`prepareWalkRoute`); otherwise pure. A walk's drawn line is `walkRoutePieces` (the route split at `routeGaps`): a leg with no walkable route is a gap, never a straight line, and a walk with no route draws no line. `scripts/compute-walk-routes.js` writes `route`, `routeGaps` and `km` and refuses connectors across buildings (`makeConnectorBlocked`). Loaded after `towns.js`
- `js/walk-progress.js` — the device-only walk progress store (`ff-walk-progress-v1`): `markStopReached`, `markWalkComplete`, `progressFor`, `resetWalk`; pure over an injectable storage. Loaded after `walks.js`
- `js/town-sheet.js` — the town sheet's context and header markup (`townSheetContext`, the `townSheet*Html` helpers) and the town picker, the towns map (`openTownPicker`, `dismissTownPicker`, `closeTownPicker`, `chooseTown`); its document and history listeners are registered by `app.js` (`wireTownPickerEvents`). Loaded before `app.js`
- `js/places-town-still.js` — a blocking `<head>` script: the still picture of a town, up from the first paint of its page where the 3D map is going to be used, with the numbers of those pictures and the check of what the device can draw, which `js/places-map.js` takes over (spec-data-rendering.md "A town from the page's first paint")
- `js/places-map.js` — the 3D Places map's app side (spec-data-rendering.md "3D Places map"): whether to use it, loading `js/places-map-3d.js` (the generated engine bundle), which screen it shows on, the 2D map's part (no painting while covered, a category's pins on the raised town, pins hidden under monuments, taps on a town's map), Places' own sheet on a phone (the peek), and the still pictures that stand in for the forest until it is ready, flat before the opening and standing otherwise (`scripts/render-places-map-stills.js` draws them and writes their numbers there, those of the towns in `js/places-town-still.js`). Loaded before `app.js`; runs nothing until the app draws
- `js/nav-3d.js` — 3D navigation: its Settings switch, the flag, and what the pointer button is for it (spec-data-rendering.md "3D navigation"). Loaded after `places-map.js`, before `app.js`
- `js/places-map-offline.js` — saves the 3D map on the phone (its base set while 3D view is on, all of it once 3D navigation is switched on by hand or Save now is pressed), and the latter's line in Settings (spec-data-rendering.md "The 3D map saved for offline"). Its list, `data/places-map/offline.json`, is written by `npm run build:places-map`. Loaded after `nav-3d.js`, before `app.js`
- `js/tfl-live-trains.js` — real Central line trains for the 3D Places map: asks TfL while it is on screen (spec-data-rendering.md "3D Places map"). Loaded before `places-map.js`; does nothing until started. The homepage's bundle has it built in for the board of Leytonstone station only (`places-map/src/story/station.js`)
- `js/town-trains.js` — "Next Central line trains" on a town page, fed by the trains' poller through `js/places-map.js` (spec-data-rendering.md "Next trains on a town page"). Loaded before `places-map.js`; `app.js` wires it to the panel
- `js/tfl-live-buses.js` — the same for buses on ten TfL routes, with the trains' poller; loaded after `tfl-live-trains.js`
- `js/transit.js` — the panel for a bus, a stop or a train, and the countdown of departure times; loaded after `tfl-live-buses.js`, wired by `js/places-map.js`
- `js/tfl-sample-arrivals.js` — made-up trains and buses for those pollers on preview deploys opened with `?sample=live`; does nothing on any other host. Loaded before `places-map.js`
- `js/town-entrance.js` — the once-per-session town entrances: the towns map boundary and names, the town header crest swing and the About count-up; any input finishes them. Pure pose maths, unit-tested by `test/town-entrance.test.js`. Loaded before `app.js`
- `js/walk-screen.js` — the walk screen (`walkScreen`, `walkScreenHtml`, `renderWalkScreen`, `openWalk`): stop and checkpoint actions, checkpoint loading, walk map framing and its click handling. Loaded before `app.js`
- `js/walk-recording.js` — recording a walk for Apple Health on the walk screen (the record button, the Recording row, the "Walk recorded" card and their actions), empty without `Native.walkRecorder`. Loaded before `walk-screen.js`; `app.js` calls `wireWalkRecording()`
- `js/walk-snapshot.js` — the description of a walk in progress for its lock-screen card (`walkSnapshotFor`; `buildWalkSnapshot` is pure): stops and tree checkpoints in journey order, which are reached or verified, and coins; never the reader's position. Loaded after `walk-screen.js`, before `walk-lockscreen.js`
- `js/watch-destination.js` — the place being navigated to: sent to the Apple Watch with its name, position and icon key, and described for the widget and lock screen (`guideDestination`); inert outside the app shells. Loaded before `app.js`
- `js/walk-lockscreen.js` — walk on the iPhone and Android lock screen: the consent sheet (`openLockScreenSheet`, shared with the nearby card), the walk screen row, starting and stopping, and merging the native check-ins. Does nothing without `Native.walkActivity`. Loaded after `walk-snapshot.js`, before `app.js`
- `js/nearby-lockscreen.js` — what is near you on the iPhone and Android lock screen when not on a walk: when to ask, the Settings switch, the trees, places and walks handed to the native side, and start/stop/resume. Loaded after `walk-lockscreen.js`, before `app.js`
- `js/walk-share.js` — the walk share dialog (`openWalkShare`) and the inert lock on the page behind it. Loaded before `app.js`
- `js/walk-confetti.js` — the tap point the walk check-in confetti (`walkConfettiBurst` in `js/ui.js`) bursts from (`wireWalkConfettiPoint`). Loaded before `app.js`
- `js/settings.js` — the Settings screen: markup, rows and handlers. Loaded before `app.js`
- `js/arrival-story.js` — the one or two lines told on arriving at a plaque, veteran tree or walk stop (`plaqueArrivalStory`, `treeArrivalStory`, `walkStopArrivalStory`); pure, "" when there is nothing true to say. Loaded before `tree-alerts.js`
- `js/tree-alerts.js` — iPhone locked-phone tree and plaque alerts: the opt-in row under the Settings reminder switch, the targets sent to the native plugin and opening a tapped alert (spec-native.md "Tree alerts"); inert without `Native.treeAlerts`. Loaded before `app.js`
- `js/report.js` — the Report screen: form, photo handling, send-or-queue and location-issue reports. Loaded before `app.js`
- `js/points-currency.js` — the one place for the name ("coin") and icon of the points currency; loaded before `community.js`
- `js/haptics.js` — the one shared haptic helper (`appHaptic`); loaded before `community.js`
- `js/arrival.js` — arrival moment rules, the arrival line and the one-shot celebration (pin hop, ripple, leaves). Loaded after `points-hud.js`, before `app.js`
- `js/community-leaderboard.js` — the beta testers' leaderboard section on the Community screen (fetch, states, redraw of that section only). Loaded after `community.js`
- `js/points-hud.js` — the nav's signed-in face on the Community tab, the points total badge on it and the points celebration (the leaf pop and the treasure coin, then the count-up); pure helpers plus the DOM wiring. Loaded after `community.js`, before `app.js`
- `js/sunset.js` — the Nearby sunset line: `sunsetTime` (standard solar calculation for the Forest centre) and `sunsetLineText`; pure. Loaded after `arrival.js`, before `adventure.js`
- `js/badge-moment.js` — the new-badge and rank-up card: the pure `badgeMomentStep` decision, the per-account record of what was celebrated, the modal card, share and confetti (its own burst plan, in the points HUD's piece look). Loaded after `points-hud.js`, before `app.js`
- `js/christmas-robin.js` — the Christmas robin on the Nearby and Places panels: the 24 December to 5 January season, the button and artwork, the one-off snow (`syncChristmasRobin`). Loaded before `app.js`
- `js/loader.js` — data fetching, parallel fetch, normalisation triggers
- `js/routing.js` — walkable road/path graph builder and pathfinding for the selected-route line (pure, no state/DOM access)
- `js/normalize.js` — data normalisation utilities
- `js/categories.js` — filter groups, place classification (`matchesPlaceFilter` and its `is*Category` predicates), tag builders, emoji/color maps (no DOM dependency)
- `js/renderer.js` — canvas draw loop
- `js/inspector.js` — inspector panel, detail views, overview HTML
- `js/nav.js` — navigation, camera helpers, gate/fade utilities
- `js/tracker.js` — user consent, location/click tracking, offline queue
- `css/` — stylesheets; reuse existing classes before adding new ones
- `spec/` — product specs (keep in sync)
- `data/` — offline GeoJSON/JSON datasets
- `data/tracking/` — local NDJSON tracking storage (gitignored)
- `scripts/` — data regeneration scripts (Python/Node)
- `scripts/session-start.sh` — idempotent session bootstrap (installs deps, resolves `PLAYWRIGHT_CHROMIUM_EXECUTABLE`); registered as a SessionStart hook in `.claude/settings.json`
- `admin.html` / `js/admin.js` / `css/admin.css` / `js/admin-insights.js` (pure Overview metrics) — analytics dashboard behind Auth0 sign-in (ADMIN_SUBJECTS allowlist)
- `netlify/functions/track.js` — Netlify serverless tracking endpoint (POST events, GET admin data)
- `netlify.toml` — Netlify build config and redirects (update when adding API routes)

## Technical Constraints
- Vanilla HTML/CSS/JS only — no client build step, no external JS dependencies.
- Mobile performance is a priority.
- **Current cache-marker policy: never edit `js/app-cache-version.js` or `js/data-cache-version.js` by hand.** `.github/workflows/cache-version-bump.yml` owns both files. After a qualifying merge to `main`, its dedicated GitHub App increments only the relevant marker(s) and triggers the Netlify release build hook. Agents must not add marker changes to a PR, resolve a conflict by changing a version number, or use `WEEKLY_LEDGER_PAT` for this flow. App changes (`app.html`, app shell CSS/JS, `sw.js`, the manifest or icon) move the app marker; `data/**` moves the data marker. `index.html` is marketing and must not move the app marker.
- Historical cache incidents live in `docs/agents/cache-incidents.md`; those superseded workflows and conflict instructions are not current policy.
- **Loopback local dev (`node server.js` / `npm run dev`) skips the service worker.** `setupPwa()` unregisters any old local registration and refreshes read directly from the dev server. Tunnelled development and explicit browser-test opt-ins still use `server.js`'s injected `self.__DEV__ = true` flag and the worker's network-first strategy. Don't try to “fix” stale local testing by bumping `CACHE_NAME` by hand — that's a CI concern; if a tunnelled or opt-in run is stale, check the dev-flag wiring in `server.js`/`sw.js`. `injectDevFlag()` also prefixes the served `CACHE_NAME` with `dev-` (e.g. `forest-finds-dev-v274`), so the Settings “About” version display and any bug-report `appVersion` are visibly local rather than a frozen release number.

## Testing and completion

- Tests execute behavior; never mirror implementation formulas, grep source text as behavior tests,
  weaken an assertion to get green, or skip missing preconditions. Prove regression tests fail on the
  unfixed code (or a relevant mutant), then pass on the fix.
- Finish with a full unfiltered `npm run test:unit`; run the other Node/Python suites covering changed
  modules. New user-facing behavior requires a matching BDD journey in `test/e2e/`.
- Run only affected E2E specs/projects locally. CI on the PR is the one full browser sweep. Shared
  helper changes require all dependent specs on every affected project. Use state waits, not sleeps.
- Test and review evidence belongs to an exact commit and environment. See
  `docs/agents/review-contract.md` for reusable receipts and when a rerun is required.
- Inspect every required check for the current head SHA and the visual artifacts. A red E2E shard
  remains a failure; a visual mismatch requires a current-head decision. Compare failing test IDs,
  project and error signatures CI-to-CI before calling any failure pre-existing. A passing rerun
  establishes intermittency, not that the PR is innocent.
- "Green" CI, waiting-state ownership, the no-CI rule, description/visual reconciliation and base
  staleness are defined once in `.claude/skills/team/SKILL.md` section 5.
- A periodic open-PR sweep follows up PRs whose lead session ended; it only reads, edits the sticky
  `<!-- ready-gate -->` comment in place, resumes follow-up work through the lead and marks ready, never pushes, approves or merges. See `.claude/skills/team/SKILL.md` section 7.
- A PR's in-scope work is finished without prompting; follow-up work found along the way is
  done straight away in the same PR, with an issue only for an owner decision. See `.claude/skills/team/SKILL.md`
  section 5a.
- After a PR merges, its lead session does any remaining follow-up as one immediate PR from `main` and archives
  itself once it has merged. See `.claude/skills/team/SKILL.md` section 8.
- A check run on a head records the workflow version that ran on that head, so a failure on an old
  head may come from an earlier workflow. Re-run after the fix reaches main, and never treat it as a
  current defect without reading its log. `.github/workflows/ready-gate.yml` runs when CI completes on a ready PR
  and, if a required check is red, or missing once CI finished on the live head, leaves it ready and reports the outstanding checks in a PR comment (it never converts to draft); a check still pending leaves the PR alone until that run completes.
  CI skips main pushes that only touch the cache-version files or screenshot baselines, and a newer main push replaces a main run still waiting to start, so a red main run can come from any commit merged since the last finished main run, not only its own. The guard matches check runs
  by name and is advisory. The real boundaries are branch protection and the owner's manual merge. It never approves, labels or merges.
  It posts its comment with the workflow token and never fails the job if that comment cannot be
  posted; the blockers are also in the job summary.
- Flaky tests: preserve the first failure, rerun failed jobs once per head, file one deduplicated
  issue per test, start a separate fix session for each new flake without being asked (never fix it
  inside the PR that hit it) and repair flakes; never skip, quarantine or loosen. See
  `docs/agents/testing.md` "Flaky tests".
- Unit evidence is local until confirmed by CI. Do not describe a task as complete while checks,
  actionable findings or the local `reviewer` receipt remain outstanding. Waiting on a person is a
  named waiting state, not a reason to busy-poll or claim completion.
- No agent edits cache markers or committed screenshot baselines. CI publishes baseline/actual/diff
  artifacts and owns canonical baseline regeneration after merge. Distinguish screenshot mismatches
  from launch, boot, setup, assertion and timeout failures.
- Before handoff: map the diff to specs, commit on the task branch, pass local gates, push and open a
  PR. Reconcile feedback and CI after every push. Leave the preview-links markers in place and never hand-write the block (`update-preview-links.yml` regenerates it). Wait for the
  current preview and give a representative testing URL containing `nuke=true`; explicitly report
  when unavailable. Visual changes need before/after evidence; nonvisual changes state why none is needed.

Detailed commands, snapshot rules, CI diagnosis and screenshot evidence:
`docs/agents/testing.md`. Read its relevant section before changing tests or preparing a PR.

## Code Quality
- Separate concerns strictly per the project structure above.
- Reuse existing CSS classes before adding new ones.
- No logic in `app.html`: it is markup and `<script src>` tags only. Boot and wiring live in `js/app.js`.
- UX quality bar: this should feel like a polished, professional product.
- Optimise for token efficiency: short, precise edits over large rewrites.

## Pull requests (every agent, every PR)

Every pull request, whichever agent opens it, follows `.github/pull_request_template.md` and these rules:

- **Description:** keep it concise and easy to scan. Lead with who benefits, what changes for them, and why it matters; include implementation details only to explain an impact or risk. Provide repeatable testing steps with expected results and a short, change-specific checklist of areas to check. Remove optional sections and checks that do not apply, and state any testing gaps.
- **Visual changes:** when a PR changes any `toHaveScreenshot()` baseline, list each changed snapshot by name in the PR body and embed its before and after images as Markdown images (`![before](...)`, `![after](...)`). Link each image to the file at the commit it came from, for example `https://raw.githubusercontent.com/<owner>/<repo>/<sha>/test/e2e/__screenshots__/<name>.png`, so the images need no separate hosting. Take them from the CI `Visual snapshots (desktop + mobile)` artifact or from the committed baselines before and after the change.
- **Baselines:** every PR run publishes each changed snapshot's committed baseline, actual render and diff to the `visual-diffs` branch and writes them into a `### Visual review` section in the PR description, with per-device counts (changed, added screenshots, flaky, failed captures, passed, skipped), before and after thumbnails for each changed screen with pixel diffs collapsed under After, failed captures and new screens. Snapshot publication never commits into the PR branch, so binary baselines cannot conflict between feature branches. After a source change reaches `main`, the `Update Snapshots` workflow regenerates the canonical files and commits them directly to `main` through the protected-branch GitHub App path. That commit starts no CI run of its own; the next code change on `main` or in a PR is compared against the new baselines.
- **Preview link:** keep the Netlify block between `<!-- preview-links:start -->` and `<!-- preview-links:end -->` in the PR body. Leave the markers in place and never write or copy the block's contents by hand; `update-preview-links.yml` regenerates the block on every PR body edit and after each Netlify deploy.
- **Specialist review:** keep the template's `Specialist review` table in every PR body you write or rewrite, updating status, reviewed SHA and verdict. Never replace the template with a custom layout that drops it.
- **Review risk label:** every PR carries one of the `risk:high`, `risk:medium` or `risk:low` labels, rated from how likely the change is to alter what users see or do (`spec/spec-issue-workflow.md`). No table in the PR body.
- **Lifecycle:** push the PR as a draft as soon as the batch is implemented and committed, so the Netlify preview deploys; drafts run no CI, and CI starts when the PR is marked ready. Every batch turn ends with exactly one recorded outcome: gate satisfied, so mark ready (`gh pr ready` or `update_pull_request` with `draft: false`); or gate open, so update the sticky `<!-- ready-gate -->` PR comment (found via `pull_request_read` method `get_comments`, created with `add_issue_comment` recording the comment id, edited in place via `update_issue_comment` with that id, never one per push; content in `.claude/skills/team/SKILL.md` section 5) naming the single blocker or waiting state (open finding, "CI pending on <sha>", "CI failed <job>") and leave it draft. Never leave a draft PR with no stated reason. The gate is the local gate plus CI on the ready head: a full-scope `reviewer` receipt on the aggregate head with no open blockers/majors, required local verification complete, and unit, E2E and visual jobs green on the exact head. Never mark ready while local reviews or local verification are open. Re-draft is unavailable through the GitHub MCP tools in cloud sessions, so a ready PR stays ready during repairs and the open findings are the named blocker.
- **Spec and tests:** follow the Spec Synchronisation and Testing sections above.
