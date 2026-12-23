// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, FIXTURE_TREE, waitForFrames, waitForUiToSettle, waitForNearbyListStable } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

// Dispatches a raw pointer sequence on the map canvas. setPointerCapture/releasePointerCapture
// are stubbed because they throw for synthetic (non-active) pointer ids, matching firePinch in
// 02-overview.spec.js and tapCanvasPoint in helpers.js.
async function fireCanvasPointers(page, steps) {
  return page.evaluate((steps) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    for (const [type, id, dx, dy] of steps) {
      canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id,
        clientX: rect.left + rect.width / 2 + dx,
        clientY: rect.top + rect.height / 2 + dy,
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
      }));
    }
  }, steps);
}

test.describe("Map gesture continuity", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  // The map used to go completely dead under a finger that was still on the glass: a second
  // touch point set state.dragging = false, and nothing ever set it back when that second
  // finger lifted. The user had to take every finger off and start again.
  test("lifting one of two fingers hands the pan back to the finger still down", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await page.evaluate(() => { stopViewportAnimation(); });

    // Two fingers down, one lifted, then the survivor drags 120px across.
    await fireCanvasPointers(page, [
      ["pointerdown", 3001, -60, 0],
      ["pointerdown", 3002, 60, 0],
      ["pointermove", 3001, -70, 0],
      ["pointerup", 3002, 60, 0],
    ]);

    const handedOver = await page.evaluate(() => ({
      dragging: state.dragging,
      pinchActive: state.pinchActive,
    }));
    expect(handedOver.pinchActive, "the two-finger radius pinch has ended").toBe(false);
    expect(handedOver.dragging, "the leftover finger waits out the dead zone before it pans").toBe(false);

    // It then travels well past the dead zone: the pan begins from where it is, and follows.
    await fireCanvasPointers(page, [["pointermove", 3001, -10, 0]]);
    expect(await page.evaluate(() => state.dragging), "the remaining finger is panning again").toBe(true);
    const panStart = await page.evaluate(() => state.viewport.tx);

    await fireCanvasPointers(page, [
      ["pointermove", 3001, 50, 0],
      ["pointerup", 3001, 50, 0],
    ]);

    const after = await page.evaluate(() => ({
      tx: state.viewport.tx,
      dragging: state.dragging,
      activePointers: state.activePointers.size,
      selected: state.selected,
    }));
    expect(Math.abs(after.tx - panStart), "the map followed that finger").toBeGreaterThan(40);
    expect(after.dragging, "and the gesture is fully torn down once it lifts").toBe(false);
    expect(after.activePointers).toBe(0);
    expect(after.selected, "a multi-touch gesture never registers as a tap").toBeNull();
  });

  // Ending a ring pinch used to hand the leftover finger straight to a drag, so a few pixels of
  // drift started a free pan and the walking-distance ring faded away.
  test("lifting a finger after pinching the ring does not turn small drift into a free pan", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.evaluate(() => { stopViewportAnimation(); });
    const minutesBefore = await page.evaluate(() => state.walkingDistanceMinutes);

    await fireCanvasPointers(page, [
      ["pointerdown", 3301, -60, 0],
      ["pointerdown", 3302, 60, 0],
      ["pointermove", 3301, -90, 0],
      ["pointermove", 3302, 90, 0],
      ["pointerup", 3302, 90, 0],
    ]);
    await waitForUiToSettle(page);
    const minutesPinched = await page.evaluate(() => state.walkingDistanceMinutes);
    expect(minutesPinched, "sanity: the pinch resized the ring").not.toBe(minutesBefore);

    await fireCanvasPointers(page, [
      ["pointermove", 3301, -85, 5],
      ["pointermove", 3301, -75, 10],
    ]);
    const drift = await page.evaluate(() => ({
      freePan: state.freePan, dragging: state.dragging, minutes: state.walkingDistanceMinutes,
      ring: walkingRingOpacity(),
    }));
    expect(drift.freePan, "small drift is not a free pan").toBe(false);
    expect(drift.dragging).toBe(false);
    expect(drift.minutes, "and the ring size is unchanged by it").toBe(minutesPinched);
    expect(drift.ring, "and the ring stays drawn").toBe(1);

    await fireCanvasPointers(page, [["pointerup", 3301, -75, 10]]);
    const end = await page.evaluate(() => ({ selected: state.selected, freePan: state.freePan, pointers: state.activePointers.size }));
    expect(end.selected, "lifting the last finger is not a tap").toBeNull();
    expect(end.freePan).toBe(false);
    expect(end.pointers).toBe(0);
  });

  // The safety net that ends zoom gestures (a screen change under the fingers) clears the ring pinch while both
  // fingers are still down; the finger left after one lifts must still get the dead zone.
  test("a ring pinch cancelled early does not turn the leftover finger's drift into a free pan", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.evaluate(() => { stopViewportAnimation(); });

    await fireCanvasPointers(page, [
      ["pointerdown", 3501, -60, 0],
      ["pointerdown", 3502, 60, 0],
      ["pointermove", 3501, -90, 0],
      ["pointermove", 3502, 90, 0],
    ]);
    expect(await page.evaluate(() => state.pinchActive), "sanity: the ring pinch is running").toBe(true);
    await page.evaluate(() => endAllZoomGestures());
    expect(await page.evaluate(() => state.pinchActive), "sanity: the safety net ended it").toBe(false);
    await fireCanvasPointers(page, [
      ["pointerup", 3502, 90, 0],
      ["pointermove", 3501, -85, 5],
      ["pointermove", 3501, -75, 10],
    ]);
    const drift = await page.evaluate(() => ({ freePan: state.freePan, dragging: state.dragging }));
    expect(drift.freePan, "small drift is not a free pan").toBe(false);
    expect(drift.dragging).toBe(false);
    await fireCanvasPointers(page, [["pointerup", 3501, -75, 10]]);
    expect(await page.evaluate(() => state.activePointers.size)).toBe(0);
  });

  test("after a ring pinch, the leftover finger still pans once it moves well beyond the dead zone", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.evaluate(() => { stopViewportAnimation(); });

    await fireCanvasPointers(page, [
      ["pointerdown", 3401, -60, 0],
      ["pointerdown", 3402, 60, 0],
      ["pointermove", 3401, -90, 0],
      ["pointermove", 3402, 90, 0],
      ["pointerup", 3402, 90, 0],
      ["pointermove", 3401, -20, 0],
    ]);
    const before = await page.evaluate(() => state.viewport.tx);
    await fireCanvasPointers(page, [
      ["pointermove", 3401, 30, 0],
      ["pointermove", 3401, 80, 0],
    ]);
    const after = await page.evaluate(() => ({ tx: state.viewport.tx, dragging: state.dragging }));
    expect(after.dragging, "the finger is now panning").toBe(true);
    expect(Math.abs(after.tx - before), "the map follows it from where the pan began").toBeGreaterThan(40);
    await fireCanvasPointers(page, [["pointerup", 3401, 80, 0]]);
  });

  // A cancelled gesture (system swipe, incoming call, the tab backgrounding) used to leave the
  // pointer in state.activePointers and state.dragging stuck true, after which the map ignored
  // every later gesture for the rest of the session.
  test("a gesture the browser takes away does not leave the map stuck", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    await fireCanvasPointers(page, [
      ["pointerdown", 3101, 0, 0],
      ["pointermove", 3101, 30, 10],
      ["lostpointercapture", 3101, 30, 10],
    ]);

    const afterLoss = await page.evaluate(() => ({
      dragging: state.dragging,
      activePointers: state.activePointers.size,
    }));
    expect(afterLoss.activePointers, "the lost pointer is forgotten").toBe(0);
    expect(afterLoss.dragging).toBe(false);

    // A fresh gesture still works.
    await page.evaluate(() => { stopViewportAnimation(); });
    const before = await page.evaluate(() => state.viewport.tx);
    await fireCanvasPointers(page, [
      ["pointerdown", 3102, 0, 0],
      ["pointermove", 3102, 90, 0],
      ["pointerup", 3102, 90, 0],
    ]);
    const after = await page.evaluate(() => state.viewport.tx);
    expect(Math.abs(after - before), "the map responds to the next gesture").toBeGreaterThan(40);
  });
});

