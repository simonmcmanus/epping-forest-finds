// @ts-check
// Pinch, trackpad pinch and wheel resize the walking-radius ring on Nearby and the screens that keep it behind
// them, with or without a location fix, showing the minutes as they go (and a one-time hint the first time).
// The Nearby panel also carries the Settings slider as another way to set it.
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const HINT_TEXT = "Pinch to change how far you're searching";

// A desktop trackpad pinch: ctrl+wheel in small deltas (dispatched, so it behaves the same on the phone project).
async function trackpadPinch(page, deltaY = -40, steps = 6) {
  await page.evaluate(({ deltaY, steps }) => {
    const rect = els.canvas.getBoundingClientRect();
    for (let i = 0; i < steps; i += 1) {
      els.canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaY, ctrlKey: true, deltaMode: 0, clientX: rect.left + rect.width / 2, clientY: rect.top + 120, bubbles: true, cancelable: true,
      }));
    }
  }, { deltaY, steps });
}

async function touchCanvas(page, action, { startHalfGap = 0, endHalfGap = 0 } = {}) {
  await page.evaluate(({ action, startHalfGap, endHalfGap }) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + 120;
    const fire = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
    }));
    if (action === "down") {
      fire("pointerdown", 1001, cx - startHalfGap);
      fire("pointerdown", 1002, cx + startHalfGap);
    } else if (action === "move") {
      const step = endHalfGap >= startHalfGap ? 10 : -10;
      for (let gap = startHalfGap + step; step > 0 ? gap <= endHalfGap : gap >= endHalfGap; gap += step) {
        fire("pointermove", 1001, cx - gap);
        fire("pointermove", 1002, cx + gap);
      }
    } else {
      fire("pointerup", 1001, cx - endHalfGap);
      fire("pointerup", 1002, cx + endHalfGap);
    }
  }, { action, startHalfGap, endHalfGap });
}

const radiusLabel = (page) => page.locator("#radiusGestureLabel");
const minutes = (page) => page.evaluate(() => state.walkingDistanceMinutes);

// Holds the label on screen (a test cannot race its short linger) once a gesture has put it there.
async function holdRadiusLabel(page) {
  await page.evaluate(() => { clearTimeout(radiusGestureLabelTimer); radiusGestureLabelTimer = null; });
}

// Stops the label's linger timer before a gesture, so it cannot go while a busy machine is still easing the map.
async function keepRadiusLabel(page) {
  await page.evaluate(() => { window.scheduleRadiusGestureLabelHide = () => {}; });
}

// The map at rest with the label on it: the pinch's glide, the camera fit and the tilt have landed and the label has stopped moving.
async function waitForRadiusLabelAtRest(page) {
  let lastHeight = 0;
  await expect.poll(async () => {
    const now = await page.evaluate(() => ({
      landed: !zoomGestureLive() && !state.viewportAnimationFrame && state.tiltBetaSmoothed === state.tiltBetaTarget,
      height: els.radiusGestureLabel.getBoundingClientRect().height,
    }));
    const stable = now.landed && now.height > 0 && Math.abs(now.height - lastHeight) < 0.1;
    lastHeight = now.height;
    return stable;
  }, { intervals: [100] }).toBe(true);
}

// A pinch leaves the radius between the slider's steps; the thumb sits on the nearest one.
async function markHintSeen(page) {
  await page.addInitScript(() => localStorage.setItem("ff-radius-pinch-hint-seen-v1", "1"));
}

test.describe("Radius gesture with no location fix", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
    expect(await page.evaluate(() => state.userLocation)).toBeNull();
  });

  test("a trackpad pinch with no fix resizes the ring and shows its minutes", { tag: "@desktop" }, async ({ page }) => {
    const before = await minutes(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect.poll(() => minutes(page)).toBeLessThan(before);
    // The label follows the ring's glide and settles on its final minutes.
    await expect.poll(() => page.evaluate(() => (
      document.getElementById("radiusGestureValue").textContent === formatWalkingRadius(state.walkingDistanceMinutes)
    ))).toBe(true);
  });

  test("a two-finger pinch with no fix resizes the ring", async ({ page }) => {
    const before = await minutes(page);
    await touchCanvas(page, "down", { startHalfGap: 40 });
    await touchCanvas(page, "move", { startHalfGap: 40, endHalfGap: 140 });
    await expect(radiusLabel(page)).toBeVisible();
    await touchCanvas(page, "up", { endHalfGap: 140 });
    await expect.poll(() => minutes(page)).toBeLessThan(before);
  });
});

