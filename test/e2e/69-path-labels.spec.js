// @ts-check
// Zoomed out, the generic path name "Main path" (29 paths in the data) used to be drawn dozens of times at once.
// A generic name now only appears once the map is zoomed in far enough for it to say where one path is;
// named paths keep their labels once the map is zoomed in past town level (paths fade out at town zoom, 011cf2cb).
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

// Frames the middle of the forest at `zoom` (powers of two past the fitted view) and returns the path labels drawn.
async function drawnPathLabels(page, zoom, aroundGeneric = false, frameVisible = false) {
  await page.evaluate(({ zoom, aroundGeneric, frameVisible }) => {
    const generic = state.paths.filter((p) => p.name === "Main path");
    let centre = { x: els.canvas.width / 2, y: els.canvas.height / 2 };
    if (aroundGeneric) {
      const a = generic.map((p) => pathLabelAnchor(p)).find(Boolean);
      centre = { x: a.x, y: a.y };
    } else {
      const xs = generic.map((p) => pathLabelAnchor(p)).filter(Boolean);
      centre = { x: xs.reduce((s, a) => s + a.x, 0) / xs.length, y: xs.reduce((s, a) => s + a.y, 0) / xs.length };
    }
    const scale = state.fitScale * 2 ** zoom;
    // For a picture, frame the path in the part of the map the reader can
    // actually see, rather than behind the Nearby sheet on a phone.
    const room = frameVisible ? bestVisibleCanvasRect() : { x: 0, y: 0, width: els.canvas.width, height: els.canvas.height };
    state.viewport = { scale, tx: room.x + room.width / 2 - centre.x * scale, ty: room.y + room.height / 2 - centre.y * scale };
    stopViewportAnimation();
  }, { zoom, aroundGeneric, frameVisible });
  await settleMapIconsAndDraw(page);
  return page.evaluate(() => {
    const labels = _mapLabelHitRegions.filter((r) => r.type === "path");
    const names = labels.map((r) => r.item.name);
    const room = bestVisibleCanvasRect();
    const inRoom = (r) => r.minX >= room.x && r.maxX <= room.x + room.width
      && r.minY >= room.y && r.maxY <= room.y + room.height;
    const visibleMapLabels = _mapLabelHitRegions.filter(inRoom).length;
    const visible = labels.filter(inRoom).map((r) => r.item.name);
    return { total: names.length, main: names.filter((n) => n === "Main path").length,
      visibleMapLabels, visibleMain: visible.filter((name) => name === "Main path").length,
      zoom: Math.log2(state.viewport.scale / state.fitScale) };
  });
}

test.describe("Path labels while zoomed out", () => {
  test("a generic path name is not repeated across a zoomed-out map, and appears once zoomed in on a path", async ({ page }) => {
    await setup(page, "/nearby");
    const out = await drawnPathLabels(page, 1.7);
    expect(out.main, "no 'Main path' label at a zoomed-out view").toBe(0);
    const stillOut = await drawnPathLabels(page, 2.2);
    expect(stillOut.main, "at most one 'Main path' label before it is zoomed in").toBeLessThanOrEqual(1);
    const near = await drawnPathLabels(page, 4, true);
    expect(near.main, "a 'Main path' label once zoomed in on one").toBeGreaterThanOrEqual(1);
  });

  test("a named path still gets its label once zoomed in past town level", async ({ page }) => {
    await setup(page, "/nearby");
    const out = await page.evaluate(() => {
      const a = state.paths.filter((p) => p.name === "Billet Road").map((p) => pathLabelAnchor(p)).find(Boolean);
      const scale = state.fitScale * 2 ** 4;
      state.viewport = { scale, tx: els.canvas.width / 2 - a.x * scale, ty: els.canvas.height / 2 - a.y * scale };
      stopViewportAnimation();
      return true;
    });
    expect(out).toBe(true);
    await settleMapIconsAndDraw(page);
    const count = await page.evaluate(() => _mapLabelHitRegions.filter((r) => r.type === "path" && r.item.name === "Billet Road").length);
    expect(count).toBeGreaterThanOrEqual(1);
  });

  async function showMapForSnapshot(page, isMobile) {
    await setup(page, "/nearby");
    if (isMobile) {
      // Show the actual map rather than spending most of the phone image on
      // Nearby's list. Use the user's own sheet control, not CSS masking.
      await page.locator("#inspectorFold").click();
      await expect(page.locator("#inspector")).toHaveClass(/\bminimized\b/);
      await waitForUiToSettle(page);
    }
  }

  test("snapshot: zoomed-out map without repeated generic path labels", async ({ page, isMobile }) => {
    await showMapForSnapshot(page, isMobile);
    const labels = await drawnPathLabels(page, 1.7, true, true);
    expect(labels.zoom).toBeCloseTo(1.7, 2);
    expect(labels.main).toBe(0);
    // At this scale the LOD keeps minor paths out of view; visible map labels
    // still prove the picture is the real, drawn forest rather than a blank map.
    expect(labels.visibleMapLabels, "forest labels are visible, rather than an empty map").toBeGreaterThan(0);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page).toHaveScreenshot("path-labels-zoomed-out.png", { animations: "disabled" });
  });

  test("snapshot: zoomed-in map labels a generic path once zoomed past 2.75", async ({ page, isMobile }) => {
    await showMapForSnapshot(page, isMobile);
    const labels = await drawnPathLabels(page, 3.2, true, true);
    expect(labels.zoom).toBeCloseTo(3.2, 2);
    expect(labels.visibleMain, "a Main path label is visible above the sheet").toBeGreaterThanOrEqual(1);
    await expect(page.locator("#mapCanvas")).toBeVisible();
    await expect(page).toHaveScreenshot("path-labels-zoomed-in.png", { animations: "disabled" });
  });
});
