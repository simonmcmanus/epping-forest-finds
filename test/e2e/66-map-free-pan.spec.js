// @ts-check
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, openNearby, skipOnboarding, mockCowApi, gotoAndWaitForMap, denyGeolocationUnlessGranted, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw, tapCanvasPoint, FIXTURE_TREE } = require("./helpers");

// These specs serve their own fixtures for the place source files, so the loader reads those, not the boot file.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

// Free pan: on the Nearby map, a drag moves the map and it stays where the finger left it (no
// easing home). A recentre button appears for the way back, the pins are paused while the map is
// moving, and once it has settled they are drawn for what is on screen, past the walking radius.
// js/nav.js (beginFreePan, settlePan, recentreMap), js/renderer.js (buildFullNearbyIconLookup).
// Note: the long-pinch tests below (the iOS pointer plus Safari gesture ones) deliberately use real
// waitForTimeout(250) steps. They must cross the real 1.5s gesture idle watchdog (setTimeout), which a
// fake or frame-based clock would not exercise, so do not "optimise" them away.
const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

const userOnScreen = (page) => page.evaluate(() => {
  const p = worldToScreen(state.userLocation.point);
  return { x: p.x, y: p.y };
});

// Presses on the map, drags by (dx, dy) in CSS pixels and lets go.
// Each move redraws the map, so a caller on a heavy view can pass fewer steps.
async function dragMap(page, box, dx, dy, { release = true, steps = 8 } = {}) {
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + (dx * i) / steps, from.y + (dy * i) / steps);
  if (release) await page.mouse.up();
}

// The sheet has finished easing to its height: the same box on five frames running.
const waitForSheetHeightStable = (page) => page.evaluate(() => new Promise((resolve) => {
  let last = -1;
  let same = 0;
  const tick = () => {
    const height = els.inspector.getBoundingClientRect().height;
    same = height === last ? same + 1 : 0;
    last = height;
    if (same >= 5) resolve();
    else requestAnimationFrame(tick);
  };
  tick();
}));

// The pins are drawn again for the new view: the pan has settled and the reveal has finished.
// Pass the previous reach key to wait for a new one, so a stale reach from an earlier settle cannot satisfy it.
const reachKey = (page) => page.evaluate(() => (state.panReach ? panReachKey() : null));
const waitForPanSettled = (page, previousKey = null) => expect.poll(() => page.evaluate((previous) => (
  state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null
    && (previous == null || panReachKey() !== previous)
), previousKey)).toBe(true);

// Pins on screen that sit beyond the walking ring, as the map would draw them.
const pinsBeyondRing = (page) => page.evaluate(() => {
  const outside = activeIconLookup().outOfRadius;
  const markers = buildActiveMapMarkers(worldToScreen, false);
  return markers.filter((marker) => marker.items.some((item) => outside.has(item))).length;
});

for (const headingUp of [false, true]) {
  const mode = headingUp ? "heading-up" : "north-up";

  test.describe(`Free pan, ${mode}`, () => {
    test(`the map stays where it was released, whatever follows (${mode})`, async ({ page, context }) => {
      const box = await openNearby(page, { headingUp });
      const anchor = await userOnScreen(page);

      await dragMap(page, box, -140, -90);
      const released = await page.evaluate(() => ({ ...state.viewport }));
      await waitForFrames(page, 20);
      const away = await userOnScreen(page);
      expect(Math.hypot(away.x - anchor.x, away.y - anchor.y), "the map did not ease home").toBeGreaterThan(80);
      expect(await page.evaluate(() => state.freePan)).toBe(true);

      // Neither a GPS fix, a plain refit nor a heading change moves the camera while it is being explored.
      const fixBefore = await page.evaluate(() => state.userLocation.point.y);
      await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0004 });
      await expect.poll(() => page.evaluate(() => state.userLocation.point.y)).not.toBe(fixBefore);
      const rotationBefore = await page.evaluate(() => navigationMapRotationDegrees());
      await page.evaluate(() => {
        if (Number.isFinite(state.compassHeading)) { state.compassHeading += 40; state.compassHeadingTarget += 40; }
        alignHeadingUpNavigationViewport();
        ensureOverviewTargetsVisible({ animate: false });
        requestDraw();
      });
      await waitForFrames(page, 20);

      const after = await page.evaluate(() => ({ ...state.viewport, rotation: navigationMapRotationDegrees(), free: state.freePan }));
      expect(after.free).toBe(true);
      // The GPS fix itself moves the user a few metres on the map; the camera does not move.
      expect(Math.abs(after.scale / released.scale - 1)).toBeLessThan(0.001);
      expect(Math.abs(after.tx - released.tx)).toBeLessThan(2);
      expect(Math.abs(after.ty - released.ty)).toBeLessThan(2);
      expect(after.rotation, "the map keeps the heading it was explored at").toBeCloseTo(rotationBefore, 3);
    });

    test(`a drag shows the recentre button, and using it eases back and hides it (${mode})`, async ({ page }) => {
      const box = await openNearby(page, { headingUp });
      const anchor = await userOnScreen(page);
      const button = page.getByRole("button", { name: "Recentre map" });
      await expect(button).toBeHidden();

      await dragMap(page, box, 150, 100);
      await expect(button).toBeVisible();
      const size = await button.boundingBox();
      expect(size.width).toBeGreaterThanOrEqual(44);
      expect(size.height).toBeGreaterThanOrEqual(44);
      const panel = await page.locator("#inspector").boundingBox();
      const clear = !panel
        || size.y + size.height <= panel.y || size.y >= panel.y + panel.height
        || size.x + size.width <= panel.x || size.x >= panel.x + panel.width;
      expect(clear, "the button does not sit under the sheet").toBe(true);

      await button.click();
      await expect(button).toBeHidden();
      await expect.poll(async () => {
        const now = await userOnScreen(page);
        return Math.hypot(now.x - anchor.x, now.y - anchor.y);
      }).toBeLessThan(4);
      expect(await page.evaluate(() => state.freePan)).toBe(false);
      await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
      expect(await page.evaluate(() => state.panReach), "the ring's own pins are back").toBeNull();
    });
  });
}

test.describe("Free pan, heading-up snapshot", () => {
  test("snapshot: nearby map panned away, heading-up", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    // The heading is driven with no event time, as in the other panned snapshots: an event time would arm the
    // stalled-compass watchdog, which clears the driven heading 15s later, at a moment that depends on the run.
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
      startCompassSmoothing();
    });
    await page.waitForFunction(() => state.compassAnimationFrame == null);
    await waitForUiToSettle(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    await dragMap(page, box, -Math.round(box.width * 0.25), Math.round(box.height * 0.05));
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    await waitForPanSettled(page);
    await expect.poll(() => page.evaluate(() => walkingRingOpacity())).toBe(0);
    // Panned away, and still drawn heading-up at the driven heading.
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    expect(await page.evaluate(() => navigationMapRotationDegrees())).toBe(-90);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    // Not mid heading-up entry animation: that frame depends on timing.
    await page.waitForFunction(() => state.headingUpEntryAnim == null && state.compassAnimationFrame == null);
    await expect(page).toHaveScreenshot("map-free-pan-heading-up.png", { fullPage: false });
  });
});

test.describe("Free pan, pins and the Nearby view", () => {
  test("a tap does not enter free pan or pause the pins for a pan", async ({ page }) => {
    const box = await openNearby(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.25);
    await waitForFrames(page, 6);
    expect(await page.evaluate(() => ({ free: state.freePan, panPause: _markerPauseSources.has("pan") }))).toEqual({ free: false, panPause: false });
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
  });

  test("no pins are built or painted while the map is moving, and the fresh set arrives once it stops", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -300, 40, { release: false });
    await waitForFrames(page, 4);
    const moving = await page.evaluate(() => ({
      paused: markerGroupingPaused(),
      opacity: mapPinFadeOpacity(),
      markers: buildActiveMapMarkers(worldToScreen, false).length,
    }));
    expect(moving).toEqual({ paused: true, opacity: 0, markers: 0 });

    await page.mouse.up();
    // Held for the settle after release, not revealed the instant the finger lifts.
    expect(await page.evaluate(() => markerGroupingPaused())).toBe(true);
    await waitForPanSettled(page);
    expect(await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).length)).toBeGreaterThan(0);
  });

  test("pins past the walking radius are drawn once the map has settled out there", async ({ page }) => {
    const box = await openNearby(page);
    expect(await pinsBeyondRing(page), "inside the ring nothing is beyond it").toBe(0);
    await dragMap(page, box, -Math.round(box.width * 0.45), Math.round(box.height * 0.2));
    await waitForPanSettled(page);
    expect(await pinsBeyondRing(page), "pins out there are on the map").toBeGreaterThan(0);
    const total = await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).reduce((sum, marker) => sum + marker.items.length, 0));
    // Nothing is sampled out: every tree the panned map scanned is a pin or inside a group's count.
    const scanned = await page.evaluate(() => buildNearbyIconLookup().tree.size);
    const treesDrawn = await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).reduce((sum, marker) => sum + (marker.itemsByType.tree ? marker.itemsByType.tree.length : 0), 0));
    expect(treesDrawn, "every scanned tree is a pointer or inside a group's count").toBe(scanned);
    expect(scanned, "far more trees than the old cap").toBeGreaterThan(400);
  });

  test("snapshot: nearby map panned past the ring, a cluster wholly outside it drawn at full strength like one in reach", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const box = await openNearby(page);
    // Pan until the screen holds a cluster wholly outside the ring and one the walker can reach, as a hand would.
    const outsideAndInside = () => page.evaluate(() => {
      // Only what the visible map shows (the scan covers no more than that: not the ground behind the sheet or panel).
      const rect = bestVisibleCanvasRect();
      const groups = buildActiveMapMarkers(worldToScreen, false).filter((m) => m.items.length > 1
        && m.screenPt.x >= rect.x && m.screenPt.x <= rect.x + rect.width && m.screenPt.y >= rect.y && m.screenPt.y <= rect.y + rect.height);
      const outside = ringOutsideSet();
      return { quiet: groups.filter((m) => clusterOutsideRing(m, outside)).length, full: groups.filter((m) => !clusterOutsideRing(m, outside)).length };
    });
    let previous = null;
    let seen = { quiet: 0, full: 0 };
    const visible = await page.evaluate(() => { const rect = bestVisibleCanvasRect(); return { width: rect.width / pixelRatio(), height: rect.height / pixelRatio() }; });
    for (let step = 0; step < 8 && !(seen.quiet > 0 && seen.full > 0); step += 1) {
      await dragMap(page, box, -Math.round(visible.width * 0.04), Math.round(visible.height * 0.01));
      await waitForPanSettled(page, previous);
      previous = await reachKey(page);
      seen = await outsideAndInside();
    }
    expect(seen.quiet, "a cluster wholly outside the ring is on screen").toBeGreaterThan(0);
    expect(seen.full, "and one the walker can reach is beside it").toBeGreaterThan(0);
    expect(await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).filter((m) => m.items.length > 1).every((m) => groupOpacity(m) === 1)), "every cluster is at full strength, outside the ring or in it").toBe(true);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-free-pan-out-of-ring-cluster.png", { fullPage: false });
  });

  test("free pan leaves the walking ring, the Nearby list and the URL alone", async ({ page }) => {
    // The "Not checked yet" cue is held back for a brand-new walker, so this walker starts with a coin.
    await page.addInitScript(() => {
      if (!localStorage.getItem("ff-community-score-v1")) { localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 1, verified: 1, confirmed: 0, generatedAt: 1 })); localStorage.setItem("ff-community-score-at-v1", String(Date.now())); }
    });
    const box = await openNearby(page);
    const read = () => page.evaluate(() => ({
      minutes: state.walkingDistanceMinutes,
      origin: nearbyOrigin() && [nearbyOrigin().latitude, nearbyOrigin().longitude],
      anchor: state.nearbyAnchor,
      list: [...document.querySelectorAll("#inspectorBody .nearest-item")].map((el) => el.textContent.replace(/\s+/g, " ").trim()),
      heading: document.querySelector("#inspectorBody .overview-heading, #inspectorBody h2")?.textContent ?? "",
      entries: overviewItemsForActiveFilter().length,
      search: location.search,
    }));
    // The rows are labelled once the places' check status has arrived; take the list as the reader sees it then.
    await expect(page.locator("#inspectorBody .nearest-item", { hasText: "Not checked yet" }).first()).toBeVisible();
    const before = await read();
    expect(before.list.length).toBeGreaterThan(0);
    await dragMap(page, box, -Math.round(box.width * 0.45), Math.round(box.height * 0.2));
    await waitForPanSettled(page);
    expect(await read()).toEqual(before);
  });

  test("tapping a pin out there selects it instead of moving the Nearby view", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.45), Math.round(box.height * 0.2));
    await waitForPanSettled(page);
    // A single far pin on screen, clear of the sheet, and the point that hits it.
    // A finger lands on the nearest thing within reach, so a pin with clear ground around it is the fair target.
    // Where every far pin has a neighbour that close (a dense place or a small phone screen) there is no such pin,
    // and the nearest one is tried instead: the assertion is the same, the tap just has to land on that pin.
    const findTarget = (clearOnly) => page.evaluate((clearOnly) => {
      const outside = activeIconLookup().outOfRadius;
      const rect = bestVisibleCanvasRect();
      const stage = (els.mapStage || els.canvas).getBoundingClientRect();
      const dpr = pixelRatio();
      const edge = 30 * dpr;
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      let nearest = null;
      const markers = buildActiveMapMarkers(worldToScreen, false);
      for (const marker of markers) {
        if (marker.items.length !== 1 || !outside.has(marker.items[0])) continue;
        const { x, y } = marker.screenPt;
        if (clearOnly && markers.some((other) => other !== marker && Math.hypot(other.screenPt.x - x, other.screenPt.y - y) < 90 * dpr)) continue;
        const distance = Math.hypot(x - centre.x, y - centre.y);
        if (!nearest || distance < nearest.distance) nearest = { distance, dx: centre.x - x, dy: centre.y - y };
        if (x < rect.x + edge || x > rect.x + rect.width - edge || y < rect.y + 2 * edge || y > rect.y + rect.height - edge) continue;
        // The pin's head sits above its tip: find the point that actually hits it.
        for (let dy = 0; dy <= 80 * dpr; dy += 4) {
          const screen = { x, y: y - dy };
          const hit = findHit(screen, screenToWorld(screen.x, screen.y));
          if (hit.item === marker.items[0]) {
            return { target: { clientX: stage.left + screen.x / dpr, clientY: stage.top + screen.y / dpr, type: hit.type } };
          }
        }
      }
      return { nearest: nearest && { dx: nearest.dx / dpr, dy: nearest.dy / dpr } };
    }, clearOnly);
    let clearOnly = true;
    let found = await findTarget(clearOnly);
    if (!found.target && !found.nearest) { clearOnly = false; found = await findTarget(clearOnly); }
    // None happens to be clear of the sheet: pan the nearest one to the middle of the open map.
    for (let attempt = 0; attempt < 3 && !found.target && found.nearest; attempt += 1) {
      await dragMap(page, box, found.nearest.dx, found.nearest.dy);
      await waitForPanSettled(page);
      found = await findTarget(clearOnly);
    }
    // Pointers merge only where they overlap, so out there may be groups only: zoom in on the group nearest the middle
    // of the open map (the map shows only that part of the forest), a step at a time as a user would, bringing it to
    // the middle as it grows, until a pin stands alone, then let the pan settle.
    for (let step = 0; step < 12 && !found.target; step += 1) {
      await page.evaluate(() => {
        const rect = bestVisibleCanvasRect();
        const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        const outside = activeIconLookup().outOfRadius;
        let anchor = centre;
        let best = Infinity;
        for (const marker of buildActiveMapMarkers(worldToScreen, false)) {
          if (!marker.items.some((item) => outside.has(item))) continue;
          const away = Math.hypot(marker.screenPt.x - centre.x, marker.screenPt.y - centre.y);
          if (away < best) { best = away; anchor = marker.screenPt; }
        }
        const world = screenToWorld(anchor.x, anchor.y);
        state.viewport.scale *= 1.4;
        for (let i = 0; i < 2; i += 1) {
          const now = worldToScreen(world);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        settlePan();
        draw();
      });
      await waitForPanSettled(page);
      found = await findTarget(false);
    }
    expect(found.target, "a far pin is on screen and tappable").toBeTruthy();
    await tapCanvasPoint(page, found.target, { alreadyClient: true });
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).toBe(found.target.type);
    expect(await page.evaluate(() => ({ anchor: state.nearbyAnchor, free: state.freePan }))).toEqual({ anchor: null, free: false });
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
  });

  test("tapping open ground while exploring moves the Nearby view and ends free pan", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.3), 20);
    await waitForPanSettled(page);
    await page.evaluate(() => { focusNearbyOnMapPoint(unprojectPoint(screenToWorld(40, 200)), screenToWorld(40, 200)); });
    await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(false);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
  });

  test("losing the page mid-drag does not leave the pins hidden", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -200, 50, { release: false });
    expect(await page.evaluate(() => markerGroupingPaused())).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await page.mouse.up();
  });

  test("opening a screen ends free pan", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -200, 50);
    await waitForPanSettled(page);
    await page.locator("#settingsToggle").click();
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(false);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused())).toBe(true);
  });
});

test.describe("Free pan, repeated drags and the way out", () => {
  test("a second drag hides the pins again and settles on its own new area", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.3), 20);
    await waitForPanSettled(page);
    const firstKey = await reachKey(page);

    await dragMap(page, box, -Math.round(box.width * 0.4), Math.round(box.height * 0.2), { release: false });
    await waitForFrames(page, 4);
    expect(await page.evaluate(() => ({
      paused: markerGroupingPaused(),
      painted: buildActiveMapMarkers(worldToScreen, false).length,
    })), "pins are paused during the second drag").toEqual({ paused: true, painted: 0 });
    await page.mouse.up();

    await waitForPanSettled(page, firstKey);
    expect(await reachKey(page)).not.toBe(firstKey);
    const centred = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const centre = unprojectPoint(screenToWorld(rect.x + rect.width / 2, rect.y + rect.height / 2));
      return distanceMetres(centre.latitude, centre.longitude, state.panReach.latitude, state.panReach.longitude);
    });
    expect(centred, "the reach is centred on the middle of the visible map where it settled").toBeLessThan(50);
    expect(await pinsBeyondRing(page)).toBeGreaterThan(0);
  });

  test("a recentre during the settle keeps the pins hidden until the camera has landed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.35), 40);
    // Straight after release: the pan pause is still being held for the settle.
    expect(await page.evaluate(() => markerGroupingPaused())).toBe(true);
    await page.evaluate(() => {
      window.__early = 0;
      const sample = () => {
        if (state.viewportAnimationTo != null && !markerGroupingPaused()) window.__early += 1;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.getByRole("button", { name: "Recentre map" }).click();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    expect(await page.evaluate(() => window.__early), "no frame showed the pins while the camera was still moving").toBe(0);
  });

  test("the recentre button does nothing while a drag is still in progress", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -200, 60, { release: false });
    await page.evaluate(() => recentreMap());
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    await page.mouse.up();
  });

  test("a refit queued behind an earlier move does not pull a panned map home", async ({ page }) => {
    const box = await openNearby(page);
    await page.evaluate(() => {
      state.selectionTransition.viewportPending = true;
      deferAnimatedNearbyRefit({ animate: true, force: true, durationMs: 300 });
    });
    await dragMap(page, box, -200, 60);
    const released = await page.evaluate(() => ({ ...state.viewport }));
    await page.evaluate(() => { state.selectionTransition.viewportPending = false; });
    await waitForFrames(page, 30);
    const after = await page.evaluate(() => ({ ...state.viewport, free: state.freePan }));
    expect(after.free).toBe(true);
    expect(Math.abs(after.tx - released.tx) + Math.abs(after.ty - released.ty)).toBeLessThan(2);
  });

  test("a wheel step zooms the map, hides the pins for it and rescans once after it settles; recentre returns to the ring framing", async ({ page }) => {
    const box = await openNearby(page);
    const ringScale = await page.evaluate(() => state.viewport.scale);
    await dragMap(page, box, -Math.round(box.width * 0.35), 30);
    await waitForPanSettled(page);
    const key = await page.evaluate(() => panReachKey());
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.25);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => page.evaluate(() => markerGroupingPaused())).toBe(true);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    expect(await page.evaluate(() => panReachKey()), "the reach covers the new visible area").not.toBe(key);
    await page.getByRole("button", { name: "Recentre map" }).click();
    await expect.poll(() => page.evaluate(() => !state.freePan && state.viewportAnimationTo == null && !markerGroupingPaused())).toBe(true);
    const back = await page.evaluate(() => state.viewport.scale);
    expect(Math.abs(back / ringScale - 1)).toBeLessThan(0.02);
  });

  test("Back to Nearby from a panned map fades the pins and reveals the ring's set after the camera lands", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.35), 30);
    await waitForPanSettled(page);
    await page.evaluate(() => {
      window.__early = 0;
      const sample = () => {
        if (state.viewportAnimationTo != null && !markerGroupingPaused()) window.__early += 1;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      goToInitialView();
    });
    expect(await page.evaluate(() => ({ free: state.freePan, paused: markerGroupingPaused() }))).toEqual({ free: false, paused: true });
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    expect(await page.evaluate(() => window.__early)).toBe(0);
    expect(await pinsBeyondRing(page)).toBe(0);
  });

  test("with reduced motion the recentre lands in one frame, camera and heading together", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const box = await openNearby(page, { headingUp: true });
    const anchor = await userOnScreen(page);
    await dragMap(page, box, -150, -90);
    await page.evaluate(() => { state.compassHeading = 200; state.compassHeadingTarget = 200; });
    await page.getByRole("button", { name: "Recentre map" }).click();
    await waitForFrames(page, 2);
    const now = await userOnScreen(page);
    expect(Math.hypot(now.x - anchor.x, now.y - anchor.y), "the camera is home after two frames").toBeLessThan(60);
    expect(await page.evaluate(() => ({ eased: state.headingUpEntryAnim != null, flying: state.viewportAnimationTo != null }))).toEqual({ eased: false, flying: false });
  });

  test("opening a place from the list while panned lands without a heading ease", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    // The phone turned while the map was held at its old heading.
    await page.evaluate(() => {
      state.compassHeading = 200;
      state.compassHeadingTarget = 200;
      window.__eases = 0;
      const sample = () => { if (state.headingUpEntryAnim != null) window.__eases += 1; requestAnimationFrame(sample); };
      requestAnimationFrame(sample);
    });
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.freePan)).toBe(false);
    expect(await page.evaluate(() => window.__eases), "the heading did not ease after the fit was solved").toBe(0);
    expect(await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const point = worldToScreen(selectedCompassTarget().point);
      return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    }), "the place is inside the visible map").toBe(true);
  });

  test("the recentre button gives focus to the map when it hides under a keyboard user", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -150, 60);
    const button = page.getByRole("button", { name: "Recentre map" });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toBeHidden();
    expect(await page.evaluate(() => document.activeElement && document.activeElement !== document.body && document.activeElement.id)).toBe("mapCanvas");
    // The map has a role and a name to announce, and a focus ring that lies inside the clipped stage.
    await expect(page.getByRole("img", { name: /Interactive map/ })).toHaveAttribute("id", "mapCanvas");
    const ring = await page.evaluate(() => {
      const style = getComputedStyle(els.canvas);
      return { matches: els.canvas.matches(":focus-visible"), style: style.outlineStyle, width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset) };
    });
    expect(ring.matches).toBe(true);
    expect(ring.style).not.toBe("none");
    expect(ring.width).toBeGreaterThan(0);
    expect(ring.offset, "drawn inside the canvas, not clipped by the stage").toBeLessThan(0);
  });

  test("the recentre button has a tooltip and sits clear of the other floating controls", async ({ page }) => {
    const box = await openNearby(page);
    await page.evaluate(() => { const p = worldToScreen(state.userLocation.point); const w = screenToWorld(p.x + 60, p.y + 60); setNearbyAnchor(unprojectPoint(w).latitude, unprojectPoint(w).longitude, w); });
    await expect(page.locator("#nearbyAnchorBar")).toBeVisible();
    await waitForUiToSettle(page);
    await dragMap(page, box, -120, 40);
    const button = page.getByRole("button", { name: "Recentre map" });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("title", "Recentre map");
    const mine = await button.boundingBox();
    for (const selector of ["#nearbyAnchorBar", "#inspector", ".inspector-actions", "#compassArrow", "#inspectorTitle"]) {
      const other = page.locator(selector).first();
      if (!(await other.count()) || !(await other.isVisible())) continue;
      const theirs = await other.boundingBox();
      if (!theirs) continue;
      const apart = mine.x + mine.width <= theirs.x || mine.x >= theirs.x + theirs.width
        || mine.y + mine.height <= theirs.y || mine.y >= theirs.y + theirs.height;
      expect(apart, `the button does not overlap ${selector}`).toBe(true);
    }
  });
});

