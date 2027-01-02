// @ts-check
/**
 * Following a route to a selected place with the compass live: the walker, the whole route and the destination's pin stay
 * inside the part of the map clear of the panel, nav bar, floating buttons and top safe area, fill it as far as their
 * shape allows, and keep being refitted as the walker moves (spec/spec-data-rendering.md, "Heading-up selected navigation").
 */
const { test, expect } = require("@playwright/test");
const { openNearby } = require("./helpers");

const PUB = { name: "The Forest Gate Inn", key: "id:way/184557745" };
// South-west of the pub on Bell Common, then three stages of the walk towards it. The last is still far enough off that the
// closest view a selected place gets (120 m across the map's short side) is not what decides the zoom.
const WALK = [
  { latitude: 51.6872, longitude: 0.0918 },
  { latitude: 51.6880, longitude: 0.0933 },
  { latitude: 51.6888, longitude: 0.0948 },
  { latitude: 51.6894, longitude: 0.0960 },
];

test.use({
  viewport: { width: 390, height: 844 },
  geolocation: { ...WALK[0], accuracy: 8 },
  permissions: ["geolocation"],
});

/** Real orientation events, as a phone held flat sends them, at whatever heading `window.__aim` says. */
async function startCompass(page) {
  await watchPin(page);
  await page.evaluate(() => {
    window.__aim = 0;
    window.__pitch = 0;
    setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
      alpha: (360 - window.__aim) % 360, beta: window.__pitch, gamma: 0, absolute: true,
    })), 50);
  });
}

async function watchPin(page) {
  await page.evaluate(() => {
    // What the app draws as the destination's pin: the last pin shape painted over the destination's own point.
    const draw = window.drawMapPinShape;
    window.drawMapPinShape = (ctx, x, y, size, highValue) => {
      const shape = draw(ctx, x, y, size, highValue);
      const target = typeof selectedCompassTarget === "function" && selectedCompassTarget();
      if (target && ctx.canvas === els.overlayCanvas) {
        const project = tiltActive() ? worldToScreenForOverlayTilted : headingUpActive() ? worldToScreenForOverlay : worldToScreen;
        const at = project(target.point);
        if (Math.hypot(at.x - x, at.y - y) < 4 * pixelRatio()) window.__pin = { cx: shape.cx, cy: shape.cy, r: shape.R, tipY: y };
      }
      return shape;
    };
  });
}

async function aim(page, offsetFromDestination) {
  await page.evaluate((offset) => {
    const from = state.userLocation.point;
    const to = state.selected.item.point;
    // World y grows southwards, as the screen's does.
    const bearing = (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180) / Math.PI;
    window.__aim = (bearing - offset + 720) % 360;
  }, offsetFromDestination);
}

/** The camera, the heading and any pin fade have held still for a run of frames. */
async function settle(page) {
  // Count a fresh run of frames after each input; the prior sample may already have been settled.
  await page.evaluate(() => { window.__still = 0; window.__stillKey = null; });
  await page.waitForFunction(() => {
    const v = state.viewport;
    const key = [v.scale.toFixed(4), v.tx.toFixed(0), v.ty.toFixed(0), (state.compassHeading || 0).toFixed(1)].join("|");
    const aimReached = !Number.isFinite(window.__aim) || Math.abs(shortestCompassDelta(state.compassHeading, window.__aim)) < 0.1;
    const busy = !aimReached || state.viewportAnimationTo != null || state.headingUpEntryAnim != null || state.locationGlide != null
      || state.headingUpScaleEasing || state.headingUpAnchorEasing || state.headingUpAcrossEasing;
    window.__still = key === window.__stillKey && !busy ? (window.__still || 0) + 1 : 0;
    window.__stillKey = key;
    return window.__still >= 30;
  }, null, { polling: "raf", timeout: 30_000 });
}

async function choosePub(page) {
  await openNearby(page);
  await startCompass(page);
  await page.waitForFunction(() => state.compassHeading != null && state.dataLoaded);
  await page.evaluate((key) => focusOverviewItem("landmark", key), PUB.key);
  await expect(page.locator("#inspectorTitle")).toContainText(PUB.name);
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30_000 });
  await page.waitForFunction(() => selectedRoutePoints(state.selected.item).length > 2);
}

