// @ts-check
// A /nearby/<slug>/ category landing (a subfilter such as plaques, pubs or monuments, or a whole group)
// with no real location opens as a survey of every place in that category round Epping Forest: the
// camera frames them all, there is no radius ring or radius pill, and the list is the nearest-first
// "all" list. Sharing a real location brings the ordinary radius view back.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

async function openLanding(page, path) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await waitForUiToSettle(page);
}

// Pins of the page's own filters outside the part of the canvas the inspector leaves free.
function pinsOutsideView(page) {
  return page.evaluate(() => {
    const rect = visibleCanvasRect();
    const entries = allEntriesForActiveFilters().filter((e) => Number.isFinite(e.item.latitude) && Number.isFinite(e.item.longitude));
    const outside = entries
      .map((e) => worldToScreen(projectLonLat(e.item.longitude, e.item.latitude)))
      .filter((p) => p.x < rect.x || p.x > rect.x + rect.width || p.y < rect.y || p.y > rect.y + rect.height).length;
    return { total: entries.length, outside };
  });
}

const SURVEYS = [
  { name: "plaques", path: "/nearby/plaques/", title: "Nearby Plaques" },
  { name: "pubs", path: "/nearby/pubs/", title: "Nearby Pubs & bars" },
  { name: "monuments", path: "/nearby/monuments/", title: "Nearby Monuments" },
  { name: "a group page", path: "/nearby/food/", title: "Nearby Food" },
];

