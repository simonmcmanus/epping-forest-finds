// @ts-check
// Deliberate, user-triggered camera moves that cover real distance get the cinematic zoom-out arc;
// small moves and continuous camera work (GPS follow, drag return) stay a plain ease.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, waitForFrames, waitForNearbyListStable } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
// The arc is extra motion, so it is off under reduced motion (the project default); these tests
// opt in the way a user without that setting would be.
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

async function startSampling(page) {
  await page.evaluate(() => {
    window.__camera = [];
    const sample = () => {
      window.__camera.push(state.viewport.scale);
      window.__cameraFrame = requestAnimationFrame(sample);
    };
    sample();
  });
}

async function stopSampling(page) {
  return page.evaluate(() => {
    cancelAnimationFrame(window.__cameraFrame);
    return window.__camera;
  });
}

async function camerasAtRest(page) {
  await expect.poll(() => page.evaluate(() => state.viewportAnimationFrame == null && state.viewportAnimationTo == null)).toBe(true);
  await waitForFrames(page, 4);
}

// How far the scale dipped below the lower of the move's two endpoints.
function dipBelowEndpoints(scales) {
  const start = scales[0];
  const end = scales[scales.length - 1];
  return 1 - Math.min(...scales) / Math.min(start, end);
}

const FIND_LARGEST_GROUP = `(() => {
  const dpr = pixelRatio();
  const markers = buildMapMarkers(activeIconLookup(), worldToScreen).sort((a, b) => b.items.length - a.items.length);
  for (const marker of markers) {
    if (marker.items.length < 2) continue;
    const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
    const point = { x: box.left + 8 * dpr, y: box.top + box.height / 2 };
    const hit = findClusterHit(point);
    if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0]) return { point, count: marker.items.length };
  }
  return null;
})()`;

// Taps the largest group badge once the browse point has landed, finding and tapping it in one page step. The browse
// slide ends on its own clock, before the draw that puts the camera on the far point, and until then the map is still
// framed (or grouped) for where the user stands, with no group to find. Fails if no badge is ever tappable there.
async function tapLargestGroup(page) {
  await waitForNearbyListStable(page);
  const found = await page.waitForFunction(`(() => {
    if (state.nearbyOriginTransition || state.viewportAnimationTo || markerGroupingPaused()) return null;
    const group = ${FIND_LARGEST_GROUP};
    if (!group) return null;
    const rect = (els.mapStage || els.canvas).getBoundingClientRect();
    const dpr = pixelRatio();
    const at = { clientX: rect.left + (group.point.x - state.canvasInsetX) / dpr, clientY: rect.top + (group.point.y - state.canvasInsetY) / dpr };
    els.canvas.setPointerCapture = () => {};
    els.canvas.releasePointerCapture = () => {};
    for (const type of ["pointerdown", "pointerup"]) {
      els.canvas.dispatchEvent(new PointerEvent(type, { ...at, pointerId: 2001, bubbles: true, cancelable: true, pointerType: "touch" }));
    }
    return group;
  })()`, null, { polling: "raf" });
  return found.jsonValue();
}

// Every frame of the move that is actually painted: the camera's scale plus where the user and the
// selected place are drawn. It hooks the end of the app's own draw (postDraw) rather than running its
// own requestAnimationFrame loop. A separate loop runs before the camera tween's tick within a frame,
// so on a starved page it reads the previous tick's viewport against the clock-driven origin slide, a
// state the app never paints, and reports the place off the canvas in a frame nobody sees.
async function startFrameTrace(page) {
  await page.evaluate(() => {
    window.__frames = [];
    window.__postDrawOriginal = postDraw;
    postDraw = function tracedPostDraw(...args) {
      const result = window.__postDrawOriginal.apply(this, args);
      const target = state.selected ? selectedCompassTarget() : null;
      const at = (point) => {
        if (!point) return null;
        const p = worldToScreen(point);
        return { x: p.x, y: p.y };
      };
      window.__frames.push({
        scale: state.viewport.scale,
        user: state.userLocation ? at(state.userLocation.point) : null,
        place: target && target.point ? at(target.point) : null,
        width: els.canvas.width,
        height: els.canvas.height,
      });
      return result;
    };
  });
}

