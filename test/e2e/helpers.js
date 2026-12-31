const { test, expect } = require("@playwright/test");
const cowFixture = require("./fixtures/cows.json");
const { gotoWithStallReport } = require("./goto-stall-report");

// A real tree from the dataset used across selection tests
const FIXTURE_TREE = {
  tagNumber: "11383",
  recordNumber: "17338",
  commonName: "English Oak",
  latinName: "Quercus robur",
  // Trees are keyed by record number, prefixed so the key cannot be read as the old
  // id/tag-based one (see "Tree identity" in spec/spec-data-fetching.md). Tag 11383 and
  // record 11383 are two different real trees, which is exactly why the prefix exists.
  hashKey: "r17338",
  legacyHashKey: "11383",
};

// The places load from data/boot-places.json, a build of the landmark, folklore and business-slugs files
// (spec/spec-data-fetching.md "First-screen places file"). A spec that serves its own fixture for one of those source
// files expects the app to read it, so it calls this: the boot file answers 404 and the loader takes the source-files
// path, which is also what runs when the boot file is missing. Events are not baked into the boot file and need nothing.
async function useSourcePlaces(page) {
  await page.route("**/data/boot-places.json", (route) => route.fulfill({ status: 404, body: "" }));
}

/**
 * Set localStorage before the app boots so onboarding is skipped.
 * Must be called before page.goto().
 */
// On a phone /places/ opens with its sheet folded to the title and tabs: a spec about the list of places opens it first.
async function openPlacesList(page) {
  await page.locator("#inspector.places-sheet").waitFor();
  if (await page.locator("#inspector.minimized").count()) await page.locator("#inspectorDragHandle").click();
  await page.locator("#inspector .town-row").first().waitFor();
  await page.waitForFunction(() => !document.getElementById("inspector").getAnimations().length);
}

async function skipOnboarding(page) {
  // The page's `load` waits for every subresource, and the Google tag is a third-party request no test controls:
  // a CI connection that stalls there holds `load` (and so page.goto) until the test times out. Answer it
  // locally. This is a context route, so a spec's own page route for the tag (the cookie-consent spec) wins.
  await page.context().route("**/www.googletagmanager.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  await page.addInitScript(() => {
    localStorage.setItem("forest-finds-onboarding-v1", "done");
    // The native app's one-time sign-in card (js/beta-notices.js) floats over the map: specs about something else
    // behave like an install that has already answered it. 42-native-signin-card.spec.js sets __ffSigninCardOn first.
    if (!window.__ffSigninCardOn) localStorage.setItem("ff-native-signin-card-v1", "1");
    // The Nearby rail starts folded on a first visit. Most specs exercise the unfolded rail, so they start with the
    // reader having unfolded it (the v2 key's "0"), unless a spec stored its own choice or asked for the first-visit
    // default by setting window.__ffFirstVisitRail in an init script registered before setup().
    try {
      if (!window.__ffFirstVisitRail && localStorage.getItem("forest-finds-rail-collapsed-v2") === null) localStorage.setItem("forest-finds-rail-collapsed-v2", "0");
    } catch {}
    // The new-badge moment (js/badge-moment.js) is a modal card: a first check made in a spec about something else
    // must not be covered by it. Specs using this helper therefore do NOT exercise the card; they behave like a
    // long-standing user who has already been congratulated on everything. 75-badge-moment.spec.js owns the card's
    // behaviour and sets __ffBadgeMomentOn before this runs, so it sees a device that has celebrated nothing.
    // The record is per account (communityScoped) and the specs' identities resolve to different keys, so any such key
    // reads the full record when nothing is stored there. Badge ids and the top rank come from the page's own lists,
    // read on first use (the lists are not there yet when this script runs), so a new badge or rank needs no change here.
    if (!window.__ffBadgeMomentOn) {
      const realGet = Storage.prototype.getItem;
      Storage.prototype.getItem = function getItem(key) {
        const value = realGet.call(this, key);
        if (value !== null || this !== window.localStorage || !String(key).startsWith("ff-community-celebrated-v1")) return value;
        if (typeof COMMUNITY_BADGES === "undefined" || typeof COMMUNITY_RANKS === "undefined") return value;
        return JSON.stringify({ badges: [...COMMUNITY_BADGES.map((b) => b.id), ...(typeof COLLECTIONS !== "undefined" ? COLLECTIONS.map((c) => c.id) : [])], rank: COMMUNITY_RANKS.length - 1 });
      };
    }
    // Community is gated per person (js/community.js communityEnabled); specs run with it on unless they say otherwise.
    if (!localStorage.getItem("ff-features-v1")) localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
  });
}

/**
 * Intercept /api/cows with a small deterministic fixture so tests never
 * hit the live Nofence API.
 */
async function mockCowApi(page) {
  await page.route("**/api/cows**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(cowFixture),
    })
  );
}