// Heading-up exits from a free pan: the map was held at the heading it was explored at while the phone
// turned, so every way out has to ease the rotation instead of stepping it.
test.describe("Free pan, leaving in heading-up", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  // Samples, every frame, the largest one-frame change of the drawn heading and how many frames showed
  // an in-between heading.
  const startHeadingSampler = (page) => page.evaluate(() => {
    const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    window.__heading = { last: state.renderedNavigationHeading, at: performance.now(), maxRate: 0, between: 0 };
    const history = [];
    const sample = () => {
      const now = performance.now();
      const heading = state.renderedNavigationHeading;
      if (Number.isFinite(heading) && Number.isFinite(window.__heading.last)) {
        if (angle(heading, window.__heading.last) > 0.5) window.__heading.between += 1;
        // Degrees per millisecond over the last 100ms or more: a starved frame (a long paint followed by a
        // short one) must not read as a step, while a real jump of the rotation still shows as a high rate.
        history.push({ at: now, heading });
        while (history.length > 2 && now - history[1].at >= 100) history.shift();
        const oldest = history[0];
        if (now - oldest.at >= 100) {
          window.__heading.maxRate = Math.max(window.__heading.maxRate, angle(heading, oldest.heading) / (now - oldest.at));
        }
      }
      window.__heading.last = heading;
      window.__heading.at = now;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  // The eases and the pin fade run on the page clock, so a frame that lands late on a loaded machine skips
  // part of them, and how many frames show them varies with CPU load. Make the page clock advance a fixed
  // step per painted frame instead: every ease then takes the same number of frames however slowly they
  // come, and what is recorded no longer depends on the machine.
  const stepPageClock = (page, stepMs = 50) => page.evaluate((step) => {
    let now = performance.now();
    performance.now = () => now;
    const tick = () => { now += step; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }, stepMs);
  const turnPhone = (page) => page.evaluate(() => { state.compassHeading = 200; state.compassHeadingTarget = 200; state.compassLastEventAt = performance.now(); });

  async function panAway(page, box) {
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    await turnPhone(page);
  }

  test("picking a row eases the heading, and the pins the reader saw fade out as the outgoing set", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      window.__painted = [];
      const original = window.drawItemPin;
      window.drawItemPin = function recorded(ctx, ...args) { window.__painted.push(performance.now()); return original.call(this, ctx, ...args); };
      // The outgoing set as the exit paint is handed it: it is cleared once the fade ends, which a late read may follow.
      window.__outgoing = 0;
      const originalExit = window.drawSelectionExitMarkers;
      window.drawSelectionExitMarkers = function recordedExit(...args) {
        const lookup = state.selectionTransition.outgoingIconLookup;
        if (lookup) window.__outgoing = Math.max(window.__outgoing, lookup.outOfRadius.size);
        return originalExit.apply(this, args);
      };
    });
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    expect(await pinsBeyondRing(page)).toBeGreaterThan(0);
    await stepPageClock(page);
    await turnPhone(page);
    await startHeadingSampler(page);
    await page.evaluate(() => { window.__painted.length = 0; });
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__outgoing), "the outgoing set is the pan-reach set the reader was looking at").toBeGreaterThan(0);
    const heading = await page.evaluate(() => window.__heading);
    expect(heading.maxRate, "the rotation never steps in one frame").toBeLessThan(1);
    expect(heading.between, "the rotation is seen in between").toBeGreaterThan(1);
    expect(await page.evaluate(() => window.__painted.length), "pins were still painted as they faded").toBeGreaterThan(0);
  });

  test("Back to Nearby from a panned map eases the heading too", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await panAway(page, box);
    await startHeadingSampler(page);
    await page.evaluate(() => goToInitialView());
    await waitForUiToSettle(page);
    const heading = await page.evaluate(() => window.__heading);
    expect(heading.maxRate).toBeLessThan(1);
    expect(heading.between).toBeGreaterThan(1);
  });

  test("a place picked during the recentre ease fits the live heading and the rotation finishes without a step", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await panAway(page, box);
    await startHeadingSampler(page);
    await page.getByRole("button", { name: "Recentre map" }).click();
    await waitForFrames(page, 3);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
    const heading = await page.evaluate(() => ({ ...window.__heading, rendered: state.renderedNavigationHeading, live: state.compassHeading }));
    expect(heading.maxRate).toBeLessThan(1);
    expect(Math.abs(((heading.rendered - heading.live + 540) % 360) - 180)).toBeLessThan(1);
    expect(await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const point = worldToScreen(selectedCompassTarget().point);
      return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
    })).toBe(true);
  });

  test("dragging during the recentre ease takes the map back and it stays", async ({ page }) => {
    const box = await openNearby(page, { headingUp: false });
    await dragMap(page, box, -200, -80);
    await waitForPanSettled(page);
    await page.getByRole("button", { name: "Recentre map" }).click();
    await waitForFrames(page, 3);
    await dragMap(page, box, 120, 60);
    const released = await page.evaluate(() => ({ ...state.viewport, free: state.freePan }));
    expect(released.free).toBe(true);
    await waitForFrames(page, 40);
    const after = await page.evaluate(() => ({ ...state.viewport, free: state.freePan }));
    expect(after.free).toBe(true);
    expect(Math.abs(after.tx - released.tx) + Math.abs(after.ty - released.ty)).toBeLessThan(2);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
  });
});

test.describe("The anchored return under reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("the return after an anchored drag lands in one step", async ({ page }) => {
    await openNearby(page);
    const anchor = await userOnScreen(page);
    await page.evaluate(() => { state.viewport.tx += 240; requestDraw(); returnAnchoredMapAfterDrag(); });
    await waitForFrames(page, 2);
    const now = await userOnScreen(page);
    expect(Math.hypot(now.x - anchor.x, now.y - anchor.y)).toBeLessThan(60);
    expect(await page.evaluate(() => state.viewportAnimationTo)).toBeNull();
  });
});