// With a location selected and the inspector expanded, every pointermove and every GPS fix used
// to re-run the "keep user and target framed" fit. The fit was already satisfied, so dragging
// did nothing at all -- the map read as frozen.
test.describe("Panning a selected location", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("the map can be dragged, and the GPS follow leaves it where the user put it", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await expect(page.locator("#inspector")).not.toHaveClass(/minimized/);
    expect(await page.evaluate(() => shouldAutoRepositionSelection())).toBe(true);

    await page.evaluate(() => { stopViewportAnimation(); });
    const before = await page.evaluate(() => ({ tx: state.viewport.tx, ty: state.viewport.ty }));

    await fireCanvasPointers(page, [
      ["pointerdown", 3201, -80, -60],
      ["pointermove", 3201, -20, -20],
      ["pointermove", 3201, 40, 20],
      ["pointerup", 3201, 40, 20],
    ]);

    const panned = await page.evaluate(() => ({
      tx: state.viewport.tx,
      ty: state.viewport.ty,
      selectedType: state.selected && state.selected.type,
      overrideActive: manualCameraOverrideActive(),
      autoReposition: shouldAutoRepositionSelection(),
    }));
    expect(Math.abs(panned.tx - before.tx), "the drag moved the map less only the tap slop it crossed").toBeGreaterThan(100);
    expect(panned.selectedType, "and kept the selection").toBe("tree");
    expect(panned.overrideActive, "the user now owns the camera for this selection").toBe(true);
    expect(panned.autoReposition, "so the follow stands down").toBe(false);

    // The GPS watch calls this on every fix; it must not snatch the view back.
    await page.evaluate(() => ensureUserAndSelectionVisible({ animate: true, durationMs: 200 }));
    const afterFollow = await page.evaluate(() => ({ tx: state.viewport.tx, ty: state.viewport.ty }));
    expect(afterFollow).toEqual({ tx: panned.tx, ty: panned.ty });

    // Selecting something else hands the camera back, with nothing left over to reset.
    await page.evaluate(() => { state.selected = { type: "tree", item: state.trees[0] }; });
    expect(await page.evaluate(() => manualCameraOverrideActive())).toBe(false);
  });
});

// spec-data-rendering.md, Animations: "all state-change transitions produce exactly one smooth
// animation with no intermediate jumps". The repeat callers (GPS watch, compass tick, inspector
// resize drag) each used to cancel the running ease and start a fresh one, so the camera
// decelerated and re-accelerated many times over and arrived in visible steps.
test.describe("Camera animation continuity", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("re-requesting the same camera target keeps one continuous animation", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    const result = await page.evaluate(async () => {
      stopViewportAnimation();
      const target = {
        scale: state.viewport.scale * 1.6,
        tx: state.viewport.tx - 400,
        ty: state.viewport.ty - 260,
      };
      moveCamera(target, 600);
      const firstStart = state.viewportAnimationStartTime;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const started = state.viewportAnimationStartTime;
      // Same destination, re-requested mid-flight, exactly as a GPS fix would.
      moveCamera({ ...target }, 600);
      const afterRepeat = state.viewportAnimationStartTime;
      // A genuinely different destination must still take over.
      moveCamera({ scale: target.scale, tx: target.tx + 900, ty: target.ty }, 600);
      return {
        firstStart,
        unchangedByRepeat: afterRepeat === started && started != null,
        restartedForNewTarget: state.viewportAnimationStartTime == null,
        headedSomewhereNew: state.viewportAnimationTo.tx === target.tx + 900,
      };
    });

    expect(result.unchangedByRepeat, "the in-flight ease keeps its own start time").toBe(true);
    expect(result.restartedForNewTarget, "a real change still restarts the ease").toBe(true);
    expect(result.headedSomewhereNew).toBe(true);
  });
});