/**
 * Intercept data/events.json with a caller-supplied fixture, so an events test can control
 * exactly which events exist -- in particular, one that is "live" right now -- without being
 * at the mercy of whatever's actually in the committed data/events.json or the real wall clock.
 * Must be called before page.goto (same ordering as mockCowApi).
 */
async function mockEventsApi(page, events) {
  await page.route("**/data/events.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ events }),
    })
  );
}

/**
 * Make an ungranted geolocation request fail immediately instead of hanging.
 *
 * Chromium answers getCurrentPosition neither way while the permission is still
 * undecided -- no success callback, no error callback, and the request's own
 * `timeout` option does not start until the decision is made, so nothing ever
 * fires. A spec that does not grant location would otherwise sit through the
 * app's whole boot-location bound on every single page load, and whether it got
 * there before the test timeout depended on how loaded the machine was. That is
 * what made whole spec files fail together on CI.
 *
 * Only getCurrentPosition is replaced, and only when the test has not granted
 * the permission: a spec using test.use({ permissions: ["geolocation"] }) keeps
 * the real API and Playwright's mock position. watchPosition is left alone
 * because the app only ever starts a watch after a fix has succeeded.
 */
async function denyGeolocationUnlessGranted(page) {
  await page.addInitScript(() => {
    if (window.__forestFindsGeolocationStubbed) return;
    window.__forestFindsGeolocationStubbed = true;

    const geolocation = navigator.geolocation;
    if (!geolocation) return;
    const realGetCurrentPosition = geolocation.getCurrentPosition.bind(geolocation);

    geolocation.getCurrentPosition = (onSuccess, onError, options) => {
      Promise.resolve()
        .then(() => navigator.permissions.query({ name: "geolocation" }))
        .then((status) => status.state === "granted")
        .catch(() => false)
        .then((isGranted) => {
          if (isGranted) {
            realGetCurrentPosition(onSuccess, onError, options);
          } else if (onError) {
            onError({
              code: 1,
              PERMISSION_DENIED: 1,
              POSITION_UNAVAILABLE: 2,
              TIMEOUT: 3,
              message: "Geolocation was not granted to this test",
            });
          }
        });
    };
  });
}

/**
 * Freeze the camera and settle the canvas for a pixel-exact screenshot.
 *
 * `drawPngMapIcon` (js/renderer.js) silently skips an icon whose `Image` hasn't finished
 * loading yet (`if (!img.complete...) return false`), and its `onload` handler schedules a
 * *second* draw via requestDraw()/requestAnimationFrame once the icon lands. A screenshot taken
 * between those two draws depends entirely on how fast that particular icon's fetch happened to
 * be -- fine on a quiet machine, a real source of the pixel-diff flakiness documented in
 * spec/agents.md on a contended CI runner. Waiting for every icon already requested to finish
 * loading (success or error) before the final draw removes that race instead of outrunning it
 * with a longer timeout.
 *
 * The final draw also forgets the label side and pin grouping carried over from earlier frames
 * (see the comment in the body), so the resting map is the same however the camera got there.
 *
 * A selected place's route comes from the lazily built routing graph (`ensureRoutingGraph`, js/loader.js).
 * Until it lands the walk chip shows the straight-line figure and no route line is drawn, and when it lands it
 * refits the camera, which the freeze below would stop mid-move. So the graph (started here if no draw has yet)
 * and the refit it triggers are waited out first.
 *
 * `pathsHeld`: the test is holding the paths or roads request back to picture the route still being worked out. The graph
 * cannot be built until they land, so while they are loading there is no graph or refit to wait for.
 */
async function settleMapIconsAndDraw(page, { pathsHeld = false } = {}) {
  await page.waitForFunction((held) => {
    if (typeof state === "undefined" || !state.selected || typeof canGuideToPlaces !== "function" || !canGuideToPlaces() || state.routingGraphReady) return true;
    if (held && pathsOrRoadsLoading()) return true;
    ensureRoutingGraph();
    return false;
  }, pathsHeld);
  await waitForViewportToSettle(page);
  await page.evaluate(async () => {
    stopViewportAnimation();
    state.emojiScaleAnimated = zoomEmojiScaleTarget();
    // Frame-to-frame memory (the side the "You" label last sat on, which pins were last grouped)
    // exists to stop pins and labels flickering while the map moves. It also makes the resting
    // picture depend on exactly which frames were drawn on the way there, which varies run to run.
    // Start the final draw from a clean slate so it depends only on where the camera ended up.
    _userLabelSide = "right";
    resetMarkerGroupMemory();
    draw();
    await Promise.all(
      [...mapImageCache.values()].map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            })
      )
    );
    draw();
  });
}

