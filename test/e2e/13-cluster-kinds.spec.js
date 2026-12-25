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
      // (Further out until a second kind has a cluster of its own: how dense a kind is varies with the layout.)
      let kinds = [];
      for (const step of [0.6, 0.75, 0.75, 0.75, 0.75]) {
        state.viewport.scale *= step;
        resetMarkerGroupMemory();
        kinds = Array.from(new Set(buildActiveMapMarkers(worldToScreen).filter((m) => m.items.length > 1 && m.kind !== "_mixed").map((m) => m.kind)));
        if (kinds.length >= 2) break;
      }
      return kinds;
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
      state.viewport.scale *= 0.12;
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
      // The whole register (a walking radius wide enough to hold all of it), where kinds crowd enough for the mixed fallback to occur.
      state.walkingDistanceMinutes = 600;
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

  test("snapshot: zoomed far out, footprints blanket the map as a faint fill with no outlines", async ({ page }) => {
    await prepare(page);
    // Zoom about the biggest cluster until the footprints on screen cover three quarters of the map, the most there is to stay legible under.
    const share = await page.evaluate(() => {
      stopViewportAnimation();
      const centre = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
      const project = tiltActive() ? tiltProjectScreenPoint : (p) => p;
      // Summed footprint area on the canvas over the canvas area (points clamped to it: close enough to aim the camera).
      const measure = () => {
        const { width, height } = els.canvas;
        let area = 0;
        for (const { polygons } of markerFootprints(buildActiveMapMarkers(worldToScreen), worldToScreenFlat, project)) {
          for (const points of polygons) {
            const p = points.map(({ x, y }) => ({ x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(height, y)) }));
            area += Math.abs(p.reduce((sum, a, i) => sum + a.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * a.y, 0)) / 2;
          }
        }
        return area / (width * height);
      };
      state.viewport.scale *= 0.25;
      resetMarkerGroupMemory();
      for (let step = 0; step < 70; step++) {
        if (measure() >= 0.75) break;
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
      return measure();
    });
    expect(share, "the footprints cover most of the map").toBeGreaterThanOrEqual(0.75);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kinds-blanket-outlines.png", { fullPage: false });
  });

  test("snapshot: dark, one kind's cluster opened", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    await prepare(page);
    expect(await page.evaluate(() => document.documentElement.dataset.theme), "the dark theme is applied").toBe("dark");
    const probe = await probeTargets(page);
    expect(probe.face, "a face with a free spot exists on screen").not.toBeNull();
    await tapCanvasPoint(page, probe.face.point);
    await expect.poll(() => page.evaluate(() => state.clusterExpanded?.items.length)).toBe(probe.face.count);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("cluster-kinds-opened-dark.png", { fullPage: false });
  });
});
