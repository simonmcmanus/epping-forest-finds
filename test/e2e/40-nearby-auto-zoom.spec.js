// @ts-check
// Nearby's auto zoom: the camera frames you plus the five nearest rows, stops as soon as the reader
// zooms the map by hand (pinch, wheel, trackpad), and a "Zoom to nearest N" button on the map brings
// it back. A drag alone is not a zoom: the anchored map still slides back.
const { test, expect } = require("@playwright/test");
const {
  skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, waitForNearbyDataLanded, tapCanvasPoint, waitForSelectionCameraSettled, holdRingFraming,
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
    // Full 3D does not draw a row behind you (isBehindTiltHeading is false whenever the phone is flat).
    const shown = rows.map((entry) => nearestFitPointForEntry(entry, origin.point))
      .filter((point) => !isBehindTiltHeading(point))
      .map((point) => ({ ...worldToScreen(point) }));
    const inside = (s) => s.x >= rect.x && s.x <= rect.x + rect.width && s.y >= rect.y && s.y <= rect.y + rect.height;
    const ringPx = walkingRadiusWorldUnits() * state.viewport.scale;
    return {
      total: shown.length,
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
  // The wheel glides the ring to its target and settles a moment after the last event: a spec that goes on to use
  // the button must not do so while that is still running (it would take the zoom again).
  await page.waitForFunction(() => !zoomGestureLive() && state.wheelRadiusSettleTimer == null);
}

// A tight group of three about 100 m out among single trees; returns the badge's tap point. At the default frame the
// nearest five are numbered dots, never in a badge, so the group is only a badge on the zoomed-out view ({ ring: true }:
// the zoom taken by hand, for the tests about groups, browse and Back); a test that needs the default frame uses
// seedGroupBeyondTheFive instead.
async function seedGroupAndFindBadge(page, { ring = false } = {}) {
  await page.evaluate(() => {
    const origin = nearbyOrigin();
    const mk = (north, east, i) => {
      const latitude = origin.latitude + north / 111320;
      const longitude = origin.longitude + east / (111320 * Math.cos(origin.latitude * Math.PI / 180));
      return { id: `g-${i}`, recordNumber: `${96000 + i}`, tagNumber: `${96000 + i}`, commonName: "Group oak", latitude, longitude, point: projectLonLat(longitude, latitude) };
    };
    state.trees = [[100, 0], [101, 1], [102, 0], [-70, 60], [-60, -70], [30, 90]].map(([n, e], i) => mk(n, e, i));
    state.cows = []; state.landmarks = [];
    setOverviewFilters(["trees"], { persist: false });
    selectOverview();
    ensureOverviewTargetsVisible({ animate: false, force: true });
  });
  await waitForUiToSettle(page);
  if (ring) await holdRingFraming(page);
  return findGroupBadge(page);
}

// The default frame with a group badge on it: the nearest five stand within 15 m of you (dots, on the 45 m floor frame) and
// a tight group of three stands beyond them, in the top-right corner of the visible map, outside the frame's circle but on
// screen. Returns the badge's tap point.
async function seedGroupBeyondTheFive(page) {
  await page.evaluate(() => {
    const origin = nearbyOrigin();
    const at = (north, east) => {
      const latitude = origin.latitude + north / 111320;
      const longitude = origin.longitude + east / (111320 * Math.cos(origin.latitude * Math.PI / 180));
      return { latitude, longitude, point: projectLonLat(longitude, latitude) };
    };
    const tree = (i, spot) => ({ id: `g-${i}`, recordNumber: `${96000 + i}`, tagNumber: `${96000 + i}`, commonName: "Group oak", ...spot });
    const near = [[6, 0], [0, 7], [-8, 0], [0, -9], [10, 10]].map(([n, e], i) => tree(i, at(n, e)));
    state.cows = []; state.landmarks = [];
    setOverviewFilters(["trees"], { persist: false });
    state.trees = near;
    selectOverview();
    ensureOverviewTargetsVisible({ animate: false, force: true });
    stopViewportAnimation();
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const dpr = pixelRatio();
    const corner = unprojectPoint(screenToWorld(rect.x + rect.width - 40 * dpr, rect.y + 56 * dpr));
    const here = at(0, 0);
    const north = (corner.latitude - here.latitude) * 111320;
    const east = (corner.longitude - here.longitude) * 111320 * Math.cos(origin.latitude * Math.PI / 180);
    state.trees = near.concat([[north, east], [north + 1, east + 1], [north + 2, east]].map(([n, e], i) => tree(10 + i, at(n, e))));
    selectOverview();
    ensureOverviewTargetsVisible({ animate: false, force: true });
  });
  await waitForUiToSettle(page);
  return findGroupBadge(page);
}

// The tap point and member count of a group badge on screen now, or null.
async function findGroupBadge(page) {
  return page.evaluate(() => {
    const dpr = pixelRatio();
    const m = buildMapMarkers(activeIconLookup(), worldToScreen).find((marker) => marker.items.length > 1);
    if (!m) return null;
    const box = clusterBadgeGeometry(m.screenPt.x, m.screenPt.y, m.items.length, dpr);
    return { point: { x: box.left + 8 * dpr, y: box.top + box.height / 2 }, count: m.items.length };
  });
}

// Browses a spot a few metres from you (the zoom the reader had is held) and returns the scale on screen once settled.
async function browseNearbySpot(page) {
  await page.evaluate(() => {
    const origin = nearbyOrigin();
    const latitude = origin.latitude + 15 / 111320;
    setNearbyAnchor(latitude, origin.longitude, projectLonLat(origin.longitude, latitude));
  });
  await waitForUiToSettle(page);
  await page.waitForFunction(() => state.viewportAnimationFrame == null && !state.nearbyOriginTransition);
  return page.evaluate(() => state.viewport.scale);
}

const zoomButton = (page) => page.getByRole("button", { name: /^Zoom to nearest/ });

// Holds the phone up facing north at `beta` degrees of pitch: full 3D (first-person pivot, what is behind you not drawn)
// or, with map3d false as in production, the gentle tilt. The compass reads as live, as it does on a phone.
async function holdPhoneUp(page, { map3d, beta }) {
  await page.evaluate(({ map3d: full, beta: pitch }) => {
    state.map3dEnabled = full;
    state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
    state.compassLastEventAt = performance.now();
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.tiltBetaTarget = pitch; state.tiltBetaSmoothed = pitch;
    requestDraw();
  }, { map3d, beta });
  await page.waitForFunction(() => tiltActive());
  await waitForUiToSettle(page);
}

// The camera's circle, in metres, the five-row frame's, and the scale: one reading of "what is framed now".
const framedNow = (page) => page.evaluate(() => ({
  radius: nearbyCameraRadiusMetres(), frame: nearbyFrameRadiusMetres(), scale: state.viewport.scale,
}));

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

  test("with the default filters, a slow roads or environment file does not hold the camera on the ring", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // Roads and the environment file are the slow decorative layers; held until the test lets them go.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    for (const url of ["**/data/local-roads.geojson*", "**/data/local-environment.geojson*"]) {
      await page.route(url, async (route) => { await held; await route.continue().catch(() => {}); });
    }
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    try {
      await page.goto("/nearby");
      await page.waitForFunction(
        () => typeof state !== "undefined" && state.nearbyInitialAdoptionDone && !state.nearbyDataLanded && state.viewportAnimationFrame == null,
        null, { timeout: 20_000 },
      );
      // The nearest rows are in and the camera is on them while both slow layers are still on their way.
      for (const key of ["roads", "environment"]) {
        await expect(page.locator(`[data-load-step='${key}']`), `${key} is still loading`).not.toHaveClass(/done|error/);
      }
      const ratio = await page.evaluate(() => {
        const opened = state.viewport.scale;
        stopViewportAnimation();
        ensureOverviewTargetsVisible({ animate: false, force: true });
        return opened / state.viewport.scale;
      });
      expect(ratio, "the camera is on the five-row frame, not the walking ring").toBeGreaterThan(0.97);
      expect(ratio).toBeLessThan(1.03);
    } finally {
      release();
    }
  });

  test("a failure while the trees are being put on the map still lets the camera land on the nearest rows", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // A malformed story entry makes the rest of the trees' arrival throw, after the trees themselves are in.
    await page.route("**/data/trees/index.json*", async (route) => {
      const response = await route.fetch();
      const index = await response.json();
      index.historicalNamedTreeEnrichment = { namedTreeStories: [{ name: { toString: 1 } }] };
      await route.fulfill({ response, json: index });
    });
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    await page.goto("/nearby");
    await page.waitForFunction(
      () => typeof state !== "undefined" && state.nearbyInitialAdoptionDone && !state.nearbyDataLanded && state.viewportAnimationFrame == null,
      null, { timeout: 20_000 },
    );
    const ratio = await page.evaluate(() => {
      const opened = state.viewport.scale;
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
      return opened / state.viewport.scale;
    });
    expect(ratio, "the camera is on the five-row frame, not the walking ring").toBeGreaterThan(0.97);
    expect(ratio).toBeLessThan(1.03);
  });

  test("Nearby opens on the five-row frame when the phone is already tilted at load", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // The trees are held until the phone is up, so the data lands on a tilted camera.
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/trees/index.json*", async (route) => { await held; await route.continue().catch(() => {}); });
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    try {
      await page.goto("/nearby");
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && Boolean(state.userLocation), null, { timeout: 20_000 });
      await holdPhoneUp(page, { map3d: false, beta: 35 });
      expect(await page.evaluate(() => state.nearbyInitialAdoptionDone), "precondition: the data has not landed yet").toBe(false);
    } finally {
      release();
    }
    await page.waitForFunction(
      () => state.nearbyInitialAdoptionDone && !state.nearbyDataLanded && state.viewportAnimationFrame == null,
      null, { timeout: 20_000 },
    );
    const ratio = await page.evaluate(() => {
      const opened = state.viewport.scale;
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
      return opened / state.viewport.scale;
    });
    expect(await page.evaluate(() => tiltActive()), "still tilted").toBe(true);
    expect(ratio, "the tilted camera it opened on is the five-row frame, not the walking ring").toBeGreaterThan(0.97);
    expect(ratio).toBeLessThan(1.03);
  });

  test("a cow refresh that changes the nearest five does not cut the camera again", async ({ page }) => {
    await openNearby(page);
    // Trees 100 to 140 m away make the frame about 175 m; cows then arrive 30 to 50 m away, which would tighten it.
    await seedTrees(page, [100, 110, 120, 130, 140, 200]);
    await page.evaluate(() => setOverviewFilters(["trees", "cows"], { persist: false }));
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => ({ scale: state.viewport.scale, radius: nearbyFrameRadiusMetres() }));
    await page.route("**/api/cows**", (route) => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        collars: [30, 35, 40, 45, 50].map((m, i) => ({
          serialNo: `NEAR-${i}`, type: "cattle", position: { coordinates: [0.045, 51.665 + m / 111320] },
        })),
        pastures: [],
      }),
    }));
    await page.evaluate(() => refreshCowData({ force: true }));
    await expect.poll(() => page.evaluate(() => state.cows.some((cow) => String(cow.serialNo).startsWith("NEAR-")))).toBe(true);
    await waitForUiToSettle(page);
    const after = await page.evaluate(() => ({ scale: state.viewport.scale, radius: nearbyFrameRadiusMetres() }));
    expect(after.radius, "precondition: the nearest five really changed").toBeLessThan(before.radius * 0.6);
    expect(after.scale / before.scale, "the camera did not cut onto the new frame").toBeCloseTo(1, 3);
  });

  test("a wheel pinned against the 'nothing closer' floor does not turn auto zoom off or offer the button", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      state.walkingDistanceMinutes = walkingRadiusFloorMinutes(nearbyOrigin());
      ensureOverviewTargetsVisible({ animate: false, force: true });
    });
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => state.viewport.scale);
    await wheelZoom(page, -100);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.nearbyAutoZoomOff), "nothing changed, so the reader has not taken the zoom").toBe(false);
    await expect(zoomButton(page)).toBeHidden();
    expect((await page.evaluate(() => state.viewport.scale)) / before).toBeCloseTo(1, 3);
  });

  test("two fingers resting on the map without moving do not offer the button", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rect = canvas.getBoundingClientRect();
      const fire = (type, id, dx) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: "touch", clientX: rect.left + rect.width / 2 + dx, clientY: rect.top + rect.height * 0.2,
        bubbles: true, cancelable: true,
      }));
      fire("pointerdown", 8101, -40);
      fire("pointerdown", 8102, 40);
      fire("pointerup", 8102, 40);
      fire("pointerup", 8101, -40);
    });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.nearbyAutoZoomOff)).toBe(false);
    await expect(zoomButton(page)).toBeHidden();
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

  for (const [name, map3d] of [["full 3D", true], ["the production gentle tilt", false]]) {
    test(`in ${name} a wheel zoom offers the button, and one tap eases the tilted camera back onto the nearest five`, async ({ page }) => {
      await openNearby(page);
      await seedTrees(page, [60, 70, 80, 90, 100, 150]);
      await holdPhoneUp(page, { map3d, beta: 60 });
      await page.evaluate(() => { stopViewportAnimation(); ensureOverviewTargetsVisible({ animate: false, force: true }); });
      await waitForUiToSettle(page);
      const framed = await framing(page);
      expect(framed.total, "precondition: the tilted view draws some of the five").toBeGreaterThan(0);
      expect(framed.visible, "and they are all on screen").toBe(framed.total);
      await wheelZoom(page, 300);
      await waitForUiToSettle(page);
      await expect(zoomButton(page), "offered under tilt exactly as flat").toBeVisible();
      await expect(zoomButton(page)).toHaveText("Zoom to nearest 5");
      expect((await framing(page)).scale, "precondition: the wheel moved the tilted camera").toBeLessThan(framed.scale * 0.8);
      const moved = await intermediateScalesWhenButtonPressed(page);
      expect(moved.end / moved.start, "the tap really moves the tilted camera").toBeGreaterThan(1.3);
      expect(moved.between, "in one eased move, not a cut").toBeGreaterThan(0);
      await expect(zoomButton(page)).toBeHidden();
      await expect(page.locator("#nearbyZoomStatus")).toHaveText(/^Zoomed to the nearest 5/);
      await expect(page.locator("#inspectorTitle")).toBeFocused();
      await waitForUiToSettle(page);
      const after = await framing(page);
      expect(after.visible, "every row the view draws is on screen").toBe(after.total);
      expect(after.scale / framed.scale, "back on the frame").toBeGreaterThan(0.9);
      expect(after.scale / framed.scale).toBeLessThan(1.1);
    });
  }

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
    await page.evaluate(() => {
      window.__moveCount = 0;
      window.__movedBy = window.moveCamera;
      window.moveCamera = function counted(...args) {
        const result = window.__movedBy.apply(this, args);
        if (result !== "ignored") window.__moveCount += 1;
        return result;
      };
      setOverviewFilters(["trees", "cows"], { persist: false });
    });
    // Until the camera has landed and a queued refit, if any, has had its turn.
    await waitForUiToSettle(page);
    const moves = await page.evaluate(() => { window.moveCamera = window.__movedBy; return window.__moveCount; });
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

  test("default journey: Nearby to a place and back is one camera move each way on the five-row frame", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      window.__moves = 0;
      const original = window.moveCamera;
      window.moveCamera = function counted(...args) {
        const result = original.apply(this, args);
        if (result !== "ignored") window.__moves += 1;
        return result;
      };
    });
    const row = page.locator("#inspectorBody [data-overview-type][data-overview-key]").first();
    await row.click();
    await page.waitForFunction(() => Boolean(state.selected));
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => window.__moves), "opening the place is one move").toBeLessThanOrEqual(2);
    await page.evaluate(() => { window.__moves = 0; });
    await page.locator("#nearbyToggle").click();
    await page.waitForFunction(() => !state.selected);
    await waitForUiToSettle(page);
    // The origin slide back to you and the zoom are the two legs of one transition.
    expect(await page.evaluate(() => window.__moves), "returning to Nearby is one transition").toBeLessThanOrEqual(2);
    const after = await framing(page);
    expect(after.visible, "back on the frame with the five rows in view").toBe(after.total);
  });

  // Browses a spot 0.004 degrees north of you with five trees around it (so there is a place to pick there), from a
  // scene whose five nearest rows are known. The zoom the reader had is held for the browse.
  async function browseSpotWithTrees(page) {
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      const origin = nearbyOrigin();
      const latitude = origin.latitude + 0.004;
      // Trees around the browse spot, so there is a place to pick there.
      // The place panel reads the grid reference, so the trees carry one: without it opening a tree throws before the
      // camera has moved, and what Back returns to would be the unchanged browse view whatever the app did.
      const mk = (m, i) => ({
        id: `b-${i}`, recordNumber: `${98000 + i}`, tagNumber: `${98000 + i}`, commonName: "Browse oak",
        latitude: latitude + m / 111320, longitude: origin.longitude, point: projectLonLat(origin.longitude, latitude + m / 111320),
        location: { britishNationalGrid: { easting: 545000, northing: 196000 + m } },
      });
      state.trees = [...state.trees, ...[20, 30, 40, 50, 60].map(mk)];
      setNearbyAnchor(latitude, origin.longitude, projectLonLat(origin.longitude, latitude));
    });
    await waitForUiToSettle(page);
  }

  // Picks the first place in the browse list, presses Back, and returns the scale before and after, with Back's anchor.
  async function pickPlaceAndGoBack(page, browse) {
    await page.locator("#inspectorBody [data-overview-type][data-overview-key]").first().click();
    await page.waitForFunction(() => Boolean(state.selected));
    await waitForUiToSettle(page);
    await page.goBack();
    await page.waitForFunction(() => !state.selected);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Boolean(state.nearbyAnchor)), "Back is on the browse view").toBe(true);
    const back = await page.evaluate(() => state.viewport.scale);
    expect(back / browse, "the browse view keeps the zoom it had, not the whole ring").toBeGreaterThan(0.9);
    expect(back / browse).toBeLessThan(1.1);
  }

  test("browse a spot, pick a place, press Back: the browse view has the zoom it had", async ({ page }) => {
    await openNearby(page);
    await browseSpotWithTrees(page);
    const browse = await page.evaluate(() => state.viewport.scale);
    await pickPlaceAndGoBack(page, browse);
  });

  test("browse a spot, resize the sheet, pick a place, press Back: the browse view still has the zoom it had", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom sheet is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await browseSpotWithTrees(page);
    // The reader resizes the sheet through its handle and leaves it at its default footprint again, so the scale before
    // picking a place is the one Back should return to. Any resize leaves the sheet "resized" until a selection restores it.
    await pressHandle(page, "ArrowUp");
    await pressHandle(page, "ArrowDown");
    expect(await page.evaluate(() => state.inspectorHeightPercent), "precondition: the reader resized the sheet").toBe(50);
    expect(await page.evaluate(() => state.nearbyAnchor != null && state.nearbyAutoZoomOff), "precondition: the browse holds the zoom").toBe(true);
    const browse = await page.evaluate(() => state.viewport.scale);
    await pickPlaceAndGoBack(page, browse);
  });

  test("using 'Use my location' after browsing gives the five-row frame back, whatever changed meanwhile", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      const origin = nearbyOrigin();
      const latitude = origin.latitude + 0.004;
      setNearbyAnchor(latitude, origin.longitude, projectLonLat(origin.longitude, latitude));
    });
    await waitForUiToSettle(page);
    // The reader's own surroundings change while they browse elsewhere.
    await page.evaluate(() => {
      state.trees = state.trees.filter((tree) => !String(tree.id).startsWith("seed-")).concat(
        [30, 40, 50, 60, 70].map((m, i) => {
          const o = state.userLocation;
          const latitude = o.latitude + m / 111320;
          return { id: `n-${i}`, recordNumber: `${97000 + i}`, tagNumber: `${97000 + i}`, commonName: "New oak", latitude, longitude: o.longitude, point: projectLonLat(o.longitude, latitude) };
        }),
      );
      selectOverview();
    });
    await page.locator("[data-action='reset-nearby-anchor']").click();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.nearbyAutoZoomOff)).toBe(false);
    const ratio = await page.evaluate(() => {
      const landed = state.viewport.scale;
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
      return landed / state.viewport.scale;
    });
    expect(ratio, "the camera is on the five-row frame, not a stale scale").toBeGreaterThan(0.97);
    expect(ratio).toBeLessThan(1.03);
  });

  test("a cold-open #near= link frames the walking ring: no transient scale is held", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby#near=51.655204,0.065731&label=Far", { suppressAdventure: true });
    await waitForNearbyDataLanded(page);
    await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor))).toBe(true);
    await waitForUiToSettle(page);
    const view = await page.evaluate(() => ({
      scale: state.viewport.scale, ratio: state.nearbyZoomRatio,
      ring: walkingRadiusWorldUnits() * state.viewport.scale,
      across: Math.min(bestVisibleCanvasRect({ assumeInspectorOpen: true }).width, bestVisibleCanvasRect({ assumeInspectorOpen: true }).height),
    }));
    // A cold link has made no Nearby framing yet, so there is no zoom to hold: the browse frames the walking ring, which
    // measures about 0.4 of the map's shorter side here (0.39 on the phone, 0.45 on desktop). A hold taken from the
    // whole-forest scale the app opens on measured 0.002; a held five-row frame would be above 2.
    expect(view.ring / view.across, "the ring frames the browse").toBeGreaterThan(0.3);
    expect(view.ring / view.across).toBeLessThan(0.6);
    expect(view.ratio, "no transient zoom is held").toBeNull();
  });

  test("from a place, 'Everything within N min walk' frames the walking ring, not the place's zoom", async ({ page }) => {
    await openNearby(page);
    await page.evaluate(() => navigateInApp("/find/the-plume-of-feathers/"));
    await page.waitForFunction(() => state.selected?.type === "landmark");
    await waitForUiToSettle(page);
    const everything = page.locator("[data-action='walk-radius']").first();
    await expect(everything).toBeVisible();
    await everything.click();
    await page.waitForFunction(() => !state.selected && Boolean(state.nearbyAnchor));
    await waitForUiToSettle(page);
    const view = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      return { ring: (walkingRadiusWorldUnits() * state.viewport.scale * 2) / Math.min(rect.width, rect.height) };
    });
    expect(view.ring, "the whole walking ring is on screen, filling the map").toBeGreaterThan(0.55);
    expect(view.ring).toBeLessThanOrEqual(1.02);
  });

  test("dismissing a browse that expanded a group gives the five-row frame back, with no button", async ({ page }) => {
    await openNearby(page);
    const badge = await seedGroupBeyondTheFive(page);
    expect(badge, "a group badge is on screen at the five-row frame, beyond the five dots").not.toBeNull();
    await tapCanvasPoint(page, badge.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(badge.count);
    await waitForUiToSettle(page);
    // Meanwhile trees land much closer to the reader, so the five-row frame is a different size from the one held.
    await page.evaluate(() => {
      const o = state.userLocation;
      const near = [20, 25, 30, 35, 40].map((m, i) => {
        const latitude = o.latitude + m / 111320;
        return { id: `m-${i}`, recordNumber: `${95000 + i}`, tagNumber: `${95000 + i}`, commonName: "Close oak", latitude, longitude: o.longitude, point: projectLonLat(o.longitude, latitude) };
      });
      state.trees = state.trees.concat(near);
    });
    await page.locator("[data-action='reset-nearby-anchor']").click();
    await waitForUiToSettle(page);
    const landed = await page.evaluate(() => {
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const expected = bottomEdgeRadiusFrame(rect, 1, walkingRadiusWorldUnits(nearbyFrameRadiusMetres())).scale * (1 - HEADING_UP_SCALE_BUFFER_RATIO);
      return { ratio: state.viewport.scale / expected, off: state.nearbyAutoZoomOff };
    });
    expect(landed.off).toBe(false);
    expect(landed.ratio, "the settled camera is the five-row frame, not the held scale").toBeGreaterThan(0.96);
    expect(landed.ratio).toBeLessThan(1.04);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("opening Settings while browsing and coming back keeps the browse's zoom", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await page.evaluate(() => {
      const origin = nearbyOrigin();
      const latitude = origin.latitude + 0.004;
      setNearbyAnchor(latitude, origin.longitude, projectLonLat(origin.longitude, latitude));
    });
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => state.viewport.scale);
    await page.locator("#settingsToggle").click();
    await waitForUiToSettle(page);
    await page.locator("#nearbyToggle").click();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => Boolean(state.nearbyAnchor)), "still browsing").toBe(true);
    expect((await page.evaluate(() => state.viewport.scale)) / before, "the browse's zoom survives Settings").toBeCloseTo(1, 2);
  });

  for (const [name, map3d, beta] of [["a little", false, 20], ["in full 3D", true, 60]]) {
    test(`a pinch while the phone is tilted ${name} carries the zoom on screen, with no single-frame step`, async ({ page }) => {
      await openNearby(page);
      await seedTrees(page, [60, 70, 80, 90, 100, 150]);
      await holdPhoneUp(page, { map3d, beta });
      const before = await framedNow(page);
      expect(before.radius, "precondition: the tilted camera is on the five-row frame").toBe(before.frame);
      const scales = await page.evaluate(() => new Promise((resolve) => {
        const out = [];
        const rect = els.canvas.getBoundingClientRect();
        let frame = 0;
        const tick = () => {
          if (frame === 3) {
            // A tiny wheel step: it changes the radius, which is the moment auto zoom turns off.
            els.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 8, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.2, bubbles: true, cancelable: true }));
          }
          alignHeadingUpNavigationViewport();
          draw();
          out.push(state.viewport.scale);
          frame += 1;
          if (frame < 30) requestAnimationFrame(tick); else resolve(out);
        };
        requestAnimationFrame(tick);
      }));
      // Precondition: the wheel really took the zoom (a wheel that changed nothing could not fail this test).
      expect(await page.evaluate(() => state.nearbyAutoZoomOff), "the wheel turned auto zoom off").toBe(true);
      let largest = 1;
      for (let i = 1; i < scales.length; i++) largest = Math.max(largest, scales[i] / scales[i - 1], scales[i - 1] / scales[i]);
      expect(largest, "the largest single-frame step across the flip").toBeLessThan(1.2);
    });
  }

  for (const [name, tilted] of [["flat", false], ["in the gentle tilt", true]]) {
    test(`Back from a place onto a browse spot reached by its link keeps the browse zoom, ${name}`, async ({ page }) => {
      await openNearby(page);
      if (tilted) await holdPhoneUp(page, { map3d: false, beta: 35 });
      await page.evaluate(() => navigateInApp("/nearby/pubs/#near=51.655204,0.065731&label=Far"));
      await page.waitForFunction(() => state.nearbyAnchor != null && !state.nearbyOriginTransition);
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => state.nearbyAutoZoomOff), "precondition: the browse holds the zoom the reader had").toBe(true);
      const browse = await page.evaluate(() => state.viewport.scale);
      await page.evaluate(() => navigateInApp("/find/onest/"));
      await page.waitForFunction(() => state.selected?.type === "landmark");
      await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
      await waitForSelectionCameraSettled(page);
      await page.goBack();
      await page.waitForFunction(() => !state.selected && !state.nearbyOriginTransition, null, { polling: "raf" });
      await waitForSelectionCameraSettled(page);
      await waitForUiToSettle(page);
      const back = await page.evaluate(() => ({ scale: state.viewport.scale, anchored: Boolean(state.nearbyAnchor) }));
      expect(back.anchored, "Back is on the browse spot").toBe(true);
      expect(back.scale / browse, "the browse keeps the zoom it had, not the walking ring").toBeGreaterThan(0.97);
      expect(back.scale / browse).toBeLessThan(1.03);
    });
  }

  test("the zoom a pinch carries in the tilted view is the same circle whether the sheet is open or minimized", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom sheet only changes the map's height on the phone layout");
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await holdPhoneUp(page, { map3d: false, beta: 35 });
    await page.evaluate(() => { stopViewportAnimation(); ensureOverviewTargetsVisible({ animate: false, force: true }); });
    await waitForUiToSettle(page);
    // The circle a pinch would hold on the camera as it is (what holdNearbyZoomAtCurrentScale stores as the ratio).
    const held = () => page.evaluate(() => {
      resetNearbyAutoZoom();
      holdNearbyZoomAtCurrentScale();
      const ratio = state.nearbyZoomRatio;
      resetNearbyAutoZoom();
      return ratio;
    });
    const open = await held();
    const openHeight = await page.evaluate(() => bestVisibleCanvasRect().height);
    await page.evaluate(() => setInspectorMinimized(true));
    await page.waitForFunction((height) => bestVisibleCanvasRect().height > height * 1.5, openHeight);
    const minimized = await held();
    expect(open, "precondition: a hold is taken").toBeGreaterThan(0);
    expect(minimized / open, "minimizing the sheet does not change the circle the camera on screen frames").toBeCloseTo(1, 2);
  });

  test("the button never overlaps the sheet's handle while the sheet is dragged tall, and returns after un-minimizing", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    const handle = page.locator("#inspectorDragHandle");
    const box = await handle.boundingBox();
    if (!box) throw new Error("no drag handle");
    // Draws are switched off for the drag and the un-minimize below, so only the sync the sheet's own movement asks for
    // can update the button (a drag requests no draw of its own).
    await page.evaluate(() => {
      window.__realDraw = { requestDraw: window.requestDraw, draw: window.draw };
      window.requestDraw = () => {};
      window.draw = () => {};
    });
    await page.evaluate(() => {
      window.__overlaps = 0;
      window.__sampling = true;
      const sample = () => {
        const b = document.getElementById("nearbyZoomButton");
        const h = document.getElementById("inspectorDragHandle").getBoundingClientRect();
        if (b && !b.hidden) {
          const r = b.getBoundingClientRect();
          if (r.right > h.left && r.left < h.right && r.bottom > h.top && r.top < h.bottom) window.__overlaps += 1;
        }
        if (window.__sampling) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - i * 40);
    await page.mouse.up();
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => { window.__sampling = false; return window.__overlaps; }), "never over the handle").toBe(0);
    await expect(zoomButton(page)).toBeHidden();
    // Minimize, then open again on plain Nearby with a short sheet: the button comes back with no other event.
    await page.evaluate(() => { els.inspector.style.removeProperty("--inspector-height"); els.mapStage.style.removeProperty("--inspector-height"); });
    await page.evaluate(() => setInspectorMinimized(true));
    await waitForUiToSettle(page);
    await page.evaluate(() => syncNearbyZoomButton());
    await expect(zoomButton(page)).toBeHidden();
    await page.evaluate(() => setInspectorMinimized(false));
    await expect(zoomButton(page), "back with the sheet, with no other event to ask for it").toBeVisible();
    await page.evaluate(() => { window.requestDraw = window.__realDraw.requestDraw; window.draw = window.__realDraw.draw; });
  });

  test("the button announces itself again after it was hidden, and focus never falls to the page when it goes", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    const status = page.locator("#nearbyZoomStatus");
    await expect(status).toHaveText("Zoom to nearest 5");
    await zoomButton(page).focus();
    // Minimize the sheet: the button goes while it has focus.
    await page.evaluate(() => { setInspectorMinimized(true); syncNearbyZoomButton(); });
    await expect(zoomButton(page)).toBeHidden();
    expect(await page.evaluate(() => document.activeElement && document.activeElement !== document.body), "focus did not fall to the page").toBe(true);
    await expect(status).toHaveText("");
    await page.evaluate(() => { setInspectorMinimized(false); syncNearbyZoomButton(); });
    await expect(zoomButton(page)).toBeVisible();
    await expect(status, "announced again on re-appearing").toHaveText("Zoom to nearest 5");
  });

  test("the button is reached by Tab and activated by Enter", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    let reached = false;
    for (let i = 0; i < 40 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate(() => document.activeElement && document.activeElement.id === "nearbyZoomButton");
    }
    expect(reached, "Tab reaches the button").toBe(true);
    await page.keyboard.press("Enter");
    await expect(zoomButton(page)).toBeHidden();
    expect(await page.evaluate(() => state.nearbyAutoZoomOff)).toBe(false);
  });

  test("after the button is used with the list scrolled down, the focused heading is in view", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150, 160, 170, 180, 190, 200, 210]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    const scrolled = await page.evaluate(() => {
      const scroller = document.querySelector(".inspector-scroll");
      scroller.scrollTop = 600;
      return scroller.scrollTop;
    });
    expect(scrolled, "precondition: the list is scrolled down").toBeGreaterThan(100);
    await zoomButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorTitle")).toBeFocused();
    const visible = await page.evaluate(() => {
      const scroller = document.querySelector(".inspector-scroll").getBoundingClientRect();
      const heading = document.getElementById("inspectorTitle").getBoundingClientRect();
      return heading.top >= scroller.top - 1 && heading.bottom <= scroller.bottom + 1;
    });
    expect(visible, "the focus target lies inside the scroller's visible box").toBe(true);
  });

  for (const [name, map3d, top] of [["the production gentle tilt", false, 40], ["full 3D", true, 85]]) {
    test(`raising the phone in ${name} with auto zoom on never steps the zoom in a single frame, and the frame stays the circle`, async ({ page }) => {
      await openNearby(page);
      await seedTrees(page, [60, 70, 80, 90, 100, 150]);
      await page.evaluate((full) => {
        state.map3dEnabled = full;
        state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
        state.compassLastEventAt = performance.now();
        window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      }, map3d);
      await waitForUiToSettle(page);
      const sweep = await page.evaluate((peak) => new Promise((resolve) => {
        const betas = [];
        for (let b = 0; b <= peak; b += 1) betas.push(b);
        for (let b = peak; b >= 0; b -= 1) betas.push(b);
        const scales = [];
        const radii = [];
        let i = 0;
        const next = () => {
          if (i >= betas.length) { resolve({ scales, radii, frame: nearbyFrameRadiusMetres() }); return; }
          state.tiltBetaTarget = betas[i]; state.tiltBetaSmoothed = betas[i];
          // What the compass tick does each frame while the phone is held up: re-solve the camera, un-forced.
          alignHeadingUpNavigationViewport();
          draw();
          radii.push(nearbyCameraRadiusMetres());
          i += 1;
          requestAnimationFrame(() => { scales.push(state.viewport.scale); next(); });
        };
        next();
      }), top);
      let largest = 1;
      for (let i = 1; i < sweep.scales.length; i++) largest = Math.max(largest, sweep.scales[i] / sweep.scales[i - 1], sweep.scales[i - 1] / sweep.scales[i]);
      expect(largest, `the largest single-frame step across a 0 to ${top} to 0 degree sweep (${sweep.scales.length} frames)`).toBeLessThan(1.2);
      expect(new Set(sweep.radii).size, "the camera's circle is the same at every angle, crossing the tilt threshold both ways").toBe(1);
      expect(sweep.radii[0]).toBe(sweep.frame);
    });
  }

  // Presses the button in-page and counts the scales the camera shows strictly between where it started and where it
  // lands: easing shows some, a cut shows none.
  async function intermediateScalesWhenButtonPressed(page) {
    return page.evaluate(() => new Promise((resolve) => {
      const start = state.viewport.scale;
      const seen = [];
      document.getElementById("nearbyZoomButton").click();
      const t0 = performance.now();
      const sample = () => {
        seen.push(state.viewport.scale);
        if (performance.now() - t0 < 1500) requestAnimationFrame(sample);
        else {
          const end = seen[seen.length - 1];
          const lo = Math.min(start, end), hi = Math.max(start, end);
          resolve({ start, end, between: seen.filter((v) => v > lo * 1.001 && v < hi * 0.999).length });
        }
      };
      sample();
    }));
  }

  test("without reduced motion the button eases the camera over several frames", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 300);
    await waitForUiToSettle(page);
    await expect(zoomButton(page)).toBeVisible();
    const result = await intermediateScalesWhenButtonPressed(page);
    expect(result.end / result.start, "the button really moves the camera").toBeGreaterThan(1.3);
    expect(result.between, "an ease shows scales between the two").toBeGreaterThan(0);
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
    await expect(zoomButton(page)).toBeVisible();
    const result = await intermediateScalesWhenButtonPressed(page);
    expect(result.end / result.start, "the button really moves the camera").toBeGreaterThan(1.3);
    expect(result.between, "a cut shows no scale between the two").toBe(0);
    await context.close();
  });

  // Sets the sheet's height through the real handle: focus it and press keys (ArrowUp/ArrowDown move 5 points, End is 85%).
  async function pressHandle(page, key, times = 1) {
    await page.locator("#inspectorDragHandle").focus();
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
    await waitForUiToSettle(page); // the sheet's 420 ms height transition has finished; the app re-checks the button then
  }
  const rectsOf = (page) => page.evaluate(() => {
    const b = document.getElementById("nearbyZoomButton");
    const r = b && !b.hidden ? b.getBoundingClientRect() : null;
    const h = els.inspector.getBoundingClientRect();
    return { button: r && { top: r.top, bottom: r.bottom, height: r.height }, sheetTop: h.top };
  });

  test("the button never covers the sheet's drag handle: hidden at a tall sheet and while minimized", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    // The sheet at 85% of the screen (the handle's End key): no clear map above it.
    await pressHandle(page, "End");
    await expect(zoomButton(page)).toBeHidden();
    const grip = await page.evaluate(() => {
      const rect = document.getElementById("inspectorDragHandle").getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit && hit.closest("#inspectorDragHandle") != null;
    });
    expect(grip, "the drag handle is what is at its own centre, not the button").toBe(true);
    await pressHandle(page, "Home"); // 20%
    await expect(zoomButton(page)).toBeVisible();
    // Minimized: the sheet is a strip, and the button would float in the middle of the map.
    await page.evaluate(() => { setInspectorMinimized(true); });
    await waitForUiToSettle(page);
    await page.evaluate(() => requestDraw());
    await expect(zoomButton(page)).toBeHidden();
  });

  // Draws are live. Every animation frame of a keyboard resize: where the button (when shown) is against the sheet, which
  // is moving, and against its drag handle. Returns the counts once the sheet has settled.
  async function sampleButtonAgainstSheet(page, key) {
    await page.evaluate(() => {
      window.__growth = { frames: 0, shown: 0, overSheet: 0, overHandle: 0, probes: 0 };
      // The app measures where the sheet will be on a hidden probe laid out in the sheet's containing block: how many.
      new MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && node.style.visibility === "hidden") window.__growth.probes += 1;
      }).observe(els.inspector.offsetParent || els.mapStage, { childList: true });
      window.__sampling = true;
      const touches = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
      const sample = () => {
        const g = window.__growth;
        g.frames += 1;
        const button = document.getElementById("nearbyZoomButton");
        if (button && !button.hidden) {
          g.shown += 1;
          // The button's laid-out box (its 180 ms entrance moves it 6 px for a moment, at no opacity), against the others'.
          const stage = els.mapStage.getBoundingClientRect();
          const b = { left: button.offsetLeft, top: button.offsetTop, right: button.offsetLeft + button.offsetWidth, bottom: button.offsetTop + button.offsetHeight };
          const inStage = (el) => { const r = el.getBoundingClientRect(); return { left: r.left - stage.left, top: r.top - stage.top, right: r.right - stage.left, bottom: r.bottom - stage.top }; };
          if (touches(b, inStage(els.inspector))) g.overSheet += 1;
          if (touches(b, inStage(document.getElementById("inspectorDragHandle")))) g.overHandle += 1;
        }
        if (window.__sampling) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await pressHandle(page, key);
    return page.evaluate(() => { window.__sampling = false; return window.__growth; });
  }

  test("growing the sheet to its tallest from the keyboard, the button is never drawn over the sheet or its handle on any frame", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    const growth = await sampleButtonAgainstSheet(page, "End"); // 85%: no clear map above the sheet, so no room for the button
    expect(growth.frames, "the growth was sampled over many frames").toBeGreaterThan(10);
    expect(growth.overHandle, "never over the drag handle").toBe(0);
    expect(growth.overSheet, "never over the rising sheet").toBe(0);
    expect(growth.probes, "the sheet's settled size is measured once for the transition, not on every frame").toBeLessThanOrEqual(2);
    await expect(zoomButton(page)).toBeHidden();
  });

  test("shrinking the sheet to its smallest from the keyboard, the button is never drawn over the sheet or its handle on any frame, and is back once it has gone", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    const shrink = await sampleButtonAgainstSheet(page, "Home"); // 20%: the button's place moves down to just above the short sheet
    expect(shrink.frames, "the shrink was sampled over many frames").toBeGreaterThan(10);
    expect(shrink.overHandle, "never over the drag handle").toBe(0);
    expect(shrink.overSheet, "never over the sheet while it drops away").toBe(0);
    await expect(zoomButton(page), "back above the short sheet once it has settled").toBeVisible();
  });

  test("a sheet whose height transition outlasts the settle timer is still re-checked once it has arrived", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    // A slow frame or a loaded runner starts the height transition late and runs it long: here it takes 1500 ms, well past
    // the app's 480 ms fallback timer. Draws are off (as in the drag test above, which a draw would otherwise cover for),
    // so only the re-check the sheet's own settling asks for can update the button; each one records the sheet's height
    // as it measured it.
    await page.evaluate(() => {
      window.__realDraw = { requestDraw: window.requestDraw, draw: window.draw };
      window.requestDraw = () => {};
      window.draw = () => {};
      els.inspector.style.transitionDuration = "1500ms";
      window.__recheckHeights = [];
      const real = window.syncNearbyZoomButton;
      window.syncNearbyZoomButton = function (...args) {
        window.__recheckHeights.push(Math.round(els.inspector.getBoundingClientRect().height));
        return real.apply(this, args);
      };
    });
    await pressHandle(page, "End"); // 85%: no clear map above the sheet, so the button has no room
    const arrived = await page.evaluate(() => ({ height: Math.round(els.inspector.getBoundingClientRect().height), rechecks: window.__recheckHeights }));
    expect(arrived.height, "the sheet has grown to its final size").toBeGreaterThan(844 * 0.8);
    expect(arrived.rechecks[arrived.rechecks.length - 1], "the last re-check measured the sheet where it arrived, not part-way").toBe(arrived.height);
    await page.evaluate(() => { window.requestDraw = window.__realDraw.requestDraw; window.draw = window.__realDraw.draw; });
  });

  test("the button follows the sheet's height: just above it at about 60% and at about 30%, not left at the 50% line", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    await pressHandle(page, "ArrowUp", 2); // about 60%
    await expect(zoomButton(page), "plenty of map above a 60% sheet").toBeVisible();
    let layout = await rectsOf(page);
    expect(layout.button.bottom, "clear above the sheet").toBeLessThanOrEqual(layout.sheetTop - 4);
    expect(layout.sheetTop - layout.button.bottom, "and just above it").toBeLessThan(24);
    await pressHandle(page, "ArrowDown", 6); // about 30%
    await expect(zoomButton(page)).toBeVisible();
    layout = await rectsOf(page);
    expect(layout.button.bottom, "clear above the sheet").toBeLessThanOrEqual(layout.sheetTop - 4);
    expect(layout.sheetTop - layout.button.bottom, "just above a 30% sheet, not floating at the 50% line").toBeLessThan(24);
  });

  test("a notice at the top-left of the map counts as occupied space: the button gives way to it", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await pressHandle(page, "ArrowUp", 6); // about 80%: the button is pushed up into the corner
    await expect(zoomButton(page), "with nothing else in the corner it is shown").toBeVisible();
    await page.evaluate(() => showCompassCalibrationPrompt());
    await expect(zoomButton(page), "the calibration notice is in that corner").toBeHidden();
    const overlap = await page.evaluate(() => {
      const banner = els.compassCalibrationBanner.getBoundingClientRect();
      const b = document.getElementById("nearbyZoomButton");
      if (b.hidden) return false;
      const r = b.getBoundingClientRect();
      return r.right > banner.left && r.left < banner.right && r.bottom > banner.top && r.top < banner.bottom;
    });
    expect(overlap).toBe(false);
  });

  test("dismissing the notice that withheld the button brings it back, with no other input", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom-sheet layout is the phone layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await pressHandle(page, "ArrowUp", 6); // about 80%: the button is pushed up into the corner
    await expect(zoomButton(page), "with nothing else in the corner it is shown").toBeVisible();
    await page.evaluate(() => showCompassCalibrationPrompt());
    await expect(zoomButton(page), "the calibration notice is in that corner").toBeHidden();
    await page.locator("#compassCalibrationBannerDismiss").click();
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
    await expect(zoomButton(page), "the corner is free again: the button is back without any other input").toBeVisible();
  });

  test("tapping a group badge and then zooming does not jump the camera in one frame", async ({ page }) => {
    await openNearby(page);
    const badge = await seedGroupAndFindBadge(page, { ring: true });
    expect(badge, "a group badge is on screen at the zoomed-out view").not.toBeNull();
    await tapCanvasPoint(page, badge.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(badge.count);
    await waitForUiToSettle(page);
    const scales = await page.evaluate(() => new Promise((resolve) => {
      const out = [state.viewport.scale];
      const rect = els.canvas.getBoundingClientRect();
      els.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 8, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height * 0.2, bubbles: true, cancelable: true }));
      let frame = 0;
      const tick = () => {
        out.push(state.viewport.scale);
        frame += 1;
        if (frame < 30) requestAnimationFrame(tick); else resolve(out);
      };
      requestAnimationFrame(tick);
    }));
    let largest = 1;
    for (let i = 1; i < scales.length; i++) largest = Math.max(largest, scales[i] / scales[i - 1], scales[i - 1] / scales[i]);
    expect(largest, "the largest single-frame step across the first frames of the gesture").toBeLessThan(1.2);
  });

  test("browse a spot, tap a group, press Back: the browse view has the zoom it had, in one camera move", async ({ page }) => {
    await openNearby(page);
    const first = await seedGroupAndFindBadge(page, { ring: true });
    expect(first, "a group badge is on screen at the zoomed-out view").not.toBeNull();
    const browse = await browseNearbySpot(page);
    const badge = await findGroupBadge(page);
    expect(badge, "the group is still a badge on the browse view").not.toBeNull();
    await tapCanvasPoint(page, badge.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(badge.count);
    await waitForUiToSettle(page);
    const grouped = await page.evaluate(() => state.viewport.scale);
    expect(grouped / browse, "sanity: the group's own fit is a different zoom from the browse's").toBeGreaterThan(1.3);
    await page.evaluate(() => {
      window.__moves = 0;
      const original = window.moveCamera;
      window.moveCamera = function counted(...args) {
        const result = original.apply(this, args);
        if (result !== "ignored") window.__moves += 1;
        return result;
      };
    });
    await page.goBack();
    await page.waitForFunction(() => !state.clusterExpanded);
    await waitForUiToSettle(page);
    await page.waitForFunction(() => state.viewportAnimationFrame == null && !state.nearbyOriginTransition);
    const back = await page.evaluate(() => ({ scale: state.viewport.scale, anchored: Boolean(state.nearbyAnchor), moves: window.__moves }));
    expect(back.anchored, "Back is on the browse view").toBe(true);
    expect(back.scale / browse, "the browse keeps the zoom it had, not the group's tight fit").toBeGreaterThan(0.95);
    expect(back.scale / browse).toBeLessThan(1.05);
    expect(back.moves, "the Back is one camera move").toBeLessThanOrEqual(1);
  });

  test("tapping open ground from an expanded group keeps the zoom the browse had", async ({ page }) => {
    await openNearby(page);
    const first = await seedGroupAndFindBadge(page, { ring: true });
    expect(first, "a group badge is on screen at the zoomed-out view").not.toBeNull();
    const browse = await browseNearbySpot(page);
    const badge = await findGroupBadge(page);
    expect(badge, "the group is still a badge on the browse view").not.toBeNull();
    await tapCanvasPoint(page, badge.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(badge.count);
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      // The map tap's own route (handleMapClick -> focusNearbyOnMapPoint), at a spot away from every marker.
      const origin = nearbyOrigin();
      const latitude = origin.latitude - 20 / 111320;
      focusNearbyOnMapPoint({ latitude, longitude: origin.longitude }, projectLonLat(origin.longitude, latitude));
    });
    await expect.poll(() => page.evaluate(() => state.clusterExpanded)).toBeNull();
    await waitForUiToSettle(page);
    await page.waitForFunction(() => state.viewportAnimationFrame == null && !state.nearbyOriginTransition);
    const after = await page.evaluate(() => state.viewport.scale);
    expect(after / browse, "the browse's zoom carries on, not the group's tight fit").toBeGreaterThan(0.95);
    expect(after / browse).toBeLessThan(1.05);
  });

  test("at the production tilt mapping the camera keeps the five-row frame at every pitch and the button stays offered", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible(); // flat: the reader has zoomed, the button is offered
    // map3dEnabled stays false, as in production: gentle tilt, rotateX = 64 x (beta - 12) / 48.
    const results = await page.evaluate(async () => {
      state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
      state.compassLastEventAt = performance.now();
      window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      // Auto zoom on again for the measurement (the reader's zoom is not what is being measured).
      resetNearbyAutoZoom();
      const out = [];
      for (const beta of [0, 15, 25, 35, 60]) {
        state.tiltBetaTarget = beta; state.tiltBetaSmoothed = beta;
        alignHeadingUpNavigationViewport();
        draw();
        await new Promise((r) => requestAnimationFrame(() => r()));
        out.push({ beta, radius: nearbyCameraRadiusMetres(), frame: nearbyFrameRadiusMetres(), rotateX: tiltRotateXDeg() });
      }
      return out;
    });
    for (const reading of results) expect(reading.radius, `${reading.beta} degrees: the frame, not the ring`).toBe(reading.frame);
    expect(results.at(-1).rotateX, "precondition: the last reading is well into the tilt").toBeGreaterThan(30);
    // Tilted, a reader who has zoomed is offered the way back, as flat.
    await page.evaluate(() => { state.nearbyAutoZoomOff = true; state.nearbyZoomOffByGesture = true; state.nearbyZoomRatio = null; requestDraw(); });
    await expect(zoomButton(page)).toBeVisible();
  });

  test("turning the heading round in 3D leaves the framing alone, whichever of the nearest five are behind you", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await holdPhoneUp(page, { map3d: true, beta: 60 });
    const readings = await page.evaluate(() => {
      const out = [];
      for (const heading of [0, 90, 180, 270]) {
        state.compassHeading = heading; state.compassHeadingTarget = heading; state.renderedNavigationHeading = heading;
        stopViewportAnimation();
        ensureOverviewTargetsVisible({ animate: false, force: true });
        draw();
        const origin = nearbyOrigin();
        const behind = overviewItemsForActiveFilter()
          .filter((entry) => !entry.outOfRadius).sort((a, b) => a.metres - b.metres).slice(0, 5)
          .filter((entry) => isBehindTiltHeading(entry.item.point)).length;
        out.push({ heading, scale: state.viewport.scale, radius: nearbyCameraRadiusMetres(), frame: nearbyFrameRadiusMetres(), behind, origin: Boolean(origin) });
      }
      return out;
    });
    expect(new Set(readings.map((r) => r.behind)).size, "precondition: which of the five are behind you changes as you turn").toBeGreaterThan(1);
    expect(Math.max(...readings.map((r) => r.behind)), "precondition: full 3D hides a nearest row behind you").toBeGreaterThan(0);
    for (const reading of readings) {
      expect(reading.radius, `facing ${reading.heading}: a hidden nearest row still counts toward the frame`).toBe(reading.frame);
      expect(reading.scale / readings[0].scale, `facing ${reading.heading}`).toBeCloseTo(1, 2);
    }
  });

  test("the 'Zoomed to the nearest N' announcement is cleared after a few seconds", async ({ page }) => {
    await openNearby(page);
    await seedTrees(page, [60, 70, 80, 90, 100, 150]);
    await wheelZoom(page, 100);
    await expect(zoomButton(page)).toBeVisible();
    await zoomButton(page).click();
    const status = page.locator("#nearbyZoomStatus");
    await expect(status).toHaveText("Zoomed to the nearest 5");
    await expect(status, "not left in the page for a screen reader to meet later").toHaveText("", { timeout: 10_000 });
  });

});

