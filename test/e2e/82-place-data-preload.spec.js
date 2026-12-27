/**
 * The place tabs wait on data/towns.json, which every boot fetches: app.html preloads it so the download starts with
 * the page, and the loader's own fetch must be the request the preload serves (one network request, not two).
 * spec/spec-data-fetching.md "Towns preload".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, setup } = require("./helpers");

test("the towns file is preloaded and the loader's fetch reuses that one request", async ({ page }) => {
  const townRequests = [];
  page.on("request", (request) => { if (/\/data\/towns\.json(\?|$)/.test(request.url())) townRequests.push(request); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => loadedTowns());

  const preload = await page.evaluate(() => {
    const link = document.querySelector('link[rel="preload"][href$="data/towns.json"]');
    return link ? { href: link.href, as: link.getAttribute("as"), crossorigin: link.hasAttribute("crossorigin") } : null;
  });
  expect(preload, "app.html preloads data/towns.json").not.toBeNull();
  expect(preload.as).toBe("fetch");
  expect(preload.crossorigin).toBe(true);
  expect(townRequests.map((request) => request.url())).toEqual([preload.href]);
});

test("icons below the first screen load lazily while the header icon loads at once", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => loadedTowns());
  const loading = await page.evaluate(() => ({
    title: [...document.querySelectorAll(".inspector-title-emoji img")].map((img) => img.getAttribute("loading")),
    rows: [...document.querySelectorAll("#inspector .rail-chip img, #inspector .nearest-icon img")].map((img) => img.getAttribute("loading")),
  }));
  expect(loading.title.length).toBeGreaterThan(0);
  expect(loading.title.every((value) => value === "eager")).toBe(true);
  expect(loading.rows.length).toBeGreaterThan(0);
  expect(loading.rows.every((value) => value === "lazy")).toBe(true);
});

// spec/spec-data-fetching.md "First-screen data preload": the first-screen files start downloading with the page
// (not once the ~49 scripts have run), and the loader's own fetch is served by that request.

// Chromium reports a preload nothing used as a browser log entry (not a page console message), a few seconds after load.
// Only the data files are checked: the icon and font preloads are older and not what the first-screen data adds.
async function collectPreloadWarnings(page) {
  const warnings = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Log.entryAdded", ({ entry }) => {  if (/preloaded using link preload but not used/.test(entry.text) && /\/data\/[^ ]*\.(json|geojson)/.test(entry.text)) warnings.push(entry.text); });
  await cdp.send("Log.enable");
  return warnings;
}

// Chromium decides a preload went unused a few seconds after load (about 3 s after the load event). Rather than
// sleeping for that long, wait for the page's own load to finish and for the browser to have been idle: the verdict
// is given at the document's "load" plus the preload timeout, so wait until performance time has passed it.
async function waitForPreloadVerdict(page) {
  await page.waitForFunction(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    return Boolean(nav && nav.loadEventEnd > 0 && performance.now() - nav.loadEventEnd >= 4000);
  }, null, { timeout: 30_000, polling: 250 });
}

const FIRST_SCREEN_FILES = [
  "data/boot-places.json",
  "data/forest-outline.json",
  "data/events.json",
  "data/named-trees.json",
  "data/trees/index.json",
];

test("datasets that land in the same frame cause one overview rebuild and one bounds pass", async ({ page }) => {
  await setup(page);
  // Paths, roads and the land layers arrive late and each asks for a pass of its own: let them land, and the refresh the
  // last one queued run (it is debounced, so it outlives the load step), before counting. Otherwise that refresh can fall
  // due inside the window, ahead of the burst's pass, and be counted as a second rebuild.
  await page.waitForFunction(() => ["paths", "roads", "environment", "forest"].every((key) => document.querySelector(`[data-load-step="${key}"]`)?.classList.contains("done")) && dataChangePass === null && !overviewRefreshPending(), null, { timeout: 60_000 });
  const counts = await page.evaluate(async () => {
    let overview = 0;
    let bounds = 0;
    const realOverview = window.selectOverview;
    const realBounds = window.calculateBounds;
    window.selectOverview = (...args) => { overview += 1; return realOverview(...args); };
    window.calculateBounds = (...args) => { bounds += 1; return realBounds(...args); };
    // Eight datasets landing back to back, as the cached files do on an offline boot.
    for (let i = 0; i < 8; i += 1) refreshAfterLateData();
    // Wait for the pass itself to run (the loader clears its pending pass when it does) and for the Nearby refresh it queues
    // (a trailing debounce, so the burst is rebuilt once after it), then for the frame after.
    await new Promise((resolve) => {
      const poll = () => (dataChangePass === null && !overviewRefreshPending() ? requestAnimationFrame(() => resolve()) : setTimeout(poll, 10));
      poll();
    });
    window.selectOverview = realOverview;
    window.calculateBounds = realBounds;
    return { overview, bounds };
  });
  expect(counts.overview).toBe(1);
  expect(counts.bounds).toBe(1);
});

test("a route asked for before the roads and paths have arrived is built from them once they land, not from nothing", async ({ page }) => {
  let releaseRoads;
  const roadsHeld = new Promise((resolve) => { releaseRoads = resolve; });
  await page.route("**/data/local-roads.geojson", async (route) => { await roadsHeld; await route.continue(); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => state.dataLoaded === true && document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  await page.waitForFunction(() => document.querySelector('[data-load-step="roads"]')?.classList.contains("loading"));

  // Asking for a route now (a place is selected and the map draws) must not freeze an empty graph in place.
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.roads.length === 0);
  expect(await page.evaluate(() => state.routingGraphReady)).toBe(false);

  releaseRoads();
  await page.waitForFunction(() => document.querySelector('[data-load-step="roads"]')?.classList.contains("done"));
  await page.evaluate(() => { ensureRoutingGraph(); });
  await page.waitForFunction(() => state.routingGraphReady === true);
  expect(await page.evaluate(() => state.routingGraph !== null && state.roads.length > 0)).toBe(true);
});