async function stopFrameTrace(page) {
  return page.evaluate(() => {
    postDraw = window.__postDrawOriginal;
    return window.__frames;
  });
}

// Runs `action` (a function body string evaluated in the page, e.g. a click) and plays out the whole
// camera move with frames driven by hand at 60fps and the app's clock following them, so the painted
// frame sequence does not depend on how fast this machine draws (a starved CI runner may manage only a
// few real frames a second, which made single-frame jumps larger). The heading-up compass freshness is
// refreshed from inside the driver, since the real timer cannot fire while the clock is held.
// Returns the postDraw trace plus what `action` returned.
async function playMoveFrameByFrame(page, action) {
  return page.evaluate(`(() => {
    const queued = [];
    let nextId = 0;
    const realRaf = window.requestAnimationFrame;
    const realCaf = window.cancelAnimationFrame;
    const realNow = performance.now;
    const clockStart = realNow.call(performance);
    let now = 1000;
    performance.now = () => clockStart + (now - 1000);
    window.requestAnimationFrame = (fn) => { nextId += 1; queued.push({ id: nextId, fn }); return nextId; };
    window.cancelAnimationFrame = (id) => { const at = queued.findIndex((q) => q.id === id); if (at >= 0) queued.splice(at, 1); };
    try {
      // A draw the page already queued on the real rAF would stop requestDraw queuing one here.
      if (state.animationFrame != null) { realCaf.call(window, state.animationFrame); state.animationFrame = null; }
      state.compassLastEventAt = performance.now();
      const returned = (() => { ${action} })();
      let still = 0;
      for (let i = 0; i < 2000 && queued.length; i += 1) {
        const frame = queued.shift();
        const isCameraTick = frame.id === state.viewportAnimationFrame;
        if (isCameraTick) now += 16;
        state.compassLastEventAt = performance.now();
        frame.fn(now);
        const moving = state.viewportAnimationTo != null || state.nearbyOriginTransition != null || state.viewportAnimationFrame != null;
        still = moving ? 0 : still + 1;
        if (still >= 10) break;
      }
      return { returned, frames: window.__frames };
    } finally {
      performance.now = realNow;
      window.requestAnimationFrame = realRaf;
      window.cancelAnimationFrame = realCaf;
    }
  })()`);
}

