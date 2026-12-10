// @ts-check
// Camera origin ease on heading-up: every way of leaving a selection for the Nearby view eases the
// camera pivot over NEARBY_ORIGIN_TRANSITION_MS instead of flipping it in one frame. The pivot's
// position is sampled every frame; a flip lands the whole trip in the first frame. 45-camera-trace runs
// flat, so it cannot see this. spec/spec-data-rendering.md "One camera origin".
const { test, expect } = require("@playwright/test");
const { setup, sampleEvery, waitForFrames, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };
test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

// Largest share of the whole trip the origin may take in the first frame (see each trigger). A flip
// takes all of it at once; the eased slide (NEARBY_ORIGIN_TRANSITION_MS) starts from where the origin was drawn.

async function openSelectedHeadingUp(page) {
  await setup(page, "/nearby");
  await page.evaluate(() => {
    state.compassHeading = 90;
    state.compassHeadingTarget = 90;
    state.renderedNavigationHeading = 90;
    state.compassLastEventAt = performance.now();
    state.map3dEnabled = true;
    state.tiltBetaTarget = 50;
    state.tiltBetaSmoothed = 50;
  });
  // Browsing away from the reader, then opening a place: the camera pivots on the reader while it is selected.
  await page.evaluate(() => setNearbyAnchor(51.6735, 0.0, projectLonLat(0.0, 51.6735), null));
  await waitForFrames(page, 40);
  await page.evaluate(() => navigateInApp("/find/onest/"));
  await page.waitForFunction(() => state.selected?.type === "landmark");
  await waitForUiToSettle(page);
  await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.selectionTransition.viewportPending)).toBe(true);
  await waitForFrames(page, 30);
}

/**
 * Runs `trigger` in the page and samples the camera origin (the pivot the heading-up view turns about)
 * on every frame. Returns how far the origin had travelled on the first frame after the trigger, as a
 * share of its whole trip: a flip has landed all of it by then, the eased slide has barely left the start.
 * (Headless frames are slow, so only that first frame is read, not the shape of the rest of the slide.)
 */
async function firstFrameShare(page, run) {
  const src = `() => { window.__originBefore = { ...cameraOriginPoint() }; (${run.toString()})(); }`;
  const points = await sampleEvery(
    page,
    { toString: () => src },
    () => {
      const p = cameraOriginPoint();
      return { x: p.x, y: p.y, scale: state.viewport.scale, before: window.__originBefore };
    },
    60,
    0,
  );
  const start = points[0].before;
  const last = points[points.length - 1];
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const trip = dist(start, last);
  // On screen at the camera's own scale, so "somewhere to go" means a hop the reader could see.
  return { tripPx: trip * points[0].scale, share: dist(start, points[1]) / trip };
}

// maxShare: a headless first frame is slow (hundreds of ms), so the walk and near= slides, which are
// eased from the reader's own position to a point tens of metres away, have legitimately covered most
// of it by then; they only guard against an outright flip. The group tap is the sharp one: unfixed,
// it lands the whole trip in that first frame.
const TRIGGERS = {
  "tapping a group badge while a place is selected": { maxShare: 0.5, run: () => {
    // A selected place shows only its own pin, so no group badge is drawn under the finger. The
    // hit-test is pointed at a real group of the Nearby set instead; everything after it (the
    // selection clear, the anchor move, the camera) is the real tap path.
    const u = state.userLocation.point;
    const group = buildMapMarkers(buildNearbyIconLookup(), worldToScreen).filter((c) => c.items.length >= 2)
      .sort((a, b) => Math.hypot(b.worldPt.x - u.x, b.worldPt.y - u.y) - Math.hypot(a.worldPt.x - u.x, a.worldPt.y - u.y))[0];
    if (!group) throw new Error("no group in the Nearby set");
    window.findClusterHit = () => group;
    handleMapClick({ clientX: 10, clientY: 10 });
  } },
  "the Everything within 15 min walk button": { maxShare: 0.95, run: () => {
    const { latitude, longitude } = state.selected.item;
    focusNearbyWithinWalkMinutes(latitude, longitude, 15, null);
  } },
  "opening a near= link from a selected place": { maxShare: 0.95, run: () => {
    applyNearbyAnchorFromRoute({ latitude: 51.6600, longitude: 0.0900, label: null });
  } },
};

test.describe("Leaving a selection eases the camera pivot (heading-up, tilted)", () => {
  for (const [name, { run, maxShare }] of Object.entries(TRIGGERS)) {
    test(`${name} moves the pivot smoothly, never in one frame`, async ({ page }) => {
      await openSelectedHeadingUp(page);
      const { tripPx, share } = await firstFrameShare(page, run);
      expect(tripPx, "the origin has somewhere to go").toBeGreaterThan(100);
      expect(share, "share of the origin's trip taken in the first frame (1 = flipped, 0 = eased)").toBeLessThan(maxShare);
    });
  }
});
