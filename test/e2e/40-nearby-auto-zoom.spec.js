// @ts-check
// Nearby's auto zoom: the camera frames you plus the five nearest rows, stops as soon as the reader
// zooms the map by hand (pinch, wheel, trackpad), and a "Zoom to nearest N" button on the map brings
// it back. A drag alone is not a zoom: the anchored map still slides back.
const { test, expect } = require("@playwright/test");
const {
  skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForNearbyDataLanded,
} = require("./helpers");

// Inside the forest, with trees, cows and places around.
const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

test.use({
  reducedMotion: "no-preference",
  geolocation: FOREST_LOCATION,
  permissions: ["geolocation"],
});

async function openNearby(page, { suppressAdventure = true } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure });
  await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
  await waitForNearbyDataLanded(page);
  await expect(page.locator(".nearest-list .nearest-item").first()).toBeVisible();
  // The permission card floats over the top of the map and would take the gestures below.
  await page.evaluate(() => {
    for (const id of ["consentBanner", "locationInviteBanner", "adventureBanner"]) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
  });
  await waitForUiToSettle(page);
}

// Replaces the trees with a known set at the given distances from you (spread round the compass), so
// the five nearest rows are exactly where the test says, and refits the camera to them.
async function seedTrees(page, metresList) {
  await page.evaluate((metres) => {
    const origin = nearbyOrigin();
    state.trees = metres.map((m, i) => {
      const angle = i * 2.1;
      const latitude = origin.latitude + (m * Math.cos(angle)) / 111320;
      const longitude = origin.longitude + (m * Math.sin(angle)) / (111320 * Math.cos(origin.latitude * Math.PI / 180));
      return {
        id: `seed-${i}`, recordNumber: `${99000 + i}`, tagNumber: `${99000 + i}`, commonName: "Seed oak",
        latitude, longitude, point: projectLonLat(longitude, latitude),
      };
    });
    state.cows = [];
    state.landmarks = [];
    setOverviewFilters(["trees"], { persist: false });
    selectOverview();
    ensureOverviewTargetsVisible({ animate: false, force: true });
  }, metresList);
  await waitForUiToSettle(page);
}

// Where the five nearest rows sit against the part of the map the sheet leaves visible.
async function framing(page) {
  return page.evaluate(() => {
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const radius = walkingDistanceToMetres(state.walkingDistanceMinutes);
    const origin = nearbyOrigin();
    const rows = overviewItemsForActiveFilter()
      .filter((entry) => !entry.outOfRadius && entry.metres <= radius)
      .sort((a, b) => a.metres - b.metres)
      .slice(0, 5);
    const user = worldToScreen(origin.point);
    const shown = rows.map((entry) => ({ ...worldToScreen(nearestFitPointForEntry(entry, origin.point)) }));
    const inside = (s) => s.x >= rect.x && s.x <= rect.x + rect.width && s.y >= rect.y && s.y <= rect.y + rect.height;
    const ringPx = walkingRadiusWorldUnits() * state.viewport.scale;
    return {
      total: rows.length,
      visible: shown.filter(inside).length,
      farthestPx: Math.max(0, ...shown.map((s) => Math.hypot(s.x - user.x, s.y - user.y))),
      halfVisiblePx: Math.min(rect.width, rect.height) / 2,
      ringPx,
      scale: state.viewport.scale,
    };
  });
}

async function dragMap(page) {
  const box = await page.locator("#mapCanvas").boundingBox();
  if (!box) throw new Error("map canvas has no box");
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(from.x - i * 12, from.y + i * 8);
  await page.mouse.up();
}

// A scroll-wheel zoom over the map: on Nearby it resizes the ring, which is the reader taking the zoom.
async function wheelZoom(page, deltaY) {
  await page.evaluate((delta) => {
    const rect = els.canvas.getBoundingClientRect();
    els.canvas.dispatchEvent(new WheelEvent("wheel", {
      deltaY: delta, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.2, bubbles: true, cancelable: true,
    }));
  }, deltaY);
}

const zoomButton = (page) => page.getByRole("button", { name: /^Zoom to nearest/ });

