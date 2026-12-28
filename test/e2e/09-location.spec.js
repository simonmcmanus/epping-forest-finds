// @ts-check
const { test, expect } = require("@playwright/test");
const { installPhoneMotion, setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, settleMapIconsAndDraw, waitForFrames, waitForUiToSettle, waitForStableBoundingBox } = require("./helpers");

// The 3D offer is a phone's: touch screen and a motion sensor once access is granted.
test.beforeEach(async ({ page }) => {
  await installPhoneMotion(page);
});

// A GPS fix inside Epping Forest
const FOREST_LOCATION = { latitude: 51.6650, longitude: 0.0450, accuracy: 10 };
const DEFAULT_WALKING_DISTANCE_MINUTES = 5;

test.describe("Location and GPS — happy path", () => {
  test.describe("geolocation granted", () => {
    test.use({
      // Playwright grants geolocation and sets the mock position for this group
      geolocation: FOREST_LOCATION,
      permissions: ["geolocation"],
    });

    test.beforeEach(async ({ page }, testInfo) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      if (testInfo.title.includes("veteran tree adventure")) {
        await page.addInitScript(() => localStorage.setItem("ff-location-v1", "granted"));
        await page.route("**/api/features**", (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ community: true }),
          })
        );
        await page.route("**/api/community/overlay", (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ generatedAt: 1, entries: {} }),
          })
        );
      } else {
        // The other location snapshots cover the map itself. Keep the first-location adventure
        // out of those captures; its dedicated tests above intentionally exercise the banner.
        await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
      }
      await gotoAndWaitForMap(page);
      if (!testInfo.title.includes("veteran tree adventure")) {
        await page.evaluate(() => {
          const card = document.getElementById("consentBanner");
          if (card) card.hidden = true;
        });
      }
    });

    test("location loading step reaches 'done' after a GPS fix", async ({ page }) => {
      // The location step should transition to done class after a fix arrives
      await expect(page.locator("[data-load-step='location']")).toHaveClass(/done/);
    });

    test("the High Beach stand-in notice is not shown with a real fix", async ({ page }) => {
      await expect(page.locator("#inspectorBody")).not.toContainText("Showing things near High Beach");
    });

    test("distance info appears as an always-visible combined walking figure after a GPS fix", async ({ page }) => {
      // Navigate to a tree via URL hash (tree search toggle is hidden on desktop viewports)
      await page.goto("/nearby#tree=11383");
      await page.waitForFunction(
        () => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; },
        undefined, { timeout: 30_000 }
      );
      await page.evaluate(() => { const g = document.getElementById("locationGate"); if (g && !g.hidden) g.hidden = true; });
      const walkChip = page.locator("#inspectorBody .walk-chip").first();
      await expect(walkChip).toHaveCount(1);
      await expect(walkChip).toContainText(/\b(?:\d+\s*m|\d+(?:\.\d+)?\s*km)\s*·\s*(?:<\s*1\s*min|\d+\s*min|\d+h(?:\s*\d+min)?)/);
      // The figure itself is the one button: it starts the walk there.
      await expect(walkChip).toHaveAccessibleName(/^Start walking there, /);
      await expect(page.locator("#inspectorBody .walk-chip-btn:not(.walk-chip-go)")).toHaveCount(0);
    });

    test("snapshot: map with user location active", async ({ page }) => {
    await page.waitForFunction(() => communityOverlay.generatedAt > 0); // the overlay has landed, so every tree already carries its cue
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("map-with-location.png", { fullPage: false });
    });

    test("snapshot: first-location veteran tree adventure", async ({ page }) => {
      // The generated /nearby shell paints its first-visit consent card before boot. This test
      // represents the next state: location has been shared and the consent card is gone.
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      const row = page.locator("#inspectorBody .nearest-item.is-cue");
      await expect(row).toBeVisible({ timeout: 10_000 });
      await expect(row.locator(".nearest-cue")).toContainText(/A tree worth finding/);
      await expect(row.locator(".nearest-cue-tap")).toHaveText("Tap to find out more");
      await expect(row.locator(".nearest-cue-note")).toHaveText(/^earn \+\d+$/);
      await expect(row.locator(".nearest-cue-note [role=img]")).toHaveAccessibleName(/^\d+ coins?$/);
      await expect(row.locator(".nearest-cue")).not.toContainText(/look for tag/i);
      await expect(page.locator(".nearest-cue")).toHaveCount(1);
      // The mocked overlay has been applied, so the map frame cannot precede any high-value cue.
      await page.waitForFunction(() => communityOverlay.generatedAt > 0);
      await waitForUiToSettle(page);
      // Hold the cue's own timer so it cannot run out under the capture.
      await page.evaluate(() => clearTimeout(nearbyCueTimer));
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("veteran-tree-adventure.png", { fullPage: false });
    });

    test("the veteran tree adventure highlights its tree on the map until the notice closes", async ({ page }) => {
      // The halo only pulses with motion on; the suite default is reduced motion.
      await page.emulateMedia({ reducedMotion: "no-preference" });
      // The notice from the normal load was decided under reduced motion: reload so it opens afresh with motion on.
      // Clear the seen flag before the reloaded page's own scripts run: the page from beforeEach
      // can still open and dismiss its notice (writing the flag) after a plain removeItem here, which
      // left the reload with no adventure to show.
      await page.addInitScript(() => localStorage.removeItem("ff-tree-adventure-seen-v1"));
      await gotoAndWaitForMap(page);
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      const adventure = page.locator("#inspectorBody .nearest-item.is-cue");
      await expect(adventure).toBeVisible({ timeout: 10_000 });
      // The map is visible behind the notice. Find where the named tree sits once, while the notice
      // is open, then sample the overlay canvas at fixed pixels: the tree centre and a point in the
      // pulsing halo just outside the disc.
      const spot = await page.evaluate(() => {
        const toScreen = typeof worldToScreenForOverlay === "function" ? worldToScreenForOverlay : worldToScreen;
        // Pointers merge only where they overlap: zoom in on the named tree, a step at a time as a user would, until it
        // stands as its own pin (the disc then sits on its own point).
        for (let step = 0; step < 30; step++) {
          const holder = mapMarkersToPaint(worldToScreen, false).find((m) => m.items.includes(treeAdventureTargetItem));
          if (holder && holder.items.length === 1) break;
          stopViewportAnimation();
          const rect = bestVisibleCanvasRect();
          const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          state.viewport.scale *= 1.3;
          const now = worldToScreen(treeAdventureTargetItem.point);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
          state.emojiScaleAnimated = zoomEmojiScaleTarget();
          settleClusterJoinAnimations();
          draw();
        }
        const holder = mapMarkersToPaint(toScreen, false).find((m) => m.items.includes(treeAdventureTargetItem));
        const p = holder ? holder.screenPt : toScreen(treeAdventureTargetItem.point);
        const dpr = pixelRatio();
        return { x: Math.round(p.x), y: Math.round(p.y), halo: Math.round(15 * dpr) };
      });
      const sample = (dx = 0) => page.evaluate(({ x, y }) => {
        const d = els.overlayCanvas.getContext("2d").getImageData(x, y, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
      }, { x: spot.x + dx, y: spot.y });
      // Gold: opaque, red and green well above blue (an ordinary tree pin is green and on the main canvas).
      await expect.poll(async () => {
        const c = await sample();
        return c.a > 200 && c.r > c.b + 60 && c.g > c.b + 40;
      }).toBe(true);
      // It pulses: the halo pixel changes while the notice is open...
      const seen = new Set();
      for (let i = 0; i < 12; i += 1) {
        seen.add(JSON.stringify(await sample(spot.halo)));
        await waitForFrames(page, 7);
      }
      expect(seen.size, "the halo should pulse while the notice is open").toBeGreaterThan(1);

      await page.evaluate(() => nearbyCueClear());
      await expect(adventure).toHaveCount(0);
      // ...and the highlight is gone once it has closed.
      await expect.poll(async () => (await sample()).a).toBe(0);
      await expect.poll(async () => (await sample(spot.halo)).a).toBe(0);
    });

    test("the veteran tree adventure highlight stays joined to the pin pointer when its tree is grouped", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript(() => localStorage.removeItem("ff-tree-adventure-seen-v1"));
      await gotoAndWaitForMap(page);
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toBeVisible({ timeout: 10_000 });
      // Name a tree that the map draws inside a group, with the group's pointer tip well away from
      // the tree's own point, as in the report. Marker items are the tree records themselves.
      const spot = await page.evaluate(async () => {
        const dpr = pixelRatio();
        for (let i = 0; i < 6; i += 1) {
          for (const marker of mapMarkersToPaint(worldToScreen, false)) {
            if (marker.items.length < 2) continue;
            // Any member far enough from the group's pointer will do (a big group has many).
            const tree = marker.items.find((item) => item.point && activeIconLookup().tree.has(item)
              && Math.hypot(worldToScreen(item.point).x - marker.screenPt.x, worldToScreen(item.point).y - marker.screenPt.y) >= 30 * dpr);
            if (!tree) continue;
            const raw = worldToScreen(tree.point);
            treeAdventureTargetItem = tree;
            treeAdventureHighlightStart();
            return { x: Math.round(marker.screenPt.x), y: Math.round(marker.screenPt.y), rawX: Math.round(raw.x), rawY: Math.round(raw.y), dpr };
          }
          const c = { x: state.canvasLogicalWidth / 2, y: state.canvasLogicalHeight / 2 };
          const v = state.viewport;
          v.tx = c.x - (c.x - v.tx) * 0.8; v.ty = c.y - (c.y - v.ty) * 0.8; v.scale *= 0.8;
          draw();
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
        return null;
      });
      expect(spot, "no tree was drawn inside a group away from its own point").not.toBeNull();
      const sample = ({ x, y }) => page.evaluate(({ x, y }) => {
        const d = els.overlayCanvas.getContext("2d").getImageData(x, y, 1, 1).data;
        return { r: d[0], g: d[1], b: d[2], a: d[3] };
      }, { x, y });
      const isGold = (c) => c.a > 200 && c.r > c.b + 60 && c.g > c.b + 40;
      // The highlight is centred on the group's pointer tip, not left floating at the tree's own point.
      // Sampled a few px below the tip, away from the pin the overlay paints over the disc.
      await expect.poll(async () => isGold(await sample({ x: spot.x, y: spot.y + Math.round(7 * spot.dpr) }))).toBe(true);
      expect(isGold(await sample({ x: spot.rawX, y: spot.rawY })), "no disc left floating at the tree's own point").toBe(false);
    });

    test.describe("pin over highlight", () => {
      test.use({ deviceScaleFactor: 2 });
      test("the veteran tree adventure highlight sits behind its pin, centred on the pointer tip", async ({ page }, testInfo) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.addInitScript(() => localStorage.removeItem("ff-tree-adventure-seen-v1"));
        await gotoAndWaitForMap(page);
        await page.evaluate(() => { els.consentBanner.hidden = true; });
        await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toBeVisible({ timeout: 10_000 });
        // Name a tree the map draws as a lone pin, well inside the canvas.
        const spot = await page.evaluate(() => {
          const dpr = pixelRatio();
          // Inside the part of the map the sheet leaves open, clear of its edges.
          const findLone = () => {
            const open = bestVisibleCanvasRect();
            return mapMarkersToPaint(worldToScreen, false).find((m) => m.items.length === 1 && m.itemType === "tree"
              && m.items[0].point && m.screenPt.y > open.y + 80 * dpr && m.screenPt.y < open.y + open.height - 40 * dpr
              && m.screenPt.x > open.x + 60 * dpr && m.screenPt.x < open.x + open.width - 60 * dpr);
          };
          // Pointers merge only where they overlap, so the first view may hold no lone pin: zoom in about the
          // centre, step by step as a user pinching would, until one stands alone.
          let marker = findLone();
          for (let step = 0; step < 24 && !marker; step++) {
            stopViewportAnimation();
            const open = bestVisibleCanvasRect();
            const centre = { x: open.x + open.width / 2, y: open.y + open.height / 2 };
            const world = screenToWorld(centre.x, centre.y);
            state.viewport.scale *= 1.3;
            for (let i = 0; i < 2; i++) {
              const now = worldToScreen(world);
              state.viewport.tx += centre.x - now.x;
              state.viewport.ty += centre.y - now.y;
            }
            state.emojiScaleAnimated = zoomEmojiScaleTarget();
            settleClusterJoinAnimations();
            draw();
            marker = findLone();
          }
          if (!marker) return null;
          treeAdventureTargetItem = marker.items[0];
          treeAdventureHighlightStart();
          return { x: Math.round(marker.screenPt.x), y: Math.round(marker.screenPt.y), dpr };
        });
        expect(spot, "no lone tree pin to name").not.toBeNull();
        const sample = (dx, dy) => page.evaluate(({ x, y }) => {
          const d = els.overlayCanvas.getContext("2d").getImageData(x, y, 1, 1).data;
          return { r: d[0], g: d[1], b: d[2], a: d[3] };
        }, { x: spot.x + Math.round(dx * spot.dpr), y: spot.y + Math.round(dy * spot.dpr) });
        const isGold = (c) => c.a > 200 && c.r > c.b + 60 && c.g > c.b + 40;
        // The disc is painted: below the tip, away from the pin, it is gold.
        await expect.poll(async () => isGold(await sample(0, 7))).toBe(true);
        // The pin body, just above the tip and inside the disc, covers it rather than showing gold through.
        expect(isGold(await sample(0, -4)), "the pin body is above the disc").toBe(false);
        expect(isGold(await sample(0, -8)), "the pin body is above the disc").toBe(false);
        await waitForUiToSettle(page);
        const box = { x: Math.max(0, spot.x / spot.dpr - 40), y: Math.max(0, spot.y / spot.dpr - 70), width: 80, height: 110 };
        const crop = testInfo.outputPath("highlight-behind-pin.png");
        await page.screenshot({ path: crop, clip: box });
        await testInfo.attach("highlight-behind-pin", { path: crop, contentType: "image/png" });
      });
    });

    test("the veteran tree adventure highlight stays still with reduced motion", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      // The notice from the normal load may already be open: reload with reduced motion set so it
      // opens afresh under that preference.
      // Clear the seen flag before the reloaded page's own scripts run: the page from beforeEach
      // can still open and dismiss its notice (writing the flag) after a plain removeItem here, which
      // left the reload with no adventure to show.
      await page.addInitScript(() => localStorage.removeItem("ff-tree-adventure-seen-v1"));
      await gotoAndWaitForMap(page);
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toBeVisible({ timeout: 10_000 });
      const spot = await page.evaluate(() => {
        const toScreen = typeof worldToScreenForOverlay === "function" ? worldToScreenForOverlay : worldToScreen;
        // Pointers merge only where they overlap: zoom in on the named tree, a step at a time as a user would, until it
        // stands as its own pin (the disc then sits on its own point).
        for (let step = 0; step < 30; step++) {
          const holder = mapMarkersToPaint(worldToScreen, false).find((m) => m.items.includes(treeAdventureTargetItem));
          if (holder && holder.items.length === 1) break;
          stopViewportAnimation();
          const rect = bestVisibleCanvasRect();
          const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          state.viewport.scale *= 1.3;
          const now = worldToScreen(treeAdventureTargetItem.point);
          state.viewport.tx += centre.x - now.x;
          state.viewport.ty += centre.y - now.y;
          state.emojiScaleAnimated = zoomEmojiScaleTarget();
          settleClusterJoinAnimations();
          draw();
        }
        const p = toScreen(treeAdventureTargetItem.point);
        const dpr = pixelRatio();
        return { x: Math.round(p.x), y: Math.round(p.y), halo: Math.round(15 * dpr) };
      });
      const sample = (dx = 0) => page.evaluate(({ x, y }) => {
        const d = els.overlayCanvas.getContext("2d").getImageData(x, y, 1, 1).data;
        return JSON.stringify([d[0], d[1], d[2], d[3]]);
      }, { x: spot.x + dx, y: spot.y });
      await expect.poll(async () => JSON.parse(await sample())[3]).toBeGreaterThan(200);
      const centre = await sample();
      const halo = await sample(spot.halo);
      expect(JSON.parse(halo)[3], "the halo is painted").toBeGreaterThan(0);
      await waitForFrames(page, 36);
      expect(await sample(), "the highlight stays painted").toBe(centre);
      expect(await sample(spot.halo), "the highlight does not pulse").toBe(halo);
    });

    test("the veteran tree adventure prefers a nearby tree that is not already verified", async ({ page }) => {
      const choice = await page.evaluate(() => {
        const candidates = nearestTreesTo(state.userLocation.latitude, state.userLocation.longitude, 50)
          .filter(({ tree }) => treeAdventureTag(tree));
        const alreadyVerified = candidates[0].tree;
        communityOverlay.entries = { [communityTreeTarget(alreadyVerified)]: { s: "verified", n: 1 } };
        communityOverlay.generatedAt = 1;
        const selected = treeAdventureTarget();
        return {
          alreadyVerified: treeHashKey(alreadyVerified),
          selected: selected && treeHashKey(selected.tree),
        };
      });
      expect(choice.selected).toBeTruthy();
      expect(choice.selected).not.toBe(choice.alreadyVerified);
    });

    test("the veteran tree adventure still suggests a walk when the active radius has no nearest-tree result", async ({ page }) => {
      const debug = await page.evaluate(() => {
        localStorage.removeItem("ff-tree-adventure-seen-v1");
        if (els.consentBanner) els.consentBanner.hidden = true;
        // The invitation is based on the real GPS position, not on whichever walking radius the
        // Nearby screen currently happens to use for its filtered nearest-tree summary.
        state.nearestTree = null;
        adventureMaybeShow();
      });
      await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toContainText("A tree worth finding");
    });

    test("the veteran tree adventure still appears when the first features lookup fails on a poor connection", async ({ page }) => {
      let featureRequests = 0;
      await page.unroute("**/api/features**");
      await page.route("**/api/features**", (route) => {
        featureRequests += 1;
        // The first answers never arrive (a weak signal); a later one does.
        if (featureRequests < 3) return route.fulfill({ status: 503, body: "unavailable" });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) });
      });
      // Start as a first-time visitor: nothing remembered about which features are on, and the
      // notice not yet shown. Registered after the spec's own setup so it runs last.
      await page.addInitScript(() => {
        localStorage.removeItem("ff-features-v1");
        localStorage.removeItem("ff-tree-adventure-seen-v1");
      });
      await page.reload();
      // As in the snapshot case above, location has been shared and the consent card is gone.
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && state.userLocation);
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toContainText("A tree worth finding", { timeout: 20_000 });
    });

    test("the veteran tree adventure shows to everyone but mentions coins only for Community testers", async ({ page }) => {
      // Community is off for this visitor: the cue still appears, without the coins.
      await page.unroute("**/api/features**");
      await page.route("**/api/features**", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) })
      );
      await page.addInitScript(() => {
        localStorage.removeItem("ff-features-v1");
        localStorage.removeItem("ff-tree-adventure-seen-v1");
      });
      await page.reload();
      await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && state.userLocation);
      await page.evaluate(() => { els.consentBanner.hidden = true; });
      const adventure = page.locator("#inspectorBody .nearest-item.is-cue");
      await expect(adventure).toContainText("A tree worth finding", { timeout: 20_000 });
      await expect(adventure).not.toContainText(/\b(points?|coins?)\b/i);
    });

    test("on a train, the You marker keeps moving between GPS fixes rather than holding still and then jumping", async ({ page, context }) => {
      await page.waitForFunction((start) => state.rawUserLocation && state.rawUserLocation.latitude === start, FOREST_LOCATION.latitude);
      // A fix a second, 15m north each, at 15 m/s: the speed the phone's own GPS reports on a moving
      // train. Playwright's setGeolocation has no speed field, so the fixes go through the DevTools protocol.
      const cdp = await context.newCDPSession(page);
      // Sample the marker on every animation frame, in the page, tagged with the fix it last saw.
      await page.evaluate(() => {
        window.__trainFrames = [];
        const sample = () => {
          window.__trainFrames.push({ lat: state.userLocation.latitude, fix: state.rawUserLocation.latitude });
          if (window.__trainFrames.length < 600) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      for (let step = 1; step <= 4; step += 1) {
        const target = FOREST_LOCATION.latitude + step * 0.000135;
        await cdp.send("Emulation.setGeolocationOverride", { ...FOREST_LOCATION, latitude: target, speed: 15 });
        await page.waitForFunction((fix) => state.rawUserLocation.latitude === fix, target);
        await page.evaluate(() => { window.__fixAt = performance.now(); });
        // A GPS receiver delivers about one fix a second: wait for the next one's second to come round.
        if (step < 4) await page.waitForFunction(() => performance.now() >= window.__fixAt + 1000);
      }
      const frames = await page.evaluate(() => window.__trainFrames);
      // Frame pairs with no new fix between them: the marker should still be moving across them.
      const pairs = [];
      for (let i = 1; i < frames.length; i += 1) {
        if (frames[i].fix === frames[i - 1].fix) pairs.push(frames[i].lat !== frames[i - 1].lat);
      }
      const moved = pairs.filter(Boolean).length;
      // Frame rate varies with machine load, so only require enough frames to judge; the ratio is the assertion.
      expect(pairs.length).toBeGreaterThan(10);
      expect(moved / pairs.length).toBeGreaterThan(0.8);
    });

    test("a walker standing still under poor GPS keeps the You marker steady rather than stepping it tens of metres on a fix", async ({ page, context }) => {
      // Shortly after a cold start, fixes are about 25m accurate and each lands tens of metres from
      // where the walker actually stands. A fix is delivered about once a second, each one a different
      // draw of that poor GPS, so they are sent through the DevTools protocol with an accuracy.
      await page.waitForFunction((start) => state.rawUserLocation && state.rawUserLocation.latitude === start, FOREST_LOCATION.latitude);
      const cdp = await context.newCDPSession(page);
      const metresPerDegLon = 111320 * Math.cos((FOREST_LOCATION.latitude * Math.PI) / 180);
      // Offsets from the true spot, in metres north and east, one pair per fix.
      const wander = [[18, -12], [-14, 15], [22, -9], [-19, 17], [9, -20], [-21, 6], [16, -14]];
      // Sample the marker on every animation frame, in the page.
      await page.evaluate(() => {
        window.__wanderFrames = [];
        const sample = () => {
          window.__wanderFrames.push({ lat: state.userLocation.latitude, lon: state.userLocation.longitude, t: performance.now() });
          if (window.__wanderFrames.length < 600) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      for (let i = 0; i < wander.length; i += 1) {
        const [north, east] = wander[i];
        const latitude = FOREST_LOCATION.latitude + north / 111320;
        await cdp.send("Emulation.setGeolocationOverride", { latitude, longitude: FOREST_LOCATION.longitude + east / metresPerDegLon, accuracy: 25 });
        await page.waitForFunction((fix) => state.rawUserLocation.latitude === fix, latitude);
        await page.evaluate(() => { window.__fixAt = performance.now(); });
        if (i < wander.length - 1) await page.waitForFunction(() => performance.now() >= window.__fixAt + 1000);
      }
      const frames = await page.evaluate(() => window.__wanderFrames);
      // Frame rate varies with machine load, so only require enough frames to judge the steps.
      expect(frames.length).toBeGreaterThan(40);
      // A frame gap of STALE_GAP_MS or more is a stalled page, not a moving marker: the glide lands on
      // its target outright after such a gap (advanceLocationGlide's stale-clock rule, 500ms), so one
      // stalled frame can step it by several metres with no fix involved. The landing is visible to
      // the sampler on the pair after the stall (the sampler runs before the glide tick in each frame),
      // so the pair spanning the stall and the pair after it are both not judged. A fix that lands
      // during a stall falls in one of those excluded pairs; the other fixes, which arrive in normal
      // frame gaps, still catch a regression.
      const STALE_GAP_MS = 500;
      const stalledBefore = (k) => frames[k].t - frames[k - 1].t >= STALE_GAP_MS;
      let worstStepMetres = 0;
      let judgedPairs = 0;
      for (let i = 1; i < frames.length; i += 1) {
        if (stalledBefore(i) || (i >= 2 && stalledBefore(i - 1))) continue;
        judgedPairs += 1;
        const stepNorth = (frames[i].lat - frames[i - 1].lat) * 111320;
        const stepEast = (frames[i].lon - frames[i - 1].lon) * metresPerDegLon;
        worstStepMetres = Math.max(worstStepMetres, Math.hypot(stepNorth, stepEast));
      }
      expect(judgedPairs).toBeGreaterThan(40);
      // Before the fix the marker stepped 30m or more in one frame: fixes past a fixed 30m snap landed
      // raw, and the stand-in location the app opens on stayed in the speed history.
      expect(worstStepMetres).toBeLessThan(8);
    });

    test("a visitor inside the forest is not told they are far from it", async ({ page }) => {
      // The distance check runs as the location step completes, which gotoAndWaitForMap waited for.
      await expect(page.locator("#locationInviteBanner")).toBeHidden();
      await expect(page.getByText("too far away to use the app fully")).toHaveCount(0);
    });
  });

  test.describe("the forest boundary fails to download", () => {
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test("a visitor standing in the forest is not told they are far from it", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.route(/\/data\/epping-forest-land\.geojson/, (route) => route.fulfill({ status: 503, body: "" }));
      await gotoAndWaitForMap(page);
      // The failed layer has landed, so the far-away check has run against it.
      await page.waitForFunction(() => state.layers.some((layer) => layer.key === "forest") && hasRealLocation());
      await expect(page.getByText("too far away to use the app fully")).toHaveCount(0);
      await expect(page).toHaveURL(/\/nearby/);
      expect(await page.evaluate(() => [isFarFromForest(), nearbyOrigin() === state.userLocation])).toEqual([false, true]);
    });
  });

  test.describe("beside the cattle in a forest town, beyond the walk from the forest land", () => {
    // Loughton's eastern meadows: about 1,400 m from the forest land, where the longhorns graze.
    test.use({ geolocation: { latitude: 51.639, longitude: 0.074, accuracy: 10 }, permissions: ["geolocation"] });

    test("the visitor is not told they are too far, and gets a route to a cow", async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.route("**/api/cows**", (route) => route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ collars: [{ type: "cattle", position: { type: "Point", coordinates: [0.0772, 51.6397] } }], pastures: [] }),
      }));
      await gotoAndWaitForMap(page);
      await page.waitForFunction(() => loadedTowns() && state.cows.length === 1 && state.layers.some((layer) => layer.key === "forest"));
      await waitForUiToSettle(page);

      await expect(page.locator("#locationInviteBanner")).toBeHidden();
      await expect(page.getByText("too far away to use the app fully")).toHaveCount(0);
      await expect(page).toHaveURL(/\/nearby$/);

      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "cow");
      await page.locator('#mapSearchResults [data-search-type="cow"]').click();
      await expect(page.locator("#inspectorTitle")).toHaveText("Cow");
      await expect.poll(() => page.evaluate(() => selectedRouteMetres(selectedCompassTarget()))).toBeGreaterThan(100);
    });
  });

  test.describe("far from the forest", () => {
    // Trafalgar Square: about 21 km from High Beach, well beyond the forest.
    test.use({ geolocation: { latitude: 51.508, longitude: -0.1281, accuracy: 10 }, permissions: ["geolocation"] });

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
    });

    const notice = (page) => page.locator("#locationInviteBanner");
    // A far visitor lands on the nearest town's screen; these tests are about plain Nearby, so they go back to it first.
    const backToNearby = async (page) => {
      await expect(page).toHaveURL(/\/places\/[a-z-]+\/$/);
      await page.evaluate(() => chooseTown(""));
      await expect(page).toHaveURL(/\/nearby/);
      await waitForUiToSettle(page);
    };

    test("says the visitor is too far away to use the app fully, in a notice rather than a blocking dialog", async ({ page }) => {
      await expect(notice(page)).toBeVisible();
      await expect(notice(page)).toContainText("You're too far away to use the app fully");
      await expect(notice(page)).toContainText("the forest town nearest you");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    test("the notice offers no 'Enable location' button, and OK dismisses it", async ({ page }) => {
      await expect(notice(page)).toBeVisible();
      await expect(notice(page).getByRole("button", { name: "Enable location" })).toBeHidden();
      await notice(page).getByRole("button", { name: "OK" }).click();
      await expect(notice(page)).toBeHidden();
    });

    test("dismissing the notice does not record a declined location choice", async ({ page }) => {
      await notice(page).getByRole("button", { name: "OK" }).click();
      await expect(notice(page)).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem("ff-location-v1"))).not.toBe("declined");
    });

    test("Nearby is centred on High Beach rather than on the visitor, and shows the summary sentence with no radius chip", async ({ page }) => {
      await backToNearby(page);
      const origin = await page.evaluate(() => ({ lat: nearbyOrigin().latitude, lon: nearbyOrigin().longitude, you: state.userLocation.latitude }));
      expect(origin.lat).toBeCloseTo(51.667591, 4);
      expect(origin.lon).toBeCloseTo(0.037454, 4);
      expect(origin.you).toBeCloseTo(51.508, 3);
      await expect(page.locator("#inspectorBody .nearby-radius-row")).toHaveCount(0);
      await expect(page.locator("#inspectorBody .nearby-summary")).toContainText("around High Beach");
    });

    test("while browsing a spot the bar keeps its wording but offers no 'Use my location' button", async ({ page }) => {
      await backToNearby(page);
      await page.evaluate(() => setNearbyAnchor(51.66, 0.02, projectLonLat(0.02, 51.66), "Chingford"));
      await expect(page.locator("#nearbyAnchorBar")).toBeVisible();
      await expect(page.locator("#nearbyAnchorBar .nearby-anchor-bar-text")).toContainText("Chingford");
      await expect(page.locator("#nearbyAnchorBar [data-action='reset-nearby-anchor']")).toBeHidden();
    });

    test("a pin on the map opens from here", async ({ page }) => {
      await backToNearby(page);
      // A tree drawn where a tap reaches it (not under the sheet or the notice), found with the tap
      // handler's own hit test. Nothing tappable on screen would be a broken precondition, so the
      // test fails rather than skipping. The outside-the-ring case is covered in forest-finds.test.js.
      //
      // Pointers merge only where they overlap, so the framed view may hold groups only. Rather than
      // zooming in a step at a time and hit-testing every tree after each step, take the trees nearest
      // the High Beach origin in turn (a bounded few), zoom once to a scale where the tree stands well
      // clear of its nearest neighbour, centre it in the visible map, and hit-test that one point.
      const pin = await page.evaluate(() => {
        const CANDIDATES = 8;
        const CLEAR_CSS_PX = 240;
        const origin = nearbyOrigin();
        const placed = state.trees
          .filter((tree) => Number.isFinite(tree.latitude) && Number.isFinite(tree.longitude))
          .map((tree) => ({ tree, world: projectLonLat(tree.longitude, tree.latitude), d: Math.hypot(tree.latitude - origin.latitude, tree.longitude - origin.longitude) }))
          .sort((a, b) => a.d - b.d);
        const canvas = els.canvas;
        // worldToScreen() is in backing-store pixels; the tap and the viewport are CSS pixels.
        const dpr = pixelRatio();
        for (const candidate of placed.slice(0, CANDIDATES)) {
          let nearestOther = Infinity;
          for (const other of placed) {
            if (other === candidate) continue;
            const gap = Math.hypot(other.world.x - candidate.world.x, other.world.y - candidate.world.y);
            if (gap > 0 && gap < nearestOther) nearestOther = gap;
          }
          // Never past the zoom the app itself allows (its tap-to-expand ceiling, the furthest it zooms in): a
          // tree that needs more than that to stand clear of its neighbour is not one a user could reach.
          const wanted = Math.max(state.viewport.scale, (CLEAR_CSS_PX * dpr) / nearestOther);
          if (wanted > clusterTapScaleCeiling()) continue;
          stopViewportAnimation();
          // Where the map itself is reached (not under the sheet, the notice or the nav), nearest the middle
          // of the visible map. Canvas pixels, as the viewport is.
          const open = bestVisibleCanvasRect();
          const rect = canvas.getBoundingClientRect();
          const middle = { x: open.x + open.width / 2, y: open.y + open.height / 2 };
          const reached = [];
          for (let row = 1; row < 9; row++) {
            for (let col = 1; col < 9; col++) {
              const point = { x: open.x + (open.width * col) / 9, y: open.y + (open.height * row) / 9 };
              const hit = document.elementFromPoint(point.x / dpr + rect.left, point.y / dpr + rect.top);
              if (hit === canvas) reached.push(point);
            }
          }
          if (!reached.length) continue;
          const centre = reached.sort((a, b) => Math.hypot(a.x - middle.x, a.y - middle.y) - Math.hypot(b.x - middle.x, b.y - middle.y))[0];
          state.viewport.scale = wanted;
          for (let i = 0; i < 2; i++) {
            const now = worldToScreen(candidate.world);
            state.viewport.tx += centre.x - now.x;
            state.viewport.ty += centre.y - now.y;
          }
          state.emojiScaleAnimated = zoomEmojiScaleTarget();
          settleClusterJoinAnimations();
          draw();
          const s = worldToScreen(candidate.world);
          const x = s.x / dpr + rect.left;
          const y = s.y / dpr + rect.top;
          if (x < 8 || y < 8 || x > innerWidth - 8 || y > innerHeight - 8) continue;
          const hit = document.elementFromPoint(x, y);
          if (!hit || hit.closest("#inspector, nav, .consent-banner")) continue;
          // Ask the tap handler's own hit test what a tap here would land on: a tree, not a road, a
          // label or a cluster badge drawn over it.
          if (findClusterHit(s)) continue;
          if (findHit(s, screenToWorld(s.x, s.y)).type !== "tree") continue;
          return { x, y };
        }
        return null;
      });
expect(pin, "a tree is drawn where it can be tapped (the trees nearest High Beach, zoomed in on, should be)").not.toBeNull();
      await page.mouse.click(pin.x, pin.y);
      await expect(page.locator("#inspectorBody .detail-top-row, #inspectorBody .tree-detail").first()).toBeVisible();
      await expect(page.locator("#inspectorBody .walk-chip")).toHaveText(/Too far to walk/);
    });

    test("a selected place is shown without directions", async ({ page }) => {
      await page.goto("/nearby#tree=11383");
      await page.waitForFunction(() => { const el = document.getElementById("loadingOverlay"); return !el || el.hidden === true; });
      await expect(page.locator("#inspectorBody .detail-top-row, #inspectorBody .tree-detail").first()).toBeVisible();
      await expect(page.locator("#inspectorBody .walk-chip")).toHaveText(/Too far to walk/);
      await expect(page.locator("#compassArrow, .title-compass-arrow").first()).toBeHidden();
    });

    test("with a far place selected, a steady compass heading does not turn the map and the place stays centred", async ({ page }) => {
      await page.goto("/nearby#tree=11383");
      await page.waitForFunction(() => state.selected && state.selected.type === "tree");
      // Steady readings, as a phone reports them while held still. Chrome reports the heading as
      // 360 minus alpha, so alpha 300 faces 60 degrees.
      await page.evaluate(async () => {
        for (let i = 0; i < 40; i += 1) {
          window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 300, beta: 0, gamma: 0, absolute: true }));
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      });
      // The heading really arrived, so the checks below prove it was ignored rather than never sent.
      await expect.poll(() => page.evaluate(() => Math.round(state.compassHeading))).toBe(60);
      expect(await page.evaluate(() => headingUpActive())).toBe(false);
      expect(await page.evaluate(() => Math.round(currentNavigationMapRotationDegrees()))).toBe(0);
      // Focus on the place only: it is the one point framed, so High Beach is not pulled into view.
      expect(await page.evaluate(() => selectedNavigationTargetPoints().length)).toBe(1);
      const offset = await page.evaluate(() => {
        const p = state.selected && selectedCompassTarget().point;
        const s = worldToScreen(p);
        const r = bestVisibleCanvasRect();
        return Math.hypot(s.x - (r.x + r.width / 2), s.y - (r.y + r.height / 2)) / Math.min(r.width, r.height);
      });
      expect(offset, "the selected place sits near the centre of the visible map").toBeLessThan(0.2);
    });

    test("picking a far place from a compass-turned Nearby map eases the map back to north and centres on the place without a jump", async ({ page }) => {
      await backToNearby(page);
      // The ease is what is under test, so motion is on (the suite defaults to reduced motion).
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(async () => {
        for (let i = 0; i < 40; i += 1) {
          window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 300, beta: 0, gamma: 0, absolute: true }));
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
      });
      // Nearby with nothing selected still turns with the compass, even far away: the map is at 60 degrees.
      await expect.poll(() => page.evaluate(() => Math.round(state.renderedNavigationHeading))).toBe(60);
      await waitForUiToSettle(page);

      // Every animation frame from the pick until the camera and the turn have both landed.
      const frames = await page.evaluate(async () => {
        const out = [{ heading: state.renderedNavigationHeading, offset: null }];
        focusOverviewItem("tree", "11383");
        let calm = 0;
        await new Promise((resolve) => {
          const tick = () => {
            const p = selectedCompassTarget() && selectedCompassTarget().point;
            const r = bestVisibleCanvasRect();
            const s = p ? worldToScreen(p) : null;
            out.push({
              heading: Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading : 0,
              offset: s ? Math.hypot(s.x - (r.x + r.width / 2), s.y - (r.y + r.height / 2)) / Math.min(r.width, r.height) : null,
            });
            const moving = state.viewportAnimationTo != null || state.selectionTransition.viewportPending || state.headingUpEntryAnim != null;
            calm = moving ? 0 : calm + 1;
            if (calm >= 5 || out.length > 600) resolve();
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        return out;
      });
      const headings = frames.map((f) => f.heading);
      const steps = headings.slice(1).map((h, i) => Math.abs(h - headings[i]));
      expect(headings[0], "the map was turned with the compass before the pick").toBeGreaterThan(30);
      expect(headings[headings.length - 1], "the map ends north-up").toBeLessThan(1);
      expect(Math.max(...steps), "no single frame turns the map most of the way").toBeLessThan(30);
      expect(headings.filter((h) => h > 1 && h < headings[0] - 1).length, "intermediate headings were drawn, so it eased rather than snapped").toBeGreaterThan(2);
      expect(frames[frames.length - 1].offset, "the picked place ends centred in the visible map").toBeLessThan(0.2);
    });

    test("a place page says too far to walk and shows no compass arrow", async ({ page }) => {
      const key = await page.evaluate(() => placeHashKey(state.landmarks.find((p) => p.latitude != null && p.name)));
      const name = await page.evaluate(() => state.landmarks.find((p) => p.latitude != null && p.name).name);
      await page.goto(`/nearby#place=${key}`);
      await expect(page.locator("#inspectorBody")).toContainText(name);
      await expect(page.locator("#inspectorBody .walk-chip")).toHaveText(/Too far to walk/);
      await expect(page.locator("#inspectorBody .walk-chip-pending")).toHaveCount(0);
      await expect(page.locator("#compassArrow")).toBeHidden();
    });

    test("takes the visitor to the nearest town's screen so they can look around, the notice still showing", async ({ page }) => {
      await expect(notice(page)).toBeVisible();
      await expect(page).toHaveURL(/\/places\/[a-z-]+\/$/);
      await expect(page.locator("#inspectorBody .town-tabs")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    test("snapshot: far from the forest notice", async ({ page }) => {
      await expect(notice(page)).toContainText("the forest town nearest you");
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("distance-warning.png", { fullPage: false });
    });
  });

  test.describe("far from the forest, while the map is still loading", () => {
    test.use({ geolocation: { latitude: 51.508, longitude: -0.1281, accuracy: 10 }, permissions: ["geolocation"] });

    // Downloaded trees are only drawn once the named-tree stories have answered too. A fix in that gap
    // used to find an empty ring and widen it to the nearest cow, for good (#722).
    test("a location fix that lands before the downloaded trees are drawn does not widen the walking radius", async ({ page, context }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      // Held in the page, so the app's own request timeouts cannot end the wait.
      await page.addInitScript(() => {
        const realFetch = window.fetch.bind(window);
        const held = [];
        window.__releaseHeld = () => held.splice(0).forEach((release) => release());
        window.fetch = (input, options) => {
          const url = String(input && input.url ? input.url : input);
          if (!/data\/(named-trees|boot-places|towns)\.json/.test(url)) return realFetch(input, options);
          return new Promise((resolve) => held.push(() => resolve(realFetch(url))));
        };
      });
      await page.goto("/nearby");
      await page.waitForFunction(() => state.dataLoaded && loadStepStatus.get("trees") === "done"
        && state.cows.length > 0 && state.farFromForest);
      expect(await page.evaluate(() => state.trees.length), "the trees are downloaded but not yet drawn").toBe(0);
      await context.setGeolocation({ latitude: 51.509, longitude: -0.1281, accuracy: 10 });
      await page.waitForFunction(() => state.rawUserLocation.latitude === 51.509);
      await page.evaluate(() => window.__releaseHeld());
      await page.waitForFunction(() => state.trees.length > 0 && state.landmarks.length > 0);
      expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(5);
    });
  });

  test.describe("directions follow the map, not the distance to the forest", () => {
    // About 2.7 km west of the forest edge (far past the 1,250 m far-from-the-forest line) yet inside the map's
    // bounds, which reach several km beyond the forest: the visitor is on the map, so a picked place is guided to.
    test.describe("a fix on the map but more than 1,250 m from the forest", () => {
      test.use({ geolocation: { latitude: 51.65, longitude: -0.05, accuracy: 10 }, permissions: ["geolocation"] });

      test("picking a place plots the route with a walk chip and a compass arrow", async ({ page }) => {
        await skipOnboarding(page);
        await mockCowApi(page);
        await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
        await gotoAndWaitForMap(page);
        expect(await page.evaluate(() => ({ onMap: state.userInMapArea, far: state.farFromForest })), "on the map, yet past the far line").toEqual({ onMap: true, far: true });
        await page.evaluate(() => focusOverviewItem("tree", "11383"));
        await expect(page.locator("#inspectorBody .walk-chip")).toBeVisible();
        await expect.poll(() => page.evaluate(() => Boolean(state.routingGraphReady))).toBe(true);
        expect(await page.evaluate(() => selectedRouteMetres(selectedCompassTarget())), "a route is drawn to the place").toBeGreaterThan(1000);
        await expect(page.locator("#compassArrow, .title-compass-arrow").first()).toBeVisible();
      });
    });

    // The map's bounds reach several km past the forest, so no real position lies within 1,250 m of the forest and off
    // the map. The edge is moved in to stand one there: the fix keeps its place, the map gets smaller around it.
    test.describe("a fix off the map but within 1,250 m of the forest", () => {
      test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

      test("picking a place only focuses it: no route, no compass arrow, no walk chip", async ({ page, context }) => {
        await skipOnboarding(page);
        await mockCowApi(page);
        await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
        await gotoAndWaitForMap(page);
        expect(await page.evaluate(() => canGuideToPlaces()), "on the map to begin with").toBe(true);
        // The map now ends well west of the visitor's fix, which stays where it is inside the forest.
        await page.evaluate(() => {
          const here = state.userLocation.point;
          state.bounds = { minX: here.x - 0.2, maxX: here.x - 0.1, minY: here.y - 0.05, maxY: here.y + 0.05 };
        });
        // The next fix (a few metres on) is judged against the new map edge.
        await context.setGeolocation({ ...FOREST_LOCATION, latitude: FOREST_LOCATION.latitude + 0.0001 });
        await expect.poll(() => page.evaluate(() => state.userInMapArea)).toBe(false);
        expect(await page.evaluate(() => ({ onMap: state.userInMapArea, far: state.farFromForest }))).toEqual({ onMap: false, far: false });
        await page.evaluate(() => focusOverviewItem("tree", "11383"));
        await expect(page.locator("#inspectorBody .detail-top-row, #inspectorBody .tree-detail").first()).toBeVisible();
        await expect(page.locator("#inspectorBody .walk-chip")).toHaveText(/Too far to walk/);
        await expect(page.locator("#compassArrow, .title-compass-arrow").first()).toBeHidden();
        expect(await page.evaluate(() => selectedRouteMetres(selectedCompassTarget())), "no route is drawn").toBeNull();
        expect(await page.evaluate(() => selectedNavigationTargetPoints().length), "the place alone is framed").toBe(1);
      });
    });
  });

  test.describe("a fix crossing the far-from-the-forest line with a place selected", () => {
    const TRAFALGAR = { latitude: 51.508, longitude: -0.1281, accuracy: 10 };
    test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
      await gotoAndWaitForMap(page);
      // The flip is the subject, so motion is on (the suite defaults to reduced motion).
      await page.emulateMedia({ reducedMotion: "no-preference" });
    });

    // Counts every camera move the app asks for, including one the camera then drops as already under way: each is a
    // competing framing, and two of them are two recentres fighting over the camera.
    const installCameraMoveCounter = () => {
      window.__cameraMoves = 0;
      const original = window.moveCamera;
      window.moveCamera = function countedMoveCamera(...args) {
        window.__cameraMoves += 1;
        return original.apply(this, args);
      };
    };

    // Both a flat map and a tilted one (device beta), turned with the compass at 60 degrees.
    for (const [label, beta] of [["flat", 0], ["tilted", 55]]) {
      test(`walking out of range with a place selected on a ${label} compass-turned map re-centres on the place without a jump`, async ({ page, context }) => {
        await page.evaluate(async (b) => {
          for (let i = 0; i < 40; i += 1) {
            window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 300, beta: b, gamma: 0, absolute: true }));
            await new Promise((resolve) => setTimeout(resolve, 30));
          }
        }, beta);
        await expect.poll(() => page.evaluate(() => Math.round(state.compassHeading))).toBe(60);
        // The app builds the routing graph in ~60 batches with a zero-delay timer between them. On a loaded runner each of
        // those timers waits behind a full 3D frame, so the build can take longer than any fixed wait. The same build run in
        // one go ends in the same graph: this test is about the camera, not about how the build is paced.
        await page.evaluate(() => { window.buildRoutingGraphAsync = async (...args) => buildRoutingGraph(...args.slice(0, 4)); });
        await page.evaluate(() => focusOverviewItem("tree", "11383"));
        await expect.poll(() => page.evaluate(() => headingUpActive())).toBe(true);
        // The route's own refit lands when the routing graph is ready: let it, so it is not counted as part of the flip.
        await expect.poll(() => page.evaluate(() => Boolean(state.routingGraphReady))).toBe(true);
        await waitForUiToSettle(page);
        expect(await page.evaluate(() => state.farFromForest)).toBe(false);
        if (beta) expect(await page.evaluate(() => tiltRotateXDeg()), "the map is tilted").toBeGreaterThan(5);

        // The page's clock is handed over and stepped one 60 Hz frame at a time, so a loaded runner cannot stretch or skip
        // frames: what is counted below is the app's own motion, not how fast this machine drew it.
        await page.clock.install();
        await page.clock.pauseAt(new Date(Date.now() + 1000));
        // Record every animation frame from before the fix moves until the camera and the turn have landed. Each
        // sample is taken after the frame's own draw (a task queued from the rAF callback), so it is what was on screen.
        await page.evaluate(() => {
          const frames = [];
          window.__flipFrames = frames;
          window.__flipStop = false;
          // Travel is measured on the screen with one ruler for every frame: the far-from-the-forest card takes part of
          // the visible map as it comes up, which must not read as the place moving.
          const first = bestVisibleCanvasRect();
          const ruler = Math.min(first.width, first.height);
          const sample = () => {
            const target = selectedCompassTarget();
            const r = bestVisibleCanvasRect();
            const s = target ? worldToScreen(target.point) : null;
            const size = Math.min(r.width, r.height);
            frames.push({
              at: performance.now(),
              far: state.farFromForest,
              x: s ? s.x / ruler : null,
              y: s ? s.y / ruler : null,
              offset: s ? Math.hypot(s.x - (r.x + r.width / 2), s.y - (r.y + r.height / 2)) / size : null,
              flatOffset: target ? Math.hypot(worldToScreenFlat(target.point).x - (r.x + r.width / 2), worldToScreenFlat(target.point).y - (r.y + r.height / 2)) / size : null,
              heading: Number.isFinite(state.renderedNavigationHeading) ? state.renderedNavigationHeading : 0,
            });
            if (!window.__flipStop) requestAnimationFrame(() => setTimeout(sample, 0));
          };
          sample();
        });
        await page.evaluate(installCameraMoveCounter);
        await context.setGeolocation(TRAFALGAR);
        // Step frames until the flip has happened (the fix reaches the page in real time), then a second of them more.
        let framesStepped = 0;
        let flipped = false;
        for (let framesAfterFlip = 0; framesAfterFlip < 60; framesStepped += 1) {
          expect(framesStepped, "the flip arrived").toBeLessThan(2000);
          await page.clock.runFor(16);
          flipped = flipped || await page.evaluate(() => state.farFromForest);
          if (flipped) framesAfterFlip += 1;
        }
        const frames = await page.evaluate(() => { window.__flipStop = true; return window.__flipFrames; });
        expect(await page.evaluate(() => window.__cameraMoves), "the flip recentres with one camera move, not one per code path").toBe(1);

        expect(frames.findIndex((f) => f.far), "frames were sampled before the flip").toBeGreaterThan(0);
        // Counted in frames of the stepped clock, never in seconds. A real ease peaks near 0.2 viewport sizes in one frame
        // and spreads the place's travel over dozens of them; a snap carries it all (several viewport sizes) in one.
        const placed = frames.filter((f) => f.x != null);
        const steps = placed.slice(1).map((f, i) => Math.hypot(f.x - placed[i].x, f.y - placed[i].y)).filter((step) => step > 0.002);
        expect(steps.length, "the move was drawn over many frames, not snapped").toBeGreaterThanOrEqual(10);
        expect(Math.max(...steps), "the place never jumps across the map in one frame (viewport sizes)").toBeLessThan(0.5);
        const turns = frames.slice(1).map((f, i) => Math.abs(f.heading - frames[i].heading));
        expect(Math.max(...turns), "the map does not turn all the way in one frame (degrees)").toBeLessThan(55);
        expect(frames.filter((f) => f.heading > 1 && f.heading < 59).length, "the turn was drawn in between, not snapped").toBeGreaterThanOrEqual(2);
        expect(frames[frames.length - 1].heading, "the map ends north-up").toBeLessThan(1);
        // The map's centring, before the tilt's perspective is applied (a far pick on a tilted map is centred on the
        // flat map only: the tilted projection of the centred place is a separate, pre-existing gap).
        expect(frames[frames.length - 1].flatOffset, "the place ends centred in the visible map").toBeLessThan(0.2);
      });
    }
  });

  test.describe("the first real fix with a place selected", () => {
    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
      await gotoAndWaitForMap(page);
      await page.emulateMedia({ reducedMotion: "no-preference" });
    });

    test("frames the visitor and the place with one camera move, not a recentre and a second fit", async ({ page }) => {
      expect(await page.evaluate(() => hasRealLocation()), "no real fix yet").toBe(false);
      await page.evaluate(() => focusOverviewItem("tree", "11383"));
      await waitForUiToSettle(page);
      // The walking network is built at idle. A fix that beats it is fitted to the straight line, and the route's
      // own arrival then refits it: a move for the route, not the fix, so it is let land before counting.
      await expect.poll(() => page.evaluate(() => {
        ensureRoutingGraph();
        return state.routingGraphReady;
      }), { timeout: 30000 }).toBe(true);
      await waitForUiToSettle(page);
      await page.evaluate(() => {
        window.__cameraMoves = 0;
        const original = window.moveCamera;
        window.moveCamera = function countedMoveCamera(...args) {
          window.__cameraMoves += 1;
          return original.apply(this, args);
        };
        navigator.geolocation.getCurrentPosition = (success) => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 },
          timestamp: Date.now(),
        });
        locateUser({ initial: false, preserveSelection: true });
      });
      await expect.poll(() => page.evaluate(() => canGuideToPlaces())).toBe(true);
      await waitForUiToSettle(page);
      await waitForFrames(page, 5);
      expect(await page.evaluate(() => state.selected?.type), "the place stays selected").toBe("tree");
      expect(await page.evaluate(() => window.__cameraMoves), "one camera move for the first fix").toBe(1);
    });
  });

  test.describe("geolocation denied", () => {
    // No geolocation permission granted, so denyGeolocationUnlessGranted (see
    // helpers.js) answers the request with PERMISSION_DENIED straight away.

    test.beforeEach(async ({ page }) => {
      // Chromium exposes requestPermission itself; these flows are about location alone, so run them as a
      // browser that has no motion ask (the 3D offer would otherwise follow the invite's "Not now").
      await page.addInitScript(() => {
        if (window.DeviceOrientationEvent) delete window.DeviceOrientationEvent.requestPermission;
      });
      await skipOnboarding(page);
      await mockCowApi(page);
    });

    // An app screen with no static Nearby list under it: on bare /nearby once the build has run
    // (as on CI), the same first ask is #consentBanner's location stage instead (39-permission-asks).
    const SCREEN = "/nearby/search";

    test("the first location ask is the non-blocking card, not a blocking gate", async ({ page }) => {
      await gotoAndWaitForMap(page, SCREEN);
      // A returning visit with no real fix falls back to DEFAULT_LOCATION (see "No real
      // location fix" in spec.md), so what invites a real fix here is the same non-blocking,
      // dismissible banner showCombinedConsentBanner() uses for its own ask — never the opaque,
      // full-screen #locationGate modal the hard-stop prompts elsewhere on this page use. The map
      // and list behind it are already usable, so there is nothing to block.
      await expect(page.locator("#consentBanner")).toBeVisible();
      await expect(page.locator("#locationGate")).toBeHidden();
      await expect(page.locator("#consentBannerAccept")).toBeEnabled();
    });

    test("the invite is not a modal — it has no dialog role and does not trap focus", async ({ page }) => {
      await gotoAndWaitForMap(page, SCREEN);
      const banner = page.locator("#locationInviteBanner");
      await expect(banner).not.toHaveAttribute("role", "dialog");
      await expect(banner).not.toHaveAttribute("aria-modal", "true");
      // Focus is never forced onto it — the reader can keep using the map/list behind it.
      const focusedId = await page.evaluate(() => document.activeElement?.id || null);
      expect(focusedId).not.toBe("locationInviteButton");
    });

    test("the invite is dismissible, and the map behind it is already usable centred on High Beach", async ({ page }) => {
      await gotoAndWaitForMap(page, SCREEN);
      const banner = page.locator("#consentBanner");
      const dismiss = page.locator("#consentBannerDecline");
      await expect(dismiss).toHaveText("Not now");

      await dismiss.click();
      await expect(banner).toContainText("We'll set your location as High Beach");
      await dismiss.click();
      await expect(banner).toBeHidden();

      // Dismissing the invite never granted location — DEFAULT_LOCATION's stand-in is still
      // what the map and Nearby list are centred on, not a real fix.
      const isDefault = await page.evaluate(() => Boolean(state.userLocation && state.userLocation.isDefault));
      expect(isDefault).toBe(true);
      await page.locator("#nearbyToggle").click();
      await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
    });

    test("tapping the card's own button requests a real fix", async ({ page }) => {
      await gotoAndWaitForMap(page, SCREEN);
      await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = (success) => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 },
          timestamp: Date.now(),
        });
      });
      await page.locator("#consentBannerAccept").click();
      await expect.poll(() => page.evaluate(() => Boolean(state.userLocation && !state.userLocation.isDefault))).toBe(true);
      await expect(page.locator("#consentBanner")).toBeHidden();
    });
  });

  test.describe("no real fix falls back to DEFAULT_LOCATION (High Beach)", () => {
    // Same denied-geolocation setup as "geolocation denied" above, but these tests are about
    // what the fallback itself looks like rather than the gate's own dialog mechanics.
    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await gotoAndWaitForMap(page);
    });

    test("the map opens on DEFAULT_LOCATION with the Nearby list already populated, not the bare whole-forest outline", async ({ page }) => {
      const result = await page.evaluate(() => ({
        latitude: state.userLocation?.latitude,
        longitude: state.userLocation?.longitude,
        isDefault: state.userLocation?.isDefault,
        defaultLatitude: DEFAULT_LOCATION.latitude,
        defaultLongitude: DEFAULT_LOCATION.longitude,
      }));
      expect(result.isDefault).toBe(true);
      expect(result.latitude).toBeCloseTo(result.defaultLatitude, 5);
      expect(result.longitude).toBeCloseTo(result.defaultLongitude, 5);
      await expect(page.locator("#inspectorBody .empty")).not.toBeVisible();
      await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
    });

    test("while the High Beach stand-in is active the list shows the summary sentence and no radius chip", async ({ page }) => {
      await expect(page.locator("#inspectorBody .nearby-radius-row")).toHaveCount(0);
      await expect(page.locator("#inspectorBody .nearby-summary")).toContainText("around High Beach");
    });

    test("the walking radius keeps the ordinary 5-minute default while the anchor is temporary", async ({ page }) => {
      const minutes = await page.evaluate(() => state.walkingDistanceMinutes);
      expect(minutes).toBe(DEFAULT_WALKING_DISTANCE_MINUTES);
    });

    test("the High Beach to real-location handoff flies out and settles instead of jolting", async ({ page }) => {
      const result = await page.evaluate(async () => {
        stopViewportAnimation();
        const start = { ...state.viewport };
        applyLocationFix({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 },
        });
        ensureOverviewTargetsVisible({ animate: true, cinematic: true, force: true, durationMs: 900 });

        const scales = [];
        await new Promise((resolve) => {
          const sample = () => {
            scales.push(state.viewport.scale);
            if (state.viewportAnimationFrame == null) resolve();
            else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
        const cinematicEnd = { ...state.viewport };
        stopViewportAnimation();
        ensureOverviewTargetsVisible({ animate: false, force: true });
        const settled = { ...state.viewport };
        return {
          startScale: start.scale,
          endScale: cinematicEnd.scale,
          minimumScale: Math.min(...scales),
          settled,
          cinematicEnd,
        };
      });

      expect(result.minimumScale).toBeLessThan(Math.min(result.startScale, result.endScale) * 0.98);
      expect(result.cinematicEnd.scale).toBeCloseTo(result.settled.scale, 5);
      expect(result.cinematicEnd.tx).toBeCloseTo(result.settled.tx, 2);
      expect(result.cinematicEnd.ty).toBeCloseTo(result.settled.ty, 2);
    });

    test("there is no duplicate location button, and the \"You\" dot is never drawn for the stand-in", async ({ page }) => {
      await expect(page.locator("#locateButton")).toHaveCount(0);
      const drewYouDot = await page.evaluate(() => {
        let arcCount = 0;
        const ctx = {
          save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          arc() { arcCount += 1; }, fill() {}, stroke() {}, fillText() {},
          createRadialGradient() { return { addColorStop() {} }; },
        };
        drawUser(ctx, (p) => p, false);
        return arcCount > 0;
      });
      expect(drewYouDot).toBe(false);
    });

    test("a no-location location page keeps the map visible without opening the compass gate", async ({ page }) => {
      // startCompassNavigation() (js/app.js) bails out before showing #locationGate's blocking
      // compass-permission prompt while hasRealLocation() is false -- a default-location stand-in
      // is not a real fix to navigate from. The map and Nearby list behind it stay usable either way.
      await page.goto("/nearby#tree=11383");
      await page.waitForFunction(() => document.getElementById("loadingOverlay")?.hidden === true, undefined, { timeout: 30_000 });

      await expect(page.locator("#locationGate")).toBeHidden();
      await expect(page.locator("#mapCanvas")).toBeVisible();
    });

    test("sharing location from a find keeps that find open", async ({ page }) => {
      await page.evaluate(() => {
        navigateInApp("/nearby#tree=r17338");
        els.consentBanner.hidden = true;
        showLocationInviteBanner("Share your location", { canRequest: true });
        navigator.geolocation.getCurrentPosition = (success) => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 },
          timestamp: Date.now(),
        });
      });

      await expect(page.locator("#inspectorBody")).toContainText("English Oak");
      await page.locator("#locationInviteButton").click();
      await expect.poll(() => page.evaluate(() => ({
        route: window.location.hash,
        selected: state.selected?.type,
        isReal: hasRealLocation(),
      }))).toEqual({ route: "#tree=r17338", selected: "tree", isReal: true });
      await expect(page.locator("#inspectorBody")).toContainText("English Oak");
    });

    test("a landing-page arrival (/nearby/<slug>, simulated here via ?show=) with no real fix is centred on High Beach too, sorted by distance rather than an unsorted full category list", async ({ page }) => {
      // scripts/generate-find-pages.js's static /nearby/<slug>/ pages aren't built for this test
      // server (they're a production/Netlify-build concern, gitignored locally) -- a ?show= link
      // on the plain Nearby path is the same landing-page-arrival code path (isLandingPageArrival(),
      // js/app.js) and, unlike /nearby/filter?show=, lands on the Nearby screen itself.
      await page.goto("/nearby?show=pubs");
      await page.waitForFunction(
        () => document.getElementById("loadingOverlay")?.hidden === true,
        undefined, { timeout: 30_000 }
      );
      const isDefault = await page.evaluate(() => state.userLocation?.isDefault);
      expect(isDefault).toBe(true);
      const firstItem = page.locator("#inspectorBody .nearest-list li").first();
      await expect(firstItem).toBeVisible();
      // Passive walking metadata only renders when the list has a real origin to measure from -- the
      // old "list the whole category" fallback for landing pages rendered no distance at all.
      await expect(firstItem.locator(".nearest-walk")).toBeVisible();
    });
  });

  test.describe("the location request never answers", () => {
    // The hard case, and the real-world one: a permission prompt sitting
    // unanswered on the screen. The Geolocation API's own `timeout` option does
    // not start counting until the permission decision is made, so the request
    // calls back neither way — not success, not error, not ever. Boot waits for
    // that request before revealing the map, so it needs a bound of its own or
    // the map never appears at all.
    //
    // These two wait out that whole bound on top of the normal data load, so
    // they get more room than the 60s every other test runs under.
    test.describe.configure({ timeout: 90_000 });

    test.beforeEach(async ({ page }) => {
      await skipOnboarding(page);
      await mockCowApi(page);
      await page.addInitScript(() => {
        // Someone who turned location on before: the one case in which boot asks by itself, and
        // so the one in which a request that never answers can hold boot up (bootMayRequestLocation).
        localStorage.setItem("ff-location-v1", "granted");
        // Registered before the helper's stub, so this one wins.
        window.__forestFindsGeolocationStubbed = true;
        navigator.geolocation.getCurrentPosition = () => {};
      });
    });

    test("the map still opens when the location request never calls back", async ({ page }) => {
      // Deliberately sits through the whole BOOT_LOCATION_TIMEOUT_MS bound on top
      // of the normal data load, so it needs more room than the default wait.
      await gotoAndWaitForMap(page, "/nearby/search", { timeout: 45_000 });
      await expect(page.locator("#mapCanvas")).toBeVisible();
    });

    test("and the invite banner offers a retry rather than leaving the reader stuck", async ({ page }) => {
      await gotoAndWaitForMap(page, "/nearby/search", { timeout: 45_000 });
      await expect(page.locator("#locationInviteBanner")).toBeVisible();
      await expect(page.locator("#locationInviteButton")).toBeEnabled();
    });
  });
});

