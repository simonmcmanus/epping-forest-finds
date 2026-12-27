// @ts-check
// The Nearby list used to repaint several times while the app booted (the High Beach stand-in, then the
// real fix, then tree chunks). Boot now holds it: /app shows a skeleton from first paint, bare /nearby keeps
// its own static list (when the build has written it) dimmed and busy, and the real list renders once position
// and the nearest trees have settled. A bound means nothing is held for ever.
// The fake clock is paused before the page loads, so the 8s bound and the 2s tree wait only move when a test
// advances them (a starved runner cannot fire them early); network and the page's own promises keep running.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, mockEventsApi, gotoAndWaitForMap, setup, waitForFrames } = require("./helpers");

const FOREST_FIX = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const TREE_ROUTE = /data\/trees\/|Veteran_Tree_Register/;

test.use({ permissions: ["geolocation"] });

// These tests step a paused fake clock against real network state, which takes many round trips on a starved runner.
test.beforeEach(() => { test.slow(); });

// Replaces geolocation with one that never answers until the test does, and counts every time a Nearby list
// is drawn into #inspectorBody after the document is ready.
async function prepare(page, { adventure = false } = {}) {
  // The first-tree invitation would otherwise offer itself a moment after the release (when the community features
  // lookup succeeds, as it does in CI) and add a legitimate second render. Only tests about the invitation leave it on.
  if (!adventure) await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
  await page.addInitScript(() => {
    window.__geo = [];
    const stub = { getCurrentPosition: (ok, err) => { window.__geo.push({ ok, err }); }, watchPosition: () => 1, clearWatch() {} };
    Object.defineProperty(navigator, "geolocation", { value: stub, configurable: true });
    window.__listRenders = 0;
    // Diagnostics for a count mismatch (see expectRenders): who wrote the Nearby list, and when.
    window.__renderLog = [];
    window.__listRenderTimes = [];
    document.addEventListener("DOMContentLoaded", () => {
      const body = document.getElementById("inspectorBody");
      for (const name of ["selectOverview", "transitionInspectorBody", "patchOverviewBody", "showNearbyLocatingState", "releaseNearbySkeleton", "nearbyCueRequest"]) {
        const original = window[name];
        if (typeof original !== "function") continue;
        window[name] = function (...args) {
          window.__renderLog.push({
            fakeNow: Date.now(), name,
            stack: new Error().stack.split("\n").slice(2, 7).map((line) => line.trim()).join(" | "),
            busy: body.getAttribute("aria-busy"),
            hold: typeof nearbySkeletonHolding === "function" ? nearbySkeletonHolding() : null,
          });
          return original.apply(this, args);
        };
      }
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType === 1 && (node.matches(".nearest-list") || node.querySelector(".nearest-list"))
              && !node.closest(".nearby-skeleton") && !node.matches(".nearby-skeleton")) {
              window.__listRenders += 1;
              window.__listRenderTimes.push({ fakeNow: Date.now(), perf: performance.now(), rows: node.querySelectorAll(".nearest-item").length });
            }
          }
        }
      }).observe(body, { childList: true, subtree: true });
    });
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
}

function holdTrees(page) {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  return page.route(TREE_ROUTE, async (route) => { await released; await route.continue(); }).then(() => release);
}

// Waits for boot to reach the point where the first fix is awaited (the clock is already paused).
async function freezeAtPendingLocation(page) {
  await page.waitForFunction(() => window.__geo.length > 0 && state.dataLoaded === true, null, { polling: 100 });
}

// Lets every dataset finish arriving under the hold. The loaders yield on timers, so the clock must move, but only a
// little and only once the real network has delivered: first wait for the network to go idle (no fake time passes
// meanwhile), then nudge the clock until the page's own load steps report done. Fake time stays far below the 2s tree
// wait and the 8s bound, however slow the runner. With the tree route held the network never goes idle, so the clock
// moves in small steps against the steps that do not wait on trees (before the fix there is no tree wait to trip).
async function letDatasetsArrive(page, { treesHeld = false } = {}) {
  const steps = treesHeld ? ["paths", "roads", "environment"] : ["trees", "places", "paths", "roads", "environment", "forest"];
  if (!treesHeld) await page.waitForLoadState("networkidle");
  await advanceUntil(page, () => page.evaluate((keys) => keys.every((key) => {
    const step = document.querySelector('[data-load-step="' + key + '"]');
    return step && (step.classList.contains("done") || step.classList.contains("error"));
  }), steps), treesHeld ? 5 : 20);
}