/** Wait until the first screen's data milestones have all landed (every dataset and the location step) and the camera is at rest. */
async function waitForMapData(page, { timeout = 30_000 } = {}) {
  await page.waitForFunction(
    () => typeof state !== "undefined" && state.dataLoaded === true,
    null,
    { timeout }
  );
  await page.waitForFunction(
    () => ["trees", "places", "paths", "roads", "environment", "forest"].every((key) => {
      // /places/ in 3D holds the flat map's files until something needs them (js/loader.js): those steps stay unfinished.
      if (["paths", "roads", "environment"].includes(key) && typeof flatLayersHeld === "function" && flatLayersHeld()) return routerBooting === false;
      const step = document.querySelector('[data-load-step="' + key + '"]');
      return step && (step.classList.contains("done") || step.classList.contains("error"));
    }),
    null,
    { timeout }
  );
  await page.waitForFunction(
    () => {
      const step = document.querySelector("[data-load-step='location']");
      return step && (step.classList.contains("done") || step.classList.contains("error"));
    },
    null,
    { timeout }
  );
  await page.waitForFunction(() => state.viewportAnimationFrame == null, null, { timeout });
}

/**
 * Navigate to the app and wait for its first stable interactive map state.
 *
 * Browser pages deliberately keep the loading overlay hidden until boot has started, and then
 * leave it as a non-blocking progress strip while background datasets continue downloading.
 * Waiting for the hidden flag therefore returns before boot has even created state on a cold load.
 * The test harness waits for the app's data milestones instead: this keeps map-first production
 * behaviour intact while preventing a test from racing a late dataset or the first GPS camera fit.
 */
async function gotoAndWaitForMap(page, path = "/nearby", { timeout = 30_000, suppressAdventure = false } = {}) {
  await denyGeolocationUnlessGranted(page);
  if (suppressAdventure) {
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
  }
  await gotoWithStallReport(page, path);
  await waitForMapData(page, { timeout });
  if (/[#&]tree=/.test(path)) {
    await page.waitForFunction(() => state.selected?.type === "tree", null, { timeout });
  }
  // boot() is still running until its finally block clears routerBooting. Until then it can
  // re-apply the launch URL's selection (its own timed reveal, js/app.js) and overwrite whatever a
  // test has just rendered into the inspector. Wait for that, not for the first selection to appear.
  await page.waitForFunction(() => routerBooting === false, null, { timeout });
}

/**
 * Full standard setup: skip onboarding, mock cows, navigate, wait for map.
 * Also force-hides the location gate if it appeared (location fails in any test that
 * has not granted the permission — see denyGeolocationUnlessGranted), and clears
 * applyDefaultLocation()'s High Beach stand-in (js/app.js) that boot falls back to
 * whenever there is no real fix — restoring the "no location at all" baseline most of
 * this suite is written against, including the overview empty-state assertion in
 * 02-overview. A test that wants the real default-location behaviour (09-location) uses
 * gotoAndWaitForMap directly instead of this helper, so it sees it unmodified.
 */
async function setup(page, urlPath = "/nearby") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath);
  await page.evaluate(() => {
    const gate = document.getElementById("locationGate");
    if (gate && !gate.hidden) gate.hidden = true;
    // Same reason as the gate above -- revealNoRealLocation()'s own "get a more custom
    // experience" invite (#locationInviteBanner, js/app.js) is non-blocking and sits inline in
    // the inspector chrome, so leaving it up would add two extra buttons to this suite's keyboard
    // tab-order baseline on every screen, not just Nearby.
    const invite = document.getElementById("locationInviteBanner");
    if (invite && !invite.hidden) invite.hidden = true;
    // Its counterpart on a page with a static Nearby list under it (bare /nearby once built, as on
    // CI): there the first location ask is #consentBanner's location stage instead of the invite.
    const card = document.getElementById("consentBanner");
    if (card && !card.hidden) card.hidden = true;
    // The real-fix boot path can show the compass calibration prompt over the top edge of the
    // map. General map-interaction tests intentionally do not exercise that prompt, and it can
    // intercept their corner taps; the compass-specific spec uses gotoAndWaitForMap directly.
    const compassBanner = document.getElementById("compassCalibrationBanner");
    if (compassBanner && !compassBanner.hidden) compassBanner.hidden = true;
    // Generic map-interaction tests exercise canvas gestures, not the first-location adventure.
    // Keep its real-location banner from covering the map tap targets used by those tests; the
    // adventure-specific specs deliberately leave it visible and assert its rendered view.
    const adventureBanner = document.getElementById("adventureBanner");
    try { localStorage.setItem("ff-tree-adventure-seen-v1", "1"); } catch {}
    if (typeof treeAdventureDismiss === "function") treeAdventureDismiss();
    if (adventureBanner) adventureBanner.hidden = true;
    if (state.userLocation && state.userLocation.isDefault) {
      state.userLocation = null;
      // This fixture removes the default location entirely, so its static
      // High Beach list must not stand in for the no-location empty state.
      _serverRenderedNearbyList = false;
      state.walkingDistanceMinutes = DEFAULT_WALKING_DISTANCE_MINUTES;
      // Only reset to the overview when the test actually asked for the bare /nearby screen --
      // boot() already routed a URL like /nearby#tree=... or /settings to its own screen, and
      // resetting unconditionally here threw that away again, back to the plain overview.
      if (window.location.pathname === "/nearby" && !window.location.hash) selectOverview();
      // boot()'s own reveal already zoomed the camera tight around DEFAULT_LOCATION's 30-minute
      // radius before this runs -- clearing the location above doesn't undo that framing on its
      // own, so a screen (Settings/Report included) is left zoomed in on a single, now-stale
      // patch of map instead of the whole-forest view the old no-location baseline expects.
      // A URL that opened a place (/nearby#tree=...) instead keeps the app's own framing of that
      // place, re-run now that no location is set: the whole-forest view would leave a visitor's
      // first sight of the place out of shot.
      if (state.selected && selectedCompassTarget()) ensureUserAndSelectionVisible({ animate: false, force: true });
      else fitToBounds(false);
      draw();
    }
  });
}

