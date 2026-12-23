/**
 * The forest-wide screens (the Places map and the Walks page) never zoom out past the point where the drawn forest
 * fills the visible map: no wide margin of empty canvas around a small island of forest.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleCamera } = require("./helpers");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await settleCamera(page);
}

/** How much of the visible map (the canvas the sheet leaves) the drawn forest spans on its better-covered axis, 0..1+. */
function forestCoverage(page) {
  return page.evaluate(() => {
    const rect = bestVisibleCanvasRect();
    const a = worldToScreen({ x: state.bounds.minX, y: state.bounds.minY });
    const b = worldToScreen({ x: state.bounds.maxX, y: state.bounds.maxY });
    return Math.max(Math.abs(b.x - a.x) / rect.width, Math.abs(b.y - a.y) / rect.height);
  });
}

test.describe("forest-wide screens fill the map", () => {
  for (const urlPath of ["/walks", "/places"]) {
    test(`${urlPath} is not zoomed out past the forest filling the map`, { tag: "@desktop" }, async ({ page }) => {
      await open(page, urlPath);
      expect(await forestCoverage(page)).toBeGreaterThanOrEqual(0.8);
      // ...and not zoomed in past it either (the drawn forest, plus the pan margin, stays within reach of the map).
      expect(await forestCoverage(page)).toBeLessThanOrEqual(1.3);
    });
  }
});

test.describe("the places map ignores where the reader is and which way the phone points", () => {
  test.use({ geolocation: { latitude: 51.6417, longitude: 0.0575, accuracy: 10 }, permissions: ["geolocation"] });

  test("/places keeps the all-places frame, north-up and flat, when a fix and a heading arrive", async ({ page, context }) => {
    await open(page, "/places");
    await page.waitForFunction(() => state.userLocation);
    await settleCamera(page);
    const frame = () => page.evaluate(() => ({ scale: Math.round(state.viewport.scale), rotation: navigationMapRotationDegrees(), tilted: tiltActive(), choosing: state.townChoosing }));
    const before = await frame();
    expect(before.choosing).toBe(true);
    // A new fix, a compass heading and the phone lifted upright: none of them moves the camera.
    await context.setGeolocation({ latitude: 51.6451, longitude: 0.0602, accuracy: 10 });
    await page.evaluate(() => { state.compassHeading = 120; state.tiltBetaSmoothed = 70; requestDraw(); });
    await page.waitForFunction(() => Math.abs(state.tiltBetaSmoothed) < 5);
    await settleCamera(page);
    const after = await frame();
    expect(after.scale).toBe(before.scale);
    expect(after.rotation, "the map stays north-up").toBe(0);
    expect(after.tilted, "the map stays flat").toBe(false);
  });
});

test.describe("a town frames the town alone, whatever the reader's heading", () => {
  test.use({ geolocation: { latitude: 51.70, longitude: 0.12, accuracy: 10 }, permissions: ["geolocation"] });

  async function townFrame(page, slug) {
    await page.goto(`/places/${slug}/`);
    await page.waitForFunction((s) => { const scope = townFrameScope(); return state.dataLoaded && scope && scope.town.slug === s; }, slug);
    await waitForUiToSettle(page);
    await settleCamera(page);
    await page.evaluate(() => { state.compassHeading = 40; state.tiltBetaSmoothed = 75; requestDraw(); });
    expect(await page.evaluate(() => tiltActive()), `${slug} stays flat the moment the phone is lifted`).toBe(false);
    await page.waitForFunction(() => Math.abs(state.tiltBetaSmoothed) < 5);
    await settleCamera(page);
    return page.evaluate(() => {
      const rect = townFocusRect(); // the map the town is framed in (the sheet and nav left out)
      const [west, south, east, north] = townFrameScope().town.bounds;
      const centre = worldToScreen(projectLonLat((west + east) / 2, (south + north) / 2));
      const corners = [[west, north], [east, north], [east, south], [west, south]].map(([lon, lat]) => worldToScreen(projectLonLat(lon, lat)));
      const slack = Math.min(rect.width, rect.height) * 0.04;
      const wholeTown = corners.every((c) => c.x >= rect.x - slack && c.x <= rect.x + rect.width + slack && c.y >= rect.y - slack && c.y <= rect.y + rect.height + slack);
      const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y);
      const offCentre = Math.hypot((Math.min(...xs) + Math.max(...xs)) / 2 - (rect.x + rect.width / 2), (Math.min(...ys) + Math.max(...ys)) / 2 - (rect.y + rect.height / 2));
      return { rotation: navigationMapRotationDegrees(), inside: wholeTown && offCentre <= slack };
    });
  }

  for (const size of [{ width: 360, height: 640 }, null]) {
    test(`every town stays north-up with the whole town in the visible map${size ? " at 360x640" : ""}`, async ({ page }) => {
      test.setTimeout(240000);
      if (size) await page.setViewportSize(size);
      await open(page, "/places");
      const slugs = await page.evaluate(() => loadedTowns().map((town) => town.slug));
      expect(slugs.length).toBeGreaterThan(0);
      for (const slug of slugs) {
        const frame = await townFrame(page, slug);
        expect(frame.rotation, `${slug} is north-up`).toBe(0);
        expect(frame.inside, `${slug} is whole and centred on the visible map`).toBe(true);
      }
    });
  }
});