async function advanceUntil(page, check, stepMs = 100) {
  await expect.poll(async () => { await page.clock.runFor(stepMs); return check(); }, { intervals: [10], timeout: 30_000 }).toBe(true);
}

const rowsVisible = (page) => page.evaluate(() => document.querySelectorAll("#inspectorBody .nearest-item").length > 0);
// Asserts how many times a Nearby list was drawn; a mismatch reports who rendered and when, so a failure on a
// machine we cannot inspect explains itself.
async function expectRenders(page, expected) {
  const seen = await page.evaluate(() => ({ count: window.__listRenders, times: window.__listRenderTimes, log: window.__renderLog }));
  if (seen.count !== expected) {
    throw new Error(`expected ${expected} list render(s), saw ${seen.count}. renders: ${JSON.stringify(seen.times)}. calls: ${JSON.stringify(seen.log)}`);
  }
}

async function expectNoPendingCue(page) {
  const seen = await page.evaluate(() => ({ cue: nearbyCue ? { kind: nearbyCue.kind, type: nearbyCue.type, key: nearbyCue.key, shown: nearbyCue.shown } : null, times: window.__listRenderTimes, log: window.__renderLog }));
  if (seen.cue !== null) {
    throw new Error(`expected no pending cue, found ${JSON.stringify(seen.cue)}. renders: ${JSON.stringify(seen.times)}. calls: ${JSON.stringify(seen.log)}`);
  }
}
const fix = (page) => page.evaluate((f) => window.__geo[0].ok({ coords: f, timestamp: Date.now() }), FOREST_FIX);

