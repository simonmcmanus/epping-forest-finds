// @ts-check
// A /nearby/<slug>/ category landing (a subfilter such as plaques, pubs or monuments, or a whole group)
// opens as a survey of every place in that category round Epping Forest, with or without a real location:
// the camera frames them tightly (never zoomed out past the forest-wide fit), there is no radius ring or radius pill,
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

// Pins of the page's own filters outside the part of the canvas the inspector leaves free. A stray place well
// beyond the forest (a station or shop in the suburbs) is not framed: the survey is held to the forest outline
// plus a small margin, so only pins inside that are counted as "should be in view".
function pinsOutsideView(page) {
  return page.evaluate(() => {
    const rect = visibleCanvasRect();
    const forest = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const layer of state.layers) {
      if (layer.key !== "forest") continue;
      forEachGeojsonCoordinate(layer.data, ([lon, lat]) => {
        const p = projectLonLat(lon, lat);
        forest.minX = Math.min(forest.minX, p.x); forest.maxX = Math.max(forest.maxX, p.x);
        forest.minY = Math.min(forest.minY, p.y); forest.maxY = Math.max(forest.maxY, p.y);
      });
    }
    const marginX = (forest.maxX - forest.minX) * 0.03, marginY = (forest.maxY - forest.minY) * 0.03;
    const inForest = (p) => !Number.isFinite(forest.minX) || (p.x >= forest.minX - marginX && p.x <= forest.maxX + marginX
      && p.y >= forest.minY - marginY && p.y <= forest.maxY + marginY);
    const entries = allEntriesForActiveFilters().filter((e) => Number.isFinite(e.item.latitude) && Number.isFinite(e.item.longitude));
    const outside = entries
      .map((e) => projectLonLat(e.item.longitude, e.item.latitude))
      .filter(inForest)
      .map((p) => worldToScreen(p))
      .filter((p) => p.x < rect.x || p.x > rect.x + rect.width || p.y < rect.y || p.y > rect.y + rect.height).length;
    return { total: entries.length, outside };
  });
}

// The survey frames the category's own points tightly but never zooms out past the forest-wide fit of the data
// that is drawn (the forest outline, with a small margin), and never out to a far-off outlying
// place. Measured on the settled camera: the viewport scale is at least the scale that just fits that extent, and
// the category's own bounding box takes up at least half the free canvas width or height.
async function expectFramedTightly(page) {
  await expect.poll(() => page.evaluate(() => {
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const pad = 54 * pixelRatio();
    const forest = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
    for (const layer of state.layers) {
      forEachGeojsonCoordinate(layer.data, ([lon, lat]) => {
        const p = projectLonLat(lon, lat);
        forest.minX = Math.min(forest.minX, p.x); forest.maxX = Math.max(forest.maxX, p.x);
        forest.minY = Math.min(forest.minY, p.y); forest.maxY = Math.max(forest.maxY, p.y);
      });
    }
    const wideScale = Math.min((rect.width - 2 * pad) / ((forest.maxX - forest.minX) * 1.06), (rect.height - 2 * pad) / ((forest.maxY - forest.minY) * 1.06));
    return { notWiderThanForest: state.viewport.scale >= wideScale * 0.99 };
  }), { timeout: 20000 }).toMatchObject({ notWiderThanForest: true });
  const share = await page.evaluate(() => {
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const pts = categorySurveyFitPoints().map((p) => worldToScreen(p));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    return Math.max((Math.max(...xs) - Math.min(...xs)) / rect.width, (Math.max(...ys) - Math.min(...ys)) / rect.height);
  });
  expect(share, "the category's points fill at least half the canvas, not a third of it").toBeGreaterThan(0.5);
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

  test("monuments: every pin is in view and the camera is never wider than the forest fit", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    expect((await pinsOutsideView(page)).total).toBeGreaterThan(50);
    await expectFramedTightly(page);
  });

  test("trees: frames all ~25k trees without listing them all", async ({ page }) => {
    await openLanding(page, "/nearby/trees/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    expect(await page.evaluate(() => categorySurveyFitPoints().length)).toBeGreaterThan(1000);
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

// The framing is the category's own box, not the whole forest plus a far-off outlier: a group with many points
// (food, trees) and a single subfilter (pubs) fill the canvas, a sparse category (plaques) is still framed and in view.
for (const [label, options] of [["without a real location", {}], ["with a real location", { geolocation: FOREST_LOCATION, permissions: ["geolocation"] }]]) {
  test.describe(`Category landing framing ${label}`, () => {
    test.use(options);
    for (const path of ["/nearby/food/", "/nearby/pubs/", "/nearby/trees/", "/nearby/plaques/"]) {
      test(`${path}: all points in view, tightly framed, never wider than the forest fit`, async ({ page }) => {
        await openLanding(page, path);
        if (options.geolocation) await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
        await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
        await waitForUiToSettle(page);
        expect((await pinsOutsideView(page)).total).toBeGreaterThan(3);
        await expectFramedTightly(page);
      });
    }
  });
}

test.describe("Zooming from a category survey into a place", () => {
  test("a selection zoom from the survey view takes longer than the same selection from a near view", async ({ page }) => {
    // Reduced motion (the suite default) lands a deliberate move at once: this is about the animated move.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openLanding(page, "/nearby/pubs/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    // The duration of the camera tween a selection from `startScale` starts, read from the animation state.
    const durationFrom = (scaleFactor) => page.evaluate((factor) => {
      stopViewportAnimation();
      const place = state.landmarks.find((candidate) => matchesPlaceFilter(candidate, "pubs"));
      const point = projectLonLat(place.longitude, place.latitude);
      const target = { scale: state.viewport.scale * 60, tx: 0, ty: 0 };
      const from = state.viewport.scale * factor;
      state.viewport = { scale: from, tx: els.canvas.width / 2 - point.x * from, ty: els.canvas.height / 2 - point.y * from };
      target.tx = els.canvas.width / 2 - point.x * target.scale;
      target.ty = els.canvas.height / 2 - point.y * target.scale;
      moveCamera(target, 520, undefined, { deliberate: true });
      const duration = state.viewportAnimationDuration;
      stopViewportAnimation();
      return duration;
    }, scaleFactor);
    const farOut = await durationFrom(1);
    const nearView = await durationFrom(20);
    expect(nearView, "a short zoom keeps a short duration").toBeLessThan(1000);
    expect(farOut, "a forest-wide zoom into a place is slow").toBeGreaterThan(1500);
    expect(farOut).toBeGreaterThan(nearView * 1.5);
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

  test("monuments: with a real location, every pin is in view and the camera is never wider than the forest fit", async ({ page }) => {
    await openLanding(page, "/nearby/monuments/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    await waitForUiToSettle(page);
    const { total, outside } = await pinsOutsideView(page);
    expect(total).toBeGreaterThan(50);
    expect(outside).toBe(0);
    expect(await page.evaluate(() => walkingRingRadiusOpacity())).toBe(0);
    await expectFramedTightly(page);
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
    await expectFramedTightly(page);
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
