/**
 * The town About tab's "In the parish" count tiles: always an even number, led by notable trees, pubs, walks and history sites.
 * spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const TOWNS = ["loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "forest-gate", "waltham-abbey", "high-beach"];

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
  test.describe(`town count tiles at ${viewport.width}px`, { tag: viewport.width === 1280 ? "@desktop" : [] }, () => {
    test.use({ viewport });

    for (const slug of TOWNS) {
      test(`${slug} shows an even number of tiles in two equal columns, led by notable trees, pubs, walks and history sites`, async ({ page }) => {
        const order = ["notable tree", "pub", "walk", "history site"];
        const { list, tiles } = await tileBoxes(page, slug);
        expect(tiles.length % 2, `${slug}: an even number of tiles`).toBe(0);
        expect(tiles.length, `${slug}: at most six tiles`).toBeLessThanOrEqual(6);
        for (const t of tiles) expect(Math.abs(t.tile.width - (list.width - 8) / 2), `${slug}: two equal columns`).toBeLessThanOrEqual(1);
        const labels = await page.locator("#inspectorBody .town-stats-list .town-stat-label").allTextContents();
        const fixed = labels.map((label) => order.findIndex((word) => label.startsWith(word)));
        // The fixed tiles come first and in order: once an "other" category (-1) appears, no fixed tile follows it.
        const firstOther = fixed.indexOf(-1) === -1 ? fixed.length : fixed.indexOf(-1);
        expect(fixed.slice(0, firstOther), `${slug}: the fixed tiles come first, in order`).toEqual([...fixed.slice(0, firstOther)].sort((x, y) => x - y));
        expect(fixed.slice(firstOther).every((index) => index === -1), `${slug}: no fixed tile after an other category`).toBe(true);
      });
    }

    test("the count tiles open the About tab with no visible title, and the section keeps an accessible name", async ({ page }) => {
      await tileBoxes(page, "loughton");
      const about = page.locator("#inspectorBody .town-about");
      await expect(about.getByText(/^In the (parish|area)$/)).toHaveCount(1);
      const box = await about.getByText(/^In the (parish|area)$/).boundingBox();
      expect(box !== null && box.width <= 1 && box.height <= 1, "the title takes no visible room (screen-reader-only)").toBe(true);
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
