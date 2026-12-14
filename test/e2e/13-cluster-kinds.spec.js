// @ts-check
// Clusters are per kind: at the zoomed-out default view each cell shows one cluster per kind of place (trees, food,
// shops, ...), each footprint tinted in its kind's hue and each badge's count chip in the same hue. Clusters of different
// kinds share ground, so their footprints overlap; faces always paint above every footprint, and a tap on footprint-only
// ground is an open-ground tap while a tap on a face opens that face's cluster.
const { test, expect } = require("@playwright/test");
const { setup, tapCanvasPoint, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

const FROZEN = new Date("2026-06-13T11:00:00Z");
const prepare = async (page) => {
  // A fixed clock keeps every time-driven draw (fades, cooldowns) the same from run to run in the snapshots.
  await page.clock.setFixedTime(FROZEN);
  await setup(page);
  await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  await waitForUiToSettle(page);
};

test.describe("Per-kind map clusters", () => {
  test("snapshot: zoomed-out view shows a cluster per kind in each area", async ({ page }) => {
    await prepare(page);
    const kinds = await page.evaluate(() => {
      stopViewportAnimation();
      // Zoomed out a step, as a reader looking over the forest sees it.
      state.viewport.scale *= 0.6;
      resetMarkerGroupMemory();
      return Array.from(new Set(buildActiveMapMarkers(worldToScreen).filter((m) => m.items.length > 1 && m.kind !== "_mixed").map((m) => m.kind)));
    });
    expect(kinds.length, "more than one kind has its own cluster when zoomed out").toBeGreaterThanOrEqual(2);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kinds-zoomed-out.png", { fullPage: false });
  });

  test("snapshot: two kinds' footprints overlap, tinted apart, with every face above them", async ({ page }) => {
    await prepare(page);
    // Zoom about the middle of the screen until two clusters of different kinds visibly share ground.
    const found = await page.evaluate(() => {
      stopViewportAnimation();
      state.viewport.scale *= 0.25;
      resetMarkerGroupMemory();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const shared = () => {
        const list = markerFootprints(buildActiveMapMarkers(worldToScreen), worldToScreenFlat, tiltActive() ? tiltProjectScreenPoint : (p) => p)
          .flatMap((f) => f.polygons.map((points) => ({ kind: f.marker.kind, points })))
          .filter((f) => f.kind !== "_mixed" && f.points.some((p) => p.x > 0 && p.y > 0 && p.x < els.canvas.width && p.y < els.canvas.height));
        for (const a of list) for (const b of list) {
          if (a.kind < b.kind && footprintClipConvex(a.points, b.points).length >= 3) return true;
        }
        return false;
      };
      for (let step = 0; step < 40; step++) {
        if (shared()) return true;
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
      return shared();
    });
    expect(found, "a view where two kinds' footprints overlap exists").toBe(true);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kinds-overlap.png", { fullPage: false });
  });

  test("where two kinds' footprints overlap the ground is no darker than under one: the layer is capped", async ({ page }) => {
    await prepare(page);
    const sample = await page.evaluate(() => {
      stopViewportAnimation();
      state.viewport.scale *= 0.25;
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
      const probe = () => {
        const markers = buildActiveMapMarkers(worldToScreen);
        const polys = markerFootprints(markers, worldToScreenFlat, project)
          .flatMap((f) => f.polygons.map((points) => ({ kind: f.marker.kind, points })))
          .filter((f) => f.kind !== "_mixed");
        const clear = (x, y) => x > 8 * dpr && y > 8 * dpr && x < els.canvas.width - 8 * dpr && y < els.canvas.height - 8 * dpr
          && markers.every((m) => Math.hypot(m.screenPt.x - x, m.screenPt.y - y) > 45 * dpr);
        for (const a of polys) for (const b of polys) {
          if (!(a.kind < b.kind)) continue;
          const lens = footprintClipConvex(a.points, b.points);
          if (lens.length < 3) continue;
          const both = { x: lens.reduce((t, p) => t + p.x, 0) / lens.length, y: lens.reduce((t, p) => t + p.y, 0) / lens.length };
          if (!clear(both.x, both.y)) continue;
          const lone = (mine) => {
            const xs = mine.points.map((p) => p.x), ys = mine.points.map((p) => p.y);
            for (let y = Math.min(...ys); y <= Math.max(...ys); y += 3 * dpr) for (let x = Math.min(...xs); x <= Math.max(...xs); x += 3 * dpr) {
              if (inside(mine.points, x, y) && clear(x, y) && polys.every((o) => o === mine || !inside(o.points, x, y))) return { x, y };
            }
            return null;
          };
          const onlyA = lone(a), onlyB = lone(b);
          if (onlyA && onlyB) return { both, onlyA, onlyB };
        }
        return null;
      };
      for (let step = 0; step < 40; step++) {
        const found = probe();
        if (found) {
          state.emojiScaleAnimated = zoomEmojiScaleTarget();
          const read = (pt) => Array.from(els.canvas.getContext("2d").getImageData(Math.round(pt.x), Math.round(pt.y), 1, 1).data);
          const pixels = () => ({ both: read(found.both), onlyA: read(found.onlyA), onlyB: read(found.onlyB) });
          draw();
          const withFootprints = pixels();
          const real = drawGroupFootprints;
          drawGroupFootprints = () => {};
          try { draw(); } finally { drawGroupFootprints = real; }
          return { withFootprints, bare: pixels() };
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
    expect(sample, "a view with a clear spot under two kinds and under each alone exists").not.toBeNull();
    const shift = (name) => sample.withFootprints[name].slice(0, 3).reduce((t, v, i) => t + Math.abs(v - sample.bare[name][i]), 0);
    expect(Math.max(shift("onlyA"), shift("onlyB")), "one footprint does tint the ground").toBeGreaterThan(0);
    expect(shift("both"), "two overlapping footprints tint it no more than one").toBeLessThanOrEqual(Math.max(shift("onlyA"), shift("onlyB")) + 1);
  });

  const probeTargets = (page) => page.evaluate(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      const markers = buildActiveMapMarkers(worldToScreen);
      const inside = (pts, x, y) => {
        let on = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i], b = pts[j];
          if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) on = !on;
        }
        return on;
      };
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const ok = (x, y) => x > rect.x + 12 * dpr && y > rect.y + 12 * dpr && x < rect.x + rect.width - 12 * dpr && y < rect.y + rect.height - 12 * dpr;
      let ground = null, face = null;
      for (const { marker, polygons } of markerFootprints(markers, worldToScreenFlat, tiltActive() ? tiltProjectScreenPoint : (p) => p)) {
        for (const points of polygons) {
          const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
          for (let y = Math.min(...ys); y <= Math.max(...ys) && !ground; y += 4 * dpr) {
            for (let x = Math.min(...xs); x <= Math.max(...xs); x += 4 * dpr) {
              if (inside(points, x, y) && ok(x, y) && !findClusterHit({ x, y }) && findHit({ x, y }, screenToWorld(x, y)).type === "none") { ground = { x, y }; break; }
            }
          }
        }
        if (ground) break;
      }
      for (const marker of markers) {
        if (marker.items.length < 2) continue;
        const box = clusterBadgeGeometry(marker.screenPt.x, marker.screenPt.y, marker.items.length, dpr);
        for (let x = box.left + 8 * dpr; x < box.left + box.width - 4 * dpr && !face; x += 4 * dpr) {
          const point = { x, y: box.top + box.height / 2 };
          const hit = ok(point.x, point.y) ? findClusterHit(point) : null;
          if (hit && hit.items.length === marker.items.length && hit.items[0] === marker.items[0] && findHit(point, screenToWorld(point.x, point.y)).type === "none") face = { point, count: marker.items.length };
        }
        if (face) break;
      }
      return { ground, face };
    });

  test("a tap on footprint-only ground is open ground, never a cluster", async ({ page }) => {
    await prepare(page);
    const probe = await probeTargets(page);
    expect(probe.ground, "footprint-only ground exists on screen").not.toBeNull();
    await tapCanvasPoint(page, probe.ground);
    await waitForUiToSettle(page);
    expect(await page.evaluate(() => state.clusterExpanded), "a tap on footprint-only ground opens no cluster").toBeNull();
  });

  test("a tap on a face opens that face's cluster", async ({ page }) => {
    await prepare(page);
    const probe = await probeTargets(page);
    expect(probe.face, "a face with a free spot exists on screen").not.toBeNull();
    await tapCanvasPoint(page, probe.face.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(probe.face.count);
  });

  test("grouping reruns on a change of scale or lookup, not on every frame of a pan or a heading sweep", async ({ page }) => {
    await prepare(page);
    const counts = await page.evaluate(async () => {
      stopViewportAnimation();
      const real = groupMapMarkers;
      let calls = 0;
      groupMapMarkers = (...args) => { calls += 1; return real(...args); };
      try {
        draw();
        calls = 0;
        for (let i = 0; i < 60; i++) { state.viewport.tx += 3; state.viewport.ty -= 2; draw(); }
        const pan = calls;
        calls = 0;
        // 90 animation frames of a turning compass: every frame draws, only a rebuild interval regroups.
        const frames = 90;
        const started = performance.now();
        await new Promise((resolve) => {
          let frame = 0;
          const tick = () => {
            frame += 1;
            state.compassHeading = (frame * 1.5) % 360;
            state.renderedNavigationHeading = state.compassHeading;
            draw();
            if (frame < frames) requestAnimationFrame(tick); else resolve(undefined);
          };
          requestAnimationFrame(tick);
        });
        return { pan, heading: calls, frames, elapsed: performance.now() - started };
      } finally {
        groupMapMarkers = real;
      }
    });
    console.log("GROUPING CALLS", JSON.stringify(counts));
    expect(counts.pan, "60 pan frames regroup (almost) nothing").toBeLessThanOrEqual(3);
    // The camera may regroup at most once per 150 ms rebuild interval (js/renderer.js), whatever the frame rate.
    expect(counts.heading, "a heading sweep regroups at most once per rebuild interval, never per frame").toBeLessThanOrEqual(Math.ceil(counts.elapsed / 150) + 1);
  });

  const tapFace = async (page) => {
    const probe = await probeTargets(page);
    expect(probe.face, "a face with a free spot exists on screen").not.toBeNull();
    await tapCanvasPoint(page, probe.face.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(probe.face.count);
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    return probe.face.count;
  };

  test("snapshot: map with one kind's cluster opened", async ({ page }) => {
    await prepare(page);
    await tapFace(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kind-opened.png", { fullPage: false });
  });

  test("snapshot: map after Back from an opened cluster", async ({ page }) => {
    await prepare(page);
    await tapFace(page);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => state.clusterExpanded)).toBeNull();
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kind-after-back.png", { fullPage: false });
  });

  test("snapshot: a mixed cluster on the map", async ({ page }) => {
    await prepare(page);
    // Step the camera until a cluster that reads as mixed is on screen.
    const found = await page.evaluate(() => {
      stopViewportAnimation();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      // The whole register (the radius filter off), where kinds crowd enough for the mixed fallback to occur.
      state.showAllOutsideRadius = true;
      const mixed = () => buildActiveMapMarkers(worldToScreen).find((m) => m.kind === "_mixed" && m.items.length > 1);
      const base = state.viewport.scale;
      for (const factor of [0.5, 1, 1.5, 2, 3, 4, 6, 8]) {
        state.viewport.scale = base * factor;
        resetMarkerGroupMemory();
        const marker = mixed();
        if (!marker) continue;
        // Bring it to the middle of the map.
        for (let i = 0; i < 2; i++) {
          const now = worldToScreen(marker.worldPt);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
        }
        resetMarkerGroupMemory();
        const again = mixed();
        if (again && again.screenPt.x > 0 && again.screenPt.y > 0 && again.screenPt.x < els.canvas.width && again.screenPt.y < els.canvas.height) return true;
      }
      return false;
    });
    expect(found, "a mixed cluster is on screen").toBe(true);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-mixed.png", { fullPage: false });
  });

  test("snapshot: dark, zoomed-out view shows a cluster per kind in each area", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await prepare(page);
    expect(await page.evaluate(() => document.documentElement.dataset.theme), "the dark theme is applied").toBe("dark");
    await page.evaluate(() => { stopViewportAnimation(); state.viewport.scale *= 0.6; resetMarkerGroupMemory(); });
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kinds-zoomed-out-dark.png", { fullPage: false });
  });
});