async function walkTo(page, context, place) {
  await context.setGeolocation({ ...place, accuracy: 8 });
  await page.waitForFunction((lat) => Math.abs(state.rawUserLocation.latitude - lat) < 1e-9, place.latitude);
}

/** Where everything is on screen (CSS px), against the map clear of the panel, nav bar and floating buttons. */
function look(page) {
  return page.evaluate(() => {
    draw();
    const dpr = pixelRatio();
    const stage = els.mapStage.getBoundingClientRect();
    const covers = [els.inspector, els.inspectorActions].map((el) => el.getBoundingClientRect());
    const bottom = Math.min(stage.bottom, ...covers.filter((r) => r.height > 0).map((r) => r.top));
    const clear = { left: stage.left, right: stage.right, top: stage.top + aheadSafeTopPx(), bottom };
    const buttons = [...els.mapStage.querySelectorAll("button")]
      .filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.top < bottom);
    const css = (p) => ({ x: stage.left + p.x / dpr, y: stage.top + p.y / dpr });
    const target = selectedCompassTarget();
    const route = selectedRoutePoints(target).map((p) => css(worldToScreen(p)));
    const pin = window.__pin;
    const head = css({ x: pin.cx, y: pin.cy });
    const r = pin.r / dpr;
    const pinBox = { left: head.x - r * 1.2, right: head.x + r * 1.2, top: head.y - r, bottom: css({ x: 0, y: pin.tipY }).y };
    const you = css(worldToScreen(state.userLocation.point));
    const xs = [...route.map((p) => p.x), pinBox.left, pinBox.right, you.x];
    const ys = [...route.map((p) => p.y), pinBox.top, pinBox.bottom, you.y];
    const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    const covered = [...route, you, { x: pinBox.left, y: pinBox.top }, { x: pinBox.right, y: pinBox.top }, { x: pinBox.right, y: pinBox.bottom }]
      .filter((p) => buttons.some((b) => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom));
    const share = { across: (box.right - box.left) / (clear.right - clear.left), down: (box.bottom - box.top) / (clear.bottom - clear.top) };
    // How much ground the map's shorter side shows: a selected place is never framed closer than 120 m of it.
    const walker = unprojectPoint(state.userLocation.point);
    const metres = distanceMetres(walker.latitude, walker.longitude, target.latitude, target.longitude);
    const tip = css(worldToScreen(target.point));
    const groundAcross = Math.min(clear.right - clear.left, clear.bottom - clear.top) * metres / Math.hypot(tip.x - you.x, tip.y - you.y);
    return {
      clear, box, share, you, covered: covered.length, groundAcross,
      scale: state.viewport.scale, free: state.freePan,
    };
  });
}

/** Everything inside the clear area with a margin, and filling a fair share of whichever way binds. */
function expectFramed(seen, what, { fill = 0.62, closest = 140 } = {}) {
  const { clear, box, share } = seen;
  const MARGIN = 6;
  expect.soft(box.left - clear.left, `${what}: left edge`).toBeGreaterThanOrEqual(MARGIN);
  expect.soft(clear.right - box.right, `${what}: right edge`).toBeGreaterThanOrEqual(MARGIN);
  expect.soft(box.top - clear.top, `${what}: top edge`).toBeGreaterThanOrEqual(MARGIN);
  expect.soft(clear.bottom - box.bottom, `${what}: bottom edge`).toBeGreaterThanOrEqual(MARGIN);
  expect.soft(seen.covered, `${what}: nothing under a floating button`).toBe(0);
  // Unless the map is already as close as it goes.
  if (seen.groundAcross < closest) return;
  expect.soft(Math.max(share.across, share.down), `${what}: fills the clear map (across ${share.across.toFixed(2)}, down ${share.down.toFixed(2)})`)
    .toBeGreaterThanOrEqual(fill);
}

