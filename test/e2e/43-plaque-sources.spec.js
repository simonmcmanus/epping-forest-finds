// @ts-check
const { test, expect } = require("@playwright/test");

// Source responses arrive independently online and from the offline data cache.
for (const firstSource of ["osm", "curated"]) {
  test(`a linked blue plaque keeps one pin and its history when ${firstSource} loads first`, async ({ page }) => {
    const { skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, useSourcePlaces } = require("./helpers");
    await useSourcePlaces(page);
    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    let releaseSecond;
    const secondReady = new Promise(resolve => { releaseSecond = resolve; });
    let releaseUnrelated;
    const unrelatedReady = new Promise(resolve => { releaseUnrelated = resolve; });
    let releaseMetadata;
    const metadataReady = new Promise(resolve => { releaseMetadata = resolve; });
    await page.route("**/data/business-slugs.json", async route => {
      await metadataReady;
      await route.fulfill({ json: { entries: [{ id: "folklore-42", slug: "blue-plaque-a-writer" }] } });
    });
    const osm = { type: "FeatureCollection", features: [{
      type: "Feature", id: "node/42", geometry: { type: "Point", coordinates: [0.037454, 51.667591] },
      properties: { id: "node/42", name: "A Writer", category: "memorial", categoryLabel: "Memorial", historic: "memorial" },
    }] };
    const curated = { locations: [{
      id: "folklore-42", osm_id: "node/42", name: "Blue Plaque: A Writer", category: ["blue plaque"],
      coordinates: { latitude: 51.668, longitude: 0.038 }, story: "The writer lived here.",
    }] };
    await page.route("**/data/local-landmarks-*.geojson", async route => {
      if (route.request().url().includes("historic")) {
        if (firstSource !== "osm") await secondReady;
        await route.fulfill({ json: osm });
      } else if (route.request().url().includes("food")) {
        await unrelatedReady;
        await route.fulfill({ json: { features: [{ type: "Feature", geometry: { type: "Point", coordinates: [0.037, 51.667] }, properties: { id: "node/99", name: "A cafe", category: "cafe" } }] } });
      } else await route.fulfill({ json: { features: [] } });
    });
    await page.route("**/data/epping_forest_folklore_locations.json", async route => {
      if (firstSource !== "curated") await secondReady;
      await route.fulfill({ json: curated });
    });
    await page.goto("/nearby");
    try {
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && state.landmarks.some(p => p.id === "node/42"));
      await page.goto("/nearby#place=id%3Anode%2F42");
      await expect(page.locator("#inspectorTitle")).toContainText("Writer");
    } finally { releaseSecond(); }
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", "data/icons/blue-plaques.png");
    await expect(page.locator("#inspectorBody")).toContainText("The writer lived here.");
    const pins = await page.evaluate(() => state.landmarks.filter(p => p.id === "node/42" || p.id === "folklore-42").map(p => ({ id: p.id, latitude: p.latitude, longitude: p.longitude })));
    expect(pins).toEqual([{ id: "node/42", latitude: 51.667591, longitude: 0.037454 }]);
    releaseUnrelated();
    await page.waitForFunction(() => state.landmarks.some(p => p.id === "node/99"));
    const selectedOpacity = await page.evaluate(() => markerOpacityFor("landmark", state.landmarks.find(p => p.id === "node/42")));
    expect(selectedOpacity).toBe(1);
    releaseMetadata();
    await expect.poll(() => page.evaluate(() => findPlaceByFindSlug("blue-plaque-a-writer")?.id)).toBe("node/42");
    expect(await page.evaluate(() => markerOpacityFor("landmark", state.landmarks.find(p => p.id === "node/42")))).toBe(1);
    // Previously shared links to the curated record still resolve to the combined place.
    await page.goto("/nearby#place=id%3Afolklore-42");
    await expect(page.locator("#inspectorTitle")).toHaveText("A Writer");
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
  });
}