test.describe("Nearby loading hold", () => {
  test("bare Nearby holds its list while the fix is pending, then redraws it once", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await freezeAtPendingLocation(page);
    await expect(page.locator("#inspectorBody")).toHaveAttribute("aria-busy", "true");
    await letDatasetsArrive(page);
    await expectRenders(page, 0);

    await fix(page);
    await advanceUntil(page, () => page.evaluate(() => !document.getElementById("inspectorBody").hasAttribute("aria-busy")));
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    await page.clock.runFor(3000);
    await expectRenders(page, 1);
  });

  test("a fix that lands before the nearest trees does not draw a list that the trees then reorder", async ({ page }) => {
    const release = await (async () => { await prepare(page); return holdTrees(page); })();
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page, { treesHeld: true });
    await fix(page);
    // Inside the 2s tree wait: position is known, the trees are not, so nothing is drawn yet.
    await page.clock.runFor(500);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
    await expectRenders(page, 0);

    release();
    // 2ms steps: the trees must land well inside the 2s wait, however long the fetch takes in real time.
    await advanceUntil(page, () => rowsVisible(page), 2);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    const order = await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item")].map((el) => el.getAttribute("data-overview-key")));
    await page.clock.runFor(3000);
    await expectRenders(page, 1);
    expect(await page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item")].map((el) => el.getAttribute("data-overview-key")))).toEqual(order);
  });

  test("a rail tap or early return during the skeleton hold leaves no stale patch request", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    // Internal state: a pending patch request is only observable as a later patch-instead-of-rebuild.
    const leaked = await page.evaluate(() => {
      const out = {};
      railPatchPending = true; selectOverview(false); out.skeletonPaint = railPatchPending;
      railPatchPending = true; state.wheelRadiusTargetMinutes = 5; selectOverview(false); state.wheelRadiusTargetMinutes = null; out.gesture = railPatchPending;
      railPatchPending = true; state.searchScreenOpen = true; selectOverview(false); state.searchScreenOpen = false; out.searchOpen = railPatchPending;
      return out;
    });
    expect(leaked).toEqual({ skeletonPaint: false, gesture: false, searchOpen: false });
  });

  test("a radius wheel during the skeleton keeps the hold, then one real render and nothing left busy", { tag: "@desktop" }, async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    const radiusBefore = await page.evaluate(() => state.walkingDistanceMinutes);
    await page.evaluate(() => els.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, clientX: 200, clientY: 200, bubbles: true, cancelable: true })));
    await page.clock.runFor(2000);
    const radiusAfter = await page.evaluate(() => state.walkingDistanceMinutes);
    expect(radiusAfter, "the wheel changed the walking radius").not.toBe(radiusBefore);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await expect(page.locator("#inspectorBody")).toHaveAttribute("aria-busy", "true");
    await expectRenders(page, 0);
    await fix(page);
    await advanceUntil(page, () => rowsVisible(page));
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
    await page.clock.runFor(3000);
    await expectRenders(page, 1);
    // The one real render is at the radius the reader chose.
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(radiusAfter);
    await expect(page.locator("#inspectorBody .nearby-radius-row")).toHaveCount(0);
  });

  test("the skeleton is hidden from assistive tech and has no focusable placeholders", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    const skeleton = page.locator("#inspectorBody .nearby-skeleton");
    await expect(skeleton).toBeVisible();
    // The shapes are hidden from assistive tech; the one "Loading places..." line is what a screen reader meets.
    await expect(skeleton.locator(".nearby-skel-rail")).toHaveAttribute("aria-hidden", "true");
    await expect(skeleton.locator(".nearby-skel-list")).toHaveAttribute("aria-hidden", "true");
    await expect(skeleton.locator(".sr-only")).toHaveText("Loading places\u2026");
    await expect(skeleton.locator("a, button, input, [tabindex]")).toHaveCount(0);
    await expect(page.locator("#inspectorType")).toHaveText("Explore the forest and its history");
  });

  test("a slow first fix keeps the default list on screen with a still-looking line above it once the bound passes", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    await page.clock.runFor(9000);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Still looking for your location");
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    await fix(page);
    await advanceUntil(page, () => page.evaluate(() => !document.querySelector("#inspectorBody .nearby-locating-inline")));
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("a refused location falls straight through to the real list", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      const stub = { getCurrentPosition: (ok, err) => err({ code: 1, message: "denied" }), watchPosition: () => 1, clearWatch() {} };
      Object.defineProperty(navigator, "geolocation", { value: stub, configurable: true });
    });
    await page.goto("/app.html");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  test("a map-data failure on an app.html launch ends the hold: no skeleton left, nothing busy", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await failBoot(page);
    await page.goto("/app.html");
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  test("a failed start on the app offers a Reload button that starts it again", async ({ page }) => {
    await prepare(page);
    await failBoot(page);
    await page.goto("/app.html");
    const reload = page.locator("#inspectorBody [data-boot-failed]").getByRole("button", { name: "Reload" });
    await expect(reload).toBeVisible();
    await page.evaluate(() => { window.__beforeReload = true; });
    await reload.click();
    await page.waitForFunction(() => !window.__beforeReload && typeof routerBooting !== "undefined");
  });

  test("snapshot: the app failed to start", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.clock.setFixedTime(new Date("2026-01-15T12:00:00Z"));
    await failBoot(page);
    await page.goto("/app.html");
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody [data-boot-failed] button")).toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("boot-failed.png");
  });

  test("the skeleton lines up with the real rail, rows and heading so the swap does not shift the layout", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    const measure = (railSel, rowSel) => page.evaluate(([railSelector, rowSelector]) => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, height: r.height }; };
      return {
        heading: box(document.querySelector(".inspector-title-section")),
        rail: box(document.querySelector(railSelector)),
        row: box(document.querySelector(rowSelector)),
        scrollTop: document.querySelector(".inspector-scroll").scrollTop,
        // The heading sentence appears with the live list only; the skeleton deliberately reserves none.
        headingTop: document.querySelector("#inspectorBody .nearby-summary")?.getBoundingClientRect().top ?? null,
      };
    }, [railSel, rowSel]);
    await expect(page.locator(".nearby-skel-row").first()).toBeVisible();
    const before = await measure(".nearby-skel-rail", ".nearby-skel-row");
    await fix(page);
    await advanceUntil(page, () => rowsVisible(page));
    // A first-visit card that lands with the list (the 3D-view offer) makes the sheet a third of the screen while
    // it is up, which moves every edge and is nothing to do with the skeleton: judge the swap at the same footprint.
    await page.evaluate(async () => {
      const card = document.getElementById("consentBanner");
      if (card) card.hidden = true;
      await Promise.all(document.getAnimations().map((anim) => anim.finished.catch(() => {})));
    });
    const after = await measure(".filter-rail", ".nearest-item");
    for (const part of ["heading", "rail", "row"]) {
      // The live list's first row sits below the heading sentence, so the row slot is judged where the sentence begins.
      const afterTop = part === "row" && after.headingTop !== null ? after.headingTop : after[part].top;
      expect(Math.abs(before[part].top - afterTop), `${part} top`).toBeLessThanOrEqual(4);
      expect(Math.abs(before[part].height - after[part].height), `${part} height`).toBeLessThanOrEqual(4);
    }
    expect(after.scrollTop).toBe(before.scrollTop);
  });

  test("the skeleton's seven icon cells and chevron cell sit where the real strip's icons and chevron land", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await expect(page.locator(".nearby-skel-row").first()).toBeVisible();
    const centres = (selector) => page.evaluate((sel) => Array.from(document.querySelectorAll(sel), (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, w: r.width, h: r.height }; }), selector);
    const before = await centres(".nearby-skel-strip .nearby-skel-cell");
    await fix(page);
    await advanceUntil(page, () => rowsVisible(page));
    const after = await centres(".filter-rail .rail-strip .rail-ico, .filter-rail .rail-strip .rail-fold");
    expect(before).toHaveLength(8);
    expect(after).toHaveLength(8);
    before.forEach((cell, index) => {
      expect(Math.abs(cell.x - after[index].x), `cell ${index} centre`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(cell.w - after[index].w), `cell ${index} width`).toBeLessThanOrEqual(1.5);
    });
  });

  test("at a larger icon scale the skeleton's icon discs are as wide as the real rail's", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await page.evaluate(() => document.documentElement.style.setProperty("--icon-scale", "1.5"));
    await expect(page.locator(".nearby-skel-row").first()).toBeVisible();
    const width = (selector) => page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().width, selector);
    const before = await width(".nearby-skel-ico");
    await fix(page);
    await advanceUntil(page, () => rowsVisible(page));
    const after = await width(".filter-rail .rail-ico-disc");
    expect(after, "the real disc really is scaled").toBeGreaterThan(50);
    expect(Math.abs(before - after)).toBeLessThanOrEqual(1);
  });

  test("snapshot: Nearby, loading skeleton", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-loading-skeleton.png");
  });

  test("snapshot: Nearby, loading skeleton, rail folded", async ({ page }) => {
    await prepare(page);
    await page.addInitScript(() => localStorage.setItem("forest-finds-rail-collapsed-v2", "1"));
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await expect(page.locator("#inspectorBody .nearby-skel-rail.is-collapsed")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-loading-skeleton-rail-folded.png");
  });

  test("snapshot: Nearby, still looking line above the default list after the wait", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await page.clock.runFor(9000);
    // The hold has waited past its bound with no answer: the default list shows, with the way out above it.
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Still looking for your location");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-still-looking-above-list.png");
  });

  test("snapshot: Nearby, location still not found", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    // The reader's own request, which nothing answers (same as tapping locate).
    await page.evaluate(() => locateUser({ initial: false }));
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
    await page.clock.runFor(9000);
    const locating = page.locator("#inspectorBody .nearby-locating-inline");
    await expect(locating).toContainText("Still looking for your location");
    await expect(locating.getByRole("button")).toHaveText(["Try again", "Continue without location"]);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-location-still-not-found.png");
  });

  test("snapshot: Nearby, finding your location line above the default list", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    // The reader's own request, before the wait is up: the words alone above the list, no way out yet.
    await page.evaluate(() => locateUser({ initial: false }));
    const locating = page.locator("#inspectorBody .nearby-locating-inline");
    await expect(locating).toContainText("Finding your location");
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-finding-your-location.png");
  });

  test("snapshot: Nearby, places near High Beach after continuing without location", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await page.evaluate(() => locateUser({ initial: false }));
    await page.clock.runFor(9000);
    await page.getByRole("button", { name: "Continue without location" }).click();
    await page.clock.runFor(400);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorStatus")).toHaveText("Showing places near High Beach.");
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-continued-without-location.png");
  });

  test("snapshot: Nearby, static list on first paint", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await expect(page.locator("#inspectorBody")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-static-first-paint.png");
  });
});