// While the map is free-panned the ring fades out and pinch / wheel zoom the map about the point under
// the fingers or cursor, instead of resizing the walking radius around the user.
test.describe("Free pan, the ring and zooming where you are looking", () => {
  const ringOpacity = (page) => page.evaluate(() => walkingRingOpacity());
  const listText = (page) => page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item")].map((el) => el.textContent.replace(/\s+/g, " ").trim()));
  // Canvas pixels of a point given in client pixels.
  const canvasPointOf = (page, client) => page.evaluate((c) => canvasPoint({ clientX: c.x, clientY: c.y }), client);
  const worldUnder = (page, client) => page.evaluate((c) => {
    const p = canvasPoint({ clientX: c.x, clientY: c.y });
    return screenToWorld(p.x, p.y);
  }, client);
  const screenOfWorld = (page, world) => page.evaluate((w) => worldToScreen(w), world);

  // Two touch pointers on the canvas, at client positions relative to the canvas centre.
  const touch = (page, steps) => page.evaluate((list) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    for (const [type, id, dx, dy] of list) {
      canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3 + dy,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
    }
  }, steps);
  const midClient = (page, dx = 0, dy = 0) => page.evaluate(([x, y]) => {
    const rect = els.canvas.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 + x, y: rect.top + rect.height * 0.3 + y };
  }, [dx, dy]);

  test("the ring is drawn on Nearby, fades out while the map is panned away and returns with the recentre button", async ({ page }) => {
    const box = await openNearby(page);
    expect(await ringOpacity(page)).toBe(1);
    await dragMap(page, box, -Math.round(box.width * 0.3), 30);
    await waitForPanSettled(page);
    await expect.poll(() => ringOpacity(page)).toBe(0);
    // Only the drawing fades: the radius, the list and the address stay as they were.
    expect(await page.evaluate(() => ({ minutes: state.walkingDistanceMinutes, you: Boolean(state.userLocation) }))).toMatchObject({ you: true });
    await page.getByRole("button", { name: "Recentre map" }).click();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    await expect.poll(() => ringOpacity(page)).toBe(1);
  });

  test("the wheel zooms the map about the cursor and leaves the radius, the list and free pan alone", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.25), 30);
    await waitForPanSettled(page);
    const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
    const list = await listText(page);
    const before = await page.evaluate(() => ({ scale: state.viewport.scale, key: panReachKey() }));
    const cursor = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.2 };
    const world = await worldUnder(page, cursor);
    await page.mouse.move(cursor.x, cursor.y);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => page.evaluate((s) => state.viewport.scale < s * 0.9, before.scale)).toBe(true);
    await expect.poll(() => page.evaluate(() => state.zoomChase == null)).toBe(true);
    const dpr = await page.evaluate(() => pixelRatio());
    const at = await screenOfWorld(page, world);
    const want = await canvasPointOf(page, cursor);
    expect(Math.hypot(at.x - want.x, at.y - want.y) / dpr, "the ground under the cursor stays under it").toBeLessThan(4);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(minutes);
    expect(await listText(page)).toEqual(list);
    expect(await page.evaluate(() => ({ free: state.freePan, ring: walkingRingOpacity() }))).toEqual({ free: true, ring: 0 });
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    await waitForPanSettled(page, before.key);
  });

  test("wheel zoom in free pan stays inside the map wheel's scale limits and never shrinks a map zoomed in past them", async ({ page }) => {
    test.setTimeout(240000);
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
    const start = await page.evaluate(() => state.viewport.scale);
    for (let i = 0; i < 12; i += 1) { await page.mouse.wheel(0, -300); await waitForFrames(page, 2); }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null)).toBe(true);
    const high = await page.evaluate(() => ({ scale: state.viewport.scale, max: state.fitScale * 220 * Math.max(1, pixelRatio()) }));
    expect(high.scale, "zooming in never zooms out").toBeGreaterThanOrEqual(start - 1);
    // The panned map may zoom in well past the usual ceiling (so clusters can fully split), but not without limit.
    expect(high.scale).toBeLessThanOrEqual(Math.max(high.max * 48, start) + 1);
    // Zoom out until the map stops getting smaller: it stops where everything on screen can still be scanned.
    let previous = Infinity;
    for (let i = 0; i < 80; i += 1) {
      await page.mouse.wheel(0, 300);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const now = await page.evaluate(() => state.viewport.scale);
      if (i > 12 && Math.abs(now - previous) < 1e-6) break;
      previous = now;
    }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    const low = await page.evaluate(() => state.viewport.scale);
    expect(low, "zooming out does go a good way past the ring").toBeLessThan(start / 4);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
  });

  // How far the corners of the visible map (the canvas less the sheet and nav bar, or the panel) are from its middle, in
  // metres, as the map draws them: the ground the pin scan must cover. What the sheet hides is not scanned.
  const visibleReachMetres = (page) => page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    const centre = unprojectPoint(screenToWorld(rect.x + rect.width / 2, rect.y + rect.height / 2));
    let farthest = 0;
    for (const [x, y] of [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x + rect.width, rect.y + rect.height], [rect.x, rect.y + rect.height]]) {
      const corner = unprojectPoint(screenToWorld(x, y));
      farthest = Math.max(farthest, distanceMetres(centre.latitude, centre.longitude, corner.latitude, corner.longitude));
    }
    return farthest;
  });

  test("zoomed right out, the pins are scanned for everything on screen, never just a small patch of it", async ({ page }) => {
    test.setTimeout(240000);
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 40; i += 1) {
      await page.mouse.wheel(0, 300);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    await waitForPanSettled(page, null);
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null)).toBe(true);
    const reach = await page.evaluate(() => ({ ...state.panReach }));
    const visible = await visibleReachMetres(page);
    expect(reach.metres, "the scan reaches the farthest corner of the visible map").toBeGreaterThanOrEqual(visible - 15);
    const centre = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const c = unprojectPoint(screenToWorld(rect.x + rect.width / 2, rect.y + rect.height / 2));
      return { latitude: c.latitude, longitude: c.longitude };
    });
    expect(Math.abs(reach.latitude - centre.latitude)).toBeLessThan(0.0001);
    expect(Math.abs(reach.longitude - centre.longitude)).toBeLessThan(0.0001);
  });

  test("a pinch out stops where the whole visible map can still be scanned", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    await touch(page, [["pointerdown", 6301, -150, 0], ["pointerdown", 6302, 150, 0]]);
    for (const spread of [100, 50, 20, 6, 2]) {
      await touch(page, [["pointermove", 6301, -spread, 0], ["pointermove", 6302, spread, 0]]);
      await waitForFrames(page, 1);
    }
    await touch(page, [["pointerup", 6302, 2, 0], ["pointerup", 6301, -2, 0]]);
    await waitForPanSettled(page);
    const reach = await page.evaluate(() => ({ ...state.panReach }));
    expect(reach.metres).toBeGreaterThanOrEqual((await visibleReachMetres(page)) - 15);
  });

  test("zooming right after the recentre has started does not jump the camera", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // Zoomed well out: set directly, so the set-up does not wait on a glide whose length depends on the runner.
    await page.evaluate(() => {
      const at = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const world = screenToWorld(at.x, at.y);
      const scale = state.viewport.scale / 10;
      const to = viewportTranslationFor(world, at, scale);
      Object.assign(state.viewport, { scale, tx: to.tx, ty: to.ty });
      requestDraw();
    });
    await waitForFrames(page, 2);
    // Mid-ease, with the camera well short of the framing it is heading for, a two-finger pinch begins. The
    // button is pressed in the same task that starts watching, so the ease cannot finish before the watch begins.
    const frames = await page.evaluate(() => new Promise((resolve) => {
      document.getElementById("recentreMapButton").click();
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      const send = (type, id, dx) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
      const scales = [];
      let started = false;
      let waited = 0;
      const tick = () => {
        waited += 1;
        const ease = state.viewportAnimationTo;
        if (!started && ease && state.viewport.scale < ease.scale / 1.8) {
          started = true;
          scales.push(state.viewport.scale);
          send("pointerdown", 6401, -40);
          send("pointerdown", 6402, 40);
        } else if (started) {
          const spread = 40 + scales.length * 2;
          send("pointermove", 6401, -spread);
          send("pointermove", 6402, spread);
          scales.push(state.viewport.scale);
        } else if (waited > 120) {
          scales.push(NaN);
        }
        if (scales.length >= 12 || waited > 120) {
          send("pointerup", 6402, 80);
          send("pointerup", 6401, -80);
          resolve(scales);
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    expect(frames.every(Number.isFinite), "the pinch began mid-ease").toBe(true);
    const steps = frames.slice(1).map((scale, i) => Math.abs(Math.log(scale / frames[i])));
    expect(Math.max(...steps), "no frame changes the zoom by more than a pinch of a few pixels would").toBeLessThan(Math.log(1.5));
  });

  test("a pinch released early after the recentre began carries the camera home in one smooth move", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // Zoomed well out: set directly, so the set-up does not wait on a glide whose length depends on the runner.
    await page.evaluate(() => {
      const at = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const world = screenToWorld(at.x, at.y);
      const scale = state.viewport.scale / 10;
      const to = viewportTranslationFor(world, at, scale);
      Object.assign(state.viewport, { scale, tx: to.tx, ty: to.ty });
      requestDraw();
    });
    await waitForFrames(page, 2);
    // The button is pressed in the same task that starts watching, so the ease cannot finish before the watch
    // begins; the clock is 16ms on per frame, whatever the runner manages, so the blend is timed the same way.
    const samples = await page.evaluate(() => new Promise((resolve) => {
      document.getElementById("recentreMapButton").click();
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      const send = (type, id, dx) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
      const realNow = performance.now.bind(performance);
      let skew = 0;
      performance.now = () => realNow() + skew;
      const out = [];
      let phase = 0;
      let frame = 0;
      const read = () => { const user = worldToScreen(state.userLocation.point); return { scale: state.viewport.scale, x: user.x, y: user.y }; };
      const tick = () => {
        frame += 1;
        skew += 16;
        const ease = state.viewportAnimationTo;
        if (phase === 0 && ease && state.viewport.scale < ease.scale / 1.8) {
          phase = 1;
          send("pointerdown", 6501, -40);
          send("pointerdown", 6502, 40);
          send("pointermove", 6502, 42);
          send("pointermove", 6501, -42);
        } else if (phase === 1) {
          phase = 2;
          // Let go well inside the blend.
          send("pointerup", 6502, 42);
          send("pointerup", 6501, -42);
        }
        if (phase > 0) out.push(read());
        if (frame > 400 || out.length >= 140) { performance.now = realNow; resolve(out); return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    expect(samples.length, "the pinch began mid-ease").toBeGreaterThan(60);
    const last = samples[samples.length - 1];
    const travel = Math.hypot(samples[0].x - last.x, samples[0].y - last.y);
    const range = Math.log(last.scale / samples[0].scale);
    expect(range, "the camera went on towards the ring's framing").toBeGreaterThan(1);
    // One writer owns the camera: every frame is nearer where it ends up than the one before, on the scale and
    // on the screen. Two writers (the blend and the refit's tween) would pull it back and forth.
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i].scale, `scale reverses at frame ${i}`).toBeGreaterThanOrEqual(samples[i - 1].scale * 0.999);
      const before = Math.hypot(samples[i - 1].x - last.x, samples[i - 1].y - last.y);
      const now = Math.hypot(samples[i].x - last.x, samples[i].y - last.y);
      expect(now, `position turns back at frame ${i}`).toBeLessThanOrEqual(before + 2);
    }
    expect(travel, "the camera did move on the screen").toBeGreaterThan(-1);
  });

  test("a two-finger pinch right after a drag zooms the map about the midpoint, not the radius", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.25), 30);
    // No waiting: the pinch lands inside the settle window.
    const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
    const list = await listText(page);
    const before = await page.evaluate(() => state.viewport.scale);
    const mid = await midClient(page, 20, 10);
    const world = await worldUnder(page, mid);
    await touch(page, [["pointerdown", 6001, -40, 0], ["pointerdown", 6002, 80, 20]]);
    await touch(page, [["pointermove", 6002, 40, 20], ["pointermove", 6001, -20, 0], ["pointermove", 6002, 20, 20]]);
    await waitForFrames(page, 3);
    const during = await page.evaluate(() => ({ scale: state.viewport.scale, free: state.freePan, minutes: state.walkingDistanceMinutes, paused: markerGroupingPaused() }));
    expect(during.scale).toBeLessThan(before * 0.7);
    expect(during).toMatchObject({ free: true, minutes, paused: true });
    // The ground that was under the middle of the two fingers is still under the middle of them.
    const now = await midClient(page, 0, 10);
    const want = await canvasPointOf(page, now);
    const at = await screenOfWorld(page, world);
    const dpr = await page.evaluate(() => pixelRatio());
    expect(Math.hypot(at.x - want.x, at.y - want.y) / dpr).toBeLessThan(6);
    await touch(page, [["pointerup", 6002, 20, 20], ["pointerup", 6001, -20, 0]]);
    expect(await listText(page)).toEqual(list);
    await waitForPanSettled(page);
    expect(await page.evaluate(() => ({ free: state.freePan, minutes: state.walkingDistanceMinutes }))).toEqual({ free: true, minutes });
  });

  test("lifting one finger mid-pinch hands the pan to the other without a jump", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -150, 30);
    await waitForPanSettled(page);
    await touch(page, [["pointerdown", 6101, -40, 0], ["pointerdown", 6102, 40, 0], ["pointermove", 6102, 90, 0]]);
    await touch(page, [["pointerup", 6102, 90, 0]]);
    const held = await page.evaluate(() => ({ ...state.viewport, dragging: state.dragging }));
    expect(held.dragging).toBe(true);
    await touch(page, [["pointermove", 6101, -40, 0]]);
    await waitForFrames(page, 2);
    const still = await page.evaluate(() => ({ ...state.viewport }));
    expect(Math.abs(still.tx - held.tx) + Math.abs(still.ty - held.ty), "no jump when the pan resumes").toBeLessThan(3);
    await touch(page, [["pointermove", 6101, 0, 0]]);
    await waitForFrames(page, 2);
    const moved = await page.evaluate(() => ({ ...state.viewport }));
    expect(Math.abs(moved.tx - still.tx)).toBeGreaterThan(10);
    await touch(page, [["pointerup", 6101, 0, 0]]);
    await waitForPanSettled(page);
  });

  test("pinching a heading-up map zooms about the point under the fingers and keeps the heading", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await dragMap(page, box, -150, 30);
    await waitForPanSettled(page);
    const rotation = await page.evaluate(() => navigationMapRotationDegrees());
    const before = await page.evaluate(() => state.viewport.scale);
    const mid = await midClient(page, 0, 0);
    const world = await worldUnder(page, mid);
    await touch(page, [["pointerdown", 6201, -40, 0], ["pointerdown", 6202, 40, 0], ["pointermove", 6202, 10, 0], ["pointermove", 6201, -10, 0]]);
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => state.viewport.scale)).toBeLessThan(before * 0.6);
    const at = await screenOfWorld(page, world);
    const want = await canvasPointOf(page, mid);
    const dpr = await page.evaluate(() => pixelRatio());
    expect(Math.hypot(at.x - want.x, at.y - want.y) / dpr).toBeLessThan(6);
    expect(await page.evaluate(() => navigationMapRotationDegrees())).toBeCloseTo(rotation, 3);
    await touch(page, [["pointerup", 6202, 10, 0], ["pointerup", 6201, -10, 0]]);
    await waitForPanSettled(page);
  });

  test("losing the page mid-pinch does not leave the pins hidden", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    await touch(page, [["pointerdown", 6301, -40, 0], ["pointerdown", 6302, 40, 0], ["pointermove", 6302, 100, 0]]);
    expect(await page.evaluate(() => markerGroupingPaused())).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
  });

  test("a trackpad pinch gesture on Safari zooms the map about its point in free pan", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const before = await page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes }));
    const mid = await midClient(page);
    await page.evaluate((m) => {
      const fire = (type, scale) => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { scale, clientX: m.x, clientY: m.y });
        els.canvas.dispatchEvent(event);
      };
      fire("gesturestart", 1);
      fire("gesturechange", 0.5);
      fire("gestureend", 0.5);
    }, mid);
    await waitForFrames(page, 3);
    const after = await page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes, free: state.freePan }));
    expect(after.scale).toBeLessThan(before.scale * 0.6);
    expect(after.minutes).toBe(before.minutes);
    expect(after.free).toBe(true);
    await waitForPanSettled(page);
  });

  // A phone pinch on iOS Safari fires pointer events AND Safari's own gesturestart/gesturechange/gestureend for the
  // same two fingers. The gesture idle watchdog (1.5s, for a Safari gesture whose end never comes) must not end the
  // pointer pinch, which would freeze the zoom while the fingers are still moving. Real time is used (a bounded wait),
  // not page.clock, because the zoom is also driven by animation frames.
  const longIosPinch = async (page, { pointers, gestures }) => {
    const at = await midClient(page);
    const gesture = (type, scale) => page.evaluate(([t, sc, m]) => {
      const event = new Event(t, { bubbles: true, cancelable: true });
      Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
      els.canvas.dispatchEvent(event);
    }, [type, scale, at]);
    if (pointers) await touch(page, [["pointerdown", 6501, -40, 0], ["pointerdown", 6502, 40, 0]]);
    if (gestures) await gesture("gesturestart", 1);
    const scaleNow = () => page.evaluate(() => state.viewport.scale);
    let halfway = null;
    for (let step = 1; step <= 9; step += 1) {
      const spread = 40 + step * 12;
      if (pointers) await touch(page, [["pointermove", 6501, -spread, 0], ["pointermove", 6502, spread, 0]]);
      if (gestures) await gesture("gesturechange", spread / 40);
      await page.waitForTimeout(250);
      if (step === 7) halfway = await scaleNow(); // 1.75s in, past the 1.5s watchdog
    }
    const late = await scaleNow();
    const pinchLive = await page.evaluate(() => (state.freePanPinch ? state.freePanPinch.kind : null));
    if (gestures) await gesture("gestureend", 148 / 40);
    if (pointers) await touch(page, [["pointerup", 6501, -148, 0], ["pointerup", 6502, 148, 0]]);
    return { halfway, late, pinchLive };
  };

  for (const screen of ["panned Nearby", "Community in the forest"]) {
    test(`a long two-finger pinch on ${screen} with Safari's gesture events keeps zooming until the fingers lift`, async ({ page }) => {
      const box = await openNearby(page);
      if (screen === "panned Nearby") {
        await dragMap(page, box, -120, 30);
        await waitForPanSettled(page);
      } else {
        await page.locator("#reportToggle").click();
        await expect.poll(() => page.evaluate(() => state.selected?.type === "community")).toBe(true);
        await waitForUiToSettle(page);
      }
      const start = await page.evaluate(() => state.viewport.scale);
      const { halfway, late, pinchLive } = await longIosPinch(page, { pointers: true, gestures: true });
      expect(halfway, "zooming in").toBeGreaterThan(start * 1.1);
      expect(late, "still zooming after the gesture watchdog's 1.5s").toBeGreaterThan(halfway * 1.02);
      expect(pinchLive, "the pinch is still live with the fingers down").toBe("pointers");
      await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 400 }).toBeNull();
      await expect.poll(() => page.evaluate(() => !markerGroupingPaused())).toBe(true);
    });
  }

  test("a pointercancel while Safari's gesture is zooming a panned map does not freeze the zoom", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const start = await page.evaluate(() => state.viewport.scale);
    const at = await midClient(page);
    const fire = (type, scale) => page.evaluate(([t, sc, m]) => {
      const event = new Event(t, { bubbles: true, cancelable: true });
      Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
      els.canvas.dispatchEvent(event);
    }, [type, scale, at]);
    // Safari's gesture starts first, then the browser takes the touches over (pointercancel) mid-pinch.
    await fire("gesturestart", 1);
    await touch(page, [["pointerdown", 6601, -40, 0], ["pointerdown", 6602, 40, 0]]);
    await fire("gesturechange", 1.5);
    await touch(page, [["pointercancel", 6601, -60, 0], ["pointercancel", 6602, 60, 0]]);
    const mid = await page.evaluate(() => state.viewport.scale);
    await fire("gesturechange", 2.5);
    await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeGreaterThan(mid * 1.3);
    await fire("gestureend", 2.5);
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 400 }).toBeNull();
    expect(mid).toBeGreaterThan(start * 1.3);
  });

  for (const screen of ["panned Nearby", "Community in the forest"]) {
    test(`on ${screen} a pinch the browser cancels (pointercancel) after Safari's gesture began keeps zooming on the gesture events`, async ({ page }) => {
      const box = await openNearby(page);
      if (screen === "panned Nearby") {
        await dragMap(page, box, -120, 30);
        await waitForPanSettled(page);
      } else {
        await page.locator("#reportToggle").click();
        await expect.poll(() => page.evaluate(() => state.selected?.type === "community")).toBe(true);
        await waitForUiToSettle(page);
      }
      const start = await page.evaluate(() => state.viewport.scale);
      const at = await midClient(page);
      const fire = (type, scale) => page.evaluate(([t, sc, m]) => {
        const event = new Event(t, { bubbles: true, cancelable: true });
        Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
        els.canvas.dispatchEvent(event);
      }, [type, scale, at]);
      // iOS order: pointers first, a spread, then Safari's gesture for the same fingers, then the browser claims the touches.
      await touch(page, [["pointerdown", 6701, -40, 0], ["pointerdown", 6702, 40, 0], ["pointermove", 6701, -60, 0], ["pointermove", 6702, 60, 0]]);
      await fire("gesturestart", 1);
      await fire("gesturechange", 1.2);
      await touch(page, [["pointercancel", 6701, -60, 0], ["pointercancel", 6702, 60, 0]]);
      const atCancel = await page.evaluate(() => state.viewport.scale);
      expect(atCancel).toBeGreaterThan(start * 1.2);
      let halfway = null;
      for (let step = 1; step <= 9; step += 1) {
        await fire("gesturechange", 1.2 + step * 0.25);
        await page.waitForTimeout(250);
        if (step === 7) halfway = await page.evaluate(() => state.viewport.scale);
      }
      const late = await page.evaluate(() => state.viewport.scale);
      expect(halfway, "zooming on past the cancel").toBeGreaterThan(atCancel * 1.2);
      expect(late, "and past the watchdog's 1.5s").toBeGreaterThan(halfway * 1.02);
      await fire("gestureend", 3.45);
      await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 400 }).toBeNull();
      await expect.poll(() => page.evaluate(() => !markerGroupingPaused())).toBe(true);
    });
  }

  test("a pinch whose gestureend comes before the fingers lift ends on the lift, and the next press pinches at once", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const at = await midClient(page);
    const fire = (type, scale) => page.evaluate(([t, sc, m]) => {
      const event = new Event(t, { bubbles: true, cancelable: true });
      Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
      els.canvas.dispatchEvent(event);
    }, [type, scale, at]);
    const scaleNow = () => page.evaluate(() => state.viewport.scale);
    await touch(page, [["pointerdown", 6801, -40, 0], ["pointerdown", 6802, 40, 0], ["pointermove", 6801, -60, 0], ["pointermove", 6802, 60, 0]]);
    await fire("gesturestart", 1);
    await fire("gesturechange", 1.3);
    await fire("gestureend", 1.3);
    await touch(page, [["pointerup", 6801, -60, 0], ["pointerup", 6802, 60, 0]]);
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 300 }).toBeNull();
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused()), { timeout: 3000 }).toBe(true);
    // Pressing again pinches straight away.
    const before = await scaleNow();
    await touch(page, [["pointerdown", 6803, -40, 0], ["pointerdown", 6804, 40, 0], ["pointermove", 6803, -80, 0], ["pointermove", 6804, 80, 0]]);
    expect(await page.evaluate(() => state.freePanPinch && state.freePanPinch.kind)).toBe("pointers");
    await expect.poll(scaleNow, { timeout: 1000 }).toBeGreaterThan(before * 1.5);
    await touch(page, [["pointerup", 6803, -80, 0], ["pointerup", 6804, 80, 0]]);
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 300 }).toBeNull();
  });

  test("a second gesturestart inside one pointer pinch re-bases the hand-over, so a later pointercancel does not jump the camera", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const at = await midClient(page);
    const fire = (type, scale) => page.evaluate(([t, sc, m]) => {
      const event = new Event(t, { bubbles: true, cancelable: true });
      Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
      els.canvas.dispatchEvent(event);
    }, [type, scale, at]);
    const scaleNow = () => page.evaluate(() => state.viewport.scale);
    await touch(page, [["pointerdown", 6811, -40, 0], ["pointerdown", 6812, 40, 0]]);
    await fire("gesturestart", 1);
    await touch(page, [["pointermove", 6811, -60, 0], ["pointermove", 6812, 60, 0]]);
    await fire("gesturechange", 1.5);
    await fire("gestureend", 1.5);
    // A second cycle: Safari's scale starts again at 1 while the pointer pinch carries on.
    await touch(page, [["pointermove", 6811, -120, 0], ["pointermove", 6812, 120, 0]]);
    await fire("gesturestart", 1);
    await fire("gesturechange", 1.2);
    const beforeCancel = await scaleNow();
    await touch(page, [["pointercancel", 6811, -120, 0], ["pointercancel", 6812, 120, 0]]);
    await fire("gesturechange", 1.25);
    const after = await scaleNow();
    expect(after, "no jump back to the first gesture's base").toBeGreaterThan(beforeCancel * 0.9);
    expect(after).toBeLessThan(beforeCancel * 1.5);
    await fire("gestureend", 1.25);
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 300 }).toBeNull();
  });

  const gestureFirer = async (page) => {
    const at = await midClient(page);
    return (type, scale) => page.evaluate(([t, sc, m]) => {
      const event = new Event(t, { bubbles: true, cancelable: true });
      Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
      els.canvas.dispatchEvent(event);
    }, [type, scale, at]);
  };
  const viewportNow = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));

  test("lifting one finger while Safari's gesture still zooms leaves the other finger no stale pan, and it pans without a jump after gestureend", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const fire = await gestureFirer(page);
    await touch(page, [["pointerdown", 6901, -40, 0], ["pointerdown", 6902, 40, 0], ["pointermove", 6901, -60, 0], ["pointermove", 6902, 60, 0]]);
    await fire("gesturestart", 1);
    await fire("gesturechange", 1.3);
    await touch(page, [["pointerup", 6901, -60, 0]]);
    // The zoom still follows Safari's gesture.
    const lifted = await viewportNow(page);
    await fire("gesturechange", 1.6);
    expect((await viewportNow(page)).scale).toBeGreaterThan(lifted.scale * 1.1);
    // The leftover finger moving a little does not pan the map.
    await touch(page, [["pointermove", 6902, 80, 0]]);
    const zoomed = await viewportNow(page);
    await fire("gestureend", 1.6);
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 300 }).toBeNull();
    expect(await viewportNow(page), "gestureend itself moves nothing").toEqual(zoomed);
    // Moving on, the finger pans promptly and from where the map now is (no jump back to the pre-zoom drag start).
    await touch(page, [["pointermove", 6902, 110, 0], ["pointermove", 6902, 160, 0], ["pointermove", 6902, 200, 0]]);
    const panned = await viewportNow(page);
    expect(panned.scale).toBe(zoomed.scale);
    // tx is in canvas device pixels; the finger moved in CSS pixels.
    const dpr = await page.evaluate(() => pixelRatio());
    expect((panned.tx - zoomed.tx) / dpr, "the map follows the finger").toBeGreaterThan(20);
    expect(Math.abs(panned.tx - zoomed.tx) / dpr, "and no further than it travelled").toBeLessThanOrEqual(130);
    await touch(page, [["pointerup", 6902, 200, 0]]);
  });

  test("a second finger pressed after the hand-over, with gestureend arriving while both are down, pinches on the pointers at once", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const fire = await gestureFirer(page);
    await touch(page, [["pointerdown", 6911, -40, 0], ["pointerdown", 6912, 40, 0]]);
    await fire("gesturestart", 1);
    await touch(page, [["pointerup", 6911, -40, 0]]);
    await touch(page, [["pointerdown", 6913, -40, 0]]);
    await fire("gestureend", 1);
    expect(await page.evaluate(() => state.freePanPinch && state.freePanPinch.kind), "the pointers took the pinch over").toBe("pointers");
    const before = await page.evaluate(() => state.viewport.scale);
    await touch(page, [["pointermove", 6913, -100, 0], ["pointermove", 6912, 100, 0]]);
    expect(await page.evaluate(() => state.viewport.scale)).toBeGreaterThan(before * 1.5);
    await touch(page, [["pointerup", 6913, -100, 0], ["pointerup", 6912, 100, 0]]);
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 1000 }).toBeNull();
  });

  test.describe("Community far from the forest (no free pan)", () => {
    test.use({ geolocation: { latitude: 51.5, longitude: -0.12, accuracy: 10 } });
    test("a long pinch with Safari's gesture events zooms in place and ends when the fingers lift", async ({ page }) => {
      await openNearby(page);
      await page.locator("#reportToggle").click();
      await expect.poll(() => page.evaluate(() => state.selected?.type === "community")).toBe(true);
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => state.freePan), "no free pan far from the forest").toBe(false);
      const start = await page.evaluate(() => state.viewport.scale);
      const { halfway, late, pinchLive } = await longIosPinch(page, { pointers: true, gestures: true });
      expect(halfway, "zooming in").toBeGreaterThan(start * 1.1);
      expect(late, "still zooming after the gesture watchdog's 1.5s").toBeGreaterThan(halfway * 1.02);
      expect(pinchLive).toBe("pointers");
      await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 400 }).toBeNull();
      expect(await page.evaluate(() => state.activePointers.size)).toBe(0);
    });
  });

  test("a Safari-only trackpad gesture still zooms and ends itself after 1.5s of silence", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -120, 30);
    await waitForPanSettled(page);
    const start = await page.evaluate(() => state.viewport.scale);
    const at = await midClient(page);
    const fire = (type, scale) => page.evaluate(([t, sc, m]) => {
      const event = new Event(t, { bubbles: true, cancelable: true });
      Object.assign(event, { scale: sc, clientX: m.x, clientY: m.y });
      els.canvas.dispatchEvent(event);
    }, [type, scale, at]);
    await fire("gesturestart", 1);
    await fire("gesturechange", 2);
    await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeGreaterThan(start * 1.8);
    expect(await page.evaluate(() => state.freePanPinch && state.freePanPinch.kind)).toBe("gesture");
    // gestureend never arrives (the system took the gesture): the watchdog ends it.
    await expect.poll(() => page.evaluate(() => state.freePanPinch), { timeout: 5000 }).toBeNull();
    await waitForPanSettled(page);
  });

  test("off a free pan the wheel still resizes the walking radius", async ({ page }) => {
    const box = await openNearby(page);
    const before = await page.evaluate(() => state.walkingDistanceMinutes);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate(() => state.walkingDistanceMinutes)).not.toBe(before);
    expect(await page.evaluate(() => ({ free: state.freePan, ring: walkingRingOpacity() }))).toEqual({ free: false, ring: 1 });
  });

  // Markers (as the map would draw them now) holding any of `items`.
  const markersHolding = (page, ids) => page.evaluate((wanted) => {
    const set = new Set(wanted);
    const key = (item) => `${item.type || item.kind || ""}:${item.point ? item.point.x + "," + item.point.y : item.latitude + "," + item.longitude}`;
    return buildActiveMapMarkers(worldToScreen, false)
      .filter((marker) => marker.items.some((item) => set.has(key(item))))
      .map((marker) => marker.items.length);
  }, ids);
  // The biggest group that is fully inside the visible map right now, as stable item keys plus where it sits (client px).
  const biggestVisibleGroup = (page) => page.evaluate(() => {
    const key = (item) => `${item.type || item.kind || ""}:${item.point ? item.point.x + "," + item.point.y : item.latitude + "," + item.longitude}`;
    const rect = els.canvas.getBoundingClientRect();
    const dpr = pixelRatio();
    const open = bestVisibleCanvasRect();
    // Pointers merge only where they overlap, so a view may hold one huge badge and no more: take the biggest
    // group whose badge is well inside the visible map, else the biggest whose badge is on it at all.
    const inside = (margin) => buildActiveMapMarkers(worldToScreen, false)
      .filter((m) => m.items.length > 1 && m.screenPt.x > open.x + margin && m.screenPt.y > open.y + margin
        && m.screenPt.x < open.x + open.width - margin && m.screenPt.y < open.y + open.height - margin)
      .sort((a, b) => b.items.length - a.items.length);
    let groups = inside(80 * dpr);
    if (!groups.length) groups = inside(30 * dpr);
    if (!groups.length) return null;
    const g = groups[0];
    return { ids: g.items.map(key), at: { x: rect.left + g.screenPt.x / dpr, y: rect.top + g.screenPt.y / dpr } };
  });

  test("zooming in on a cluster in free pan splits it into smaller groups and single pins, and zooming out regroups it", async ({ page }) => {
    test.setTimeout(180000);
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.2), 20);
    await waitForPanSettled(page);
    const group = await biggestVisibleGroup(page);
    expect(group, "a cluster to zoom in on").not.toBeNull();
    const settled = () => expect.poll(() => page.evaluate(() => state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.zoomChase == null && state.panReach != null), { timeout: 30000 }).toBe(true);
    const together = await markersHolding(page, group.ids);
    expect(together, "the group is one badge to start with").toEqual([group.ids.length]);
    const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
    await page.mouse.move(group.at.x, group.at.y);
    let split = together;
    let mostMarkers = together.length;
    for (let i = 0; i < 24 && !split.every((count) => count === 1); i += 1) {
      const before = await page.evaluate(() => ({ key: panReachKey(), scale: state.viewport.scale }));
      await page.mouse.wheel(0, -300);
      // The wheel zooms in (scale changes) unless the camera is already at its ceiling.
      const moved = await page.waitForFunction((was) => state.viewport.scale > was * 1.001, before.scale, { timeout: 3000 }).then(() => true, () => false);
      if (!moved) break;
      await waitForPanSettled(page, before.key);
      split = await markersHolding(page, group.ids);
      mostMarkers = Math.max(mostMarkers, split.length);
    }
    expect(mostMarkers, "the group's members are drawn as more, smaller groups").toBeGreaterThan(together.length);
    // At the ceiling only places too close for two pins to be told apart are left sharing one (a few metres).
    const stillGrouped = await page.evaluate((wanted) => {
      const set = new Set(wanted);
      const key = (item) => `${item.type || item.kind || ""}:${item.point ? item.point.x + "," + item.point.y : item.latitude + "," + item.longitude}`;
      let widest = 0;
      for (const marker of buildActiveMapMarkers(worldToScreen, false)) {
        if (marker.items.length < 2 || !marker.items.some((item) => set.has(key(item)))) continue;
        const points = marker.items.map((item) => unprojectPoint(item.point || item));
        for (const a of points) for (const b of points) widest = Math.max(widest, distanceMetres(a.latitude, a.longitude, b.latitude, b.longitude));
      }
      return widest;
    }, group.ids);
    expect(stillGrouped, "pins metres apart separate at the zoom ceiling").toBeLessThan(3);
    // The rescan covers the smaller area: the places in view are all there, none dropped to the tree budget.
    expect(await page.evaluate(() => ({ free: state.freePan, minutes: state.walkingDistanceMinutes }))).toEqual({ free: true, minutes });
    // Zooming back out regroups them.
    const apart = mostMarkers;
    for (let i = 0; i < 24; i += 1) {
      const key = await page.evaluate(() => panReachKey());
      await page.mouse.wheel(0, 300);
      await waitForPanSettled(page, key);
      await settled();
      if ((await markersHolding(page, group.ids)).length < apart) break;
    }
    expect((await markersHolding(page, group.ids)).length).toBeLessThan(apart);
  });

  for (const input of ["pinch", "trackpad pinch"]) {
    test(`a ${input} in on a cluster in free pan splits it too`, async ({ page }) => {
      test.setTimeout(120000);
      const box = await openNearby(page);
      await dragMap(page, box, -Math.round(box.width * 0.2), 20);
      await waitForPanSettled(page);
      const group = await biggestVisibleGroup(page);
      expect(group, "a cluster to zoom in on").not.toBeNull();
      const pinchIn = (at) => (input === "pinch"
        ? page.evaluate((point) => {
          els.canvas.setPointerCapture = () => {};
          els.canvas.releasePointerCapture = () => {};
          const fire = (type, id, dx) => els.canvas.dispatchEvent(new PointerEvent(type, {
            pointerId: id, clientX: point.x + dx, clientY: point.y, bubbles: true, cancelable: true, pointerType: "touch",
          }));
          fire("pointerdown", 7001, -20); fire("pointerdown", 7002, 20);
          for (let step = 1; step <= 6; step += 1) { fire("pointermove", 7001, -20 - step * 25); fire("pointermove", 7002, 20 + step * 25); }
          fire("pointerup", 7002, 170); fire("pointerup", 7001, -170);
        }, at)
        : page.evaluate((point) => {
          const fire = (type, scale) => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.assign(event, { scale, clientX: point.x, clientY: point.y });
            els.canvas.dispatchEvent(event);
          };
          fire("gesturestart", 1); fire("gesturechange", 4); fire("gestureend", 4);
        }, at));
      // Zoomed in about the group, its members spread apart: no badge holds all of them any more (some may now lie off screen).
      // Members only metres apart need more than one pinch, so pinch on until they part (as the wheel test does).
      const sharedByMost = () => page.evaluate((wanted) => {
        const set = new Set(wanted);
        const key = (item) => `${item.type || item.kind || ""}:${item.point ? item.point.x + "," + item.point.y : item.latitude + "," + item.longitude}`;
        return Math.max(0, ...buildActiveMapMarkers(worldToScreen, false).map((marker) => marker.items.filter((item) => set.has(key(item))).length));
      }, group.ids);
      let shared = group.ids.length;
      for (let i = 0; i < 5 && shared >= group.ids.length; i += 1) {
        const key = await page.evaluate(() => panReachKey());
        await pinchIn(group.at);
        await waitForPanSettled(page, key);
        shared = await sharedByMost();
      }
      expect(shared, "smaller groups once the zoom has settled").toBeLessThan(group.ids.length);
      expect(await page.evaluate(() => state.freePan)).toBe(true);
    });
  }

  test("tapping a cluster badge on a panned map expands it and ends free pan", async ({ page }) => {
    test.setTimeout(120000);
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.2), 20);
    await waitForPanSettled(page);
    const group = await biggestVisibleGroup(page);
    expect(group, "a cluster to tap").not.toBeNull();
    await page.mouse.click(group.at.x, group.at.y);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded != null)).toBe(true);
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(false);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && state.viewportAnimationTo == null && walkingRingOpacity() === 1)).toBe(true);
  });
});


