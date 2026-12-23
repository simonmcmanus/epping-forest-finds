// @ts-check
// A /nearby/<slug>/ category landing (a subfilter such as plaques, pubs or monuments, or a whole group)
// opens as a survey of every place in that category round Epping Forest, with or without a real location:
// the camera frames every one of them tightly (nothing clamped out), there is no radius ring or radius pill,
// and the list is the nearest-first "all" list (from the real fix when shared, else High Beach).
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForUiToSettle, startCameraTrace, cameraMoves } = require("./helpers");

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

// Located points of the page's own filters outside the part of the canvas the inspector panel (desktop) or sheet
// (phone) leaves free, inset by a small margin so a pin is not touching the edge. EVERY located point counts:
// nothing is dropped for being far from the forest (a shop or station beyond it is still framed).
function pinsOutsideView(page) {
  return page.evaluate(() => {
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const live = bestVisibleCanvasRect();
    const inset = 16 * pixelRatio();
    // A pin is drawn above its point, so a point needs room above it for the pin (about 60 CSS px with its count badge) not to be cut off.
    const top = 70 * pixelRatio();
    const entries = allEntriesForActiveFilters().filter((e) => Number.isFinite(e.item.latitude) && Number.isFinite(e.item.longitude));
    const outsideOf = (r) => entries
      .map((e) => worldToScreen(projectLonLat(e.item.longitude, e.item.latitude)))
      .filter((p) => p.x < r.x + inset || p.x > r.x + r.width - inset || p.y < r.y + top || p.y > r.y + r.height - inset).length;
    return { total: entries.length, outside: Math.max(outsideOf(rect), outsideOf(live)) };
  });
}

