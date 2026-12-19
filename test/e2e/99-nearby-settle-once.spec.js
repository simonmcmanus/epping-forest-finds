/**
 * The Nearby list does not keep rebuilding after it first shows: place datasets that arrive one after another
 * (slow network) are held behind the loading skeleton and a burst of arrivals lands as one rebuild, so rows do not
 * appear, vanish and reorder. js/app.js (skeleton release), js/loader.js notifyInteractiveDataChange.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 51.6405, longitude: 0.0485, accuracy: 10 }, permissions: ["geolocation"] });

test.describe("Nearby list settles once", () => {
  test("rows do not keep changing after the list first shows while places arrive slowly", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    const delays = [[/local-landmarks-.*\.geojson/, 1500], [/folklore/, 2600], [/events/, 3400]];
    await page.route(/\.(geojson|json)(\?.*)?$/, async (route) => {
      const url = route.request().url();
      const hit = delays.find(([re]) => re.test(url));
      if (hit) await new Promise((resolve) => setTimeout(resolve, hit[1]));
      await route.continue().catch(() => {});
    });
    await page.addInitScript(() => {
      window.__keySets = [];
      const sample = () => {
        const rows = [...document.querySelectorAll(".nearest-list > li")];
        if (!rows.length || document.querySelector(".nearby-skeleton")) return;
        const key = rows.map((li) => li.getAttribute("data-overview-key") || li.textContent.trim().slice(0, 30)).join("|");
        const last = window.__keySets[window.__keySets.length - 1];
        if (key !== last) window.__keySets.push(key);
      };
      new MutationObserver(sample).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    });
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => window.__keySets.length > 0, null, { timeout: 15000 });
    await page.waitForTimeout(7000);
    const sets = await page.evaluate(() => window.__keySets);
    expect(sets.length, "list changed " + (sets.length - 1) + " times after first showing").toBeLessThanOrEqual(2);
  });
});