test.describe("the walks map can be dragged and zoomed", () => {
  test("/walks pans in both directions and zooms, and stays where the reader leaves it", { tag: "@desktop" }, async ({ page }) => {
    await open(page, "/walks");
    const view = () => page.evaluate(() => ({ scale: state.viewport.scale, tx: state.viewport.tx, ty: state.viewport.ty }));
    const start = await view();
    // Press on bare map near the top, which no sheet or card covers.
    const from = await page.evaluate(() => {
      const box = els.canvas.getBoundingClientRect();
      for (const fy of [0.15, 0.25, 0.35]) for (const fx of [0.4, 0.3, 0.5]) {
        const x = box.x + box.width * fx;
        const y = box.y + box.height * fy;
        if (document.elementFromPoint(x, y) === els.canvas) return { x, y };
      }
      return null;
    });
    expect(from, "some bare map to drag").not.toBeNull();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + 8 * i, from.y + 6 * i);
    await page.mouse.up();
    await settleCamera(page);
    const panned = await view();
    expect(panned.tx, "dragging sideways moves the map").toBeGreaterThan(start.tx);
    expect(panned.ty, "dragging down moves the map").toBeGreaterThan(start.ty);
    await settleCamera(page);
    expect((await view()).tx, "the map is not pulled back").toBe(panned.tx);
    await page.mouse.move(from.x, from.y);
    await page.mouse.wheel(0, -400);
    await settleCamera(page);
    expect((await view()).scale, "the wheel zooms in").toBeGreaterThan(panned.scale);
  });
});

test.describe("a town frame that has drifted is put right by the next fix", () => {
  test.use({ geolocation: { latitude: 51.6417, longitude: 0.0575, accuracy: 10 }, permissions: ["geolocation"] });

  test("/places/loughton/ refits the whole town after a camera drift and a new fix", async ({ page, context }) => {
    await open(page, "/places/loughton/");
    await page.waitForFunction(() => state.userLocation && townFrameScope());
    await settleCamera(page);
    const wholeTown = () => page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const [west, south, east, north] = townFrameScope().town.bounds;
      const slack = Math.min(rect.width, rect.height) * 0.04;
      return [[west, north], [east, north], [east, south], [west, south]].map(([lon, lat]) => worldToScreen(projectLonLat(lon, lat)))
        .every((c) => c.x >= rect.x - slack && c.x <= rect.x + rect.width + slack && c.y >= rect.y - slack && c.y <= rect.y + rect.height + slack);
    });
    expect(await wholeTown()).toBe(true);
    // The frame ends up off (a late layout change, say), and the reader has not touched the map.
    await page.evaluate(() => { state.viewport.tx += state.canvasLogicalWidth * 0.6; requestDraw(); });
    expect(await wholeTown()).toBe(false);
    await context.setGeolocation({ latitude: 51.6421, longitude: 0.0579, accuracy: 10 });
    await page.waitForFunction(() => { const rect = bestVisibleCanvasRect(); const [w, s, e2, n] = townFrameScope().town.bounds; const a = worldToScreen(projectLonLat(w, n)); const b = worldToScreen(projectLonLat(e2, s)); return a.x >= rect.x - 20 && b.x <= rect.x + rect.width + 20; });
    await settleCamera(page);
    expect(await wholeTown()).toBe(true);
  });
});

test.describe("a town map the reader has moved stays where they left it", () => {
  test.use({ geolocation: { latitude: 51.6417, longitude: 0.0575, accuracy: 10 }, permissions: ["geolocation"] });

  test("/places/loughton/ is not pulled back after a drag and a new fix", async ({ page, context }) => {
    await open(page, "/places/loughton/");
    await page.waitForFunction(() => state.userLocation && townFrameScope());
    await settleCamera(page);
    const from = await page.evaluate(() => {
      const box = els.canvas.getBoundingClientRect();
      for (const fy of [0.15, 0.25, 0.35]) for (const fx of [0.4, 0.3, 0.5]) {
        const x = box.x + box.width * fx;
        const y = box.y + box.height * fy;
        if (document.elementFromPoint(x, y) === els.canvas) return { x, y };
      }
      return null;
    });
    expect(from, "some bare map to drag").not.toBeNull();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + 12 * i, from.y + 9 * i);
    await page.mouse.up();
    // The baseline is taken once the drag's own aftermath (the sheet and pins settling on a slow runner) is over, so only the fix can move it.
    await waitForUiToSettle(page);
    await settleCamera(page);
    // A fix's marker glide is what slides a following map under the reader; it must leave a hand-moved town alone.
    const slid = await page.evaluate(() => { const before = state.viewport.tx; panViewportWithUser({ x: 0, y: 0 }, { x: 30, y: 20 }); return state.viewport.tx - before; });
    expect(slid, "a fix's marker glide does not slide the reader's town map").toBe(0);
    const moved = await page.evaluate(() => ({ tx: Math.round(state.viewport.tx), ty: Math.round(state.viewport.ty), off: townFrameOffScreen() }));
    expect(moved.off, "the drag took the town off its frame").toBe(true);
    await context.setGeolocation({ latitude: 51.6421, longitude: 0.0579, accuracy: 10 });
    await page.waitForFunction(() => state.userLocation.latitude > 51.642);
    // The check that follows a fix, run now (it also runs on a timer after each fit).
    await page.evaluate(() => refitTownFrameIfOff());
    await settleCamera(page);
    const after = await page.evaluate(() => ({ tx: Math.round(state.viewport.tx), ty: Math.round(state.viewport.ty) }));
    expect(after, "the reader's pan is kept").toEqual({ tx: moved.tx, ty: moved.ty });
  });
});