test.describe("Deliberate camera moves", () => {
  test("returning to Nearby from a far pan eases through a zoom-out arc", async ({ page }) => {
    await setup(page, "/nearby");
    await camerasAtRest(page);
    // Pan well away (as a long drag would), keeping the scale, then ask for Nearby again.
    await page.evaluate(() => { state.viewport.tx += els.canvas.width * 1.4; requestDraw(); });
    await waitForFrames(page, 2);
    await startSampling(page);
    await page.locator("#nearbyToggle").click();
    await camerasAtRest(page);
    const scales = await stopSampling(page);
    expect(dipBelowEndpoints(scales), "the camera pulls back mid-move").toBeGreaterThan(0.04);
    expect(scales[scales.length - 1] / scales[0], "and lands on the same framing").toBeCloseTo(1, 2);
  });

  // The specs' shared wait: a move that starts a frame or so after the action must not slip past it.
  test("waiting for the UI to settle sees a camera move that starts late through to the end", async ({ page }) => {
    await setup(page, "/nearby");
    await camerasAtRest(page);
    await page.evaluate(() => {
      window.__uiCalmFrames = 0;
      window.__lateMoveStarted = false;
      const startOnceCalmCounted = () => {
        if (!(window.__uiCalmFrames >= 1)) { requestAnimationFrame(startOnceCalmCounted); return; }
        const { scale, tx, ty } = state.viewport;
        const x = els.canvas.width / 2;
        const y = els.canvas.height / 2;
        moveCamera({ scale: scale * 1.5, tx: x - (x - tx) * 1.5, ty: y - (y - ty) * 1.5 }, 600);
        window.__lateMoveStarted = true;
      };
      requestAnimationFrame(startOnceCalmCounted);
    });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => ({ started: window.__lateMoveStarted, moving: state.viewportAnimationTo != null })))
      .toEqual({ started: true, moving: false });
  });

  test("a few pixels of refit stays a plain ease", async ({ page }) => {
    await setup(page, "/nearby");
    await camerasAtRest(page);
    await page.evaluate(() => { state.viewport.tx += 12; requestDraw(); });
    await waitForFrames(page, 2);
    await startSampling(page);
    await page.locator("#nearbyToggle").click();
    await camerasAtRest(page);
    const scales = await stopSampling(page);
    expect(dipBelowEndpoints(scales)).toBeLessThan(0.005);
  });

  test("the recentre button's return after a drag stays a plain ease", async ({ page }) => {
    await setup(page, "/nearby");
    await camerasAtRest(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.4, { steps: 6 });
    await page.mouse.up();
    await waitForFrames(page, 2);
    await startSampling(page);
    await page.getByRole("button", { name: "Recentre map" }).click();
    await camerasAtRest(page);
    const scales = await stopSampling(page);
    expect(dipBelowEndpoints(scales)).toBeLessThan(0.005);
  });

  test("a GPS fix far from the last one follows the camera without an arc", async ({ page, context }) => {
    await setup(page, "/nearby");
    await camerasAtRest(page);
    const fixBefore = await page.evaluate(() => state.userLocation.point.y);
    await startSampling(page);
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.004 });
    await expect.poll(() => page.evaluate(() => state.userLocation.point.y)).not.toBe(fixBefore);
    await waitForUiToSettle(page);
    await camerasAtRest(page);
    const scales = await stopSampling(page);
    expect(dipBelowEndpoints(scales)).toBeLessThan(0.005);
  });

  test("an arc leaves no first-location reveal state behind, and a selection still lands (guard)", async ({ page }) => {
    await setup(page, "/nearby");
    await camerasAtRest(page);
    await page.evaluate(() => {
      window.__reveal = false;
      const watch = () => { if (state.locationRevealAnimationActive) window.__reveal = true; window.__revealFrame = requestAnimationFrame(watch); };
      watch();
    });
    await page.evaluate(() => { state.viewport.tx += els.canvas.width * 1.4; requestDraw(); });
    await waitForFrames(page, 2);
    await page.locator("#nearbyToggle").click();
    await camerasAtRest(page);
    await page.locator("#inspectorBody [data-overview-type][data-overview-key]").first().click();
    await expect.poll(() => page.evaluate(() => state.selectionTransition.mapHeld)).toBe(false);
    await camerasAtRest(page);
    const result = await page.evaluate(() => {
      cancelAnimationFrame(window.__revealFrame);
      return { reveal: window.__reveal, mapHeld: state.selectionTransition.mapHeld, selected: Boolean(state.selected) };
    });
    expect(result).toEqual({ reveal: false, mapHeld: false, selected: true });
  });
});