// The survey frames the category's own points as tightly as the visible map area allows: on the settled camera the
// points' bounding box fills the visible area less only the fit's own breathing room (the fit padding on every side,
// and the room above for the pins). How big that is depends on how much of the canvas the sheet leaves free (a tall
// sheet on a phone leaves little, so the share is lower there), so the bound is relative to what the fit allows
// rather than a fixed share of the area. A fixed `minShare` is for a view that is not a survey fit.
async function expectFramedTightly(page, minShare) {
  const { share, fill } = await page.evaluate(() => {
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const focus = surveyFocusRect();
    const pad = DEFAULT_FIT_PADDING_PX * pixelRatio() * 2;
    const pts = categorySurveyFitPoints().map((p) => worldToScreen(p));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
    return {
      share: Math.max(spanX / rect.width, spanY / rect.height),
      // How much of the room the fit offers (the focus area less its padding) the points use, in the dimension that
      // limits the zoom: 1 is a perfectly tight fit.
      fill: Math.max(spanX / (focus.width - pad), spanY / (focus.height - pad)),
    };
  });
  if (minShare != null) expect(share, "the category's points fill most of the visible map area").toBeGreaterThan(minShare);
  else expect(fill, "the category's points fill the visible map area, less the fit padding").toBeGreaterThan(0.85);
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
  { name: "plaques", path: "/nearby/plaques/", title: "Plaques" },
  { name: "pubs", path: "/nearby/pubs/", title: "Pubs & bars" },
  { name: "monuments", path: "/nearby/monuments/", title: "Monuments" },
  { name: "a group page", path: "/nearby/food/", title: "Food" },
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

  test("monuments: every pin is in the visible map area and tightly framed", { tag: "@desktop" }, async ({ page }) => {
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
    await waitForUiToSettle(page);
    expect((await pinsOutsideView(page)).outside, "every tree stays in view once settled").toBe(0);
    await expectFramedTightly(page);
    expect(await page.locator(".nearest-list > li").count()).toBeLessThan(500);
  });

  test("lists places from beyond the 30 minute walk, nearest first", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    const farther = await page.evaluate(() => {
      const radiusMetres = walkingDistanceToMetres(LANDING_PAGE_WALKING_DISTANCE_MINUTES);
      return overviewItemsForActiveFilter().filter((entry) => entry.metres > radiusMetres).length;
    });
    expect(farther).toBeGreaterThan(0);
    await expect(page.locator("#inspectorBody .nearby-summary")).toHaveText("Showing pubs, nearest first to High Beach");
  });

  test("data arriving late does not move a camera the reader has panned", async ({ page }) => {
    await openLanding(page, "/nearby/pubs/");
    await expect.poll(async () => (await pinsOutsideView(page)).outside, { timeout: 20000 }).toBe(0);
    // Let the reveal ease finish, so it cannot take over from the drag.
    await waitForUiToSettle(page);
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
    // Up and left: the survey frame already sits at the pan limit down and right, so that drag cannot move it.
    for (let i = 1; i <= 12; i++) await page.mouse.move(from.x - i * 10, from.y - i * 8, { steps: 3 });
    await page.mouse.up();
    // The pan must have taken effect before the late data arrives.
    // The map slides along the axis the framed places leave free (a frame that fills the width only pans up and down).
    // More than a pixel's worth, so floating-point noise in tx/ty does not count as a pan.
    await expect.poll(() => page.evaluate(({ tx, ty }) => Math.hypot(state.viewport.tx - tx, state.viewport.ty - ty), { tx: framed.tx, ty: framed.ty }), { timeout: 10000 }).toBeGreaterThan(1);
    await waitForUiToSettle(page);
    const before = await page.evaluate(() => ({ ...state.viewport }));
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

  test("wheel on a survey landing zooms the map and leaves the radius alone", { tag: "@desktop" }, async ({ page }) => {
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

// The framing is the category's own box, not the whole forest (points are bounded only by the map-reach prune, so nothing is clamped out): a group with many points
// (food, trees) and a single subfilter (pubs) fill the canvas, a sparse category (plaques) is still framed and in view.
for (const [label, options] of [["without a real location", {}], ["with a real location", { geolocation: FOREST_LOCATION, permissions: ["geolocation"] }]]) {
  test.describe(`Category landing framing ${label}`, () => {
    test.use(options);
    for (const path of ["/nearby/food/", "/nearby/pubs/", "/nearby/trees/", "/nearby/plaques/", "/nearby/monuments/"]) {
      test(`${path}: every point in the visible map area, tightly framed`, async ({ page }) => {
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
    const surveyScale = await page.evaluate(() => state.viewport.scale);

    // Tap a real list row from the survey, and record the camera tween it starts.
    await startCameraTrace(page);
    const tapFirstRow = async () => {
      await page.evaluate(() => { window.__cameraTrace = []; });
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => cameraMoves(page).then((moves) => moves.filter((m) => m.kind === "tween").length)).toBeGreaterThan(0);
      await waitForUiToSettle(page);
      // The tap's zoom is the tween that changes the scale most. With the routing graph already built (it
      // is built when idle after boot) a later refit can follow it, landing on the scale it already reached.
      const tweens = (await cameraMoves(page)).filter((m) => m.kind === "tween");
      const zoomOf = (m) => Math.max(m.toScale / m.fromScale, m.fromScale / m.toScale);
      return tweens.reduce((best, m) => (zoomOf(m) > zoomOf(best) ? m : best));
    };
    const fromSurvey = await tapFirstRow();
    expect(fromSurvey.toScale, "the tap zooms in from the survey").toBeGreaterThan(surveyScale * 3);
    expect(fromSurvey.ms, "a forest-wide zoom into a place is given its whole journey").toBeGreaterThanOrEqual(550);

    // Back to the survey, zoom most of the way in by hand, then tap the same row: a shorter move.
    await page.locator("#inspectorBack").click();
    await waitForUiToSettle(page);
    await page.evaluate(() => {
      stopViewportAnimation();
      const centre = { x: els.canvas.width / 2, y: els.canvas.height / 2 };
      const world = { x: (centre.x - state.viewport.tx) / state.viewport.scale, y: (centre.y - state.viewport.ty) / state.viewport.scale };
      const scale = state.viewport.scale * 15;
      state.viewport = { scale, tx: centre.x - world.x * scale, ty: centre.y - world.y * scale };
      requestDraw();
    });
    const fromNear = await tapFirstRow();
    expect(fromNear.toScale / fromNear.fromScale, "the near tap zooms less").toBeLessThan(fromSurvey.toScale / fromSurvey.fromScale);
    expect(fromNear.ms, "so it takes less time than the survey journey").toBeLessThan(fromSurvey.ms);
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

  test("monuments: with a real location, every pin is in the visible map area and tightly framed", async ({ page }) => {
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

// Owner feedback on the preview: a blurb-only landing (monuments: nothing within the High Beach walk, so the
// generated page carries a sentence and no rows; plaques have since been given a list of their own on the page) used to sit with no list while the map showed every pin.
test.describe("Category landing list on the survey", () => {
  test("monuments: a loading state first, then every monument on the map listed nearest High Beach first", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // Record every body mutation from the first paint: the skeleton must be seen before any row, and the
    // heading must never flash through the generic "Nearby" while it waits.
    await page.addInitScript(() => {
      window.__seq = [];
      window.__titles = [];
      // Observe from the very first parse, before the app's own scripts can paint anything.
      const note = () => {
        const body = document.getElementById("inspectorBody");
        const title = document.getElementById("inspectorTitle");
        if (!body || !title) return;
        window.__titles.push(title.textContent);
        const kind = body.querySelector(".nearest-item") ? "rows" : body.querySelector(".nearby-skeleton") ? "skeleton" : "";
        if (kind && window.__seq[window.__seq.length - 1] !== kind) window.__seq.push(kind);
      };
      new MutationObserver(note).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await page.goto("/nearby/monuments/");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible({ timeout: 20000 });
    await waitForUiToSettle(page);
    const { rows, total, text } = await page.evaluate(() => ({
      rows: document.querySelectorAll("#inspectorBody .nearest-item").length,
      total: allEntriesForActiveFilters().length,
      text: document.getElementById("inspectorBody").textContent,
    }));
    expect(total).toBeGreaterThan(20);
    expect(rows).toBeGreaterThanOrEqual(Math.min(total, 10));
    expect(text).not.toContain("mapped and ready to walk to");
    expect(await page.evaluate(() => state.userLocation && state.userLocation.isDefault)).toBe(true);
    expect(await page.evaluate(() => window.__seq)).toEqual(["skeleton", "rows"]);
    expect(await page.evaluate(() => window.__titles.filter((t) => t === "Nearby"))).toEqual([]);
  });

  test("monuments: when boot cannot load the map data the blurb comes back instead of a skeleton that never ends", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    // loadMapData tolerates single failed files, so a dead network is simulated as boot's data step throwing.
    await page.route(/js\/loader\.js/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nloadMapData = async () => { throw new Error("map data unavailable"); };` });
    });
    await page.goto("/nearby/monuments/");
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0, { timeout: 20000 });
    await expect(page.locator("#inspectorBody")).toContainText("mapped and ready to walk to");
    await expect(page.locator("#inspectorTitle")).toHaveText("Monuments");
    await expect(page.locator("#inspectorBody")).not.toHaveAttribute("aria-busy", "true");
  });
});

// Owner feedback: a survey is far too zoomed out for 3D, so a compass pitch must never tilt it, through the
// first reveal and after opening a place and coming Back.
test.describe("A survey never tilts", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
  for (const path of ["/nearby/pubs/"]) {
    test(`${path} with a real fix and a raised phone stays flat through reveal and after a place and Back`, async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.addInitScript(() => {
        window.__maxTilt = 0;
        const tick = () => {
          try { if (typeof tiltRotateXDeg === "function") window.__maxTilt = Math.max(window.__maxTilt, tiltRotateXDeg(), state.renderedTiltRotateXDeg || 0); } catch {}
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        setInterval(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 300, beta: 60, gamma: 0, absolute: true })), 100);
      });
      await gotoAndWaitForMap(page, path);
      await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => state.tiltBetaTarget)).toBeGreaterThan(30);
      expect(await page.evaluate(() => window.__maxTilt)).toBe(0);

      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
      await page.locator("#inspectorBack, [data-action='back']").first().click();
      await expect.poll(() => page.evaluate(() => radiusOffSurvey() && !state.selected)).toBe(true);
      await waitForUiToSettle(page);
      expect(await page.evaluate(() => tiltRotateXDeg())).toBe(0);
      expect(await page.evaluate(() => state.renderedTiltRotateXDeg || 0)).toBe(0);
    });
  }
});

test.describe("Back from a place on a category landing", () => {
  test("the category panel is closed so a nearby item can be tapped straight away", async ({ page }) => {
    await openLanding(page, "/nearby/food/");
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
    await page.locator("#inspectorBack").click();
    await expect.poll(() => page.evaluate(() => !state.selected)).toBe(true);
    await waitForUiToSettle(page);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
  });
});

test.describe("Refit after the routing graph is ready", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("a refit that would land on the scale the camera already has starts no camera tween", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openLanding(page, "/nearby/pubs/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
    await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
    await waitForUiToSettle(page);
    // The graph finishing runs this refit; the camera is already framed, so it must not move.
    await startCameraTrace(page);
    await page.evaluate(() => { window.__cameraTrace = []; refitSelectionAfterRoutingGraphReady(); });
    await waitForUiToSettle(page);
    const moves = await cameraMoves(page);
    expect(moves.filter((m) => m.kind === "tween" && Math.abs(Math.log(m.toScale / m.fromScale)) < 0.001), "no tween at an unchanged scale").toEqual([]);
  });

  test("a refit at the scale the camera already has still glides when the centre has to move", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openLanding(page, "/nearby/pubs/");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    await page.locator("#inspectorBody .nearest-item").first().click();
    await expect.poll(() => page.evaluate(() => Boolean(state.selected))).toBe(true);
    await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
    await waitForUiToSettle(page);
    // Settle the camera on the fit first, so the next refit lands on the scale it already has.
    await page.evaluate(() => ensureUserAndSelectionVisible({ animate: false, force: true }));
    await waitForUiToSettle(page);
    await startCameraTrace(page);
    // Move the framing sideways without touching the zoom, so the selection and the user fall off the edge.
    await page.evaluate(() => {
      window.__cameraTrace = [];
      state.viewport.tx += visibleCanvasRect().width;
      refitSelectionAfterRoutingGraphReady();
    });
    await waitForUiToSettle(page);
    const moves = await cameraMoves(page);
    expect(moves.filter((m) => m.kind === "tween" && Math.abs(Math.log(m.toScale / m.fromScale)) < 0.001).length, "a tween runs although the scale is unchanged").toBeGreaterThan(0);
    const inView = await page.evaluate(() => {
      const rect = visibleCanvasRect();
      const screen = worldToScreen(selectedCompassTarget().point);
      return screen.x >= rect.x && screen.x <= rect.x + rect.width && screen.y >= rect.y && screen.y <= rect.y + rect.height;
    });
    expect(inView, "the selection is back in view").toBe(true);
  });
});