// A position the browser still holds from before this page opened: 20 seconds old, about 80 m north of
// where the device really is. Boot's request accepts a cached position (maximumAge), so a browser that
// has one hands it back, as Chromium's position cache does.
const CACHED_FIX = { latitude: FOREST_LOCATION.latitude + 0.00072, longitude: FOREST_LOCATION.longitude, accuracy: 10, ageMs: 20_000 };

// Stubs only the navigator boundary, in two parts. A one-shot request that accepts a cached position gets
// the cached one; one that refuses it (maximumAge 0) gets the live position from Playwright's mock. The
// live watch's callbacks are held back until the test releases them, so the cached point is on the marker
// for a sustained period before the first live fix can move the marker. Without the hold, that fix could
// arrive before any animation frame had shown the cached point, and the test would pass on the bug.
function stubLocationAtBrowserBoundary(cachedFix) {
  const geolocation = navigator.geolocation;
  const liveGetCurrentPosition = geolocation.getCurrentPosition.bind(geolocation);
  geolocation.getCurrentPosition = (onSuccess, onError, options = {}) => {
    if (!(options.maximumAge > 0)) return liveGetCurrentPosition(onSuccess, onError, options);
    setTimeout(() => onSuccess({
      coords: { latitude: cachedFix.latitude, longitude: cachedFix.longitude, accuracy: cachedFix.accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
      timestamp: Date.now() - cachedFix.ageMs,
    }), 50);
  };

  const liveWatchPosition = geolocation.watchPosition.bind(geolocation);
  const heldFixes = [];
  let holding = true;
  window.__releaseLiveFixes = () => {
    holding = false;
    window.__liveFixesReleased = true;
    for (const { onSuccess, position } of heldFixes.splice(0)) onSuccess(position);
  };
  geolocation.watchPosition = (onSuccess, onError, options) => liveWatchPosition((position) => {
    if (holding) heldFixes.push({ onSuccess, position });
    else onSuccess(position);
  }, onError, options);
}

// Records every position the You marker stands at once a real fix has been applied, one entry per change.
// Once the marker has stood on one position for a second, it releases the held live fixes.
function recordYouMarkerPositions() {
  window.__youMarkerPositions = [];
  let standingSince = null;
  const sample = () => {
    const location = typeof state !== "undefined" ? state.userLocation : null;
    // The High Beach stand-in is marked isDefault; it is not where the device is.
    if (location && !location.isDefault) {
      const last = window.__youMarkerPositions.at(-1);
      if (!last || last.latitude !== location.latitude || last.longitude !== location.longitude) {
        window.__youMarkerPositions.push({ latitude: location.latitude, longitude: location.longitude });
        standingSince = performance.now();
      }
      if (!window.__liveFixesReleased && window.__releaseLiveFixes && performance.now() - standingSince >= 1000) {
        window.__releaseLiveFixes();
      }
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

function metresApart(a, b) {
  const dLat = (a.latitude - b.latitude) * 111_320;
  const dLon = (a.longitude - b.longitude) * 111_320 * Math.cos((b.latitude * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

test.describe("the first fix on launch", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("a position the browser cached before the page opened never becomes the You marker's position", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(stubLocationAtBrowserBoundary, CACHED_FIX);
    await page.addInitScript(recordYouMarkerPositions);
    await page.goto("/nearby");
    // Wait on state, not a delay: the held live fix has been released, it has landed, and the camera has
    // finished its arrival.
    await page.waitForFunction(
      (latitude) => typeof state !== "undefined" && window.__liveFixesReleased === true && state.dataLoaded === true && state.rawUserLocation?.latitude === latitude && state.viewportAnimationFrame == null,
      FOREST_LOCATION.latitude,
    );
    const positions = await page.evaluate(() => window.__youMarkerPositions);
    expect(positions.length, "the You marker was placed at least once").toBeGreaterThan(0);
    const farthestMetres = Math.max(...positions.map((position) => metresApart(position, FOREST_LOCATION)));
    expect(farthestMetres, "farthest the You marker stood from the live fix, in metres").toBeLessThan(5);
    // And the marker ends on the live fix, so holding it back changed nothing once it arrived.
    expect(metresApart(positions.at(-1), FOREST_LOCATION), "where the You marker settled, in metres from the live fix").toBeLessThan(5);
  });
});

test.describe("a slow first fix on launch", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("location is picked up by itself when the first request fails but a live fix arrives later", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "granted");
      window.__forestFindsGeolocationStubbed = true;
      // The one-shot request gives up (a cold canopy fix times out) ...
      navigator.geolocation.getCurrentPosition = (success, error) => {
        setTimeout(() => error({ code: 3, TIMEOUT: 3, message: "Timeout expired" }), 50);
      };
      // ... but the live watch gets a fix a moment later.
      navigator.geolocation.watchPosition = (success) => {
        setTimeout(() => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
          timestamp: Date.now(),
        }), 1500);
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await page.waitForFunction(
      (latitude) => state.userLocation && !state.userLocation.isDefault && state.userLocation.latitude === latitude,
      FOREST_LOCATION.latitude,
      { timeout: 15_000 },
    );
  });

  test("the 3D prompt appears by itself when the first fix arrives late through the live watch", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "granted");
      localStorage.setItem("ff-track-v1", "0");
      window.__forestFindsGeolocationStubbed = true;
      navigator.permissions.query = () => Promise.resolve({ state: "granted" });
      navigator.geolocation.getCurrentPosition = (success, error) => {
        setTimeout(() => error({ code: 3, TIMEOUT: 3, message: "Timeout expired" }), 50);
      };
      navigator.geolocation.watchPosition = (success) => {
        setTimeout(() => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
          timestamp: Date.now(),
        }), 1500);
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await expect(page.locator("#consentBanner")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#consentBanner")).toContainText("Turn on the 3D view");
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
  });

  async function stubIosMotion(page, { locationChoice }) {
    await page.addInitScript((choice) => {
      if (choice) localStorage.setItem("ff-location-v1", choice);
      localStorage.setItem("ff-track-v1", "0");
      // No position ever arrives: the map stays on the High Beach stand-in.
      window.__forestFindsGeolocationStubbed = true;
      navigator.geolocation.getCurrentPosition = (success, error) => {
        setTimeout(() => error({ code: 1, PERMISSION_DENIED: 1, message: "denied" }), 50);
      };
      navigator.geolocation.watchPosition = () => 1;
      navigator.geolocation.clearWatch = () => {};
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    }, locationChoice);
  }

  test("the 3D prompt is offered on first load without any location, once", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await stubIosMotion(page, { locationChoice: "declined" });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view", { timeout: 15_000 });
    expect(await page.evaluate(() => hasRealLocation()), "no real fix yet").toBe(false);
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
    await card.getByRole("button", { name: "Not now" }).click();
    await expect(card).toBeHidden();
    await page.reload();
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await waitForUiToSettle(page);
    await expect(card).toBeHidden();
  });

  test("tapping OK on a Location is off notice that replaced a fading card does not decline the 3D view", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await stubIosMotion(page, { locationChoice: "declined" });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view", { timeout: 15_000 });
    // A card is fading out (as after any answer) when a refused location request lands: the notice replaces it.
    await page.evaluate(() => {
      tearDownConsentCard();
      hideNoticeCard(els.consentBanner);
      showHighBeachNotice();
    });
    await expect(card).toContainText("Location is off");
    await card.getByRole("button", { name: "OK" }).click();
    // OK only closes the notice; the unanswered 3D offer takes the freed slot afterwards.
    await expect(card).toContainText("Turn on the 3D view", { timeout: 20_000 });
    expect(await page.evaluate(() => localStorage.getItem("ff-motion-v1")), "OK is not a 3D answer").toBeNull();
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
  });

  test("the 3D prompt follows the location invite once it is answered", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await stubIosMotion(page, { locationChoice: "declined" });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    const card = page.locator("#consentBanner");
    await expect(card).toContainText("Turn on the 3D view", { timeout: 15_000 });
    await card.getByRole("button", { name: "Turn on 3D view" }).click();
    await expect.poll(() => page.evaluate(() => window.__compassRequests)).toBe(1);
    await expect(card).toBeHidden();
    await waitForUiToSettle(page);
    // Accepting is a 3D answer: the offer is not raised again by the card leaving.
    await expect(card).toBeHidden();
    expect(await page.evaluate(() => window.__compassRequests)).toBe(1);
  });

  test("the 3D prompt follows the first-run card once it is answered, without a location", async ({ page }) => {
    await mockCowApi(page);
    await stubIosMotion(page, { locationChoice: null });
    // A first visit with nothing left to ask has no first-run card (the 3D offer then simply shows), so leave usage
    // analytics unanswered: that question is the first-run card this test answers.
    await page.addInitScript(() => localStorage.removeItem("ff-track-v1"));
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    const card = page.locator("#consentBanner");
    await expect(card).toBeVisible();
    await expect(card).not.toContainText("Turn on the 3D view");
    await page.locator("#consentBannerDecline").click();
    await expect(card).toContainText("Turn on the 3D view", { timeout: 20_000 });
    expect(await page.evaluate(() => hasRealLocation()), "no real fix").toBe(false);
  });

  test("snapshot: 3D view offer on first load", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await stubIosMotion(page, { locationChoice: "declined" });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await expect(page.locator("#consentBanner")).toContainText("Turn on the 3D view", { timeout: 15_000 });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("first-load-3d-offer.png", { fullPage: false });
  });

  test("the 3D prompt does not cover the system motion prompt while a locate tap's request is pending", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "granted");
      localStorage.setItem("ff-track-v1", "0");
      window.__forestFindsGeolocationStubbed = true;
      navigator.permissions.query = () => Promise.resolve({ state: "granted" });
      // The launch request times out; the tap's own request then never answers, so the live watch
      // delivers the first fix while the motion request is still open.
      let oneShotCalls = 0;
      navigator.geolocation.getCurrentPosition = (success, error) => {
        oneShotCalls += 1;
        if (oneShotCalls > 1) return;
        setTimeout(() => error({ code: 3, TIMEOUT: 3, message: "Timeout expired" }), 50);
      };
      navigator.geolocation.watchPosition = (success) => {
        window.__deliverWatchFix = () => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
          timestamp: Date.now(),
        });
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      // Stays pending, like the system motion prompt while the user has not answered yet.
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return new Promise(() => {});
      };
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await page.waitForFunction(() => typeof window.__deliverWatchFix === "function", null, { timeout: 15_000 });
    await page.evaluate(() => locateUser({ initial: false }));
    await expect.poll(() => page.evaluate(() => window.__compassRequests)).toBe(1);
    await page.evaluate(() => window.__deliverWatchFix());
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault, null, { timeout: 15_000 });
    await page.waitForTimeout(500);
    await expect(page.locator("#consentBanner")).not.toContainText("Turn on the 3D view");
  });

  test("the 3D prompt stays hidden once a locate tap's motion request has settled", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-location-v1", "granted");
      localStorage.setItem("ff-track-v1", "0");
      window.__forestFindsGeolocationStubbed = true;
      navigator.permissions.query = () => Promise.resolve({ state: "granted" });
      let oneShotCalls = 0;
      navigator.geolocation.getCurrentPosition = (success, error) => {
        oneShotCalls += 1;
        if (oneShotCalls > 1) return;
        setTimeout(() => error({ code: 3, TIMEOUT: 3, message: "Timeout expired" }), 50);
      };
      navigator.geolocation.watchPosition = (success) => {
        window.__deliverWatchFix = () => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
          timestamp: Date.now(),
        });
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      // The user answers the system motion prompt with "Don't Allow" before the first fix arrives.
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return new Promise((resolve) => {
          window.__answerMotionPrompt = () => { resolve("denied"); };
        });
      };
    });
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await page.waitForFunction(() => typeof window.__deliverWatchFix === "function", null, { timeout: 15_000 });
    await page.evaluate(() => locateUser({ initial: false }));
    await expect.poll(() => page.evaluate(() => window.__compassRequests)).toBe(1);
    await page.evaluate(() => window.__answerMotionPrompt());
    await page.waitForFunction(() => state.compassPermission !== "unknown", null, { timeout: 15_000 });
    await page.evaluate(() => window.__deliverWatchFix());
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault, null, { timeout: 15_000 });
    await page.waitForTimeout(500);
    await expect(page.locator("#consentBanner")).not.toContainText("Turn on the 3D view");
  });
});

