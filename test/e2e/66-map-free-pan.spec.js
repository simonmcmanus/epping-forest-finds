// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, tapCanvasPoint } = require("./helpers");

// Free pan: on the Nearby map, a drag moves the map and it stays where the finger left it (no
// easing home). A recentre button appears for the way back, the pins are paused while the map is
// moving, and once it has settled they are drawn for what is on screen, past the walking radius.
// js/nav.js (beginFreePan, settlePan, recentreMap), js/renderer.js (buildFullNearbyIconLookup).
const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

async function openNearby(page, { headingUp = false } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  if (headingUp) {
    await page.evaluate(() => {
      state.compassHeading = 90;
      state.compassHeadingTarget = 90;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport({ force: true });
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

const userOnScreen = (page) => page.evaluate(() => {
  const p = worldToScreen(state.userLocation.point);
  return { x: p.x, y: p.y };
});

// Presses on the map, drags by (dx, dy) in CSS pixels and lets go.
async function dragMap(page, box, dx, dy, { release = true } = {}) {
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
  if (release) await page.mouse.up();
}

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
    expect(total, "the tree budget still bounds what is drawn").toBeLessThanOrEqual(400);
  });

  test("free pan leaves the walking ring, the Nearby list and the URL alone", async ({ page }) => {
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
    const findTarget = () => page.evaluate(() => {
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
        // A finger lands on the nearest thing within reach: only a pin with clear ground around it is a fair target.
        if (markers.some((other) => other !== marker && Math.hypot(other.screenPt.x - x, other.screenPt.y - y) < 90 * dpr)) continue;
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
    });
    let found = await findTarget();
    // None happens to be clear of the sheet: pan the nearest one to the middle of the open map.
    for (let attempt = 0; attempt < 3 && !found.target && found.nearest; attempt += 1) {
      await dragMap(page, box, found.nearest.dx, found.nearest.dy);
      await waitForPanSettled(page);
      found = await findTarget();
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
      const centre = unprojectPoint(screenToWorld(state.canvasLogicalWidth / 2, state.canvasLogicalHeight / 2));
      return distanceMetres(centre.latitude, centre.longitude, state.panReach.latitude, state.panReach.longitude);
    });
    expect(centred, "the reach is centred on where the map settled").toBeLessThan(50);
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
  test.use({ reducedMotion: "no-preference" });

  // Samples, every frame, the largest one-frame change of the drawn heading and how many frames showed
  // an in-between heading.
  const startHeadingSampler = (page) => page.evaluate(() => {
    const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    window.__heading = { last: state.renderedNavigationHeading, at: performance.now(), maxRate: 0, between: 0 };
    const history = [];
    const sample = (now) => {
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
    });
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    expect(await pinsBeyondRing(page)).toBeGreaterThan(0);
    await turnPhone(page);
    await startHeadingSampler(page);
    await page.evaluate(() => { window.__painted.length = 0; });
    await page.locator("#inspectorBody .nearest-item").first().click();
    const outgoing = await page.evaluate(() => {
      const lookup = state.selectionTransition.outgoingIconLookup;
      return lookup ? lookup.outOfRadius.size : -1;
    });
    expect(outgoing, "the outgoing set is the pan-reach set the reader was looking at").toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => state.selected?.type ?? null)).not.toBeNull();
    await waitForUiToSettle(page);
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
  test.use({ reducedMotion: "reduce" });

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
    for (let i = 0; i < 80; i += 1) {
      await page.mouse.wheel(0, 300);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      if (await page.evaluate(() => state.viewport.scale / state.fitScale < 0.66)) break;
    }
    await expect.poll(() => page.evaluate(() => state.zoomChase == null), { timeout: 40000 }).toBe(true);
    const low = await page.evaluate(() => state.viewport.scale / state.fitScale);
    expect(low).toBeGreaterThanOrEqual(0.6499);
    expect(low).toBeLessThanOrEqual(0.6501);
    expect(await page.evaluate(() => state.freePan)).toBe(true);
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
    const margin = 80 * dpr;
    const open = bestVisibleCanvasRect();
    const groups = buildActiveMapMarkers(worldToScreen, false)
      .filter((m) => m.items.length > 1 && m.screenPt.x > open.x + margin && m.screenPt.y > open.y + margin
        && m.screenPt.x < open.x + open.width - margin && m.screenPt.y < open.y + open.height - margin)
      .sort((a, b) => b.items.length - a.items.length);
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
      const together = await markersHolding(page, group.ids);
      const key = await page.evaluate(() => panReachKey());
      if (input === "pinch") {
        await page.evaluate((at) => {
          els.canvas.setPointerCapture = () => {};
          els.canvas.releasePointerCapture = () => {};
          const fire = (type, id, dx) => els.canvas.dispatchEvent(new PointerEvent(type, {
            pointerId: id, clientX: at.x + dx, clientY: at.y, bubbles: true, cancelable: true, pointerType: "touch",
          }));
          fire("pointerdown", 7001, -20); fire("pointerdown", 7002, 20);
          for (let step = 1; step <= 6; step += 1) { fire("pointermove", 7001, -20 - step * 25); fire("pointermove", 7002, 20 + step * 25); }
          fire("pointerup", 7002, 170); fire("pointerup", 7001, -170);
        }, group.at);
      } else {
        await page.evaluate((at) => {
          const fire = (type, scale) => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.assign(event, { scale, clientX: at.x, clientY: at.y });
            els.canvas.dispatchEvent(event);
          };
          fire("gesturestart", 1); fire("gesturechange", 4); fire("gestureend", 4);
        }, group.at);
      }
      await waitForPanSettled(page, key);
      const split = await markersHolding(page, group.ids);
      expect(split.length, "more, smaller groups once the zoom has settled").toBeGreaterThan(together.length);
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


// While the phone is pitched into 3D, taking the map with a drag eases it back to flat 2D and the
// Recentre map button brings the live pitch back.
const pitchDevice = (page, beta, alpha) => page.evaluate(({ b, a }) => {
  const event = new Event("deviceorientation");
  event.beta = b;
  if (a != null) { event.alpha = a; event.absolute = true; }
  window.dispatchEvent(event);
}, { b: beta, a: alpha });
const tiltDeg = (page) => page.evaluate(() => { draw(); return state.renderedTiltRotateXDeg || 0; });
// Waits until the tilt has stopped changing and returns it.
async function settledTilt(page) {
  let last = -1;
  await expect.poll(async () => {
    const now = await tiltDeg(page);
    const still = Math.abs(now - last) < 0.01;
    last = now;
    return still;
  }, { timeout: 15000, intervals: [250] }).toBe(true);
  return last;
}
const viewportNow = (page) => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));

