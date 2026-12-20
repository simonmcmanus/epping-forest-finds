/**
 * The places list is built from data/boot-places.json (scripts/generate-boot-places.js), and must be exactly what the
 * source files produce: the same places, names, categories, filter membership and coordinates. This loads the app both
 * ways (the boot file served, then the boot file missing so the loader falls back to the landmark GeoJSON) and compares
 * what each shows. spec/spec-data-fetching.md "First-screen places file".
 */

const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { skipOnboarding, mockCowApi } = require("./helpers");

// One source of truth: the files the boot file verifies are the files the app must fetch after first paint.
const BOOT_SOURCES = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, "../../data/boot-places.json"), "utf8")).sources);
const SOURCE_COUNT = BOOT_SOURCES.length;
const sourceAlternatives = BOOT_SOURCES.map((file) => file.replace(/^data\//, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const SOURCE_FILE_PATTERN = new RegExp(`/data/(${sourceAlternatives})(\\?|$)`);
const HELD_SOURCE_PATTERN = new RegExp(`/data/(${sourceAlternatives})$`);

async function loadPlaces(page, { withBootFile }) {
  if (!withBootFile) await page.route("**/data/boot-places.json", (route) => route.fulfill({ status: 404, body: "" }));
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true
    && document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  return page.evaluate(() => {
    const filterKeys = FILTER_GROUPS.flatMap((group) => group.subfilters.map((sub) => sub.key));
    return state.landmarks.map((place) => ({
      id: place.id,
      name: place.name || null,
      category: place.category,
      categoryLabel: place.categoryLabel,
      tags: [...(place.categoryTags || [])].sort(),
      filters: filterKeys.filter((key) => matchesPlaceFilter(place, key)),
      findSlug: place.findSlug || null,
      verifiedAt: place.verifiedAt || null,
      lat: place.latitude,
      lon: place.longitude,
      point: place.point,
    })).sort((a, b) => String(a.id).localeCompare(String(b.id)) || String(a.category).localeCompare(String(b.category)) || String(a.name).localeCompare(String(b.name)));
  });
}

test("places built from the boot file match the places built from the landmark files", async ({ browser }) => {
  test.setTimeout(120000);
  const viaBoot = await loadPlaces(await (await browser.newContext()).newPage(), { withBootFile: true });
  const viaSources = await loadPlaces(await (await browser.newContext()).newPage(), { withBootFile: false });

  expect(viaBoot.length).toBeGreaterThan(5000);
  expect(viaBoot.length).toBe(viaSources.length);
  const differences = [];
  const near = (x, y, tolerance) => Math.abs(x - y) < tolerance;
  for (let i = 0; i < viaBoot.length; i += 1) {
    const a = viaBoot[i];
    const b = viaSources[i];
    const same = JSON.stringify({ ...a, lat: 0, lon: 0, point: 0 }) === JSON.stringify({ ...b, lat: 0, lon: 0, point: 0 });
    // Rounded to 6 decimal places: at most 0.11 m.
    const close = near(a.lat, b.lat, 1e-6) && near(a.lon, b.lon, 1e-6) && near(a.point.x, b.point.x, 1e-6) && near(a.point.y, b.point.y, 2e-6);
    if (!same || !close) differences.push({ boot: a, sources: b });
  }
  expect(differences.slice(0, 3)).toEqual([]);
});

test("the places list still loads from the landmark files when the boot file is stale", async ({ page }) => {
  // A boot file for other data: valid shape, one place, source hashes that match nothing on disk.
  await page.route("**/data/boot-places.json", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ version: 1, count: 1, sources: { "data/business-slugs.json": "0".repeat(64) }, places: [{ id: "stale/1", name: "Stale place", category: "pub", categoryTags: ["pub"], latitude: 51.65, longitude: 0.05 }] }),
  }));
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true);
  await page.waitForFunction(() => state.landmarks.length > 5000 && !state.landmarks.some((place) => place.id === "stale/1"), null, { timeout: 60000 });
});