test.describe("compass access on motion-permission browsers", () => {
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test("requests compass access from the shared location notice", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      window.__forestFindsGeolocationStubbed = true;
      navigator.permissions.query = () => Promise.resolve({ state: "prompt" });
      navigator.geolocation.getCurrentPosition = (success) => success({
        coords: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, timestamp: Date.now(),
      });
      navigator.geolocation.watchPosition = () => 1;
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.__compassRequests = 0;
      window.DeviceOrientationEvent.requestPermission = () => {
        window.__compassRequests += 1;
        return Promise.resolve("granted");
      };
    });
    await gotoAndWaitForMap(page, "/nearby?show=pubs");
    expect(await page.evaluate(() => window.__compassRequests)).toBe(0);
    await page.locator("#consentBannerAccept").click();
    await expect.poll(() => page.evaluate(() => state.compassPermission)).toBe("granted");
    expect(await page.evaluate(() => window.__compassRequests)).toBe(1);
    await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  });
});

test.describe("permission revoked mid-session", () => {
  // Granted at boot (so ensureLocationWatch() starts a real watch), then the watch itself is
  // overridden to simulate the OS/browser revoking permission after the first fix -- the one
  // case watchPosition's own error callback distinguishes (error.code === 1) from an ordinary
  // timeout. The app must keep working on what it already had rather than blocking everything
  // behind a gate for a permission that was never required in the first place.
  test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

  test.beforeEach(async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      navigator.geolocation.watchPosition = (success, error) => {
        setTimeout(() => success({
          coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 },
          timestamp: Date.now(),
        }), 0);
        setTimeout(() => error({ code: 1, PERMISSION_DENIED: 1, message: "User denied Geolocation" }), 300);
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
    });
  });

  test("the map stays usable after location permission is revoked mid-session", async ({ page }) => {
    await gotoAndWaitForMap(page);
    await waitForFrames(page, 30);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
  });
});

