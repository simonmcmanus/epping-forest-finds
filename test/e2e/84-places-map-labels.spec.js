/**
 * Towns are named on the /places/ map as the 3D forest names them: a white name with the station's sign beside the land, a line to the town.
 * spec/spec-data-rendering.md, the towns map labels paragraph.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, sampleEvery, steadyConnection } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");

async function openPlacesMap(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.setFixedTime(FIXED_NOW);
  await gotoAndWaitForMap(page, "/places/");
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}
// The 3D map is only used on a good connection (helpers.js, steadyConnection).
test.beforeEach(({ page }) => page.addInitScript(steadyConnection));

test.describe("places map town names", () => {
  test("snapshot: places map, town names with their station signs on a phone", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "The smaller names are what a phone shows");
    await openPlacesMap(page);
    await expect(page).toHaveScreenshot("places-map-labels-pins.png");
  });

  test("snapshot: places map, town names with their station signs on desktop", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "The larger names are what a desktop window shows");
    await openPlacesMap(page);
    await expect(page).toHaveScreenshot("places-map-labels-chips.png");
  });

  // The drawn names (the rects taps use) against the canvas's clear part, in css px.
  async function drawnNames(page) {
    return page.evaluate(() => {
      const dpr = pixelRatio();
      const view = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      return {
        view: { x: view.x / dpr, y: view.y / dpr, w: view.width / dpr, h: view.height / dpr },
        names: (townLabelHitRects || []).map((r) => ({ slug: r.slug, x: r.x / dpr, y: r.y / dpr, w: r.w / dpr, h: r.h / dpr })),
      };
    });
  }

  for (const width of [320, 393, 1440]) {
    test(`every town is named in the clear part of the map, no name over another (${width} wide)`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== (width > 760 ? "desktop" : "mobile"), "its own screen size");
      await page.setViewportSize({ width, height: width > 760 ? 900 : 727 });
      await openPlacesMap(page);
      const { view, names } = await drawnNames(page);
      expect(names).toHaveLength(12);
      for (const a of names) {
        expect(a.x >= view.x && a.x + a.w <= view.x + view.w && a.y >= view.y && a.y + a.h <= view.y + view.h, `${a.slug} is inside`).toBe(true);
        for (const b of names) if (a !== b) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.slug} over ${b.slug}`).toBe(false);
      }
    });
  }

  // The question about location, where it is asked, answered "Not now".
  async function dismissCard(page) {
    const later = page.locator("#consentBanner button", { hasText: "Not now" });
    if (await later.isVisible()) await later.click();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
  }

  test("each town's name stands on the same side of the land, in the same order, as on the 3D forest", async ({ page }, testInfo) => {
    test.setTimeout(120000);
    // A wide screen that is touched shows every name on the forest, as a phone does.
    if (testInfo.project.name === "desktop") await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => (/hover: hover|pointer: fine/.test(query) ? real("not all") : real(query));
    });
    await page.setViewportSize(testInfo.project.name === "desktop" ? { width: 1440, height: 900 } : { width: 393, height: 727 });
    await openPlacesMap(page);
    await dismissCard(page);
    const { names } = await drawnNames(page);
    const flatMiddle = await page.evaluate(() => {
      const xs = loadedTowns().flatMap((t) => t.border.map((c) => worldToScreen(projectLonLat(+c[0], +c[1])).x / pixelRatio()));
      return (Math.min(...xs) + Math.max(...xs)) / 2;
    });
    // The same page again with the 3D forest made.
    await page.addInitScript(() => { window.__placesMap3dForce = true; });
    await openPlacesMap(page);
    await dismissCard(page);
    await page.waitForFunction(() => placesMap3d.map && placesMap3d.map.state.names.filter((name) => name.shown === 1).length === 12, null, { timeout: 90000 });
    // Which side of the screen each name is on, and the order down each side.
    const sides = (names, middle) => ["left", "right"].map((side) => names
      .filter((n) => (n.x + n.w / 2 < middle) === (side === "left")).sort((a, b) => a.y - b.y).map((n) => n.slug));
    const forest = await page.evaluate(() => {
      const land = placesMap3d.map.state.land.flat().map((point) => point[0]);
      return { middle: (Math.min(...land) + Math.max(...land)) / 2, names: placesMap3d.map.state.names.map(({ slug, box: [x, y, w, h] }) => ({ slug, x, y, w, h })) };
    });
    const flat = sides(names, flatMiddle);
    const standing = sides(forest.names, forest.middle);
    expect(flat.map((side) => [...side].sort())).toEqual(standing.map((side) => [...side].sort()));
    // Level with its own station or middle on the flat map, so neighbours a row apart in 3D may swap: the columns read north to south.
    for (const i of [0, 1]) flat[i].forEach((slug, at) => expect(Math.abs(standing[i].indexOf(slug) - at), `${slug} in its column`).toBeLessThanOrEqual(1));
  });

  test("town names keep one size while the map zooms in and out", async ({ page }, testInfo) => {
    const expectedPill = testInfo.project.name === "mobile" ? "compact" : "chip";
    await openPlacesMap(page);
    const seen = await sampleEvery(page, () => {
      window.__pillHeights = [];
      const plan = townLabelPlan;
      townLabelPlan = function (...args) {
        const result = plan.apply(this, args);
        window.__pillHeights.push(result.tier);
        return result;
      };
      const centre = { x: window.innerWidth / 2, y: window.innerHeight / 3 };
      [2, 2, 1.6, 0.4, 0.5, 2.5].forEach((factor, i) => setTimeout(() => zoomAt(factor, centre), i * 120));
    }, () => ({ scale: state.viewport.scale, pills: window.__pillHeights.splice(0) }), 60, 25);
    const scales = new Set(seen.map((s) => s.scale.toFixed(3)));
    expect(scales.size, "the map actually zoomed").toBeGreaterThan(2);
    const pills = seen.flatMap((s) => s.pills);
    expect(pills.length, "labels were drawn during the zoom").toBeGreaterThan(5);
    expect(new Set(pills)).toEqual(new Set([expectedPill]));
  });

  // A point on a drawn label  that lies outside that town's own area, found from the recorded rects and the area test only, so a tap or hover there can only choose the town through label priority.
  async function pointOnLabelOutsideItsArea(page) {
    return page.evaluate(() => {
      const rects = townLabelHitRects || [];
      const view = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const rect = els.canvas.getBoundingClientRect();
      const dpr = pixelRatio();
      const areaOf = (x, y) => { const at = unprojectPoint(screenToWorld(x, y)); return townForPoint(loadedTowns(), at.longitude, at.latitude)?.slug || null; };
      const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
      for (let k = 0; k < rects.length; k += 1) {
        const l = rects[k];
        for (let i = 1; i < 12; i += 1) {
          const x = l.x + (l.w * i) / 12, y = l.y + l.h * 0.7;
          if (x < view.x || x > view.x + view.width || y < view.y || y > view.y + view.height) continue;
          if (rects.slice(k + 1).some((r) => inside(r, x, y))) continue;
          if (areaOf(x, y) === l.slug) continue;
          return { slug: l.slug, outside: true, clientX: rect.left + x / dpr, clientY: rect.top + y / dpr };
        }
      }
      return { outside: false };
    });
  }

  test("tapping a town's name on the map opens that town, even where the name sits outside the town's own area", async ({ page }) => {
    await openPlacesMap(page);
    const target = await pointOnLabelOutsideItsArea(page);
    expect(target.outside, "a drawn label with a point outside its own town area").toBe(true);
    await page.mouse.click(target.clientX, target.clientY);
    await expect.poll(() => page.evaluate(() => state.townSlug)).toBe(target.slug);
  });

  test("hovering a town's name on the map highlights that town and its list row (desktop)", { tag: "@desktop" }, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "hover is a desktop pointer behaviour");
    await openPlacesMap(page);
    const target = await pointOnLabelOutsideItsArea(page);
    expect(target.outside, "a drawn label with a point outside its own town area").toBe(true);
    await page.mouse.move(target.clientX, target.clientY);
    await expect.poll(() => page.evaluate(() => state.townHover)).toBe(target.slug);
    await expect(page.locator(`[data-forest-town="${target.slug}"].town-row`)).toHaveClass(/is-map-hover/);
  });

  test.describe("with the reader inside Loughton", () => {
    test.use({ geolocation: { latitude: 51.6475, longitude: 0.056, accuracy: 10 }, permissions: ["geolocation"] });

    for (const project of ["mobile", "desktop"]) {
      test(`snapshot: places map with the reader inside Loughton, You label clear of town names (${project})`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== project, `${project} run`);
        await page.addInitScript(() => {
          localStorage.setItem("ff-location-v1", "granted");
          localStorage.setItem("forest-finds-onboarding-v1", "done");
          localStorage.setItem("ff-cookie-consent", "denied");
        });
        await openPlacesMap(page);
        await page.waitForFunction(() => state.userInMapArea && state.userLocation && !state.userLocation.isDefault);
        await waitForUiToSettle(page);
        await settleMapIconsAndDraw(page);
        await expect(page).toHaveScreenshot(`places-map-reader-in-loughton-${project}.png`);
      });
    }

    async function openWithReader(page, { townsLate = false } = {}) {
      // The towns file held back until the reader's fix is on the map and a few frames have been drawn with it.
      let releaseTowns = () => {};
      if (townsLate) {
        const held = new Promise((resolve) => { releaseTowns = resolve; });
        await page.route("**/data/towns.json*", async (route) => { await held; await route.continue(); });
      }
      await page.addInitScript(() => {
        localStorage.setItem("ff-location-v1", "granted");
        localStorage.setItem("forest-finds-onboarding-v1", "done");
        localStorage.setItem("ff-cookie-consent", "denied");
        // Records the largest zoom the camera ever reaches, frame by frame, from the first frame.
        window.__peakScale = 0;
        const tick = () => {
          if (typeof state !== "undefined" && state.viewport) window.__peakScale = Math.max(window.__peakScale, state.viewport.scale);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      if (townsLate) {
        await skipOnboarding(page);
        await mockCowApi(page);
        await gotoAndWaitForMap(page, "/places/");
        await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
        await page.evaluate(() => new Promise((resolve) => { let n = 30; const tick = () => (n-- ? requestAnimationFrame(tick) : resolve()); tick(); }));
        releaseTowns();
        await page.waitForFunction(() => loadedTowns());
      } else {
        await openPlacesMap(page);
        await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
      }
      await page.waitForFunction(() => state.townChoosing && state.dataLoaded && !state.viewportAnimationFrame);
      await waitForUiToSettle(page);
    }

    for (const project of ["mobile", "desktop"]) {
      test(`the places map opens on every town, not on the reader's location (${project})`, { tag: project === "desktop" ? "@desktop" : [] }, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== project, `${project} run`);
        await openWithReader(page);
        const result = await page.evaluate(() => {
          const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
          const inside = allTownsFitPoints().every((pt) => {
            const s = worldToScreen(pt);
            return s.x >= rect.x - 1 && s.x <= rect.x + rect.width + 1 && s.y >= rect.y - 1 && s.y <= rect.y + rect.height + 1;
          });
          return { peak: window.__peakScale, settled: state.viewport.scale, inside, choosing: state.townChoosing };
        });
        expect(result.choosing).toBe(true);
        expect(result.inside).toBe(true);
        expect(result.peak).toBeLessThanOrEqual(result.settled * 1.2);
      });

      test(`the places map stays off the reader's location while its towns are still loading (${project})`, { tag: project === "desktop" ? "@desktop" : [] }, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== project, `${project} run`);
        await openWithReader(page, { townsLate: true });
        const result = await page.evaluate(() => ({ peak: window.__peakScale, settled: state.viewport.scale }));
        expect(result.peak).toBeLessThanOrEqual(result.settled * 1.2);
      });

      test(`a location update on the places map leaves the camera where it is (${project})`, { tag: project === "desktop" ? "@desktop" : [] }, async ({ page, context }, testInfo) => {
        test.skip(testInfo.project.name !== project, `${project} run`);
        await openWithReader(page);
        const before = await page.evaluate(() => ({ ...state.viewport, point: { ...state.userLocation.point } }));
        await context.setGeolocation({ latitude: 51.63, longitude: 0.09, accuracy: 10 });
        await page.waitForFunction((p) => Math.hypot(state.userLocation.point.x - p.x, state.userLocation.point.y - p.y) > 1e-6, before.point, { timeout: 15000 });
        await waitForUiToSettle(page);
        const moved = await page.evaluate(() => ({ ...state.userLocation.point }));
        expect(Math.hypot(moved.x - before.point.x, moved.y - before.point.y)).toBeGreaterThan(1e-6);
        const after = await page.evaluate(() => ({ ...state.viewport }));
        expect(after.scale).toBeCloseTo(before.scale, 6);
        expect(after.tx).toBeCloseTo(before.tx, 3);
        expect(after.ty).toBeCloseTo(before.ty, 3);
      });
    }
  });

  test.describe("desktop hover", { tag: "@desktop" }, () => {
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "Hover needs a mouse");
    });

    async function townCentre(page, slug) {
      return page.evaluate((wanted) => {
        const rect = els.canvas.getBoundingClientRect();
        const dpr = pixelRatio();
        const town = loadedTowns().find((t) => t.slug === wanted);
        const [w, s, e, n] = town.bounds;
        // Search the town's bounds for a point that is inside its border and clear of the sheet.
        const view = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        for (let i = 1; i < 20; i += 1) for (let j = 1; j < 20; j += 1) {
          const lon = w + (e - w) * i / 20, lat = s + (n - s) * j / 20;
          const p = worldToScreen(projectLonLat(lon, lat));
          if (townForPoint(loadedTowns(), lon, lat)?.slug !== wanted) continue;
          if (p.x < view.x + 20 || p.x > view.x + view.width - 20 || p.y < view.y + 20 || p.y > view.y + view.height - 20) continue;
          return { x: rect.left + p.x / dpr, y: rect.top + p.y / dpr };
        }
        return null;
      }, slug);
    }

    test("hovering a town's list row highlights it on the map, and hovering its area highlights its row", async ({ page }) => {
      await openPlacesMap(page);
      await page.locator('[data-forest-town="loughton"]').hover();
      await expect.poll(() => page.evaluate(() => state.townHover)).toBe("loughton");
      const spot = await townCentre(page, "chingford");
      expect(spot).not.toBeNull();
      await page.mouse.move(spot.x, spot.y);
      await expect(page.locator('[data-forest-town="chingford"]')).toHaveClass(/is-map-hover/);
      await expect(page.locator('[data-forest-town="loughton"]')).not.toHaveClass(/is-map-hover/);
      await page.mouse.move(2, 2);
      await expect.poll(() => page.evaluate(() => state.townHover)).toBe(null);
    });

    test("choosing a hovered town clears the hover and its row highlight", async ({ page }) => {
      await openPlacesMap(page);
      await page.locator('[data-forest-town="loughton"]').hover();
      await expect(page.locator('[data-forest-town="loughton"]')).toHaveClass(/is-map-hover/);
      await page.locator('[data-forest-town="loughton"]').click();
      await expect.poll(() => page.evaluate(() => state.townSlug)).toBe("loughton");
      await expect.poll(() => page.evaluate(() => state.townHover)).toBe(null);
      await expect(page.locator(".is-map-hover")).toHaveCount(0);
    });

    test("the hovered town's row keeps its highlight when the panel redraws", async ({ page }) => {
      await openPlacesMap(page);
      await page.locator('[data-forest-town="loughton"]').hover();
      await expect(page.locator('[data-forest-town="loughton"]')).toHaveClass(/is-map-hover/);
      await page.evaluate(() => {
        window.__panelReplaced = false;
        const old = document.querySelector('[data-forest-town="loughton"]');
        new MutationObserver((_, obs) => {
          if (!old.isConnected) { window.__panelReplaced = true; obs.disconnect(); }
        }).observe(document.body, { childList: true, subtree: true });
        selectOverview(true);
      });
      await page.waitForFunction(() => window.__panelReplaced);
      await expect(page.locator('[data-forest-town="loughton"]')).toHaveClass(/is-map-hover/);
    });

    test("snapshot: places map, desktop hover on a town highlights it and its row", async ({ page }) => {
      await openPlacesMap(page);
      const spot = await townCentre(page, "loughton");
      expect(spot).not.toBeNull();
      await page.mouse.move(spot.x, spot.y);
      await expect(page.locator('[data-forest-town="loughton"]')).toHaveClass(/is-map-hover/);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("places-map-hover-desktop.png");
    });
  });
});