// A dense stretch of the forest (trilaterated from a reported screenshot): oaks 34 to 38 m away, the closest pair 12 m apart,
// 21 trees inside 60 m. With the Nature filters on, the nearest five should be readable pins, not folded into badges.
const DENSE_SPOT = { latitude: 51.653164, longitude: 0.055194, accuracy: 10 };

test.describe("Nearby auto zoom in a dense stretch of the forest", () => {
  test.use({ geolocation: DENSE_SPOT });

  // The five framed rows against what the map actually draws: numbered dots, left out of every marker.
  async function fiveNearestOnTheMap(page) {
    await page.evaluate(() => {
      setOverviewFilters(["trees", "cows", "ponds_streams"], { persist: false });
      selectOverview();
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
    });
    await waitForUiToSettle(page);
    await page.evaluate(() => { requestDraw(); });
    await page.waitForFunction(() => !markerGroupingPaused() && mapPinFadeOpacity() === 1);
    return page.evaluate(() => {
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const rows = nearbyFrameRows();
      const markers = _lastMarkerBuild;
      const marker = (entry) => markers.find((m) => m.items.includes(entry.item));
      const dpr = pixelRatio();
      const dots = nearbyDotLayout(tiltActive() ? worldToScreenForOverlayTilted : worldToScreen);
      return {
        rows: rows.length,
        radius: nearbyCameraRadiusMetres(),
        // None of the five is a pin or in a badge: the dots stand in for them.
        inMarkers: rows.filter((entry) => marker(entry)).length,
        onScreen: rows.map((entry) => worldToScreen(entry.item.point))
          .filter((p) => p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height).length,
        // The dots as drawn (their own spots, fanned out), not only the finds' centres: 12 css px each side plus the 2 px gold
        // ring and the 1.5 px halo.
        dots: dots.length,
        dotsInside: dots.filter((d) => {
          const room = (12 + 3.5) * dpr;
          return d.x - room >= rect.x && d.x + room <= rect.x + rect.width && d.y - room >= rect.y && d.y + room <= rect.y + rect.height;
        }).length,
        closestPairPx: Math.min(Infinity, ...dots.flatMap((d, i) => dots.slice(i + 1).map((o) => Math.hypot(d.x - o.x, d.y - o.y)))) / dpr,
      };
    });
  }

  for (const [name, tilted] of [["flat", false], ["in the gentle tilt", true]]) {
    test(`the five nearest finds are all drawn as numbered dots, framed tight, inside the visible map and apart, ${name}`, async ({ page }, testInfo) => {
      // The phone case is the owner's: about 390x844 with the Nearby sheet at its default height.
      if (testInfo.project.name === "mobile") await page.setViewportSize({ width: 390, height: 844 });
      await openNearby(page);
      if (tilted) await holdPhoneUp(page, { map3d: false, beta: 35 });
      const shown = await fiveNearestOnTheMap(page);
      expect(shown.rows, "precondition: five rows to frame").toBe(5);
      expect(shown.radius, "framed tight: the farthest is 38 m, not the 75 m the old step gave").toBeLessThanOrEqual(50);
      expect(shown.onScreen, "none of the five is cropped").toBe(5);
      expect(shown.dots, "each of the five is drawn as a dot").toBe(5);
      expect(shown.dotsInside, "and each dot, not only its find's centre, sits inside the visible map").toBe(5);
      expect(shown.inMarkers, "none of the five is a pin or in a badge, however crowded the stretch").toBe(0);
      // The finds stand 12 m apart or less on the live tree data at DENSE_SPOT, so their dots fan out; none touches another.
      expect(shown.closestPairPx, "no two dots touch").toBeGreaterThanOrEqual(24 - 1e-6);
    });
  }
});