test.describe("Asking for location from the Nearby list", () => {
  test.use({ permissions: ["geolocation"] });

  test("shows the default list with a finding-your-location line above it until the fix arrives", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    // Hold the location callback so the loading state is on screen long enough to assert.
    await page.evaluate(() => {
      window.__locationCallbacks = null;
      navigator.geolocation.getCurrentPosition = (success, error) => { window.__locationCallbacks = { success, error }; };
      locateUser({ initial: false });
    });
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
    await page.evaluate(() => window.__locationCallbacks.success({
      coords: { latitude: 51.6650, longitude: 0.0450, accuracy: 10 },
      timestamp: Date.now(),
    }));
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("a refused compass does not open the full-screen location gate", async ({ page }) => {
    await page.addInitScript(() => {
      // iOS-style compass: permission exists and is refused when asked.
      window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("denied");
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => locateUser({ initial: false }));
    await expect.poll(() => page.evaluate(() => state.compassPermission)).toBe("denied");
    await expect(page.locator("#locationGate")).toBeHidden();
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });
});

test.describe("Nearby keeps its list on screen while it looks for a location", () => {
  test.use({ permissions: ["geolocation"] });

  async function openWithUnansweredRequest(page) {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => window.__answers.push({ ok, fail });
      locateUser({ initial: false });
    });
  }
  const items = (page) => page.locator("#inspectorBody .nearest-item");
  const line = (page) => page.locator("#inspectorBody .nearby-locating-inline");

  test("places stay visible straight away, after 8 s and after 20 s of no answer, and no locating block replaces them", async ({ page }) => {
    await openWithUnansweredRequest(page);
    await expect(items(page).first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-locating")).toHaveCount(0);
    await page.clock.runFor(8100);
    await expect(line(page)).toContainText("Still looking for your location");
    await expect(items(page).first()).toBeVisible();
    await page.clock.runFor(13000);
    await expect(items(page).first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-locating")).toHaveCount(0);
  });

  test("the finding-your-location line sits above the list and is gone once a fix arrives", async ({ page }) => {
    await openWithUnansweredRequest(page);
    await expect(line(page)).toHaveText("Finding your location\u2026");
    await expect(line(page)).toHaveAttribute("role", "status");
    const above = await page.evaluate(() => document.querySelector("#inspectorBody .nearby-locating-inline").getBoundingClientRect().bottom <= document.querySelector("#inspectorBody .nearest-item").getBoundingClientRect().top + 1);
    expect(above).toBe(true);
    await page.evaluate((fix) => window.__answers[0].ok({ coords: { ...fix, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }), FOREST_LOCATION);
    await expect(line(page)).toHaveCount(0);
    await expect(items(page).first()).toBeVisible();
  });

  test("Continue without location keeps the list and removes the line; Try again keeps the list and restarts the line", async ({ page }) => {
    await openWithUnansweredRequest(page);
    await page.clock.runFor(8100);
    await expect(line(page).getByRole("button")).toHaveText(["Try again", "Continue without location"]);
    await line(page).getByRole("button", { name: "Try again" }).click();
    await expect(line(page)).toHaveText("Finding your location\u2026");
    await expect(items(page).first()).toBeVisible();
    await page.clock.runFor(8100);
    await line(page).getByRole("button", { name: "Continue without location" }).click();
    await expect(line(page)).toHaveCount(0);
    await expect(items(page).first()).toBeVisible();
  });

  test("a refusal keeps the list and says why", async ({ page }) => {
    await openWithUnansweredRequest(page);
    await expect(items(page).first()).toBeVisible();
    await page.evaluate(() => window.__answers[0].fail({ code: 1, message: "User denied Geolocation" }));
    await expect(line(page)).toHaveCount(0);
    await expect(items(page).first()).toBeVisible();
    await expect(page.getByText("Location is off")).toBeVisible();
  });
});

test.describe("Walking time chip on place and tree screens", () => {
  test.use({ geolocation: { latitude: 51.5, longitude: -0.12, accuracy: 10 }, permissions: ["geolocation"] });

  async function open(page) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-tree-adventure-seen-v1", "1");
      localStorage.setItem("ff-location-v1", "granted");
    });
    await gotoAndWaitForMap(page);
    await page.waitForFunction(() => state.landmarks?.length && state.trees?.length);
  }
  const showPlace = (page) => page.evaluate(() => {
    const place = state.landmarks.find((x) => x.latitude != null);
    state.selected = { type: "landmark", item: place };
    showLandmarkDetails(place, distanceFromUser(place));
  });
  const showTree = (page) => page.evaluate(() => {
    const tree = state.trees[0];
    state.selected = { type: "tree", item: tree };
    showTreeDetails(tree, distanceFromUser(tree), "Tree record");
  });

  test("a visitor far from the forest says too far to walk on a place and a tree", async ({ page }) => {
    await open(page);
    await expect.poll(() => page.evaluate(() => hasRealLocation() && visitorOffMap())).toBe(true);
    await showPlace(page);
    await expect(page.locator('#inspectorBody [data-live-field="distance"] .walk-chip')).toHaveText(/Too far to walk/);
    await showTree(page);
    await expect(page.locator('#inspectorBody [data-live-field="distance"] .walk-chip')).toHaveText(/Too far to walk/);
  });
});