/**
 * Fire a real tap (pointerdown + pointerup with no movement between them) at a point given in
 * canvas pixels, so the whole js/nav.js pointer pipeline -- including the wasClick test -- runs
 * exactly as it does under a finger. setPointerCapture/releasePointerCapture throw for a
 * synthetic (non-active) pointer id, so they're stubbed, the same way the pinch helper in
 * 02-overview.spec.js does.
 */
async function tapCanvasPoint(page, canvasPoint, options = {}) {
  await page.evaluate(async ({ point, alreadyClient, holdMs }) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = (els.mapStage || canvas).getBoundingClientRect();
    const dpr = pixelRatio();
    const clientX = alreadyClient ? point.clientX : rect.left + (point.x - state.canvasInsetX) / dpr;
    const clientY = alreadyClient ? point.clientY : rect.top + (point.y - state.canvasInsetY) / dpr;
    const fire = (type) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 2001, clientX, clientY, bubbles: true, cancelable: true, pointerType: "touch",
    }));
    fire("pointerdown");
    if (holdMs) await new Promise((resolve) => setTimeout(resolve, holdMs));
    fire("pointerup");
  }, { point: canvasPoint, alreadyClient: Boolean(options.alreadyClient), holdMs: options.holdMs || 0 });
}

/** A finger held still on the map long enough to count as a long press. */
async function longPressCanvasPoint(page, canvasPoint, options = {}) {
  await tapCanvasPoint(page, canvasPoint, { ...options, holdMs: 600 });
}

/**
 * boundingBox() reads layout the instant it's called, which can land mid-reflow right after a
 * class/style change that triggers a transition or a flex-layout resolve -- a real, reproducible
 * failure in CI (06-feedback.spec.js's keyboard-avoidance tests measured the sheet ~15-20px short
 * of its settled position on a loaded runner, consistently, not a one-off), even though the box
 * is never actually wrong once it settles. Polls until two consecutive reads agree, so a caller
 * gets the box layout has actually settled on rather than a transient mid-reflow one.
 */
async function waitForStableBoundingBox(locator, { timeout = 2000, interval = 50 } = {}) {
  const deadline = Date.now() + timeout;
  let previous = await locator.boundingBox();
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    const current = await locator.boundingBox();
    if (previous && current && previous.y === current.y && previous.height === current.height) {
      return current;
    }
    previous = current;
  }
  return previous;
}

// Runs in the page: no camera tween in flight, and no selection move still to come. A selection's camera move starts
// after the outgoing pins fade (viewportPending), and its tween is set before its first frame, so the frame handle alone
// is null just before and just after.
function viewportAtRest() {
  return state.viewportAnimationFrame == null
    && state.viewportAnimationTo == null
    && !state.selectionTransition.viewportPending;
}

/**
 * Wait until no viewport slide is in flight. moveCamera() (js/app.js) keeps
 * state.viewportAnimationFrame set for the length of a slide and clears it on landing, so
 * this is the real end of a pan or zoom rather than a guessed-at number of milliseconds.
 */
async function waitForViewportToSettle(page) {
  await page.waitForFunction(viewportAtRest);
}

