// @ts-check
// A dense patch of the real forest is shown as a grid of clusters about two faces wide: no cluster face or chip
// overlaps another, no lone pin sits under a face, and every place is in exactly one marker, flat, zoomed out, tilted
// and heading-up. Zooming in subdivides the clusters.
const { test, expect } = require("@playwright/test");
const { browseBesideReader, setup, waitForUiToSettle } = require("./helpers");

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
    // The largest cluster whose face is on the canvas: a deep zoom leaves most of the forest far off screen.
    visibleLargest: markers.filter((m) => m.items.length > 1 && m.screenPt.x >= 0 && m.screenPt.y >= 0 && m.screenPt.x <= els.canvas.width && m.screenPt.y <= els.canvas.height)
      .reduce((most, m) => Math.max(most, m.items.length), 0),
    items: markers.reduce((n, m) => n + m.items.length, 0), distinct: seen.size,
  };
};

// Footprints as the draw path builds them (clusters of different kinds share ground, so only different-kind pairs are exempt; mixed clusters are held to every check): the biggest overlap between two clusters' polygons, the biggest bite of a
// polygon under another cluster's face, and how many members' points lie in no polygon of their own cluster.
const FOOTPRINTS = (mode) => {
  const tilted = mode === "tilted";
  const toScreen = tilted && typeof worldToScreenForOverlayTilted === "function" ? worldToScreenForOverlayTilted : worldToScreen;
  const dpr = pixelRatio();
  const markers = buildActiveMapMarkers(toScreen, tilted);
  const { toFlat, project } = footprintProjection(toScreen, tilted);
  const fps = markerFootprints(markers, toFlat, project, null, tilted);
  const area = (poly) => Math.abs(poly.reduce((sum, p, i) => { const q = poly[(i + 1) % poly.length]; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;
  const box = (poly) => ({ l: Math.min(...poly.map((p) => p.x)), r: Math.max(...poly.map((p) => p.x)), t: Math.min(...poly.map((p) => p.y)), b: Math.max(...poly.map((p) => p.y)) });
  const flat = fps.flatMap(({ marker, polygons }) => polygons.map((polygon) => ({ marker, polygon, box: box(polygon) })));
  let overlap = 0, underFace = 0, uncovered = 0;
  for (let i = 0; i < flat.length; i += 1) {
    for (let j = i + 1; j < flat.length; j += 1) {
      const a = flat[i], b = flat[j];
      if (a.marker === b.marker || a.marker.kind !== b.marker.kind || a.box.r < b.box.l || b.box.r < a.box.l || a.box.b < b.box.t || b.box.b < a.box.t) continue;
      const hit = footprintClipConvex(a.polygon, b.polygon);
      if (hit.length >= 3) overlap = Math.max(overlap, area(hit));
    }
  }
  const faces = markers.filter((m) => m.items.length > 1).map((m) => { const at = project(toFlat(m.worldPt)); return { m, rect: clusterMarkerRect(at.x, at.y, m.items.length, dpr, 1) }; });
  for (const f of flat) {
    for (const { m, rect } of faces) {
      if (m === f.marker || m.kind !== f.marker.kind || rect.right < f.box.l || rect.left > f.box.r || rect.bottom < f.box.t || rect.top > f.box.b) continue;
      // A face may sit over a place of this cluster (the face is painted above the footprint, which must keep that place).
      if (f.marker.items.some((item) => { const q = project(toFlat(item.point)); return q.x > rect.left && q.x < rect.right && q.y > rect.top && q.y < rect.bottom; })) continue;
      const hit = footprintClipConvex(f.polygon, [{ x: rect.left, y: rect.top }, { x: rect.right, y: rect.top }, { x: rect.right, y: rect.bottom }, { x: rect.left, y: rect.bottom }]);
      if (hit.length >= 3) underFace = Math.max(underFace, area(hit));
    }
  }
  if (!tilted) {
    const inside = (poly, p) => { let sign = 0; for (let i = 0; i < poly.length; i += 1) { const a = poly[i], b = poly[(i + 1) % poly.length]; const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x); if (Math.abs(c) < 1e-6) continue; const h = c > 0 ? 1 : -1; if (sign && h !== sign) return false; sign = h; } return true; };
    for (const { marker, polygons } of fps) for (const item of marker.items) {
      const p = project(toFlat(item.point));
      if (!polygons.some((poly) => inside(poly, p))) uncovered += 1;
    }
  }
  return { overlap, underFace, uncovered, pieces: flat.length, dpr };
};

const expectFootprints = (f, label) => {
  expect(f.overlap, `${label}: no two clusters' footprints overlap (${f.overlap.toFixed(1)} px2 over ${f.pieces} pieces)`).toBeLessThan(4 * f.dpr * f.dpr);
  expect(f.underFace, `${label}: no footprint runs under another cluster's face (${f.underFace.toFixed(1)} px2)`).toBeLessThan(4 * f.dpr * f.dpr);
  expect(f.uncovered, `${label}: every member's point is inside its cluster's footprint`).toBe(0);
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
    expectFootprints(await page.evaluate(FOOTPRINTS, "flat"), "default view");
    expect(first.largest, "no 99+ chip: counts are exact or 1k+").toBeGreaterThan(0);
    const counts = [first.markers];
    let zoomedOutLargest = first.largest;
    for (const factor of [0.5, 0.5]) {
      await page.evaluate((f) => { state.viewport.scale *= f; }, factor);
      const out = await page.evaluate(MEASURE, "flat");
      console.log("GRID zoomed out", JSON.stringify(out));
      expectStrict(out, `zoomed out x${factor}`);
      expectFootprints(await page.evaluate(FOOTPRINTS, "flat"), `zoomed out x${factor}`);
      expect(out.markers, "zooming out only merges").toBeLessThanOrEqual(counts[counts.length - 1]);
      counts.push(out.markers);
      zoomedOutLargest = out.largest;
    }
    await page.evaluate(() => { state.viewport.scale *= 16; });
    const zoomedIn = await page.evaluate(MEASURE, "flat");
    expectStrict(zoomedIn, "zoomed in");
    const inFootprints = await page.evaluate(FOOTPRINTS, "flat");
    console.log("GRID footprints zoomed in", JSON.stringify(inFootprints));
    expectFootprints(inFootprints, "zoomed in");
    expect(zoomedIn.markers, "zooming in subdivides the clusters into more markers").toBeGreaterThan(first.markers);
    expect(zoomedIn.visibleLargest, "and the biggest cluster in view shrinks (from the most zoomed out view: a kind's cluster at the default view can already be small)").toBeLessThan(zoomedOutLargest);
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
    expectFootprints(await page.evaluate(FOOTPRINTS, "tilted"), "tilted");
    await page.evaluate(() => { state.viewport.scale *= 0.4; draw(); });
    expectStrict(await page.evaluate(MEASURE, "tilted"), "tilted and zoomed out");
  });

  test("trees only: clusters placed by spacing keep their footprints apart", { tag: "@desktop" }, async ({ page }, testInfo) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    // One dense kind in a small view is too few grid cells, so its clusters are spaced by face instead. Which zooms
    // do that depends on the canvas size; elsewhere the grid lays the trees out and this test would not exercise it.
    const factors = testInfo.project.name === "mobile" ? [0.4, 0.6, 1] : [0.25];
    const base = await page.evaluate(() => { state.overviewFilters = ["trees"]; draw(); return state.viewport.scale; });
    for (const factor of factors) {
      await page.evaluate((scale) => { state.viewport.scale = scale; draw(); }, base * factor);
      const spaced = await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false)
        .filter((m) => m.kind === "tree" && m.items.length > 1 && m.cellWidth === 0).length);
      expect(spaced, `trees only x${factor}: precondition, the spaced layout ran`).toBeGreaterThanOrEqual(2);
      expectStrict(await page.evaluate(MEASURE, "flat"), `trees only x${factor}`);
      expectFootprints(await page.evaluate(FOOTPRINTS, "flat"), `trees only x${factor}`);
    }
  });

  test("heading-up: a turned map still has no overlapping faces or footprints", async ({ page }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await waitForUiToSettle(page);
    // A browsed spot: with a compass, plain Nearby shows only the finds ahead (js/nearby-ahead.js) and has no grid of clusters.
    await browseBesideReader(page);
    const probeBefore = await page.evaluate(() => { const m = buildActiveMapMarkers(worldToScreen, false)[0]; return worldToScreen(m.worldPt); });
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
    const probeAfter = await page.evaluate(() => { const m = buildActiveMapMarkers(worldToScreen, false)[0]; return worldToScreen(m.worldPt); });
    const turnedBy = await page.evaluate(() => state.renderedNavigationHeading);
    expect(Math.hypot(probeAfter.x - probeBefore.x, probeAfter.y - probeBefore.y), `the map really turned (heading ${turnedBy}): the projection moved a place`).toBeGreaterThan(5);
    expectStrict(await page.evaluate(MEASURE, "flat"), "heading-up");
    expectFootprints(await page.evaluate(FOOTPRINTS, "flat"), "heading-up");
  });
});