// A real camera's vanishing point is fixed on screen: dragging a tilted map slides the ground beneath a
// horizon that stays where it is, and the ground behind the user stays on screen.
test.describe("Free pan, the 3D vanishing point", () => {
  // The recentre has to be an ease for "does not step" to mean anything: reduced motion lands in one frame.
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("dragging a tilted map slides the ground under a horizon that does not move", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
    });
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    const horizon = () => page.evaluate(() => tiltHorizonCanvasY());
    const before = { horizon: await horizon(), user: await userOnScreen(page) };

    // Pull the ground towards the camera, hold, then push it away, reading the horizon mid-drag each time.
    for (const dy of [140, -300]) {
      await dragMap(page, box, 0, dy, { release: false });
      await waitForFrames(page, 2);
      expect(Math.abs((await horizon()) - before.horizon), `horizon while dragging ${dy}px`).toBeLessThan(0.5);
      await page.mouse.up();
      await waitForFrames(page, 2);
      expect(Math.abs((await horizon()) - before.horizon), `horizon after dragging ${dy}px`).toBeLessThan(0.5);
    }
    const after = await userOnScreen(page);
    expect(Math.hypot(after.x - before.user.x, after.y - before.user.y), "the ground did slide").toBeGreaterThan(60);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    // What is drawn and what is hit agree: the user's drawn spot unprojects back to the user.
    const roundTrip = await page.evaluate(() => {
      const drawn = worldToScreen(state.userLocation.point);
      const world = screenToWorld(drawn.x, drawn.y);
      return { x: world.x - state.userLocation.point.x, y: world.y - state.userLocation.point.y, scale: state.viewport.scale };
    });
    expect(Math.hypot(roundTrip.x, roundTrip.y) * roundTrip.scale).toBeLessThan(1);
  });

  test("the vanishing point eases onto the camera origin when the pan ends, in small steps whatever the frame rate", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
    });
    await waitForFrames(page, 3);
    await dragMap(page, box, 0, 160);
    await waitForFrames(page, 3);
    // Only the pivot is under test: the pan ends with the camera where it is (no camera ease), so the horizon can
    // only move because the held pivot is released. A starved runner draws few frames and each covers a lot of
    // time; model that exactly by moving the clock on 120ms every frame, whatever the real frame rate is.
    const series = await page.evaluate(() => new Promise((resolve) => {
      const realNow = performance.now.bind(performance);
      let skew = 0;
      performance.now = () => realNow() + skew;
      endFreePan({ durationMs: 400 });
      const horizons = [tiltHorizonCanvasY()];
      let frames = 0;
      const tick = () => {
        skew += 120;
        requestDraw();
        horizons.push(tiltHorizonCanvasY());
        if (++frames < 40) requestAnimationFrame(tick); else { performance.now = realNow; resolve(horizons); }
      };
      requestAnimationFrame(tick);
    }));
    const final = series[series.length - 1];
    const left = series.map((h) => Math.abs(h - final));
    expect(left[0], `the release moves the horizon a good way ${JSON.stringify(series.map(Math.round))}`).toBeGreaterThan(10);
    // The offset that is left only ever shrinks, and no frame takes most of it.
    for (let i = 1; i < left.length; i += 1) {
      expect(left[i], `the horizon turns back at frame ${i}`).toBeLessThanOrEqual(left[i - 1] + 0.5);
      expect(left[i - 1] - left[i], `frame ${i} covers most of the horizon's excursion`).toBeLessThan(left[0] * 0.6);
    }
  });

  async function tiltedPanned(page) {
    const box = await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
    });
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    return box;
  }

  test("a held vanishing point does not outlive its pan: 3D turned back on later starts from the real horizon", async ({ page }) => {
    const box = await tiltedPanned(page);
    await dragMap(page, box, 0, 160);
    await waitForPanSettled(page);
    // Leave the pan and drop out of 3D before the pivot's ease has been drawn once.
    await page.evaluate(() => {
      recentreMap();
      state.tiltBetaSmoothed = state.tiltBetaTarget = 0;
      _tiltProjectionCache = undefined;
    });
    await waitForFrames(page, 3);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.freePan)).toBe(true);
    // The screen changes shape while 3D is off, so the camera origin is somewhere else when 3D returns.
    await page.setViewportSize({ width: 900, height: 620 });
    await waitForUiToSettle(page);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      _tiltProjectionCache = undefined;
    });
    const horizon = await page.evaluate(() => tiltHorizonCanvasY());
    await page.waitForTimeout(800);
    const settled = await page.evaluate(() => { _tiltProjectionCache = undefined; return tiltHorizonCanvasY(); });
    expect(Math.abs(horizon - settled), "the horizon is where it stays, at once, not easing in from the old pan").toBeLessThan(1);
  });

  // A point on the ground behind the user (the way the map is turned), well clear of the user.
  const sampleBehind = (page, act, frames) => page.evaluate(([actSource, frames]) => new Promise((resolve) => {
    const user = state.userLocation.point;
    const rotation = navigationMapRotationDegrees() * Math.PI / 180;
    const along = 0.002;
    const point = { x: user.x + Math.sin(rotation) * along, y: user.y + Math.cos(rotation) * along };
    const realNow = performance.now.bind(performance);
    let skew = 0;
    performance.now = () => realNow() + skew;
    const alphas = [];
    let n = 0;
    const tick = () => {
      skew += 16;
      alphas.push(behindTiltAlpha(point));
      if (++n < frames) requestAnimationFrame(tick); else { performance.now = realNow; resolve(alphas); }
    };
    // eslint-disable-next-line no-new-func
    new Function(actSource)();
    requestAnimationFrame(tick);
  }), [act, frames]);

  test("the ground behind the user fades in as a pan begins and out as the recentre lands, never popping", async ({ page }) => {
    const box = await tiltedPanned(page);
    expect(await page.evaluate(() => tiltHidesWhatIsBehind()), "behind the user is culled before the pan").toBe(true);
    const start = await sampleBehind(page, "beginFreePan();", 40);
    expect(Math.max(...start.slice(1).map((v, i) => Math.abs(v - start[i]))), "no frame flips it on").toBeLessThan(0.5);
    expect(start[start.length - 1], "it ends shown").toBeGreaterThan(0.99);
    const out = await sampleBehind(page, "recentreMap();", 60);
    expect(Math.max(...out.slice(1).map((v, i) => Math.abs(v - out[i]))), "no frame flips it off").toBeLessThan(0.5);
    expect(out[out.length - 1], "it ends hidden again").toBeLessThan(0.01);
  });

  test("two zooms in one frame on a tilted map keep the point under the cursor", async ({ page }) => {
    await tiltedPanned(page);
    const result = await page.evaluate(() => {
      const at = { x: state.canvasLogicalWidth * 0.5, y: state.canvasLogicalHeight * 0.75 };
      const world = screenToWorld(at.x, at.y);
      // What the next frame would use: a fresh projection.
      const fresh = () => { _tiltProjectionCache = undefined; return screenToWorld(at.x, at.y); };
      // A wheel step moves the viewport, and another arrives before any frame has been drawn.
      for (let i = 0; i < 2; i += 1) {
        const mid = screenToWorld(at.x, at.y);
        state.viewport.scale *= 1.3;
        const to = viewportTranslationFor(mid, at, state.viewport.scale);
        state.viewport.tx = to.tx;
        state.viewport.ty = to.ty;
      }
      const stale = screenToWorld(at.x, at.y);
      const expected = fresh();
      return { dx: (stale.x - expected.x) * state.viewport.scale, dy: (stale.y - expected.y) * state.viewport.scale, start: world };
    });
    expect(Math.hypot(result.dx, result.dy), "the same ground is read as a fresh frame would read it").toBeLessThan(0.5);
  });
});

// Search, Settings and Community keep the Nearby map behind them, so dragging it there must behave
// exactly as it does on Nearby: free pan starts, the ring fades, the recentre button appears and the
// 3D vanishing point is held while the ground slides.
test.describe("Free pan behind the Search, Settings and Community panels", () => {
  const PANELS = [
    { name: "Search", toggle: "#searchToggle", open: () => state.searchScreenOpen },
    { name: "Settings", toggle: "#settingsToggle", open: () => state.selected?.type === "settings" },
    { name: "Community", toggle: "#reportToggle", open: () => state.selected?.type === "community" },
  ];
  const tilt = (page) => page.evaluate(() => {
    state.map3dEnabled = true;
    state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
    alignHeadingUpNavigationViewport({ force: true });
    requestDraw();
  });

  for (const panel of PANELS) {
    test(`dragging the map behind ${panel.name} fades the ring, shows recentre and recentres like Nearby`, async ({ page }) => {
      const box = await openNearby(page);
      await page.locator(panel.toggle).click();
      await expect.poll(() => page.evaluate(`(${panel.open})()`)).toBeTruthy();
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => walkingRingOpacity()), "the ring is drawn before the drag").toBe(1);
      const anchor = await userOnScreen(page);
      await dragMap(page, box, -Math.round(box.width * 0.25), 40);
      await expect.poll(() => page.evaluate(() => state.freePan)).toBe(true);
      await expect.poll(() => page.evaluate(() => walkingRingOpacity())).toBe(0);
      const button = page.getByRole("button", { name: "Recentre map" });
      await expect(button).toBeVisible();
      await waitForPanSettled(page);
      const away = await userOnScreen(page);
      expect(Math.hypot(away.x - anchor.x, away.y - anchor.y), "the map stays where it was released").toBeGreaterThan(60);
      expect(await page.evaluate(`(${panel.open})()`), "the panel stays open").toBeTruthy();
      await button.click();
      await expect(button).toBeHidden();
      // The panel's own ring framing is the way back, so the map leaves where the drag put it.
      await expect.poll(async () => {
        const now = await userOnScreen(page);
        return Math.hypot(now.x - away.x, now.y - away.y);
      }).toBeGreaterThan(40);
      expect(await page.evaluate(() => state.freePan)).toBe(false);
      await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !markerGroupingPaused())).toBe(true);
      await expect.poll(() => page.evaluate(() => walkingRingOpacity())).toBe(1);
    });

    test(`recentring from the keyboard behind ${panel.name} keeps focus in the panel and clear of its header controls`, async ({ page }) => {
      const box = await openNearby(page);
      await page.locator(panel.toggle).click();
      await expect.poll(() => page.evaluate(`(${panel.open})()`)).toBeTruthy();
      await waitForUiToSettle(page);
      await dragMap(page, box, -Math.round(box.width * 0.25), 40);
      const button = page.getByRole("button", { name: "Recentre map" });
      await expect(button).toBeVisible();
      await waitForPanSettled(page);
      // Recentre sits clear of the panel's own header controls (back, close and the like).
      const overlaps = await page.evaluate(() => {
        const r = document.getElementById("recentreMapButton").getBoundingClientRect();
        const body = document.getElementById("inspectorBody");
        return [...document.querySelectorAll("#inspector button, #inspector a[href], #inspector input")]
          .filter((el) => !body.contains(el) && el.offsetParent !== null)
          .map((el) => ({ id: el.id || el.className, b: el.getBoundingClientRect() }))
          .filter(({ b }) => b.width > 0 && b.height > 0 && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)
          .map(({ id }) => id);
      });
      expect(overlaps, "Recentre overlaps no header control of the panel").toEqual([]);
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(button).toBeHidden();
      expect(await page.evaluate(() => state.freePan)).toBe(false);
      const where = () => page.evaluate(() => {
        const el = document.activeElement;
        return { inPanel: Boolean(el && el.closest("#inspector")), canvas: el === els.canvas, body: el === document.body };
      });
      expect(await where(), "focus stays in the panel, not on the canvas behind it").toEqual({ inPanel: true, canvas: false, body: false });
      await page.keyboard.press("Tab");
      expect(await where(), "Tab carries on through the panel").toEqual({ inPanel: true, canvas: false, body: false });
      expect(await page.evaluate(`(${panel.open})()`), "the panel stays open").toBeTruthy();
    });

    test(`dragging a tilted map behind ${panel.name} holds the horizon while the ground slides`, async ({ page }) => {
      const box = await openNearby(page, { headingUp: true });
      await tilt(page);
      await waitForFrames(page, 3);
      expect(await page.evaluate(() => tiltActive())).toBe(true);
      await page.locator(panel.toggle).click();
      await expect.poll(() => page.evaluate(`(${panel.open})()`)).toBeTruthy();
      await waitForUiToSettle(page);
      const horizon = () => page.evaluate(() => tiltHorizonCanvasY());
      const before = { horizon: await horizon(), user: await userOnScreen(page) };
      await dragMap(page, box, 0, 140, { release: false });
      await waitForFrames(page, 2);
      expect(await page.evaluate(() => state.freePan), "the drag is a free pan").toBe(true);
      expect(Math.abs((await horizon()) - before.horizon), "horizon while dragging").toBeLessThan(0.5);
      await page.mouse.up();
      await waitForFrames(page, 2);
      expect(Math.abs((await horizon()) - before.horizon), "horizon after the drag").toBeLessThan(0.5);
      const after = await userOnScreen(page);
      expect(Math.hypot(after.x - before.user.x, after.y - before.user.y), "the ground did slide").toBeGreaterThan(60);
    });
  }
});

// On a tilted map the ground drawn towards the horizon is far past the corners of a flat canvas. The zoom-out
// floor ignores the tilt, so a tilted map zooms out as far as a flat one, and the pan-reach scan follows the
// farthest drawn ground (uncapped), so a pin out there is scanned and resolves.
test.describe("Free pan, tilted: ground towards the horizon", () => {
  // The Nearby framing, tilted as a phone held up would tilt it, then panned.
  async function tiltedPanned(page) {
    const box = await openNearby(page);
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      requestDraw();
    });
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    return box;
  }

  // Where a flat map at this spot stops zooming out: the same view with the tilt switched off for the measure.
  const flatFloor = (page) => page.evaluate(() => {
    const was = state.tiltBetaSmoothed;
    state.tiltBetaSmoothed = 0;
    _tiltProjectionCache = undefined;
    try { return freePanScaleFloor(Infinity); } finally { state.tiltBetaSmoothed = was; _tiltProjectionCache = undefined; }
  });

  // The pan-reach scan covers all the ground drawn on screen, out towards the horizon, with no 12km cap.
  const expectWholeScreenScanned = async (page) => {
    const scan = await page.evaluate(() => ({ reach: state.panReach.metres, drawn: panReachScanMetres().metres }));
    expect(scan.drawn, "the farthest drawn ground is past 12km at this tilt").toBeGreaterThan(12000);
    expect(scan.reach, "the scan reaches the farthest drawn ground").toBeGreaterThanOrEqual(scan.drawn - 15);
  };

  test("tilting a settled flat map rescans the pan reach out to the horizon", async ({ page }) => {
    test.setTimeout(240000);
    const box = await openNearby(page);
    await page.evaluate(() => { state.map3dEnabled = true; });
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // Zoomed right out and flat: the scan sits at the 12km cap.
    await page.evaluate(() => {
      state.viewport.scale = freePanScaleFloor(Infinity);
      requestDraw();
    });
    await dragMap(page, box, 20, 10);
    await waitForPanSettled(page);
    expect(await page.evaluate(() => tiltActive())).toBe(false);
    expect(await page.evaluate(() => state.panReach.metres)).toBeLessThanOrEqual(12000);
    // Lift the phone: the tilt eases in through the compass smoothing loop.
    await page.evaluate(() => {
      state.tiltBetaTarget = 65;
      startCompassSmoothing();
    });
    await expect.poll(() => page.evaluate(() => tiltActive())).toBe(true);
    await expect.poll(() => page.evaluate(() => {
      const drawn = panReachScanMetres().metres;
      return drawn > 12000 && state.panReach.metres >= drawn - 15 && !markerGroupingPaused();
    }), { timeout: 20000 }).toBe(true);
  });

  test("tilting a settled flat map rescans the pan reach while the compass sensor is live", async ({ page }) => {
    test.setTimeout(240000);
    const box = await openNearby(page);
    await page.evaluate(() => { state.map3dEnabled = true; });
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    await page.evaluate(() => {
      state.viewport.scale = freePanScaleFloor(Infinity);
      requestDraw();
    });
    await dragMap(page, box, 20, 10);
    await waitForPanSettled(page);
    expect(await page.evaluate(() => tiltActive())).toBe(false);
    // A streaming sensor keeps the smoothing loop ticking after the tilt has stopped easing.
    await page.evaluate(() => {
      state.compassHeading = state.compassHeadingTarget = state.compassHeading ?? 0;
      window.__keepSensorLive = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      state.compassLastEventAt = performance.now();
      state.tiltBetaTarget = 65;
      startCompassSmoothing();
    });
    try {
      await expect.poll(() => page.evaluate(() => tiltActive())).toBe(true);
      await expect.poll(() => page.evaluate(() => {
        const drawn = panReachScanMetres().metres;
        return drawn > 12000 && state.panReach.metres >= drawn - 15 && !markerGroupingPaused()
          && state.compassAnimationFrame != null;
      }), { timeout: 20000 }).toBe(true);
    } finally {
      await page.evaluate(() => clearInterval(window.__keepSensorLive));
    }
  });

  test("a wheel zoom-out on a tilted, panned map lands on the same view however many frames each glide gets", async ({ page }) => {
    test.setTimeout(120000);
    await tiltedPanned(page);
    const start = await page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
    const notch = () => {
      const rect = els.canvas.getBoundingClientRect();
      els.canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaY: 300, clientX: rect.left + rect.width * 0.5, clientY: rect.top + rect.height * 0.3, bubbles: true, cancelable: true,
      }));
    };
    const idle = () => page.waitForFunction(() => !state.zoomChase);
    const view = () => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
    // Four notches with no frame between them (short of the floor: where the view meets the pan limit the final spot
    // depends on how many frames the limit was applied over, which is not what this is about). The same-view-however-many-frames
    // property is claimed only away from the clamp, not at the floor or the pan limit.
    await page.evaluate((src) => { const f = eval(src); for (let i = 0; i < 4; i++) f(); }, "(" + notch.toString() + ")");
    await idle();
    const together = await view();
    await page.evaluate((v) => {
      cancelZoomChase();
      Object.assign(state.viewport, v);
      _tiltProjectionCache = undefined;
    }, start);
    // The same four notches, each left to glide to rest before the next.
    for (let i = 0; i < 4; i++) {
      await page.evaluate((src) => eval(src)(), "(" + notch.toString() + ")");
      await idle();
    }
    const apart = await view();
    expect(Math.abs(together.scale - apart.scale) / apart.scale, "scale").toBeLessThan(1e-9);
    expect(Math.abs(together.tx - apart.tx), "tx").toBeLessThan(0.01);
    expect(Math.abs(together.ty - apart.ty), "ty").toBeLessThan(0.01);
    expect(apart.scale, "the notches zoomed out").toBeLessThan(start.scale);
    // On to the floor, where one more notch changes nothing.
    for (let i = 0; i < 12; i++) {
      await page.evaluate((src) => eval(src)(), "(" + notch.toString() + ")");
      await idle();
    }
    const floor = (await view()).scale;
    await page.evaluate((src) => eval(src)(), "(" + notch.toString() + ")");
    await idle();
    expect((await view()).scale, "already at the floor").toBeCloseTo(floor, 6);
  });

  test("a tilted map pinches out as far as a flat one", async ({ page }) => {
    test.setTimeout(240000);
    await tiltedPanned(page);
    const start = await page.evaluate(() => state.viewport.scale);
    await page.evaluate(() => {
      els.canvas.setPointerCapture = () => {};
      els.canvas.releasePointerCapture = () => {};
    });
    const touch = (steps) => page.evaluate((list) => {
      const rect = els.canvas.getBoundingClientRect();
      for (const [type, id, dx] of list) {
        els.canvas.dispatchEvent(new PointerEvent(type, {
          pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.4,
          bubbles: true, cancelable: true, pointerType: "touch",
        }));
      }
    }, steps);
    await touch([["pointerdown", 6901, -150], ["pointerdown", 6902, 150]]);
    for (const spread of [100, 50, 20, 6, 2]) {
      await touch([["pointermove", 6901, -spread], ["pointermove", 6902, spread]]);
      await waitForFrames(page, 1);
    }
    await touch([["pointerup", 6902, 2], ["pointerup", 6901, -2]]);
    const low = await page.evaluate(() => state.viewport.scale);
    expect(low, "the pinch zoomed well out").toBeLessThan(start / 2);
    const flat = await flatFloor(page);
    expect(Math.abs(low - flat) / flat, `stops at the flat floor (${low} vs ${flat})`).toBeLessThan(0.03);
    await waitForPanSettled(page);
    await expectWholeScreenScanned(page);
  });

  test("a tilted map zooms out with the wheel as far as a flat one", async ({ page }) => {
    test.skip(test.info().project.name === "mobile", "the wheel is a desktop input; a phone pinches");
    // A map drawn right out is slow to paint in software-rendered test browsers, as for the flat wheel-out tests.
    test.setTimeout(240000);
    const box = await tiltedPanned(page);
    const start = await page.evaluate(() => state.viewport.scale);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
    // Zoom out until the map stops getting smaller.
    let previous = Infinity;
    for (let i = 0; i < 80; i += 1) {
      await page.mouse.wheel(0, 300);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const now = await page.evaluate(() => state.viewport.scale);
      if (i > 12 && Math.abs(now - previous) < 1e-6) break;
      previous = now;
    }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    const low = await page.evaluate(() => state.viewport.scale);
    expect(low, "the wheel zoomed well out").toBeLessThan(start / 2);
    const flat = await flatFloor(page);
    expect(Math.abs(low - flat) / flat, `stops at the flat floor (${low} vs ${flat})`).toBeLessThan(0.03);
    await waitForPanSettled(page, null);
    await expectWholeScreenScanned(page);
  });

  test("zoomed right out on a tilted map, a pin on the farthest drawn ground resolves once the pan settles", async ({ page }) => {
    test.setTimeout(240000);
    const box = await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 72;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
    });
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    await dragMap(page, box, 0, 60);
    await waitForPanSettled(page);
    // Right out to the zoom-out floor, set directly so it is the same on both projects (a phone has no wheel).
    await page.evaluate(() => {
      for (let i = 0; i < 2; i += 1) {
        const at = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const world = screenToWorld(at.x, at.y);
        const scale = freePanScaleFloor(state.viewport.scale);
        const to = viewportTranslationFor(world, at, scale);
        Object.assign(state.viewport, { scale, tx: to.tx, ty: to.ty });
        _tiltProjectionCache = undefined;
      }
      requestDraw();
    });
    await waitForFrames(page, 2);
    // A tree on the farthest drawn ground, in the middle of the screen.
    const planted = await page.evaluate(() => {
      const top = panReachTopRow();
      const at = screenToWorld(state.canvasLogicalWidth / 2, top + 6);
      const ll = unprojectPoint(at);
      const tree = { id: "e2e-horizon-oak", commonName: "Oak", latitude: ll.latitude, longitude: ll.longitude, point: at };
      state.trees.push(tree);
      // The scan's lookup is keyed by what it covers, not by the tree list: a data refresh drops it.
      state.cowLastUpdatedAt = `e2e-${Date.now()}`;
      beginFreePan();
      schedulePanSettle();
      return { top, ll };
    });
    await expect.poll(() => page.evaluate(() => (
      state.freePan && !markerGroupingPaused() && mapPinFadeOpacity() === 1 && state.panReach != null
    ))).toBe(true);
    const result = await page.evaluate(() => {
      const reach = state.panReach;
      const tree = state.trees.find((t) => t.id === "e2e-horizon-oak");
      const away = distanceMetres(reach.latitude, reach.longitude, tree.latitude, tree.longitude);
      return {
        metres: reach.metres, away,
        scanned: panReachScanMetres().metres,
        resolved: scanOverviewItemsAround(reach.latitude, reach.longitude, reach.metres).entries.some((e) => e.item === tree),
      };
    });
    expect(planted.top, "the horizon is on screen").toBeGreaterThan(0);
    expect(result.scanned, "zoomed right out, the farthest drawn ground is well past the flat view's 12km").toBeGreaterThan(12000 * 1.5);
    expect(result.metres, "the scan reaches the farthest drawn ground, with no 12km cap").toBeGreaterThanOrEqual(result.scanned - 15);
    expect(result.away, "the farthest drawn ground is inside the scan").toBeLessThanOrEqual(result.metres);
    expect(result.resolved, "the scan resolves a pin near the horizon").toBe(true);
  });
});

