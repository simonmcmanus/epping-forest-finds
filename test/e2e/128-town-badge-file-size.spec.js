/**
 * A town badge is loaded at the smallest generated size that still looks sharp on the screen it is drawn on: never a wider
 * file than its drawn width needs, never a narrower one, and never the 160px canonical copy or a source master.
 * spec/spec-icons.md "Town icons".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");
const { openPlacesList } = require("./helpers");

const SIZES = [96, 192, 384];

// Each visible town badge: the file the browser picked and the width its art is painted at, in CSS px.
async function drawnBadges(page) {
  const images = page.locator('img[srcset*="-badge-"]:visible');
  await expect.poll(() => images.evaluateAll((list) => list.length > 0 && list.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
  return images.evaluateAll((list) => list.map((img) => {
    const contain = getComputedStyle(img).objectFit === "contain";
    return {
      file: img.currentSrc.split("/").pop(),
      drawn: contain ? Math.min(img.offsetWidth, (img.offsetHeight * img.naturalWidth) / img.naturalHeight) : img.offsetWidth,
      surface: img.closest(".town-link-icon, .nearest-icon, .inspector-title-emoji")?.className || img.className,
    };
  }));
}

for (const density of [2, 3]) {
  test.describe(`town badge files on a ${density}x screen`, () => {
    test.use({ deviceScaleFactor: density });

    test("a search result, the places list and a town page load no badge wider than they draw it", async ({ page }) => {
      const requested = [];
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (/\/town-[a-z-]+-badge[^/]*\.png$|\/icons\/src\//.test(pathname)) requested.push(pathname);
      });
      await skipOnboarding(page);
      await mockCowApi(page);

      const check = async (where) => {
        for (const badge of await drawnBadges(page)) {
          const needed = SIZES.find((size) => size >= badge.drawn * density);
          expect.soft(badge.file, `${where}: ${badge.surface} drawn ${badge.drawn.toFixed(1)}px wide`).toMatch(new RegExp(`-badge-${needed}\\.png$`));
        }
      };
      // Search first: Chromium reuses a larger file it already holds, so the small link is judged before any row loads one.
      await gotoAndWaitForMap(page, "/app");
      await page.waitForFunction(() => loadedTowns());
      await waitForUiToSettle(page);
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "lough");
      await expect(page.locator("#mapSearchResults .town-link-icon img")).toBeVisible();
      await check("search");
      for (const path of ["/places/", "/places/loughton/"]) {
        await gotoAndWaitForMap(page, path);
        await page.waitForFunction(() => loadedTowns());
        await waitForUiToSettle(page);
        if (path === "/places/") await openPlacesList(page);
        await check(path);
      }

      expect(requested.length).toBeGreaterThan(0);
      expect(requested.filter((url) => !/-badge-(96|192)\.png$/.test(url)), "only the two smaller generated badge files are requested").toEqual([]);
    });
  });
}
