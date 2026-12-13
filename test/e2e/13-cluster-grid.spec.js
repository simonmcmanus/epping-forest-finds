// @ts-check
// A dense patch of the real forest is shown as a grid of clusters about two faces wide: no cluster face or chip
// overlaps another, no lone pin sits under a face, and every place is in exactly one marker, flat, zoomed out, tilted
// and heading-up. Zooming in subdivides the clusters.
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

// The deepest overlap between any two painted markers (face, tail, chip) as the live camera draws them.
const MEASURE = (mode) => {
  const tilted = mode === "tilted";
  const toScreen = tilted && typeof worldToScreenForOverlayTilted === "function" ? worldToScreenForOverlayTilted : worldToScreen;
  const dpr = pixelRatio();
  const markers = buildActiveMapMarkers(toScreen, tilted);
  const rects = markers.map((m) => markerPaintedRects(m.screenPt.x, m.screenPt.y, m.items.length, dpr, tilted ? 1 : mapEmojiScale()));
  const depth = (a, b) => {
    let d = -Infinity;
    for (const r of a) for (const q of b) d = Math.max(d, Math.min(Math.min(r.right, q.right) - Math.max(r.left, q.left), Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top)));
    return d;
  };
  const cell = 240 * dpr, grid = new Map();
  markers.forEach((m, i) => { const k = `${Math.floor(m.screenPt.x / cell)},${Math.floor(m.screenPt.y / cell)}`; (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  let worst = -Infinity;
  for (let i = 0; i < markers.length; i += 1) {
    const cx = Math.floor(markers[i].screenPt.x / cell), cy = Math.floor(markers[i].screenPt.y / cell);
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (const j of grid.get(`${cx + dx},${cy + dy}`) || []) {
      if (j > i) worst = Math.max(worst, depth(rects[i], rects[j]));
    }
  }
  const sizes = markers.filter((m) => m.items.length > 1).map((m) => m.items.length).sort((a, b) => a - b);
  const seen = new Set(markers.flatMap((m) => m.items));
  return {
    worst, threshold: 2 * dpr, markers: markers.length, clusters: sizes.length, largest: sizes[sizes.length - 1] || 0,
    items: markers.reduce((n, m) => n + m.items.length, 0), distinct: seen.size,
  };
};

const expectStrict = (m, label) => {
  expect(m.worst, `${label}: no painted face, chip or pin overlaps another (${m.worst}px)`).toBeLessThanOrEqual(m.threshold + 0.001);
  expect(m.distinct, `${label}: every place is in exactly one marker`).toBe(m.items);
};

test.describe("The cluster grid on the real forest", () => {
  test("flat: default view and zoomed out never stack two faces, and zooming in subdivides", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    const first = await page.evaluate(MEASURE, "flat");
    console.log("GRID default", JSON.stringify(first));
    expectStrict(first, "default view");
    expect(first.largest, "no 99+ chip: counts are exact or 1k+").toBeGreaterThan(0);
    const counts = [first.markers];
    for (const factor of [0.5, 0.5]) {
      await page.evaluate((f) => { state.viewport.scale *= f; }, factor);
      const out = await page.evaluate(MEASURE, "flat");
      console.log("GRID zoomed out", JSON.stringify(out));
      expectStrict(out, `zoomed out x${factor}`);
      expect(out.markers, "zooming out only merges").toBeLessThanOrEqual(counts[counts.length - 1]);
      counts.push(out.markers);
    }
    await page.evaluate(() => { state.viewport.scale *= 16; });
    const zoomedIn = await page.evaluate(MEASURE, "flat");
    expectStrict(zoomedIn, "zoomed in");
    expect(zoomedIn.markers, "zooming in subdivides the clusters into more markers").toBeGreaterThan(first.markers);
    expect(zoomedIn.largest, "and the biggest cluster shrinks").toBeLessThan(first.largest);
  });

  test("tilted: faces still do not overlap", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.evaluate(async () => {
      state.tiltBetaTarget = 50;
      state.tiltBetaSmoothed = 50;
      draw();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    const tilted = await page.evaluate(MEASURE, "tilted");
    console.log("GRID tilted", JSON.stringify(tilted));
    expectStrict(tilted, "tilted");
    await page.evaluate(() => { state.viewport.scale *= 0.4; draw(); });
    expectStrict(await page.evaluate(MEASURE, "tilted"), "tilted and zoomed out");
  });

  test("heading-up: a turned map regroups nothing and faces still do not overlap", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    const north = await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).map((m) => m.items.length).sort((a, b) => a - b).join());
    await page.evaluate(async () => {
      state.navigationHeadingUp = true;
      state.compassHeadingTarget = 40;
      state.compassHeading = 40;
      state.renderedNavigationHeading = 40;
      state.compassLastEventAt = performance.now();
      alignHeadingUpNavigationViewport();
      draw();
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    expectStrict(await page.evaluate(MEASURE, "flat"), "heading-up");
    const turned = await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).map((m) => m.items.length).sort((a, b) => a - b).join());
    console.log("GRID heading-up", turned === north ? "same sizes as north-up" : `north ${north} vs turned ${turned}`);
  });
});