for (const failedSource of ["osm", "curated"]) {
  test(`old plaque links remain usable when the ${failedSource} source fails`, async ({ page }) => {
    const { skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, useSourcePlaces } = require("./helpers");
    await useSourcePlaces(page);
    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.route("**/data/business-slugs.json", route => route.fulfill({ json: { entries: [{ id: "folklore-42", slug: "blue-plaque-a-writer" }] } }));
    await page.route("**/data/local-landmarks-*.geojson", route => {
      if (!route.request().url().includes("historic")) return route.fulfill({ json: { features: [] } });
      if (failedSource === "osm") return route.abort();
      return route.fulfill({ json: { features: [{
        type: "Feature", geometry: { type: "Point", coordinates: [0.037454, 51.667591] },
        properties: { id: "node/42", aliasIds: ["folklore-42"], name: "A Writer", category: "memorial", memorial: "blue_plaque" },
      }] } });
    });
    await page.route("**/data/epping_forest_folklore_locations.json", route => {
      if (failedSource === "curated") return route.abort();
      return route.fulfill({ json: { locations: [{
        id: "folklore-42", osm_id: "node/42", name: "Blue Plaque: A Writer", category: ["blue plaque"],
        coordinates: { latitude: 51.667591, longitude: 0.037454 },
      }] } });
    });
    await page.goto("/nearby#place=id%3Afolklore-42");
    await expect(page.locator("#inspectorTitle")).toContainText("Writer");
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
    await expect(page.locator("#inspectorTitleEmoji img")).toHaveAttribute("src", "data/icons/blue-plaques.png");
    await expect.poll(() => page.evaluate(() => findPlaceByFindSlug("blue-plaque-a-writer")?.id)).toBe("node/42");
  });
}

test("walking time finishes loading after the selected plaque record is refreshed", async ({ page }) => {
  const { setup } = require("./helpers");
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: 51.64865, longitude: 0.0522 });
  await setup(page);
  // The routing graph is built lazily, on timers the paused clock below would hold back; with the graph still being
  // made the chip says "Working out the walking route" (a different state), so let it finish first.
  await page.evaluate(() => ensureRoutingGraph());
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30_000 });
  const clockTime = new Date("2026-11-15T12:00:00Z");
  await page.clock.install({ time: clockTime });
  // The installed clock keeps running in real time until paused, so a pause point fixed relative to
  // the install time can already be in the past when a loaded machine delays this call. Read the
  // page's current fake time and pause a little ahead of that instead.
  const pageNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(pageNow + 5_000));
  await page.evaluate(() => {
    const place = state.landmarks.find(p => p.id === "node/13049742876");
    if (!place || !hasRealLocation()) throw new Error("Plaque and shared location must be available");
    state.selected = { type: "landmark", item: place };
    showLandmarkDetails(place, distanceFromUser(place));
    // Metadata/source updates replace the selected record without navigating away.
    state.selected.item = { ...place };
  });
  await expect(page.locator('[data-live-field="distance"] .walk-chip--pending')).toBeVisible();
  await page.clock.runFor(500);
  await expect(page.locator('[data-live-field="distance"] .walk-chip--ready')).toBeVisible();
});