test.describe("Nearby auto zoom", () => {
  test("Nearby opens on the five-row frame once its data has landed, with no action from the reader", async ({ page }) => {
    await openNearby(page);
    // What a fit made now frames is the five-row frame; the camera the app opened on must already be there.
    const ratio = await page.evaluate(() => {
      const opened = state.viewport.scale;
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
      return opened / state.viewport.scale;
    });
    expect(ratio, "the opening camera is the five-row frame, not the walking ring").toBeGreaterThan(0.97);
    expect(ratio).toBeLessThan(1.03);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("data that lands after the reader has zoomed leaves their camera alone", async ({ page }) => {
    await openNearby(page);
    await wheelZoom(page, 200);
    await expect(zoomButton(page)).toBeVisible();
    await waitForUiToSettle(page);
    const moved = await page.evaluate(() => {
      const before = { ...state.viewport };
      // Late data: the nearest rows change, as when more of the forest's data or the cows arrive.
      state.trees = state.trees.slice(0, Math.max(1, Math.floor(state.trees.length / 2)));
      selectOverview();
      noteNearbyDataLanded();
      return { scale: state.viewport.scale / before.scale, dx: state.viewport.tx - before.tx, dy: state.viewport.ty - before.ty };
    });
    expect(moved.scale).toBeCloseTo(1, 6);
    expect(moved.dx).toBeCloseTo(0, 3);
    expect(moved.dy).toBeCloseTo(0, 3);
  });

  test("the five nearest rows, 60 to 120 m away, fill the visible map and the drawn ring lies outside it", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [120, 60, 100, 80, 90, 200, 260, 300]);
    const shown = await framing(page);
    expect(shown.total).toBe(5);
    expect(shown.visible, "all five rows are in view").toBe(5);
    // Tight: the farthest of the five sits well out towards the edge, not huddled in the middle.
    expect(shown.farthestPx).toBeGreaterThan(shown.halfVisiblePx * 0.5);
    // The 5-minute ring (about 417 m) is several times the five rows' reach, so its edge is off screen.
    expect(shown.ringPx).toBeGreaterThan(shown.halfVisiblePx * 1.5);
  });

  test("the view never zooms tighter than about 90 m across, however close the rows are", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [5, 8, 10, 12, 15, 20]);
    const metresAcross = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      return (Math.min(rect.width, rect.height) / state.viewport.scale) * metresPerWorldUnit(nearbyOrigin().latitude);
    });
    expect(metresAcross).toBeGreaterThanOrEqual(85);
    expect(metresAcross, "but it is still a tight frame, nothing like the whole ring").toBeLessThan(250);
  });

  test("turning the heading round leaves the framing alone with six or more candidates", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 110, 120, 130]);
    const scales = await page.evaluate(() => {
      const out = [];
      for (const heading of [0, 90, 180, 270]) {
        state.compassHeading = heading;
        state.compassHeadingTarget = heading;
        state.renderedNavigationHeading = heading;
        stopViewportAnimation();
        ensureOverviewTargetsVisible({ animate: false, force: true });
        out.push(state.viewport.scale);
      }
      return out;
    });
    for (const scale of scales) expect(scale / scales[0]).toBeCloseTo(1, 3);
  });

  test("the Zoom to nearest button is absent on a fresh Nearby", async ({ page }) => {
    await openNearby(page);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("a drag alone does not offer the button: the anchored map slides back", async ({ page }) => {
    await openNearby(page);
    await dragMap(page);
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("a tap on the map is not a gesture and leaves auto zoom on", async ({ page }) => {
    await openNearby(page);
    const box = await page.locator("#mapCanvas").boundingBox();
    if (!box) throw new Error("map canvas has no box");
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.15);
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("zooming by hand offers Zoom to nearest 5, its first tick does not jump the scale, and the button restores the frame", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150, 200, 250]);
    const framed = await framing(page);
    // First tick: one small wheel step, then an immediate forced refit. The camera must carry on from
    // the scale it had rather than jumping out to the ring.
    const jump = await page.evaluate(() => {
      const before = state.viewport.scale;
      const rect = els.canvas.getBoundingClientRect();
      els.canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaY: 1, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.2, bubbles: true, cancelable: true,
      }));
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
      return state.viewport.scale / before;
    });
    expect(jump).toBeGreaterThan(0.97);
    expect(jump).toBeLessThan(1.03);
    await expect(zoomButton(page)).toBeVisible();
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 5");
    // Zoom well out, then take the button.
    await wheelZoom(page, 300);
    await waitForUiToSettle(page);
    expect((await framing(page)).scale).toBeLessThan(framed.scale * 0.8);
    await zoomButton(page).click();
    await expect(zoomButton(page)).toBeHidden();
    await waitForUiToSettle(page);
    const after = await framing(page);
    expect(after.visible).toBe(after.total);
    expect(after.scale / framed.scale).toBeGreaterThan(0.9);
    expect(after.scale / framed.scale).toBeLessThan(1.1);
  });

  test("browsing a spot and returning to your own position leaves auto zoom on, with no button", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    const framed = await framing(page);
    await page.evaluate(() => {
      const origin = nearbyOrigin();
      const latitude = origin.latitude + 0.004;
      setNearbyAnchor(latitude, origin.longitude, projectLonLat(origin.longitude, latitude));
    });
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
    await page.locator("[data-action='reset-nearby-anchor']").click();
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
    expect(await page.evaluate(() => state.nearbyAutoZoomOff), "browsing did not end auto zoom").toBe(false);
    const after = await framing(page);
    expect(after.visible).toBe(after.total);
    expect(after.scale / framed.scale).toBeGreaterThan(0.9);
    expect(after.scale / framed.scale).toBeLessThan(1.1);
  });

  test("a wheel zoom made while browsing still offers the button after returning to your own position", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      const origin = nearbyOrigin();
      const latitude = origin.latitude + 0.004;
      setNearbyAnchor(latitude, origin.longitude, projectLonLat(origin.longitude, latitude));
    });
    await waitForUiToSettle(page);
    await wheelZoom(page, 100);
    await waitForUiToSettle(page);
    await page.locator("[data-action='reset-nearby-anchor']").click();
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeVisible();
  });

  test("under 3D tilt a wheel zoom does not offer the button until the phone is lowered", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      state.map3dEnabled = true;
      state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
      state.tiltBetaTarget = 60; state.tiltBetaSmoothed = 60;
      state.compassLastEventAt = performance.now();
      window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    });
    await expect.poll(() => page.evaluate(() => tiltActive())).toBe(true);
    await wheelZoom(page, 100);
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
    await page.evaluate(() => { state.tiltBetaTarget = 0; state.tiltBetaSmoothed = 0; requestDraw(); });
    await expect.poll(() => page.evaluate(() => tiltActive())).toBe(false);
    await expect(zoomButton(page)).toBeVisible();
  });

  test("the button names how many rows it will frame when fewer than five are in the radius", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 90, 120]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 3");
    await seedTrees(page, [60]);
    await expect(zoomButton(page)).toHaveText("Zoom to nearest");
  });

  test("the button is a real button with a 44px touch target", async ({ page }) => {
    await openNearby(page);
    await wheelZoom(page, 100);
    const button = zoomButton(page);
    await expect(button).toBeVisible();
    // Measure the settled button, not its 180ms entrance.
    await waitForUiToSettle(page);
    expect(await button.evaluate((el) => el.tagName)).toBe("BUTTON");
    const box = await button.boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
    expect(box && box.width).toBeGreaterThanOrEqual(44);
    const viewport = page.viewportSize();
    expect(box && box.x).toBeGreaterThanOrEqual(0);
    expect(box && viewport && box.x + box.width).toBeLessThanOrEqual((viewport && viewport.width) || 0);
  });

  test("from the keyboard, activating the button puts focus on the Nearby heading and says what happened", async ({ page }) => {
    await openNearby(page);
    await wheelZoom(page, 100);
    const button = zoomButton(page);
    await expect(button).toBeVisible();
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toBeFocused();
    await expect(page.locator("#nearbyZoomStatus")).toHaveText(/^Zoomed to the nearest/);
  });

  test("returning to Nearby from Settings turns auto zoom on again", async ({ page }) => {
    await openNearby(page);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    await page.locator("#settingsToggle").click();
    await expect(zoomButton(page)).toBeHidden();
    await page.locator("#nearbyToggle").click();
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("tapping Nearby while on it counts as a fresh visit", async ({ page }) => {
    await openNearby(page);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    await page.locator("#nearbyToggle").click();
    await expect(zoomButton(page)).toBeHidden();
  });

  test("changing the filters is one camera move, not several", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    const moves = await page.evaluate(async () => {
      let count = 0;
      const original = window.moveCamera;
      window.moveCamera = function counted(...args) {
        const result = original.apply(this, args);
        if (result !== "ignored") count += 1;
        return result;
      };
      setOverviewFilters(["trees", "cows"], { persist: false });
      await new Promise((resolve) => setTimeout(resolve, 900));
      window.moveCamera = original;
      return count;
    });
    expect(moves).toBeLessThanOrEqual(1);
  });

  test("moving the browse point keeps its slide: the camera is not also animated", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    const result = await page.evaluate(() => {
      let moves = 0;
      const original = window.moveCamera;
      window.moveCamera = function counted(...args) { moves += 1; return original.apply(this, args); };
      const origin = nearbyOrigin();
      const latitude = origin.latitude + 0.002;
      const longitude = origin.longitude;
      const scaleBefore = state.viewport.scale;
      setNearbyAnchor(latitude, longitude, projectLonLat(longitude, latitude));
      const slide = Boolean(state.nearbyOriginTransition);
      prepareCanvasForDraw();
      window.moveCamera = original;
      return { moves, slide, anchored: Boolean(state.nearbyAnchor), scaleRatio: state.viewport.scale / scaleBefore };
    });
    expect(result.anchored).toBe(true);
    expect(result.slide, "the browse-origin slide runs").toBe(true);
    expect(result.moves, "and nothing starts a camera tween on top of it").toBe(0);
    expect(result.scaleRatio, "the zoom the reader had is the zoom they keep").toBeGreaterThan(0.97);
    expect(result.scaleRatio).toBeLessThan(1.03);
  });

  test("with reduced motion the button cuts to the frame instead of easing", async ({ browser }) => {
    const context = await browser.newContext({
      reducedMotion: "reduce", geolocation: FOREST_LOCATION, permissions: ["geolocation"],
    });
    const page = await context.newPage();
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 300);
    await waitForUiToSettle(page);
    await zoomButton(page).click();
    // Cut, not eased: the nearest five are in view as soon as the click returns.
    const shown = await framing(page);
    expect(shown.visible).toBe(shown.total);
    await context.close();
  });
});

test.describe("Nearby auto zoom snapshots", () => {
  test.use({ reducedMotion: "reduce" });

  test("snapshot: Nearby, free view with zoom button", async ({ page }) => {
    await openNearby(page, { suppressAdventure: true });
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 5");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-free-view-zoom-button.png", { fullPage: false });
  });
});