test.describe("Walking time chip with no location", () => {
  test.use({ permissions: [] });

  test("with no location a place screen shows no walking time, only a button to use my location", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    await gotoAndWaitForMap(page);
    await page.waitForFunction(() => state.landmarks?.length);
    await page.evaluate(() => {
      const place = state.landmarks.find((x) => x.latitude != null);
      state.selected = { type: "landmark", item: place };
      showLandmarkDetails(place, distanceFromUser(place));
      return new Promise((r) => setTimeout(r, 900));
    });
    const slot = page.locator('#inspectorBody [data-live-field="distance"]');
    await expect(slot.getByRole("button", { name: "Use my location" })).toBeVisible();
    await expect(slot).toHaveText(/^\s*Use my location\s*$/);
    await expect(slot.locator(".walk-chip")).toHaveCount(1);
  });

  test("snapshot: a place with no location, Use my location", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    await gotoAndWaitForMap(page, "/find/carpenters-arms/");
    await page.waitForFunction(() => state.selected?.item);
    await page.evaluate(() => { state.userLocation = null; showLandmarkDetails(state.selected.item, NaN); });
    await expect(page.locator('#inspectorBody [data-live-field="distance"]').getByRole("button", { name: "Use my location" })).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("place-no-location.png");
  });

  test("snapshot: a place after Use my location, while the location is being worked out", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-tree-adventure-seen-v1", "1"));
    await gotoAndWaitForMap(page, "/find/carpenters-arms/");
    await page.waitForFunction(() => state.selected?.item);
    await page.evaluate(() => {
      // Nothing answers, so the wait is still on when the picture is taken.
      navigator.geolocation.getCurrentPosition = () => {};
      navigator.geolocation.watchPosition = () => 1;
      state.userLocation = null;
      showLandmarkDetails(state.selected.item, NaN);
    });
    // This browser refused at boot, and says so late: that card is not part of the wait.
    await page.addStyleTag({ content: "#consentBanner, #locationInviteBanner { display: none !important; }" });
    await page.locator('#inspectorBody [data-live-field="distance"]').getByRole("button", { name: "Use my location" }).click();
    await expect(page.getByRole("status", { name: "Working out walking time" })).toBeVisible();
    await waitForUiToSettle(page);
    await expect(page).toHaveScreenshot("place-location-being-found.png");
  });
});

