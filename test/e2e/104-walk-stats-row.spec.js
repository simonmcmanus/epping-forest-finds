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

for (const [label, size] of [["phone 360 wide", [360, 640]], ["phone 393 wide", [393, 800]], ["phone 412 wide", [412, 800]], ["desktop", [1280, 800]]]) {
  for (const theme of ["light", "dark"]) {
    test(`walk stats row: every tile keeps its label on one line and the tiles are level (${label}, ${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: size[0], height: size[1] });
      await openWalk(page, theme);
      const tiles = page.locator(".walk-stats .walk-stat");
      await expect(tiles).toHaveCount(3);
      const measured = await tiles.evaluateAll((els) => els.map((el) => {
        const text = el.querySelector(".walk-stat-text");
        const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
        const tops = new Set();
        const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent.trim() || getComputedStyle(node.parentElement).position === "absolute") continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
        }
        return { lines: tops.size, textHeight: text.getBoundingClientRect().height, lineHeight, height: Math.round(el.getBoundingClientRect().height) };
      }));
      for (const tile of measured) {
        expect(tile.lines, "the tile's text is on one line").toBe(1);
        expect(tile.textHeight, "the text box is one line high").toBeLessThanOrEqual(tile.lineHeight + 1);
      }
      expect(new Set(measured.map((tile) => tile.height)).size, "the three tiles are the same height").toBe(1);
    });
  }
}
