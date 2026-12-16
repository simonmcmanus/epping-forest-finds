/**
 * The town About tab's "In the parish" count tiles: with an odd number the last tile keeps the full width
 * but its count, label and art sit exactly where the left-column tile above has them.
 * spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const TOWNS = ["loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford", "woodford", "wanstead", "leytonstone", "high-beach"];

async function tileBoxes(page, slug) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, `/places/${slug}/`);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.locator("#inspectorBody .town-stats-list > li").first().waitFor();
  return page.evaluate(() => {
    const box = (el) => { const r = el && el.getBoundingClientRect(); return r ? { left: r.left, right: r.right, width: r.width } : null; };
    const list = document.querySelector("#inspectorBody .town-stats-list");
    return {
      list: box(list),
      tiles: [...list.children].map((li) => ({ tile: box(li.querySelector(".town-stat")), count: box(li.querySelector(".town-stat-count")), label: box(li.querySelector(".town-stat-label")), icon: box(li.querySelector(".town-stat-icon")) })),
    };
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`town count tiles at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("an odd last tile spans the list but its count, label and art line up with the tile above; an even set is unchanged", async ({ page }) => {
      const seen = { odd: 0, even: 0 };
      for (const slug of TOWNS) {
        const { list, tiles } = await tileBoxes(page, slug);
        const n = tiles.length;
        const last = tiles[n - 1];
        if (n % 2 === 1) {
          seen.odd += 1;
          expect(Math.abs(last.tile.width - list.width), `${slug}: the odd last tile still spans the full list`).toBeLessThanOrEqual(1);
          if (n >= 3) {
            const above = tiles[n - 3];
            expect(Math.abs(last.icon.left - above.icon.left), `${slug}: art left edge matches the tile above`).toBeLessThanOrEqual(1);
            expect(Math.abs(last.icon.right - above.icon.right), `${slug}: art right edge matches`).toBeLessThanOrEqual(1);
            expect(Math.abs(last.count.right - above.count.right), `${slug}: count right edge matches`).toBeLessThanOrEqual(1);
            expect(Math.abs(last.count.left - above.count.left), `${slug}: count left edge matches`).toBeLessThanOrEqual(1);
            expect(Math.abs(last.label.right - above.label.right), `${slug}: label right edge matches`).toBeLessThanOrEqual(1);
          }
        } else {
          seen.even += 1;
          for (const t of tiles) expect(Math.abs(t.tile.width - (list.width - 8) / 2), `${slug}: an even set stays two equal columns`).toBeLessThanOrEqual(1);
        }
      }
      expect(seen.odd, "the sample includes a town with an odd number of tiles").toBeGreaterThan(0);
    });

    test("the count tiles open the About tab with no visible title, and the section keeps an accessible name", async ({ page }) => {
      await tileBoxes(page, "loughton");
      const about = page.locator("#inspectorBody .town-about");
      await expect(about.getByText(/^In the (parish|area)$/)).toHaveCount(1);
      const box = await about.getByText(/^In the (parish|area)$/).boundingBox();
      expect(box === null || (box.width <= 1 && box.height <= 1), "the title takes no visible room (screen-reader-only)").toBe(true);
      await expect(about.getByRole("region", { name: /^In the (parish|area)$/ }), "the tiles keep an accessible name").toHaveCount(1);
      await expect(about.getByRole("heading", { name: /^In the (parish|area)$/ })).toHaveCount(1);
      const gap = await page.evaluate(() => {
        const about = document.querySelector("#inspectorBody .town-about");
        return document.querySelector("#inspectorBody .town-stats-list").getBoundingClientRect().top - about.getBoundingClientRect().top;
      });
      expect(gap, "the tiles sit at the top of the tab, no gap where the title was").toBeLessThanOrEqual(1);
    });
  });
}
