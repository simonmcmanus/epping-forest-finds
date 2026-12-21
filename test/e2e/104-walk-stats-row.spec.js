/**
 * The walk screen's figures row (stops, distance, time): each tile keeps its text on one line and the three tiles are
 * the same height, on a 360px phone and on a desktop, in light and dark. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const FOREST = "save-the-forest";

async function openWalk(page, theme) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((value) => {
    localStorage.setItem("ff-features-v1", JSON.stringify({ community: true }));
    localStorage.setItem("ff-location-v1", "declined");
    localStorage.setItem("ff-cookie-consent", "denied");
    localStorage.setItem("ff-theme", value);
  }, theme);
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await page.locator(`#inspectorBody .walk-card[data-walk-id="${FOREST}"]`).click();
  await expect(page.locator("#inspectorBody .walk-detail .walk-stats")).toBeVisible();
}

// Measures every tile: lines of text, text box height, tile height, and whether the visible text sits inside the tile.
function measureTiles(els) {
  return els.map((el) => {
    const text = el.querySelector(".walk-stat-text");
    const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
    const tops = new Set();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || getComputedStyle(node.parentElement).position === "absolute") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width <= 0) continue;
        tops.add(Math.round(r.top));
        left = Math.min(left, r.left); right = Math.max(right, r.right); top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom);
      }
    }
    const tile = el.getBoundingClientRect();
    return {
      lines: tops.size, textHeight: text.getBoundingClientRect().height, lineHeight, height: Math.round(tile.height),
      inside: left >= tile.left - 0.5 && right <= tile.right + 0.5 && top >= tile.top - 0.5 && bottom <= tile.bottom + 0.5,
      detail: { left: left - tile.left, right: tile.right - right, top: top - tile.top, bottom: tile.bottom - bottom },
    };
  });
}

function expectLevelAndContained(measured) {
  for (const tile of measured) {
    expect(tile.lines, "the tile's text is on one line").toBe(1);
    expect(tile.textHeight, "the text box is one line high").toBeLessThanOrEqual(tile.lineHeight + 1);
    expect(tile.inside, `the text stays inside its tile (gaps ${JSON.stringify(tile.detail)})`).toBe(true);
  }
  expect(new Set(measured.map((tile) => tile.height)).size, "the three tiles are the same height").toBe(1);
}

for (const [label, size] of [["phone 360 wide", [360, 640]], ["phone 393 wide", [393, 800]], ["phone 412 wide", [412, 800]], ["phone 431 wide", [431, 800]], ["desktop", [1280, 800]]]) {
  for (const theme of ["light", "dark"]) {
    test(`walk stats row: every tile keeps its label on one line inside the tile and the tiles are level (${label}, ${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: size[0], height: size[1] });
      await openWalk(page, theme);
      const tiles = page.locator(".walk-stats .walk-stat");
      await expect(tiles).toHaveCount(3);
      expectLevelAndContained(await tiles.evaluateAll(measureTiles));
    });

    test(`walk stats row: the longest realistic figures (12 stops, 3.1 km, 37 min) fit their tiles (${label}, ${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: size[0], height: size[1] });
      await openWalk(page, theme);
      const tiles = page.locator(".walk-stats .walk-stat");
      await expect(tiles).toHaveCount(3);
      // Test-only DOM edit: the fixture walk's figures are shorter than a real long walk's.
      await tiles.evaluateAll((els) => {
        const longest = { stops: "12", stop: "12", distance: "3.1 km", time: "37 min" };
        for (const el of els) el.querySelector(".walk-stat-text strong").textContent = longest[el.dataset.walkStat];
      });
      expectLevelAndContained(await tiles.evaluateAll(measureTiles));
    });

    test(`walk stats row: an hour-long walk (7 stops, 7.4 km, 1 hr 28 min) fits its tiles (${label}, ${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: size[0], height: size[1] });
      await openWalk(page, theme);
      const tiles = page.locator(".walk-stats .walk-stat");
      await expect(tiles).toHaveCount(3);
      await tiles.evaluateAll((els) => {
        const hour = { stops: "7 stops", stop: "7 stops", distance: "7.4 km", time: "1 hr 28 min" };
        for (const el of els) el.querySelector(".walk-stat-text").textContent = hour[el.dataset.walkStat];
      });
      expectLevelAndContained(await tiles.evaluateAll(measureTiles));
      const row = await page.locator(".walk-stats").evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        right: el.getBoundingClientRect().right,
        parentRight: el.parentElement.getBoundingClientRect().right,
      }));
      expect(row.scrollWidth, "the figures row does not overflow sideways").toBeLessThanOrEqual(row.clientWidth);
      expect(row.right, "the figures row stays inside its container").toBeLessThanOrEqual(row.parentRight + 0.5);
    });
  }
}