// Reduced motion: movement stays instant (the held 3D pivot lets go and the horizon steps in one frame), while
// the one thing that is a pure opacity change, the labels behind the user, gets a short linear fade instead of
// popping. Nothing in that fade moves: behindTiltAlpha only scales the opacity of a label's own position.
test.describe("Free pan under reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  async function tiltedPanned(page) {
    const box = await openNearby(page, { headingUp: true });
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      alignHeadingUpNavigationViewport({ force: true });
      requestDraw();
    });
    await waitForFrames(page, 3);
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    expect(await page.evaluate(() => prefersReducedMotion())).toBe(true);
    return box;
  }

  // Opacity of a label behind the user, read once per 16ms of a clock the page advances itself.
  const sampleBehind = (page, act, frames) => page.evaluate(([actSource, frames]) => new Promise((resolve) => {
    const user = state.userLocation.point;
    const rotation = navigationMapRotationDegrees() * Math.PI / 180;
    const point = { x: user.x + Math.sin(rotation) * 0.002, y: user.y + Math.cos(rotation) * 0.002 };
    const realNow = performance.now.bind(performance);
    // A clock that only moves 16ms per sampled frame, whatever the real frame rate is.
    let clock = realNow();
    performance.now = () => clock;
    const alphas = [];
    let n = 0;
    const tick = () => {
      clock += 16;
      alphas.push(behindTiltAlpha(point));
      if (++n < frames) requestAnimationFrame(tick); else { performance.now = realNow; resolve(alphas); }
    };
    // eslint-disable-next-line no-new-func
    new Function(actSource)();
    requestAnimationFrame(tick);
  }), [act, frames]);

  const framesToSettle = (series, target) => series.findIndex((v) => Math.abs(v - target) < 0.005) + 1;

  test("the labels behind the user fade in over about 150ms, in opacity only, when a pan begins", async ({ page }) => {
    await tiltedPanned(page);
    expect(await page.evaluate(() => tiltHidesWhatIsBehind()), "behind the user is culled before the pan").toBe(true);
    const alphas = await sampleBehind(page, "beginFreePan();", 30);
    expect(alphas.filter((v) => v > 0.05 && v < 0.95).length, `it passes through intermediate opacities ${JSON.stringify(alphas.map((v) => +v.toFixed(2)))}`).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < alphas.length; i += 1) expect(alphas[i], `frame ${i} never turns back`).toBeGreaterThanOrEqual(alphas[i - 1] - 1e-9);
    const settled = framesToSettle(alphas, 1);
    expect(settled * 16, "it takes about 150ms, not one frame and not the full 250ms").toBeGreaterThan(100);
    expect(settled * 16, "it takes about 150ms, not one frame and not the full 250ms").toBeLessThan(210);
    expect(alphas[alphas.length - 1], "it ends fully shown").toBe(1);
  });

  test("the labels behind the user fade out over about 150ms when the recentre lands", async ({ page }) => {
    await tiltedPanned(page);
    await page.evaluate(() => beginFreePan());
    await waitForFrames(page, 20);
    expect(await page.evaluate(() => tiltBehindCullStrength()), "shown while panning").toBe(0);
    const alphas = await sampleBehind(page, "recentreMap();", 30);
    expect(alphas.filter((v) => v > 0.05 && v < 0.95).length, `it passes through intermediate opacities ${JSON.stringify(alphas.map((v) => +v.toFixed(2)))}`).toBeGreaterThanOrEqual(4);
    const settled = framesToSettle(alphas, 0);
    expect(settled * 16).toBeGreaterThan(100);
    expect(settled * 16).toBeLessThan(210);
    expect(alphas[alphas.length - 1], "it ends hidden again").toBe(0);
  });

  test("the held vanishing point lets go in one frame, so the horizon steps once and does not slide", async ({ page }) => {
    const box = await tiltedPanned(page);
    await dragMap(page, box, 0, 160);
    await waitForFrames(page, 3);
    const series = await page.evaluate(() => new Promise((resolve) => {
      const realNow = performance.now.bind(performance);
      let skew = 0;
      performance.now = () => realNow() + skew;
      // Sampled before the pan ends, so the step the release makes is part of the series.
      _tiltProjectionCache = undefined;
      const horizons = [tiltHorizonCanvasY()];
      endFreePan({ durationMs: 400 });
      _tiltProjectionCache = undefined;
      horizons.push(tiltHorizonCanvasY());
      let frames = 0;
      const tick = () => {
        skew += 16;
        requestDraw();
        _tiltProjectionCache = undefined;
        horizons.push(tiltHorizonCanvasY());
        if (++frames < 20) requestAnimationFrame(tick); else { performance.now = realNow; resolve(horizons); }
      };
      requestAnimationFrame(tick);
    }));
    // The horizon steps once, on the frame the pan ends, then stays: every frame after that is where it landed.
    const landed = series[1];
    for (let i = 2; i < series.length; i += 1) expect(Math.abs(series[i] - landed), `the horizon at frame ${i} is already where it stays ${JSON.stringify(series.map(Math.round))}`).toBeLessThan(0.5);
    expect(Math.abs(landed - series[0]), `the pan ending moves the horizon ${JSON.stringify(series.map(Math.round))}`).toBeGreaterThan(10);
    expect(await page.evaluate(() => state.freePanPivotRelease), "no release ease is left running").toBeNull();
  });
});

// Issue #792: a zoom that starts on a map free-panned right out to its zoom-out floor must begin from where the
// camera is, with no frame that jumps in. Flat and tilted, wheel and two-finger pinch, with the pan's settle timer
// still pending (the gesture lands inside the settle window).
test.describe("Free pan zoom starts from the camera, far out", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  const MAX_FRAME_RATIO = 1.5;

  async function farOut(page, { tilted }) {
    const box = await openNearby(page, { headingUp: tilted });
    if (tilted) {
      await page.evaluate(() => {
        // A live compass keeps ticking: a map drawn right out paints slowly in software-rendered test browsers,
        // and a heading left to go stale mid-gesture would turn the map north-up under the fingers.
        setInterval(() => { state.compassLastEventAt = performance.now(); }, 500);
        state.map3dEnabled = true;
        state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
        alignHeadingUpNavigationViewport({ force: true });
        requestDraw();
      });
      await waitForFrames(page, 3);
      expect(await page.evaluate(() => tiltActive())).toBe(true);
    }
    await dragMap(page, box, -60, 30);
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(true);
    // Right out to the floor, set directly so the set-up does not depend on a glide's length, and the gesture
    // below begins while the pan's settle is still pending.
    const floor = await page.evaluate(() => {
      for (let i = 0; i < 2; i += 1) {
        const at = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
        const world = screenToWorld(at.x, at.y);
        const scale = freePanScaleFloor(state.viewport.scale);
        const to = viewportTranslationFor(world, at, scale);
        Object.assign(state.viewport, { scale, tx: to.tx, ty: to.ty });
        _tiltProjectionCache = undefined;
      }
      schedulePanSettle();
      requestDraw();
      return state.viewport.scale;
    });
    await waitForFrames(page, 2);
    expect(await page.evaluate(() => state.viewport.scale), "the camera is at the floor").toBeCloseTo(floor, 8);
    return box;
  }

  // The client position of a point a share of the way down the canvas, and what is on the ground under it.
  const clientAt = (page, yShare) => page.evaluate((share) => {
    const rect = (els.mapStage || els.canvas).getBoundingClientRect();
    const dpr = pixelRatio();
    return { x: rect.left + state.canvasLogicalWidth / 2 / dpr, y: rect.top + state.canvasLogicalHeight * share / dpr };
  }, yShare);

  // Records, once per frame, the camera's scale, how far apart two ground points beside the gesture's anchor are
  // drawn, and how far the ground that was under the fingers or cursor has drifted from it. The anchor sits ahead
  // of the held 3D pivot: a probe beside or behind the pivot is drawn ballooned on a tilted map, so a small zoom
  // there is a big, correct move.
  const startRecording = (page, yShare) => page.evaluate((share) => {
    window.__frames = [];
    const at = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight * share };
    const centre = screenToWorld(at.x, at.y);
    const other = { x: centre.x + 0.0004, y: centre.y };
    const tick = () => {
      const a = worldToScreen(centre);
      const b = worldToScreen(other);
      window.__frames.push({ scale: state.viewport.scale, drawn: Math.hypot(a.x - b.x, a.y - b.y), drift: Math.hypot(a.x - at.x, a.y - at.y) });
      window.__recording = requestAnimationFrame(tick);
    };
    window.__recording = requestAnimationFrame(tick);
  }, yShare);
  const stopRecording = (page) => page.evaluate(() => { cancelAnimationFrame(window.__recording); return window.__frames; });

  function expectContinuous(frames, label) {
    expect(frames.length, `${label}: frames were sampled`).toBeGreaterThan(10);
    for (let i = 1; i < frames.length; i += 1) {
      for (const key of ["scale", "drawn"]) {
        const ratio = frames[i][key] / frames[i - 1][key];
        expect(Math.max(ratio, 1 / ratio), `${label}: ${key} jumped ${frames[i - 1][key]} -> ${frames[i][key]} at frame ${i}`).toBeLessThan(MAX_FRAME_RATIO);
      }
    }
    expect(frames[frames.length - 1].scale, `${label}: the zoom did go in`).toBeGreaterThan(frames[0].scale);
    for (let i = 0; i < frames.length; i += 1) {
      expect(frames[i].drift, `${label}: the ground under the gesture slid ${frames[i].drift}px away from it at frame ${i}`).toBeLessThan(3);
    }
  }

  for (const tilted of [false, true]) {
    const mode = tilted ? "tilted" : "flat";

    test(`a wheel zoom in from the zoom-out floor on a ${mode} map starts without a jump`, async ({ page }) => {
      await farOut(page, { tilted });
      const cursor = await clientAt(page, 0.25);
      await page.mouse.move(cursor.x, cursor.y);
      await startRecording(page, 0.25);
      for (let i = 0; i < 4; i += 1) { await page.mouse.wheel(0, -120); await waitForFrames(page, 2); }
      await waitForFrames(page, 20);
      expectContinuous(await stopRecording(page), `wheel, ${mode}`);
    });

    test(`a two-finger pinch out from the zoom-out floor on a ${mode} map starts without a jump`, async ({ page }) => {
      await farOut(page, { tilted });
      const mid = await clientAt(page, 0.5);
      await page.evaluate(() => {
        els.canvas.setPointerCapture = () => {};
        els.canvas.releasePointerCapture = () => {};
      });
      const send = (list) => page.evaluate(([steps, at]) => {
        for (const [type, id, dx] of steps) {
          els.canvas.dispatchEvent(new PointerEvent(type, {
            pointerId: id, clientX: at.x + dx, clientY: at.y,
            bubbles: true, cancelable: true, pointerType: "touch",
          }));
        }
      }, [list, mid]);
      await startRecording(page, 0.5);
      await send([["pointerdown", 6701, -50], ["pointerdown", 6702, 50]]);
      for (let spread = 55; spread <= 110; spread += 5) {
        await send([["pointermove", 6701, -spread], ["pointermove", 6702, spread]]);
        await waitForFrames(page, 1);
      }
      await send([["pointerup", 6702, 110], ["pointerup", 6701, -110]]);
      await waitForFrames(page, 10);
      expectContinuous(await stopRecording(page), `pinch, ${mode}`);
    });
  }
});

