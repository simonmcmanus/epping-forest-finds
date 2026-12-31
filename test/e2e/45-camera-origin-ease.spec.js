// @ts-check
// Camera origin ease on heading-up: every way of leaving a selection for the Nearby view eases the
// camera pivot over NEARBY_ORIGIN_TRANSITION_MS instead of flipping it in one frame. The pivot's
// position is sampled every frame; a flip lands the whole trip in the first frame. 45-camera-trace runs
// flat, so it cannot see this. spec/spec-data-rendering.md "One camera origin".
const { test, expect } = require("@playwright/test");
const { setup, waitForFrames, waitForUiToSettle } = require("./helpers");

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
  await page.evaluate(() => navigateInApp("/find/hillside-tandoori/"));
  await page.waitForFunction(() => state.selected?.type === "landmark");
  await waitForUiToSettle(page);
  await expect.poll(() => page.evaluate(() => state.viewportAnimationTo == null && !state.selectionTransition.viewportPending)).toBe(true);
  await waitForFrames(page, 30);
}

const SLIDE_MS = 520; // NEARBY_ORIGIN_TRANSITION_MS (js/app.js)
const FRAME_MS = 16;
const easeInOutCubic = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

/**
 * Runs `run` in the page, then reads the camera origin (the pivot the heading-up view turns about) once per
 * simulated 60 fps frame. The page clock is held during the read (performance.now steps FRAME_MS per read), so
 * a starved headless page cannot skip the slide: every frame of it is sampled, whatever the real frame rate.
 * Returns each frame's progress along the origin's whole trip (0 = where it was drawn, 1 = landed).
 */
async function sampleProgress(page, run, prepare = null) {
  const points = await page.evaluate(([runSrc, prepareSrc]) => {
    const realNow = performance.now.bind(performance);
    let virtual = realNow();
    performance.now = () => virtual;
    try {
      // Optional lead-in on the same held clock; advance(ms) steps it one simulated frame at a time.
      if (prepareSrc) {
        const advance = (ms) => {
          for (let t = 0; t < ms; t += 16) { _nearbyRenderOriginCache = undefined; cameraOriginPoint(); virtual += 16; }
        };
        (0, eval)(`(${prepareSrc})`)(advance);
      }
      const before = { ...cameraOriginPoint() };
      (0, eval)(`(${runSrc})`)();
      const out = [];
      for (let i = 0; i <= Math.ceil(900 / 16); i += 1) {
        // A new frame: the render origin is memoised per frame (nearbyRenderOriginPoint).
        _nearbyRenderOriginCache = undefined;
        const p = cameraOriginPoint();
        out.push({ x: p.x, y: p.y, t: i * 16 });
        virtual += 16;
      }
      return { before, out, scale: state.viewport.scale };
    } finally {
      performance.now = realNow;
    }
  }, [run.toString(), prepare ? prepare.toString() : null]);
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const last = points.out[points.out.length - 1];
  const trip = dist(points.before, last);
  return {
    tripPx: trip * points.scale,
    frames: points.out.map((q) => ({ t: q.t, progress: dist(points.before, q) / trip, expected: easeInOutCubic(Math.min(1, q.t / SLIDE_MS)) })),
  };
}

// The origin must follow the one eased slide frame by frame: no frame larger than the ease's own steepest
// step (a flip or a faster nested ease lands more at once), never backwards (a restart from the destination),
// and on the single ease's curve throughout (a second ease nested on top bends it).
const TRIGGERS = {
  "tapping a group badge while a place is selected": { run: () => {
    // A selected place shows only its own pin, so no group badge is drawn under the finger. The
    // hit-test is pointed at a real group of the Nearby set instead; everything after it (the
    // selection clear, the anchor move, the camera) is the real tap path.
    // Pointers merge only where they overlap, so the layout can leave no drawn group far from the reader. The
    // group is made of the Nearby set's trees: what a tap on such a badge hands over. A tapped badge is on screen, so
    // its first tree is the farthest from the reader of those drawn well inside the map, level with the reader: a group
    // out of the tilted view takes the pull-out move instead (spec-data-rendering.md), which is not one ease.
    const u = state.userLocation.point;
    const rect = bestVisibleCanvasRect();
    const inset = Math.min(rect.width, rect.height) * 0.15;
    const me = pinProjection().toScreen(u);
    const trees = [...buildNearbyIconLookup().tree].sort((a, b) => Math.hypot(b.point.x - u.x, b.point.y - u.y) - Math.hypot(a.point.x - u.x, a.point.y - u.y));
    const first = trees.find((tree) => {
      const at = pinProjection().toScreen(tree.point);
      return at.x > rect.x + inset && at.x < rect.x + rect.width - inset && Math.abs(at.y - me.y) < inset / 2;
    });
    if (!first) throw new Error("no tree of the Nearby set beside the reader on screen");
    const items = trees.slice(0, 40).sort((a, b) => Math.hypot(a.point.x - first.point.x, a.point.y - first.point.y) - Math.hypot(b.point.x - first.point.x, b.point.y - first.point.y)).slice(0, 12);
    if (items.length < 2) throw new Error("no group in the Nearby set");
    const group = { items, itemsByType: { tree: items }, itemType: "tree", worldPt: first.point, screenPt: worldToScreen(first.point) };
    window.findClusterHit = () => group;
    handleMapClick({ clientX: 10, clientY: 10 });
  } },
  "the Everything within 15 min walk button": { run: () => {
    const { latitude, longitude } = state.selected.item;
    focusNearbyWithinWalkMinutes(latitude, longitude, 15, null);
  } },
  "opening a near= link from a selected place": { run: () => {
    applyNearbyAnchorFromRoute({ latitude: 51.6600, longitude: 0.0900, label: null });
  } },
};

