// @ts-check
// The 3D Places map reads none of the flat map's big files (paths, roads, water and nature, buildings), so /places/ does
// not download them until something needs them (spec/spec-data-fetching.md "Load order after first paint").
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, steadyConnection } = require("./helpers");

const FLAT_FILES = ["local-paths.geojson", "local-roads.geojson", "local-environment.geojson", "local-environment-buildings.geojson"];

// A stand-in for the 3D engine (as test/e2e/137-places-map-3d.spec.js has): it is ready at once and covers the 2D map.
const FAKE_ENGINE = `window.PlacesMap3d = { create: async (host) => {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;background:#3d6b45";
  host.stage.appendChild(canvas);
  const map = {
    covering: false, slugs: loadedTowns().map((town) => town.slug), has: () => true, prepare: () => Promise.resolve(true), monuments: () => [],
    async open() { map.covering = true; return true; }, async enter() { map.covering = true; return true; },
    async drop() { map.covering = false; return true; }, async visit() { return true; }, async leave() { map.covering = true; return true; },
    async hide() { map.covering = false; return true; }, home: () => true, place: () => [180, 160], cow: () => null, nearer: () => false,
    hop() {}, choose() {}, flat: (places) => Float64Array.from(places.flat()), spread: (at, out) => out.fill(160), ahead: null,
    lens: { key: "here", scale: 8, lean: 0.7, nearer: 10, at: [0, 0], moving: false, spread: (at, out) => out.fill(160) },
    springs: (slugs) => slugs.map(() => ({ at: [180, 160], up: true })), live() {}, buses() {}, hit: () => null,
    hover() {}, point() {}, mapDrawn() {}, fresh() {}, resize() {}, destroy() { canvas.remove(); },
  };
  return map;
} };`;

async function open(page, path, { broken = false } = {}) {
  const asked = [];
  page.on("request", (request) => {
    const file = new URL(request.url()).pathname.replace(/^\/data\//, "");
    if (FLAT_FILES.includes(file)) asked.push(file);
  });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(steadyConnection);
  await page.addInitScript(() => { window.__placesMap3dForce = true; });
  await page.route(/\/js\/places-map-3d\.js/, (route) => (broken ? route.abort() : route.fulfill({ contentType: "text/javascript", body: FAKE_ENGINE })));
  await page.goto(path);
  await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded && routerBooting === false);
  return asked;
}

// The forest is up, the places and the forest land (which follow the old paths and roads) are in, and nothing is in flight.
async function settledForest(page) {
  await expect(page.locator("#placesMapStage")).toHaveAttribute("data-mode", "forest");
  await page.waitForFunction(() => state.layers.length > 0);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#loadingOverlay")).toBeHidden();
}

const expectAllLoaded = async (page, asked) => {
  await expect.poll(() => [...new Set(asked)].sort()).toEqual([...FLAT_FILES].sort());
  await page.waitForFunction(() => state.paths.length > 0 && state.roads.length > 0 && state.environmentFeatures.length > 0 && state.buildingFeatures.length > 0);
};

test("the 3D forest on /places/ comes up without downloading the flat map's big files, and Search then loads them @desktop", async ({ page }) => {
  const asked = await open(page, "/places/");
  await settledForest(page);
  expect(asked).toEqual([]);
  await page.locator("#searchToggle").click();
  await expect(page.locator("#inspectorTitle")).toHaveText("Search");
  await expectAllLoaded(page, asked);
});

test("a town opened from the 3D forest loads the flat map's files @desktop", async ({ page }) => {
  const asked = await open(page, "/places/");
  await settledForest(page);
  expect(asked).toEqual([]);
  await page.locator('[data-forest-town="epping"]').dispatchEvent("click");
  await expect(page).toHaveURL(/\/places\/epping\/$/);
  await expectAllLoaded(page, asked);
});

test("with 3D view off, /places/ is the flat map and loads its files as before @desktop", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-3d-off-v1", "1"));
  const asked = await open(page, "/places/");
  await expectAllLoaded(page, asked);
});

test("where the 3D engine fails to load on /places/, the flat map comes up with its files @desktop", async ({ page }) => {
  const asked = await open(page, "/places/", { broken: true });
  await expectAllLoaded(page, asked);
});

test("turning 3D view off from the 3D forest loads the flat map's files @desktop", async ({ page }) => {
  const asked = await open(page, "/places/");
  await settledForest(page);
  expect(asked).toEqual([]);
  await page.locator("#inspector").getByRole("button", { name: "Settings" }).or(page.locator("#settingsToggle")).first().click();
  await page.locator('input[name="settingsMap3d"][value="off"]').check();
  await expectAllLoaded(page, asked);
});

test("files asked for with no signal come in once the signal is back, water and areas with them @desktop", async ({ page, context }) => {
  const asked = await open(page, "/places/");
  await settledForest(page);
  await context.setOffline(true);
  await page.locator("#searchToggle").click();
  await page.waitForFunction(() => missingWalkLayers.size === 2 && loadStepStatus.get("environment") === "error");
  expect(await page.evaluate(() => state.environmentFeatures.length)).toBe(0);
  await context.setOffline(false);
  await expectAllLoaded(page, asked);
});
