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

const FIRST_SCREEN_FILES = [
  "data/local-landmarks-food.geojson",
  "data/local-landmarks-transport.geojson",
  "data/local-landmarks-gates.geojson",
  "data/local-landmarks-facilities.geojson",
  "data/local-landmarks-historic.geojson",
  "data/local-landmarks-tourism.geojson",
  "data/local-landmarks-misc.geojson",
  "data/forest-outline.json",
  "data/business-slugs.json",
  "data/epping_forest_folklore_locations.json",
  "data/events.json",
  "data/named-trees.json",
  "data/trees/index.json",
];

test("datasets that land in the same frame cause one overview rebuild and one bounds pass", async ({ page }) => {
  await setup(page);
  const counts = await page.evaluate(async () => {
    let overview = 0;
    let bounds = 0;
    const realOverview = window.selectOverview;
    const realBounds = window.calculateBounds;
    window.selectOverview = (...args) => { overview += 1; return realOverview(...args); };
    window.calculateBounds = (...args) => { bounds += 1; return realBounds(...args); };
    // Eight datasets landing back to back, as the cached files do on an offline boot.
    for (let i = 0; i < 8; i += 1) refreshAfterLateData();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 200))));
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
    await page.route("**/js/app.js", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      appScriptServedAt = Date.now();
      await route.continue();
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
    await page.waitForFunction(() => ["places", "trees"].every((key) => document.querySelector(`[data-load-step="${key}"]`)?.classList.contains("done")));

    // Give Chromium time to report any preload nothing used.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 6500)));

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
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 6500)));
    for (const file of FIRST_SCREEN_FILES) expect(counts.get(file), `${file} requested once`).toBe(1);
    expect(warnings).toEqual([]);
  });
});