test.describe("Category landing without a real location", () => {
  for (const survey of SURVEYS) {
    test(`${survey.name}: shows every place on the map, no ring and no radius pill`, async ({ page }) => {
      await openLanding(page, survey.path);
      expect(await page.evaluate(() => state.userLocation && state.userLocation.isDefault)).toBe(true);
      await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
      expect(await page.evaluate(() => walkingRadiusOff())).toBe(true);
      // The reveal eases the camera in, so wait for every pin to be framed rather than sampling mid-move.
      await expect.poll(async () => {
        const { total, outside } = await pinsOutsideView(page);
        expect(total).toBeGreaterThan(3);
        return outside;
      }, { timeout: 20000 }).toBe(0);
      await expect.poll(() => page.evaluate(() => walkingRingRadiusOpacity())).toBe(0);
    });
  }

  test("trees: frames all ~25k trees without listing them all", async ({ page }) => {
    await openLanding(page, "/nearby/trees/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    expect(await page.evaluate(() => nearbyCameraFitPoints().length)).toBeGreaterThan(1000);
    expect(await page.locator(".nearest-list > li").count()).toBeLessThan(500);
  });

  test("lists places from beyond the 30 minute walk, nearest first", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    const farther = await page.evaluate(() => {
      const radiusMetres = walkingDistanceToMetres(LANDING_PAGE_WALKING_DISTANCE_MINUTES);
      return overviewItemsForActiveFilter().filter((entry) => entry.metres > radiusMetres).length;
    });
    expect(farther).toBeGreaterThan(0);
    await expect(page.locator("#inspectorType")).toHaveText("Nearest Pubs and bars around High Beach");
  });

  test("data arriving late does not move a camera the reader has panned", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    const framed = await page.evaluate(() => ({ ...state.viewport }));
    const box = await page.locator("#mapCanvas").boundingBox();
    // A point on the bare map, clear of the inspector panel that overlays part of the canvas.
    const from = await page.evaluate((b) => {
      for (const fy of [0.5, 0.3, 0.7]) for (const fx of [0.9, 0.8, 0.7, 0.6]) {
        const x = b.x + b.width * fx, y = b.y + b.height * fy;
        if (document.elementFromPoint(x, y)?.tagName === "CANVAS") return { x, y };
      }
      return null;
    }, box);
    expect(from).not.toBeNull();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + i * 12, from.y + i * 9);
    await page.mouse.up();
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => ({ ...state.viewport }));
    expect(before.tx).not.toBe(framed.tx);
    // A late dataset adds a place far outside the framed box, as trees or places arriving after boot do.
    await page.evaluate(() => {
      const far = { ...state.landmarks.find((place) => matchesPlaceFilter(place, "pubs")), latitude: 51.9, longitude: 0.6 };
      state.landmarks = state.landmarks.concat([far]);
      refitCategorySurveyAfterData();
    });
    // The refit is skipped synchronously; wait for the late place to be counted and the UI to settle.
    await expect.poll(() => page.evaluate(() => categorySurveyFitPoints().length)).toBeGreaterThan(0);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => ({ ...state.viewport }))).toEqual(before);
  });

  test("wheel on a survey landing zooms the map and leaves the radius alone", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
    const scale = await page.evaluate(() => state.viewport.scale);
    const box = await page.locator("#mapCanvas").boundingBox();
    const at = await page.evaluate((b) => {
      for (const fy of [0.5, 0.3, 0.7]) for (const fx of [0.9, 0.8, 0.7, 0.6]) {
        const x = b.x + b.width * fx, y = b.y + b.height * fy;
        if (document.elementFromPoint(x, y)?.tagName === "CANVAS") return { x, y };
      }
      return null;
    }, box);
    expect(at).not.toBeNull();
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate(() => state.viewport.scale)).toBeGreaterThan(scale * 1.05);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(minutes);
  });

  test("returning to a landing after leaving it starts a fresh survey camera", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    await page.evaluate(() => { markSurveyCameraMoved(); });
    expect(await page.evaluate(() => surveyCameraMovedByReader())).toBe(true);
    await page.evaluate(() => { state.overviewFiltersEphemeral = false; categoryLandingSurvey(); });
    expect(await page.evaluate(() => state.surveyCameraMovedFor)).toBeNull();
  });

  test("an explicit ?radius= is the reader's own choice, so no survey", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/?radius=10");
    expect(await page.evaluate(() => categoryLandingSurvey())).toBe(false);
    expect(await page.evaluate(() => walkingRadiusOff())).toBe(false);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(10);
    expect(await page.evaluate(() => walkingRingRadiusOpacity())).toBeGreaterThan(0.9);
  });

  test("the plain Nearby screen still uses its radius", async ({ page }) => {
    await openLanding(page, "/nearby");
    expect(await page.evaluate(() => walkingRadiusOff())).toBe(false);
  });

  test("snapshot: nearby plaques landing, zoomed out over every plaque", async ({ page }) => {
    await openLanding(page, "/nearby/plaques/");
    await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-plaques-landing-survey.png", { fullPage: false });
  });

  test("snapshot: nearby pubs landing, zoomed out over every pub", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-pubs-landing-survey.png", { fullPage: false });
  });
});

test.describe("Category landing with a real location", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  for (const survey of SURVEYS.slice(0, 2)) {
    test(`${survey.name}: brings back the radius pill and draws the ring`, async ({ page }) => {
      await openLanding(page, survey.path);
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      await expect(page.locator('[data-action="toggle-radius"]')).toBeVisible();
      expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(30);
      expect(await page.evaluate(() => walkingRadiusOff())).toBe(false);
      // The ring is drawn and the camera has left the whole-forest framing for the ring.
      await expect.poll(() => page.evaluate(() => walkingRingRadiusOpacity())).toBeGreaterThan(0.9);
      await expect.poll(() => page.evaluate(() => Boolean(walkingRadiusScreenGeometry(true)))).toBe(true);
      await expect.poll(async () => (await pinsOutsideView(page)).outside).toBeGreaterThan(0);
    });
  }

  test("snapshot: nearby plaques landing, with a real location and the radius", async ({ page }) => {
    await openLanding(page, "/nearby/plaques/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect(page.locator('[data-action="toggle-radius"]')).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-plaques-landing-radius.png", { fullPage: false });
  });

  test("snapshot: nearby pubs landing, with a real location and the radius", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect(page.locator('[data-action="toggle-radius"]')).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-pubs-landing-radius.png", { fullPage: false });
  });
});