test.describe("A location request that nothing answers", () => {
  test.use({ permissions: ["geolocation"] });

  async function startUnansweredRequest(page) {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    // Chromium answers neither way for an undecided permission, and a page restored from the back/forward cache
    // has lost its request: the callbacks never fire.
    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = () => {};
      locateUser({ initial: false });
    });
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
  }

  test("the Nearby list comes back when the page is restored from the back/forward cache", async ({ page }) => {
    await startUnansweredRequest(page);
    await page.evaluate(() => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })));
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
  });

  test("after a short wait the finding-your-location line says it is still looking and offers a way out", async ({ page }) => {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__requests = 0;
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => { window.__requests += 1; window.__answers.push({ ok, fail }); };
      locateUser({ initial: false });
    });
    const locating = page.locator("#inspectorBody .nearby-locating-inline");
    await expect(locating).toContainText("Finding your location");
    await expect(locating.getByRole("button")).toHaveCount(0);

    await page.clock.runFor(8100);
    await expect(locating).toContainText("Still looking for your location");
    await expect(locating).toContainText("Check that location is allowed for this site and switched on for your device. Or continue to see places near High Beach.");
    // The words reach the screen reader through the persistent status line, on the reader's own request path too.
    await page.clock.runFor(400);
    await expect(page.locator("#inspectorStatus")).toHaveText("Still looking for your location\u2026");
    const buttons = locating.getByRole("button");
    await expect(buttons).toHaveText(["Try again", "Continue without location"]);

    // Try again asks the browser once more and starts the wait over.
    const before = await page.evaluate(() => window.__requests);
    await locating.getByRole("button", { name: "Try again" }).click();
    expect(await page.evaluate(() => window.__requests)).toBe(before + 1);
    await expect(locating).toContainText("Finding your location");
    await expect(locating.getByRole("button")).toHaveCount(0);
    await page.clock.runFor(8100);
    await expect(locating).toContainText("Still looking for your location");

    // Continue without location gives up at once and shows the High Beach list.
    await locating.getByRole("button", { name: "Continue without location" }).click();
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    // The heading announcer rewrites the status 250 ms after a screen change; the message still stands after it.
    await page.clock.runFor(400);
    await expect(page.locator("#inspectorStatus")).toHaveText("Showing places near High Beach.");

    // The first request was replaced by Try again, and it is the second one that was given up on. A late fix for it still draws the list.
    expect(await page.evaluate(() => window.__answers.length)).toBe(2);
    await page.evaluate((fix) => window.__answers[1].ok({ coords: { ...fix, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }), FOREST_LOCATION);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
  });

  async function slowOwnRequest(page) {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => window.__answers.push({ ok, fail });
      locateUser({ initial: false });
    });
    await page.clock.runFor(8100);
    await expect(page.locator("#inspectorBody .nearby-locating-inline--slow")).toBeVisible();
  }

  test("the slow-location recovery buttons are at least 44px tall", async ({ page }) => {
    await slowOwnRequest(page);
    for (const name of ["Try again", "Continue without location"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
  });

  test("keyboard: pressing Continue without location leaves focus inside the Nearby body, not on the page", async ({ page }) => {
    await slowOwnRequest(page);
    const skip = page.getByRole("button", { name: "Continue without location" });
    await skip.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    const where = await page.evaluate(() => ({ body: document.activeElement === document.body, inside: !!document.activeElement.closest("#inspectorBody") }));
    expect(where).toEqual({ body: false, inside: true });
  });

  test("keyboard: pressing Try again leaves focus inside the Nearby body, not on the page", async ({ page }) => {
    await slowOwnRequest(page);
    await page.getByRole("button", { name: "Try again" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
    const where = await page.evaluate(() => ({ body: document.activeElement === document.body, inside: !!document.activeElement.closest("#inspectorBody") }));
    expect(where).toEqual({ body: false, inside: true });
  });

  test("a fix arriving during the slow state clears the still-looking line from the status", async ({ page }) => {
    await slowOwnRequest(page);
    await page.clock.runFor(400);
    await expect(page.locator("#inspectorStatus")).toHaveText("Still looking for your location\u2026");
    await page.evaluate((fix) => window.__answers[0].ok({ coords: { ...fix, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }), FOREST_LOCATION);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorStatus")).not.toHaveText("Still looking for your location\u2026");
  });

  test("Try again clears the still-looking line from the status while it requests again", async ({ page }) => {
    await slowOwnRequest(page);
    await page.clock.runFor(400);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
    await expect(page.locator("#inspectorStatus")).not.toHaveText("Still looking for your location\u2026");
  });

  test("the replaced request answering does not clear the new request's finding-your-location line", async ({ page }) => {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => window.__answers.push({ ok, fail });
      locateUser({ initial: false });
    });
    await page.clock.runFor(8100);
    await page.locator("#inspectorBody .nearby-locating-inline").getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
    expect(await page.evaluate(() => window.__answers.length)).toBe(2);
    await page.evaluate(() => window.__answers[0].fail({ code: 2, message: "unavailable" }));
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toContainText("Finding your location");
  });

  for (const [from, ask] of [
    ["Try again", (page) => page.getByRole("button", { name: "Try again" }).click()],
    ["Settings", async (page) => {
      await page.locator("#settingsToggle").click();
      await page.locator("#settingsLocateButton").click();
      await page.locator("#nearbyToggle").click();
    }],
  ]) {
    test(`a place opened while the request from ${from} is out stays open when the fix lands`, async ({ page }) => {
      await slowOwnRequest(page);
      await ask(page);
      await page.locator("#inspectorBody .nearest-item").first().click();
      await expect.poll(() => page.evaluate(() => Boolean(state.selected && state.selected.item))).toBe(true);
      const title = await page.locator("#inspectorTitle").innerText();
      await page.evaluate((fix) => window.__answers.at(-1).ok({ coords: { ...fix, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }), FOREST_LOCATION);
      await expect.poll(() => page.evaluate(() => hasRealLocation())).toBe(true);
      await expect(page.locator("#inspectorTitle")).toHaveText(title);
      expect(await page.evaluate(() => Boolean(state.selected && state.selected.item))).toBe(true);
    });
  }

  test("the finding-your-location line goes instead of waiting for ever", async ({ page }) => {
    await page.clock.install();
    await startUnansweredRequest(page);
    await page.clock.fastForward(60 * 1000);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
  });

  test("a fix that arrives after the request was given up on still draws the Nearby list", async ({ page }) => {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => window.__answers.push({ ok, fail });
      locateUser({ initial: false });
    });
    await page.clock.fastForward(60 * 1000);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await page.evaluate((fix) => window.__answers[0].ok({ coords: { ...fix, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }), FOREST_LOCATION);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-list li").first()).toBeVisible();
  });

  test("an older request giving up does not clear a newer request's loading state", async ({ page }) => {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = () => {};
      locateUser({ initial: false });
    });
    await page.clock.fastForward(15 * 1000);
    await page.evaluate(() => locateUser({ initial: false }));
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
    // The first request's own limit passes; the second has only been waiting 6 s.
    await page.clock.fastForward(6 * 1000);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
    await page.clock.fastForward(20 * 1000);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toHaveCount(0);
  });

  test("a late answer from a request a newer one replaced leaves the newer request's loading state alone", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => window.__answers.push({ ok, fail });
      locateUser({ initial: false });
      locateUser({ initial: false });
    });
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
    await page.evaluate((fix) => window.__answers[0].ok({ coords: { ...fix, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }), FOREST_LOCATION);
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
    await page.evaluate(() => window.__answers[0].fail({ code: 2, message: "late" }));
    await expect(page.locator("#inspectorBody .nearby-locating-inline")).toBeVisible();
  });

  test("a refusal that arrives after the request was given up on is still remembered", async ({ page }) => {
    await page.clock.install();
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page);
    await page.evaluate(() => {
      window.__answers = [];
      navigator.geolocation.getCurrentPosition = (ok, fail) => window.__answers.push({ ok, fail });
      locateUser({ initial: false });
    });
    await page.clock.fastForward(60 * 1000);
    const statusBefore = await page.locator("#inspectorStatus").innerText();
    await page.evaluate(() => window.__answers[0].fail({ code: 1, message: "denied" }));
    expect(await page.evaluate(() => localStorage.getItem("ff-location-v1"))).toBe("declined");
    await expect(page.locator("#inspectorStatus")).toHaveText(statusBefore);
    await expect(page.getByText("Location is off")).toHaveCount(0);
  });
});