for (const [name, offset] of [["ahead", 0], ["off to the right", 75], ["off to the left", -75], ["to one side and behind", 135]]) {
  test(`the walk to a pub ${name} fills the map and stays on it as the walker nears it`, async ({ page, context }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await choosePub(page);
    for (const [stage, place] of WALK.entries()) {
      if (stage > 0) await walkTo(page, context, place);
      await aim(page, offset);
      await settle(page);
      expectFramed(await look(page), `stage ${stage + 1}`);
    }
  });
}

test("turning a little on the way never leaves the pub or the route off the map", async ({ page, context }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await choosePub(page);
  await aim(page, 60);
  await settle(page);
  // Small turns and a few steps, each the kind the camera holds still through.
  const start = await page.evaluate(() => window.__aim);
  for (const [turn, stage] of [[-9, 0], [-16, 0], [-6, 1], [8, 1], [15, 1], [4, 2]]) {
    await walkTo(page, context, WALK[stage]);
    await page.evaluate((heading) => { window.__aim = (heading + 360) % 360; }, start + turn);
    await settle(page);
    expectFramed(await look(page), `turned ${turn} at stage ${stage + 1}`, { fill: 0.55 });
  }
});

test("standing still with a restless compass, the map does not breathe or bob", async ({ page }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await choosePub(page);
  await aim(page, 60);
  await settle(page);
  const start = await page.evaluate(() => window.__aim);
  const rest = await look(page);
  for (const wobble of [1.5, -1.5, 2, -2, 1, 0]) {
    await page.evaluate((heading) => { window.__aim = (heading + 360) % 360; }, start + wobble);
    await settle(page);
    const now = await look(page);
    expect(Math.abs(now.scale / rest.scale - 1), `zoom at ${wobble}`).toBeLessThan(0.04);
    expect(Math.hypot(now.you.x - rest.you.x, now.you.y - rest.you.y), `walker at ${wobble}`).toBeLessThan(8);
  }
});

test("a finger resting on the map does not stop it following the walk", async ({ page, context }) => {
  test.slow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await choosePub(page);
  await aim(page, 0);
  await settle(page);
  const box = await page.locator("#mapCanvas").boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + 120 };
  const touch = await context.newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x + 3, y: at.y + 2 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await walkTo(page, context, WALK[2]);
  await aim(page, 0);
  await settle(page);
  const seen = await look(page);
  expect(seen.free).toBe(false);
  expectFramed(seen, "after the touch");
});


// A notched phone held up in 3D: the status bar covers the top of the map.
for (const pitch of [0, 55]) {
  test(`the pub's pin stays clear of the status bar with the phone held at ${pitch} degrees`, async ({ page, context }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--safe-area-inset-top", "47px"));
    });
    await choosePub(page);
    expect(await page.evaluate(() => map3dPreferenceMode())).toBe("auto");
    await expect(page.locator("#placesMapStage")).toHaveAttribute("data-mode", "hidden");
    await page.evaluate((beta) => { window.__pitch = beta; }, pitch);
    for (const [stage, offset] of [[0, 0], [1, 60], [2, -60]]) {
      await walkTo(page, context, WALK[stage]);
      await aim(page, offset);
      await settle(page);
      expect(await page.evaluate(() => [aheadSafeTopPx(), tiltActive()])).toEqual([47, pitch > 0]);
      expectFramed(await look(page), `stage ${stage + 1}`, { fill: 0.55 });
    }
  });
}

// No compass: the map stays north-up, and follows the walk all the same.
for (const panel of ["open", "folded away"]) {
  test(`without a compass, the walk still fills the map as the walker nears the pub with the panel ${panel}`, async ({ page, context }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openNearby(page);
    await watchPin(page);
    await page.evaluate((key) => focusOverviewItem("landmark", key), PUB.key);
    await expect(page.locator("#inspectorTitle")).toContainText(PUB.name);
    await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30_000 });
    await page.waitForFunction(() => selectedRoutePoints(state.selected.item).length > 2);
    await settle(page);
    if (panel === "folded away") {
      await page.evaluate(() => setInspectorMinimized(true));
      await settle(page);
    }
    for (const [stage, place] of WALK.entries()) {
      if (stage === 0) continue;
      await walkTo(page, context, place);
      await settle(page);
      expectFramed(await look(page), `stage ${stage + 1}`, { fill: 0.6, closest: 200 });
    }
  });
}