// Runs in the page once per frame: true after three consecutive frames in which everything is at rest at once. Checking
// one thing after another would miss a move that starts a frame or two after the action, once its check had passed.
function uiCalmForThreeFrames(cameraAtRest) {
  const calm = cameraAtRest()
    && (typeof nearbyOriginTransitionActive !== "function" || !nearbyOriginTransitionActive())
    // Nearby closing in on the finds ahead (js/nearby-ahead.js) is driven by the draw loop, not by a camera tween.
    && (state.freePan || (!state.aheadTransition && !(state.aheadView && state.headingUpScaleEasing)))
    && !document.getAnimations().some((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity && a.playState === "running");
  window.__uiCalmFrames = calm ? (window.__uiCalmFrames || 0) + 1 : 0;
  if (window.__uiCalmFrames < 3) return false;
  window.__uiCalmFrames = 0; // the next wait counts its own frames
  return true;
}

/**
 * Wait until the camera has landed and no finite CSS animation or transition is running, for
 * a few consecutive frames. Infinite animations (spinners, ambient icon motion) are ignored, so
 * this ends when the UI has actually stopped moving rather than after a guessed number of ms.
 */
async function waitForUiToSettle(page) {
  await page.waitForFunction(`(${uiCalmForThreeFrames})(${viewportAtRest})`, null, { polling: "raf" });
}

// The loader gives up on walks.json and towns.json after a real 4s (fetchWalks / fetchTowns, js/loader.js), and a slow machine
// can spend that booting and settling while a test holds one of them. Where the give-up is not what a test covers, its timer is
// stretched past the test's own timeout. Call before page.goto.
const holdBootReadsOpen = (page) => page.addInitScript(() => {
  const real = window.setTimeout;
  window.setTimeout = (fn, ms, ...rest) => real.call(window, fn, ms === 4000 ? 60000 : ms, ...rest);
});

/**
 * Wait until every dataset has arrived and the Nearby list is no longer going to be rebuilt by a late data refresh
 * (the debounced overview refresh in js/loader.js), so what is found in the list stays attached.
 */
async function waitForNearbyListStable(page) {
  // state.dataLoaded is set while files are still downloading, and each one that lands queues another rebuild of the list.
  await page.waitForFunction(() => state.dataLoaded);
  await page.evaluate(() => mapDataHandOverSettled());
  await page.waitForFunction(() => state.dataLoaded && !document.querySelector(".nearby-skeleton") && !_nearbySkeletonHold && !overviewRefreshPending());
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
}

/**
 * Let the app run n animation frames. For "nothing should happen" assertions, where there is no
 * positive signal to wait on: the app gets n real ticks to do the wrong thing, independent of
 * wall-clock speed.
 */
async function waitForFrames(page, n) {
  await page.evaluate((count) => new Promise((resolve) => {
    let seen = 0;
    const tick = () => (++seen >= count ? resolve() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  }), n);
}

// A town chosen in the list of the places, as a reader opens one inside the app: only then does its page make its entrance (the crest, the tab strip,
// the tiles and their counts). A page that is opened at the town's own address is there from its first paint and just stays.
async function openTownFromPlaces(page, slug = "loughton") {
  await gotoAndWaitForMap(page, "/places/");
  await openPlacesList(page);
  await page.locator(`#inspectorBody [data-forest-town="${slug}"]`).first().click();
}

// The colour the browser renders for a CSS value, so a test compares against the page's own token
// (var(--verified-green)) and never against an rgb() typed into the test.
const renderedColor = (page, value) => page.evaluate((v) => {
  const probe = document.createElement("i");
  probe.style.color = v;
  document.body.appendChild(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}, value);
const token = (page, name) => renderedColor(page, `var(--${name})`);
const transparent = (page) => renderedColor(page, "transparent");

// The check ring's resting strength (css/inspector.css, `.nearest-item.is-verified::before`) and the strength it keeps on a
// beyond-radius row, which has no row opacity of its own any more (0.55 x the old 0.85 row dim). No CSS token holds either.
const RING_RESTING_OPACITY = 0.55;
const RING_BEYOND_RADIUS_OPACITY = 0.4675;

/**
 * Opens Map setup over Nearby, for specs whose subject is the dialog itself. Its one control is the Settings
 * "Map setup" row (covered in 04-filters and 05-settings), so these specs call what that row calls and skip
 * the trip through Settings.
 */
async function openMapSetup(page) {
  await page.evaluate(() => {
    springInspectorBack({ reframe: false });
    openFiltersScreen();
  });
}

/** Opens a Map setup group's types (every group is closed when the dialog opens). */
async function expandCategoryGroup(page, label) {
  const toggle = page.locator("#onboardingOverlay").getByRole("button", { name: new RegExp(`^${label}\\b`) });
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}

async function expandAllCategoryGroups(page) {
  const closed = page.locator('#onboardingOverlay .category-list-toggle[aria-expanded="false"]');
  // Each click takes its toggle out of the match, so the first one left is always the next.
  while (await closed.count()) await closed.first().click();
}

/** Resolves once the map camera has held still for 20 frames with no selection hold or viewport animation. */
async function waitForCameraStill(page) {
  await page.waitForFunction(() => {
    const v = state.viewport;
    const key = `${v.scale.toFixed(5)}|${v.tx.toFixed(1)}|${v.ty.toFixed(1)}`;
    const held = state.selectionTransition.mapHeld === false && state.viewportAnimationTo == null;
    if (window.__stillKey === key && held) window.__stillRuns = (window.__stillRuns || 0) + 1;
    else { window.__stillKey = key; window.__stillRuns = 0; }
    return window.__stillRuns >= 20;
  }, null, { polling: "raf", timeout: 15000 });
}

// Waits on observable state, not the clock or a frame count: until the camera has landed and held still.
async function settleCamera(page) {
  await waitForCameraStill(page);
}

// Samples a pure in-page function every intervalMs, entirely inside the page. The cadence is the
// thing being measured (what is on screen at steady instants of a wall-clock slide), so it is kept
// out of the Playwright round trip, whose latency grows on a loaded runner and would let a short
// slide finish before the first sample. `startFn` runs in the same round trip as the immediate
// first sample, followed by the existing interval cadence. The cadence waits on animation frames
// rather than a timer, so a late timer cannot skip the rendered part of a short transition.
function sampleEvery(page, startFn, sampleFn, count, intervalMs) {
  return page.evaluate(async ({ startSrc, src, count, intervalMs }) => {
    const fn = (0, eval)(`(${src})`);
    (0, eval)(`(${startSrc})`)();
    const out = [fn()];
    for (let i = 0; i < count; i += 1) {
      await new Promise((resolve) => {
        const startedAt = performance.now();
        const waitForFrame = (timestamp) => {
          if (timestamp - startedAt >= intervalMs) resolve();
          else requestAnimationFrame(waitForFrame);
        };
        requestAnimationFrame(waitForFrame);
      });
      out.push(fn());
    }
    return out;
  }, { startSrc: startFn.toString(), src: sampleFn.toString(), count, intervalMs });
}

/**
 * The Nearby map with a location fix, on a quiet first screen (the first-location prompts hidden), settled. With
 * `headingUp` the compass reads 90 degrees and the map is turned to it. Resolves to the canvas's bounding box.
 */
async function openNearby(page, { headingUp = false } = {}) {
  await skipOnboarding(page);
  // A returning walker who has already said no to the 3D ask: its card would otherwise sit over the sheet on a phone,
  // and hiding it by hand below leaves the camera fitted to a taller map than the one the test then sees.
  await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  if (headingUp) {
    await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport({ force: true });
      // As the compass loop does with a reading: the list goes into the heading's order now. Left to chance, it
      // stays nearest first until late map data redraws it, or until the middle of the test.
      refreshNearbyListForHeading();
    });
    await waitForFrames(page, 3);
  }
  await waitForUiToSettle(page);
  await page.evaluate(() => {
    // The first-location prompts are not what these journeys are about, and can sit over the map.
    for (const id of ["adventureBanner", "compassCalibrationBanner", "locationInviteBanner", "consentBanner"]) {
      const el = document.getElementById(id);
      if (el && !el.hidden) el.hidden = true;
    }
  });
  return page.locator("#mapCanvas").boundingBox();
}

// Dimmed white (#cfd4da) is the dark map's pin head. Counting its exact pixels on the map canvases (pins on the map, the
// selected one on the overlay canvas) proves a dark scene's pins are really drawn: the head is the part the artwork leaves
// uncovered, and the colour appears nowhere else on the dark map. A scene with no pins counts 0.
const DIMMED_HEAD_PIXEL_FLOOR = 200;
async function dimmedPinHeadPixels(page) {
  return page.evaluate(() => {
    let n = 0;
    for (const id of ["mapCanvas", "overlayCanvas"]) {
      const canvas = document.getElementById(id);
      if (!canvas.width || !canvas.height) continue;
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < data.length; i += 4) if (data[i] === 207 && data[i + 1] === 212 && data[i + 2] === 218) n += 1;
    }
    return n;
  });
}

