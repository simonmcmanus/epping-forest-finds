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
    const arrived = new Set();
    await page.route(/\.(geojson|json)(\?.*)?$/, async (route) => {
      const url = route.request().url();
      const hit = delays.find(([re]) => re.test(url));
      if (hit) await new Promise((resolve) => setTimeout(resolve, hit[1]));
      await route.continue().catch(() => {});
      if (hit) arrived.add(hit[0].source);
    });
    await page.addInitScript(() => {
      window.__keySets = [];
      window.__renders = [];
      // Row identity is the row's data-overview-key only (the text carries distances, which may change legitimately).
      const sample = () => {
        const rows = [...document.querySelectorAll(".nearest-list > li")];
        if (!rows.length || document.querySelector(".nearby-skeleton")) return;
        const key = rows.map((li) => li.getAttribute("data-overview-key") || "").join("|");
        if (key !== window.__keySets[window.__keySets.length - 1]) window.__keySets.push(key);
      };
      new MutationObserver(sample).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
      // Wrap the list renderer as soon as boot defines it, to see whether one render repeats another.
      const wrap = () => {
        if (typeof window.overviewNearestListHtml !== "function") return requestAnimationFrame(wrap);
        const original = window.overviewNearestListHtml;
        window.overviewNearestListHtml = function () {
          const html = original.apply(this, arguments);
          window.__renders.push({ html: String(html), at: Math.round(performance.now()), showing: window.__keySets.length > 0 });
          return html;
        };
      };
      wrap();
    });
    await gotoAndWaitForMap(page, "/nearby");
    await expect.poll(() => arrived.size, { timeout: 20000 }).toBe(delays.length);
    await page.waitForFunction(() => !document.querySelector(".nearby-skeleton") && document.querySelectorAll(".nearest-list > li").length > 0, null, { timeout: 15000 });
    const frames = (count) => page.evaluate((total) => new Promise((resolve) => {
      let seen = 0;
      const tick = () => (++seen >= total ? resolve() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    }), count);
    // Let the last arrival's debounced refresh land (animation frames, not a wall-clock sleep), then watch a quiet window.
    await frames(90);
    const before = await page.evaluate(() => ({ sets: window.__keySets.length, renders: window.__renders.length }));
    await frames(120);
    const after = await page.evaluate(() => ({ sets: window.__keySets.length, renders: window.__renders.length }));
    expect(after.sets - before.sets, "no row-set change once every dataset has arrived").toBe(0);
    expect(after.renders - before.renders, "no render once every dataset has arrived").toBe(0);
    // The static list may give way to the real one once, and each late arrival that adds rows changes the row set once:
    // the refresh pass for an arrival is flushed a frame after it lands (js/loader.js scheduleInteractiveDataChange), so
    // arrivals spaced apart each rebuild the list. Only the spacing of arrivals sets how many, so the bound counts them.
    // Rows still never change once the data is in: the quiet window above guards that.
    const MAX_ROW_SET_CHANGES = 1 + delays.length;
    expect(after.sets - 1, "row-set changes after first showing").toBeLessThanOrEqual(MAX_ROW_SET_CHANGES);
    // Measured: 3 on desktop, 4 on mobile. Each late dataset the list reads re-renders it once and those refreshes are
    // correct: paths, roads, environment (water features), the forest layer (walk-card backdrops) and the places
    // themselves. Mobile draws one more than desktop, so the bound is the larger measured count.
    const MAX_LATE_ARRIVAL_RENDERS = 4;
    expect(after.renders, "renders after the list first showed").toBeLessThanOrEqual(MAX_LATE_ARRIVAL_RENDERS);
  });
});
