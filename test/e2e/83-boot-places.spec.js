/**
 * The places list is built from data/boot-places.json (scripts/generate-boot-places.js), and must be exactly what the
 * source files produce: the same places, names, categories, filter membership and coordinates. This loads the app both
 * ways (the boot file served, then the boot file missing so the loader falls back to the landmark GeoJSON) and compares
 * what each shows. spec/spec-data-fetching.md "First-screen places file".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi } = require("./helpers");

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
    })).sort((a, b) => String(a.id).localeCompare(String(b.id)) || String(a.name).localeCompare(String(b.name)));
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
  await page.route(/\/data\/(local-landmarks-[a-z]+\.geojson|epping_forest_folklore_locations\.json|business-slugs\.json)$/, (route) => { heldUrls.push(route.request().url()); held.push(route); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => document.querySelector('[data-load-step="places"]')?.classList.contains("done"));
  expect(await page.evaluate(() => state.landmarks.length)).toBeGreaterThan(5000);
  expect(await page.evaluate(() => document.querySelectorAll("#inspector .nearest-icon").length)).toBeGreaterThan(0);

  // They are still downloaded (for the offline cache) once the browser is idle.
  await expect.poll(() => heldUrls.length, { timeout: 15000 }).toBe(9);
  for (const route of held) await route.continue();
});