/**
 * `upper` sits higher on the screen than `lower`. Both are read in one page step and retried, because a list that is
 * being redrawn between two boundingBox() calls has no box.
 */
async function expectAbove(upper, lower, message = "in order down the screen") {
  await expect(async () => {
    const below = await lower.elementHandle({ timeout: 1000 });
    const tops = await upper.evaluate((a, b) => {
      const drawn = (el) => el.isConnected && el.getClientRects().length > 0;
      return drawn(a) && drawn(b) ? [a.getBoundingClientRect().top, b.getBoundingClientRect().top] : null;
    }, below, { timeout: 1000 });
    expect(tops, `${message}: both are drawn`).not.toBeNull();
    expect(tops[0], message).toBeLessThan(tops[1]);
  }).toPass({ timeout: 10000 });
}

async function expectDimmedPinHeads(page, message, floor = DIMMED_HEAD_PIXEL_FLOOR) {
  const count = await dimmedPinHeadPixels(page);
  test.info().annotations.push({ type: "dimmed-head-pixels", description: `${test.info().title}: ${count}` });
  expect(count, message).toBeGreaterThan(floor);
}

/** Starts recording camera moves and direct viewport writes from now on. */
async function startCameraTrace(page) {
  await page.evaluate(() => {
    window.__cameraTrace = [];
    const t0 = performance.now();
    const log = (entry) => window.__cameraTrace.push({ t: Math.round(performance.now() - t0), ...entry });
    const origTween = window.moveCamera;
    window.moveCamera = function (target, ms, cb, opts) {
      const entry = { kind: "tween", fromScale: state.viewport.scale, toScale: target.scale, ms,
        restarting: state.viewportAnimationTo != null };
      const outcome = origTween.apply(this, arguments);
      // The duration the move was actually given: a big zoom is stretched beyond the requested ms.
      if (state.viewportAnimationTo != null) entry.ms = state.viewportAnimationDuration;
      log(entry);
      return outcome;
    };
    const vp = state.viewport;
    let current = vp.scale;
    Object.defineProperty(vp, "scale", {
      configurable: true,
      get() { return current; },
      set(next) {
        // A write outside any tween is an un-animated camera jump.
        if (next !== current && state.viewportAnimationTo == null) log({ kind: "direct", to: next });
        current = next;
      },
    });
  });
}

