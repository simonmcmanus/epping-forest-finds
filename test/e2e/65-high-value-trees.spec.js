// @ts-check
// A tree this walker could still earn something from checking (nobody has checked it, or one other person
// has and it needs a second check) is picked out very subtly: a soft gold halo and thin gold edge behind its
// lone map pin, and a thin gold edge plus quiet wording on its Nearby row. Nothing shows until the shared
// overlay has loaded, and a tree the walker has verified stops showing it at once. The map is a canvas, so the
// pin's cue is read from its pixels; the overlay is mocked at the network boundary.
const { test, expect } = require("@playwright/test");
const { expectDimmedPinHeads, waitForCameraStill, setup, settleMapIconsAndDraw, waitForUiToSettle, tapCanvasPoint, renderedColor, token, transparent } = require("./helpers");

const PLACE = require("../../data/business-slugs.json").entries.find((e) => e.key === "pubs" && e.lat != null);

// The card's gold edge is the reward token's own red, green and blue channels at its card strength. The map pin's
// ring is a different, stronger gold (it must read on the forest fill, see 74-contrast-audit), so the two share a
// family, not a value. A different colour family, a see-through or a fully solid edge fails.
const CARD_EDGE_ALPHA = 0.7;
const isGoldEdge = async (page, css) => {
  const gold = (await token(page, "c-reward")).match(/[\d.]+/g).slice(0, 3).join(",");
  const [r, g, b, a = 1] = (css.match(/[\d.]+/g) || []).map(Number);
  return [r, g, b].join(",") === gold && Math.abs(a - CARD_EDGE_ALPHA) < 0.01;
};

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
const OVERLAY_URL = "**/api/community/overlay";
const REPORT_URL = "**/api/community/report";
const FROZEN_NOW = new Date("2026-06-15T10:00:00Z");
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

// The shared overlay as the server would answer it. `loads: false` is an overlay that never arrives (offline,
// slow, failing); otherwise it fails until a test sets `available`, so a scene can be measured before the overlay
// reaches it. Entries are read at request time, so a test can change what the next fetch answers.
async function mockOverlay(page, { loads = true } = {}) {
  // While the overlay is not available a request is held, not failed: the app's own load a second after the page
  // opens can land before or after the test flips `available`, and a failed one still in flight would be the one
  // a later communityLoadOverlay() joins (it reuses the load in progress), so the overlay would never be applied.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const overlay = { entries: {}, conflicts: undefined, get available() { return this.open; }, set available(value) { this.open = value; if (value) release(); }, open: false };
  await page.route(OVERLAY_URL, async (route) => {
    if (!loads) { await route.abort("failed"); return; }
    await gate;
    await route.fulfill(json({ generatedAt: 1750000000000, entries: overlay.entries, conflicts: overlay.conflicts }));
  });
  await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
  return overlay;
}

// Frame the trees near the walker so three of them stand alone as pins in the part of the map the sheet leaves
// visible, and return those three (left to right) as { key, target }. The same data gives the same three.
async function frameThreeLoneTrees(page) {
  // The location watch's first fix follows the camera once, a moment after boot, and would regroup the trees just framed
  // (a pick merging into a group, or the camera moving under a reading). Frame after it has landed and the camera rests.
  await page.waitForFunction(() => state.lastLocationUpdateAt != null);
  await waitForCameraStill(page);
  const picks = await page.evaluate(() => {
    setOverviewFilters(["trees"]);
    selectOverview();
    stopViewportAnimation();
    const points = [...buildNearbyIconLookup().tree].map((tree) => tree.point);
    fitToPoints(points, false, { focusVisibleArea: true, assumeInspectorOpen: true, padding: 60 });
    const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
    const margin = 56 * pixelRatio();
    const fitsWidth = rect.width - margin * 2;
    const fitsHeight = rect.height - margin * 2.4;
    for (let step = 0; step < 60; step += 1) {
      state.emojiScaleAnimated = zoomEmojiScaleTarget();
      resetMarkerGroupMemory();
      const all = buildActiveMapMarkers(worldToScreen);
      // Stand-alone pins whose surroundings hold no other marker, so a neighbouring group's own cue cannot
      // reach the ring that is measured around them.
      const clear = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED * 0.32 * 5;
      const lone = all.filter((m) => m.items.length === 1 && m.itemType === "tree"
        && all.every((o) => o === m || Math.hypot(o.screenPt.x - m.screenPt.x, o.screenPt.y - m.screenPt.y) > clear));
      let best = null;
      for (let i = 0; i < lone.length; i += 1) {
        for (let j = i + 1; j < lone.length; j += 1) {
          for (let k = j + 1; k < lone.length; k += 1) {
            const trio = [lone[i], lone[j], lone[k]];
            const xs = trio.map((m) => m.screenPt.x);
            const ys = trio.map((m) => m.screenPt.y);
            const width = Math.max(...xs) - Math.min(...xs);
            const height = Math.max(...ys) - Math.min(...ys);
            if (width > fitsWidth || height > fitsHeight) continue;
            if (!best || width * height > best.area) best = { trio, area: width * height, cx: (Math.max(...xs) + Math.min(...xs)) / 2, cy: (Math.max(...ys) + Math.min(...ys)) / 2 };
          }
        }
      }
      if (best) {
        // The widest trio that fits, centred in the visible part of the map.
        state.viewport.tx += rect.x + rect.width / 2 - best.cx;
        state.viewport.ty += rect.y + rect.height * 0.55 - best.cy;
        resetMarkerGroupMemory();
        const kept = best.trio.map((m) => m.items[0]);
        const still = buildActiveMapMarkers(worldToScreen).filter((m) => m.items.length === 1 && kept.includes(m.items[0]));
        if (still.length === 3) {
          still.sort((a, b) => a.screenPt.x - b.screenPt.x);
          return still.map((m) => ({ key: treeHashKey(m.items[0]), target: communityTreeTarget(m.items[0]) }));
        }
      }
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const world = screenToWorld(centre.x, centre.y);
      state.viewport.scale *= 1.15;
      for (let i = 0; i < 2; i += 1) {
        const now = worldToScreen(world);
        state.viewport.tx += centre.x - now.x;
        state.viewport.ty += centre.y - now.y;
      }
    }
    return [];
  });
  expect(picks, "three trees stand alone in the visible part of the map").toHaveLength(3);
  return picks;
}

