// @ts-check
// In 3D tilt, a group's footprint hull keeps the same tilted ground shape while the map eases into
// heading-up as it has at rest, instead of flattening for the ease and snapping back when it ends.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6538, longitude: 0.0400, accuracy: 10 };

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: "no-preference" }); });

test("in 3D tilt, a group's footprint hull keeps its tilted shape while the heading eases in", async ({ page }) => {
  await setup(page, "/nearby");
  await page.evaluate(() => {
    state.map3dEnabled = true;
    state.compassHeadingTarget = 0;
    state.compassHeading = 0;
    state.renderedNavigationHeading = 0;
    state.tiltBetaTarget = 60;
    state.tiltBetaSmoothed = 60;
    window.__keepCompassFresh = setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
    state.compassLastEventAt = performance.now();
  });
  await waitForUiToSettle(page);
  expect(await page.evaluate(() => tiltActive()), "3D tilt is on").toBe(true);

  const result = await page.evaluate(() => {
    const user = state.userLocation;
    const make = (id, dLat, dLon) => {
      const latitude = user.latitude + dLat;
      const longitude = user.longitude + dLon;
      return { id, commonName: "Oak", latitude, longitude, point: projectLonLat(longitude, latitude) };
    };
    const oaks = [make("e2e-hull-1", 0.0008, 0), make("e2e-hull-2", 0.0010, 0.0006)];
    const marker = { items: oaks };
    const hull = () => {
      const { toFlat, project } = footprintProjection(worldToScreenForOverlayTilted, true);
      return markerFootprints([marker], toFlat, project, null, true)[0]?.points.map((p) => ({ x: p.x, y: p.y })) ?? null;
    };
    const atRest = hull();
    // The same camera, mid ease: only the heading-up entry animation is in flight.
    state.headingUpEntryAnim = { startedAt: performance.now(), durationMs: 450 };
    const easing = hull();
    state.headingUpEntryAnim = null;
    return { atRest, easing };
  });

  expect(result.atRest, "the hull is built at rest").not.toBeNull();
  expect(result.easing, "the hull is built mid ease").not.toBeNull();
  expect(result.easing.length).toBe(result.atRest.length);
  result.atRest.forEach((p, i) => {
    expect(Math.abs(result.easing[i].x - p.x), `point ${i} x`).toBeLessThan(0.1);
    expect(Math.abs(result.easing[i].y - p.y), `point ${i} y`).toBeLessThan(0.1);
  });
});