// Records every pin the map actually paints (a lone pin or a cluster face) with the shared gesture
// fade it was painted at and whether a zoom gesture was live, plus how often the marker layout is
// recomputed. Wraps the app's paint and build functions, so it sees exactly what a user would.
async function recordPaintedPins(page) {
  await page.evaluate(() => {
    window.__pins = [];
    window.__markerBuilds = 0;
    for (const name of ["drawItemPin", "drawClusterMarker"]) {
      const original = window[name];
      window[name] = function recordedPaint(ctx, ...args) {
        window.__pins.push({ t: performance.now(), fade: framePinFade(), live: zoomGestureLive(), alpha: ctx.globalAlpha });
        return original.call(this, ctx, ...args);
      };
    }
    const build = window.buildMapMarkers;
    window.buildMapMarkers = function countedBuild(...args) {
      window.__markerBuilds += 1;
      return build.apply(this, args);
    };
  });
  // Positive control: the map is showing pins, so a forced draw must reach the recorder. An empty
  // trace in a test then means nothing painted, not that the hook was bypassed.
  await page.evaluate(() => requestDraw());
  await expect.poll(() => page.evaluate(() => window.__pins.length), "the paint recorder records a known draw").toBeGreaterThan(0);
  await page.evaluate(() => { window.__pins.length = 0; window.__markerBuilds = 0; });
}

// Samples the shared pin opacity every animation frame, so a test can see that the pins really
// faded to nothing (the paint recorder cannot: nothing is painted at opacity 0).
async function trackPinFade(page) {
  await page.evaluate(() => {
    window.__fadeSamples = [];
    const sample = () => { window.__fadeSamples.push(mapPinFadeOpacity()); requestAnimationFrame(sample); };
    requestAnimationFrame(sample);
  });
}

async function lowestPinFade(page) {
  return page.evaluate(() => Math.min(...window.__fadeSamples));
}

// A finger pair spread in steps, one animation frame per step, left down. Resolves once moved.
async function spreadFingersAcrossFrames(page, { startHalfGap, endHalfGap, steps, press = true }) {
  await page.evaluate(async ({ startHalfGap, endHalfGap, steps, press }) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const fire = (type, id, x) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch",
    }));
    if (press) {
      fire("pointerdown", 5001, cx - startHalfGap);
      fire("pointerdown", 5002, cx + startHalfGap);
    }
    for (let i = 1; i <= steps; i += 1) {
      const gap = startHalfGap + (endHalfGap - startHalfGap) * (i / steps);
      fire("pointermove", 5001, cx - gap);
      fire("pointermove", 5002, cx + gap);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, { startHalfGap, endHalfGap, steps, press });
}