// How much gold the canvas shows in a ring around each tree's lone pin (just outside its outline, where the
// halo and edge sit). Read from the pixels the user sees; the same pin is compared with itself before and after.
function goldAroundPins(page, keys) {
  return page.evaluate((treeKeys) => {
    const ctx = els.canvas.getContext("2d");
    const dpr = pixelRatio();
    const scale = state.canvasMotion.scale || 1;
    const R = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED * 0.32;
    const markers = buildActiveMapMarkers(worldToScreen);
    return treeKeys.map((key) => {
      const marker = markers.find((m) => m.items.length === 1 && m.itemType === "tree" && treeHashKey(m.items[0]) === key);
      if (!marker) return -1;
      const cx = marker.screenPt.x;
      const cy = marker.screenPt.y - R * 1.3;
      const reach = Math.ceil(R * 2.1);
      const data = ctx.getImageData(Math.round((cx - reach) * scale), Math.round((cy - reach) * scale), Math.round(reach * 2 * scale), Math.round(reach * 2 * scale)).data;
      const side = Math.round(reach * 2 * scale);
      let gold = 0;
      for (let y = 0; y < side; y += 1) {
        for (let x = 0; x < side; x += 1) {
          const dist = Math.hypot(x / scale - reach, y / scale - reach);
          if (dist < R * 1.3 || dist > R * 2) continue;
          const i = (y * side + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          if (r - b > 45 && g - b > 30 && r > g - 6 && data[i + 3] > 200) gold += 1;
        }
      }
      return gold;
    });
  }, keys);
}

// Gold pixels around a pin, compared with the same pin before the overlay reached it (the ground under each pin
// differs, so a pin is only ever compared with itself): a glowing pin gains hundreds, a plain one next to none.
// Measured at the current strength: a glowing pin gains about 210 to 230 gold pixels at desktop dpr and about 1400 to 1650 at phone dpr, a plain or confirmed one 0; the bar is about half the smallest.
const GLOW_GAIN = 100;
const NO_GAIN = 20;

// Waits until every tree's lone pin is on the active map, so a reading is of a drawn pin and not the -1 that
// goldAroundPins gives for a pin the map has not (re)built yet (after a screen change or a camera reset).
function waitForLonePins(page, keys) {
  return page.waitForFunction((treeKeys) => {
    const markers = buildActiveMapMarkers(worldToScreen);
    return treeKeys.every((key) => markers.some((m) => m.items.length === 1 && m.itemType === "tree" && treeHashKey(m.items[0]) === key));
  }, keys);
}

async function goldGain(page, keys, plain) {
  const now = await goldAroundPins(page, keys);
  return now.map((value, index) => value - plain[index]);
}

// The quiet green rim a confirmed tree's pin carries: green-leaning pixels in a thin band around the outline, read
// from the canvas and compared with the same pin before the overlay reached it.
function greenAroundPins(page, keys) {
  return page.evaluate((treeKeys) => {
    const ctx = els.canvas.getContext("2d");
    const dpr = pixelRatio();
    const scale = state.canvasMotion.scale || 1;
    const R = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED * 0.32;
    const markers = buildActiveMapMarkers(worldToScreen);
    return treeKeys.map((key) => {
      const marker = markers.find((m) => m.items.length === 1 && m.itemType === "tree" && treeHashKey(m.items[0]) === key);
      if (!marker) return -1;
      const cx = marker.screenPt.x;
      const cy = marker.screenPt.y - R * 1.3;
      const reach = Math.ceil(R * 2.1);
      const side = Math.round(reach * 2 * scale);
      const data = ctx.getImageData(Math.round((cx - reach) * scale), Math.round((cy - reach) * scale), side, side).data;
      let green = 0;
      for (let y = 0; y < side; y += 1) {
        for (let x = 0; x < side; x += 1) {
          const dist = Math.hypot(x / scale - reach, y / scale - reach);
          if (dist < R * 1.1 || dist > R * 1.45) continue;
          const i = (y * side + x) * 4;
          if (data[i + 1] - data[i] > 25 && data[i + 1] - data[i + 2] > 25 && data[i + 3] > 200) green += 1;
        }
      }
      return green;
    });
  }, keys);
}
const GREEN_GAIN = 8;

async function greenGain(page, keys, before) {
  return (await greenAroundPins(page, keys)).map((value, index) => value - before[index]);
}

// Which three trees stand alone depends on how the map groups what is on screen, so the trio is read from the layout;
// what is pinned here is that each pick really is a lone marker (one item, its own pin) drawn on the canvas.
async function expectPicksAreLoneMarkers(page, picks) {
  const found = await page.evaluate((keys) => {
    const markers = buildActiveMapMarkers(worldToScreen);
    return keys.map((key) => {
      const hits = markers.filter((m) => m.items.length === 1 && treeHashKey(m.items[0]) === key);
      const m = hits[0];
      return { count: hits.length, onCanvas: Boolean(m) && m.screenPt.x >= 0 && m.screenPt.y >= 0
        && m.screenPt.x <= state.canvasLogicalWidth && m.screenPt.y <= state.canvasLogicalHeight };
    });
  }, picks.map((p) => p.key));
  expect(new Set(picks.map((p) => p.key)).size, "three distinct framed trees").toBe(3);
  found.forEach((entry, index) => {
    expect(entry.count, `framed tree ${index + 1} is exactly one lone marker`).toBe(1);
    expect(entry.onCanvas, `framed tree ${index + 1} is drawn on the canvas`).toBe(true);
  });
}

async function openScene(page, { loads = true, entries = () => ({}) } = {}) {
  const overlay = await mockOverlay(page, { loads });
  await setup(page, "/nearby");
  const picks = await frameThreeLoneTrees(page);
  const keys = picks.map((p) => p.key);
  // Let the camera, the pin fade and any clusters still joining come to rest, so what is measured is the picture
  // the walker is left with.
  await page.evaluate(() => { settleClusterJoinAnimations(); });
  await waitForUiToSettle(page);
  await page.waitForFunction(() => !mapPinFadeInProgress());
  await settleMapIconsAndDraw(page);
  expect(await page.evaluate(() => communityOverlay.generatedAt), "the overlay has not reached the map yet").toBe(0);
  let previous = null;
  await expect.poll(async () => {
    await settleMapIconsAndDraw(page);
    const reading = JSON.stringify(await goldAroundPins(page, keys));
    const steady = reading === previous;
    previous = reading;
    return steady;
  }).toBe(true);
  const plain = JSON.parse(previous);
  expect(plain.every((value) => value >= 0), "every picked tree is a lone pin").toBe(true);
  // The overlay arrives after the map has painted, the way it does for a walker.
  overlay.entries = entries(picks);
  overlay.available = true;
  if (loads) {
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
  }
  await settleMapIconsAndDraw(page);
  return { picks, keys, plain };
}

// [never checked, verified once, confirmed] left to right.
const roles = (picks) => ({
  [picks[1].target]: { s: "verified", n: 1, t: 1 },
  [picks[2].target]: { s: "confirmed", n: 2, t: 1 },
});

test.describe("High-value trees on the map", () => {
  // The cue is held back for someone with no coins and no reports yet (see the "brand-new person" test); these
  // tests are about a walker who has taken part, so they start with a coin.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("ff-community-score-v1")) { localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 1, verified: 1, confirmed: 0, generatedAt: 1 })); localStorage.setItem("ff-community-score-at-v1", String(Date.now())); }
    });
  });

  test("a never-checked tree and a verified-once tree glow, a confirmed tree does not", async ({ page }) => {
    const { picks, keys, plain } = await openScene(page, { entries: roles });
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeGreaterThan(GLOW_GAIN);
    const gain = await goldGain(page, keys, plain);
    expect(gain[0], "never checked").toBeGreaterThan(GLOW_GAIN);
    expect(gain[1], "verified once, so it needs a second check").toBeGreaterThan(GLOW_GAIN);
    expect(gain[2], "confirmed by two people").toBeLessThan(NO_GAIN);
  });

  test("a map group with a high-value tree in it glows too, and only once the overlay has arrived", async ({ page }) => {
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby");
    await frameThreeLoneTrees(page);
    // The framing isolates three lone trees, and with clusters per kind none need be in view there. Zoom out a step at a time,
    // about the middle of the visible map, until a group holding trees has its badge, and the ring round it, on the map.
    const groupInView = await page.evaluate(() => {
      stopViewportAnimation();
      const dpr = pixelRatio();
      const visible = () => {
        const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
        return buildActiveMapMarkers(worldToScreen).some((m) => {
          if (m.items.length < 2 || !m.itemsByType.tree) return false;
          const reach = clusterBadgeGeometry(m.screenPt.x, m.screenPt.y, m.items.length, dpr, 1).size * 0.32 * 3.2;
          return m.screenPt.x - reach > rect.x && m.screenPt.x + reach < rect.x + rect.width && m.screenPt.y - reach * 2 > rect.y && m.screenPt.y < rect.y + rect.height;
        });
      };
      const rect = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      for (let step = 0; step < 60 && !visible(); step += 1) {
        const about = screenToWorld(centre.x, centre.y);
        state.viewport.scale *= 0.92;
        const now = worldToScreen(about);
        state.viewport.tx += centre.x - now.x;
        state.viewport.ty += centre.y - now.y;
        state.emojiScaleAnimated = zoomEmojiScaleTarget();
        resetMarkerGroupMemory();
      }
      return visible();
    });
    expect(groupInView, "a group holding trees is on the map").toBe(true);
    await page.evaluate(() => { settleClusterJoinAnimations(); });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    const goldAroundClusters = () => page.evaluate(() => {
      const ctx = els.canvas.getContext("2d");
      const dpr = pixelRatio();
      const scale = state.canvasMotion.scale || 1;
      return buildActiveMapMarkers(worldToScreen).filter((m) => m.items.length > 1 && m.itemsByType.tree).map((m) => {
        const size = clusterBadgeGeometry(m.screenPt.x, m.screenPt.y, m.items.length, dpr, 1).size;
        const R = size * 0.32;
        const cx = m.screenPt.x;
        const cy = m.screenPt.y - R * 1.3;
        const reach = Math.ceil(R * 1.8);
        const side = Math.round(reach * 2 * scale);
        const data = ctx.getImageData(Math.round((cx - reach) * scale), Math.round((cy - reach) * scale), side, side).data;
        let gold = 0;
        for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
          const dist = Math.hypot(x / scale - reach, y / scale - reach);
          if (dist < R * 1.3 || dist > R * 1.8) continue;
          const i = (y * side + x) * 4;
          if (data[i] - data[i + 2] > 45 && data[i + 1] - data[i + 2] > 30 && data[i] > data[i + 1] - 6 && data[i + 3] > 200) gold += 1;
        }
        return gold;
      });
    });
    const plain = await goldAroundClusters();
    expect(plain.length, "the scene has map groups with trees in them").toBeGreaterThan(0);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await settleMapIconsAndDraw(page);
    const after = await goldAroundClusters();
    expect(after.some((value, index) => value - plain[index] > GLOW_GAIN), "a group of never-checked trees glows").toBe(true);
  });

  test("nothing glows while the community overlay has not arrived", async ({ page }) => {
    const { keys, plain } = await openScene(page, { loads: false });
    await page.evaluate(() => { requestDraw(); });
    await settleMapIconsAndDraw(page);
    expect(await page.evaluate(() => communityOverlay.generatedAt)).toBe(0);
    for (const gain of await goldGain(page, keys, plain)) expect(gain, "an overlay that never arrives marks no tree").toBeLessThan(NO_GAIN);
  });

  test("with community checks off nothing glows, and turning them off removes the glow at once", async ({ page }) => {
    const { keys, plain } = await openScene(page, { entries: roles });
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeGreaterThan(GLOW_GAIN);
    await page.waitForFunction(() => communityFeaturesInflight === null);
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: false })));
    await page.evaluate(() => communityRefreshFeatures());
    await expect.poll(async () => Math.max(...(await goldGain(page, keys, plain)))).toBeLessThan(NO_GAIN);
  });

  test("the glow goes as soon as the walker verifies that tree, and the other trees keep theirs", async ({ page }) => {
    const { keys, plain } = await openScene(page, { entries: roles });
    await waitForLonePins(page, keys);
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeGreaterThan(GLOW_GAIN);
    const camera = await page.evaluate(() => ({ ...state.viewport }));

    // Verify the first tree the way a walker does: tap its pin, then Verify.
    const head = await page.evaluate((key) => {
      const marker = buildActiveMapMarkers(worldToScreen).find((m) => m.items.length === 1 && treeHashKey(m.items[0]) === key);
      const R = MAP_PNG_ICON_SIZE * pixelRatio() * mapEmojiScale() * MAP_ICON_SCALE_UNSELECTED * 0.32;
      return { x: marker.screenPt.x, y: marker.screenPt.y - R * 1.3 };
    }, keys[0]);
    await tapCanvasPoint(page, head);
    await page.waitForFunction((key) => state.selected && state.selected.type === "tree" && treeHashKey(state.selected.item) === key, keys[0]);
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await waitForUiToSettle(page);

    // Back on the map as it was framed before: this pin no longer glows; the other three still do.
    await page.evaluate((vp) => { stopViewportAnimation(); Object.assign(state.viewport, vp); state.emojiScaleAnimated = zoomEmojiScaleTarget(); resetMarkerGroupMemory(); settleClusterJoinAnimations(); }, camera);
    await page.waitForFunction(() => !mapPinFadeInProgress());
    await waitForUiToSettle(page);
    await waitForLonePins(page, keys.slice(1));
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeLessThan(NO_GAIN);
    // The pins fade back in after the walker's return, so the others are read once they have settled.
    await expect.poll(async () => (await goldGain(page, keys, plain))[1]).toBeGreaterThan(GLOW_GAIN);
    expect((await goldGain(page, keys, plain))[2]).toBeLessThan(NO_GAIN);
  });

  test("a tree verified in another tab stops glowing here without a pan", async ({ page, context }) => {
    const { picks, keys, plain } = await openScene(page, { entries: roles });
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeGreaterThan(GLOW_GAIN);
    const other = await context.newPage();
    await other.goto("/nearby");
    await other.evaluate((target) => localStorage.setItem("ff-community-local-v1", JSON.stringify({ [target]: { id: "other-tab-1", status: "VERIFIED", ts: Date.now() } })), picks[0].target);
    await other.close();
    // Back to this tab, as the walker is: a hidden tab does not paint.
    await page.bringToFront();
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeLessThan(NO_GAIN);
  });

  // The third framed tree is community-confirmed (see `roles`), so this scene also carries the green confirmed rim.
  test("snapshot: map, high-value tree glow", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const { picks, keys, plain } = await openScene(page, { entries: roles });
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeGreaterThan(GLOW_GAIN);
    await expectPicksAreLoneMarkers(page, picks);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-high-value-glow.png", { fullPage: false });
  });

  test("a community-confirmed tree gets a faint green rim, and never the gold cue; other trees get none", async ({ page }) => {
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby");
    const picks = await frameThreeLoneTrees(page);
    const keys = picks.map((p) => p.key);
    await page.evaluate(() => { settleClusterJoinAnimations(); });
    await waitForUiToSettle(page);
    await page.waitForFunction(() => !mapPinFadeInProgress());
    await settleMapIconsAndDraw(page);
    const before = await greenAroundPins(page, keys);
    overlay.entries = roles(picks);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await greenGain(page, keys, before))[2]).toBeGreaterThan(GREEN_GAIN);
    const gain = await greenGain(page, keys, before);
    expect(gain[0], "never checked keeps only its gold cue").toBeLessThan(GREEN_GAIN);
    expect(gain[1], "verified once keeps only its gold cue").toBeLessThan(GREEN_GAIN);
  });

  test("no green rim before the community overlay has loaded", async ({ page }) => {
    const overlay = await mockOverlay(page, { loads: false });
    await setup(page, "/nearby");
    const picks = await frameThreeLoneTrees(page);
    const keys = picks.map((p) => p.key);
    await page.evaluate(() => { settleClusterJoinAnimations(); });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    const before = await greenAroundPins(page, keys);
    overlay.entries = roles(picks);
    overlay.available = true;
    await page.evaluate(() => { requestDraw(); });
    await settleMapIconsAndDraw(page);
    expect(await page.evaluate(() => communityOverlay.generatedAt)).toBe(0);
    for (const gain of await greenGain(page, keys, before)) expect(gain).toBeLessThan(GREEN_GAIN);
  });

  test("snapshot: map, no glow before the community overlay loads", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const { picks, keys, plain } = await openScene(page, { loads: false });
    expect(await page.evaluate(() => communityOverlay.generatedAt)).toBe(0);
    for (const gain of await goldGain(page, keys, plain)) expect(gain).toBeLessThan(NO_GAIN);
    await expectPicksAreLoneMarkers(page, picks);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-no-glow-before-overlay.png", { fullPage: false });
  });
});