// Bare /nearby is the generated static index in production, so these run against the built tree
// (npm run build, as CI does before the browser jobs).
async function expectStaticIndex(page) {
  await expect(page.locator("#inspectorBody[data-server-rendered-nearby]")).toBeAttached();
}

test.describe("Nearby loading hold on the static index", () => {
  test("leaving Nearby during the hold and coming back shows Nearby again, not the screen left", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    await page.click("#settingsToggle");
    await advanceUntil(page, () => page.evaluate(() => document.getElementById("inspectorTitle").textContent === "Settings"));
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
    await page.click("#nearbyToggle");
    await advanceUntil(page, () => page.evaluate(() => document.getElementById("inspectorTitle").textContent === "Epping Forest Finds"
      && !document.querySelector("#inspectorBody .settings-form")));
    await expect(page.locator("#inspectorBody .nearby-skeleton, #inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .settings-form")).toHaveCount(0);
    await fix(page);
    await advanceUntil(page, () => page.evaluate(() => !document.querySelector("#inspectorBody .nearby-skeleton") && document.querySelector("#inspectorBody .nearest-item") !== null));
  });

  test("tapping a filter chip during the hold changes the list at once", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    const before = await page.evaluate(() => document.querySelector("#inspectorBody .nearest-list")?.innerText);
    // The live rail (buttons) has replaced the static anchors, so the tap is handled in place.
    // Tapping a group only opens its card; a chip in it changes the list.
    await expect(page.locator('#inspectorBody button.rail-ico[data-rail-key="nature"]')).toBeVisible();
    await page.click('#inspectorBody button.rail-ico[data-rail-key="nature"]');
    await page.click('#inspectorBody button.rail-chip[data-rail-sub="trees"]');
    // Well inside the 8s bound and the tree wait: only the tap can have changed the list.
    await page.clock.runFor(500);
    expect(await page.evaluate(() => document.querySelector("#inspectorBody .nearest-list")?.innerText)).not.toBe(before);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  test("a rail tap that changes nothing leaves no stale patch request for a later render", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    expect(await page.evaluate(() => { railPatchPending = true; selectOverview(false); return railPatchPending; })).toBe(false);
  });

  test("a radius wheel on the held static list rebuilds it once at the new radius", { tag: "@desktop" }, async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    const radiusBefore = await page.evaluate(() => state.walkingDistanceMinutes);
    await page.evaluate(() => els.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, clientX: 200, clientY: 200, bubbles: true, cancelable: true })));
    await page.clock.runFor(2000);
    const radiusAfter = await page.evaluate(() => state.walkingDistanceMinutes);
    expect(radiusAfter, "the wheel changed the walking radius").not.toBe(radiusBefore);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
    await expectRenders(page, 1);
    // The fix then lands. The fixture fix sits at the stand-in's own spot, so the list is unchanged and no new list is
    // drawn (a fix elsewhere could add one render: the accepted trade-off, never a stale-radius list).
    await fix(page);
    await advanceUntil(page, () => page.evaluate(() => !!window.__geo[0] && state.userLocation && !state.userLocation.isDefault));
    await page.clock.runFor(3000);
    await expectRenders(page, 1);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  for (const input of ["safari", "pinch"]) {
    test(`a ${input} radius gesture on the held static list rebuilds it at the new radius`, async ({ page }) => {
      await prepare(page);
      await page.goto("/nearby");
      await expectStaticIndex(page);
      await freezeAtPendingLocation(page);
      await letDatasetsArrive(page);
      const radiusBefore = await page.evaluate(() => state.walkingDistanceMinutes);
      await page.evaluate((kind) => {
        const canvas = els.canvas;
        const x = canvas.clientWidth / 2, y = canvas.clientHeight / 2;
        if (kind === "safari") {
          canvas.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }));
          const change = new Event("gesturechange", { bubbles: true, cancelable: true });
          Object.defineProperty(change, "scale", { value: 2 });
          canvas.dispatchEvent(change);
          canvas.dispatchEvent(new Event("gestureend", { bubbles: true, cancelable: true }));
        } else {
          canvas.setPointerCapture = () => {};
          canvas.releasePointerCapture = () => {};
          for (const [type, id, dx] of [["pointerdown", 7101, -40], ["pointerdown", 7102, 40], ["pointermove", 7102, 120], ["pointerup", 7102, 120], ["pointerup", 7101, -40]]) {
            canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x + dx, clientY: y, bubbles: true, cancelable: true }));
          }
        }
      }, input);
      await page.clock.runFor(2000);
      expect(await page.evaluate(() => state.walkingDistanceMinutes), "the gesture changed the walking radius").not.toBe(radiusBefore);
      await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
      await expectRenders(page, 1);
    });
  }

  test("a radius wheel on another screen leaves the hold alone, and Nearby still gets its one held render", { tag: "@desktop" }, async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    await page.click("#settingsToggle");
    await advanceUntil(page, () => page.evaluate(() => document.getElementById("inspectorTitle").textContent === "Settings"));
    await page.evaluate(() => els.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: 200, clientY: 200, bubbles: true, cancelable: true })));
    await page.clock.runFor(1000);
    await page.click("#nearbyToggle");
    await advanceUntil(page, () => page.evaluate(() => document.getElementById("inspectorTitle").textContent === "Epping Forest Finds"
      && !document.querySelector("#inspectorBody .settings-form")));
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await expectRenders(page, 0);
    await fix(page);
    await advanceUntil(page, () => page.evaluate(() => !document.querySelector("#inspectorBody .nearby-skeleton") && document.querySelector("#inspectorBody .nearest-item") !== null));
    await page.clock.runFor(3000);
    await expectRenders(page, 1);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  test("the held list is neither dimmed nor busy-looking, and a hung location leaves it settled", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await freezeAtPendingLocation(page);
    await expect(page.locator("#inspectorBody .nearest-list")).toHaveCSS("opacity", "1");
    await page.clock.runFor(9000);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-list")).toHaveCSS("opacity", "1");
    await expectRenders(page, 0);
  });

  test("a map-data failure keeps the server-rendered list, with no error replacing it, and leaves nothing busy", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await failBoot(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody")).not.toContainText("Couldn't load the map");
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  test("snapshot: Nearby, map data failed", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.clock.setFixedTime(new Date("2026-01-15T12:00:00Z"));
    await page.addInitScript(() => {
      const stub = { getCurrentPosition: (ok, err) => err({ code: 1, message: "denied" }), watchPosition: () => 1, clearWatch() {} };
      Object.defineProperty(navigator, "geolocation", { value: stub, configurable: true });
    });
    await failBoot(page);
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspector")).toHaveScreenshot("nearby-map-data-failed.png");
  });

  test("a category landing and a non-default-filter index are never held", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby/pubs/");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await freezeAtPendingLocation(page);
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
    await page.goto("/nearby?show=pubs");
    await page.waitForFunction(() => window.__geo.length > 0 && state.dataLoaded === true, null, { polling: 100 });
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });
});