// Safari and iOS have no requestIdleCallback. The loader's fallback must still leave a real gap after the places
// are in before paths and roads are asked for, or the staggering that keeps the first screen smooth is lost there.
test.describe("without requestIdleCallback", () => {
  test.use({ serviceWorkers: "block" });

  test("paths and roads are asked for a clear beat after the places are in", async ({ page }) => {
    await page.addInitScript(() => {
      delete window.requestIdleCallback;
      // Stamp the moment the places step finishes inside the page, so the measure carries no polling delay.
      new MutationObserver(() => {
        if (!window.__placesDoneAt && document.querySelector('[data-load-step="places"]')?.classList.contains("done")) window.__placesDoneAt = Date.now();
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
    });
    let roadsAskedAt = null;
    page.on("request", (request) => { if (/\/data\/local-roads\.geojson/.test(request.url())) roadsAskedAt = Date.now(); });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
    const placesDoneAt = await page.evaluate(() => window.__placesDoneAt);
    await expect.poll(() => roadsAskedAt, { timeout: 30_000 }).not.toBeNull();
    expect(roadsAskedAt - placesDoneAt).toBeGreaterThanOrEqual(400);
  });
});

// The service worker would answer an unused preload itself and hide Chromium's warning, so these two run without it.
test.describe("preloads without a service worker", () => {
  test.use({ serviceWorkers: "block" });

  test("first-screen map data starts downloading before the app scripts have finished, one request each, no unused preloads", async ({ page }) => {
    const started = new Map();
    let appScriptServedAt = null;
    const warnings = await collectPreloadWarnings(page);
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname.slice(1);
      if (!started.has(path)) started.set(path, []);
      started.get(path).push(Date.now());
    });
    // A slow connection: the last script (js/app.js, which starts the loader) arrives late.
    await page.route("**/js/app.js?v=*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      appScriptServedAt = Date.now();
      await route.continue();
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await page.waitForFunction(() => ["places", "trees"].every((key) => document.querySelector(`[data-load-step="${key}"]`)?.classList.contains("done")));

    await waitForPreloadVerdict(page);

    expect(appScriptServedAt).not.toBeNull();
    for (const file of FIRST_SCREEN_FILES) {
      const times = started.get(file) || [];
      expect(times.length, `${file} requested once`).toBe(1);
      expect(times[0], `${file} started before app.js was served`).toBeLessThan(appScriptServedAt);
    }
    expect(warnings).toEqual([]);
  });

  test("a /find landing page consumes the same preloads: one request per file, none reported unused", async ({ page }) => {
    const counts = new Map();
    const warnings = await collectPreloadWarnings(page);
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname.slice(1);
      counts.set(path, (counts.get(path) || 0) + 1);
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/find/042/");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await page.waitForFunction(() => ["places", "trees"].every((key) => document.querySelector(`[data-load-step="${key}"]`)?.classList.contains("done")));
    await waitForPreloadVerdict(page);
    for (const file of FIRST_SCREEN_FILES) expect(counts.get(file), `${file} requested once`).toBe(1);
    expect(warnings).toEqual([]);
  });
});
