const fs = require("node:fs");
const path = require("node:path");
const { defineConfig, devices } = require("@playwright/test");

// Escape hatch for sandboxes that cannot reach Playwright's browser CDN
// (cdn.playwright.dev) and so cannot run `npx playwright install`, but do have a
// Chromium build on disk already. Unset everywhere else — local Macs and CI both
// download and use Playwright's own pinned browser exactly as before, so this
// changes nothing about the baseline the committed snapshots were generated
// against. A mismatched Chromium build renders text slightly differently, so
// treat toHaveScreenshot() failures under this var as environmental, not real.
const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8080";

const chromiumExecutablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
const launchOptions = chromiumExecutablePath
  ? {
      executablePath: chromiumExecutablePath,
      // Chromium's own background traffic (component updates, autofill, safebrowsing)
      // goes nowhere behind a sandbox egress proxy and just adds hundreds of rejected
      // connections and retry latency to every run.
      args: [
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--no-default-browser-check",
        "--no-first-run",
      ],
    }
  : {};

// The mobile project's specs.
// Only run specs that have mobile snapshots or mobile-specific behaviour.
// 18 covers the independent marketing homepage on phones as well.
// 13 (3D tilt) is included because tilt is driven by device orientation and only
// ever happens on a phone — the desktop profile would exercise it at a viewport
// shape it never actually sees.
// 10-secondary-screen-camera is included because its pinch and touch camera refit tests are
// phone behaviour.
// Every app screen snapshot file must be listed here too, or its phone baseline is never
// taken: the location-page snapshot was silently skipped on both projects for that reason.
// One entry per line so concurrent PRs adding a spec do not conflict (#959).
const mobileTestMatch = [
  "**/139-route-from-you.spec.js",
  "**/0[12345]-*.spec.js",
  "**/142-map-like-google.spec.js",
  "**/143-3d-navigation.spec.js",
  "**/145-community-3d.spec.js",
  "**/147-station-card.spec.js",
  "**/148-places-panel-entrance.spec.js",
  "**/144-3d-offline.spec.js",
  "**/130-open-from-siri.spec.js",
  "**/93-design-system.spec.js",
  "**/139-veteran-tree-walk.spec.js",
  "**/94-places-close-by-tile.spec.js",
  "**/94-panel-body-spacing.spec.js",
  "**/08-onboarding.spec.js",
  "**/09-*.spec.js",
  "**/119-walk-focus-late-rebuild.spec.js",
  "**/10-secondary-screen-camera.spec.js",
  "**/105-places-load-reveal.spec.js",
  "**/107-nearby-excluded-row.spec.js",
  "**/108-visit-log.spec.js",
  "**/135-arrival-celebration.spec.js",
  "**/136-contribute-coins.spec.js",
  "**/108-town-trees.spec.js",
  "**/138-town-next-trains.spec.js",
  "**/108-town-trees-loading.spec.js",
  "**/108-nearby-outside-search-area.spec.js",
  "**/108-map-recentre-community-far.spec.js",
  "**/109-row-icons-top.spec.js",
  "**/127-settings-ring-centred.spec.js",
  "**/128-nearby-ahead-view.spec.js",
  "**/129-nearby-ahead-hint.spec.js",
  "**/131-town-turn-north-up.spec.js",
  "**/128-town-badge-file-size.spec.js",
  "**/131-open-from-link.spec.js",
  "**/129-phone-beta-fixes.spec.js",
  "**/132-map-never-snaps.spec.js",
  "**/128-christmas-robin.spec.js",
  "**/129-town-entrance.spec.js",
  "**/133-walk-stop-no-scroll.spec.js",
  "**/13-*.spec.js",
  "**/29-cookie-consent.spec.js",
  "**/39-permission-asks.spec.js",
  "**/18-*.spec.js",
  "**/19-search.spec.js",
  "**/27-*.spec.js",
  "**/33-community-verification.spec.js",
  "**/138-explore-folded-panel.spec.js",
  "**/31-public-snapshots.spec.js",
  "**/31-location-page-snapshots.spec.js",
  "**/35-community-snapshots.spec.js",
  "**/136-beta-leaderboard.spec.js",
  "**/137-new-screens-accessibility.spec.js",
  "**/138-report-grouped-closures.spec.js",
  "**/38-screen-snapshots.spec.js",
  "**/76-category-landing-survey.spec.js",
  "**/40-nearby-filter-rail.spec.js",
  "**/41-native-signin.spec.js",
  "**/42-native-signin-settings.spec.js",
  "**/63-boot-deep-link-nearby.spec.js",
  "**/64-town-category-pages.spec.js",
  "**/64-town-category-pub-clusters.spec.js",
  "**/68-town-sheet-walks.spec.js",
  "**/102-pin-a-bit-off.spec.js",
  "**/103-tree-confirmed-moved.spec.js",
  "**/45-camera-origin-ease.spec.js",
  "**/41-nearby-reselect.spec.js",
  "**/43-plaque-sources.spec.js",
  "**/30-plaque-pages.spec.js",
  "**/44-ledger-event-planning.spec.js",
  "**/47-detail-panel-layout.spec.js",
  "**/49-check-proximity.spec.js",
  "**/56-beta-access.spec.js",
  "**/58-beta-snapshots.spec.js",
  "**/65-admin-overview.spec.js",
  "**/66-admin-people-places.spec.js",
  "**/67-admin-map-insights.spec.js",
  "**/62-place-survives-reload.spec.js",
  "**/63-cold-relaunch-place.spec.js",
  "**/62-nearby-missing.spec.js",
  "**/65-high-value-trees.spec.js",
  "**/66-named-tree-story.spec.js",
  "**/67-moved-tree-reported-spot.spec.js",
  "**/65-community-points-hud.spec.js",
  "**/75-nav-bar-motion.spec.js",
  "**/96-screen-transitions-motion.spec.js",
  "**/75-badge-moment.spec.js",
  "**/76-collections.spec.js",
  "**/77-small-touches.spec.js",
  "**/77-landing-rail-url-sync.spec.js",
  "**/65-search-missing.spec.js",
  "**/66-reduced-motion-default.spec.js",
  "**/66-map-free-pan.spec.js",
  "**/67-inspector-title-size.spec.js",
  "**/67-nearby-skeleton.spec.js",
  "**/68-settled-map-render.spec.js",
  "**/69-path-labels.spec.js",
  "**/69-community-panel-transitions.spec.js",
  "**/69-beta-handoff.spec.js",
  "**/68-consent-touch-targets.spec.js",
  "**/69-consent-stage-snapshots.spec.js",
  "**/47-slide-out-header.spec.js",
  "**/71-nearby-category-strip.spec.js",
  "**/73-arrival-moment.spec.js",
  "**/71-admin-navigation-snapshots.spec.js",
  "**/151-admin-usage-snapshots.spec.js",
  "**/72-tree-identification-guide.spec.js",
  "**/90-progressive-enhancement-handoff.spec.js",
  "**/99-loading-states.spec.js",
  "**/73-appearance.spec.js",
  "**/74-contrast-audit.spec.js",
  "**/78-walk-quest.spec.js",
  "**/101-walk-stop-chip-and-coin.spec.js",
  "**/100-walk-title-steady-between-stops.spec.js",
  "**/100-places-nearest-first.spec.js",
  "**/79-town-tabs.spec.js",
  "**/96-town-count-tiles.spec.js",
  "**/80-walks-beta.spec.js",
  "**/97-map-fills-screen.spec.js",
  "**/81-walk-checkpoint-panel.spec.js",
  "**/116-walk-tree-header-static.spec.js",
  "**/105-walk-other-walks.spec.js",
  "**/113-place-no-route-chip-steady.spec.js",
  "**/114-walks-badges-pulse-in-turn.spec.js",
  "**/120-walk-draws-itself.spec.js",
  "**/129-walk-keep-screen-on.spec.js",
  "**/121-walk-recording.spec.js",
  "**/121-walk-lock-screen.spec.js",
  "**/122-nearby-lock-screen.spec.js",
  "**/121-first-load-entrance.spec.js",
  "**/81-section-tabs.spec.js",
  "**/83-panel-header.spec.js",
  "**/84-places-map-labels.spec.js",
  "**/83-section-tabs.spec.js",
  "**/97-top-row-touch-targets.spec.js",
  "**/101-map-detail-live-compass.spec.js",
  "**/99-nearby-settle-once.spec.js",
  "**/102-map-detail-stays-through-moves.spec.js",
  "**/103-install-button.spec.js",
  "**/119-pins-stay-visible.spec.js",
  "**/120-place-era.spec.js",
  "**/121-tree-alerts.spec.js",
  "**/129-walk-sign-arrival.spec.js",
  "**/136-walk-coin-chips-fit.spec.js",
  "**/125-tree-photos.spec.js",
  "**/133-walk-sheet-resize.spec.js",
  "**/134-map-reframes-with-panel.spec.js",
  "**/137-places-map-3d.spec.js",
  "**/138-homepage-forest.spec.js",
  "**/140-add-widget.spec.js",
  "**/141-route-fills-map.spec.js",
];