const GROUP_TAP = () => {
  // Pointers merge only where they overlap, so the layout can leave no drawn group far from the reader. The
  // group is the farthest tree in the Nearby set with its nearest neighbour: what a tap on such a badge hands over.
  const u = state.userLocation.point;
  const trees = [...buildNearbyIconLookup().tree].sort((a, b) => Math.hypot(b.point.x - u.x, b.point.y - u.y) - Math.hypot(a.point.x - u.x, a.point.y - u.y));
  const first = trees[0];
  const items = trees.slice(0, 40).sort((a, b) => Math.hypot(a.point.x - first.point.x, a.point.y - first.point.y) - Math.hypot(b.point.x - first.point.x, b.point.y - first.point.y)).slice(0, 12);
  if (!first || items.length < 2) throw new Error("no group in the Nearby set");
  const group = { items, itemsByType: { tree: items }, itemType: "tree", worldPt: first.point, screenPt: worldToScreen(first.point) };
  window.findClusterHit = () => group;
  handleMapClick({ clientX: 10, clientY: 10 });
};

test.describe("Leaving a selection eases the camera pivot (heading-up, tilted)", () => {
  for (const [name, { run }] of Object.entries(TRIGGERS)) {
    test(`${name} moves the pivot in one ease, never in a flip, restart or double ease`, async ({ page }) => {
      await openSelectedHeadingUp(page);
      const { tripPx, frames } = await sampleProgress(page, run);
      expect(tripPx, "the origin has somewhere to go").toBeGreaterThan(100);
      const trace = frames.slice(0, 40).map((f) => `${f.t}ms:${f.progress.toFixed(2)}/${f.expected.toFixed(2)}`).join(" ");
      const steepestStep = (3 * FRAME_MS) / SLIDE_MS; // slope 3 at the ease's midpoint
      for (let i = 1; i < frames.length; i += 1) {
        const step = frames[i].progress - frames[i - 1].progress;
        expect(step, `never moves backwards at ${frames[i].t}ms (${trace})`).toBeGreaterThanOrEqual(-0.01);
        expect(step, `no frame jumps more than the ease allows at ${frames[i].t}ms (${trace})`).toBeLessThan(steepestStep + 0.04);
      }
      for (const f of frames) {
        expect(Math.abs(f.progress - f.expected), `sits on the single ease at ${f.t}ms (${trace})`).toBeLessThan(0.06);
      }
    });
  }

  test("tapping a group badge mid Nearby slide with a place selected slides on from where the origin was drawn", async ({ page }) => {
    await setup(page, "/nearby");
    await page.evaluate(() => {
      // No compass yet: the slide starts from the ring, where the group is close enough for one plain slide. From the close
      // view a compass gives (js/nearby-ahead.js) the same tap pulls out first, on the camera tween's clock.
      state.map3dEnabled = true;
      state.tiltBetaTarget = 50;
      state.tiltBetaSmoothed = 50;
    });
    await waitForFrames(page, 30);
    const { tripPx, frames } = await sampleProgress(page, GROUP_TAP, (advance) => {
      // A Nearby slide starts, a place is opened part-way through it, then the tap lands while it is still moving.
      setNearbyAnchor(51.6735, 0.0, projectLonLat(0.0, 51.6735), null);
      advance(96);
      navigateInApp("/find/hillside-tandoori/");
      if (state.selected?.type !== "landmark") throw new Error("place not selected synchronously");
      advance(64);
    });
    expect(tripPx, "the origin has somewhere to go").toBeGreaterThan(100);
    const steepestStep = (3 * FRAME_MS) / SLIDE_MS;
    const trace = frames.slice(0, 40).map((f) => `${f.t}ms:${f.progress.toFixed(2)}`).join(" ");
    expect(frames[0].progress, `starts at the origin as drawn at tap time (${trace})`).toBeLessThan(0.05);
    for (let i = 1; i < frames.length; i += 1) {
      const step = frames[i].progress - frames[i - 1].progress;
      expect(step, `never moves backwards at ${frames[i].t}ms (${trace})`).toBeGreaterThanOrEqual(-0.01);
      expect(step, `no frame jumps more than the ease allows at ${frames[i].t}ms (${trace})`).toBeLessThan(steepestStep + 0.04);
    }
  });
});