test("the places list is ready without the landmark, folklore or business files, which are fetched afterwards", async ({ page }) => {
  const held = [];
  const heldUrls = [];
  await page.route(HELD_SOURCE_PATTERN, (route) => { heldUrls.push(route.request().url()); held.push(route); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  expect(await page.evaluate(() => state.landmarks.length)).toBeGreaterThan(5000);
  expect(await page.evaluate(() => document.querySelectorAll("#inspector .nearest-icon").length)).toBeGreaterThan(0);

  // They are still downloaded (for the offline cache) once the browser is idle.
  await expect.poll(() => heldUrls.length, { timeout: 15000 }).toBe(SOURCE_COUNT);
  for (const route of held) await route.continue();
});

const bootRequestsFor = (page, urls) => page.on("request", (request) => { if (SOURCE_FILE_PATTERN.test(request.url())) urls.push(request.url()); });

test("a re-serialised copy of the data (the native app's bundle) does not rebuild the places", async ({ page }) => {
  // What native/scripts/sync-www.js ships: whitespace stripped, coordinates rounded. Its bytes are not the website's.
  await page.route(SOURCE_FILE_PATTERN, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, contentType: "application/json", body: JSON.stringify(data, (key, value) => (key === "coordinates" && Array.isArray(value) ? value.map((n) => (typeof n === "number" ? Number(n.toFixed(6)) : n)) : value)) });
  });
  const urls = [];
  bootRequestsFor(page, urls);
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  // A place with no business metadata is the same object for as long as the boot places stay; a rebuild makes new ones.
  await page.evaluate(() => { window.__bootPlace = state.landmarks.find((place) => !place.findSlug && !place.aliasIds); });
  await page.evaluate(() => mapDataHandOverSettled());
  expect(urls).toHaveLength(SOURCE_COUNT);
  expect(await page.evaluate(() => state.landmarks.includes(window.__bootPlace))).toBe(true);
});

