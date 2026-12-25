// @ts-check
// Issue #772. Covers, for a pitched phone with and without a live compass heading:
//  - a place selected from a tilted free pan is framed on screen at the live pitch, and the same as when selected at rest;
//  - the first camera destination for that selection equals the at-rest framing even though the pan held an older
//    heading (fails if the held free-pan heading leaks into the selection fit);
//  - the selection's zoom then holds (within 13%) after landing.
// Known gap: the scale drift reported in #772 (42695 falling to 22219 over several seconds) did NOT reproduce on this
// base with a fixture place (near or 600 m away), a live wobbling compass, pitch and GPS jitter, with the routing
// graph ready or still building. The hold tests pin the spec'd behaviour but have not been seen to fail, so the
// device cause is still open. The first-destination test is pan-specific only: it does not catch a fit solved at the
// wrong pitch for both the panned and at-rest selections.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, sampleEvery } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

async function waitForCameraStill(page) {
  await page.waitForFunction(() => {
    const v = state.viewport;
    const key = `${v.scale.toFixed(5)}|${v.tx.toFixed(1)}|${v.ty.toFixed(1)}`;
    if (window.__stillKey === key && state.viewportAnimationTo == null) window.__stillRuns = (window.__stillRuns || 0) + 1;
    else { window.__stillKey = key; window.__stillRuns = 0; }
    return window.__stillRuns >= 20;
  }, null, { polling: "raf", timeout: 15000 });
}

/** Pitched phone: 3D on and the tilt at 60 degrees, with or without a live compass heading. */
async function pitch(page, { heading } = {}) {
  await page.evaluate((h) => {
    state.map3dEnabled = true;
    state.tiltBetaTarget = 60;
    state.tiltBetaSmoothed = 60;
    if (Number.isFinite(h)) {
      state.compassHeadingTarget = h;
      state.compassHeading = h;
      state.renderedNavigationHeading = h;
      window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      state.compassLastEventAt = performance.now();
      startCompassSmoothing();
    } else {
      state.compassHeadingTarget = NaN;
      state.compassHeading = NaN;
      state.renderedNavigationHeading = null;
    }
  }, heading);
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "3D tilt is on").toBe(true);
}

/**
 * Opens the first place in the list, or the one `sameAs` names, and returns which it was. The list puts what you face
 * first and re-sorts after a turn, so runs that are compared with each other must name the place, not its position.
 */
async function selectPlace(page, sameAs) {
  const rows = "#inspectorBody [data-overview-type]:not([data-overview-type=cow])[data-overview-key]";
  const row = sameAs
    ? page.locator(`#inspectorBody [data-overview-type="${sameAs.type}"][data-overview-key="${sameAs.key}"]`)
    : page.locator(rows).first();
  await expect(row).toBeVisible();
  const chosen = await row.evaluate((el) => ({ type: el.dataset.overviewType, key: el.dataset.overviewKey }));
  // Click by identity, so a re-sort between the read and the click cannot swap the place.
  await page.locator(`#inspectorBody [data-overview-type="${chosen.type}"][data-overview-key="${chosen.key}"]`).click();
  await page.waitForFunction(() => Boolean(state.selected));
  return chosen;
}

/**
 * These specs measure the camera fit, not the route. With no mapped path the selected line is the plain
 * straight one, so the fit does not depend on how real streets happen to bend near the test location.
 */
async function withoutMappedPaths(page) {
  const empty = (route) => route.fulfill({ json: { type: "FeatureCollection", features: [] } });
  await page.route("**/data/local-roads.geojson*", empty);
  await page.route("**/data/local-paths.geojson*", empty);
}