async function liftFingers(page) {
  await page.evaluate(() => {
    const canvas = els.canvas;
    const rect = canvas.getBoundingClientRect();
    for (const id of [5001, 5002]) {
      canvas.dispatchEvent(new PointerEvent("pointerup", {
        pointerId: id, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
    }
  });
}

// The sequence of shared pin opacities must go down once and then up once: a fade-out, nothing,
// a reveal -- never a flicker or a pin popping in mid-gesture.
function expectOneHideOneReveal(pins) {
  const fades = pins.map((pin) => pin.fade);
  let direction = -1;
  let reversals = 0;
  for (let i = 1; i < fades.length; i += 1) {
    const step = fades[i] - fades[i - 1];
    if (Math.abs(step) < 1e-9) continue;
    const next = step < 0 ? -1 : 1;
    if (next !== direction) { reversals += 1; direction = next; }
  }
  expect(reversals, `pin opacity ${JSON.stringify(fades.map((f) => +f.toFixed(2)))} should fall once, then rise once`).toBeLessThanOrEqual(1);
}

test.describe("Zoom gestures hide the pins and bring them back together", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

  async function openNearby(page, path = "/nearby") {
    await setup(page, path);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    // The list can be on screen (the static one, or an early draw) while a late dataset's refresh is still queued. A
    // refresh that runs after a test starts counting list replacements, before its fingers land, is not the gesture's.
    await page.waitForFunction(() => state.trees.length > 0);
    await waitForNearbyListStable(page);
    await recordPaintedPins(page);
    await trackPinFade(page);
    await page.evaluate(() => requestDraw());
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => window.__pins.length), "sanity: the Nearby map paints pins before the gesture").toBeGreaterThan(0);
  }

  // Arrange a required membership change instead of relying on incidental nearest-ten HTML.
  async function openBoundaryNearby(page, { farLatitudeOffset = 0.012, farInitiallyVisible = false } = {}) {
    const trees = [
      {
        id: "123001", recordNumber: 123001, commonName: "Pinch near tree",
        latinName: "Quercus robur", status: "Alive",
        location: { wgs84: { latitude: FOREST_LOCATION.latitude + 0.001, longitude: FOREST_LOCATION.longitude } },
      },
      {
        id: "123002", recordNumber: 123002, commonName: "Pinch far tree",
        latinName: "Quercus robur", status: "Alive",
        location: { wgs84: { latitude: FOREST_LOCATION.latitude + farLatitudeOffset, longitude: FOREST_LOCATION.longitude } },
      },
    ];
    await page.route("**/data/trees/index.json*", (route) => route.fulfill({ json: {
      dataset: "Pinch boundary fixture", recordCount: 2,
      chunks: [{ url: "data/trees/pinch-boundary-fixture.json", count: 2 }],
    } }));
    await page.route("**/data/trees/pinch-boundary-fixture.json*", (route) => route.fulfill({ json: { trees } }));
    await openNearby(page, "/nearby?radius=5&show=trees");
    const lastFix = await page.evaluate(() => Number(state.lastLocationUpdateAt) || 0);
    await page.context().setGeolocation(FOREST_LOCATION);
    await expect.poll(() => page.evaluate(() => state.lastLocationUpdateAt)).toBeGreaterThan(lastFix);
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => state.trees.length)).toBe(2);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(5);
    const near = page.locator("#inspectorBody .nearest-item").filter({ hasText: "Pinch near tree" });
    const far = page.locator("#inspectorBody .nearest-item").filter({ hasText: "Pinch far tree" });
    await expect(near).toBeVisible();
    if (farInitiallyVisible) await expect(far).toBeVisible();
    else await expect(far).toHaveCount(0);
    return { near, far };
  }

  // Count real full-body list replacements, not refresh requests that may be deferred.
  async function trackListReplacements(page) {
    await page.evaluate(() => {
      window.__listReplacements = 0;
      const containsList = (nodes) => Array.from(nodes).some((node) => node.nodeType === 1
        && (node.matches(".nearest-list") || node.querySelector(".nearest-list")));
      const collect = (records) => {
        // One refresh may remove the old list and insert the new one in separate records (the patched body
        // removes the stale nodes, then inserts the fresh ones), or in a single record (a body swap). Either is
        // one replacement: count a list leaving and a list arriving in the same synchronous batch as one.
        let removed = 0;
        let added = 0;
        for (const record of records) {
          if (containsList(record.removedNodes)) removed += 1;
          if (containsList(record.addedNodes)) added += 1;
        }
        window.__listReplacements += Math.min(removed, added);
      };
      const observer = new MutationObserver(collect);
      observer.observe(els.inspectorBody, { childList: true });
      window.__readListReplacements = () => { collect(observer.takeRecords()); return window.__listReplacements; };
    });
  }

  test("a two-finger pinch fades the pins out together, paints none while it runs, and reveals the new set once on release", async ({ page }) => {
    const { near, far } = await openBoundaryNearby(page);
    const listBefore = await page.locator("#inspectorBody .nearest-list").innerText();
    await page.evaluate(() => {
      window.__heldNearbyList = els.inspectorBody.querySelector(".nearest-list");
      window.__pins.length = 0;
    });

    await spreadFingersAcrossFrames(page, { startHalfGap: 160, endHalfGap: 60, steps: 24 });
    await expect.poll(() => page.evaluate(() => zoomGestureLive() && mapPinFadeOpacity() === 0)).toBe(true);
    await page.evaluate(() => { window.__duringGesture = window.__pins.slice(); window.__pins.length = 0; window.__markerBuilds = 0; });

    // More of the pinch with the pins fully faded: nothing painted, nothing calculated, list untouched.
    await spreadFingersAcrossFrames(page, { startHalfGap: 60, endHalfGap: 30, steps: 12, press: false });
    const mid = await page.evaluate(() => ({ painted: window.__pins.length, builds: window.__markerBuilds, live: zoomGestureLive() }));
    expect(mid.live, "the zoom gesture is still live while the fingers are down").toBe(true);
    expect(mid.painted, "no pin is painted while the zoom is changing").toBe(0);
    expect(mid.builds, "no marker layout is calculated while the zoom is changing").toBe(0);
    expect(await page.locator("#inspectorBody .nearest-list").innerText(), "the Nearby list keeps its pre-gesture content").toBe(listBefore);
    expect(await page.evaluate(() => els.inspectorBody.querySelector(".nearest-list") === window.__heldNearbyList),
      "the existing list stays in place throughout the gesture").toBe(true);

    await liftFingers(page);
    await expect.poll(() => page.evaluate(() => !zoomGestureLive() && mapPinFadeOpacity() === 1)).toBe(true);
    await expect(near).toBeVisible();
    await expect(far).toBeVisible();
    expect(await page.evaluate(() => Math.round(state.walkingDistanceMinutes))).toBe(27);

    const pins = await page.evaluate(() => ({ during: window.__duringGesture, after: window.__pins }));
    expect(pins.after.length, "the pins are back after the gesture").toBeGreaterThan(0);
    expectOneHideOneReveal([...pins.during, ...pins.after]);
    expect(pins.during.every((pin) => pin.fade <= 1) && pins.after.every((pin) => pin.alpha > 0)).toBe(true);
  });

  test("a run of wheel notches reads as one hide and one reveal, with the list updated once at the end", async ({ page }) => {
    const { far } = await openBoundaryNearby(page, { farLatitudeOffset: 0.003, farInitiallyVisible: true });
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.evaluate(() => { window.__pins.length = 0; });
    await trackListReplacements(page);

    // The notches are fired from inside the page on a 30ms timer so the run is one continuous
    // gesture whatever the machine is doing. Sending each with page.mouse.wheel adds a test-runner
    // round trip (and a frame wait) between notches that stretches past the 220ms wheel-settle wait
    // on a loaded CPU; the app then rightly settles and reveals the pins mid-run, which is two
    // gestures. A stalled main thread still runs the earlier-due notch timer before the settle one.
    await page.evaluate(async ({ x, y }) => {
      for (let notch = 0; notch < 6; notch += 1) {
        els.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }, { x: box.x + box.width / 2, y: box.y + box.height / 3 });
    await expect.poll(() => page.evaluate(() => !zoomGestureLive() && mapPinFadeOpacity() === 1)).toBe(true);
    await expect.poll(() => page.evaluate(() => state.wheelRadiusSettleTimer == null && state.wheelRadiusTargetMinutes == null)).toBe(true);

    const result = await page.evaluate(() => ({ pins: window.__pins, listWrites: window.__readListReplacements() }));
    expect(result.listWrites, "the Nearby list is swapped once, when the zoom settles").toBe(1);
    await expect(far).toHaveCount(0);
    expect(await lowestPinFade(page), "the pins really faded all the way out during the wheel zoom").toBe(0);
    expect(result.pins.filter((pin) => pin.live && pin.fade === 0), "no pin is painted while hidden").toHaveLength(0);
    expect(result.pins.length, "the pins return after the zoom settles").toBeGreaterThan(0);
    expectOneHideOneReveal(result.pins);
  });

  test("a pin is never painted in the last instant of the fade-out, however the clock advances during a frame", async ({ page }) => {
    await openNearby(page);
    const painted = await page.evaluate(() => {
      // Drive one frame by hand with a clock that moves 0.5ms every time the app reads it, so the
      // frame straddles the instant the fade reaches zero.
      const realNow = performance.now.bind(performance);
      const fingers = (x) => { els.canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 7001 + x, clientX: 100 + x * 50, clientY: 100, bubbles: true, cancelable: true, pointerType: "touch" })); };
      els.canvas.setPointerCapture = () => {};
      fingers(0); fingers(1);
      const startedAt = realNow();
      let reads = 0;
      let base = startedAt;
      performance.now = () => { reads += 1; return base + 117 + reads * 0.5; };
      window.__pins.length = 0;
      draw();
      performance.now = realNow;
      const seen = window.__pins.map((pin) => ({ fade: pin.fade, alpha: pin.alpha }));
      for (const id of [7001, 7051]) els.canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: id, bubbles: true, cancelable: true, pointerType: "touch" }));
      return seen;
    });
    expect(painted.filter((pin) => pin.fade < 1 / 255), "no pin is painted once the fade is effectively zero").toHaveLength(0);
  });

  test("the pins return when the wheel glide arrives, not after the settle wait", async ({ page }) => {
    await openNearby(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.evaluate(() => {
      window.__arrivedAt = null;
      window.__settledAt = null;
      const wrap = (name, key) => {
        const original = window[name];
        window[name] = function wrapped(...args) { window[key] = performance.now(); return original.apply(this, args); };
      };
      const end = window.endZoomGesture;
      window.endZoomGesture = function recordedEnd(source) {
        const wasLive = zoomGestureLive();
        const result = end.call(this, source);
        if (wasLive && !zoomGestureLive()) window.__arrivedAt = performance.now();
        return result;
      };
      wrap("refreshNearbyRadiusView", "__settledAt");
    });
    await page.mouse.wheel(0, -100);
    await expect.poll(() => page.evaluate(() => window.__settledAt != null)).toBe(true);
    const times = await page.evaluate(() => ({ arrived: window.__arrivedAt, settled: window.__settledAt }));
    expect(times.arrived, "the gesture ended at arrival").not.toBeNull();
    expect(times.settled - times.arrived, "the list waits for the settle timer, the pins do not").toBeGreaterThan(150);
  });

  test("a stuck pinch is ended when the page is hidden: the pins return and the list updates once", async ({ page }) => {
    const { far } = await openBoundaryNearby(page, { farLatitudeOffset: 0.009 });
    await trackListReplacements(page);
    await spreadFingersAcrossFrames(page, { startHalfGap: 160, endHalfGap: 60, steps: 12 });
    await expect.poll(() => page.evaluate(() => zoomGestureLive() && mapPinFadeOpacity() === 0)).toBe(true);
    // The fingers are never lifted and no pointer event follows: the tab goes to the background.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => page.evaluate(() => !zoomGestureLive() && mapPinFadeOpacity() === 1)).toBe(true);
    await expect(far).toBeVisible();
    expect(await page.evaluate(() => window.__readListReplacements()), "the list is updated once").toBe(1);
    expect(await page.evaluate(() => state.activePointers.size), "the lost fingers are forgotten").toBe(0);
  });

  for (const endEvent of ["pointercancel", "lostpointercapture"]) {
    test(`a pinch ended by ${endEvent} brings the pins back and updates the list once`, async ({ page }) => {
      const { far } = await openBoundaryNearby(page, { farLatitudeOffset: 0.009 });
      await trackListReplacements(page);
      await spreadFingersAcrossFrames(page, { startHalfGap: 160, endHalfGap: 60, steps: 12 });
      await expect.poll(() => page.evaluate(() => zoomGestureLive() && mapPinFadeOpacity() === 0)).toBe(true);
      await page.evaluate((type) => {
        for (const id of [5001, 5002]) {
          els.canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, bubbles: true, cancelable: true, pointerType: "touch" }));
        }
      }, endEvent);
      await expect.poll(() => page.evaluate(() => !zoomGestureLive() && mapPinFadeOpacity() === 1)).toBe(true);
      await expect(far).toBeVisible();
      expect(await page.evaluate(() => window.__readListReplacements())).toBe(1);
      expect(await page.evaluate(() => state.pinchActive)).toBe(false);
    });
  }

  test("a notice shown at the floor is gone after release even when the list is otherwise unchanged", async ({ page }) => {
    await openNearby(page);
    // Start with the ring already at its floor, so the list after release is the one before the squeeze.
    await page.evaluate(() => {
      state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin());
      selectOverview();
    });
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      window.__noticesAdded = 0;
      new MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node.classList && node.classList.contains("walk-radius-floor-notice")) window.__noticesAdded += 1;
        }
      }).observe(els.inspectorBody, { childList: true, subtree: true });
    });
    await spreadFingersAcrossFrames(page, { startHalfGap: 20, endHalfGap: 900, steps: 20 });
    await expect(page.locator(".walk-radius-floor-notice")).toHaveCount(1);
    // A real location-watch callback must not rebuild the list or re-announce the note.
    const lastFix = await page.evaluate(() => Number(state.lastLocationUpdateAt) || 0);
    await page.context().setGeolocation({ ...FOREST_LOCATION, accuracy: 11 });
    await expect.poll(() => page.evaluate(() => state.lastLocationUpdateAt)).toBeGreaterThan(lastFix);
    // Out of the floor and back in again: move inside the initial half-gap of 20.
    await spreadFingersAcrossFrames(page, { startHalfGap: 900, endHalfGap: 10, steps: 10, press: false });
    await expect.poll(() => page.evaluate(() => state.walkingRadiusAtFloor)).toBe(false);
    await spreadFingersAcrossFrames(page, { startHalfGap: 10, endHalfGap: 900, steps: 10, press: false });
    expect(await page.evaluate(() => window.__noticesAdded), "the notice is inserted once per gesture").toBeLessThanOrEqual(1);
    await liftFingers(page);
    await expect(page.locator(".walk-radius-floor-notice")).toHaveCount(0);
  });

  test("the ring is painted in the same frame the pinch applies it", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => {
      window.__ringMinutes = [];
      const original = window.drawWalkingRadius;
      window.drawWalkingRadius = function recordedRing(...args) {
        window.__ringMinutes.push(state.walkingDistanceMinutes);
        return original.apply(this, args);
      };
    });
    await spreadFingersAcrossFrames(page, { startHalfGap: 160, endHalfGap: 150, steps: 1 });
    const result = await page.evaluate(async () => {
      const canvas = els.canvas;
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const move = (id, x) => canvas.dispatchEvent(new PointerEvent("pointermove", { pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: "touch" }));
      window.__ringMinutes.length = 0;
      move(5001, cx - 80);
      move(5002, cx + 80);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return { drawn: window.__ringMinutes.slice(), applied: state.walkingDistanceMinutes };
    });
    expect(result.drawn.length, "the ring was painted within the frame of the move").toBeGreaterThan(0);
    expect(result.drawn[result.drawn.length - 1], "and shows the latest pinch radius").toBe(result.applied);
    await liftFingers(page);
  });

  test("after a wheel glide arrives, the settle does not move the camera or regroup the pins", async ({ page }) => {
    await openNearby(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    await page.evaluate(() => {
      window.__cameraMoves = 0;
      window.__afterArrival = false;
      const move = window.moveCamera;
      window.moveCamera = function countedMove(...args) { if (window.__afterArrival) window.__cameraMoves += 1; return move.apply(this, args); };
      const end = window.endZoomGesture;
      window.endZoomGesture = function recordedEnd(source) {
        const result = end.call(this, source);
        if (!zoomGestureLive()) window.__afterArrival = true;
        return result;
      };
      window.__markerCounts = [];
    });
    await page.mouse.wheel(0, -100);
    await expect.poll(() => page.evaluate(() => window.__afterArrival)).toBe(true);
    await page.evaluate(() => {
      const sample = () => { window.__markerCounts.push(buildActiveMapMarkers(worldToScreen, false).length); window.__sampling = requestAnimationFrame(sample); };
      sample();
    });
    await expect.poll(() => page.evaluate(() => !state.wheelRadiusSettleTimer && state.wheelRadiusTargetMinutes == null)).toBe(true);
    await waitForUiToSettle(page);
    const result = await page.evaluate(() => { cancelAnimationFrame(window.__sampling); return { moves: window.__cameraMoves, counts: window.__markerCounts }; });
    expect(new Set(result.counts).size, `pin/cluster count stays put through the settle ${JSON.stringify(result.counts)}`).toBe(1);
    expect(result.moves, "the settle refit does not move the camera after the reveal").toBe(0);
  });

  test("squeezing the ring to its floor shows the limit notice without re-rendering the list", async ({ page }) => {
    await openNearby(page);
    // A late dataset must not rebuild the list once counting has started.
    await page.waitForLoadState("networkidle");
    await expect.poll(() => page.evaluate(() => overviewRefreshPending())).toBe(false);
    await trackListReplacements(page);
    await spreadFingersAcrossFrames(page, { startHalfGap: 20, endHalfGap: 900, steps: 30 });
    await expect(page.locator(".walk-radius-floor-notice")).toBeVisible();
    expect(await page.evaluate(() => window.__readListReplacements()), "the notice is patched in place, the list is not re-rendered").toBe(0);
    await liftFingers(page);
    await expect(page.locator(".walk-radius-floor-notice")).toHaveCount(0);
    expect(await page.evaluate(() => window.__readListReplacements()), "the list is swapped once, at the end").toBe(1);
  });

  test("data that lands during a pinch leaves the list alone until the fingers lift", async ({ page }) => {
    await openNearby(page);
    const rows = page.locator("#inspectorBody .nearest-item");
    const before = await rows.count();
    await trackListReplacements(page);
    await spreadFingersAcrossFrames(page, { startHalfGap: 100, endHalfGap: 110, steps: 3 });
    // A late dataset changes what the list would show, and its queued refresh runs with the fingers still down.
    await page.evaluate(() => { state.nearestItemsCount -= 1; refreshAfterLateData(); });
    await expect.poll(() => page.evaluate(() => !overviewRefreshPending())).toBe(true);
    expect(await page.evaluate(() => window.__readListReplacements()), "the list is held for the gesture").toBe(0);
    await liftFingers(page);
    await expect(rows).toHaveCount(before - 1);
    expect(await page.evaluate(() => window.__readListReplacements()), "the list is swapped once, at the end").toBe(1);
  });

  test("a pinch is a hard hide and show, with no fades, when the user prefers reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openNearby(page);
    await page.evaluate(() => { window.__pins.length = 0; });
    await spreadFingersAcrossFrames(page, { startHalfGap: 20, endHalfGap: 120, steps: 6 });
    expect(await page.evaluate(() => mapPinFadeOpacity()), "hidden straight away, no fade").toBe(0);
    await liftFingers(page);
    await expect.poll(() => page.evaluate(() => mapPinFadeOpacity())).toBe(1);
    await waitForFrames(page, 3);
    const pins = await page.evaluate(() => window.__pins);
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.every((pin) => pin.fade === 1), "pins appear only at full gesture opacity").toBe(true);
  });
});

