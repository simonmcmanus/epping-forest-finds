// @ts-check
// Pixel check that the cluster footprint layer is capped: where two kinds' footprints overlap, the ground is no darker than
// under one. Desktop only by project config (the mobile project's testMatch does not list this file): a phone-sized canvas is
// covered so thickly by overlapping footprints that the fill thins to outlines alone, leaving no lone fill to compare. The cap
// itself is proven on every viewport by the unit test that plays the layer's draw calls ("the layer cuts the lower one out").
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

const prepare = async (page) => {
  await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
  await setup(page);
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
};

test.describe("Cluster footprint layer", () => {
  test("where two kinds' footprints overlap the ground is no darker than under one: the layer is capped", async ({ page }) => {
    await prepare(page);
    const sample = await page.evaluate(() => {
      stopViewportAnimation();
      // Start far enough out that the footprints blanket the map; the loop below zooms in to the first clear spot.
      state.viewport.scale *= 0.12;
      resetMarkerGroupMemory();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const dpr = pixelRatio();
      const project = tiltActive() ? tiltProjectScreenPoint : (p) => p;
      const inside = (pts, x, y) => {
        let on = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i], b = pts[j];
          if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) on = !on;
        }
        return on;
      };
      // Well inside the outline, so the hairline never lands on the sampled pixel.
      const deep = (pts, x, y) => [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]].every(([dx, dy]) => inside(pts, x + dx * dpr, y + dy * dpr));
      const probe = () => {
        const markers = buildActiveMapMarkers(worldToScreen);
        const polys = markerFootprints(markers, worldToScreenFlat, project)
          .flatMap((f) => f.polygons.map((points) => ({ kind: f.marker.kind, marker: f.marker, points })))
          .filter((f) => f.kind !== "_mixed");
        const clear = (x, y) => x > 8 * dpr && y > 8 * dpr && x < els.canvas.width - 8 * dpr && y < els.canvas.height - 8 * dpr
          && markers.every((m) => Math.hypot(m.screenPt.x - x, m.screenPt.y - y) > 26 * dpr);
        for (const a of polys) for (const b of polys) {
          if (!(a.kind < b.kind)) continue;
          const lens = footprintClipConvex(a.points, b.points);
          if (lens.length < 3) continue;
          let both = null;
          {
            const xs = lens.map((p) => p.x), ys = lens.map((p) => p.y);
            for (let y = Math.min(...ys); y <= Math.max(...ys) && !both; y += 3 * dpr) for (let x = Math.min(...xs); x <= Math.max(...xs); x += 3 * dpr) {
              if (deep(lens, x, y) && clear(x, y)) { both = { x, y }; break; }
            }
          }
          if (!both) continue;
          return { both, a: a.marker, b: b.marker };
        }
        return null;
      };
      for (let step = 0; step < 70; step++) {
        const found = probe();
        if (found) {
          state.emojiScaleAnimated = zoomEmojiScaleTarget();
          // Both layers the map paints on (the overlay carries the footprints when the map is tilted or turned), colour and alpha.
          const read = (pt) => [els.canvas, els.overlayCanvas].filter(Boolean).flatMap((c) => Array.from(c.getContext("2d").getImageData(Math.round(pt.x), Math.round(pt.y), 1, 1).data));
          // The same pixel with both footprints painted, with only one of them, and with neither.
          const realFootprints = markerFootprints;
          const drawWith = (keep) => {
            // Fills only: the hairline outlines are a separate, uncapped mark, so they are left out of the measure.
            const realStroke = clusterKindStroke;
            markerFootprints = (...args) => realFootprints(...args).filter((f) => keep.some((k) => k.items.length === f.marker.items.length && k.items[0] === f.marker.items[0]));
            clusterKindStroke = () => "transparent";
            try { draw(); } finally { markerFootprints = realFootprints; clusterKindStroke = realStroke; }
            return read(found.both);
          };
          const bothPaint = drawWith([found.a, found.b]);
          const onlyA = drawWith([found.a]);
          const onlyB = drawWith([found.b]);
          const bare = drawWith([]);
          const shift = (px) => px.reduce((t, v, i) => t + Math.abs(v - bare[i]), 0);
          // Zoomed so far out that the footprints blanket the map, the fill is thinned away: keep zooming in until a lone footprint
          // visibly tints the spot (a real floor, so a stacked pair would clearly stand out), and by no more than a faint fill could (a ceiling, so a solid mark is not mistaken for one).
          if (Math.min(shift(onlyA), shift(onlyB)) > 0 && Math.max(shift(onlyA), shift(onlyB)) >= 3 && Math.max(shift(onlyA), shift(onlyB)) <= 40) return { both: shift(bothPaint), onlyA: shift(onlyA), onlyB: shift(onlyB) };
        }
        const biggest = buildActiveMapMarkers(worldToScreen).sort((x, y) => y.items.length - x.items.length)[0];
        const target = biggest ? biggest.worldPt : screenToWorld(centre.x, centre.y);
        state.viewport.scale *= 1.15;
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(target);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        resetMarkerGroupMemory();
      }
      return null;
    });
    expect(sample, "a view with a clear spot under two kinds, each of which tints it alone, exists").not.toBeNull();
    expect(Math.max(sample.onlyA, sample.onlyB), "one footprint does tint the ground").toBeGreaterThan(0);
    expect(sample.both, "two overlapping footprints tint it no more than the stronger of the two alone").toBeLessThanOrEqual(Math.max(sample.onlyA, sample.onlyB) + 1);
  });
});
