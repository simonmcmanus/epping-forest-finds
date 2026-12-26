/**
 * Town labels on the /places/ map are badge pills (the painted badge breaking out of a name chip) whose size is fixed by the screen (compact on a phone, chip wider): a phone shows compact pills, badge-only where a name does not fit, a desktop window the larger chips.
 * spec/spec-data-rendering.md, the towns map labels paragraph.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, sampleEvery } = require("./helpers");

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

test.describe("places map town names", () => {
  test("snapshot: places map, town names as compact badge pills on a phone", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "The compact badge pill is what a phone shows");
    await openPlacesMap(page);
    await expect(page).toHaveScreenshot("places-map-labels-pins.png");
  });

  test("snapshot: places map, town names as badge pill chips on desktop", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "The chip pill is what a desktop window shows");
    await openPlacesMap(page);
    await expect(page).toHaveScreenshot("places-map-labels-chips.png");
  });

  // Reads the drawn name label of one town from the label sprite cache and measures it in pixels (no source text is asserted).
  async function measureNamedLabel(page) {
    return page.evaluate(() => {
      const dpr = window.devicePixelRatio || 1;
      const tier = TOWN_LABEL_TIERS[townLabelTierFor(visibleCanvasRect().width / dpr)];
      // Badge-on-the-left labels only: the samples below are measured from the badge end.
      const sprite = [..._townLabelSprites.entries()].filter(([key, c]) => key.split("|")[2] === "right" && c.width > (tier.badge + 60) * dpr).map(([, c]) => c).sort((a, b) => b.width - a.width)[0];
      const probe = document.createElement("canvas").getContext("2d");
      probe.fillStyle = MP.townLabelInk; probe.fillRect(0, 0, 1, 1);
      const [ir, ig, ib] = probe.getImageData(0, 0, 1, 1).data;
      const c = sprite.getContext("2d");
      const { data, width, height } = c.getImageData(0, 0, sprite.width, sprite.height);
      const pad = TOWN_LABEL_PAD * dpr, pillH = tier.pill * dpr, badgeW = tier.badge * TOWN_BADGE_ASPECT * dpr;
      const pillTop = pad + ((height - 2 * pad) - pillH) / 2, pillBottom = pillTop + pillH;
      let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
      for (let y = Math.ceil(pillTop + 2 * dpr); y < pillBottom - 2 * dpr; y += 1) {
        for (let x = Math.ceil(pad + badgeW); x < width - pad - 4 * dpr; x += 1) {
          const i = (y * width + x) * 4;
          if (Math.abs(data[i] - ir) + Math.abs(data[i + 1] - ig) + Math.abs(data[i + 2] - ib) < 90 && data[i + 3] > 200) {
            minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          }
        }
      }
      // Glow check: a pill pixel just clear of the badge, on the pill's middle row, against the pill's own fill colour.
      probe.clearRect(0, 0, 1, 1); probe.fillStyle = MP.townLabelChip; probe.fillRect(0, 0, 1, 1);
      const chip = Array.from(probe.getImageData(0, 0, 1, 1).data);
      const row = Math.round(pillTop + pillH / 2);
      const px = (x) => Array.from(data.slice((row * width + Math.round(x)) * 4, (row * width + Math.round(x)) * 4 + 3));
      return { dpr, above: minY - pillTop, below: pillBottom - 1 - maxY, nearBadge: px(pad + badgeW + 2 * dpr), chip };
    });
  }

  test("a town's name sits centred in its black label, with equal room above and below", async ({ page }) => {
    await openPlacesMap(page);
    const m = await measureNamedLabel(page);
    expect(Math.abs(m.above - m.below), `room above ${m.above}px, below ${m.below}px`).toBeLessThanOrEqual(1.5 * m.dpr);
  });

  test("the glow behind a town's badge does not tint its black name label", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await openPlacesMap(page);
    const m = await measureNamedLabel(page);
    m.nearBadge.forEach((channel, i) => expect(Math.abs(channel - m.chip[i]), `label fill ${m.nearBadge} next to the badge against the chip colour ${m.chip}`).toBeLessThanOrEqual(3));
  });

  test("a town's badge is centred on its black name label, top to bottom", async ({ page }) => {
    await openPlacesMap(page);
    const m = await page.evaluate(() => {
      const dpr = window.devicePixelRatio || 1;
      const tier = TOWN_LABEL_TIERS[townLabelTierFor(visibleCanvasRect().width / dpr)];
      // Only right-side labels (badge on the left) drawn with the badge image loaded, the widest of them.
      const sprite = [..._townLabelSprites.entries()].filter(([key, c]) => key.split("|").slice(-2)[0] === "1" && key.split("|")[2] === "right" && c.width > (tier.badge + 60) * dpr).map(([, c]) => c).sort((a, b) => b.width - a.width)[0];
      const { data, width, height } = sprite.getContext("2d").getImageData(0, 0, sprite.width, sprite.height);
      const pad = TOWN_LABEL_PAD * dpr, badgeW = tier.badge * TOWN_BADGE_ASPECT * dpr;
      const extent = (x0, x1) => {
        let top = 1e9, bottom = -1;
        for (let y = 0; y < height; y += 1) for (let x = Math.floor(x0); x < x1; x += 1) if (data[(y * width + x) * 4 + 3] > 200) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
        return { top, bottom, mid: (top + bottom) / 2 };
      };
      // Badge: its opaque rows left of the pill (the pill starts one overlap in from the badge's right edge). Pill: its opaque rows right of the badge.
      const badge = extent(pad, pad + badgeW - tier.overlap * dpr - 1);
      const pill = extent(pad + badgeW + 2 * dpr, pad + badgeW + 6 * dpr);
      return { dpr, badge, pill };
    });
    expect(Math.abs(m.badge.mid - m.pill.mid), `badge spans ${m.badge.top}-${m.badge.bottom}, pill ${m.pill.top}-${m.pill.bottom} at ${m.dpr}x`).toBeLessThanOrEqual(1);
  });

  test("each town's badge keeps its own shape on the map, never stretched", async ({ page }) => {
    await openPlacesMap(page);
    await page.evaluate(() => {
      window.__badgeDraws = {};
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        const slug = /town-([a-z-]+)-badge-\d+\.png$/.exec(image.src || "");
        if (slug && args.length === 4) window.__badgeDraws[slug[1]] = (args[2] / args[3]) / (image.naturalWidth / image.naturalHeight);
        return draw.call(this, image, ...args);
      };
      _townLabelSprites.clear();
      requestDraw();
    });
    await page.waitForFunction(() => Object.keys(window.__badgeDraws).length >= 3);
    const draws = await page.evaluate(() => Object.entries(window.__badgeDraws));
    for (const [slug, stretch] of draws) expect(Math.abs(stretch - 1), `${slug} is drawn ${stretch.toFixed(3)}x its own shape`).toBeLessThan(0.02);
  });

  test("town names keep one size while the map zooms in and out", async ({ page }, testInfo) => {
    const expectedPill = testInfo.project.name === "mobile" ? 24 : 31;
    await openPlacesMap(page);
    const seen = await sampleEvery(page, () => {
      window.__pillHeights = [];
      const plan = townLabelPlan;
      townLabelPlan = function (...args) {
        const result = plan.apply(this, args);
        window.__pillHeights.push(result.tier.pill);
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

  // A point on a drawn label (its pill end, clear of the badge) that lies outside that town's own area, found from the recorded rects and the area test only, so a tap or hover there can only choose the town through label priority.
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