test.describe("The map-scale wheel zoom hides the pins the same way", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

  test("with no radius to resize (a category landing) a run of wheel notches is one hide and one reveal", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby/plaques/");
    await waitForUiToSettle(page);
    await recordPaintedPins(page);
    await trackPinFade(page);
    // A category landing draws no walking ring, so the wheel zooms the map scale (zoomAt).
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => zoomInputResizesNearbyRadius()), "sanity: this is the map-scale wheel").toBe(false);
    await page.evaluate(() => { window.__pins.length = 0; });
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
    for (let notch = 0; notch < 5; notch += 1) {
      await page.mouse.wheel(0, -100);
      await waitForFrames(page, 2);
    }
    await expect.poll(() => page.evaluate(() => !zoomGestureLive() && mapPinFadeOpacity() === 1)).toBe(true);
    expect(await lowestPinFade(page), "the pins faded all the way out while the map zoomed").toBe(0);
    const pins = await page.evaluate(() => window.__pins);
    expectOneHideOneReveal(pins);
  });
});

test.describe("Panning the map pauses the pins until it settles", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("dragging the map hides the pins without regrouping them, and a fresh set arrives once it settles", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await recordPaintedPins(page);
    await page.evaluate(() => { stopViewportAnimation(); requestDraw(); });
    await waitForFrames(page, 3);

    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3);
    await page.mouse.down();
    for (let i = 1; i <= 12; i += 1) {
      await page.mouse.move(box.x + box.width * 0.5 - i * 6, box.y + box.height * 0.3 + i * 3);
      await waitForFrames(page, 1);
    }
    await page.evaluate(() => { window.__markerBuilds = 0; window.__pins.length = 0; });
    await waitForFrames(page, 4);
    const dragging = await page.evaluate(() => ({
      builds: window.__markerBuilds,
      painted: window.__pins.length,
      live: zoomGestureLive(),
      paused: markerGroupingPaused(),
      markers: buildActiveMapMarkers(worldToScreen, false).length,
    }));
    await page.mouse.up();

    expect(dragging.live, "a pan is not a zoom gesture").toBe(false);
    expect(dragging.paused, "but the free-panned map's pins are paused while it moves").toBe(true);
    expect(dragging.painted, "no pins are painted while the map is dragged").toBe(0);
    expect(dragging.builds, "and none are built").toBe(0);
    expect(dragging.markers).toBe(0);

    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => window.__pins.length), "the pins are drawn again once it settles").toBeGreaterThan(0);
  });
});