/** Camera moves recorded since startCameraTrace, without the raw timestamps. */
async function cameraMoves(page) {
  return page.evaluate(() => window.__cameraTrace.map(({ t, ...rest }) => rest));
}

// Makes the browser look like a phone to the 3D offer: a touch screen, and (as on iOS) a motion sensor that sends
// pitch readings only once the stubbed DeviceOrientationEvent.requestPermission has answered "granted". Set
// window.__noTouch or window.__noMotionData from a later init script to stand in for a desktop or a silent sensor.
async function installPhoneMotion(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { get: () => (window.__noTouch ? 0 : 5), configurable: true });
    // Like iOS, no motion events arrive until the ask has been granted.
    if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
    let ask;
    Object.defineProperty(window.DeviceOrientationEvent, "requestPermission", {
      configurable: true,
      get: () => ask && (async () => {
        const answer = await ask();
        // One reading, like a sensor starting up; specs that aim the compass dispatch their own.
        if (answer === "granted" && !window.__noMotionData) {
          setTimeout(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 10, beta: 40, gamma: 0 })), 100);
        }
        return answer;
      }),
      set: (fn) => { ask = fn; },
    });
  });
}

/**
 * Browses a spot a few steps from the reader, as a tap on open ground there does. With a live compass plain Nearby shows only
 * the finds ahead (js/nearby-ahead.js); a browsed spot still has the walking ring, with all its pins and clusters, and still
 * turns with the phone. For tests about the ring or its clusters on a turned or tilted map.
 */
async function browseBesideReader(page) {
  await page.evaluate(() => {
    const { point } = state.userLocation;
    const world = { x: point.x + 25 / metresPerWorldUnit(state.userLocation.latitude), y: point.y };
    focusNearbyOnMapPoint(unprojectPoint(world), world);
  });
  await waitForUiToSettle(page);
}

// The story card's picture may rise beside its figures, but never covers any of the card's words (2px allows for line-height).
async function expectPictureClearOfText(card) {
  await expect.poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await expect.poll(() => card.evaluate((el) => {
    const picture = el.querySelector(".tree-history img").getBoundingClientRect();
    return [...el.querySelectorAll("dt, dd, .tree-history p")].flatMap((node) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const covered = [];
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        for (const r of range.getClientRects()) {
          if (picture.left + 2 < r.right && picture.right - 2 > r.left && picture.top + 2 < r.bottom && picture.bottom - 2 > r.top) covered.push(text.textContent.trim());
        }
      }
      return covered;
    });
  }), { message: "words the card's picture covers" }).toEqual([]);
}

/**
 * Waits until every picture that is to be seen in `area` has come: its images, and the sheet that the homepage's walk badges are
 * cut from, which is a background and so is asked for by the stylesheet.
 */
const picturesIn = (area) => expect.poll(() => area.evaluate(async (el) => {
  const shown = (what) => [...el.querySelectorAll(what)].filter((one) => one.getClientRects().length);
  if (!shown("img").every((image) => image.complete && image.naturalWidth > 0)) return false;
  const [badge] = shown(".walk-badge");
  if (!badge) return true;
  const sheet = /url\("(.+?)"\)/.exec(getComputedStyle(badge).backgroundImage)?.[1];
  if (sheet) await Object.assign(new Image(), { src: sheet }).decode();
  return !!sheet;
})).toBe(true);

