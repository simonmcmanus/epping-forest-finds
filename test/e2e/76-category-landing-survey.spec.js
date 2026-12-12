// @ts-check
// A /nearby/<slug>/ category landing (a subfilter such as plaques, pubs or monuments, or a whole group)
// opens as a survey of every place in that category round Epping Forest, with or without a real location:
// the camera frames them all (never tighter than the whole forest), there is no radius ring or radius pill,
// and the list is the nearest-first "all" list (from the real fix when shared, else High Beach).
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };

// A real moved fix (about 400 m east): wait for the app to take it, then for the camera to settle.
async function moveGpsFix(page) {
  const before = await page.evaluate(() => state.userLocation.point.x);
  await page.context().setGeolocation({ latitude: FOREST_LOCATION.latitude, longitude: FOREST_LOCATION.longitude + 0.006, accuracy: 10 });
  await page.waitForFunction((x) => state.userLocation.point.x !== x, before, { timeout: 20000 });
  await waitForUiToSettle(page);
}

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

// The survey never frames tighter than the whole forest: once settled, the forest's own four corners are on screen.
async function expectAsWideAsForest(page) {
  await expect.poll(() => page.evaluate(() => {
    const rect = visibleCanvasRect();
    const b = state.bounds;
    return [[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]].map(([x, y]) => worldToScreen({ x, y }))
      .every((p) => p.x >= rect.x - 1 && p.x <= rect.x + rect.width + 1 && p.y >= rect.y - 1 && p.y <= rect.y + rect.height + 1);
  }), { timeout: 20000 }).toBe(true);
}

// A steady compass reading, as a phone held still reports it (Chrome reports 360 minus alpha: alpha 300 faces 60).
async function emitCompassHeading(page) {
  await page.evaluate(async () => {
    for (let i = 0; i < 40; i += 1) {
      window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 300, beta: 0, gamma: 0, absolute: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
  });
  await expect.poll(() => page.evaluate(() => Math.round(state.compassHeading))).toBe(60);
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

  test("monuments: frames at least the whole forest, with every pin in view", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    expect((await pinsOutsideView(page)).total).toBeGreaterThan(50);
    await expectAsWideAsForest(page);
  });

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
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await page.evaluate(() => { markSurveyCameraMoved(); });
    expect(await page.evaluate(() => surveyCameraMovedByReader())).toBe(true);
    // Another landing is another survey: the hand-moved flag does not carry over to it.
    await page.evaluate(() => navigateInApp("/nearby/plaques/"));
    await page.waitForFunction(() => state.overviewFilters.join(",") === "plaques");
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => surveyCameraMovedByReader())).toBe(false);
    // And coming back to the first one is fresh too.
    await page.evaluate(() => { markSurveyCameraMoved(); });
    await page.evaluate(() => navigateInApp("/nearby/"));
    await waitForUiToSettle(page);
    await page.evaluate(() => navigateInApp("/nearby/pubs/"));
    await page.waitForFunction(() => state.overviewFilters.join(",") === "pubs");
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => surveyCameraMovedByReader())).toBe(false);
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

  for (const survey of SURVEYS) {
    test(`${survey.name}: keeps the survey (no ring, no pill, camera on the category)`, async ({ page }) => {
      await openLanding(page, survey.path);
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      await waitForUiToSettle(page);
      await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
      expect(await page.evaluate(() => walkingRadiusOff())).toBe(true);
      expect(await page.evaluate(() => walkingRingRadiusOpacity())).toBe(0);
      await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    });
  }

  test("a GPS fix after the survey is framed does not pull the camera back to the user", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => ({ ...state.viewport }));
    await moveGpsFix(page);
    expect(await page.evaluate(() => ({ ...state.viewport }))).toEqual(before);
  });

  test("monuments: every pin is in view and the camera is at least as wide as the forest fit", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    const { total, outside } = await pinsOutsideView(page);
    expect(total).toBeGreaterThan(50);
    expect(outside).toBe(0);
    expect(await page.evaluate(() => walkingRingRadiusOpacity())).toBe(0);
    await expectAsWideAsForest(page);
  });

  test("monuments: a compass heading neither turns nor tilts the survey, and every pin stays in view", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await emitCompassHeading(page);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => headingUpActive())).toBe(false);
    expect(await page.evaluate(() => currentNavigationMapRotationDegrees())).toBe(0);
    expect(await page.evaluate(() => tiltActive())).toBe(false);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
  });

  test("ponds and streams: the survey frames every water feature", async ({ page }) => {
    await openLanding(page, "/nearby/ponds-streams/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    const { total, fitted } = await page.evaluate(() => ({
      total: state.waterFeatures.length,
      fitted: categorySurveyFitPoints().length,
    }));
    expect(total).toBeGreaterThan(3);
    expect(fitted).toBe(total);
  });

  test("snapshot: nearby monuments landing, with a real location, still zoomed out with no radius", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await expect(page.locator('[data-action="toggle-radius"]')).toHaveCount(0);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-monuments-landing-real-location-survey.png", { fullPage: false });
  });
});

// The plain Nearby screen's "All" pill is the same radius-off behaviour as a category landing: the camera
// frames every pin of the active filters and the forest, shows no ring, and a GPS fix never moves it.
test.describe("Plain Nearby with the radius pill on All", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("All frames every pin and the forest with no ring, ignores a GPS fix, and a radius brings the ring framing back", async ({ page }) => {
    await openLanding(page, "/nearby");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => walkingRingRadiusOpacity())).toBeGreaterThan(0.9);
    const ringScale = await page.evaluate(() => state.viewport.scale);

    await page.locator('[data-action="toggle-radius"]').click();
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    expect((await pinsOutsideView(page)).total).toBeGreaterThan(50);
    await expectAsWideAsForest(page);
    await expect.poll(() => page.evaluate(() => walkingRingRadiusOpacity())).toBe(0);
    expect(await page.evaluate(() => state.viewport.scale)).toBeLessThan(ringScale);

    // A compass heading leaves the survey north-up and flat, with every pin still in view.
    await emitCompassHeading(page);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => currentNavigationMapRotationDegrees())).toBe(0);
    expect(await page.evaluate(() => tiltActive())).toBe(false);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);

    const before = await page.evaluate(() => ({ ...state.viewport }));
    await moveGpsFix(page);
    expect(await page.evaluate(() => ({ ...state.viewport }))).toEqual(before);

    await page.locator('[data-action="toggle-radius"]').click();
    await expect.poll(() => page.evaluate(() => state.viewport.scale), { timeout: 20000 }).toBeGreaterThan(ringScale * 0.9);
    await expect.poll(() => page.evaluate(() => walkingRingRadiusOpacity())).toBeGreaterThan(0.9);
  });
});