// A selected place (the location screen) with anchored navigation: a drag pans the map freely, exactly
// as on Nearby. It stays where it was left, the recentre button is the way back, the wheel and pinch
// zoom about the cursor, and choosing another place ends it. js/nav.js (freePanEligible).
test.describe("Free pan on a selected place", () => {
  async function openSelectedPlace(page, { heading = true } = {}) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`, { suppressAdventure: true });
    await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    // The walking graph is ready, so a route to the place is drawn.
    await page.waitForFunction(() => state.routingGraphReady);
    if (heading) await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport({ force: true });
    });
    // The headless browser has no compass, and the app drops a heading nothing has refreshed for COMPASS_STALE_MS
    // (slow runs get there): refresh it the way a live sensor would, and put it back should the app drop it anyway.
    if (heading) await page.evaluate(() => {
      window.__compassKeepAlive = setInterval(() => {
        state.compassLastEventAt = performance.now();
        if (Number.isFinite(state.compassHeading)) return;
        state.compassHeading = 90;
        state.compassHeadingTarget = 90;
      }, 100);
    });
    await waitForFrames(page, 30);
    await waitForUiToSettle(page);
    // The framing a recentre lands on: a forced fit with nothing animating (the first fit above is the compass turning on).
    await page.evaluate(() => alignHeadingUpNavigationViewport({ force: true, animate: false }));
    await waitForFrames(page, 10);
    await page.evaluate(() => {
      for (const id of ["adventureBanner", "compassCalibrationBanner", "locationInviteBanner", "consentBanner"]) {
        const el = document.getElementById(id);
        if (el && !el.hidden) el.hidden = true;
      }
    });
    expect(await page.evaluate(() => selectedNavigationHeadingUpActive()), "anchored selected navigation is on").toBe(heading);
    return page.locator("#mapCanvas").boundingBox();
  }
  const placeOnScreen = (page) => page.evaluate(() => {
    const p = worldToScreen(selectedCompassTarget().point);
    return { x: p.x, y: p.y };
  });
  const recentre = (page) => page.getByRole("button", { name: "Back to route" });
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  test("dragging the map leaves it where it was released, shows Recentre map and keeps the place selected", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await waitForFrames(page, 30);
    const home = await placeOnScreen(page);
    await expect(recentre(page)).toBeHidden();

    await dragMap(page, box, -140, -90);
    const released = await placeOnScreen(page);
    await waitForFrames(page, 25);
    expect(apart(await placeOnScreen(page), released), "the map did not ease back").toBeLessThan(2);
    expect(apart(released, home), "the map stayed where the drag left it").toBeGreaterThan(80);
    await expect(recentre(page)).toBeVisible();
    expect(await page.evaluate(() => ({ free: state.freePan, type: state.selected?.type }))).toEqual({ free: true, type: "tree" });
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
  });

  test("the control is a labelled Back to route button, clear of the other floating controls, and Nearby keeps the icon", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await dragMap(page, box, -140, -90);
    const button = recentre(page);
    await expect(button).toBeVisible();
    await expect(button).toHaveText("Back to route");
    await expect(button).toHaveAttribute("title", "Back to route");
    await expect(page.getByRole("button", { name: "Recentre map" })).toHaveCount(0);
    const mine = await button.boundingBox();
    expect(mine.height).toBeGreaterThanOrEqual(44);
    for (const selector of ["#nearbyAnchorBar", "#inspector", ".inspector-actions", "#compassArrow", "#inspectorTitle"]) {
      const other = page.locator(selector).first();
      if (!(await other.count()) || !(await other.isVisible())) continue;
      const theirs = await other.boundingBox();
      if (!theirs) continue;
      const apart = mine.x + mine.width <= theirs.x || mine.x >= theirs.x + theirs.width
        || mine.y + mine.height <= theirs.y || mine.y >= theirs.y + theirs.height;
      expect(apart, `the button does not overlap ${selector}`).toBe(true);
    }
    // Back on Nearby, a pan offers the round Recentre map icon again, with no text.
    await page.evaluate(() => goToInitialView());
    await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
    await waitForUiToSettle(page);
    await dragMap(page, box, -120, 40);
    const icon = page.getByRole("button", { name: "Recentre map" });
    await expect(icon).toBeVisible();
    await expect(page.locator("#recentreMapButton .recentre-map-label")).toBeHidden();
    await expect(page.getByRole("button", { name: "Back to route" })).toHaveCount(0);
  });

  test("the walking ring is left alone by a pan on a selected place and by Back to Nearby after it", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = await openSelectedPlace(page);
    const ringOpacities = [];
    await page.evaluate(() => {
      window.__ring = [];
      const sample = () => { window.__ring.push(walkingRingOpacity()); window.__ringFrame = requestAnimationFrame(sample); };
      sample();
    });
    await dragMap(page, box, -140, -90);
    await expect(recentre(page)).toBeVisible();
    await page.evaluate(() => goToInitialView());
    await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
    await waitForFrames(page, 30);
    ringOpacities.push(...await page.evaluate(() => { cancelAnimationFrame(window.__ringFrame); return window.__ring; }));
    expect(Math.min(...ringOpacities), "the ring never faded").toBe(1);
  });

  test("a pan survives losing the compass heading: the map stays, Back to route stays and then frames the place", async ({ page, context }) => {
    const box = await openSelectedPlace(page);
    await dragMap(page, box, -140, -90);
    await expect(recentre(page)).toBeVisible();
    // The app drops a heading nothing has refreshed (recoverStalledCompass, a worse source, a recalibration).
    await page.evaluate(() => {
      clearInterval(window.__compassKeepAlive);
      state.compassHeading = null;
      state.compassHeadingTarget = null;
      state.nearbyListHeading = null;
      state.renderedNavigationHeading = null;
      state.headingUpEntryAnim = null;
      requestDraw();
    });
    await waitForFrames(page, 10);
    // The map turns north-up as it does on Nearby; from there a fix must not move it.
    const panned = await placeOnScreen(page);
    const fixBefore = await page.evaluate(() => state.userLocation.point.y);
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0004 });
    await expect.poll(() => page.evaluate(() => state.userLocation.point.y)).not.toBe(fixBefore);
    await waitForFrames(page, 40);
    expect(await page.evaluate(() => ({ free: state.freePan, heading: state.compassHeading }))).toEqual({ free: true, heading: null });
    await expect(recentre(page)).toBeVisible();
    expect(apart(await placeOnScreen(page), panned), "the map stayed where it was left").toBeLessThan(2);

    await recentre(page).click();
    await expect(recentre(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.freePan)).toBe(true);
    expect(await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const p = worldToScreen(selectedCompassTarget().point);
      const u = worldToScreen(state.userLocation.point);
      const inside = (q) => q.x >= rect.x && q.x <= rect.x + rect.width && q.y >= rect.y && q.y <= rect.y + rect.height;
      return inside(p) && inside(u);
    }), "the place and the user are framed again").toBe(true);
  });

  test("a GPS fix, a compass tick or a routing refit does not pull a panned map back", async ({ page, context }) => {
    const box = await openSelectedPlace(page);
    // Far enough that the place and its route run off the edge, where a refit would otherwise act.
    await dragMap(page, box, -Math.round(box.width * 0.45), -Math.round(box.height * 0.5));
    expect(await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const margin = headingUpFitMarginPx(rect);
      return selectedNavigationTargetPoints().some((point) => {
        const p = worldToScreen(point);
        return p.x < rect.x + margin || p.x > rect.x + rect.width - margin || p.y < rect.y + margin || p.y > rect.y + rect.height - margin;
      });
    }), "the route is pushed past the edge of the map").toBe(true);
    await waitForFrames(page, 5);
    const released = await page.evaluate(() => ({ ...state.viewport }));

    const fixBefore = await page.evaluate(() => state.userLocation.point.y);
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0004 });
    await expect.poll(() => page.evaluate(() => state.userLocation.point.y)).not.toBe(fixBefore);
    await page.evaluate(() => {
      state.compassHeading += 30;
      state.compassHeadingTarget += 30;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport();
      // The walking graph finishing its build refits the route when it runs off the edge of the screen.
      refitSelectionAfterRoutingGraphReady();
      requestDraw();
    });
    await waitForFrames(page, 40);

    const after = await page.evaluate(() => ({ ...state.viewport, free: state.freePan }));
    expect(after.free).toBe(true);
    expect(Math.abs(after.scale / released.scale - 1)).toBeLessThan(0.001);
    expect(Math.abs(after.tx - released.tx)).toBeLessThan(2);
    expect(Math.abs(after.ty - released.ty)).toBeLessThan(2);
    await expect(recentre(page)).toBeVisible();
  });

  test("Recentre map eases back to the selected place's framing and hides", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await waitForFrames(page, 30);
    const home = await placeOnScreen(page);
    await dragMap(page, box, 150, 100);
    await expect(recentre(page)).toBeVisible();
    const panned = await placeOnScreen(page);
    const size = await recentre(page).boundingBox();
    const panel = await page.locator("#inspector").boundingBox();
    const clear = !panel
      || size.y + size.height <= panel.y || size.y >= panel.y + panel.height
      || size.x + size.width <= panel.x || size.x >= panel.x + panel.width;
    expect(clear, "the button does not sit under the inspector").toBe(true);

    await recentre(page).click();
    await expect(recentre(page)).toBeHidden();
    await expect.poll(async () => apart(await placeOnScreen(page), panned)).toBeGreaterThan(80);
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null)).toBe(true);
    // It landed on the selected-navigation framing: fitting afresh from here moves nothing.
    const landed = await placeOnScreen(page);
    await page.evaluate(() => alignHeadingUpNavigationViewport({ force: true, animate: false }));
    expect(apart(await placeOnScreen(page), landed), "the landing is the framing the fit solves").toBeLessThan(4);
    expect(apart(landed, home), "back near where the place was framed").toBeLessThan(120);
    expect(await page.evaluate(() => ({ free: state.freePan, type: state.selected?.type }))).toEqual({ free: false, type: "tree" });
  });

  test("once panned, the wheel zooms the map about the cursor instead of refitting", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await dragMap(page, box, -Math.round(box.width * 0.15), 30);
    await waitForFrames(page, 5);
    const before = await page.evaluate(() => state.viewport.scale);
    const cursor = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.3 };
    const world = await page.evaluate((c) => {
      const p = canvasPoint({ clientX: c.x, clientY: c.y });
      return screenToWorld(p.x, p.y);
    }, cursor);
    await page.mouse.move(cursor.x, cursor.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate((s) => state.viewport.scale > s * 1.1, before)).toBe(true);
    // The glide pins the ground under the cursor on every frame, so no waiting for it to finish is needed.
    const dpr = await page.evaluate(() => pixelRatio());
    const at = await page.evaluate((w) => worldToScreen(w), world);
    const want = await page.evaluate((c) => canvasPoint({ clientX: c.x, clientY: c.y }), cursor);
    expect(apart(at, want) / dpr, "the ground under the cursor stays under it").toBeLessThan(4);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    await expect(recentre(page)).toBeVisible();
  });

  test("choosing a different place ends free pan", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await dragMap(page, box, -140, -90);
    await expect(recentre(page)).toBeVisible();
    await page.evaluate((current) => {
      const other = state.trees.find((tree) => treeHashKey(tree) !== current);
      location.hash = `#tree=${treeHashKey(other)}`;
    }, FIXTURE_TREE.hashKey);
    await expect.poll(() => page.evaluate((current) => treeHashKey(state.selected.item) !== current, FIXTURE_TREE.hashKey)).toBe(true);
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(false);
    await expect(recentre(page)).toBeHidden();
  });
  const framesPlaceAndUser = (page) => page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    const inside = (q) => q.x >= rect.x && q.x <= rect.x + rect.width && q.y >= rect.y && q.y <= rect.y + rect.height;
    return inside(worldToScreen(selectedCompassTarget().point)) && inside(worldToScreen(state.userLocation.point));
  });

  test("with no compass heading a drag on a selected place still pans freely, offers Back to route and recentres", async ({ page }) => {
    const box = await openSelectedPlace(page, { heading: false });
    expect(await page.evaluate(() => Number.isFinite(state.compassHeading))).toBe(false);
    await expect(recentre(page)).toBeHidden();
    await dragMap(page, box, -140, -90);
    await expect(recentre(page)).toBeVisible();
    const released = await placeOnScreen(page);
    await waitForFrames(page, 25);
    expect(apart(await placeOnScreen(page), released), "the map stayed where it was left").toBeLessThan(2);
    expect(await page.evaluate(() => ({ free: state.freePan, type: state.selected?.type }))).toEqual({ free: true, type: "tree" });
    await recentre(page).click();
    await expect(recentre(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.freePan)).toBe(true);
    expect(await framesPlaceAndUser(page), "the place and the user are framed again").toBe(true);
  });

  test("with no compass heading the wheel zooms a panned selected place about the cursor", async ({ page }) => {
    const box = await openSelectedPlace(page, { heading: false });
    const cursor = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.3 };
    await page.mouse.move(cursor.x, cursor.y);
    await dragMap(page, box, -Math.round(box.width * 0.15), 30);
    await waitForFrames(page, 5);
    const before = await page.evaluate(() => state.viewport.scale);
    const world = await page.evaluate((c) => { const p = canvasPoint({ clientX: c.x, clientY: c.y }); return screenToWorld(p.x, p.y); }, cursor);
    await page.mouse.move(cursor.x, cursor.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate((s) => state.viewport.scale > s * 1.1, before)).toBe(true);
    // The glide pins the ground under the cursor on every frame, so no waiting for it to finish is needed.
    const dpr = await page.evaluate(() => pixelRatio());
    const at = await page.evaluate((w) => worldToScreen(w), world);
    const want = await page.evaluate((c) => canvasPoint({ clientX: c.x, clientY: c.y }), cursor);
    expect(apart(at, want) / dpr, "the ground under the cursor stays under it").toBeLessThan(4);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
  });

  test("far from the forest there is no route, so the way back is the plain Recentre map icon", async ({ page }) => {
    const box = await openSelectedPlace(page);
    // Walk the real fix off the map (Trafalgar Square): a place is then only focused, with no route to return to.
    await page.evaluate(() => {
      const previous = state.userLocation.point;
      applyLocationFix({ coords: { latitude: 51.508, longitude: -0.1281, accuracy: 10 } }, { preserveSelection: true });
      updateFarFromForest(51.508, -0.1281, previous);
    });
    await expect.poll(() => page.evaluate(() => state.farFromForest && !state.userInMapArea)).toBe(true);
    await waitForUiToSettle(page);
    await dragMap(page, box, -140, -90);
    const icon = page.getByRole("button", { name: "Recentre map" });
    await expect(icon).toBeVisible();
    await expect(icon).toHaveAttribute("title", "Recentre map");
    await expect(page.getByRole("button", { name: "Back to route" })).toHaveCount(0);
    await expect(page.locator("#recentreMapButton .recentre-map-label")).toBeHidden();
  });

  test("a pan on a place picked just after a recentre leaves the ring and the pins to return", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const box = await openNearby(page, { headingUp: true });
    await dragMap(page, box, -Math.round(box.width * 0.3), 30);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    await page.evaluate(() => { window.__keep = setInterval(() => { state.compassLastEventAt = performance.now(); }, 100); });
    // Recentre, and within its landing (the ring and pins return only once the camera has landed) pick a place and drag it.
    await page.evaluate((key) => {
      els.recentreMapButton.click();
      location.hash = `#tree=${key}`;
    }, FIXTURE_TREE.hashKey);
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).toBe("tree");
    await dragMap(page, box, -140, -90);
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(true);
    // The pan began while the recentre's return was still pending: it settles that at once (the ring's fade back in
    // starts now and takes its short fade to finish, so it is read as arriving, not as already complete).
    expect(await page.evaluate(() => _markerPauseSources.has("pan")), "the pan's pin pause is already settled").toBe(false);
    await expect.poll(() => page.evaluate(() => walkingRingOpacity()), { message: "the ring fades back in" }).toBe(1);
    await page.evaluate(() => goToInitialView());
    await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
    await expect.poll(() => page.evaluate(() => walkingRingOpacity() === 1 && !markerGroupingPaused() && !_markerPauseSources.has("pan")), { message: "the ring and the pins are back on Nearby" }).toBe(true);
  });

  test("Back to route works from the keyboard and hands focus to the map", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await dragMap(page, box, -140, -90);
    await recentre(page).focus();
    await expect(recentre(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(recentre(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.id)).toBe("mapCanvas");
  });

  test.describe("on a 320px phone with large text", () => {
    test.use({ viewport: { width: 320, height: 640 } });
    test("the Back to route pill stays whole, on screen and clear of the other controls", async ({ page }) => {
      const box = await openSelectedPlace(page);
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await waitForFrames(page, 5);
      await dragMap(page, { x: box.x, y: box.y, width: Math.min(box.width, 320), height: Math.min(box.height, 300) }, -60, -40);
      const button = recentre(page);
      await expect(button).toBeVisible();
      await expect(button).toHaveText("Back to route");
      const mine = await button.boundingBox();
      const viewport = page.viewportSize();
      expect(mine.x).toBeGreaterThanOrEqual(0);
      expect(mine.y).toBeGreaterThanOrEqual(0);
      expect(mine.x + mine.width).toBeLessThanOrEqual(viewport.width);
      expect(mine.y + mine.height).toBeLessThanOrEqual(viewport.height);
      expect(mine.height).toBeGreaterThanOrEqual(44);
      expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), "the label is not clipped").toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no horizontal page scroll").toBe(true);
      const compared = [];
      for (const selector of ["#nearbyAnchorBar", "#inspector", ".inspector-actions", "#compassArrow", "#inspectorTitle", "#adventureBanner", "#consentBanner", "#locationInviteBanner", "#compassCalibrationBanner"]) {
        const other = page.locator(selector).first();
        if (!(await other.count()) || !(await other.isVisible())) continue;
        const theirs = await other.boundingBox();
        if (!theirs) continue;
        compared.push(selector);
        const clear = mine.x + mine.width <= theirs.x || mine.x >= theirs.x + theirs.width
          || mine.y + mine.height <= theirs.y || mine.y >= theirs.y + theirs.height;
        expect(clear, `the pill does not overlap ${selector}`).toBe(true);
      }
      expect(compared, "the sheet and its action bar were really compared").toEqual(expect.arrayContaining(["#inspector", ".inspector-actions"]));
    });
  });
  // Every map gesture takes a selected place's camera without a drag first, and zooming it never refits it back.
  test("a wheel on a selected place with no drag first zooms about the cursor, shows the control and stays through a GPS fix", async ({ page, context }) => {
    const box = await openSelectedPlace(page);
    await expect(recentre(page)).toBeHidden();
    const before = await page.evaluate(() => state.viewport.scale);
    const cursor = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.3 };
    const world = await page.evaluate((c) => { const p = canvasPoint({ clientX: c.x, clientY: c.y }); return screenToWorld(p.x, p.y); }, cursor);
    const pinned = async () => {
      const dpr = await page.evaluate(() => pixelRatio());
      const want = await page.evaluate((c) => canvasPoint({ clientX: c.x, clientY: c.y }), cursor);
      return apart(await page.evaluate((w) => worldToScreen(w), world), want) / dpr;
    };
    await page.mouse.move(cursor.x, cursor.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate((sc) => state.viewport.scale > sc * 1.1, before)).toBe(true);
    // The glide may still be running (frames are slow on a loaded machine): it pins the ground under the cursor every frame.
    expect(await pinned(), "the ground under the cursor stays under it").toBeLessThan(4);
    await expect(recentre(page)).toBeVisible();
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    const zoomed = await page.evaluate(() => ({ scale: state.viewport.scale, target: state.zoomChase ? state.zoomChase.target : state.viewport.scale }));
    const fixBefore = await page.evaluate(() => state.userLocation.point.y);
    // A few metres: a real fix, small enough that the user marker moving does not itself shift the held-heading map.
    await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.00003 });
    await expect.poll(() => page.evaluate(() => state.userLocation.point.y)).not.toBe(fixBefore);
    await waitForFrames(page, 40);
    // Not refitted or re-panned: the glide carried on to where the wheel sent it, with the cursor's ground still pinned.
    const after = await page.evaluate(() => ({ scale: state.viewport.scale, free: state.freePan }));
    expect(after.free).toBe(true);
    expect(Math.abs(after.scale / zoomed.target - 1), "the zoom reached where the wheel sent it").toBeLessThan(0.002);
    expect(await pinned(), "the ground under the cursor is still under it").toBeLessThan(4);

    // Recentre after a zoom returns to the selection framing.
    await recentre(page).click();
    await expect(recentre(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.freePan)).toBe(true);
    expect(await framesPlaceAndUser(page), "the place and the user are framed again").toBe(true);
    expect(await page.evaluate(() => state.viewport.scale)).toBeLessThan(zoomed.target);
  });

  test("a two-finger pinch on a selected place with no drag first zooms about the midpoint and shows the control", async ({ page }) => {
    await openSelectedPlace(page);
    await expect(recentre(page)).toBeHidden();
    const touch = (steps) => page.evaluate((list) => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      for (const [type, id, dx, dy] of list) {
        canvas.dispatchEvent(new PointerEvent(type, {
          pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3 + dy,
          bubbles: true, cancelable: true, pointerType: "touch",
        }));
      }
    }, steps);
    const mid = (dx, dy) => page.evaluate(([x, y]) => {
      const rect = els.canvas.getBoundingClientRect();
      return { x: rect.left + rect.width / 2 + x, y: rect.top + rect.height * 0.3 + y };
    }, [dx, dy]);
    const before = await page.evaluate(() => state.viewport.scale);
    const centre = await mid(0, 0);
    const world = await page.evaluate((c) => { const p = canvasPoint({ clientX: c.x, clientY: c.y }); return screenToWorld(p.x, p.y); }, centre);
    await touch([["pointerdown", 6101, -30, 0], ["pointerdown", 6102, 30, 0]]);
    await touch([["pointermove", 6102, 60, 0], ["pointermove", 6101, -60, 0], ["pointermove", 6102, 90, 0], ["pointermove", 6101, -90, 0]]);
    await waitForFrames(page, 3);
    expect(await page.evaluate((sc) => ({ big: state.viewport.scale > sc * 1.5, free: state.freePan }), before)).toEqual({ big: true, free: true });
    const dpr = await page.evaluate(() => pixelRatio());
    const want = await page.evaluate((c) => canvasPoint({ clientX: c.x, clientY: c.y }), centre);
    expect(apart(await page.evaluate((w) => worldToScreen(w), world), want) / dpr, "the ground under the midpoint stays under it").toBeLessThan(6);
    await touch([["pointerup", 6102, 90, 0], ["pointerup", 6101, -90, 0]]);
    await expect(recentre(page)).toBeVisible();
    expect(await page.evaluate(() => state.selected?.type)).toBe("tree");
    await recentre(page).click();
    await expect(recentre(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.freePan)).toBe(true);
    expect(await framesPlaceAndUser(page), "the place and the user are framed again").toBe(true);
  });
  // Raw pointers and Safari gestures on the canvas.
  const touchAt = (page, steps) => page.evaluate((list) => {
    const canvas = els.canvas;
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const rect = canvas.getBoundingClientRect();
    for (const [type, id, dx, dy] of list) {
      canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3 + dy,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
    }
  }, steps);
  const gestureAt = (page, type, scale) => page.evaluate(([kind, sc]) => {
    const rect = els.canvas.getBoundingClientRect();
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.assign(event, { scale: sc, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.3 });
    els.canvas.dispatchEvent(event);
  }, [type, scale]);

  test("ctrl+wheel (a trackpad pinch) on a selected place zooms about the cursor and takes the camera", async ({ page }) => {
    const box = await openSelectedPlace(page);
    const before = await page.evaluate(() => state.viewport.scale);
    const cursor = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.3 };
    const world = await page.evaluate((c) => { const p = canvasPoint({ clientX: c.x, clientY: c.y }); return screenToWorld(p.x, p.y); }, cursor);
    await page.mouse.move(cursor.x, cursor.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");
    await expect.poll(() => page.evaluate((sc) => state.viewport.scale > sc * 1.05, before)).toBe(true);
    const dpr = await page.evaluate(() => pixelRatio());
    const want = await page.evaluate((c) => canvasPoint({ clientX: c.x, clientY: c.y }), cursor);
    expect(apart(await page.evaluate((w) => worldToScreen(w), world), want) / dpr, "the ground under the cursor stays under it").toBeLessThan(4);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
    await expect(recentre(page)).toBeVisible();
  });

  test("a Safari trackpad pinch on a selected place zooms it, and a gesture that never ends is let go", async ({ page }) => {
    await openSelectedPlace(page);
    const before = await page.evaluate(() => state.viewport.scale);
    await gestureAt(page, "gesturestart", 1);
    await gestureAt(page, "gesturechange", 2);
    await gestureAt(page, "gestureend", 2);
    await waitForFrames(page, 3);
    expect(await page.evaluate((sc) => ({ big: state.viewport.scale > sc * 1.5, free: state.freePan }), before)).toEqual({ big: true, free: true });
    await expect(recentre(page)).toBeVisible();
    // gestureend never arrives: the idle watchdog lets the gesture go.
    await gestureAt(page, "gesturestart", 1);
    await gestureAt(page, "gesturechange", 1.2);
    expect(await page.evaluate(() => state.freePanPinch != null)).toBe(true);
    await expect.poll(() => page.evaluate(() => state.freePanPinch == null)).toBe(true);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
  });

  test("a second finger during a one-finger drag on a selected place pinches, and lifting one resumes the pan without a jump", async ({ page }) => {
    await openSelectedPlace(page);
    await touchAt(page, [["pointerdown", 6201, -40, 0], ["pointermove", 6201, -70, 10], ["pointermove", 6201, -100, 20]]);
    expect(await page.evaluate(() => ({ free: state.freePan, dragging: state.dragging }))).toEqual({ free: true, dragging: true });
    const dragged = await page.evaluate(() => ({ ...state.viewport }));
    await touchAt(page, [["pointerdown", 6202, 60, 20], ["pointermove", 6202, 110, 20], ["pointermove", 6202, 160, 20]]);
    await waitForFrames(page, 3);
    expect(await page.evaluate((sc) => state.viewport.scale > sc * 1.1, dragged.scale), "the two fingers zoomed").toBe(true);
    await touchAt(page, [["pointerup", 6202, 160, 20]]);
    const held = await page.evaluate(() => ({ ...state.viewport, dragging: state.dragging }));
    expect(held.dragging).toBe(true);
    await touchAt(page, [["pointermove", 6201, -100, 20]]);
    await waitForFrames(page, 2);
    const still = await page.evaluate(() => ({ ...state.viewport }));
    expect(Math.abs(still.tx - held.tx) + Math.abs(still.ty - held.ty), "no jump when the pan resumes").toBeLessThan(3);
    await touchAt(page, [["pointermove", 6201, -40, 20]]);
    await waitForFrames(page, 2);
    expect(Math.abs((await page.evaluate(() => state.viewport.tx)) - still.tx)).toBeGreaterThan(10);
    await touchAt(page, [["pointerup", 6201, -40, 20]]);
    await expect(recentre(page)).toBeVisible();
  });

  test("losing the page mid-pinch on a selected place drops the fingers and the next drag behaves normally", async ({ page }) => {
    const box = await openSelectedPlace(page);
    await touchAt(page, [["pointerdown", 6301, -40, 0], ["pointerdown", 6302, 40, 0], ["pointermove", 6302, 100, 0]]);
    expect(await page.evaluate(() => ({ pointers: state.activePointers.size, free: state.freePan }))).toEqual({ pointers: 2, free: true });
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await page.evaluate(() => ({ pointers: state.activePointers.size, multi: state.multiTouchOccurred, pinch: state.freePanPinch }))).toEqual({ pointers: 0, multi: false, pinch: null });
    // The pan settles instead of waiting for fingers that are gone.
    await expect.poll(() => page.evaluate(() => _panSettleTimer == null)).toBe(true);
    const released = await placeOnScreen(page);
    await dragMap(page, box, -60, -30);
    await waitForFrames(page, 3);
    expect(apart(await placeOnScreen(page), released), "a fresh drag pans the map").toBeGreaterThan(30);
    expect(await page.evaluate(() => ({ free: state.freePan, type: state.selected?.type }))).toEqual({ free: true, type: "tree" });
  });
});

// A settled free pan's pins are cached against the scan area. A tilted scan that reaches the same metres as a
// flat one (the area is rounded and the tilt eases) must still rebuild the pins, so the key carries the tilt.
test.describe("Free pan, tilted: the pins follow a rescan", () => {
  test("a rescan at a new tilt over the same ground rebuilds the pins", async ({ page }) => {
    const box = await openNearby(page);
    await page.evaluate(() => { state.map3dEnabled = true; });
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // Hold the scan to one fixed area so only the tilt can tell the two scans apart.
    await page.evaluate(() => {
      const fixed = { latitude: 51.665, longitude: 0.045, metres: 800 };
      window.panReachFromViewport = () => ({ ...fixed });
      settlePan();
    });
    const flatKey = await reachKey(page);
    await page.evaluate(() => {
      state.tiltBetaSmoothed = state.tiltBetaTarget = 65;
      _tiltProjectionCache = undefined;
      settlePan();
    });
    expect(await page.evaluate(() => tiltActive())).toBe(true);
    expect(await reachKey(page), "the tilted scan is a different scan").not.toBe(flatKey);
  });
});

test.describe("Free pan, screen states", () => {
  test("snapshot: nearby map panned away, heading-up", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await dragMap(page, box, 150, 100);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    await waitForPanSettled(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-map-panned-heading-up.png", { fullPage: false });
  });
});