test.describe("High-value trees in the Nearby list", () => {
  // The cue is held back for someone with no coins and no reports yet (see the "brand-new person" test); these
  // tests are about a walker who has taken part, so they start with a coin.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("ff-community-score-v1")) { localStorage.setItem("ff-community-score-v1", JSON.stringify({ points: 1, verified: 1, confirmed: 0, generatedAt: 1 })); localStorage.setItem("ff-community-score-at-v1", String(Date.now())); }
    });
  });

  const rowOf = (page, key) => page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${key}"]`);

  // The first four tree rows, nearest first, as { key, target }.
  async function firstFiveRows(page) {
    await page.evaluate(() => { setOverviewFilters(["trees"]); selectOverview(); });
    const rows = page.locator('#inspectorBody .nearest-item[data-overview-type="tree"]');
    await expect(rows.nth(4)).toBeAttached();
    return rows.evaluateAll((els) => els.slice(0, 5).map((el) => {
      const key = el.getAttribute("data-overview-key");
      return { key, target: `tree:${key.slice(1)}` };
    }));
  }

  // [never checked, verified once, confirmed, verified by this walker]
  async function openList(page, { loads = true } = {}) {
    const overlay = await mockOverlay(page, { loads });
    await setup(page, "/nearby");
    const rows = await firstFiveRows(page);
    overlay.entries = { [rows[1].target]: { s: "verified", n: 1, t: 1 }, [rows[2].target]: { s: "confirmed", n: 2, t: 1 } };
    await page.evaluate(([target, target5]) => {
      communityWriteLocal({ ...communityReadLocal(), [target]: { id: "mine-1", status: "VERIFIED", ts: Date.now() } });
      communityRefreshStatusSlots();
      communityWriteLocal({ ...communityReadLocal(), [target5]: { id: "mine-2", status: "NOT_HERE", ts: Date.now() } });
    }, [rows[3].target, rows[4].target]);
    overlay.available = true;
    if (loads) await page.evaluate(() => communityLoadOverlay());
    return rows;
  }

  const edge = (row) => row.evaluate((el) => {
    const style = getComputedStyle(el, "::before");
    return style.content === "none" ? null : { color: style.borderTopColor, hairline: parseFloat(style.borderTopWidth) === 1, glow: style.boxShadow !== "none" };
  });

  test("a brand-new person sees no Not-checked-yet cue on Nearby rows or a gold edge, while Needs a second check stays", async ({ page }) => {
    await page.addInitScript(() => { localStorage.removeItem("ff-community-score-v1"); localStorage.removeItem("ff-community-local-v1"); });
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby");
    const rows = await firstFiveRows(page);
    overlay.entries = { [rows[1].target]: { s: "verified", n: 1, t: 1 } };
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await expect(rowOf(page, rows[1].key).locator(".nearest-community-slot")).toContainText("Needs a second check");
    const never = rowOf(page, rows[0].key);
    await expect(never.locator(".nearest-community-slot")).not.toContainText("Not checked yet");
    await expect(never).not.toHaveClass(/is-high-value/);
    await expect(page.getByRole("button", { name: /Not checked yet/ })).toHaveCount(0);
  });

  test("a person with a coin sees Not checked yet again on a never-checked tree", async ({ page }) => {
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby");
    const rows = await firstFiveRows(page);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await expect(rowOf(page, rows[0].key).locator(".nearest-community-slot")).toContainText("Not checked yet");
  });

  test("Nearby rows carry the high-value cue, and a row loses it when the walker verifies the tree", async ({ page }) => {
    const rows = await openList(page);
    await test.step("rows for a never-checked and a verified-once tree carry a gold edge and say so, a confirmed one does not", async () => {
      const [never, once, confirmed, mine] = rows.map((r) => rowOf(page, r.key));
      await expect(never.locator(".nearest-community-slot")).toContainText("Not checked yet");
      await expect(once.locator(".nearest-community-slot")).toContainText("Needs a second check");
      await expect(once.locator(".nearest-community-slot")).toContainText("Verified by 1 person");
      // The row's spoken name reads on from the community count rather than contradicting it.
      await expect(page.getByRole("button", { name: /Verified by 1 person\s*\.\s*Needs a second check/ })).toHaveCount(1);
      await expect(page.getByRole("button", { name: /Not checked yet/ }).first()).toBeVisible();
      await expect(confirmed.locator(".nearest-community-slot")).toContainText("Verified by 2 people");
      await expect(confirmed.locator(".nearest-community-slot")).not.toContainText(/Not checked yet|Needs a second check/);
      for (const row of [never, once]) {
        await expect(row).toHaveClass(/is-high-value/);
        const look = await edge(row);
        // Quiet beside the category rail: a see-through hairline of the reward gold, and no glow.
        const gold = (await token(page, "c-reward")).match(/[\d.]+/g).slice(0, 3).join(",");
        const [r, g, b, a = 1] = (look.color.match(/[\d.]+/g) || []).map(Number);
        expect({ gold: [r, g, b].join(",") === gold, quiet: a > 0.2 && a < CARD_EDGE_ALPHA, hairline: look.hairline, glow: look.glow }, "a hairline gold edge with no glow").toEqual({ gold: true, quiet: true, hairline: true, glow: false });
      }
      await expect(confirmed).not.toHaveClass(/is-high-value/);
      expect(await edge(confirmed)).toBeNull();
      // A tree this walker verified is green instead: never both.
      await expect(mine).toHaveClass(/is-verified/);
      await expect(mine).not.toHaveClass(/is-high-value/);
      await expect(mine).not.toContainText(/Not checked yet|second check/);
      // A tree this walker reported a problem with is amber, never gold, and carries no high-value wording.
      const reported = rowOf(page, rows[4].key);
      await expect(reported).toHaveClass(/is-reported/);
      await expect(reported).not.toHaveClass(/is-high-value/);
      await expect(reported).not.toContainText(/Not checked yet|second check/);
      // The cue adds no height: the row is as tall as one with no cue.
      const heights = await Promise.all([never, once, confirmed].map(async (row) => (await row.boundingBox()).height));
      expect(Math.abs(heights[0] - heights[2])).toBeLessThan(1.5);
      expect(Math.abs(heights[1] - heights[2])).toBeLessThan(1.5);
    });
    await test.step("a row picks the cue up when the overlay arrives after the list, and loses it when the walker verifies the tree", async () => {
      const never = rowOf(page, rows[0].key);
      await expect(never).toHaveClass(/is-high-value/);
      await never.evaluate((el) => { el.dataset.sameNode = "1"; });
      await never.scrollIntoViewIfNeeded();
      await never.click();
      const toggle = page.locator("#inspectorBody .community-quiet-toggle");
      await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
      if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      await page.click("[data-action='community-report'][data-status='VERIFIED']");
      const after = rowOf(page, rows[0].key);
      await expect(after).toHaveClass(/is-verified/);
      await expect(after).not.toHaveClass(/is-high-value/);
      await expect(after.locator(".nearest-community-slot")).toContainText("Verified by you");
      await expect(after.locator(".nearest-community-slot")).not.toContainText("Not checked yet");
      // The next row still stands out.
      await expect(rowOf(page, rows[1].key)).toHaveClass(/is-high-value/);
    });
  });

  test("no row stands out before the community overlay has arrived, and a place row never does", async ({ page }) => {
    const rows = await openList(page, { loads: false });
    expect(await page.evaluate(() => communityOverlay.generatedAt)).toBe(0);
    for (const row of rows.slice(0, 3)) {
      await expect(rowOf(page, row.key)).not.toHaveClass(/is-high-value/);
      await expect(rowOf(page, row.key).locator(".nearest-community-slot")).not.toContainText(/Not checked yet|Needs a second check/);
    }
    await expect(page.locator("#inspectorBody .nearest-item.is-high-value")).toHaveCount(0);
  });

  test("a place row has no high-value cue even when nobody has checked it", async ({ page }) => {
    await mockOverlay(page).then((overlay) => { overlay.available = true; });
    await setup(page, "/nearby");
    await page.evaluate(({ lat, lon }) => {
      state.userLocation = { latitude: lat, longitude: lon, accuracy: 5, isDefault: false };
      state.overviewFilters = [];
      selectOverview();
    }, { lat: PLACE.lat, lon: PLACE.lon });
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    const place = page.locator(`#inspectorBody .nearest-item[data-overview-type="landmark"][data-overview-key="id:${PLACE.id}"]`);
    await expect(place).toBeVisible();
    await expect(place).not.toHaveClass(/is-high-value/);
    await expect(place.locator(".nearest-community-slot")).not.toContainText(/Not checked yet|Needs a second check/);
    await expect(page.locator("#inspectorBody .nearest-item[data-overview-type='tree'].is-high-value").first()).toBeAttached();
  });

  async function openTreePage(page, key) {
    // click() scrolls the row into view itself and retries if the list re-renders under it.
    await rowOf(page, key).click();
    await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
  }

  test("tapping a cued tree shows a gold check card that says what a check earns, and verifying removes both", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const rows = await openList(page);
    await openTreePage(page, rows[0].key);
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveClass(/community-check-high-value/);
    // The walker is at the tree here, so the sentence drops the walking instruction.
    await expect(card).toContainText("Be the first to check this tree: earn +2. One more once another person confirms.");
    expect(await isGoldEdge(page, await card.evaluate((el) => getComputedStyle(el).borderTopColor)), "the card has the gold edge").toBe(true);
    // The sentence sits right under Verify at the top of the card. (The "You're here" arrival line above the card can push it to the fold of the sheet, so it is the sentence's place that is asserted, not its being on screen unscrolled.)
    const [verifyBox, noteBox, cardBox] = await Promise.all([card.locator("[data-action='community-report'][data-status='VERIFIED']").first().boundingBox(), card.locator(".community-high-value-note").boundingBox(), card.boundingBox()]);
    expect(noteBox.y - (verifyBox.y + verifyBox.height), "the sentence sits directly under Verify").toBeLessThanOrEqual(24);
    expect(noteBox.y - cardBox.y, "and near the top of the card").toBeLessThanOrEqual(200);
    await card.locator(".community-high-value-note").scrollIntoViewIfNeeded();
    await expect(card.locator(".community-high-value-note")).toBeInViewport({ ratio: 1 });
    const toggle = page.locator("#inspectorBody .community-quiet-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(rowOf(page, rows[0].key)).toHaveClass(/is-verified/);
    await openTreePage(page, rows[0].key);
    await expect(page.locator("#inspectorBody .community-check").first()).not.toHaveClass(/community-check-high-value/);
    await expect(page.locator("#inspectorBody .community-high-value-note")).toHaveCount(0);
  });

  test("with reduced motion Verify is still, and an unchecked tree's card promises two coins", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const rows = await openList(page);
    await openTreePage(page, rows[0].key);
    await test.step("with reduced motion nothing animates on Verify, and its edge stays", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "near");
      await waitForUiToSettle(page);
      const state = await page.locator("#inspectorBody .community-check .community-verify").evaluate((el) => ({
        sheen: getComputedStyle(el, "::before").animationName, ring: getComputedStyle(el, "::after").animationName, hint: el.classList.contains("community-verify-hint"), edge: getComputedStyle(el).borderTopColor,
      }));
      expect(state).toMatchObject({ sheen: "none", ring: "none", hint: false });
      expect(state.edge, "the darker green edge stays").toBe(await renderedColor(page, "var(--verified-green)"));
      // Even with the cue's class forced on, reduced motion leaves the button still.
      const forced = await page.locator("#inspectorBody .community-check .community-verify").evaluate((el) => {
        el.classList.add("community-verify-hint");
        return { sheen: getComputedStyle(el, "::before").animationName, ring: getComputedStyle(el, "::after").animationName };
      });
      expect(forced).toEqual({ sheen: "none", ring: "none" });
    });
    await test.step("an unchecked tree invites the first check and promises two coins, while the total rises by the verify coin at once; a checked one does not", async () => {
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card.locator(".community-high-value-note")).toContainText("Be the first to check this tree");
      await expect(card.locator(".community-high-value-note")).toContainText("earn +2");
      const pill = page.locator("#navPoints .nav-points-num");
      await expect(pill).toHaveText(/^\d+$/);
      const before = Number((await pill.textContent()).trim());
      // The walker is at the tree, so the card is open already: there is no folded row to unfold.
      await expect(card).toHaveAttribute("data-tier", "near");
      await expect(page.locator("#inspectorBody .community-quiet-toggle")).toBeHidden();
      await page.click("[data-action='community-report'][data-status='VERIFIED']");
      await expect(rowOf(page, rows[0].key)).toHaveClass(/is-verified/);
      // The optimistic total is the verify coin only: the first-check coin is paid when the server says who was first.
      await expect(pill).toHaveText(String(before + 1));
      // A tree someone has already checked carries no invitation.
      await openTreePage(page, rows[1].key);
      await expect(page.locator("#inspectorBody .community-check").first()).not.toContainText("Be the first to check this tree");
    });
  });

  test("a tree page already open picks up the gold card when the overlay arrives", async ({ page }) => {
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toBeAttached();
    await expect(card).not.toHaveClass(/community-check-high-value/);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await expect(card).toHaveClass(/community-check-high-value/);
    await expect(card).toContainText("Be the first to check this tree: earn +2. One more once another person confirms.");
  });

  test("a hovered gold row keeps its own border clear so the ring is not tinted", { tag: "@desktop" }, async ({ page }) => {
    const rows = await openList(page);
    const never = rowOf(page, rows[0].key);
    await expect(never).toHaveClass(/is-high-value/);
    await never.scrollIntoViewIfNeeded();
    await never.hover();
    await expect.poll(() => never.evaluate((el) => el.matches(":hover"))).toBe(true);
    expect(await never.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(await transparent(page));
  });

  for (const [name, entries, chip, label, words] of [
    ["unchecked", {}, "+3", "earn up to 3 coins", "Be the first to check this tree: earn +2. One more once another person confirms."],
    ["verified once", { "tree:17338": { s: "verified", n: 1, t: 1 } }, "+2", "earn 2 coins", "Checked by one person. Earn +2."],
  ]) {
    test(`far away at 320 px the folded ${name} card shows only the most it could earn, and the sentence once opened`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      const overlay = await mockOverlay(page);
      overlay.entries = entries;
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveClass(/community-check-high-value/);
      const toggle = card.locator(".community-quiet-toggle");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const chipEl = toggle.locator(".community-high-value-lead .community-points-chip");
      await chipEl.scrollIntoViewIfNeeded();
      await expect(chipEl).toHaveText(chip);
      await expect(chipEl).toHaveAttribute("aria-label", label);
      await expect(chipEl).toBeInViewport({ ratio: 1 });
      await expect(toggle).not.toContainText(/Be the first to check|Checked by one person|coins need you/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      // Opened (still far away), the plain sentence leads the open body.
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      const sentence = card.locator(".community-verify-note");
      await expect(sentence).toBeVisible();
      await expect(sentence).toHaveText(words);
      await sentence.scrollIntoViewIfNeeded();
      await expect(sentence).toBeVisible();
      // The quiet row above already says how far it is and to walk within 10 m, so the bottom note adds nothing.
      await expect(toggle.locator("[data-community-sub] .community-sub-line").nth(1)).toHaveText("Walk within 10m to verify");
      await expect(card.locator(".community-range")).toBeHidden();
    });
  }

  // Geometry of the folded far card at a width (the title row, the distance and the walking row); the word "coins" counts as shown only with a real box.
  async function foldedRow(page, width) {
    await page.setViewportSize({ width, height: 740 });
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby#tree=r17338");
    const toggle = page.locator("#inspectorBody .community-check").first().locator(".community-quiet-toggle");
    const chip = toggle.locator(".community-high-value-lead .community-points-chip");
    await chip.scrollIntoViewIfNeeded();
    await expect(chip).toHaveAttribute("aria-label", "earn up to 3 coins");
    return toggle.evaluate((el) => {
      const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      const titleNode = el.querySelector(".community-quiet-title");
      const range = document.createRange();
      range.selectNodeContents(titleNode);
      const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4))).size;
      const subLines = [...el.querySelectorAll("[data-community-sub] .community-sub-line")].map(rect);
      return {
        title: rect(titleNode), titleLines: lines,
        chip: rect(el.querySelector(".community-high-value-lead .community-points-chip")),
        // The copy column runs from the title's left edge to the chevron (the copy wrapper itself has no box of its own).
        copy: (() => { const c = el.querySelector(".community-quiet-chevron").getBoundingClientRect(); const l = titleNode.getBoundingClientRect().left; return { left: l, right: c.left - 8, width: c.left - 8 - l }; })(),
        tile: rect(el.querySelector(".community-head-icon")),
        toggle: rect(el),
        sub: subLines,
        fits: document.documentElement.scrollWidth <= window.innerWidth,
      };
    });
  }

  // The walking hint is its own row: wider than the copy column, starting at the shield tile's left edge, with room above and below.
  function expectWalkRow(row) {
    const walk = row.sub[1];
    expect(walk.width, "the hint spans past the copy column").toBeGreaterThan(row.copy.width);
    expect(Math.abs(walk.left - row.tile.left), "the hint starts under the shield tile").toBeLessThanOrEqual(1);
    expect(walk.left).toBeLessThan(row.title.left - 20);
    expect(walk.top - row.sub[0].bottom, "room above the hint").toBeGreaterThanOrEqual(19);
    expect(row.toggle.bottom - walk.bottom, "room below the hint").toBeGreaterThanOrEqual(11);
    expect(walk.top, "below the tile").toBeGreaterThanOrEqual(row.tile.bottom - 1);
  }

  test("far away the folded gold card puts the chip on the title row, moves the chip under the title only when the copy is narrow, and gives the walking hint its own full-width row", async ({ page }) => {
    const roomy = await foldedRow(page, 430);
    expect(roomy.copy.width, "a roomy copy column").toBeGreaterThanOrEqual(240);
    expect(roomy.chip.left).toBeGreaterThanOrEqual(roomy.title.right - 1);
    expect(Math.abs((roomy.chip.top + roomy.chip.bottom) / 2 - (roomy.title.top + roomy.title.bottom) / 2)).toBeLessThanOrEqual(4);
    // The distance sits under the title in the copy column; the chip's box stays inside the title row, clear of the distance.
    expect(roomy.sub[0].top).toBeGreaterThanOrEqual(roomy.title.bottom - 1);
    expect(roomy.sub[0].top).toBeGreaterThanOrEqual(roomy.chip.bottom - 1);
    expect(Math.abs(roomy.sub[0].left - roomy.title.left)).toBeLessThanOrEqual(1);
    expectWalkRow(roomy);
    expect(roomy.fits).toBe(true);

    const narrow = await foldedRow(page, 320);
    expect(narrow.copy.width, "a narrow copy column").toBeLessThan(240);
    expect(narrow.chip.right, "the chip stays inside the copy").toBeLessThanOrEqual(narrow.copy.right + 1);
    // With under 12.4em (about 198px at default text size) of copy the chip takes its own row under a one-line title instead of squeezing it.
    // Judged by width, not by a glyph-dependent line count: the title ends inside the copy column.
    expect(narrow.title.right, "the title stays inside the copy column").toBeLessThanOrEqual(narrow.copy.right + 1);
    expect(narrow.chip.top).toBeGreaterThanOrEqual(narrow.title.bottom - 1);
    expect(narrow.sub[0].top).toBeGreaterThanOrEqual(narrow.chip.bottom - 1);
    expectWalkRow(narrow);
    expect(narrow.fits).toBe(true);
  });

  test("far away at 360 px the folded gold card keeps the whole chip beside the title", async ({ page }) => {
    const row = await foldedRow(page, 360);
    expect(row.chip.left).toBeGreaterThanOrEqual(row.title.right - 1);
    expect(row.chip.right).toBeLessThanOrEqual(row.copy.right + 1);
    expect(row.chip.height).toBeGreaterThanOrEqual(26);
    // The chip is centred on the title block whether the title wraps to one line or two (a two-line title is about one line taller, so allow half a line and a little).
    expect(Math.abs((row.chip.top + row.chip.bottom) / 2 - (row.title.top + row.title.bottom) / 2)).toBeLessThanOrEqual(row.title.height / 2 + 2);
    expect(row.sub[0].top).toBeGreaterThanOrEqual(row.title.bottom - 1);
    expectWalkRow(row);
    expect(row.fits).toBe(true);
  });

  const cardLook = (card) => card.evaluate((el) => {
    const style = getComputedStyle(el);
    const root = getComputedStyle(document.documentElement);
    // The halo and the gold edge are drawn in the reward tokens' own channels (the shadow is read back as rgba(r, g, b, a)).
    return { glow: style.boxShadow.includes(root.getPropertyValue("--c-reward-halo-rgb").trim()), ring: style.boxShadow.includes(root.getPropertyValue("--c-reward-rgb").trim()), left: parseFloat(style.paddingLeft), top: parseFloat(style.paddingTop), bottom: parseFloat(style.paddingBottom), overflowX: document.documentElement.scrollWidth > window.innerWidth };
  });

  test("the high-value check card carries the map pin's ring and glow, and roomier padding; other cards do not", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 844 });
    const rows = await openList(page);
    await openTreePage(page, rows[0].key);
    const gold = await cardLook(page.locator("#inspectorBody .community-check").first());
    expect(gold).toMatchObject({ glow: true, ring: true, left: 16, overflowX: false });
    expect(gold.top, "the top keeps its padding so Verify stays in reach in a short window").toBe(12);
    expect(gold.bottom).toBe(16);
    await page.goBack();
    await openTreePage(page, rows[2].key);
    const plain = await cardLook(page.locator("#inspectorBody .community-check").first());
    expect(plain).toMatchObject({ glow: false, ring: false, left: 12 });
    expect(plain.bottom).toBeLessThan(16);
  });

  test("the glow is on the folded far card too, and on the card with no location", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-tier", "far");
    expect(await cardLook(card)).toMatchObject({ glow: true, ring: true, left: 16, overflowX: false });
    await card.locator(".community-quiet-toggle").click();
    await waitForUiToSettle(page);
    expect(await cardLook(card)).toMatchObject({ glow: true, ring: true, left: 16, overflowX: false });
  });

  test("a confirmed far card has no glow, and an adventure card keeps the gold ring", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const overlay = await mockOverlay(page);
    overlay.entries = { "tree:17338": { s: "confirmed", n: 2, t: 1 } };
    overlay.available = true;
    await setup(page, "/nearby#tree=r17338");
    expect(await cardLook(page.locator("#inspectorBody .community-check").first())).toMatchObject({ glow: false, ring: false });
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: Date.now() })));
    overlay.entries = {};
    await page.reload();
    await page.waitForFunction(() => state.selected && state.selected.type === "tree" && communityOverlay.generatedAt > 0);
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-adventure", "1");
    expect(await cardLook(card)).toMatchObject({ glow: true, ring: true });
  });

  // Measured: the open tree's pin gains about 60 to 70 gold pixels at desktop dpr (its ring sits further out than a map pin's, so fewer fall in the band), plain 0; the bar is about half.
  const SELECTED_GLOW_GAIN = 30;
  // Gold pixels around the pin of the tree that is open (drawn on the overlay canvas, larger than a map pin).
  const goldAroundSelected = (page) => page.evaluate(() => {
    const ctx = els.overlayCanvas.getContext("2d");
    const dpr = pixelRatio();
    const scale = state.canvasMotion.scale || 1;
    const toScreen = typeof worldToScreenForOverlay === "function" ? worldToScreenForOverlay : worldToScreen;
    const p = toScreen(state.selected.item.point);
    const R = MAP_PNG_ICON_SIZE * dpr * mapEmojiScale() * MAP_ICON_SCALE * selectedIconScale() * 0.32;
    const cx = p.x, cy = p.y - R * 1.3, reach = Math.ceil(R * 2.0);
    const side = Math.round(reach * 2 * scale);
    const data = ctx.getImageData(Math.round((cx - reach) * scale), Math.round((cy - reach) * scale), side, side).data;
    let gold = 0;
    for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
      const dist = Math.hypot(x / scale - reach, y / scale - reach);
      if (dist < R * 1.3 || dist > R * 2) continue;
      const i = (y * side + x) * 4;
      if (data[i] - data[i + 2] > 45 && data[i + 1] - data[i + 2] > 30 && data[i] > data[i + 1] - 6 && data[i + 3] > 200) gold += 1;
    }
    return gold;
  });

  test("the pin of the high-value tree that is open keeps its gold ring and glow, until the walker has reported on it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    await settleMapIconsAndDraw(page);
    await waitForUiToSettle(page);
    const plain = await goldAroundSelected(page);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldAroundSelected(page)) - plain).toBeGreaterThan(SELECTED_GLOW_GAIN);
    // Reporting on it ends the cue at once, even with the card still open.
    await page.evaluate(() => {
      const t = state.selected.item;
      communityWriteLocal({ ...communityReadLocal(), ["tree:" + (t.recordNumber ?? t.id)]: { id: "sel-1", status: "NOT_HERE", ts: Date.now() } });
      communityRefreshStatusSlots();
    });
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldAroundSelected(page)) - plain).toBeLessThan(NO_GAIN);
  });

  test("the open first-location adventure tree keeps the gold ring on its map pin, matching its gold card", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: Date.now() })));
    await page.goto("/nearby#tree=r17338");
    await page.reload();
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    await settleMapIconsAndDraw(page);
    await waitForUiToSettle(page);
    const plain = await goldAroundSelected(page);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await settleMapIconsAndDraw(page);
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-adventure", "1");
    await expect(card).toHaveClass(/community-check-high-value/);
    // The pin follows the card: both keep the gold ring (the sentence and chips stay off).
    await expect.poll(async () => (await goldAroundSelected(page)) - plain, "the adventure tree's pin is gold like its card").toBeGreaterThan(SELECTED_GLOW_GAIN);
  });

  test("a background refresh waits while a press is held on the card, then lands once it is idle", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route(OVERLAY_URL, async (route) => { await gate; await route.fulfill(json({ generatedAt: 1750000000000, entries: {} })); });
    await page.route(REPORT_URL, (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await card.locator(".community-quiet-toggle").click();
    await expect(card.locator(".community-quiet-toggle")).toHaveAttribute("aria-expanded", "true");
    await waitForUiToSettle(page);
    const verify = card.locator(".community-verify");
    await verify.hover();
    await page.mouse.down();
    release();
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    // The positive signal that the refresh was tried and held back: the app's deferred-refresh retry timer fires
    // (a new handle replaces the first) and re-arms because the card is still pressed. No frame counting.
    await page.waitForFunction(() => {
      if (communityRefreshRetry == null) return false;
      window.__heldRetryFirst = window.__heldRetryFirst ?? communityRefreshRetry;
      return communityRefreshRetry !== window.__heldRetryFirst;
    }, null, { polling: 100 });
    await expect(card, "held back while the press is down").not.toHaveClass(/community-check-high-value/);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    // Releasing off the button leaves focus on it, and a card holding the walker's focus waits for them. Tapping
    // plain text on the page, outside the card, is what makes it idle. A small element: the sheet is scrolled down by
    // now, and a retried click on the top edge of the tall page scrolls that edge under the sheet's handle for good.
    await page.locator("#inspectorBody .tree-photos h3").click();
    await expect(card, "applied once the card is idle").toHaveClass(/community-check-high-value/);
  });

  test("under forced colours the high-value card and its Verify button keep solid system-colour borders", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await page.setViewportSize({ width: 390, height: 844 });
    const rows = await openList(page);
    await openTreePage(page, rows[0].key);
    await test.step("under forced colours the card keeps a solid, visible border in a system colour", async () => {
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveClass(/community-check-high-value/);
      const border = await card.evaluate((el) => { const st = getComputedStyle(el); return { color: st.borderTopColor, style: st.borderTopStyle, width: parseFloat(st.borderTopWidth) }; });
      expect(border.style).toBe("solid");
      expect(border.width).toBeGreaterThan(0);
      expect(border.color, "a system colour, not the gold").not.toMatch(/197, 139, 0/);
      expect(Number((border.color.match(/[\d.]+/g) || [])[3] ?? 1), "the border is visible, not transparent").toBeGreaterThan(0);
    });
    await test.step("under forced colours Verify keeps a solid border that is a system colour", async () => {
      const edge = await page.locator("#inspectorBody .community-check .community-verify").evaluate((el) => ({ color: getComputedStyle(el).borderTopColor, style: getComputedStyle(el).borderTopStyle, width: parseFloat(getComputedStyle(el).borderTopWidth) }));
      expect(edge.style).toBe("solid");
      expect(edge.width).toBeGreaterThan(0);
      // A forced system colour (the page's own tokens are overridden too, so the brand green cannot be read back here).
      // Under forced colours Chromium resolves this button's edge to the Highlight system colour (it was ButtonText before the
      // card's emphasised edge); any of the three is a system colour and so passes.
      expect([await renderedColor(page, "ButtonText"), await renderedColor(page, "CanvasText"), await renderedColor(page, "Highlight")], "a system colour, not the brand green").toContain(edge.color);
    });
  });

  test("snapshot: map, selected high-value tree pin with its check card", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    await settleMapIconsAndDraw(page);
    await waitForUiToSettle(page);
    const plain = await goldAroundSelected(page);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldAroundSelected(page)) - plain).toBeGreaterThan(SELECTED_GLOW_GAIN);
    await expect(page.locator("#inspectorBody .community-check").first()).toHaveClass(/community-check-high-value/);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-selected-high-value-pin.png", { fullPage: false });
  });

  test("a verified-once tree's card says one person has checked it and that a check earns 2 coins", async ({ page }) => {
    const rows = await openList(page);
    await openTreePage(page, rows[1].key);
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveClass(/community-check-high-value/);
    await expect(card).toContainText("Checked by one person. Earn +2.");
  });

  test("starting the adventure takes the row's cue off, and a confirmed tree's card has no gold edge", async ({ page }) => {
    const rows = await openList(page);
    await test.step("starting the first-location adventure takes the cue off an already rendered row at once", async () => {
      await expect(rowOf(page, rows[0].key)).toHaveClass(/is-high-value/);
      await page.evaluate((target) => treeAdventureWrite(TREE_ADVENTURE_ACTIVE_KEY, { target, shownAt: Date.now() }), rows[0].target);
      await expect(rowOf(page, rows[0].key)).not.toHaveClass(/is-high-value/);
      await expect(rowOf(page, rows[0].key).locator(".nearest-community-slot")).not.toContainText("Not checked yet");
    });
    await test.step("a confirmed tree's card has no gold edge and says it has been verified", async () => {
      await openTreePage(page, rows[2].key);
      await expect(page.locator("#inspectorBody .community-check").first()).not.toHaveClass(/community-check-high-value/);
      await expect(page.locator("#inspectorBody .community-check").first()).toContainText("Already verified. You can still earn +2.");
    });
  });

  for (const [which, index, words, name] of [
    ["not checked yet", 0, "Be the first to check this tree: earn +2. One more once another person confirms.", "tree-detail-high-value-unchecked.png"],
    ["needs a second check", 1, "Checked by one person. Earn +2.", "tree-detail-high-value-second.png"],
  ]) {
    test(`snapshot: tree detail, high-value check card, near (${which})`, async ({ page }) => {
      await page.clock.setFixedTime(FROZEN_NOW);
      const rows = await openList(page);
      await openTreePage(page, rows[index].key);
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveClass(/community-check-high-value/);
      await expect(card).toContainText(words);
      await expect(card).toHaveAttribute("data-tier", "near");
      // The "Here" pill says it, so the card does not repeat "You're within 10m of this tree" beneath it.
      await expect(page.locator("#inspectorBody [data-live-field='distance']")).toHaveText(/^Here\s*$/);
      await expect(card.locator(".community-range")).not.toContainText("within 10m of this tree");
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(name, { fullPage: false });
    });
  }

  test("the first-location adventure tree's card has the gold edge but no sentence, and the range note is its only points figure", async ({ page }) => {
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: Date.now() })));
    await page.goto("/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-adventure", "1");
    await expect(card).toHaveClass(/community-check-high-value/);
    await expect(card.locator(".community-high-value-note, .community-high-value-lead")).toHaveCount(0);
    const text = await card.evaluate((el) => el.textContent);
    await expect(card.locator(".points-earn"), "exactly one coins figure, in the range note").toHaveCount(1);
    await expect(card.locator(".community-range .points-earn")).toHaveCount(1);
    // Far from the tree the one figure is the zone's 0; the +10 shows once the walker is within 10 m (unit-tested).
    expect(text).not.toContain("once another person confirms");
  });

  test("an open adventure card keeps its gold edge and no sentence when the overlay arrives afterwards", async ({ page }) => {
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: Date.now() })));
    await page.goto("/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-adventure", "1");
    overlay.available = true;
    const overlayLoaded = page.waitForResponse(OVERLAY_URL);
    await page.evaluate(() => communityLoadOverlay());
    await overlayLoaded;
    await waitForUiToSettle(page);
    await expect(card).toHaveClass(/community-check-high-value/);
    await expect(card).toHaveAttribute("data-hv", "unchecked");
    await expect(card).toHaveAttribute("data-adventure", "1");
    await expect(card.locator(".community-high-value-note")).toHaveCount(0);
    await expect(card.locator(".community-high-value-lead")).toHaveCount(0);
    // Far from the tree the one points figure is the range note's "Worth ..." line; it must survive the refresh.
    await expect(card).toContainText(/Worth .* when you're within 10m/);
  });

  test("at 200% text on a 360 px phone the sentence is never cut and Verify can be reached", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const rows = await openList(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await openTreePage(page, rows[0].key);
    const card = page.locator("#inspectorBody .community-check").first();
    if ((await card.locator(".community-quiet-toggle").getAttribute("aria-expanded")) === "false" && await card.locator(".community-quiet-toggle").isVisible()) await card.locator(".community-quiet-toggle").click();
    const note = card.locator(".community-verify-note");
    const verify = card.locator(".community-verify");
    await verify.scrollIntoViewIfNeeded();
    await expect(verify).toBeInViewport();
    await expect(note).toBeVisible();
    // The sentence sits under Verify and lies wholly inside the card's body even at double text size, never cut by it.
    expect(await note.evaluate((el) => el.getBoundingClientRect().bottom <= el.closest(".community-body").getBoundingClientRect().bottom + 1)).toBe(true);
    expect(await note.evaluate((el, v) => el.getBoundingClientRect().top >= v.getBoundingClientRect().bottom - 1, await verify.elementHandle())).toBe(true);
  });

  test("snapshot: tree detail, high-value check card, far folded (not checked yet)", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-tier", "far");
    await expect(card.locator(".community-quiet-toggle")).toHaveAttribute("aria-expanded", "false");
    const lead = card.locator(".community-high-value-lead .community-points-chip");
    await lead.scrollIntoViewIfNeeded();
    await expect(lead).toHaveText("+3");
    await expect(lead).toBeInViewport({ ratio: 1 });
    await expect(card.locator(".community-quiet-toggle [data-community-sub] .community-sub-line")).toHaveCount(2);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-high-value-far-folded.png", { fullPage: false });
  });

  for (const [width, name, title] of [[430, "roomy", "tree-detail-high-value-far-folded-roomy.png"], [360, "narrow phone", "tree-detail-high-value-far-folded-narrow.png"]]) {
    test(`snapshot: tree detail, high-value check card, far folded (${name})`, async ({ page }) => {
      await page.clock.setFixedTime(FROZEN_NOW);
      await page.setViewportSize({ width, height: 640 });
      await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
      const overlay = await mockOverlay(page);
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveAttribute("data-tier", "far");
      await expect(card.locator(".community-quiet-toggle")).toHaveAttribute("aria-expanded", "false");
      const lead = card.locator(".community-high-value-lead .community-points-chip");
      await expect(lead).toHaveText("+3");
      await waitForUiToSettle(page);
      await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(lead).toBeInViewport({ ratio: 1 });
      const titleLines = await card.locator(".community-quiet-title").evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4))).size;
      });
      if (width === 430) expect(titleLines, "a one-line title with a wide margin").toBe(1);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(title, { fullPage: false });
    });
  }

  test("snapshot: map, high-value cluster glow", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const { picks } = await openScene(page, { entries: roles });
    await expectPicksAreLoneMarkers(page, picks);
    await page.waitForFunction(() => buildActiveMapMarkers(worldToScreen).some((m) => m.items.length > 1 && clusterHasHighValueTree(m)));
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-high-value-cluster-glow.png", { fullPage: false });
  });

  // Dark twins of the two map scenes above: the same framed trees and overlay, on the dark map with its dimmed-white pin heads. The
  // gold gain is a light-ground measure, so the scene is judged by what is framed and by the pins being drawn.
  test.describe("dark", () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("ff-theme", "dark"));
    });
    const expectFramed = async (page, picks) => {
      expect(await page.evaluate(() => document.documentElement.dataset.theme), "the dark theme is applied").toBe("dark");
      await expectPicksAreLoneMarkers(page, picks);
    };

    test("snapshot: dark, map, high-value and confirmed tree pins", async ({ page }) => {
      await page.clock.setFixedTime(FROZEN_NOW);
      const { picks } = await openScene(page, { entries: roles });
      await expectFramed(page, picks);
      // The overlay has reached the map: the second pin is verified once and the third is community-confirmed.
      await page.waitForFunction(() => communityOverlay.generatedAt > 0);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expectDimmedPinHeads(page, "the lone tree pins are drawn on the dark map");
      await expect(page).toHaveScreenshot("dark-map-high-value-glow.png", { fullPage: false });
    });

    test("snapshot: dark, map, high-value cluster glow", async ({ page }) => {
      await page.clock.setFixedTime(FROZEN_NOW);
      const { picks } = await openScene(page, { entries: roles });
      await expectFramed(page, picks);
      await page.waitForFunction(() => buildActiveMapMarkers(worldToScreen).some((m) => m.items.length > 1 && clusterHasHighValueTree(m)));
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expectDimmedPinHeads(page, "the pins and the group are drawn on the dark map");
      await expect(page).toHaveScreenshot("dark-map-high-value-cluster-glow.png", { fullPage: false });
    });
  });

  const verifyEdge = (page) => page.locator("#inspectorBody .community-check .community-verify").evaluate((el) => {
    const style = getComputedStyle(el);
    return { color: style.borderTopColor, width: style.borderTopWidth, shadow: style.boxShadow, height: Math.round(el.getBoundingClientRect().height) };
  });

  test("every Verify button has the darker green edge, on an ordinary card and a high-value one alike", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const rows = await openList(page);
    await openTreePage(page, rows[0].key);
    const gold = await verifyEdge(page);
    await page.goBack();
    await openTreePage(page, rows[2].key);
    const plain = await verifyEdge(page);
    const green = await renderedColor(page, "var(--verified-green)");
    for (const edge of [gold, plain]) {
      expect(edge.color).toBe(green);
      expect(parseFloat(edge.width), "a visible edge").toBeGreaterThan(0);
      expect(edge.shadow).toContain(green);
    }
    expect(gold.width, "the same edge on a high-value card").toBe(plain.width);
    expect(gold.height, "the edge adds no height").toBe(plain.height);
  });

  test.describe("the glint on Verify", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });
    const glint = (page) => page.locator("#inspectorBody .community-check .community-verify").evaluate((el) => getComputedStyle(el, "::before").animationName);

    // The walker arrives at the open tree, as in the check-proximity journeys, and the card wakes up near.
    const arriveAt = async (page, context, entries) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const overlay = await mockOverlay(page);
      overlay.entries = entries;
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveAttribute("data-tier", "far");
      const spot = await page.evaluate(() => ({ latitude: state.selected.item.latitude + 5 / 111320, longitude: state.selected.item.longitude, accuracy: 5 }));
      await context.setGeolocation(spot);
      await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
      await expect(card).toHaveAttribute("data-tier", "near");
      return card;
    };

    test("plays on a high-value tree in range", async ({ page, context }) => {
      const card = await arriveAt(page, context, {});
      await expect(card).toHaveClass(/community-check-high-value/);
      await expect(card.locator(".community-verify")).toHaveClass(/community-verify-hint/);
      expect(await glint(page)).toBe("community-verify-sheen");
    });

    test("never on an ordinary tree in range, which keeps the ring cue only", async ({ page, context }) => {
      const card = await arriveAt(page, context, { "tree:17338": { s: "confirmed", n: 2, t: 1 } });
      await expect(card).not.toHaveClass(/community-check-high-value/);
      await expect(card.locator(".community-verify")).toHaveClass(/community-verify-hint/);
      expect(await glint(page)).toBe("none");
    });

    test("is not there while the walker is still far away", async ({ page }) => {
      const overlay = await mockOverlay(page);
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveAttribute("data-tier", "far");
      await card.locator(".community-quiet-toggle").click();
      await waitForUiToSettle(page);
      expect(await glint(page)).toBe("none");
      await expect(page.locator("#inspectorBody .community-check .community-verify")).not.toHaveClass(/community-verify-hint/);
    });
  });

  test.describe("verifying a high-value tree", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });
    test("its header folds away over a few frames, not in one step", async ({ page, context }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const overlay = await mockOverlay(page);
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const spot = await page.evaluate(() => ({ latitude: state.selected.item.latitude + 5 / 111320, longitude: state.selected.item.longitude, accuracy: 5 }));
      await context.setGeolocation(spot);
      await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6, spot);
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveAttribute("data-tier", "near");
      await expect(card).toHaveClass(/community-check-high-value/);
      await waitForUiToSettle(page);
      // Sample the open header's height every frame, starting before the answer is written.
      await page.evaluate(() => {
        window.__heights = [];
        const head = document.querySelector("#inspectorBody .community-check .community-head");
        const tick = () => { window.__heights.push(head.getBoundingClientRect().height); if (window.__heights.length < 60) requestAnimationFrame(tick); };
        tick();
      });
      await page.evaluate(() => {
        const t = state.selected.item;
        communityWriteLocal({ ...communityReadLocal(), ["tree:" + (t.recordNumber ?? t.id)]: { id: "sample-1", status: "VERIFIED", ts: Date.now() } });
        communityRefreshStatusSlots();
      });
      await page.waitForFunction(() => window.__heights.length >= 60);
      const heights = await page.evaluate(() => window.__heights);
      const drops = heights.slice(1).map((h, i) => heights[i] - h);
      expect(Math.min(...drops), "never grows").toBeGreaterThanOrEqual(-0.5);
      expect(heights[heights.length - 1], "ends folded").toBeLessThan(2);
      expect(heights.some((h) => h > 2 && h < heights[0] - 2), "passes through intermediate heights").toBe(true);
    });
  });

  test("a verify made on another device clears the cue on the row and the open card", async ({ page }) => {
    const rows = await openList(page);
    await openTreePage(page, rows[0].key);
    await expect(page.locator("#inspectorBody .community-check").first()).toHaveClass(/community-check-high-value/);
    await page.route(/\/api\/community\/overlay\?me=.*list=1/, (route) => route.fulfill(json({ generatedAt: 1, reports: [{ id: "remote-report-0001", kind: "tree", target: rows[0].target, status: "VERIFIED", ts: Date.now(), outcome: "pending" }] })));
    await page.evaluate(() => communityRefreshLog());
    await expect(page.locator("#inspectorBody .community-check").first()).not.toHaveClass(/community-check-high-value/);
    expect(await page.evaluate((target) => communityTreeHighValue(state.trees.find((t) => communityTreeTarget(t) === target)), rows[0].target)).toBe("");
    await page.goBack();
    await expect(rowOf(page, rows[0].key)).not.toHaveClass(/is-high-value/);
  });

  for (const [title, name, build] of [
    ["snapshot: tree detail, high-value check card, far opened (not checked yet)", "tree-detail-high-value-far-opened.png", { entries: {} }],
    ["snapshot: tree detail, high-value check card, far opened (needs a second check)", "tree-detail-high-value-far-opened-second.png", { entries: { "tree:17338": { s: "verified", n: 1, t: 1 } } }],
    ["snapshot: tree detail, confirmed check card, far opened (no cue)", "tree-detail-confirmed-far-opened.png", { entries: { "tree:17338": { s: "confirmed", n: 2, t: 1 } }, plain: "Already verified. You can still earn +2." }],
    ["snapshot: tree detail, check card for a tree with disagreeing reports, far opened (being reviewed, no cue)", "tree-detail-being-reviewed-far-opened.png", { entries: {}, conflicts: ["tree:17338"], plain: "Being reviewed" }],
  ]) {
    test(title, async ({ page }) => {
      await page.clock.setFixedTime(FROZEN_NOW);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
      const overlay = await mockOverlay(page);
      overlay.entries = build.entries;
      overlay.conflicts = build.conflicts;
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveAttribute("data-tier", "far");
      if (build.plain) await expect(card).not.toHaveClass(/community-check-high-value/);
      await card.locator(".community-quiet-toggle").click();
      const sentence = card.locator(".community-verify-note");
      await expect(sentence).toBeVisible();
      if (build.plain) await expect(sentence).toHaveText(build.plain);
      await sentence.scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(name, { fullPage: false });
    });
  }

  test.describe("with no location", () => {
    test.use({ geolocation: undefined, permissions: [] });
    test("snapshot: tree detail, high-value check card, no location (not checked yet)", async ({ page }) => {
      await page.clock.setFixedTime(FROZEN_NOW);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
      const overlay = await mockOverlay(page);
      overlay.available = true;
      await setup(page, "/nearby#tree=r17338");
      const card = page.locator("#inspectorBody .community-check").first();
      await expect(card).toHaveClass(/community-check-high-value/);
      await card.locator(".community-quiet-toggle").click();
      await expect(card.locator(".community-range")).toContainText("Turn on location. Walk within 10m to earn coins.");
      await expect(card.locator(".community-verify-note")).toBeVisible();
      await card.locator(".community-verify-note").scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("tree-detail-high-value-no-location.png", { fullPage: false });
    });
  });

  test("snapshot: tree detail, high-value check card, far folded (verified once)", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.entries = { "tree:17338": { s: "verified", n: 1, t: 1 } };
    overlay.available = true;
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-tier", "far");
    await expect(card.locator(".community-quiet-toggle")).toHaveAttribute("aria-expanded", "false");
    const chipEl = card.locator(".community-high-value-lead .community-points-chip");
    await chipEl.scrollIntoViewIfNeeded();
    await expect(chipEl).toHaveText("+2");
    await expect(card.locator(".community-quiet-toggle [data-community-sub] .community-sub-line")).toHaveCount(2);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-high-value-far-folded-second.png", { fullPage: false });
  });

  test("snapshot: tree detail, confirmed tree check card, far folded (no cue)", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.entries = { "tree:17338": { s: "confirmed", n: 2, t: 1 } };
    overlay.available = true;
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-tier", "far");
    await expect(card).not.toHaveClass(/community-check-high-value/);
    await expect(card.locator(".community-high-value-lead")).toHaveCount(0);
    await expect(card.locator(".community-high-value-note")).toBeHidden();
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".community-quiet-toggle [data-community-sub] .community-sub-line")).toHaveCount(2);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-confirmed-far-folded.png", { fullPage: false });
  });

  test("the adventure tree's check card reads like the Nearby cue: heading, age, no pill or coins lead", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: 1 })));
    await page.goto("/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-adventure", "1");
    await expect(card.getByText("A tree worth finding").first()).toBeVisible();
    await expect(card.getByText("Help check this tree")).toHaveCount(0);
    await expect(card.getByText(/years old|null|NaN/)).toHaveCount(0);
    await page.evaluate(() => showTreeDetails({ ...state.selected.item, girthMetres: 4 }, null, "Tree record"));
    const withGirth = page.locator("#inspectorBody .community-check").first();
    await expect(withGirth).toHaveAttribute("data-adventure", "1");
    await expect(withGirth.getByText(/^About \d+ years old$/).first()).toBeVisible();
    await expect(withGirth.getByText("Tap to find out more")).toHaveCount(0);
    await expect(withGirth.locator(".community-high-value-lead, .community-high-value-note")).toHaveCount(0);
  });

  test("at the adventure tree the placeholder in the usual slot and the card heading both say a tree worth finding", async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: 1 })));
    await page.goto("/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    const spot = await page.evaluate(() => ({ latitude: state.selected.item.latitude + 5 / 111320, longitude: state.selected.item.longitude, accuracy: 5 }));
    await context.setGeolocation(spot);
    await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-tier", "near");
    await expect(card).toHaveAttribute("data-adventure", "1");
    const placeholder = page.locator("#inspectorBody .community-placeholder");
    await expect(placeholder.locator(".community-quiet-title")).toHaveText("A tree worth finding");
    await expect(placeholder.getByText("Help check this tree")).toHaveCount(0);
    await expect(card.locator(".community-head .community-title")).toHaveText("A tree worth finding");
    await expect(page.locator("#inspectorBody").getByText("Tap to find out more")).toHaveCount(0);
    await expect(card.locator(".community-high-value-lead, .community-high-value-note")).toHaveCount(0);
    await expect(card.getByText(/This tree has not been verified yet/)).toHaveCount(0);
  });

  test("snapshot: tree detail, adventure check card, far folded (no sentence)", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: 1 })));
    await page.goto("/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-adventure", "1");
    await expect(card).toHaveClass(/community-check-high-value/);
    await expect(card.locator(".community-high-value-lead, .community-high-value-note")).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".community-quiet-toggle [data-community-sub] .community-sub-line")).toHaveCount(2);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-adventure-far-folded.png", { fullPage: false });
  });

  test("under forced colours the row's edge becomes a solid system-colour border, and its wording stays in its name", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    const rows = await openList(page);
    const never = rowOf(page, rows[0].key);
    await expect(never).toHaveClass(/is-high-value/);
    const border = await never.evaluate((el) => {
      const style = getComputedStyle(el, "::before");
      return { color: style.borderTopColor, style: style.borderTopStyle, width: parseFloat(style.borderTopWidth) };
    });
    expect(border.style).toBe("solid");
    expect(border.width).toBeGreaterThan(0);
    expect(border.color, "the browser swaps the gold for a system colour").not.toMatch(/197, 139, 0/);
    await expect(page.getByRole("button", { name: /Not checked yet/ }).first()).toBeVisible();
  });

  test("snapshot: nearby list, no cue before the community overlay loads", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const rows = await openList(page, { loads: false });
    expect(await page.evaluate(() => communityOverlay.generatedAt)).toBe(0);
    await expect(page.locator("#inspectorBody .nearest-item.is-high-value")).toHaveCount(0);
    await expect(rowOf(page, rows[3].key)).toHaveClass(/is-verified/);
    await page.evaluate(() => {
      document.querySelectorAll("#inspectorBody .nearest-list > li").forEach((li, index) => { if (index > 4) li.style.display = "none"; });
    });
    await rowOf(page, rows[0].key).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-list-no-cue-before-overlay.png", { fullPage: false });
  });

  test("snapshot: nearby list, high-value tree rows", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const rows = await openList(page);
    await expect(rowOf(page, rows[0].key)).toHaveClass(/is-high-value/);
    await expect(rowOf(page, rows[1].key).locator(".nearest-community-slot")).toContainText("Needs a second check");
    await expect(rowOf(page, rows[3].key)).toHaveClass(/is-verified/);
    await expect(rowOf(page, rows[4].key)).toHaveClass(/is-reported/);
    // Only the five rows under test, so the picture does not depend on what else is nearby.
    await page.evaluate(() => {
      document.querySelectorAll("#inspectorBody .nearest-list > li").forEach((li, index) => { if (index > 4) li.style.display = "none"; });
    });
    await rowOf(page, rows[0].key).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-list-high-value-rows.png", { fullPage: false });
  });

  // The walker is moved in place (a real fix, or the stand-in that is not one), as the map reads it each frame.
  const moveWalker = (page, mode) => page.evaluate((how) => {
    const here = state.userLocation;
    // Browsing the spot the walker just left keeps the same trees on the map while they stand elsewhere.
    state.nearbyAnchor = { ...here };
    const north = how === "far" ? 3000 / 111320 : 0;
    const latitude = here.latitude + north;
    state.userLocation = { ...here, latitude, point: projectLonLat(here.longitude, latitude), isDefault: how === "none" };
    communityRefreshStatusSlots();
    requestDraw();
  }, mode);

  const standingAtOpenTree = async (page, context, entries, { late = false } = {}) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.entries = entries;
    overlay.available = !late;
    await setup(page, "/nearby#tree=r17338");
    const card = page.locator("#inspectorBody .community-check").first();
    await expect(card).toHaveAttribute("data-tier", "far");
    const spot = await page.evaluate(() => ({ latitude: state.selected.item.latitude + 5 / 111320, longitude: state.selected.item.longitude, accuracy: 5 }));
    await context.setGeolocation(spot);
    await page.waitForFunction((s) => state.rawUserLocation && Math.abs(state.rawUserLocation.latitude - s.latitude) < 1e-6 && state.userLocation.accuracy === s.accuracy, spot);
    await expect(card).toHaveAttribute("data-tier", "near");
    return { card, overlay };
  };

  test("a never-checked pin outside the walking radius is plain while a verified-once pin keeps its glow", async ({ page }) => {
    const { keys, plain } = await openScene(page, { entries: roles });
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeGreaterThan(GLOW_GAIN);
    await moveWalker(page, "far");
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldGain(page, keys, plain))[0], "never checked, now out of reach").toBeLessThan(NO_GAIN);
    expect((await goldGain(page, keys, plain))[1], "verified once keeps its cue wherever it is").toBeGreaterThan(GLOW_GAIN);
    expect((await goldGain(page, keys, plain))[2], "confirmed never glows").toBeLessThan(NO_GAIN);
  });

  test("with no real location a never-checked pin is plain and a verified-once pin keeps its glow", async ({ page }) => {
    const { keys, plain } = await openScene(page, { entries: roles });
    await moveWalker(page, "none");
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeLessThan(NO_GAIN);
    expect((await goldGain(page, keys, plain))[1]).toBeGreaterThan(GLOW_GAIN);
  });

  test("snapshot: map, never-checked pin out of reach is plain", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const { picks, keys, plain } = await openScene(page, { entries: roles });
    await moveWalker(page, "far");
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeLessThan(NO_GAIN);
    expect((await goldGain(page, keys, plain))[1]).toBeGreaterThan(GLOW_GAIN);
    await expectPicksAreLoneMarkers(page, picks);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-unchecked-out-of-reach-plain.png", { fullPage: false });
  });

  test("snapshot: map, no location, second-check pin keeps its glow", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const { keys, plain } = await openScene(page, { entries: roles });
    await moveWalker(page, "none");
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldGain(page, keys, plain))[0]).toBeLessThan(NO_GAIN);
    expect((await goldGain(page, keys, plain))[1]).toBeGreaterThan(GLOW_GAIN);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-no-location-second-check-glow.png", { fullPage: false });
  });

  test("snapshot: nearby list, far unchecked row plain, adventure row plain, second-check row gold", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const rows = await openList(page);
    await page.evaluate((target) => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target, shownAt: Date.now() })), rows[2].target);
    await page.evaluate(() => communityRefreshStatusSlots());
    await expect(rowOf(page, rows[1].key)).toHaveClass(/is-high-value/);
    await expect(rowOf(page, rows[0].key)).toHaveClass(/is-high-value/);
    // The walker moves away, so the never-checked row (rows[0]) is out of reach; the adventure row (rows[2]) is plain regardless.
    await moveWalker(page, "far");
    await expect(rowOf(page, rows[0].key)).not.toHaveClass(/is-high-value/);
    await expect(rowOf(page, rows[2].key)).not.toHaveClass(/is-high-value/);
    await expect(rowOf(page, rows[2].key).locator(".nearest-community-slot")).not.toContainText("Not checked yet");
    await expect(rowOf(page, rows[1].key)).toHaveClass(/is-high-value/);
    await page.evaluate(() => {
      document.querySelectorAll("#inspectorBody .nearest-list > li").forEach((li, index) => { if (index > 4) li.style.display = "none"; });
    });
    await rowOf(page, rows[0].key).scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-list-out-of-reach-adventure-plain.png", { fullPage: false });
  });

  test("snapshot: map, open first-location adventure tree pin keeps its gold ring", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    overlay.available = true;
    await setup(page, "/nearby");
    await page.evaluate(() => localStorage.setItem("ff-tree-adventure-active-v1", JSON.stringify({ target: "tree:17338", shownAt: Date.now() })));
    await page.goto("/nearby#tree=r17338");
    await page.reload();
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await expect(page.locator("#inspectorBody .community-check").first()).toHaveAttribute("data-adventure", "1");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-adventure-tree-pin-plain.png", { fullPage: false });
  });

  test("snapshot: map, selected far unchecked tree keeps its gold pin with its card", async ({ page }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem("ff-community-nudges-off-v1", "1"));
    const overlay = await mockOverlay(page);
    await setup(page, "/nearby#tree=r17338");
    await page.waitForFunction(() => state.selected && state.selected.type === "tree");
    await settleMapIconsAndDraw(page);
    await waitForUiToSettle(page);
    const plain = await goldAroundSelected(page);
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await moveWalker(page, "far");
    await settleMapIconsAndDraw(page);
    await expect.poll(async () => (await goldAroundSelected(page)) - plain).toBeGreaterThan(SELECTED_GLOW_GAIN);
    await expect(page.locator("#inspectorBody .community-check").first()).toHaveClass(/community-check-high-value/);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("map-selected-far-unchecked-pin-gold.png", { fullPage: false });
  });

  test("a confirmed tree's card in range promises 2 coins with no gold", async ({ page, context }) => {
    const { card } = await standingAtOpenTree(page, context, { "tree:17338": { s: "confirmed", n: 2, t: 1 } });
    await expect(card).not.toHaveClass(/community-check-high-value/);
    await expect(card.locator(".community-range")).toContainText("You'll get +2 from this check");
  });

  test("snapshot: tree detail, confirmed tree check card, near (2 coins, no gold)", async ({ page, context }) => {
    await page.clock.setFixedTime(FROZEN_NOW);
    const { card } = await standingAtOpenTree(page, context, { "tree:17338": { s: "confirmed", n: 2, t: 1 } });
    await expect(card.locator(".community-range")).toContainText("+2");
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("tree-detail-confirmed-near-two-points.png", { fullPage: false });
  });

  test("a confirmation that arrives after the card is open updates the points on it, with no glow change", async ({ page, context }) => {
    const { card, overlay } = await standingAtOpenTree(page, context, {}, { late: true });
    await expect(card.locator(".community-range")).toContainText("+1");
    overlay.entries = { "tree:17338": { s: "confirmed", n: 2, t: 1 } };
    overlay.available = true;
    await page.evaluate(() => communityLoadOverlay());
    await expect(card.locator(".community-range")).toContainText("+2");
    await expect(card).not.toHaveClass(/community-check-high-value/);
  });
});
