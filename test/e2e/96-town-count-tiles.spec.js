/**
 * The town About tab's "In the parish" count tiles: always an even number, led by notable trees, pubs, walks and history sites.
 * spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const TOWNS = ["loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford", "woodford", "wanstead", "leytonstone", "walthamstow", "leyton", "waltham-abbey", "high-beach"];

async function openTown(page, slug) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, `/places/${slug}/`);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

// The same town page reached inside the running app: wait for that town's name in the header and the slide to end,
// so the tiles read are its own and not the previous town's.
async function switchTown(page, slug) {
  await page.evaluate((path) => navigateInApp(path), `/places/${slug}/`);
  await page.waitForFunction((next) => state.townSlug === next && document.getElementById("inspectorTitle")?.textContent.includes(loadedTownBySlug(next).name), slug);
  await waitForUiToSettle(page);
}

// The tiles' boxes and labels, read in one page step once the town's tree counts are in: until then the tree tile reads
// "veteran trees" (spec/spec-data-rendering.md "Counts not available"), which the next town reached in the app can still show.
async function readTiles(page) {
  const handle = await page.waitForFunction(() => {
    const list = document.querySelector("#inspectorBody .town-stats-list");
    if (!list || document.querySelector('#inspectorBody [data-town-trees-note="counts-loading"]')) return null;
    const box = (el) => { const r = el && el.getBoundingClientRect(); return r ? { left: r.left, right: r.right, width: r.width } : null; };
    return {
      list: box(list),
      tiles: [...list.children].map((li) => ({ tile: box(li.querySelector(".town-stat")), count: box(li.querySelector(".town-stat-count")), label: box(li.querySelector(".town-stat-label")), icon: box(li.querySelector(".town-stat-icon")) })),
      labels: [...list.querySelectorAll(".town-stat-label")].map((label) => label.textContent),
    };
  });
  return handle.jsonValue();
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`town count tiles at ${viewport.width}px`, { tag: viewport.width === 1280 ? "@desktop" : [] }, () => {
    test.use({ viewport });

    for (const [title, slugs] of [
      ["the count tiles of Loughton to Chingford open the About tab, even in number, in two equal columns, fixed tiles first", TOWNS.slice(0, 5)],
      ["the count tiles of Woodford to High Beach are even in number, in two equal columns, fixed tiles first", TOWNS.slice(5)],
    ]) {
      test(title, async ({ page }) => {
        await openTown(page, slugs[0]);
        if (slugs[0] === "loughton") {
          await test.step("the count tiles open the About tab with no visible title, and the section keeps an accessible name", async () => {
            await page.locator("#inspectorBody .town-stats-list > li").first().waitFor();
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
        }
        for (const [index, slug] of slugs.entries()) {
          await test.step(`${slug} shows an even number of tiles in two equal columns, led by notable trees, pubs, walks and history sites`, async () => {
            if (index > 0) await switchTown(page, slug);
            const order = ["notable tree", "pub", "walk", "history site"];
            const { list, tiles, labels } = await readTiles(page);
            expect(tiles.length % 2, `${slug}: an even number of tiles`).toBe(0);
            expect(tiles.length, `${slug}: at most six tiles`).toBeLessThanOrEqual(6);
            for (const t of tiles) expect(Math.abs(t.tile.width - (list.width - 8) / 2), `${slug}: two equal columns`).toBeLessThanOrEqual(1);
            const fixed = labels.map((label) => order.findIndex((word) => label.startsWith(word)));
            // The fixed tiles come first and in order: once an "other" category (-1) appears, no fixed tile follows it.
            const firstOther = fixed.indexOf(-1) === -1 ? fixed.length : fixed.indexOf(-1);
            expect(fixed.slice(0, firstOther), `${slug}: the fixed tiles come first, in order`).toEqual([...fixed.slice(0, firstOther)].sort((x, y) => x - y));
            expect(fixed.slice(firstOther).every((index) => index === -1), `${slug}: no fixed tile after an other category`).toBe(true);
          });
        }
      });
    }
  });
}