test.describe("Nearby static index without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("keeps its real list, not marked busy", async ({ page }) => {
    await page.goto("/nearby");
    await expectStaticIndex(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#inspectorBody .nearest-list")).toHaveCSS("opacity", "1");
  });
});

// Forces boot's data step to fail, as a dead network or a broken deploy would, by making loadMapData throw.
async function failBoot(page) {
  await page.route(/js\/loader\.js/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nloadMapData = async () => { throw new Error("map data unavailable"); };` });
  });
}

// A cue asked for while boot holds the list (the live-event and first-tree cues are asked for at the first fix) is
// drawn by the one render on release, with its row brought into view in that same render.
test.describe("Nearby cues asked for during the hold", () => {
  test.use({ geolocation: FOREST_FIX, permissions: ["geolocation"] });

  test("a live event cue below the fold is on screen once the held list is drawn", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 500 });
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await mockEventsApi(page, [{
      id: "live-fair", name: "Autumn Forest Fair", description: "Stalls.", lat: FOREST_FIX.latitude, lon: FOREST_FIX.longitude,
      startsAt: "2026-06-13T10:00:00Z", endsAt: "2026-06-13T16:00:00Z", sourceUrl: "https://example.com/autumn-fair",
    }]);
    // No cattle: their rows land whenever /api/cows answers, and one arriving after the cue is revealed pushes it back down.
    await skipOnboarding(page);
    await page.route("**/api/cows**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars: [], pastures: [] }) }));
    await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
    const row = page.locator("#inspectorBody .nearest-item.is-cue");
    await expect(row).toBeVisible();
    await expect(row).toBeInViewport();
    expect(await page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop), "the row was scrolled into view").toBeGreaterThan(0);
  });

  // Cattle positions that answer late add rows above the cued one, after it has been scrolled into view.
  async function lateCattle(page) {
    await page.setViewportSize({ width: 390, height: 500 });
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    await mockEventsApi(page, [{
      id: "live-fair", name: "Autumn Forest Fair", description: "Stalls.", lat: FOREST_FIX.latitude + 0.0001, lon: FOREST_FIX.longitude,
      startsAt: "2026-06-13T10:00:00Z", endsAt: "2026-06-13T16:00:00Z", sourceUrl: "https://example.com/autumn-fair",
    }]);
    await skipOnboarding(page);
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    let answer;
    const held = new Promise((resolve) => { answer = resolve; });
    const collars = [1, 2, 3].map((n) => ({ serialNo: `LATE-${n}`, type: "cattle", position: { coordinates: [FOREST_FIX.longitude, FOREST_FIX.latitude + n / 100000] } }));
    await page.route("**/api/cows**", async (route) => { await held; await route.fulfill({ contentType: "application/json", body: JSON.stringify({ collars, pastures: [] }) }); });
    await gotoAndWaitForMap(page, "/nearby");
    await page.evaluate(() => { els.consentBanner.hidden = true; });
    const row = page.locator("#inspectorBody .nearest-item.is-cue");
    await expect(row).toBeInViewport({ ratio: 0.95 });
    const scrollTop = () => page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop);
    const arrive = async () => {
      answer();
      // The app gives up on a cattle request after 7s, which a slow machine can spend before this point: ask once more.
      await page.evaluate(() => refreshCowData({ force: true }));
      await expect(page.locator('#inspectorBody .nearest-item[data-overview-type="cow"]').first()).toBeAttached();
      await waitForFrames(page, 20);
    };
    return { row, scrollTop, arrive };
  }

  test("a live event cue stays on screen when late cattle positions add rows above it", async ({ page }) => {
    const { row, arrive } = await lateCattle(page);
    await arrive();
    await expect(row).toBeInViewport({ ratio: 0.95 });
  });

  // Rows off screen are given an estimated height until they are drawn (content-visibility). Where the phone's own font makes
  // them another height the browser nudges the scroll offset as they are drawn: that is not the reader scrolling.
  test("a live event cue stays on screen when late cattle arrive on a phone whose rows are taller than the estimate", async ({ page }) => {
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "#inspectorBody .nearest-item { min-height: 6.5rem; }";
      document.head.append(style);
    }));
    const { row, arrive } = await lateCattle(page);
    await arrive();
    await expect(row).toBeInViewport({ ratio: 0.95 });
  });

  test("late cattle positions do not move a cued list while the reader's keyboard focus is on a row", async ({ page }) => {
    const { row, scrollTop, arrive } = await lateCattle(page);
    await row.focus();
    const rest = await scrollTop();
    await arrive();
    await expect(row).toBeFocused();
    expect(await scrollTop(), "the reader's place is kept").toBe(rest);
  });

  test("late cattle positions do not move a cued list the reader has scrolled themselves", async ({ page }) => {
    const { scrollTop, arrive } = await lateCattle(page);
    await page.locator(".inspector-scroll").hover();
    await page.mouse.wheel(0, -2000);
    await expect.poll(scrollTop).toBe(0);
    await arrive();
    expect(await scrollTop(), "the reader's place is kept").toBe(0);
  });

  test("late cattle positions do not move a cued list the reader scrolled away from and back again", async ({ page }) => {
    const { scrollTop, arrive } = await lateCattle(page);
    const rest = await scrollTop();
    await page.locator(".inspector-scroll").hover();
    await page.mouse.wheel(0, 10);
    await expect.poll(scrollTop).toBe(rest + 10);
    await waitForFrames(page, 3);
    await page.mouse.wheel(0, -10);
    await expect.poll(scrollTop).toBe(rest);
    await waitForFrames(page, 3);
    await arrive();
    expect(await scrollTop(), "the reader's place is kept").toBe(rest);
  });

  test("the first-tree invitation is drawn after the hold and is not offered again once cleared", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "granted"));
    await page.route("**/api/features**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/api/community/overlay", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await gotoAndWaitForMap(page);
    await page.evaluate(() => { els.consentBanner.hidden = true; });
    const row = page.locator("#inspectorBody .nearest-item.is-cue");
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("ff-tree-adventure-seen-v1"))).toBe("1");
    await page.evaluate(() => { nearbyCueClear("adventure"); adventureMaybeShow(); });
    await waitForFrames(page, 5);
    await expect(row).toHaveCount(0);
  });

  test("an invitation asked for during the hold is drawn after it, once, and not offered again once cleared", async ({ page }) => {
    await prepare(page, { adventure: true });
    const releaseTrees = await holdTrees(page);
    await page.addInitScript(() => localStorage.setItem("ff-location-v1", "granted"));
    await page.route("**/api/features**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/api/community/overlay", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page, { treesHeld: true });
    await fix(page);
    await page.clock.runFor(300);
    await page.evaluate(() => { els.consentBanner.hidden = true; });
    // Position is known but the hold is still waiting for the trees (inside its 2s): the invitation is asked for now.
    await page.evaluate(() => adventureMaybeShow());
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toBeVisible();
    await expectRenders(page, 0);
    releaseTrees();
    await advanceUntil(page, () => page.evaluate(() => document.querySelector("#inspectorBody .nearest-item.is-cue") !== null), 2);
    expect(await page.evaluate(() => localStorage.getItem("ff-tree-adventure-seen-v1"))).toBe("1");
    await page.evaluate(() => { nearbyCueClear("adventure"); adventureMaybeShow(); });
    await page.clock.runFor(1000);
    await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toHaveCount(0);
  });

  test("a finger resting on a placeholder row does not delay the real list", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    await page.locator(".nearby-skel-row").first().hover();
    await page.mouse.down();
    await fix(page);
    await advanceUntil(page, () => rowsVisible(page));
    await page.mouse.up();
  });

  // Bare /nearby keeps its own list on screen through the hold, so a row on it can be pressed as the hold ends.
  test("a cue asked for during the hold is still drawn when a row is being pressed as the hold ends", async ({ page }) => {
    await prepare(page);
    await page.goto("/nearby");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    // A tree the list can draw, asked for while the hold is on; the fix then lands beside it, so the live list shows its row.
    const fixBesideTree = await page.evaluate(() => {
      const { item } = headsUpSortedEntries(overviewItemsForActiveFilter()).find((entry) => entry.type === "tree" && !entry.outOfRadius);
      nearbyCueRequest({ kind: "event", type: "tree", key: treeHashKey(item), topOnly: false, text: "cued" });
      return { latitude: item.latitude, longitude: item.longitude, accuracy: 10 };
    });
    expect(await page.evaluate(() => Boolean(nearbyCue)), "the cue is waiting for the hold to end").toBe(true);
    await page.locator("#inspectorBody .nearest-item").first().hover();
    await page.mouse.down();
    await page.evaluate((f) => window.__geo[0].ok({ coords: f, timestamp: Date.now() }), fixBesideTree);
    // Past the point where the hold would end, with the press still on.
    await page.clock.runFor(3000);
    await page.locator("#inspectorTitle").hover();
    await page.mouse.up();
    await advanceUntil(page, () => page.evaluate(() => document.querySelector("#inspectorBody .nearest-cue") !== null));
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });

  test("a cue whose row is not in the render at release is dropped, not drawn later", async ({ page }) => {
    await prepare(page);
    await page.goto("/app.html");
    await freezeAtPendingLocation(page);
    await letDatasetsArrive(page);
    // A cue asked for during the hold, for a row that will not be there (internal state: a stale cue is only
    // observable if its row later appears).
    await page.evaluate(() => nearbyCueRequest({ kind: "event", type: "cow", key: "absent", topOnly: false, text: "stale" }));
    await fix(page);
    await advanceUntil(page, () => rowsVisible(page));
    await page.clock.runFor(1000);
    await expectNoPendingCue(page);
    await expect(page.locator("#inspectorBody .nearest-cue")).toHaveCount(0);
  });
});
