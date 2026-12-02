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
      for (const marker of buildActiveMapMarkers(worldToScreen, false)) {
        if (marker.items.length !== 1 || !outside.has(marker.items[0])) continue;
        const { x, y } = marker.screenPt;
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

  test("a second finger ends free pan and leaves the pins to the zoom gesture", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, 120, 60);
    await waitForPanSettled(page);
    await page.evaluate(() => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      const fire = (type, id, dx) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.3,
        bubbles: true, cancelable: true, pointerType: "touch",
      }));
      fire("pointerdown", 5001, -40);
      fire("pointerdown", 5002, 40);
      fire("pointermove", 5002, 70);
      fire("pointerup", 5002, 70);
      fire("pointerup", 5001, -40);
    });
    expect(await page.evaluate(() => state.freePan)).toBe(false);
    await expect.poll(() => page.evaluate(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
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

  test("a wheel step resizes the radius and ends free pan", async ({ page }) => {
    const box = await openNearby(page);
    await dragMap(page, box, -Math.round(box.width * 0.35), 30);
    await waitForPanSettled(page);
    const before = await page.evaluate(() => state.walkingDistanceMinutes);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.25);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate(() => state.freePan)).toBe(false);
    expect(await page.evaluate(() => state.panReach)).toBeNull();
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).not.toBe(before);
    await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();
    await expect.poll(() => page.evaluate(() => state.wheelRadiusSettleTimer == null && !markerGroupingPaused() && mapPinFadeOpacity() === 1)).toBe(true);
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
    const sample = (now) => {
      const heading = state.renderedNavigationHeading;
      if (Number.isFinite(heading) && Number.isFinite(window.__heading.last)) {
        const step = angle(heading, window.__heading.last);
        // Degrees per millisecond, so a slow frame is not read as a step. The eases here peak near 0.8.
        window.__heading.maxRate = Math.max(window.__heading.maxRate, step / Math.max(1, now - window.__heading.at));
        if (step > 0.5) window.__heading.between += 1;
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