test.describe("touch taps on the places map", () => {
  // A finger drifts a few pixels during a real tap. Drives the whole nav.js pointer pipeline with synthetic touch events.
  async function touchPress(page, label, moves) {
    return page.evaluate(({ slug, moves }) => {
      const canvas = els.canvas;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      const rects = townLabelHitRects || [];
      const l = rects.find((r) => r.slug === slug);
      if (!l) return { found: false };
      const rect = els.canvas.getBoundingClientRect();
      const dpr = pixelRatio();
      const x0 = rect.left + (l.x + l.w / 2) / dpr, y0 = rect.top + (l.y + l.h / 2) / dpr;
      const before = { tx: state.viewport.tx, ty: state.viewport.ty };
      const fire = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: "touch" }));
      fire("pointerdown", x0, y0);
      fire("pointermove", x0 + moves.dx, y0 + moves.dy);
      // The first move past the slop takes the drag over from the finger's position there; the next one pans.
      if (moves.dx > 10) fire("pointermove", x0 + moves.dx + 5, y0 + moves.dy);
      // Read before release: opening a town moves the camera on its own, which is not the finger panning.
      const panned = state.viewport.tx !== before.tx || state.viewport.ty !== before.ty;
      fire("pointerup", x0 + moves.dx, y0 + moves.dy);
      return { found: true, panned };
    }, { slug: label, moves });
  }

  test("a touch tap that drifts a few pixels still opens the town, and does not nudge the map", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "a finger is a phone input");
    await openPlacesMap(page);
    const result = await touchPress(page, "epping", { dx: 5, dy: 4 });
    expect(result.found, "an Epping label is drawn").toBe(true);
    expect(result.panned, "the map did not move under a tap").toBe(false);
    await expect.poll(() => page.evaluate(() => state.townSlug)).toBe("epping");
  });

  test("a touch drag of 30px pans the map and opens no town", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "a finger is a phone input");
    await openPlacesMap(page);
    const result = await touchPress(page, "epping", { dx: 30, dy: 0 });
    expect(result.found, "an Epping label is drawn").toBe(true);
    expect(result.panned, "the map followed the finger").toBe(true);
    expect(await page.evaluate(() => state.townSlug || null)).toBeNull();
  });

  test("a touch tap on a town name just above the sheet's top edge opens the town", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "a finger is a phone input");
    await openPlacesMap(page);
    // Pan the map so the Epping label sits 8px above the sheet's top edge, inside the strip beside the sheet that drops taps.
    const placed = await page.evaluate(() => {
      const l = (townLabelHitRects || []).find((r) => r.slug === "epping");
      const sheet = els.inspector.getBoundingClientRect();
      if (!l || !sheet.height) return false;
      const dpr = pixelRatio();
      const canvasTop = els.canvas.getBoundingClientRect().top;
      const wantY = (sheet.top - 8 - canvasTop) * dpr;
      state.viewport.ty += wantY - (l.y + l.h / 2);
      requestDraw();
      return true;
    });
    expect(placed, "the sheet is open and an Epping label is drawn").toBe(true);
    await settleMapIconsAndDraw(page);
    const result = await touchPress(page, "epping", { dx: 0, dy: 0 });
    expect(result.found, "an Epping label is still drawn").toBe(true);
    await expect.poll(() => page.evaluate(() => state.townSlug)).toBe("epping");
  });
});
