// @ts-check
// Zoomed out, the generic path name "Main path" (29 paths in the data) used to be drawn dozens of times at once.
// A generic name now only appears once the map is zoomed in far enough for it to say where one path is;
// named paths keep their labels once the map is zoomed in past town level (paths fade out at town zoom, 011cf2cb).
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw } = require("./helpers");

// Frames the middle of the forest at `zoom` (powers of two past the fitted view) and returns the path labels drawn.
async function drawnPathLabels(page, zoom, aroundGeneric = false) {
  await page.evaluate(({ zoom, aroundGeneric }) => {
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
    state.viewport = { scale, tx: els.canvas.width / 2 - centre.x * scale, ty: els.canvas.height / 2 - centre.y * scale };
    stopViewportAnimation();
  }, { zoom, aroundGeneric });
  await settleMapIconsAndDraw(page);
  return page.evaluate(() => {
    const names = _mapLabelHitRegions.filter((r) => r.type === "path").map((r) => r.item.name);
    return { total: names.length, main: names.filter((n) => n === "Main path").length };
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

  test("snapshot: zoomed-out map without repeated generic path labels", async ({ page }) => {
    await setup(page, "/nearby");
    await drawnPathLabels(page, 1.7);
    await expect(page.locator("#mapCanvas, canvas").first()).toHaveScreenshot("path-labels-zoomed-out.png", { animations: "disabled" });
  });

  test("snapshot: zoomed-in map labels a generic path once zoomed past 2.75", async ({ page }) => {
    await setup(page, "/nearby");
    await drawnPathLabels(page, 3.2, true);
    await expect(page.locator("#mapCanvas, canvas").first()).toHaveScreenshot("path-labels-zoomed-in.png", { animations: "disabled" });
  });
});