test.describe("Programmatic camera moves pause regrouping like a zoom gesture", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

  async function openNearby(page) {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await recordPaintedPins(page);
    await trackPinFade(page);
    await page.evaluate(() => requestDraw());
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => window.__pins.length), "sanity: the Nearby map paints pins first").toBeGreaterThan(0);
  }

  // A camera move that doubles the zoom about the screen centre, the way the app's own refits do.
  function startZoomingMove(page, factor, durationMs = 900) {
    return page.evaluate(({ factor, durationMs }) => {
      const view = state.viewport;
      const cx = els.canvas.width / 2;
      const cy = els.canvas.height / 2;
      const scale = view.scale * factor;
      return moveCamera({
        scale,
        tx: cx - (cx - view.tx) / view.scale * scale,
        ty: cy - (cy - view.ty) / view.scale * scale,
      }, durationMs, undefined, { fixedDuration: true });
    }, { factor, durationMs });
  }

  test("a zooming camera move freezes the pins, builds nothing while it runs, and reveals the new set once it lands", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); window.__pins.length = 0; });
    // Start the move and take every mid-flight sample inside this one evaluate, on animation frames,
    // so a slow Playwright round trip cannot let the tween land between the move and the sample.
    // The move is long enough that the frames below always fall inside it.
    const mid = await page.evaluate(() => new Promise((resolve) => {
      const view = state.viewport;
      const cx = els.canvas.width / 2;
      const cy = els.canvas.height / 2;
      const scale = view.scale * 0.5;
      const started = moveCamera({
        scale,
        tx: cx - (cx - view.tx) / view.scale * scale,
        ty: cy - (cy - view.ty) / view.scale * scale,
      }, 2500, undefined, { fixedDuration: true });
      let frames = 0;
      let waiting = 0;
      const step = () => {
        if (!(markerGroupingPaused() && mapPinFadeOpacity() === 0) && waiting++ < 600) { requestAnimationFrame(step); return; }
        if (frames === 0) { window.__during = window.__pins.slice(); window.__pins.length = 0; window.__markerBuilds = 0; }
        frames += 1;
        if (frames <= 8) { requestAnimationFrame(step); return; }
        resolve({
          started,
          hidden: markerGroupingPaused() && mapPinFadeOpacity() === 0,
          painted: window.__pins.length,
          builds: window.__markerBuilds,
          moving: state.viewportAnimationTo != null,
          tappable: buildActiveMapMarkers(worldToScreen, false).length,
        });
      };
      requestAnimationFrame(step);
    }));
    expect(mid.started).toBe("started");
    expect(mid.hidden, "the pins are hidden for the move").toBe(true);
    expect(mid.moving, "the camera is still moving").toBe(true);
    expect(mid.painted, "no regrouped pin is painted while the zoom changes").toBe(0);
    expect(mid.builds, "no marker layout is calculated while the zoom changes").toBe(0);
    expect(mid.tappable, "nothing hidden is tappable").toBe(0);

    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForFrames(page, 3);
    const pins = await page.evaluate(() => ({ during: window.__during, after: window.__pins }));
    expect(pins.after.length, "the fresh set is back once the camera lands").toBeGreaterThan(0);
    expect(await lowestPinFade(page)).toBe(0);
    expectOneHideOneReveal([...pins.during, ...pins.after]);
  });

  test("a camera move that only pans keeps the pins visible", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); });
    await page.evaluate(() => {
      window.__fadeSamples.length = 0;
      window.__sawPaused = false;
      const sample = () => { if (markerGroupingPaused()) window.__sawPaused = true; requestAnimationFrame(sample); };
      requestAnimationFrame(sample);
    });
    expect(await page.evaluate(() => moveCamera(
      { scale: state.viewport.scale, tx: state.viewport.tx + 120, ty: state.viewport.ty + 60 }, 600, undefined, { fixedDuration: true },
    ))).toBe("started");
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null)).toBe(true);
    await waitForFrames(page, 2);
    expect(await page.evaluate(() => window.__sawPaused), "a pan never pauses grouping").toBe(false);
    expect(await lowestPinFade(page), "the pins never dip").toBe(1);
  });

  test("a move cut short by the user does not leave the pins hidden", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); });
    // Long enough that the move cannot land before the sample, however slow the round trips are.
    expect(await startZoomingMove(page, 0.5, 8000)).toBe("started");
    await expect.poll(() => page.evaluate(() => markerGroupingPaused() && mapPinFadeOpacity() === 0)).toBe(true);
    // A finger on the map takes the camera over mid-move.
    await page.evaluate(() => stopViewportAnimation());
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await page.evaluate(() => { window.__pins.length = 0; requestDraw(); });
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => window.__pins.length), "the pins are painted again").toBeGreaterThan(0);
  });

  test("a move overlapping a wheel zoom gesture is one hide and one reveal, fully visible at the end", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); window.__pins.length = 0; window.__fadeSamples.length = 0; });
    expect(await startZoomingMove(page, 0.5, 3500)).toBe("started");
    await expect.poll(() => page.evaluate(() => markerGroupingPaused() && mapPinFadeOpacity() === 0)).toBe(true);
    const box = await page.locator("#mapCanvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25);
    // The wheel does not take the camera over (unlike a finger), so the gesture truly overlaps the tween.
    await page.mouse.wheel(0, -200);
    await expect.poll(() => page.evaluate(() => zoomGestureLive() && state.viewportAnimationTo != null), "the wheel gesture overlaps the running move").toBe(true);
    await expect.poll(() => page.evaluate(() => !zoomGestureLive() && state.viewportAnimationTo == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForFrames(page, 3);
    const result = await page.evaluate(() => ({ pins: window.__pins, fades: window.__fadeSamples.slice() }));
    expect(result.pins.length, "the fresh set is painted at the end").toBeGreaterThan(0);
    expectOneHideOneReveal(result.fades.map((fade) => ({ fade })));
    const rises = result.fades.filter((value, i, all) => i && value > all[i - 1] + 1e-9 && !(all[i - 1] > all[i - 2] + 1e-9)).length;
    const falls = result.fades.filter((value, i, all) => i && value < all[i - 1] - 1e-9 && !(all[i - 1] < all[i - 2] - 1e-9)).length;
    expect({ falls, rises }, "exactly one hide and one reveal").toEqual({ falls: 1, rises: 1 });
    expect(result.fades[result.fades.length - 1]).toBe(1);
  });

  test("a browse-origin slide overlapping a pure-pan camera move holds one hide until the last leg lands, then reveals once", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); window.__pins.length = 0; window.__markerBuilds = 0; window.__fadeSamples.length = 0; });
    // The compound shape of a cluster tap's staged pan or Back mid-flight: a slide plus a camera move
    // that never changes the scale, longer than the slide so the slide lands first.
    await page.evaluate(() => {
      window.__frames = [];
      const sample = () => {
        window.__frames.push({ paused: markerGroupingPaused(), moving: state.viewportAnimationTo != null, builds: window.__markerBuilds });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      startNearbyOriginTransition(nearbyRenderOriginPoint());
      moveCamera({ scale: state.viewport.scale, tx: state.viewport.tx + 90, ty: state.viewport.ty + 30 }, NEARBY_ORIGIN_TRANSITION_MS + 700, undefined, { fixedDuration: true });
    });
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForFrames(page, 3);
    const frames = await page.evaluate(() => window.__frames);
    const landedAt = frames.findIndex((f, i) => i > 0 && frames[i - 1].paused && !f.paused);
    expect(landedAt, "the pause ends once").toBeGreaterThan(0);
    expect(frames.slice(0, landedAt).every((f) => f.paused), "paused on every frame until then (no early swap-in)").toBe(true);
    expect(frames.slice(landedAt).every((f) => !f.moving && !f.paused), "nothing is still flying once it ends").toBe(true);
    expect(frames[landedAt].builds, "no layout is built while it flies").toBe(frames[0].builds);
    const fades = await page.evaluate(() => window.__fadeSamples.slice());
    expectOneHideOneReveal(fades.map((fade) => ({ fade })));
    expect(fades[fades.length - 1]).toBe(1);
  });

  test("tapping open ground slides the map to the new browse spot with the pins hidden, then reveals the new set once", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); });
    const point = await page.evaluate(() => {
      const rect = els.canvas.getBoundingClientRect();
      for (let r = 40; r < 160; r += 20) {
        for (let angle = 0; angle < 360; angle += 30) {
          const x = rect.width / 2 + r * Math.cos(angle * Math.PI / 180);
          const y = rect.height / 2 + r * Math.sin(angle * Math.PI / 180);
          const dpr = pixelRatio();
          const screen = { x: x * dpr, y: y * dpr };
          if (findHit(screen, screenToWorld(screen.x, screen.y)).type === "none") return { x: rect.left + x, y: rect.top + y };
        }
      }
      return null;
    });
    expect(point, "an open-ground spot is on the map").not.toBeNull();
    // Sample every frame from before the tap. The slide lasts 520 ms of wall clock, and under load
    // a frame count read after the tap can run past its end, so "mid-slide" is judged per frame
    // from the app's own state rather than by waiting a fixed number of frames.
    await page.evaluate(() => {
      window.__pins.length = 0;
      window.__markerBuilds = 0;
      window.__slideFrames = [];
      const sample = () => {
        window.__slideFrames.push({
          flying: markerGroupingPaused() || nearbyOriginTransitionActive(),
          fade: mapPinFadeOpacity(),
          builds: window.__markerBuilds,
          pins: window.__pins.splice(0),
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.mouse.click(point.x, point.y);
    await expect.poll(() => page.evaluate(() => state.nearbyAnchor != null)).toBe(true);
    await expect.poll(() => page.evaluate(() => !state.nearbyOriginTransition && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForUiToSettle(page);
    const frames = await page.evaluate(() => window.__slideFrames);

    // Hidden and still sliding: the pins are fully faded out, and the slide has not yet landed.
    const hiddenInFlight = frames.filter((frame) => frame.flying && frame.fade === 0);
    expect(hiddenInFlight.length, "the slide was sampled while the pins were hidden").toBeGreaterThan(0);
    // A pin painted while it is still fading out (opacity above 0) is the old set leaving, which is
    // expected; only a pin painted at zero opacity would be a regrouped set showing mid-slide.
    expect(hiddenInFlight.flatMap((frame) => frame.pins.filter((pin) => pin.fade === 0)), "nothing is painted mid-slide").toEqual([]);
    expect(new Set(hiddenInFlight.map((frame) => frame.builds)).size, "nothing is regrouped mid-slide").toBe(1);
    expectOneHideOneReveal(frames.flatMap((frame) => frame.pins));
  });

  test("with reduced motion a zooming camera move hides the pins during the move and shows them after, without fades", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openNearby(page);
    await page.evaluate(() => { stopViewportAnimation(); window.__pins.length = 0; });
    expect(await startZoomingMove(page, 0.5)).toBe("started");
    expect(await page.evaluate(() => mapPinFadeOpacity()), "hidden straight away").toBe(0);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && mapPinFadeOpacity() === 1)).toBe(true);
    await waitForFrames(page, 3);
    const pins = await page.evaluate(() => window.__pins);
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.every((pin) => pin.fade === 1), "pins appear only at full opacity").toBe(true);
  });
});