/** Selects a place (see selectPlace), optionally from a free pan, and returns where the camera settles. */
async function selectAndMeasure(page, { heading, panFirst, flat = false, sameAs }) {
  await withoutMappedPaths(page);
  await setup(page, "/nearby");
  await pitch(page, { heading });
  if (flat) {
    // The same view with the phone held level: the reference the pitched fit is compared with.
    await page.evaluate(() => { state.tiltBetaTarget = 0; state.tiltBetaSmoothed = 0; });
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => tiltActive()), "3D tilt is off").toBe(false);
  }
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  if (panFirst) {
    // The visitor drags the tilted map away from the user, which is a free pan.
    await page.evaluate(() => {
      beginFreePan();
      state.viewport.tx += 220;
      state.viewport.ty += 160;
      requestDraw();
    });
    expect(await page.evaluate(() => state.freePan), "the map is free panned").toBe(true);
  }
  const row = await selectPlace(page, sameAs);
  await waitForUiToSettle(page);
  await waitForCameraStill(page);
  const framing = await page.evaluate(() => {
    const target = selectedCompassTarget();
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const drawn = (p) => { const s = worldToScreen(p); return { x: s.x, y: s.y }; };
    return {
      freePan: state.freePan,
      scale: state.viewport.scale,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      place: drawn(target.point),
      user: drawn(state.userLocation.point),
    };
  });
  return { ...framing, row };
}

for (const [label, heading] of [["pitch only", undefined], ["live compass", 40]]) {
  test(`${label}: a place selected from a tilted free pan is framed on screen at the live pitch`, async ({ page }) => {
    const framing = await selectAndMeasure(page, { heading, panFirst: true });
    expect(framing.freePan, "the selection ended the free pan").toBe(false);
    for (const [name, p] of [["selected place", framing.place], ["you", framing.user]]) {
      expect(p.x, `${name} is inside the map area horizontally`).toBeGreaterThan(framing.rect.x);
      expect(p.x, `${name} is inside the map area horizontally`).toBeLessThan(framing.rect.x + framing.rect.width);
      expect(p.y, `${name} is inside the map area vertically`).toBeGreaterThan(framing.rect.y);
      expect(p.y, `${name} is inside the map area vertically`).toBeLessThan(framing.rect.y + framing.rect.height);
    }
  });

  test(`${label}: selecting from a tilted free pan frames it the same as selecting at rest`, async ({ page }) => {
    const panned = await selectAndMeasure(page, { heading, panFirst: true });
    const atRest = await selectAndMeasure(page, { heading, panFirst: false, sameAs: panned.row });
    expect(Math.abs(panned.scale - atRest.scale) / atRest.scale, "same zoom").toBeLessThan(0.02);
    expect(Math.abs(panned.place.x - atRest.place.x), "place lands at the same x").toBeLessThan(4);
    expect(Math.abs(panned.place.y - atRest.place.y), "place lands at the same y").toBeLessThan(4);
    // With a heading the fit is solved against the pitch the map is drawn at, so a pitched map frames the place
    // markedly tighter than a level one. Pitch only keeps the flat fit, which is the same at any pitch.
    if (Number.isFinite(heading)) {
      const level = await selectAndMeasure(page, { heading, panFirst: false, flat: true, sameAs: panned.row });
      expect(panned.scale / level.scale, "the pitched fit is tighter than the level one").toBeGreaterThan(1.5);
    }
  });
}

test("with a live compass and pitch, the zoom holds after a place is selected", async ({ page }) => {
  await setup(page, "/nearby");
  await pitch(page, { heading: 40 });
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await selectPlace(page);
  // The selection's own 600 ms move, then a settle; the zoom is sampled from here for four seconds.
  await page.waitForFunction(() => state.viewportAnimationTo == null && state.selectionTransition?.viewportPending !== true, null, { polling: "raf" });
  await waitForCameraStill(page);
  // A held phone is never perfectly still: the compass and pitch sensors wobble a degree or so. Each frame
  // sample nudges both before reading the zoom, so the wobble is paced by frames, not by a wall-clock timer.
  const samples = await sampleEvery(
    page,
    () => { window.__wobbleN = 0; },
    () => {
      window.__wobbleN += 1;
      state.compassHeadingTarget = 40 + Math.sin(window.__wobbleN / 3) * 2;
      state.tiltBetaTarget = 60 + Math.sin(window.__wobbleN / 5) * 1.5;
      return state.viewport.scale;
    },
    8,
    500,
  );
  const first = samples[0];
  for (const s of samples) expect(Math.abs(s - first) / first, `zoom holds (${samples.map((v) => Math.round(v)).join(", ")})`).toBeLessThan(0.05);
});