test("a stale boot file never shrinks the places list while the source files rebuild it", async ({ page }) => {
  const real = await (await page.request.get("/data/boot-places.json")).json();
  const stale = {
    ...real,
    sources: { ...real.sources, "data/business-slugs.json": "0".repeat(64) },
    canonicalSources: { ...real.canonicalSources, "data/business-slugs.json": "0".repeat(64) },
  };
  await page.route("**/data/boot-places.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(stale) }));
  // The rebuild's request for one source file is held until the others have landed: a progressive rebuild would show only those meanwhile.
  let foodRequests = 0;
  let releaseFood = () => {};
  const foodHeld = new Promise((resolve) => { releaseFood = resolve; });
  await page.route(/\/data\/local-landmarks-food\.geojson/, async (route) => {
    foodRequests += 1;
    if (foodRequests > 1) await foodHeld;
    await route.continue();
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript((bootCount) => {
    window.__placeCounts = [];
    setInterval(() => {
      if (typeof state !== "undefined" && state.landmarks && state.landmarks.length >= bootCount) window.__sawBoot = true;
      if (window.__sawBoot) window.__placeCounts.push(state.landmarks.length);
    }, 5);
  }, real.count);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  await page.evaluate(() => { window.__bootPlace = state.landmarks.find((place) => !place.findSlug && !place.aliasIds); });
  // The verification download, then the rebuild's (held): the rebuild's other files land while the list is watched.
  await expect.poll(() => foodRequests, { timeout: 20000 }).toBe(2);
  const before = await page.evaluate(() => window.__placeCounts.length);
  await expect.poll(() => page.evaluate(() => window.__placeCounts.length), { timeout: 5000 }).toBeGreaterThan(before + 20);
  releaseFood();
  // The rebuilt list has replaced the boot places (new objects) once the swap has happened.
  await page.waitForFunction(() => !state.landmarks.includes(window.__bootPlace), null, { timeout: 30000 });
  await page.evaluate(() => mapDataHandOverSettled());
  const counts = await page.evaluate(() => window.__placeCounts);
  expect(counts.length).toBeGreaterThan(50);
  // A few places beyond the map's reach are cut once the forest outline lands, rebuild or not; a progressive rebuild drops by thousands.
  expect(Math.min(...counts)).toBeGreaterThanOrEqual(real.count - 50);
  expect(counts[counts.length - 1]).toBeGreaterThan(real.count - 50);
});

test("a place open during the rebuild stays open and is the rebuilt place", async ({ page }) => {
  const real = await (await page.request.get("/data/boot-places.json")).json();
  const stale = {
    ...real,
    sources: { ...real.sources, "data/business-slugs.json": "0".repeat(64) },
    canonicalSources: { ...real.canonicalSources, "data/business-slugs.json": "0".repeat(64) },
  };
  await page.route("**/data/boot-places.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(stale) }));
  let foodRequests = 0;
  let releaseFood = () => {};
  const foodHeld = new Promise((resolve) => { releaseFood = resolve; });
  await page.route(/\/data\/local-landmarks-food\.geojson/, async (route) => {
    foodRequests += 1;
    if (foodRequests > 1) await foodHeld;
    await route.continue();
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  const title = await page.evaluate(() => {
    const place = state.landmarks.find((p) => p.id && !p.findSlug && !p.aliasIds && p.name);
    window.__bootPlace = place;
    // The open place differs from the rebuilt one in something the panel shows.
    place.categoryLabel = "Stale boot label";
    state.selected = { type: "landmark", item: place };
    showLandmarkDetails(place, null);
    return document.getElementById("inspectorTitle").textContent;
  });
  await expect(page.locator("#inspectorType")).toHaveText("Stale boot label");
  releaseFood();
  await page.waitForFunction(() => !state.landmarks.includes(window.__bootPlace), null, { timeout: 30000 });
  await page.evaluate(() => mapDataHandOverSettled());
  // The open selection is the place now in the list, not the discarded boot object, and the panel still shows it.
  expect(await page.evaluate(() => state.selected.type === "landmark" && state.landmarks.includes(state.selected.item))).toBe(true);
  expect(await page.evaluate(() => state.selected.item.id === window.__bootPlace.id)).toBe(true);
  await expect(page.locator("#inspectorTitle")).toHaveText(title);
  await expect(page.locator("#inspectorType")).not.toHaveText("Stale boot label");
});

test("a landmark file that fails during the rebuild leaves the boot places as they are", async ({ page }) => {
  const real = await (await page.request.get("/data/boot-places.json")).json();
  const stale = {
    ...real,
    sources: { ...real.sources, "data/business-slugs.json": "0".repeat(64) },
    canonicalSources: { ...real.canonicalSources, "data/business-slugs.json": "0".repeat(64) },
  };
  await page.route("**/data/boot-places.json", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(stale) }));
  let foodRequests = 0;
  await page.route(/\/data\/local-landmarks-food\.geojson/, (route) => { foodRequests += 1; return route.fulfill({ status: 500, body: "" }); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  await page.evaluate(() => { window.__bootPlace = state.landmarks.find((place) => !place.findSlug && !place.aliasIds); });
  // The verification download, then the rebuild's; both failed.
  await expect.poll(() => foodRequests, { timeout: 20000 }).toBe(2);
  await page.evaluate(() => mapDataHandOverSettled());
  // A partial rebuild (everything but the food file) would have swapped in thousands fewer places.
  expect(await page.evaluate(() => state.landmarks.includes(window.__bootPlace))).toBe(true);
  expect(await page.evaluate(() => state.landmarks.length)).toBeGreaterThan(real.count - 50);
});

test("when roads fail, Search stops saying paths and roads are still loading", async ({ page }) => {
  let releaseRoads;
  const roadsHeld = new Promise((resolve) => { releaseRoads = resolve; });
  await page.route(/\/data\/local-roads\.geojson/, async (route) => { await roadsHeld; await route.fulfill({ status: 500, body: "" }); });
  // Nothing else may land after the failure and refresh Search by the way.
  await page.route(/\/data\/(local-environment|local-environment-buildings|epping-forest-land|epping-buffer-land)\.geojson|\/data\/forest-outline\.json/, () => {});
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="trees"]')?.classList.contains("done")
    && document.querySelector('[data-load-step="paths"]')?.classList.contains("done"), null, { timeout: 30000 });
  await page.click("#searchToggle");
  await page.fill("#mapSearchInput", "zzqxy nothing");
  await expect(page.locator("#mapSearchResults")).toContainText("Still loading paths and roads");
  releaseRoads();
  await expect(page.locator('[data-load-step="roads"]')).toHaveClass(/error/, { timeout: 30000 });
  await expect(page.locator("#mapSearchResults")).not.toContainText("Still loading");
});

test.describe("first visit with a service worker", () => {
  test.use({ serviceWorkers: "allow" });
  test("each landmark, folklore and business file is requested once", async ({ page, context }) => {
    // The page's own requests. Once the worker controls the page, each of its requests passes through the worker, which
    // shows as a worker request of the same URL: one download, seen twice. Those are set against the page's requests
    // that were answered by the worker; anything beyond them is the worker fetching the file on its own.
    const urls = [];
    const workerUrls = [];
    const passedThrough = [];
    let pageRequestsAnswered = 0;
    context.on("request", (request) => { if (SOURCE_FILE_PATTERN.test(request.url())) (request.serviceWorker() ? workerUrls : urls).push(request.url()); });
    context.on("requestfinished", async (request) => {
      if (request.serviceWorker() || !SOURCE_FILE_PATTERN.test(request.url())) return;
      const response = await request.response().catch(() => null);
      if (response && response.fromServiceWorker()) passedThrough.push(request.url());
      pageRequestsAnswered += 1;
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/nearby");
    await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
    await page.evaluate(() => mapDataHandOverSettled());
    // The worker's own background save (SYNC_DATA) starts once the page has handed its files over: let it run its course,
    // since that is where a second download would show.
    await expect.poll(() => page.evaluate(() => Boolean(state.offlineSave && state.offlineSave.complete)), { timeout: 60000 }).toBe(true);
    expect([...urls].sort()).toEqual([...new Set(urls)].sort());
    expect(urls).toHaveLength(SOURCE_COUNT);
    // A pass-through is the worker's answer to a page request, so it is counted once that request has finished.
    await expect.poll(() => pageRequestsAnswered === urls.length && workerUrls.length >= passedThrough.length).toBe(true);
    const ownDownloads = [...workerUrls];
    for (const url of passedThrough) {
      const at = ownDownloads.indexOf(url);
      if (at >= 0) ownDownloads.splice(at, 1);
    }
    expect(ownDownloads, "the worker does not download them again").toEqual([]);
  });
});