test.describe("a blue plaque's detail page", () => {
  test.beforeEach(async ({ page }) => {
    const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");
    await setup(page);
    await page.waitForFunction(() => state.dataLoaded && state.landmarks.some(p => placePrimaryFilterKey(p) === "blue_plaques"));
    const id = await page.evaluate(() => state.landmarks.find(p => placePrimaryFilterKey(p) === "blue_plaques").id);
    await page.goto(`/nearby#place=id%3A${encodeURIComponent(id)}`);
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  });

  test("links its Plaques category under Related", async ({ page }) => {
    const related = page.locator("#inspectorBody .detail-section-heading", { hasText: "Related" });
    await expect(related).toBeVisible();
    await expect(page.locator('#inspectorBody .related-cards a[href^="/nearby/plaques/"]').filter({ hasText: "Plaques" })).toBeVisible();
  });

  test("uses the plaque subject as its title and puts its description above the address", async ({ page }) => {
    const id = await page.evaluate(() => state.landmarks.find(p => p.id === "folklore-103")?.id);
    expect(id).toBe("folklore-103");
    await page.goto(`/nearby#place=id%3A${encodeURIComponent(id)}`);
    await expect(page.locator("#inspectorTitle")).toHaveText("Former Loughton Bus Garage");
    await expect(page.locator("#inspectorType")).toHaveText("Blue plaque");
    await expect(page.locator(".details-description")).toHaveText("Home of the former Loughton Bus Garage, 1923-1953.");

    const descriptionBox = await page.locator(".details-description").boundingBox();
    const addressBox = await page.locator(".place-detail > dl").boundingBox();
    expect(descriptionBox.y).toBeLessThan(addressBox.y);
    await expect(page.locator("#inspectorBody")).not.toContainText("high for plaque/address, house-level for coordinate");
    expect(await page.evaluate(() => Object.prototype.hasOwnProperty.call(state.landmarks.find(p => p.id === "folklore-103"), "confidence"))).toBe(false);
  });

  test("snapshot: blue plaque detail with Related tiles", async ({ page }) => {
    const related = page.locator("#inspectorBody .detail-section-heading", { hasText: "Related" });
    await related.scrollIntoViewIfNeeded();
    await expect(related).toBeVisible();
    await expect(page).toHaveScreenshot("blue-plaque-detail-related.png", { fullPage: false });
  });
});

// A single plaque pinned on a real raised town is a location, not merely a zoom target.
// In particular, a slow animation frame must not leave the preceding town panel in view.
test("a blue plaque pin opens its detail after slow frames and repeated Back @desktop", async ({ page, isMobile }) => {
  const { skipOnboarding, mockCowApi, waitForUiToSettle } = require("./helpers");
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.route("**/api/features*", route => route.fulfill({ json: { community: true } }));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    window.__placesMap3dForce = true;
    // Use the real renderer's camera and hit testing, without drawing every WebGL frame in software.
    for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
      WebGL2RenderingContext.prototype[name] = () => {};
    }
  });
  await page.goto("/places/loughton/nearby/?show=plaques");
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && !routerBooting);
  await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner, #compassCalibrationBanner { display: none !important; }" });
  const settled = () => page.waitForFunction(() => {
    const { mode, map } = placesMap3d;
    return mode === "town:loughton" && !state.viewportAnimationTo && map.state.fade === 1 && !map.state.moving;
  });
  await settled();
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  for (let i = 0; i < 3; i++) {
    const pin = await page.evaluate(() => {
      const dpr = pixelRatio();
      const { width, height } = placesMapStage().getBoundingClientRect();
      const { left, top, right, bottom } = placesMap3d.insets;
      return placesMap3d.painted.filter(m => m.items.length === 1 && m.items[0].plaqueSlug).map(m => {
        const [x, y] = [m.screenPt.x / dpr, m.screenPt.y / dpr - 25];
        return { x, y, path: placePagePath(m.items[0]), title: placeDetailTitle(m.items[0]) };
      }).find(p => p.x > left && p.x < width - right && p.y > top && p.y + 25 < height - bottom
        && [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].every(([x, y]) => document.elementFromPoint(p.x + x, p.y + y)?.matches(".places-map-3d-scene")));
    });
    expect(pin).toBeTruthy();
    if (i === 1) await page.evaluate(() => {
      const frame = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
      window.requestAnimationFrame = draw => setTimeout(() => frame(draw), 400);
      window.cancelAnimationFrame = id => { clearTimeout(id); cancel(id); };
      window.__restoreFrames = () => { window.requestAnimationFrame = frame; window.cancelAnimationFrame = cancel; };
    });
    if (isMobile) await page.touchscreen.tap(pin.x, pin.y); else await page.mouse.click(pin.x, pin.y);
    await expect(page).toHaveURL(new RegExp(pin.path));
    await expect(page.locator("#inspectorTitle")).toHaveText(pin.title);
    await expect(page.locator("#inspectorBody .place-detail")).toBeVisible();
    if (i === 1) await page.evaluate(() => window.__restoreFrames());
    await page.goBack();
    await expect(page).toHaveURL(/places\/loughton\/nearby\//);
    await settled();
    await waitForUiToSettle(page);
  }
  expect(errors).toEqual([]);
});