// The desktop project does not repeat what the phone already runs (this is mainly a phone app). It
// runs every "snapshot:" test, every spec the phone list leaves out, and the tests in phone specs
// that are tagged @desktop (skipped on the phone, a desktop branch or width, mouse hover or wheel,
// the side-panel inspector or top-right nav). E2E_ALL_DESKTOP=1 runs everything on desktop.
// The CLI's --grep and --grep-invert narrow this selection further; they do not replace it.
const globToRegExp = (glob) => new RegExp(`^${glob.replace(/^\*\*\//, "").replace(/\./g, "\\.").replace(/\*/g, ".*")}$`);
const mobileSpecs = mobileTestMatch.map(globToRegExp);
const desktopOnlySpecs = fs.readdirSync(path.join(__dirname, "test", "e2e"))
  .filter((name) => name.endsWith(".spec.js") && !mobileSpecs.some((re) => re.test(name)));
// Playwright greps "<project> <spec file> <titles> <tags>".
const desktopGrep = [
  /snapshot:/,
  /@desktop\b/,
  new RegExp(` (${desktopOnlySpecs.map((name) => name.replace(/\./g, "\\.")).join("|")}) `),
];

module.exports = defineConfig({
  testDir: "./test/e2e",
  // Generates the gitignored /nearby/<category>/ build output once, before any worker starts.
  globalSetup: "./test/e2e/global-setup.js",
  timeout: 60_000,
  // A page drawing the map keeps one core busy and its browser part of another, so on a 4-core
  // machine three workers finish soonest: 146 phone tests took 6.3 minutes with two, 5.2 with
  // three and 5.7 with four. CI still runs two: with three, each of the first three full runs failed on
  // a different test that lost a timing race, and one re-run costs far more than the minute saved. GitHub-hosted runners have 4 vCPUs for a public repository like
  // this one (2 for a private one, where this must drop to 1: too many workers per core
  // stretches the app's boot-and-draw cycle past the waits the specs bound it with, and whole
  // spec files fail together in `beforeEach`). CI runs one Playwright project per runner.
  workers: process.env.CI ? 2 : 4,
  // Shard and schedule by test, not by file. With whole files as the unit, CI's --shard=N/5 put
  // the heaviest spec files together: one desktop shard ran 117 tests for 13 minutes while
  // another finished in under 3. Tests already share nothing but the on-disk build output.
  // CI now plans its shards itself by recorded test duration (scripts/e2e-shard-plan.js); this
  // still lets a shard's workers split a slow spec file between them.
  fullyParallel: true,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],

  // Everything a spec waits on gets more real time under CI, not just screenshots. A runner is
  // slower than a dev machine even with the contention above fixed, and an assertion's timeout
  // is a bound on how long the UI may take to get somewhere -- not a behaviour being tested. A
  // genuinely broken UI still fails, on the 60s test timeout; all a tight bound bought was a
  // red suite on a loaded machine. Specs therefore state *what* they wait for and leave *how
  // long* to this, rather than each hard-coding its own few seconds.
  expect: {
    timeout: process.env.CI ? 20_000 : 5_000,
    // maxDiffPixelRatio, not an exact match: the baselines CI compares against are PNGs CI
    // generated itself on the same runner image, and they still came back 28 pixels apart on a
    // ~334k-pixel screenshot -- canvas antialiasing and font hinting are not bit-deterministic
    // under load. 0.1% leaves better than ten times the headroom that noise needs while still
    // catching any diff big enough to see.
    toHaveScreenshot: { timeout: process.env.CI ? 15_000 : 5_000, maxDiffPixelRatio: 0.001 },
  },

  // Flat, screenshot-name-only path (not derived from the spec file path or
  // test title). Renaming/splitting/moving a spec file must never rename its
  // snapshot files — that turns a real visual diff into an unreviewable
  // delete+create pair in git. The `{arg}` passed to toHaveScreenshot() is
  // the only thing that identifies a snapshot, so it must stay unique
  // project-wide and stable across refactors.
  snapshotPathTemplate: "test/e2e/__screenshots__/{arg}{-projectName}{-platform}{ext}",

  use: {
    baseURL,
    // Animation-specific scenarios explicitly opt back in. Keep ordinary UI
    // assertions and screenshots on the accessible stationary artwork path.
    // This must go through contextOptions: `reducedMotion` is a browser.newContext() option, not a
    // Playwright test option, so a top-level `reducedMotion` (here or in test.use) is silently ignored
    // and the app runs with motion on. Opt back in with
    // test.use({ contextOptions: { reducedMotion: "no-preference" } }) or page.emulateMedia.
    contextOptions: { reducedMotion: "reduce" },
    // Keep first-failure action/network diagnostics without recording the huge
    // canvas app DOM or screencast on every action: that observer work starves
    // 2-core runners and can outlast the account-request timeout.
    trace: process.env.CI
      ? { mode: "retain-on-failure", snapshots: false, screenshots: false, sources: false }
      : "off",
    screenshot: "only-on-failure",
    // Suppress service-worker registration so tests always hit real routes
    serviceWorkers: "block",
    // Pre-decide the cookie-consent banner and mark the informational early-testing notice as
    // already seen, the same way denyGeolocationUnlessGranted pre-decides geolocation. Otherwise
    // a fixed notice overlays unrelated controls and map screenshots on every fresh page load.
    // The dedicated banner spec (test/e2e/29-cookie-consent.spec.js) overrides this per-test with
    // its own storageState to exercise the first-visit behaviour itself.
    storageState: {
      cookies: [],
      origins: [{
        origin: baseURL,
        localStorage: [
          { name: "ff-cookie-consent", value: "granted" },
          // Usage analytics answered (declined): its in-map card stays out of every screen and no
          // usage events are sent from tests. Specs about that question override this.
          { name: "ff-track-v1", value: "0" },
          { name: "ff-early-testing-banner-v1", value: "1" },
        ],
      }],
    },
  },

  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], launchOptions },
      ...(process.env.E2E_ALL_DESKTOP ? {} : { grep: desktopGrep }),
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 5"], launchOptions },
      testMatch: mobileTestMatch,
    },
  ],

  webServer: {
    command: "node server.js",
    url: baseURL,
    // Playwright's service-worker scenarios run on localhost, where the app normally disables
    // the worker for local development. Explicitly opt those browser tests back in.
    // E2E_COMMUNITY_OPEN: specs run with Community on; a spec that needs it off must mock /api/features (a localStorage seed alone is overwritten by the server's answer).
    env: { PORT: new URL(baseURL).port || "80", ENABLE_LOCAL_SERVICE_WORKER: "1", E2E_COMMUNITY_OPEN: "1" },
    // Separate worktrees must never test an unrelated checkout's running server.
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