test.describe("Free pan, limits", () => {
  // How far the visible map (the canvas less what the sheet covers) runs past the drawn extent (state.bounds) on each
  // side, as a share of its own size (positive = blank canvas), and how far off-centre it is when the extent plus
  // margin is smaller than the view. The margin is 8% of the view, nothing more.
  const viewAgainstExtent = (page) => page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    const extent = state.bounds;
    const a = rawScreenToWorld(rect.x, rect.y);
    const b = rawScreenToWorld(rect.x + rect.width, rect.y + rect.height);
    const axis = (v0, v1, e0, e1) => {
      const size = v1 - v0;
      const margin = 0.08 * size;
      return { low: (e0 - v0) / size, high: (v1 - e1) / size, allowed: margin / size, fits: e1 - e0 + 2 * margin <= size, centred: ((v0 + v1) / 2 - (e0 + e1) / 2) / size };
    };
    return { x: axis(a.x, b.x, extent.minX, extent.maxX), y: axis(a.y, b.y, extent.minY, extent.maxY), tx: state.viewport.tx, ty: state.viewport.ty, scale: state.viewport.scale };
  });
  const expectWithinMargin = (view, label) => {
    for (const name of ["x", "y"]) {
      const axis = view[name];
      if (axis.fits) expect(Math.abs(axis.centred), `${label}: the extent is smaller than the view on ${name}, so it stays centred`).toBeLessThan(0.01);
      else {
        expect(axis.low, `${label}: no blank canvas beyond the margin at the low ${name} side`).toBeLessThan(axis.allowed + 0.005);
        expect(axis.high, `${label}: no blank canvas beyond the margin at the high ${name} side`).toBeLessThan(axis.allowed + 0.005);
      }
    }
  };

  // Drags the same long drag again and again until the map stops moving: it has reached the clamp, and two more drags
  // then push against it. Each move redraws the map, so a drag is two moves, not eight, and a stuck map ends the loop
  // instead of spending the rest of a fixed count on drags that cannot move it.
  const dragIntoTheEdge = async (page, box, dx, dy, limit) => {
    const position = () => page.evaluate(() => `${state.viewport.tx.toFixed(3)},${state.viewport.ty.toFixed(3)}`);
    let still = 0;
    let moves = 0;
    let before = await position();
    for (let i = 0; i < limit && still < 2; i += 1) {
      await dragMap(page, box, dx, dy, { steps: 2 });
      await waitForPanSettled(page);
      const after = await position();
      if (after === before) still += 1;
      else { still = 0; moves += 1; }
      before = after;
    }
    expect(moves, "at least one long drag moved the map, so a drag that never started cannot pass").toBeGreaterThan(0);
    expect(still, "the long drags end up against the edge, where the map no longer moves").toBe(2);
    // Dragging left or up shows more of the right or bottom, so the far side runs out to the margin; right or down, the near side.
    const view = await viewAgainstExtent(page);
    for (const [name, d] of [["x", dx], ["y", dy]]) {
      if (d === 0 || view[name].fits) continue;
      const side = d < 0 ? "high" : "low";
      expect(view[name][side], `the map rests at the margin limit on the ${side} ${name} side, not short of it`).toBeGreaterThan(view[name].allowed - 0.005);
    }
  };

  test("dragging the map a long way off in any direction stops at the edge of the data plus a small margin", async ({ page }) => {
    test.setTimeout(180000);
    const box = await openNearby(page);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]]) {
      await dragIntoTheEdge(page, box, dx * box.width * 0.9, dy * box.height * 0.5, 80);
      expectWithinMargin(await viewAgainstExtent(page), `dragged ${dx},${dy}`);
    }
  });

  test("at a close, Nearby-level zoom a very long drag never takes the visible map past the data plus 8% of the view", async ({ page }) => {
    test.setTimeout(180000);
    const box = await openNearby(page);
    const close = await viewAgainstExtent(page);
    expect(close.x.fits || close.y.fits, "this is a close zoom, not a zoomed-out one").toBe(false);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, 1], [1, -1]]) {
      await dragIntoTheEdge(page, box, dx * box.width * 0.9, dy * box.height * 0.9, 60);
      const view = await viewAgainstExtent(page);
      for (const name of ["x", "y"]) {
        expect(view[name].allowed, "the margin is 8% of the view").toBeCloseTo(0.08, 6);
        expect(view[name].low, `low ${name} side, dragged ${dx},${dy}`).toBeLessThan(0.08 + 0.005);
        expect(view[name].high, `high ${name} side, dragged ${dx},${dy}`).toBeLessThan(0.08 + 0.005);
      }
    }
  });

  test("zooming out from a view already past the limit, across the point where the data starts to fit, never jumps the map", async ({ page }) => {
    test.setTimeout(180000);
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // Just above the scale where the looser axis of the data (plus margin) starts to fit in the view, a quarter of the
    // view off-centre on that axis: past the limit, and the wheel will carry it through the point where the limit
    // changes shape.
    const aim = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      // A small area of data (a sparse region), so that its fit scale lies above the pan-reach floor and the wheel can get there.
      const whole = state.bounds;
      const centre = { x: (whole.minX + whole.maxX) / 2, y: (whole.minY + whole.maxY) / 2 };
      const half = { x: (whole.maxX - whole.minX) * 0.2, y: (whole.maxY - whole.minY) * 0.2 };
      state.bounds = { minX: centre.x - half.x, maxX: centre.x + half.x, minY: centre.y - half.y, maxY: centre.y + half.y };
      const extent = state.bounds;
      const fitWidth = (rect.width * 0.84) / (extent.maxX - extent.minX);
      const fitHeight = (rect.height * 0.84) / (extent.maxY - extent.minY);
      const loose = fitWidth > fitHeight ? "x" : "y";
      const scale = Math.max(fitWidth, fitHeight) * 1.15;
      const middle = { x: (extent.minX + extent.maxX) / 2, y: (extent.minY + extent.maxY) / 2 };
      const offset = { x: loose === "x" ? (0.25 * rect.width) / scale : 0, y: loose === "y" ? (0.25 * rect.height) / scale : 0 };
      state.viewport.scale = scale;
      state.viewport.tx = rect.x + rect.width / 2 - (middle.x + offset.x) * scale;
      state.viewport.ty = rect.y + rect.height / 2 - (middle.y + offset.y) * scale;
      requestDraw();
      const canvas = els.canvas.getBoundingClientRect();
      const ratio = canvas.width / state.canvasLogicalWidth;
      const at = { x: rect.x + rect.width * 0.5, y: rect.y + rect.height * 0.3 };
      return { ...at, clientX: canvas.left + at.x * ratio, clientY: canvas.top + at.y * ratio, loose };
    });
    await waitForFrames(page, 3);
    const first = await viewAgainstExtent(page);
    expect(first[aim.loose].low > 0.1 || first[aim.loose].high > 0.1, "the view starts well past the limit").toBe(true);
    await page.evaluate((cursor) => {
      window.__steps = [];
      const sample = () => {
        const rect = bestVisibleCanvasRect();
        const a = rawScreenToWorld(rect.x, rect.y);
        const b = rawScreenToWorld(rect.x + rect.width, rect.y + rect.height);
        const at = rawScreenToWorld(cursor.x, cursor.y);
        window.__steps.push({ x: at.x, y: at.y, w: b.x - a.x, h: b.y - a.y, scale: state.viewport.scale });
        window.__sampling = requestAnimationFrame(sample);
      };
      sample();
    }, aim);
    await page.mouse.move(aim.clientX, aim.clientY);
    for (let i = 0; i < 30; i += 1) { await page.mouse.wheel(0, 300); await waitForFrames(page, 2); }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    const steps = await page.evaluate(() => { cancelAnimationFrame(window.__sampling); return window.__steps; });
    expect(steps[steps.length - 1].scale, "the wheel carried the view across the threshold").toBeLessThan(steps[0].scale / 1.15);
    let worst = 0;
    for (let i = 1; i < steps.length; i += 1) {
      worst = Math.max(worst, Math.abs(steps[i].x - steps[i - 1].x) / steps[i].w, Math.abs(steps[i].y - steps[i - 1].y) / steps[i].h);
    }
    expect(worst, "the ground under the cursor never moves by more than a sliver of the view in one frame").toBeLessThan(0.06);
  });

  test("dragging as far as it goes towards the top right never takes the map to the far church or past the forest's reach", async ({ page }) => {
    test.setTimeout(240000);
    const box = await openNearby(page, {});
    // A far church-and-folklore place stood alone well beyond the forest's north-east edge.
    expect(await page.evaluate(() => state.landmarks.some((place) => /High Laver/.test(place.name || ""))), "it is not on the map").toBe(false);
    expect(await page.evaluate(() => searchMapFeatures("laver").some((result) => /High Laver/.test(result.item.name || ""))), "nor found by Search").toBe(false);
    let previous = null;
    for (let i = 0; i < 120; i += 1) {
      await dragMap(page, box, -box.width * 0.9, box.height * 0.5);
      const at = await page.evaluate(() => `${state.viewport.tx.toFixed(1)},${state.viewport.ty.toFixed(1)}`);
      if (at === previous) break;
      previous = at;
    }
    await waitForFrames(page, 3);
    const view = await viewAgainstExtent(page);
    expect(view.x.high, "the blank on the right is the margin and no more").toBeLessThan(view.x.allowed + 0.005);
    expect(view.y.low, "the blank at the top is the margin and no more").toBeLessThan(view.y.allowed + 0.005);
    // And the data it stops at is the forest's, not a stray far place: the visible top-right corner lies within the reach
    // margin of the forest outline (plus the pan margin), a few kilometres at most.
    const metres = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const corner = rawScreenToWorld(rect.x + rect.width, rect.y);
      const forest = state.layers.find((layer) => layer.key === "forest").data;
      let nearest = Infinity;
      forEachGeojsonCoordinate(forest, ([longitude, latitude]) => {
        const point = projectLonLat(longitude, latitude);
        nearest = Math.min(nearest, Math.hypot(point.x - corner.x, point.y - corner.y));
      });
      const across = Math.hypot(rect.width, rect.height) / state.viewport.scale;
      return { nearest: nearest * metresPerWorldUnit(51.66), view: across * metresPerWorldUnit(51.66), reach: MAP_REACH_MARGIN_METRES };
    });
    expect(metres.nearest, "the corner of the screen is no farther from the forest than the reach plus the margin of the view").toBeLessThan(metres.reach + 0.1 * metres.view + 400);
  });

  test("roads and paths stop at the reach, and no environment feature, building or water lies wholly beyond it (one with a vertex inside stays whole)", async ({ page }) => {
    await openNearby(page, {});
    await expect.poll(() => page.evaluate(() => state.roads.length > 0 && state.paths.length > 0 && state.environmentFeatures.length > 0), { timeout: 60000 }).toBe(true);
    const beyond = await page.evaluate(() => {
      const outside = (items) => items.filter((item) => item.segments.some((segment) => segment.some((point) => !withinMapReach(point)))).length;
      return {
        roads: outside(state.roads),
        paths: outside(state.paths),
        environment: state.environmentFeatures.filter((feature) => !geometryWithinMapReach(feature.geometry)).length,
        water: state.waterFeatures.filter((water) => !withinMapReach(water.point)).length,
        roadsKept: state.roads.length,
      };
    });
    expect(beyond).toEqual({ roads: 0, paths: 0, environment: 0, water: 0, roadsKept: beyond.roadsKept });
    expect(beyond.roadsKept, "the roads near the forest are still there").toBeGreaterThan(1000);
  });

  // The visible map as the page lays it out (the canvas less the sheet and its nav bar on a phone, less the panel on a
  // desktop), read from the DOM and not from the app's own rect functions, and how far the data lies beyond each edge of
  // it as a share of its size (positive = blank).
  const blankAgainstLayout = (page) => page.evaluate(() => {
    const dpr = pixelRatio();
    const stage = (els.mapStage || els.canvas).getBoundingClientRect();
    const sheet = els.inspector.getBoundingClientRect();
    const nav = els.inspectorActions.getBoundingClientRect();
    const phone = window.innerWidth <= 760;
    const rect = phone
      ? { x: 0, y: 0, width: stage.width * dpr, height: (Math.min(sheet.top, nav.top) - stage.top) * dpr }
      : { x: 0, y: 0, width: (sheet.left - stage.left) * dpr, height: stage.height * dpr };
    const extent = state.bounds;
    const a = rawScreenToWorld(rect.x, rect.y);
    const b = rawScreenToWorld(rect.x + rect.width, rect.y + rect.height);
    return {
      left: (extent.minX - a.x) / (b.x - a.x), right: (b.x - extent.maxX) / (b.x - a.x),
      top: (extent.minY - a.y) / (b.y - a.y), bottom: (b.y - extent.maxY) / (b.y - a.y),
      visibleCssHeight: rect.height / dpr, tx: state.viewport.tx, ty: state.viewport.ty,
    };
  });

  for (const how of ["height set while no frame is drawn", "dragging the sheet's handle"]) {
    test(`with the sheet raised (${how}) the pan limit follows the visible map above it, on a phone, and the panel's edge on a desktop`, async ({ page }, info) => {
      test.setTimeout(240000);
      const box = await openNearby(page);
      const phone = info.project.name === "mobile";
      if (phone) {
        if (how.startsWith("height")) {
          await page.evaluate(() => { els.inspector.style.setProperty("--inspector-height", "60%"); state.inspectorHeightPercent = 60; });
        } else {
          const handle = await page.locator("#inspectorDragHandle").boundingBox();
          await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
          await page.mouse.down();
          for (let i = 1; i <= 8; i += 1) await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - i * 20);
          await page.mouse.up();
        }
        await waitForSheetHeightStable(page);
      } else if (!how.startsWith("height")) {
        test.skip(true, "the sheet handle is a phone control");
      }
      const start = await blankAgainstLayout(page);
      expect(start.visibleCssHeight, "the sheet is raised: the visible map is shorter than the screen").toBeGreaterThan(0);
      // Where the drag grips: inside the visible map, clear of the sheet.
      const gripY = phone ? Math.max(8, start.visibleCssHeight / 2) : box.height * 0.25;
      const drag = async (dx, dy) => {
        const from = { x: box.x + box.width * 0.4, y: box.y + gripY };
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let i = 1; i <= 3; i += 1) await page.mouse.move(from.x + (dx * i) / 3, from.y + (dy * i) / 3);
        await page.mouse.up();
      };
      for (const [side, dx, dy] of [["right", -1, 0], ["left", 1, 0], ["bottom", 0, -1], ["top", 0, 1]]) {
        let previous = null;
        for (let i = 0; i < 100; i += 1) {
          await drag(dx * box.width * 0.5, dy * (phone ? Math.max(60, gripY) * 0.8 : box.height * 0.6));
          const at = await page.evaluate(() => `${state.viewport.tx.toFixed(1)},${state.viewport.ty.toFixed(1)}`);
          if (at === previous) break;
          previous = at;
        }
        await waitForFrames(page, 3);
        const view = await blankAgainstLayout(page);
        expect(view[side], `${side}: the data edge comes to the margin of the visible map and no further out`).toBeLessThan(0.08 + 0.01);
        expect(view[side], `${side}: and the map did get there (it was not held still by the wrong rect)`).toBeGreaterThan(0.08 - 0.02);
      }
    });
  }

  test("the limit is judged against the sheet's height as it is now, even when no frame has been drawn since it changed", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "the sheet is a phone layout");
    await openNearby(page);
    await page.evaluate(() => {
      // Hold every frame back, and let the app read the sheet at its old height, so what it has cached is out of date
      // once the sheet changes: the state a sheet raised between frames leaves behind.
      draw = () => {};
      bestVisibleCanvasRect();
      els.inspector.style.setProperty("--inspector-height", "60%");
      state.inspectorHeightPercent = 60;
    });
    await waitForSheetHeightStable(page);
    const result = await page.evaluate(() => {
      // One synchronous step, so no frame (which would refresh the app's cached sheet rect) comes between.
      const dpr = pixelRatio();
      const stage = (els.mapStage || els.canvas).getBoundingClientRect();
      const visibleHeight = (Math.min(els.inspector.getBoundingClientRect().top, els.inspectorActions.getBoundingClientRect().top) - stage.top) * dpr;
      beginPanLimitGesture();
      // The data's bottom edge halfway up the visible map: well past the margin on that side.
      state.viewport.ty += visibleHeight / 2 - worldToScreen({ x: 0, y: state.bounds.maxY }).y;
      clampViewportToPanBounds();
      const edge = worldToScreen({ x: 0, y: state.bounds.maxY }).y;
      return { blank: (visibleHeight - edge) / visibleHeight, visibleHeight };
    });
    expect(result.blank, "the bottom edge of the data is held at the margin of the visible map above the sheet").toBeGreaterThan(0.06);
    expect(result.blank).toBeLessThan(0.1);
  });

  test("a sheet raised in the middle of a gesture leaves the view where it is: what the new sheet height puts past the limit is allowed, not snapped", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "the sheet is a phone layout");
    await openNearby(page);
    // The data's top edge 7% of the visible height down from the top: inside the margin now, and past it once the sheet is
    // raised, since the same distance is then a larger share of a shorter visible map.
    const before = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      state.viewport.ty += rect.height * 0.07 - worldToScreen({ x: 0, y: state.bounds.minY }).y;
      beginPanLimitGesture();
      return state.viewport.ty;
    });
    await page.evaluate(() => { els.inspector.style.setProperty("--inspector-height", "60%"); state.inspectorHeightPercent = 60; });
    await waitForSheetHeightStable(page);
    const after = await page.evaluate(() => { clampViewportToPanBounds(); return state.viewport.ty; });
    expect(after, "the map did not jump when the visible map changed under the gesture").toBeCloseTo(before, 3);
  });

  test("pins fill the strip a lowered sheet reveals: the scan is taken again for the larger visible map", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "the sheet is a phone layout");
    test.setTimeout(240000);
    const box = await openNearby(page);
    await page.evaluate(() => { els.inspector.style.setProperty("--inspector-height", "60%"); state.inspectorHeightPercent = 60; });
    await waitForSheetHeightStable(page);
    // Gripped in the middle of the map above the sheet.
    const gripY = await page.evaluate(() => bestVisibleCanvasRect().height / pixelRatio() / 2);
    await dragMap(page, { ...box, height: gripY * 4 }, -Math.round(box.width * 0.45), Math.round(gripY * 0.2));
    await waitForPanSettled(page);
    const raised = await page.evaluate(() => ({ key: panReachKey(), bottom: bestVisibleCanvasRect().y + bestVisibleCanvasRect().height }));
    // The sheet comes back down to its default height: the map above it is taller, with ground that was never scanned.
    await page.evaluate(() => { els.inspector.style.removeProperty("--inspector-height"); state.inspectorHeightPercent = null; });
    await waitForSheetHeightStable(page);
    await waitForPanSettled(page, raised.key);
    const strip = await page.evaluate((from) => {
      const rect = bestVisibleCanvasRect();
      const outside = activeIconLookup().outOfRadius;
      return {
        taller: rect.y + rect.height - from,
        pins: buildActiveMapMarkers(worldToScreen, false)
          .filter((marker) => marker.screenPt.y > from && marker.screenPt.y < rect.y + rect.height && marker.items.some((item) => outside.has(item))).length,
      };
    }, raised.bottom);
    expect(strip.taller, "the lowered sheet really revealed a strip").toBeGreaterThan(100);
    expect(strip.pins, "pins stand in the revealed strip").toBeGreaterThan(0);
  });

  const snapshotMap = async (page, name) => {
    await waitForPanSettled(page);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(name, { fullPage: false });
  };
  // Where a finger grips: inside the visible map, clear of the sheet and the nav bar.
  const gripInVisibleMap = (page) => page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    const canvas = els.canvas.getBoundingClientRect();
    const ratio = canvas.width / state.canvasLogicalWidth;
    return { x: canvas.left + (rect.x + rect.width * 0.4) * ratio, y: canvas.top + (rect.y + rect.height * 0.4) * ratio };
  });

  test("snapshot: nearby map zoomed out to the floor", async ({ page }) => {
    test.setTimeout(240000);
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    const grip = await gripInVisibleMap(page);
    await page.mouse.move(grip.x, grip.y);
    for (let i = 0; i < 40; i += 1) { await page.mouse.wheel(0, 300); await waitForFrames(page, 2); }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 60000 }).toBe(true);
    const where = await page.evaluate(() => ({ scale: state.viewport.scale, floor: freePanScaleFloor(Infinity) }));
    // The floor moves a little with the latitude of the visible middle, so it is met to within half a percent.
    expect(Math.abs(where.scale / where.floor - 1), "the map is at the zoom-out floor").toBeLessThan(0.005);
    await snapshotMap(page, "map-free-pan-zoomed-out-floor.png");
  });

  for (const [label, name] of [["raised", "map-free-pan-sheet-raised.png"], ["minimised", "map-free-pan-sheet-minimised.png"]]) {
    test(`snapshot: nearby map panned with the sheet ${label}`, async ({ page }, info) => {
      test.skip(info.project.name !== "mobile", "the sheet is a phone layout");
      await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
      const box = await openNearby(page);
      if (label === "raised") {
        await page.evaluate(() => { els.inspector.style.setProperty("--inspector-height", "60%"); state.inspectorHeightPercent = 60; });
      } else {
        await page.evaluate(() => setInspectorMinimized(true));
      }
      await waitForSheetHeightStable(page);
      const gripY = await page.evaluate(() => bestVisibleCanvasRect().height / pixelRatio() / 2);
      await dragMap(page, { ...box, height: gripY * 4 }, -Math.round(box.width * 0.3), Math.round(gripY * 0.2));
      await waitForSheetHeightStable(page);
      await snapshotMap(page, name);
    });
  }

  test("snapshot: nearby map dragged to the pan limit", async ({ page }) => {
    test.setTimeout(240000);
    await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
    const box = await openNearby(page);
    let previous = null;
    let at = null;
    for (let i = 0; i < 100; i += 1) {
      await dragMap(page, box, -box.width * 0.9, -box.height * 0.2);
      at = await page.evaluate(() => `${state.viewport.tx.toFixed(1)},${state.viewport.ty.toFixed(1)}`);
      if (at === previous) break;
      previous = at;
    }
    expect(at, "the last two drags ended in the same place: the map is against the limit").toBe(previous);
    await snapshotMap(page, "map-free-pan-at-pan-limit.png");
  });

  test("the pan scan is taken again when the window is resized", async ({ page }) => {
    test.setTimeout(240000);
    // The sheet's own resize observer would answer a resize on a phone: take it out, so what is tested is the window resize.
    await page.addInitScript(() => { window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.2), 30);
    await waitForPanSettled(page);
    const first = await page.evaluate(() => ({ rect: panVisibleRectKey(), scanned: state.panReachRectKey }));
    expect(first.scanned, "the scan was made for the visible map as it stands").toBe(first.rect);
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width - 120, height: size.height });
    await expect.poll(() => page.evaluate(() => ({ same: state.panReachRectKey === panVisibleRectKey() })), { message: "the scan follows the window resize" }).toEqual({ same: true });
    expect(await page.evaluate(() => panVisibleRectKey()), "the resize changed the visible map").not.toBe(first.rect);
  });

  test("the pan limit reads the sheet as the app's own writers leave it, in the same task", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "the sheet is a phone layout");
    await openNearby(page);
    await page.evaluate(() => { els.inspector.style.transition = "none"; });
    // Each writer is run in one task with a read of the visible map either side of it, as a gesture step would.
    const through = (write) => page.evaluate((source) => {
      const before = panVisibleRectKey();
      eval(source);
      return { before, after: panVisibleRectKey() };
    }, write);
    // The handle dragged up by a finger: a move of the pointer sets the height (setInspectorHeight), then the finger lifts.
    const raised = await page.evaluate(() => {
      const handle = els.inspectorDragHandle;
      const fire = (type, clientY) => handle.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: 100, clientY, bubbles: true, cancelable: true }));
      fire("pointerdown", window.innerHeight * 0.8);
      const before = panVisibleRectKey();
      fire("pointermove", window.innerHeight * 0.3);
      const after = panVisibleRectKey();
      fire("pointerup", window.innerHeight * 0.3);
      return { before, after };
    });
    expect(raised.after, "raising the sheet with its handle (setInspectorHeight)").not.toBe(raised.before);
    const restored = await through("restoreInspectorDefaultHeight()");
    expect(restored.after, "putting the sheet back at its default height (restoreInspectorDefaultHeight)").not.toBe(restored.before);
    const minimised = await through("setInspectorMinimized(true)");
    expect(minimised.after, "minimising the sheet (setInspectorMinimized)").not.toBe(minimised.before);
  });

  test("a drag while the sheet changes height cannot walk the map off the data: the overshoot of a step is not the new allowance", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "the sheet is a phone layout");
    await openNearby(page);
    // The sheet's height changes with no transition, as it does between two frames of one; each step of the gesture is its
    // own task, as a pointer event is.
    await page.evaluate(() => {
      els.inspector.style.transition = "none";
      window.__sheetStep = {
        visibleHeight: () => {
          const dpr = pixelRatio();
          const stage = (els.mapStage || els.canvas).getBoundingClientRect();
          return (Math.min(els.inspector.getBoundingClientRect().top, els.inspectorActions.getBoundingClientRect().top) - stage.top) * dpr;
        },
        edge: () => worldToScreen({ x: 0, y: state.bounds.maxY }).y,
      };
    });
    // Step 1: the data's bottom edge just inside the margin of the visible map above a small sheet, held there by the limit.
    await page.evaluate(() => {
      const step = window.__sheetStep;
      els.inspector.style.setProperty("--inspector-height", "30%");
      state.inspectorHeightPercent = 30;
      beginPanLimitGesture();
      state.viewport.ty += step.visibleHeight() * 0.93 - step.edge();
      clampViewportToPanBounds();
    });
    // Step 2: the sheet raised (so the visible map is shorter and its rect key changes) and the finger moving the map far
    // past the edge in the same step.
    const result = await page.evaluate(() => {
      const step = window.__sheetStep;
      const keyBefore = state.panOutsideAllowance.rectKey;
      els.inspector.style.setProperty("--inspector-height", "60%");
      state.inspectorHeightPercent = 60;
      state.viewport.ty += step.visibleHeight() * 0.5 - step.edge();
      clampViewportToPanBounds();
      return { rectChanged: state.panOutsideAllowance.rectKey !== keyBefore, blank: (step.visibleHeight() - step.edge()) / step.visibleHeight() };
    });
    expect(result.rectChanged, "the second step really is judged on a different visible map").toBe(true);
    expect(result.blank, "the data's bottom edge is held at the margin of the visible map, not left where the finger took it").toBeLessThan(0.1);
  });

  test("zooming out to the floor shows the same ground on a phone as on a desktop: the visible map's corner is the pan reach (12 km) from its middle, not the whole canvas's", async ({ page }) => {
    test.setTimeout(180000);
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    const grip = await page.evaluate(() => { const rect = bestVisibleCanvasRect(); const canvas = els.canvas.getBoundingClientRect(); const ratio = canvas.width / state.canvasLogicalWidth; return { x: canvas.left + (rect.x + rect.width * 0.4) * ratio, y: canvas.top + (rect.y + rect.height * 0.4) * ratio }; });
    await page.mouse.move(grip.x, grip.y);
    for (let i = 0; i < 40; i += 1) { await page.mouse.wheel(0, 300); await waitForFrames(page, 2); }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    const ground = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const lat = unprojectPoint(rawScreenToWorld(rect.x + rect.width / 2, rect.y + rect.height / 2)).latitude;
      const metres = (pixels) => (pixels / state.viewport.scale) * metresPerWorldUnit(lat);
      return {
        scale: state.viewport.scale,
        halfDiagonal: Math.hypot(metres(rect.width), metres(rect.height)) / 2,
        canvasHalfDiagonal: Math.hypot(metres(state.canvasLogicalWidth), metres(state.canvasLogicalHeight)) / 2,
        extentFloor: panExtentFitScale(),
        fitFloor: state.fitScale * 0.65,
      };
    });
    expect(ground.scale, "the floor is the pan-reach rule here, not the data's fit").toBeGreaterThan(Math.max(ground.extentFloor, ground.fitFloor));
    expect(ground.halfDiagonal, "the visible map reaches out to the cap and no further").toBeLessThan(12000 * 1.02);
    expect(ground.halfDiagonal, "and the floor is no higher than it needs to be: the visible map's corner is at the cap").toBeGreaterThan(12000 * 0.97);
  });

  test("a drag past the limit stops without snapping back, and the map follows the finger again as it returns", async ({ page }) => {
    const box = await openNearby(page);
    for (let i = 0; i < 60; i += 1) await dragMap(page, box, box.width * 0.9, 0);
    const stuck = await page.evaluate(() => state.viewport.tx);
    await dragMap(page, box, box.width * 0.5, 0, { release: false });
    expect(await page.evaluate(() => state.viewport.tx), "pushing further does not move the map").toBeCloseTo(stuck, 3);
    await page.mouse.move(box.x + box.width * 0.5 - 40, box.y + box.height * 0.25);
    expect(await page.evaluate(() => state.viewport.tx), "pulling back moves it at once").not.toBeCloseTo(stuck, 0);
    await page.mouse.up();
  });

  test("zooming right out stops at the floor, and dragging there cannot take the data off the visible map", async ({ page }) => {
    test.setTimeout(360000);
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // Left of the sheet, which covers the right of a desktop canvas.
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3);
    const start = await page.evaluate(() => state.viewport.scale);
    // Control held is a trackpad pinch, which zooms four times as fast per tick, so far fewer redraws of
    // the full tree layer reach the floor than the plain wheel's thirty.
    await page.keyboard.down("Control");
    try {
      for (let i = 0; i < 6; i += 1) { await page.mouse.wheel(0, 300); await waitForFrames(page, 2); }
    } finally {
      await page.keyboard.up("Control");
    }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    const out = await viewAgainstExtent(page);
    expect(out.scale, "the wheel zoomed out").toBeLessThan(start / 3);
    expect(out.scale, "and stopped no further out than the data (plus margin) fills the view").toBeGreaterThanOrEqual(await page.evaluate(() => panExtentFitScale()) - 1e-6);
    expectWithinMargin(out, "zoomed right out");
    // Every move redraws the whole tree layer (about 1 s each here), so one big two-step drag per
    // direction: each overshoots the data's edge, which is what the margin has to stop.
    for (const [dx, dy] of [[-0.9, 0.5], [0.9, 0.5], [0.9, -0.5], [-0.9, -0.5]]) {
      await dragMap(page, box, dx * box.width * 2, dy * box.height * 2, { steps: 2 });
      const view = await viewAgainstExtent(page);
      expectWithinMargin(view, `dragged while zoomed out, ${dx},${dy}`);
      expect(view.scale, `dragging ${dx},${dy} does not zoom`).toBeCloseTo(out.scale, 6);
    }
    const after = await viewAgainstExtent(page);
    await page.mouse.wheel(0, 300);
    await waitForFrames(page, 20);
    expect(await page.evaluate(() => state.viewport.scale), "zoom-out cannot go below the floor").toBeGreaterThanOrEqual(out.scale - 1e-6);
  });

  test("when the data plus its margin is smaller than the view it stays centred and cannot be dragged off", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // A scale below what the wheel allows (a large screen, or a fit made earlier), centred on the data.
    await page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const scale = panExtentFitScale() * 0.6;
      const middle = { x: (state.bounds.minX + state.bounds.maxX) / 2, y: (state.bounds.minY + state.bounds.maxY) / 2 };
      state.viewport.scale = scale;
      state.viewport.tx = rect.x + rect.width / 2 - middle.x * scale;
      state.viewport.ty = rect.y + rect.height / 2 - middle.y * scale;
      requestDraw();
    });
    await waitForFrames(page, 3);
    const before = await viewAgainstExtent(page);
    expect(before.x.fits && before.y.fits, "the data really is smaller than the view").toBe(true);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) await dragMap(page, box, dx * box.width * 0.4, dy * box.height * 0.3);
    const after = await viewAgainstExtent(page);
    expect(after.tx, "no drag on x moves it").toBeCloseTo(before.tx, 3);
    expect(after.ty, "no drag on y moves it").toBeCloseTo(before.ty, 3);
  });

  test("a map already past the limit does not jump when zoomed or dragged, and cannot be taken further out", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -100, 30);
    await waitForPanSettled(page);
    // A view that landed far out (a fly-to on a place well away from the data).
    await page.evaluate(() => {
      const centre = { x: state.bounds.maxX + 15000 / metresPerWorldUnit(51.66), y: (state.bounds.minY + state.bounds.maxY) / 2 };
      state.viewport.tx = state.canvasLogicalWidth / 2 - centre.x * state.viewport.scale;
      state.viewport.ty = state.canvasLogicalHeight / 2 - centre.y * state.viewport.scale;
      requestDraw();
    });
    await waitForFrames(page, 3);
    const centreX = () => page.evaluate(() => rawScreenToWorld(state.canvasLogicalWidth / 2, state.canvasLogicalHeight / 2).x);
    const start = await centreX();
    const metres = await page.evaluate(() => metresPerWorldUnit(51.66));

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => page.evaluate(() => state.zoomChase == null)).toBe(true);
    expect(Math.abs((await centreX()) - start) * metres, "the wheel did not move the centre").toBeLessThan(2);

    const tx0 = await page.evaluate(() => state.viewport.tx);
    const dpr = await page.evaluate(() => pixelRatio());
    await dragMap(page, box, 30, 0);
    expect(await page.evaluate(() => state.viewport.tx) - tx0, "a drag towards the data follows the finger").toBeCloseTo(30 * dpr, 0);
    const tx1 = await page.evaluate(() => state.viewport.tx);
    await dragMap(page, box, -60, 0);
    expect(await page.evaluate(() => state.viewport.tx), "a drag further out stops where the map already was").toBeCloseTo(tx1, 0);
  });
});