test.describe("A far selection from an expanded group, held up (heading-up)", () => {
  test("the selected place stays on screen for the whole move, rather than swinging off the top and back", async ({ page }) => {
    // The user has browsed about 1.5 km away from where they stand, so the camera origin is still
    // sliding from that browse point back to the user when the group is picked and the place chosen.
    await setup(page, "/nearby");
    await page.evaluate(() => navigateInApp("/nearby/pubs/#near=51.655204,0.065731&label=Far"));
    await page.waitForFunction(() => state.nearbyAnchor != null);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    const group = await tapLargestGroup(page);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(group.count);
    await waitForUiToSettle(page);

    // Hold the phone up: a fresh heading keeps heading-up navigation on, as it does on a real phone.
    await page.evaluate(() => {
      const heading = 40;
      state.compassHeadingTarget = heading;
      state.compassHeading = heading;
      state.renderedNavigationHeading = heading;
      const keepFresh = () => { state.compassLastEventAt = performance.now(); };
      window.__keepCompassFresh = setInterval(keepFresh, 50);
      keepFresh();
    });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => nearbyHeadingUpActive()), "heading-up is on before the pick").toBe(true);

    await startFrameTrace(page);
    const { frames } = await playMoveFrameByFrame(page, `document.querySelector("#inspectorBody .nearest-item").click();`);
    await page.evaluate(() => clearInterval(window.__keepCompassFresh));
    await stopFrameTrace(page);
    await waitForUiToSettle(page);

    const placeFrames = frames.filter((frame) => frame.place);
    // The move itself was painted with the place selected: the camera left its starting scale for a
    // different one. (How many frames that took depends on the machine, so it is not counted.)
    const scales = placeFrames.map((frame) => frame.scale);
    expect(placeFrames.length, "the move was painted while the place was selected").toBeGreaterThan(0);
    expect(Math.abs(scales[scales.length - 1] / scales[0] - 1), "and the camera actually moved").toBeGreaterThan(0.05);
    const offScreen = placeFrames.filter(({ place, width, height }) => (
      place.x < 0 || place.y < 0 || place.x > width || place.y > height));
    expect(offScreen, "the selected place never leaves the canvas during the move").toEqual([]);
  });

  test("the selected place moves without a jump: it starts where it was, and the last frame is the settled target", async ({ page }) => {
    // The user has browsed about 1.5 km away from where they stand, so the camera origin is still
    // sliding from that browse point back to the user when the group is picked and the place chosen.
    await setup(page, "/nearby");
    await page.evaluate(() => navigateInApp("/nearby/pubs/#near=51.655204,0.065731&label=Far"));
    await page.waitForFunction(() => state.nearbyAnchor != null);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    const group = await tapLargestGroup(page);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(group.count);
    await waitForUiToSettle(page);

    // Hold the phone up: a fresh heading keeps heading-up navigation on, as it does on a real phone.
    await page.evaluate(() => {
      const heading = 40;
      state.compassHeadingTarget = heading;
      state.compassHeading = heading;
      state.renderedNavigationHeading = heading;
      const keepFresh = () => { state.compassLastEventAt = performance.now(); };
      window.__keepCompassFresh = setInterval(keepFresh, 50);
      keepFresh();
    });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => nearbyHeadingUpActive()), "heading-up is on before the pick").toBe(true);

    await startFrameTrace(page);
    // Where the place is drawn the instant it is picked, before the camera has moved at all.
    const { frames, returned: start } = await playMoveFrameByFrame(page, `
      document.querySelector("#inspectorBody .nearest-item").click();
      const target = selectedCompassTarget();
      const p = worldToScreen(target.point);
      return { x: p.x, y: p.y };`);
    await page.evaluate(() => clearInterval(window.__keepCompassFresh));
    await stopFrameTrace(page);
    await waitForUiToSettle(page);
    const settled = await page.evaluate(() => { const p = worldToScreen(selectedCompassTarget().point); return { x: p.x, y: p.y }; });

    const placeFrames = frames.filter((frame) => frame.place);
    expect(placeFrames.length, "the move was painted while the place was selected").toBeGreaterThan(2);
    const diagonal = Math.hypot(placeFrames[0].width, placeFrames[0].height);
    const first = placeFrames[0].place;
    expect(Math.hypot(first.x - start.x, first.y - start.y),
      "the first painted frame of the move is where the place already was, not a jump").toBeLessThan(0.1 * diagonal);
    const last = placeFrames[placeFrames.length - 1].place;
    expect(Math.hypot(last.x - settled.x, last.y - settled.y),
      "the last painted frame of the move is already the settled target, with no final step").toBeLessThan(0.005 * diagonal);
    for (let i = 1; i < placeFrames.length; i += 1) {
      const a = placeFrames[i - 1].place, b = placeFrames[i].place;
      const step = Math.hypot(b.x - a.x, b.y - a.y);
      if (i < 3 || i >= placeFrames.length - 3) {
        expect(step, `frame ${i} of ${placeFrames.length}: no single-frame jump near the start or end of the move`).toBeLessThan(0.35 * diagonal);
      }
    }
  });
});