// Back to Nearby with its panel open, the way the panel's Nearby tab goes. The Explore button folds a phone's panel, so a test about
// what is on the open panel does not go by it.
const goNearbyOpen = (page) => page.evaluate(() => goToNearby());

// The 3D map is only used on a good connection (js/places-town-still.js). The browser guesses how good its own is from how long
// requests take, and on a busy machine guesses lower, so a test of the 3D map says 4G. One that says otherwise replaces `connection`.
const steadyConnection = () => {
  if (typeof NetworkInformation === "function") Object.defineProperty(NetworkInformation.prototype, "effectiveType", { configurable: true, get: () => "4g" });
};
// Good when the visit begins, so that the 3D map is used, and slow from the moment that has been decided.
const slowedConnection = () => {
  Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: false, get effectiveType() { return typeof placesMap3d !== "undefined" && placesMap3d.supported !== null ? "3g" : "4g"; }, addEventListener: () => {} }) });
};

// Events on the map's canvas from within the page, each call one task. A slow runner can take longer than LONG_PRESS_MS
// (js/nav.js) between the mouse going down and its first move, and the app then rightly reads a long press, not a drag.
// A pointerup with no position lifts where the pointer last was.
async function mapPointer(page, events) {
  await page.evaluate((all) => {
    for (const { type, x, y } of all) {
      if (type === "pointerdown" && document.elementFromPoint(x, y) !== els.canvas) throw new Error(`the map is covered at ${x},${y}`);
      const at = type === "pointerup" && x === undefined ? window.__held : { x, y };
      window.__held = at;
      // As a real press does, which made-up events leave out: the focus leaves whatever had it for the map.
      if (type === "pointerdown") els.canvas.focus({ preventScroll: true, focusVisible: false });
      els.canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true,
      }));
    }
  }, events);
}
const moveMap = (page, x, y) => mapPointer(page, [{ type: "pointermove", x, y }]);
const liftMap = (page) => mapPointer(page, [{ type: "pointerup" }]);

/**
 * A drag of the map from `from` to `to`, `steps` moves long, all in one task. With `release: false` it is left held, for
 * moveMap and liftMap. With `frames: true` each move past the long press's slop waits for a drawn frame.
 */
async function dragMapFrom(page, from, to, { release = true, steps = 8, frames = false } = {}) {
  const moves = Array.from({ length: steps }, (_, i) => ({ type: "pointermove",
    x: from.x + ((to.x - from.x) * (i + 1)) / steps, y: from.y + ((to.y - from.y) * (i + 1)) / steps }));
  // Well past LONG_PRESS_SLOP: from here the press is a drag however long the rest takes.
  const past = moves.findIndex((move) => Math.hypot(move.x - from.x, move.y - from.y) > 16);
  const first = frames && past >= 0 ? past + 1 : steps;
  await mapPointer(page, [{ type: "pointerdown", ...from }, ...moves.slice(0, first)]);
  for (const move of moves.slice(first)) {
    await waitForFrames(page, 1);
    await mapPointer(page, [move]);
  }
  if (release) await liftMap(page);
}

/** The Explore tab leaves a phone's panel folded to its tabs: open it as a reader does, with its Nearby tab. Beside the map nothing folds. */
async function openNearbyTab(page) {
  if (await page.evaluate(() => isBottomSheetLayout())) await page.getByRole("navigation", { name: "Epping Forest sections" }).getByRole("link", { name: "Nearby" }).click();
}

module.exports = {
  mapPointer, moveMap, liftMap, dragMapFrom,
  goNearbyOpen, openNearbyTab,
  steadyConnection,
  slowedConnection,
  openPlacesList,
  expectPictureClearOfText,
  picturesIn,
  browseBesideReader,
  openTownFromPlaces,
  installPhoneMotion,
  useSourcePlaces,
  waitForMapData,
  waitForNearbyListStable,
  startCameraTrace,
  cameraMoves,
  dimmedPinHeadPixels,
  expectAbove,
  expectDimmedPinHeads,
  DIMMED_HEAD_PIXEL_FLOOR,
  openMapSetup,
  expandCategoryGroup,
  expandAllCategoryGroups,
  openNearby,
  waitForCameraStill,
  renderedColor,
  token,
  transparent,
  RING_RESTING_OPACITY,
  RING_BEYOND_RADIUS_OPACITY,
  setup,
  waitForUiToSettle,
  waitForFrames,
  settleCamera,
  sampleEvery,
  waitForViewportToSettle,
  skipOnboarding,
  mockCowApi,
  mockEventsApi,
  denyGeolocationUnlessGranted,
  waitForStableBoundingBox,
  gotoAndWaitForMap,
  settleMapIconsAndDraw,
  holdBootReadsOpen,
  tapCanvasPoint,
  longPressCanvasPoint,
  FIXTURE_TREE,
};