test.describe("Nearby auto zoom snapshots", () => {
  test.use({ reducedMotion: "reduce" });

  // The community overlay is served here, not left to the local server: empty, but landed, as the 09 location snapshots
  // serve it, so the wait below does not depend on the server answering.
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ generatedAt: 1, entries: {} }),
    }));
  });

  // The map is ready to be photographed: the community overlay has landed (every tree already carries its cue, as the
  // location snapshots wait for in 09), the camera is still and the icons are drawn.
  async function readyForSnapshot(page) {
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    expect(await page.evaluate(() => communityOverlay.generatedAt), "the overlay is the one this describe serves").toBe(1);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  }

  // A hand zoom leaves the camera wherever its glide ended within the fit's settle band (HEADING_UP_SCALE_SETTLE_RATIO: a
  // scale within 2% of the fit is kept as it is, even when the refit is forced), so the picture would differ from run to
  // run (a fraction of a percent of the pixels flat, about 2% in the tilt). For a picture the camera is put on the fit
  // itself: nudged out of the band, then refitted once to the circle the hand zoom holds.
  async function putCameraOnItsFit(page) {
    await page.evaluate(() => {
      stopViewportAnimation();
      state.viewport.scale *= 0.9;
      ensureOverviewTargetsVisible({ animate: false, force: true });
    });
    expect(await page.evaluate(() => state.nearbyAutoZoomOff && state.nearbyZoomRatio > 0), "the refit kept the hand zoom").toBe(true);
  }

  test("snapshot: Nearby, free view with zoom button", async ({ page }) => {
    await openNearby(page, { suppressAdventure: true });
    await wheelZoom(page, 100);
    await putCameraOnItsFit(page);
    await readyForSnapshot(page);
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 5"); // as the picture is taken, after the refit
    await expect(page).toHaveScreenshot("nearby-free-view-zoom-button.png", { fullPage: false });
  });

  // The gentle tilt users get (full 3D is not offered), facing north at 35 degrees of pitch, inside the range so
  // the limit bounce never runs; the camera on its tilted fit. The compass is kept live (the interval holdPhoneUp starts):
  // left to go stale it stops counting as a heading after 350 ms, which could change the frame after the state wait.
  async function holdPhoneUpAndSettle(page) {
    await holdPhoneUp(page, { map3d: false, beta: 35 });
    await page.evaluate(() => {
      stopViewportAnimation();
      ensureOverviewTargetsVisible({ animate: false, force: true });
    });
    await waitForUiToSettle(page);
  }

  // The map really is drawn tilted, at the pitch the phone is held at, and facing north: not only "tiltActive()", which
  // reads the pitch the test set itself.
  async function expectTiltedMapDrawn(page) {
    const drawn = await page.evaluate(() => ({
      rotateX: state.renderedTiltRotateXDeg, wanted: tiltRotateXDeg(), heading: state.renderedNavigationHeading,
    }));
    expect(drawn.rotateX, "the map is drawn tilted back, near 30 degrees at a 35 degree pitch").toBeGreaterThan(25);
    expect(drawn.rotateX).toBeLessThan(35);
    expect(Math.abs(drawn.rotateX - drawn.wanted), "the drawn tilt has caught up with the held pitch").toBeLessThan(0.05);
    expect(drawn.heading, "facing north").toBe(0);
  }

  test("snapshot: Nearby, tilted with the framed map", async ({ page }) => {
    await openNearby(page, { suppressAdventure: true });
    await holdPhoneUpAndSettle(page);
    const framed = await framedNow(page);
    expect(framed.radius, "the tilted camera is on the five-row frame").toBe(framed.frame);
    await expect(zoomButton(page)).toBeHidden();
    await readyForSnapshot(page);
    await expectTiltedMapDrawn(page);
    await expect(page).toHaveScreenshot("nearby-tilted-framed-map.png", { fullPage: false });
  });

  test("snapshot: Nearby, tilted with zoom button", async ({ page }) => {
    await openNearby(page, { suppressAdventure: true });
    await holdPhoneUpAndSettle(page);
    await wheelZoom(page, 100);
    await putCameraOnItsFit(page);
    await readyForSnapshot(page);
    await expectTiltedMapDrawn(page);
    await expect(zoomButton(page)).toHaveText("Zoom to nearest 5"); // as the picture is taken, after the refit
    await expect(page).toHaveScreenshot("nearby-tilted-zoom-button.png", { fullPage: false });
  });

  test("snapshot: Nearby, zoom button with one row", async ({ page }) => {
    await openNearby(page, { suppressAdventure: true });
    await seedTrees(page, [60]);
    await wheelZoom(page, 100);
    await putCameraOnItsFit(page);
    await readyForSnapshot(page);
    await expect(zoomButton(page)).toHaveText("Zoom to nearest"); // as the picture is taken, after the refit
    await expect(zoomButton(page)).toHaveScreenshot("nearby-zoom-button-one-row.png");
  });

  // Browsing a spot: the zoom the reader had is held for the browse, the anchor bar names the spot, and there is no button
  // (it is for returning to your own position).
  test("snapshot: Nearby, browse hold", async ({ page }) => {
    await openNearby(page, { suppressAdventure: true });
    const before = await page.evaluate(() => state.viewport.scale);
    const held = await browseNearbySpot(page);
    await expect(page.locator("#nearbyAnchorBar")).toBeVisible();
    await expect(zoomButton(page)).toBeHidden();
    expect(await page.evaluate(() => state.nearbyAutoZoomOff && state.nearbyZoomRatio > 0), "the browse holds the zoom").toBe(true);
    expect(held / before, "at the zoom the reader had").toBeGreaterThan(0.98);
    expect(held / before).toBeLessThan(1.02);
    await readyForSnapshot(page);
    await expect(page).toHaveScreenshot("nearby-browse-hold.png", { fullPage: false });
  });
});