test.describe("Map reach", () => {
  // Cows, paddocks and places lying farther than 3.5 km from the forest outline are not part of the map.
  const square = (lon, lat, size = 0.004) => [[[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]]];
  const cowPayload = {
    collars: [
      { serialNo: "ZQNEAR-COW", type: "cattle", position: { coordinates: [0.046, 51.666] } },
      { serialNo: "ZQFAR-COW", type: "cattle", position: { coordinates: [0.5, 51.666] } },
    ],
    pastures: [
      { geometry: { type: "Polygon", coordinates: square(0.04, 51.66) } },
      { geometry: { type: "Polygon", coordinates: square(0.5, 51.66) } },
    ],
  };
  const hut = (name, lon, lat) => ({
    type: "Feature",
    id: `node/${name}`,
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: { id: `node/${name}`, osmType: "node", osmId: 1, name, category: "telephone", categoryLabel: "Telephone", amenity: "telephone", historic: "telephone" },
  });
  const placeLink = (name) => `/nearby#place=${encodeURIComponent(`id:node/${name}`)}`;
  const outlineLoaded = (page) => page.waitForFunction(() => state.layers.some((layer) => layer.key === "forest"));

  // Opens the app with a near and a far place and cow. `delayOutline` holds the forest outline back until the
  // returned `release()` is called (the reach cannot be judged before it lands).
  async function openWithFarData(page, { path = "/nearby", delayOutline = false } = {}) {
    await skipOnboarding(page);
    await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
    await page.route("**/api/cows**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(cowPayload) }));
    await page.route("**/data/local-landmarks-misc.geojson", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.features.push(hut("Zqtest Near Hut", 0.04, 51.66), hut("Zqtest Far Hut", 0.5, 51.66));
      await route.fulfill({ response, json: data });
    });
    let release = () => {};
    if (delayOutline) {
      const gate = new Promise((resolve) => { release = resolve; });
      await page.route("**/data/epping-forest-land.geojson", async (route) => { await gate; await route.continue(); });
      await denyGeolocationUnlessGranted(page);
      await page.goto(path);
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    } else {
      await gotoAndWaitForMap(page, path, { suppressAdventure: true });
      await outlineLoaded(page);
      await expect.poll(() => page.evaluate(() => state.cows.length > 0)).toBe(true);
    }
    return release;
  }

  test("a cow, a paddock and a place far beyond the forest are not drawn, kept or found, while the near ones are", async ({ page }) => {
    await openWithFarData(page);
    const kept = await page.evaluate(() => ({
      cows: state.cows.map((cow) => cow.serialNo),
      pastures: state.cowPastures.length,
      huts: state.landmarks.filter((place) => /Zqtest/.test(place.name || "")).map((place) => place.name),
      found: ["zqtest", "zqnear", "zqfar"].flatMap((q) => searchMapFeatures(q)).map((result) => result.item.serialNo || result.item.name).filter((name) => /^zq/i.test(name)),
    }));
    expect(kept.cows).toEqual(["ZQNEAR-COW"]);
    expect(kept.pastures).toBe(1);
    expect(kept.huts).toEqual(["Zqtest Near Hut"]);
    expect([...new Set(kept.found)].sort()).toEqual(["ZQNEAR-COW", "Zqtest Near Hut"]);
  });

  test("a link to a place inside the reach opens it, and one beyond it does not", async ({ page }) => {
    await openWithFarData(page, { path: placeLink("Zqtest Near Hut") });
    await expect.poll(() => page.evaluate(() => state.selected && state.selected.item && state.selected.item.name)).toBe("Zqtest Near Hut");

    const far = await page.context().newPage();
    await openWithFarData(far, { path: placeLink("Zqtest Far Hut") });
    await expect(far.locator("#mapCanvas")).toBeVisible();
    expect(await far.evaluate(() => state.selected && state.selected.type === "landmark")).toBeFalsy();
    expect(await far.evaluate(() => state.landmarks.some((place) => place.name === "Zqtest Far Hut"))).toBe(false);
  });

  test("a far place opened by link before the forest outline lands is left for Nearby once the outline arrives", async ({ page }) => {
    const release = await openWithFarData(page, { path: placeLink("Zqtest Far Hut"), delayOutline: true });
    await expect.poll(() => page.evaluate(() => state.selected && state.selected.item && state.selected.item.name)).toBe("Zqtest Far Hut");
    expect(await page.evaluate(() => location.hash)).toContain("Zqtest");
    release();
    await outlineLoaded(page);
    await expect.poll(() => page.evaluate(() => state.selected == null && !location.hash.includes("Zqtest"))).toBe(true);
    expect(await page.evaluate(() => els.inspector.classList.contains("nearby-overview"))).toBe(true);
    expect(await page.evaluate(() => state.landmarks.some((place) => place.name === "Zqtest Far Hut"))).toBe(false);
  });

  test("the real data's far folklore places do not stretch the map's fit east of the forest", async ({ page }) => {
    await openWithFarData(page);
    const reach = await page.evaluate(() => ({ maxLon: state.bounds.maxX, edge: mapReachBox().maxX, ongar: state.landmarks.filter((place) => /Ongar/.test(place.name || "")).map((place) => place.name) }));
    expect(reach.maxLon, "the fit ends inside the reach, not at the far places").toBeLessThan(reach.edge);
    expect(reach.ongar).toEqual([]);
  });

  // Records camera moves and direct (un-animated) viewport writes from now on, as 45-camera-trace does.
  async function traceCamera(page) {
    await page.evaluate(() => {
      window.__trace = [];
      const original = window.moveCamera;
      window.moveCamera = function (target) {
        window.__trace.push({ kind: "tween" });
        return original.apply(this, arguments);
      };
      const viewport = state.viewport;
      let current = viewport.scale;
      Object.defineProperty(viewport, "scale", {
        configurable: true,
        get() { return current; },
        set(next) {
          if (next !== current && state.viewportAnimationTo == null) window.__trace.push({ kind: "direct" });
          current = next;
        },
      });
    });
  }

  test.describe("without a location fix", () => {
    test.use({ permissions: [] });
    test("a forest outline that lands after the roads cuts them at once, and the next painted frame has no road beyond the reach", async ({ page }) => {
      const release = await openWithFarData(page, { delayOutline: true });
      await expect.poll(() => page.evaluate(() => loadStepStatus.get("roads") === "done" && state.roads.length > 0), { timeout: 60000 }).toBe(true);
      // Records what each draw is handed as the roads: whether it is the live array, and how many roads reach beyond.
      await page.evaluate(() => {
        window.__roadDraws = [];
        // A graded-detail pass hands the draw its base or extra half of state.roads (lodItems), not the live array, so
        // the roads a draw walks are read where it picks them: the list it asked for, or the half of it.
        const original = lodItems;
        lodItems = (list, isExtra) => {
          const items = original(list, isExtra);
          if (list === state.roads) {
            const shape = mapReachShape();
            window.__roadDraws.push({ shape: Boolean(shape), beyond: shape ? items.filter((road) => road.segments.some((segment) => segment.some((point) => !withinMapReach(point)))).length : -1 });
          }
          return items;
        };
      });
      const before = await page.evaluate(() => state.roads.length);
      release();
      await outlineLoaded(page);
      await expect.poll(() => page.evaluate(() => state.roads.every((road) => road.segments.every((segment) => segment.every((point) => withinMapReach(point)))))).toBe(true);
      expect(await page.evaluate(() => state.roads.length), "the far roads were dropped").toBeLessThan(before);
      await expect.poll(() => page.evaluate(() => window.__roadDraws.some((draw) => draw.shape && draw.beyond === 0)), { message: "a frame was painted from the cut roads" }).toBe(true);
    });

    test("after a slow forest outline lands the far places are out of the fit, and the prune does not move the camera", async ({ page }) => {
      const release = await openWithFarData(page, { delayOutline: true });
      await page.waitForFunction(() => state.landmarks.some((place) => place.name === "Zqtest Far Hut"));
      expect(await page.evaluate(() => state.bounds.maxX), "the far place is in the first fit").toBeGreaterThan(0.4);
      await traceCamera(page);
      release();
      await outlineLoaded(page);
      await expect.poll(() => page.evaluate(() => state.landmarks.every((place) => place.name !== "Zqtest Far Hut"))).toBe(true);
      await expect.poll(() => page.evaluate(() => state.bounds.maxX < mapReachBox().maxX)).toBe(true);
      expect(await page.evaluate(() => window.__trace.filter((entry) => entry.kind === "direct")), "no un-animated camera jump from the prune").toEqual([]);
    });
  });

  test.describe("without a location fix, mid-gesture", () => {
    test.use({ permissions: [] });
    test("a drag in progress when the forest outline lands and the drawn extent shrinks does not jump the map", async ({ page }) => {
      const release = await openWithFarData(page, { delayOutline: true });
      await page.waitForFunction(() => state.landmarks.some((place) => place.name === "Zqtest Far Hut"));
      const box = await page.locator("#mapCanvas").boundingBox();
      // Out to the far place's side of the map, where only the first (unpruned) extent allows the view to be.
      for (let i = 0; i < 80; i += 1) {
        if (await page.evaluate(() => rawScreenToWorld(state.canvasLogicalWidth, 0).x > state.bounds.maxX - 0.002)) break;
        await dragMap(page, box, -box.width * 0.9, 0);
      }
      const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let i = 1; i <= 6; i += 1) await page.mouse.move(from.x - i * 4, from.y);
      expect(await page.evaluate(() => state.dragging), "the drag is under way").toBe(true);
      const before = await page.evaluate(() => state.bounds.maxX);
      release();
      await outlineLoaded(page);
      await expect.poll(() => page.evaluate((was) => state.bounds.maxX < was - 0.05, before)).toBe(true);
      const tx = await page.evaluate(() => state.viewport.tx);
      const dpr = await page.evaluate(() => pixelRatio());
      await page.mouse.move(from.x - 27, from.y);
      const after = await page.evaluate(() => state.viewport.tx);
      await page.mouse.up();
      expect(Math.abs(after - tx), "the next move follows the finger by a few pixels, the held limit is not re-judged from scratch").toBeLessThan(6 * dpr);
    });
  });

  test.describe("with motion", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });
    for (const timing of ["after boot", "with the router boot flag set (simulated)"]) {
      test(`a place opened by link and then dropped leaves Nearby in one animated move, with the address bar replaced (${timing})`, async ({ page }) => {
        const release = await openWithFarData(page, { path: placeLink("Zqtest Far Hut"), delayOutline: true });
        await expect.poll(() => page.evaluate(() => state.selected && state.selected.item && state.selected.item.name)).toBe("Zqtest Far Hut");
        // boot() still moves the camera (framing the link's place, the reveal, fit after the location bound, heading
        // retry) until its finally block clears routerBooting; the trace must start after that, so only the drop is traced.
        await page.waitForFunction(() => routerBooting === false && state.viewportAnimationFrame == null);
        await waitForUiToSettle(page);
        const historyLength = await page.evaluate(() => history.length);
        if (timing !== "after boot") await page.evaluate(() => { routerBooting = true; });
        await traceCamera(page);
        release();
        await outlineLoaded(page);
        await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
        await waitForUiToSettle(page);
        expect(await page.evaluate(() => `${location.pathname}${location.hash}`)).toBe("/nearby");
        expect(await page.evaluate(() => history.length), "no history entry was added").toBe(historyLength);
        const moves = await page.evaluate(() => window.__trace);
        expect(moves.filter((entry) => entry.kind === "tween"), "exactly one animated camera move").toHaveLength(1);
        expect(moves.filter((entry) => entry.kind === "direct")).toEqual([]);
        if (timing !== "after boot") await page.evaluate(() => { routerBooting = false; });
        await page.goBack();
        expect(page.url(), "Back goes to the entry before the place link, not the dead place or a Nearby entry").toBe("about:blank");
      });
    }
  });

  test("a selected cow that a refresh moves out of reach is left for Nearby, and one still in reach stays", async ({ page }) => {
    await openWithFarData(page);
    const moveCow = (longitude) => page.evaluate((lon) => {
      applyCowData([{ serialNo: "ZQNEAR-COW", type: "cattle", latitude: 51.666, longitude: lon, point: projectLonLat(lon, 51.666) }], [], Date.now(), { persist: false });
    }, longitude);
    await page.evaluate(() => { const cow = state.cows.find((entry) => entry.serialNo === "ZQNEAR-COW"); state.selected = { type: "cow", item: cow }; showCowDetails(cow, 0); });
    expect(await page.evaluate(() => state.selected && state.selected.type)).toBe("cow");
    // A cow has no route of its own (the address stays the Nearby one), so there is no dead address to start from:
    // the leave must still add no history entry and leave the Nearby address.
    const historyLength = await page.evaluate(() => history.length);
    await moveCow(0.047);
    expect(await page.evaluate(() => state.selected && state.selected.item.longitude), "still in reach: stays, with its new position").toBe(0.047);
    await moveCow(0.5);
    await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
    expect(await page.evaluate(() => `${location.pathname}${location.hash}`)).toBe("/nearby");
    expect(await page.evaluate(() => history.length), "no history entry was added").toBe(historyLength);
  });

  test("a selected pond or stream that is dropped is left for Nearby", async ({ page }) => {
    await openWithFarData(page);
    await expect.poll(() => page.evaluate(() => state.waterFeatures.length > 0), { timeout: 60000 }).toBe(true);
    const historyLength = await page.evaluate(() => history.length);
    await page.evaluate(() => {
      const water = state.waterFeatures[0];
      state.selected = { type: "water", item: water };
      showWaterDetails(water, 0);
      water.point = projectLonLat(0.5, 51.66);
      pruneBeyondMapReach();
      pruneBeyondMapReach({ lines: true });
    });
    await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
    expect(await page.evaluate(() => `${location.pathname}${location.hash}`)).toBe("/nearby");
    expect(await page.evaluate(() => history.length), "no history entry").toBe(historyLength);
  });

  test("a selected tree or place that is dropped is left for Nearby", async ({ page }) => {
    await openWithFarData(page);
    const historyLength = await page.evaluate(() => history.length);
    for (const kind of ["tree", "landmark"]) {
      await page.evaluate((type) => {
        const item = type === "tree" ? state.trees[0] : state.landmarks.find((place) => place.name === "Zqtest Near Hut");
        state.selected = { type, item };
        if (type === "tree") showTreeDetails(item, 0);
        else showLandmarkDetails(item, 0);
        item.point = projectLonLat(0.5, 51.66);
        pruneBeyondMapReach();
      }, kind);
      await expect.poll(() => page.evaluate(() => state.selected == null), { message: kind }).toBe(true);
      expect(await page.evaluate(() => `${location.pathname}${location.hash}`), kind).toBe("/nearby");
      expect(await page.evaluate(() => history.length), `${kind}: no history entry`).toBe(historyLength);
    }
  });

  test("the first-run setup stays open when the place behind it turns out to be off the map", async ({ page }) => {
    await page.context().route("**/www.googletagmanager.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
    await page.addInitScript(() => localStorage.setItem("ff-motion-v1", "declined"));
    await page.route("**/api/cows**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(cowPayload) }));
    await page.route("**/data/local-landmarks-misc.geojson", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.features.push(hut("Zqtest Far Hut", 0.5, 51.66));
      await route.fulfill({ response, json: data });
    });
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/epping-forest-land.geojson", async (route) => { await gate; await route.continue(); });
    await denyGeolocationUnlessGranted(page);
    await page.goto(placeLink("Zqtest Far Hut"));
    await page.waitForFunction(() => state.dataLoaded === true && state.landmarks.some((place) => place.name === "Zqtest Far Hut"));
    await page.evaluate(() => openFiltersScreen());
    await expect.poll(() => page.evaluate(() => mapSetupModalActive())).toBe(true);
    // The dialog sits over the place the link opened: select it and put its address back, as it was when the link loaded.
    await page.evaluate((link) => {
      state.selected = { type: "landmark", item: state.landmarks.find((place) => place.name === "Zqtest Far Hut") };
      history.replaceState(history.state, "", link);
    }, placeLink("Zqtest Far Hut"));
    expect(await page.evaluate(() => location.hash)).toContain("Zqtest");
    const historyLength = await page.evaluate(() => history.length);
    release();
    await outlineLoaded(page);
    await expect.poll(() => page.evaluate(() => state.selected == null)).toBe(true);
    expect(await page.evaluate(() => mapSetupModalActive()), "the setup dialog is still open").toBe(true);
    expect(await page.evaluate(() => els.inspector.classList.contains("nearby-overview")), "Nearby is behind the dialog").toBe(true);
    expect(await page.evaluate(() => `${location.pathname}${location.hash}`), "the dead place address is replaced").toBe("/nearby/filter");
    expect(await page.evaluate(() => history.length), "no history entry was added").toBe(historyLength);
  });
});