test.describe("Radius gesture with a location fix", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  });

  test("a trackpad pinch with a fix resizes the ring and shows its minutes", { tag: "@desktop" }, async ({ page }) => {
    const before = await minutes(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect.poll(() => minutes(page)).toBeLessThan(before);
  });

  test("the radius label goes away once the pinch has finished", async ({ page }) => {
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
  });

  test("the pinch hint shows the first time only", async ({ page }) => {
    await trackpadPinch(page);
    await expect(page.locator("#radiusGestureHint")).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toHaveText(HINT_TEXT);
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
    await trackpadPinch(page, 40);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toBeHidden();
    // Remembered across visits, too.
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toBeHidden();
  });

  test("the pinch hint is readable: it sits on the map, clear of the Nearby panel", async ({ page }) => {
    await trackpadPinch(page);
    await expect(page.locator("#radiusGestureHint")).toBeVisible();
    const hint = await page.locator("#radiusGestureLabel").boundingBox();
    const panel = await page.locator("#inspector").boundingBox();
    expect(hint).not.toBeNull();
    const overlaps = hint.x < panel.x + panel.width && hint.x + hint.width > panel.x
      && hint.y < panel.y + panel.height && hint.y + hint.height > panel.y;
    expect(overlaps, "the hint should not sit under the Nearby panel").toBe(false);
    // The label is pointer-events: none, so hit-testing cannot see it: check it is on the map, inside the viewport.
    const viewport = page.viewportSize();
    expect(hint.x).toBeGreaterThanOrEqual(0);
    expect(hint.x + hint.width).toBeLessThanOrEqual(viewport.width);
    expect(hint.y).toBeGreaterThanOrEqual(0);
  });

  test("the radius label stays on one line, with the walking figure beside the minutes, even at three digits", async ({ page }) => {
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await page.evaluate(() => showRadiusGestureLabel(100));
    const figure = await page.locator(".radius-gesture-figure").boundingBox();
    const icon = await page.locator("#radiusGestureIcon img").boundingBox();
    const value = await page.locator("#radiusGestureValue").boundingBox();
    const label = await radiusLabel(page).boundingBox();
    expect(icon, "the walking picture is drawn").not.toBeNull();
    // One line: the icon and the number share a row, and the figure is about one text line tall.
    expect(Math.abs((icon.y + icon.height / 2) - (value.y + value.height / 2))).toBeLessThan(4);
    expect(figure.height).toBeLessThan(40);
    // The label is wider than its three-digit figure needs to wrap: its height is one figure plus the hint's padding only.
    expect(label.height).toBeLessThan(120);
  });

  test("the radius label sits on top of the ring and follows it as the radius changes", async ({ page }) => {
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    const gapAndDrift = async () => page.evaluate(() => {
      const geometry = walkingRadiusScreenGeometry();
      const stage = els.mapStage.getBoundingClientRect();
      const canvas = els.canvas.getBoundingClientRect();
      const scale = canvas.width / state.canvasLogicalWidth;
      const ringTop = canvas.top - stage.top + (geometry.center.y - geometry.radiusPx) * scale;
      const box = els.radiusGestureLabel.getBoundingClientRect();
      // A ring whose top is off the screen keeps its label on the screen edge, so the gap is only checked when the top shows.
      return { gap: ringTop - box.bottom, ringTopShows: ringTop > stage.top + 80, onScreen: box.top >= stage.top && box.bottom <= stage.bottom + 1 };
    });
    const first = await gapAndDrift();
    expect(first.onScreen).toBe(true);
    if (first.ringTopShows) {
      expect(first.gap).toBeGreaterThanOrEqual(0);
      expect(first.gap).toBeLessThan(24);
    }
    await trackpadPinch(page, 40);
    const second = await gapAndDrift();
    expect(second.onScreen).toBe(true);
    if (second.ringTopShows) {
      expect(second.gap).toBeGreaterThanOrEqual(0);
      expect(second.gap).toBeLessThan(24);
    }
  });

  test("a two-finger pinch does not make the browser lay the page out again several times a frame", async ({ page }) => {
    // Each frame of a pinch used to re-measure the Nearby panel (a forced layout) on top of the frame's own: on a phone
    // that stacked up as judder. One layout a frame, for the frame's own changes, is what a smooth pinch costs.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const layouts = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "LayoutCount").value;
    await touchCanvas(page, "down", { startHalfGap: 40 });
    // Let the gesture's first frame (which measures once, by design) pass.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const before = await layouts();
    const frames = 40;
    await page.evaluate(({ frames }) => new Promise((resolve) => {
      const canvas = els.canvas;
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + 120;
      const fire = (id, x) => canvas.dispatchEvent(new PointerEvent("pointermove", {
        pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
      }));
      let frame = 0;
      const tick = () => {
        const gap = 40 + frame * 3;
        fire(1001, cx - gap);
        fire(1002, cx + gap);
        frame += 1;
        if (frame < frames) requestAnimationFrame(tick); else requestAnimationFrame(() => resolve());
      };
      requestAnimationFrame(tick);
    }), { frames });
    const perFrame = ((await layouts()) - before) / frames;
    await touchCanvas(page, "up", { endHalfGap: 160 });
    expect(perFrame, "layouts per pinch frame").toBeLessThan(1.6);
  });

  test("a two-finger pinch keeps its pins painted without searching the places again on every frame", async ({ page }) => {
    // Late data still owes the list one rebuild of its own just after boot: let that pass first.
    await expect.poll(() => page.evaluate(() => overviewRefreshPending())).toBe(false);
    // The radius changes on every frame of a pinch, and painting the held pins used to look up what lies inside the new
    // radius each time: every tree and place in the forest measured again, over half of the frame's script time.
    await expect.poll(() => page.evaluate(() => _drawnMarkerSpecs.length), { message: "pins on the map before the pinch" }).toBeGreaterThan(0);
    await touchCanvas(page, "down", { startHalfGap: 40 });
    const seen = await page.evaluate((frames) => new Promise((resolve) => {
      const canvas = els.canvas;
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + 120;
      const fire = (id, x) => canvas.dispatchEvent(new PointerEvent("pointermove", {
        pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
      }));
      // The community prompt for a tree nearby draws the list once for itself if a fix brings it up just now.
      communityNudgeCheck = () => {};
      const realScan = scanOverviewItemsAround;
      let scans = 0;
      scanOverviewItemsAround = (...args) => { scans += 1; return realScan(...args); };
      const radii = new Set();
      let framesWithPins = 0;
      let frame = 0;
      const tick = () => {
        if (frame > 0) {
          radii.add(state.walkingDistanceMinutes);
          if (_drawnMarkerSpecs.length > 0) framesWithPins += 1;
        }
        if (frame === frames) {
          scanOverviewItemsAround = realScan;
          resolve({ scans, radii: radii.size, framesWithPins });
          return;
        }
        frame += 1;
        fire(1001, cx - 40 - frame);
        fire(1002, cx + 40 + frame);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }), 30);
    await touchCanvas(page, "up", { endHalfGap: 70 });
    expect(seen.radii, "the radius follows the fingers frame by frame").toBeGreaterThan(20);
    expect(seen.framesWithPins, "the pins stay painted throughout").toBeGreaterThanOrEqual(29);
    expect(seen.scans, "searches of the places during the pinch").toBe(0);
    // Letting go does search once more, so the pins and the list are the ones for the new radius.
    await expect.poll(() => page.evaluate(() => zoomGestureLive())).toBe(false);
    await expect.poll(() => page.evaluate(() => activeIconLookup() === _nearbyIconLookupCache.result
      && _nearbyIconLookupCache.key.includes(`|${state.walkingDistanceMinutes}|`))).toBe(true);
  });

  test("a location fix that lands during a pinch updates the list when the fingers lift, not in the middle of it", async ({ page, context }) => {
    await expect.poll(() => page.evaluate(() => overviewRefreshPending())).toBe(false);
    await touchCanvas(page, "down", { startHalfGap: 40 });
    await touchCanvas(page, "move", { startHalfGap: 40, endHalfGap: 80 });
    await page.evaluate(() => {
      // The community prompt for a tree nearby is a card of its own, added to the list when a fix brings it up.
      communityNudgeCheck = () => {};
      const real = selectOverview;
      window.__rebuilds = 0;
      selectOverview = (...args) => { window.__rebuilds += 1; return real(...args); };
      window.__fixAt = state.lastLocationUpdateAt;
    });
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0005 });
    await page.waitForFunction(() => state.lastLocationUpdateAt !== window.__fixAt);
    expect(await page.evaluate(() => window.__rebuilds), "list rebuilds while the fingers are down").toBe(0);
    await touchCanvas(page, "up", { endHalfGap: 80 });
    await expect.poll(() => page.evaluate(() => window.__rebuilds), "the list is rebuilt once they lift").toBeGreaterThan(0);
  });

  async function tiltMap(page) {
    await page.evaluate(() => {
      state.tiltBetaTarget = 55;
      state.tiltBetaSmoothed = 55;
      alignHeadingUpNavigationViewport({ force: true });
    });
    await waitForUiToSettle(page);
  }

  // Where the label is drawn, in the stage, with the ring's projected top edge to compare it against.
  async function labelOnScreen(page) {
    return page.evaluate(() => {
      const label = els.radiusGestureLabel;
      const stage = els.mapStage.getBoundingClientRect();
      const box = label.getBoundingClientRect();
      // The box's top and bottom edges as drawn (through the whole transform, perspective included).
      const matrix = new DOMMatrix(getComputedStyle(label).transform);
      const corner = (x, y) => {
        const p = matrix.transformPoint(new DOMPoint(x, y));
        return { x: p.x / p.w, y: p.y / p.w };
      };
      const topEdge = Math.abs(corner(label.offsetWidth, 0).x - corner(0, 0).x);
      const bottomEdge = Math.abs(corner(label.offsetWidth, label.offsetHeight).x - corner(0, label.offsetHeight).x);
      return {
        topEdge,
        bottomEdge,
        text: label.textContent.trim(),
        box: { left: box.left - stage.left, right: box.right - stage.left, top: box.top - stage.top, bottom: box.bottom - stage.top },
        layoutHeight: label.offsetHeight,
        stage: { width: stage.width, height: stage.height },
        ringTop: (() => {
          const g = walkingRadiusScreenGeometry();
          const p = tiltProjectScreenPoint({ x: g.center.x, y: g.center.y - g.radiusPx });
          const canvas = els.canvas.getBoundingClientRect();
          return canvas.top - stage.top + p.y * (canvas.width / state.canvasLogicalWidth);
        })(),
      };
    });
  }

  test("in 3D the radius label lies on the ground above the ring, on one line, on screen and clear of the panel", async ({ page }) => {
    await markHintSeen(page);
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true);
    await tiltMap(page);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    await keepRadiusLabel(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await page.evaluate(() => showRadiusGestureLabel(100));
    // The pitch and the camera fit are still easing after the pinch: read the label once they have landed.
    await waitForRadiusLabelAtRest(page);
    const seen = await labelOnScreen(page);
    // Lying down: its far edge is drawn narrower than its near edge, as the ground behind the ring is.
    expect(seen.topEdge).toBeLessThan(seen.bottomEdge);
    // Readable: lengthened on the ground so it is drawn about as tall as the upright label, not squashed flat.
    expect(seen.box.bottom - seen.box.top).toBeGreaterThan(seen.layoutHeight * 0.8);
    // Above the ring, attached to it (a ring whose far edge is off the screen keeps its label on the screen edge).
    if (seen.ringTop > 120) {
      expect(seen.box.bottom).toBeLessThanOrEqual(seen.ringTop + 1);
      expect(seen.ringTop - seen.box.bottom).toBeLessThan(40);
    }
    expect(seen.box.left).toBeGreaterThanOrEqual(0);
    expect(seen.box.right).toBeLessThanOrEqual(seen.stage.width);
    expect(seen.box.top).toBeGreaterThanOrEqual(0);
    const panel = await page.locator("#inspector").boundingBox();
    const label = await radiusLabel(page).boundingBox();
    const overlaps = label.x < panel.x + panel.width && label.x + label.width > panel.x
      && label.y < panel.y + panel.height && label.y + label.height > panel.y;
    expect(overlaps, "the label should not sit under the Nearby panel").toBe(false);
    // Still one line with the walking picture beside the minutes at three digits.
    expect(await page.locator("#radiusGestureIcon img").count()).toBe(1);
    expect(await page.evaluate(() => els.radiusGestureLabel.classList.contains("is-on-ground"))).toBe(true);
  });

  test("snapshot: radius label lying on the ground in 3D", async ({ page }) => {
    await markHintSeen(page);
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true);
    await tiltMap(page);
    // The 3D ask is not what this shows.
    const notNow = page.getByRole("button", { name: "Not now" });
    if (await notNow.isVisible()) await notNow.click();
    await keepRadiusLabel(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    // The glide has landed, so the ring (and the places inside it) is the same every run.
    await waitForRadiusLabelAtRest(page);
    await page.evaluate(() => { applyWalkingRadiusGesture(10); refreshNearbyRadiusView(); });
    await waitForUiToSettle(page);
    await waitForRadiusLabelAtRest(page);
    await settleMapIconsAndDraw(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page).toHaveScreenshot("radius-label-3d.png", { fullPage: false });
  });

  test("snapshot: radius label while pinching", async ({ page }) => {
    await markHintSeen(page);
    await page.reload();
    await page.waitForFunction(() => state.dataLoaded === true);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(page.locator("#radiusGestureHint")).toBeHidden();
    await holdRadiusLabel(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("radius-label-while-pinching.png", { fullPage: false });
  });

  test("snapshot: radius pinch hint on first pinch", async ({ page }) => {
    await trackpadPinch(page);
    await expect(page.locator("#radiusGestureHint")).toBeVisible();
    await holdRadiusLabel(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("radius-pinch-hint.png", { fullPage: false });
  });
});

test.describe("Radius gesture snapshots with no fix", () => {
  test("snapshot: nearby without a fix showing the ring", async ({ page }) => {
    await markHintSeen(page);
    await setup(page);
    await trackpadPinch(page);
    await expect(radiusLabel(page)).toBeVisible();
    await expect(radiusLabel(page)).toBeHidden({ timeout: 8000 });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-no-fix-ring.png", { fullPage: false });
  });
});