/**
 * Selects a place (see selectPlace) and returns the first destination the selection's camera move was asked for, before any
 * later correction can move it. `panFirst` drags the tilted map away (a free pan) and turns the phone on the
 * spot meanwhile, so the pan holds an older heading than the live one.
 */
async function firstSelectionDestination(page, { heading, panFirst, sameAs }) {
  await setup(page, "/nearby");
  await pitch(page, { heading });
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  if (panFirst) {
    await page.evaluate((h) => {
      beginFreePan();
      state.viewport.tx += 220;
      state.viewport.ty += 160;
      if (Number.isFinite(h)) {
        // Turned 50 degrees since the pan began: the live heading the fit has to be solved at.
        state.compassHeadingTarget = h + 50;
        state.compassHeading = h + 50;
        state.renderedNavigationHeading = h + 50;
      }
      requestDraw();
    }, heading);
    expect(await page.evaluate(() => state.freePan), "the map is free panned").toBe(true);
  } else if (Number.isFinite(heading)) {
    await page.evaluate((h) => {
      state.compassHeadingTarget = h + 50;
      state.compassHeading = h + 50;
      state.renderedNavigationHeading = h + 50;
    }, heading);
  }
  // Let the opening layout (sheet height, list) land, so both selections are framed against the same sheet.
  await waitForUiToSettle(page);
  await page.evaluate(() => {
    window.__firstDestination = null;
    const original = moveCamera;
    window.__restoreMoveCamera = () => { moveCamera = original; };
    moveCamera = function recordingMoveCamera(target, ...rest) {
      if (!window.__firstDestination) window.__firstDestination = { scale: target.scale, tx: target.tx, ty: target.ty };
      return original.call(this, target, ...rest);
    };
  });
  try {
    const row = await selectPlace(page, sameAs);
    await page.waitForFunction(() => window.__firstDestination != null);
    return { ...await page.evaluate(() => window.__firstDestination), row };
  } finally {
    await page.evaluate(() => window.__restoreMoveCamera()).catch(() => {});
  }
}

for (const [label, heading] of [["pitch only", undefined], ["live compass", 40]]) {
  test(`${label}: the first camera destination for a selection from a tilted free pan is the at-rest framing`, async ({ page }) => {
    const panned = await firstSelectionDestination(page, { heading, panFirst: true });
    const atRest = await firstSelectionDestination(page, { heading, panFirst: false, sameAs: panned.row });
    expect(Math.abs(panned.scale - atRest.scale) / atRest.scale, "same zoom").toBeLessThan(0.02);
    expect(Math.abs(panned.tx - atRest.tx), "same horizontal placement").toBeLessThan(6);
    expect(Math.abs(panned.ty - atRest.ty), "same vertical placement").toBeLessThan(6);
  });
}

test("with a live compass and pitch, a selection made from a tilted free pan lands and the zoom then stays put", async ({ page }) => {
  await setup(page, "/nearby");
  await pitch(page, { heading: 40 });
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true, null, { timeout: 30000 });
  await page.evaluate(() => {
    beginFreePan();
    state.viewport.tx += 220;
    state.viewport.ty += 160;
    requestDraw();
  });
  await selectPlace(page);
  await page.waitForFunction(() => state.viewportAnimationTo == null && state.selectionTransition?.viewportPending !== true, null, { polling: "raf" });
  await waitForCameraStill(page);
  const samples = await sampleEvery(page, () => {}, () => state.viewport.scale, 4, 500);
  // The spec's hold: the fit may drift up to 13% (HEADING_UP_SCALE_HOLD_RATIO) before the camera moves at all.
  for (const s of samples) expect(Math.abs(s - samples[0]) / samples[0], `zoom holds (${samples.map((v) => Math.round(v)).join(", ")})`).toBeLessThan(0.13);
});