test.describe("Free pan, flattening a tilted map", () => {
  test.use({ reducedMotion: "no-preference" });

  for (const withHeading of [false, true]) {
    test(`a drag eases the tilt flat and the Recentre button eases it back (${withHeading ? "heading known" : "pitch only"})`, async ({ page }) => {
      const box = await openNearby(page);
      await pitchDevice(page, 60, withHeading ? 40 : undefined);
      await expect.poll(() => tiltDeg(page)).toBeGreaterThan(5);
      const tilted = await settledTilt(page);

      await dragMap(page, box, 60, 40);
      const button = page.getByRole("button", { name: "Recentre map" });
      await expect(button).toBeVisible();
      await expect.poll(() => tiltDeg(page)).toBeLessThan(0.5);
      await waitForPanSettled(page);

      await button.click();
      await expect(button).toBeHidden();
      await expect.poll(() => tiltDeg(page), { timeout: 15000 }).toBeGreaterThan(tilted - 0.5);
      expect(await settledTilt(page)).toBeCloseTo(tilted, 0);
    });
  }

  test("the Recentre button lands the camera on the framing of the live tilt, with no shift as the tilt returns", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await pitchDevice(page, 60);
    await expect.poll(() => tiltDeg(page)).toBeGreaterThan(5);
    const tilted = await settledTilt(page);
    // The framing this tilt asks for, solved at rest.
    const reference = await page.evaluate(() => {
      stopViewportAnimation();
      for (let i = 0; i < 3; i += 1) { alignHeadingUpNavigationViewport({ force: true }); draw(); }
      return { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
    });
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    await expect.poll(() => tiltDeg(page)).toBeLessThan(0.5);
    await page.getByRole("button", { name: "Recentre map" }).click();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null)).toBe(true);
    const landed = await viewportNow(page);
    expect(await settledTilt(page)).toBeCloseTo(tilted, 0);
    const later = await viewportNow(page);
    for (const [name, got] of [["landing", landed], ["after the tilt returned", later]]) {
      expect(Math.abs(got.scale / reference.scale - 1), `scale ${name}`).toBeLessThan(0.02);
      expect(Math.abs(got.tx - reference.tx), `tx ${name}`).toBeLessThan(3);
      expect(Math.abs(got.ty - reference.ty), `ty ${name}`).toBeLessThan(3);
    }
  });

  test("a forced animated refit (radius or filter change) from a tilted free pan lands on the framing of the live tilt", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await pitchDevice(page, 60);
    await expect.poll(() => tiltDeg(page)).toBeGreaterThan(5);
    const tilted = await settledTilt(page);
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    await expect.poll(() => tiltDeg(page)).toBeLessThan(0.5);
    // The camera's destination as first set: a later retarget would show as the map shifting mid-move.
    const first = await page.evaluate(() => {
      alignHeadingUpNavigationViewport({ animate: true, force: true, durationMs: 400 });
      const to = state.viewportAnimationTo;
      return to ? { scale: to.scale, tx: to.tx, ty: to.ty } : null;
    });
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !selectionCameraTransitionActive())).toBe(true);
    const landed = await viewportNow(page);
    expect(await settledTilt(page)).toBeCloseTo(tilted, 0);
    const later = await viewportNow(page);
    // The framing the refit asks for at the pitch the phone holds, solved at rest.
    const reference = await page.evaluate(() => {
      stopViewportAnimation();
      for (let i = 0; i < 3; i += 1) { alignHeadingUpNavigationViewport({ force: true }); draw(); }
      return { scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty };
    });
    for (const [name, got] of [["first destination", first], ["landing", landed], ["after the tilt returned", later]]) {
      expect(got, name).not.toBeNull();
      expect(Math.abs(got.scale / reference.scale - 1), `scale ${name}`).toBeLessThan(0.02);
      expect(Math.abs(got.tx - reference.tx), `tx ${name}`).toBeLessThan(3);
      expect(Math.abs(got.ty - reference.ty), `ty ${name}`).toBeLessThan(3);
    }
  });

  test("panning again right after Recentre ends flat, with the button shown and nothing stuck", async ({ page }) => {
    const box = await openNearby(page);
    await pitchDevice(page, 60);
    await expect.poll(() => tiltDeg(page)).toBeGreaterThan(5);
    await settledTilt(page);
    await dragMap(page, box, 60, 40);
    const button = page.getByRole("button", { name: "Recentre map" });
    await expect(button).toBeVisible();
    await button.click();
    // Still inside the return: the tilt has not landed yet.
    await expect.poll(() => page.evaluate(() => state.tiltReleasing || state.viewportAnimationTo != null)).toBe(true);
    await dragMap(page, box, -50, 30);
    await expect(button).toBeVisible();
    await expect.poll(() => tiltDeg(page)).toBeLessThan(0.5);
    await waitForPanSettled(page);
    expect(await tiltDeg(page)).toBeLessThan(0.5);
    await button.click();
    await expect(button).toBeHidden();
    await expect.poll(() => tiltDeg(page), { timeout: 15000 }).toBeGreaterThan(5);
  });

  test("in heading-up the tilt returns on Recentre without a single-frame step", async ({ page }) => {
    const box = await openNearby(page, { headingUp: true });
    await pitchDevice(page, 60);
    await expect.poll(() => tiltDeg(page)).toBeGreaterThan(5);
    await settledTilt(page);
    await dragMap(page, box, -150, -60);
    await waitForPanSettled(page);
    await expect.poll(() => tiltDeg(page)).toBeLessThan(0.5);
    // Every frame: the eased phone pitch (beta) and the tilt angle it maps to. Read live rather than from the
    // last painted frame, so a skipped paint on a slow frame cannot fold two frames of easing into one step.
    await page.evaluate(() => {
      window.__tilt = { frames: [], run: true };
      const sample = () => { window.__tilt.frames.push({ beta: state.tiltBetaSmoothed, deg: tiltRotateXDeg(), goal: tiltBetaGoal() }); if (window.__tilt.run) requestAnimationFrame(sample); };
      requestAnimationFrame(sample);
    });
    await page.getByRole("button", { name: "Recentre map" }).click();
    await settledTilt(page);
    const result = await page.evaluate(() => {
      window.__tilt.run = false;
      // The steepest the tilt angle can be per degree of pitch, measured from the tilt curve itself.
      const keep = state.tiltBetaSmoothed;
      let slope = 0;
      let last = null;
      for (let beta = 0; beta <= 90; beta += 0.25) {
        state.tiltBetaSmoothed = beta;
        const deg = tiltRotateXDeg();
        if (last != null) slope = Math.max(slope, Math.abs(deg - last) / 0.25);
        last = deg;
      }
      state.tiltBetaSmoothed = keep;
      return { frames: window.__tilt.frames, slope };
    });
    // The pitch eases at rate 4 with each frame's step capped at 0.05s (so at most 1 - e^-0.2 of the way to the
    // goal): bound the pitch step by that, then map it through the steepest tilt-per-pitch slope. A whole tilt
    // arriving in one frame (when the heading ease ends) is far beyond it.
    const stepCap = 1 - Math.exp(-4 * 0.05);
    const worst = result.frames.slice(1).map((f, i) => {
      const before = result.frames[i];
      const betaAllowed = Math.abs(before.goal - before.beta) * stepCap * 1.25 + 0.5;
      return Math.abs(f.deg - before.deg) - (betaAllowed * result.slope * 1.1 + 2);
    });
    expect(Math.max(...worst), "one-frame tilt change beyond what the pitch ease allows (degrees)").toBeLessThan(0);
    expect(Math.max(...result.frames.map((f) => f.deg)), "the tilt did come back").toBeGreaterThan(5);
  });
});

test.describe("Free pan, flattening a tilted map under reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("a drag flattens the tilt at once and the Recentre button restores it at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const box = await openNearby(page);
    await pitchDevice(page, 60);
    await expect.poll(() => tiltDeg(page)).toBeGreaterThan(5);
    const tilted = await settledTilt(page);
    await dragMap(page, box, 60, 40);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeVisible();
    // No ease: flat by the next frames.
    await waitForFrames(page, 2);
    expect(await tiltDeg(page)).toBeLessThan(0.5);
    await page.getByRole("button", { name: "Recentre map" }).click();
    await waitForFrames(page, 2);
    expect(await tiltDeg(page)).toBeCloseTo(tilted, 0);
  });
});
