/**
 * The beta public-realm and protected trees of Chingford, Woodford, Wanstead, Leytonstone, Walthamstow and Leyton.
 * spec/spec-data-fetching.md "Town trees", spec/spec-data-rendering.md "Town trees".
 *
 * The data is this file's own fixture (data/town-trees/ is served by route), so a data refresh cannot change these screens.
 */

const { test, expect } = require("@playwright/test");
const { useSourcePlaces, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw, settleCamera, expectPictureClearOfText } = require("./helpers");

const HERE = { latitude: 51.632, longitude: 0.0095, accuracy: 10 };
test.use({ geolocation: HERE, permissions: ["geolocation"] });
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });

const source = (id, name, attribution) => ({ id, name, licence: "Open Government Licence v3.0", attribution, url: "https://www.data.gov.uk/", retrieved: "2026-12-22" });
const INDEX = {
  version: 1,
  generated: "2026-12-22",
  sources: [
    source("gla-public-realm-2025-11", "London public realm trees", "Greater London Authority / GiGL."),
    { ...source("waltham-forest-tpo", "Waltham Forest tree preservation orders", "London Borough of Waltham Forest via MHCLG Planning Data."), orderUrl: "https://www.walthamforest.gov.uk/neighbourhoods/conservation-and-trees/tree-preservation-orders" },
  ],
  towns: { chingford: { ordinary: 1, protected: 1 }, woodford: { ordinary: 0, protected: 0 } },
  chunks: [
    { key: "lat5163_lon0", count: 2, file: "chunk-lat5163_lon0.json" },
    { key: "lat5156_lon1", count: 0, file: "chunk-lat5156_lon1.json" },
  ],
};
const CHUNK = {
  chunkKey: "lat5163_lon0",
  trees: [
    { id: "gla:1", kind: "ordinary", sourceIds: ["gla:1"], lat: 51.63205, lon: 0.00952, towns: ["chingford"], species: { latin: "Acer campestre", common: "Field Maple" }, tpo: null, attributes: { location: "Highways", maintainer: "LB Waltham Forest", ageCategory: "Young (0-15)", trunkSize: "10 cm", heightM: "5 m" } },
    { id: "tpo:9", kind: "protected", sourceIds: ["tpo:9"], lat: 51.6321, lon: 0.0096, towns: ["chingford"], species: null, tpo: { reference: "TPO_point_ref_9", order: "11/02", orderStatus: "matched", quality: "authoritative" }, attributes: {} },
  ],
};

/** Serves the fixture; `chunk` decides what happens to the cell file. Returns the URLs asked for. */
async function serveTownTrees(page, { index = INDEX, chunk = (route) => route.fulfill({ json: CHUNK }) } = {}) {
  const asked = [];
  await page.route(/\/data\/town-trees\//, async (route) => {
    const url = route.request().url();
    asked.push(url.split("/data/town-trees/")[1]);
    if (url.endsWith("index.json")) return route.fulfill({ json: index });
    return chunk(route);
  });
  return asked;
}

// The age card shows a year, so the date is frozen.
const FIXED_NOW = new Date("2026-12-23T12:00:00Z");

async function open(page, urlPath) {
  await page.clock.setFixedTime(FIXED_NOW);
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath, { suppressAdventure: true });
  await page.waitForFunction(() => loadedTowns());
  await waitForUiToSettle(page);
}

/** The town's Nearby list with only the Trees chip on, the way the About tile opens it. */
async function openTreesList(page) {
  await open(page, "/places/chingford/");
  await page.locator(".town-stat", { hasText: "notable tree" }).click();
  await waitForUiToSettle(page);
}

async function snapshot(page, name) {
  await waitForUiToSettle(page);
  await settleCamera(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot(name, { fullPage: false });
}

const row = (page, text) => page.locator(".nearest-item", { hasText: text }).first();

test("a town's About tab counts its notable trees together and opens them in its Nearby list", async ({ page }) => {
  const asked = await serveTownTrees(page);
  await open(page, "/places/chingford/");
  await expect(page.locator(".town-stat", { hasText: "notable tree" })).toHaveCount(1);
  await expect(page.locator(".town-stat", { hasText: /veteran|public|protected tree/ })).toHaveCount(0);
  await page.locator(".town-stat", { hasText: "notable tree" }).click();
  await expect(row(page, "Field Maple")).toContainText("Public-realm tree");
  await expect(row(page, "Protected tree (TPO)")).toBeVisible();
  // Opening the town reads only the cells it needs, so the far cell is not fetched.
  expect(asked).not.toContain("chunk-lat5156_lon1.json");
});

test("a protected tree opens its own page, and its link opens it again after a reload", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await row(page, "Protected tree (TPO)").click();
  const body = page.locator("#inspectorBody");
  await expect(body).toContainText("TPO_point_ref_9");
  await expect(body).toContainText("does not mean the tree is publicly accessible");
  await expect(body).toContainText("London Borough of Waltham Forest via MHCLG Planning Data");
  await expect(body).not.toContainText(/verify|coin/i);
  await expect(page).toHaveURL(/#towntree=/);
  await page.reload();
  await expect(body).toContainText("TPO_point_ref_9");
  await expect(page.locator("#inspectorTitle")).toHaveText("Protected tree");
});

test("a tree file that cannot be fetched is said so, and Retry brings the trees", async ({ page }) => {
  let failing = true;
  await serveTownTrees(page, { chunk: (route) => (failing ? route.abort() : route.fulfill({ json: CHUNK })) });
  await openTreesList(page);
  const note = page.locator(".town-trees-note");
  await expect(note).toContainText("couldn't be loaded");
  failing = false;
  await note.getByRole("button", { name: "Retry" }).click();
  await expect(row(page, "Field Maple")).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("after the Trees tile and Back, one Back leaves the town's Walks tab for the town, also after the list draws itself again @desktop", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/places\/chingford\/$/);
  await page.locator('#inspectorBody .town-tab[data-town-tab="walks"]').click();
  await expect(page).toHaveURL(/\/places\/chingford\/walks\/$/);
  await waitForUiToSettle(page);
  // As late data does: the list is drawn again while the reader does nothing.
  await page.evaluate(() => {
    _overviewListKey = "";
    selectOverview();
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/places\/chingford\/$/);
  await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
});

test("snapshot: town About with its notable trees count", async ({ page }) => {
  await serveTownTrees(page);
  await open(page, "/places/chingford/");
  await expect(page.locator(".town-stat", { hasText: "notable tree" })).toBeVisible();
  await snapshot(page, "town-trees-about.png");
});

test("snapshot: town About where there are no public or protected trees", async ({ page }) => {
  await serveTownTrees(page);
  await open(page, "/places/woodford/");
  await expect(page.locator(".town-stat", { hasText: "notable tree" })).toBeVisible();
  await expect(page.locator(".town-stat-note")).toHaveCount(0);
  await snapshot(page, "town-trees-about-none.png");
});

test("snapshot: town About where there is no protected tree data", async ({ page }) => {
  await serveTownTrees(page, { index: { ...INDEX, towns: { ...INDEX.towns, woodford: { ordinary: 1, protected: 0 } } } });
  await open(page, "/places/woodford/");
  await expect(page.locator(".town-stat", { hasText: "notable tree" })).toContainText("No protected tree data yet for this town");
  await snapshot(page, "town-trees-about-no-protected.png");
});

test("snapshot: Nearby heading counting notable trees", async ({ page }) => {
  await serveTownTrees(page);
  await open(page, "/nearby");
  await page.evaluate(() => setOverviewFilters(["trees"], { persist: false }));
  const heading = page.locator("#inspectorType");
  await expect(heading).toContainText(/\d+ notable trees around you/);
  await expect(heading).not.toContainText(/veteran|public tree|protected tree/);
  await expect(row(page, "Field Maple")).toBeVisible();
  await snapshot(page, "town-trees-nearby-counts.png");
});

test("snapshot: town Trees list with public and protected trees", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await expect(row(page, "Field Maple")).toBeVisible();
  await snapshot(page, "town-trees-list.png");
});

test("snapshot: town Trees list while the public and protected trees load", async ({ page }) => {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await serveTownTrees(page, { chunk: async (route) => { await released; await route.fulfill({ json: CHUNK }); } });
  try {
    await openTreesList(page);
    await expect(page.locator(".town-trees-note")).toContainText("Loading public and protected trees");
    await page.locator(".town-trees-note").scrollIntoViewIfNeeded();
    await snapshot(page, "town-trees-list-loading.png");
  } finally {
    release();
  }
});

test("snapshot: town Trees list when the trees cannot be loaded", async ({ page }) => {
  await serveTownTrees(page, { chunk: (route) => route.abort() });
  await openTreesList(page);
  await expect(page.locator(".town-trees-note")).toContainText("couldn't be loaded");
  await page.locator(".town-trees-note").scrollIntoViewIfNeeded();
  await snapshot(page, "town-trees-list-error.png");
});

test("snapshot: protected tree page", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await row(page, "Protected tree (TPO)").click();
  await expect(page.locator("#inspectorBody")).toContainText("TPO_point_ref_9");
  await snapshot(page, "town-tree-protected-page.png");
});

test("snapshot: public-realm tree page", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await row(page, "Field Maple").click();
  await expect(page.locator("#inspectorBody")).toContainText("Trunk diameter (recorded)");
  await expect(page.locator("#inspectorBody .sources-block").last()).toContainText("Greater London Authority / GiGL.");
  await snapshot(page, "town-tree-public-page.png");
});

test("snapshot: Nearby heading where the town has no protected tree data", async ({ page }) => {
  // The same spot, counted as a Woodford-style town: public trees there, no protected records.
  await page.context().setGeolocation({ latitude: 51.6065, longitude: 0.0299, accuracy: 10 });
  const tree = { ...CHUNK.trees[0], lat: 51.60655, lon: 0.02992, towns: ["woodford"] };
  const index = { ...INDEX, towns: { ...INDEX.towns, woodford: { ordinary: 1, protected: 0 } }, chunks: [{ key: "lat5160_lon2", count: 1, file: "chunk-lat5160_lon2.json" }] };
  await serveTownTrees(page, { index, chunk: (route) => route.fulfill({ json: { chunkKey: "lat5160_lon2", trees: [tree] } }) });
  await open(page, "/nearby");
  await page.evaluate(() => setOverviewFilters(["trees"], { persist: false }));
  await expect(page.locator("#inspectorType")).toContainText("No protected tree data yet for this town");
  await expect(row(page, "Field Maple")).toBeVisible();
  await snapshot(page, "town-trees-nearby-no-protected.png");
});

test("snapshot: town About when the public and protected trees cannot be loaded", async ({ page }) => {
  await page.route(/\/data\/town-trees\//, (route) => route.abort());
  await open(page, "/places/chingford/");
  await expect(page.locator(".town-about")).toBeVisible();
  await expect(page.locator(".town-trees-note")).toContainText("Public and protected tree counts aren't available.");
  await page.locator(".town-trees-note").scrollIntoViewIfNeeded();
  await snapshot(page, "town-trees-about-error.png");
});

test("snapshot: public tree age and girth sheet", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await row(page, "Field Maple").click();
  await page.locator("#inspectorBody .tree-age-info-button").click();
  const sheet = page.locator("#inspectorBody .tree-age-info");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("p").first()).toContainText("The record gives a trunk size");
  await snapshot(page, "town-tree-age-info.png");
});

test("snapshot: foot of the public tree page with its technical data open and sources", async ({ page }) => {
  await serveTownTrees(page);
  await openTreesList(page);
  await row(page, "Field Maple").click();
  await page.locator("#inspectorBody .technical-details summary").click();
  await expect(page.locator("#inspectorBody .technical-details")).toHaveAttribute("open", "");
  const sources = page.locator("#inspectorBody .sources-block").last();
  await sources.scrollIntoViewIfNeeded();
  await expect(sources).toBeInViewport();
  await snapshot(page, "town-tree-public-foot.png");
});

test("a visitor outside the six towns downloads no town tree cells in the background", async ({ page }) => {
  // Central London, outside the six towns: nothing the reader's position asks for can fetch a cell, and the background
  // download does not fetch one either, so no cell file is requested once the app has loaded.
  await page.context().setGeolocation({ latitude: 51.5074, longitude: -0.1278, accuracy: 10 });
  await skipOnboarding(page);
  await mockCowApi(page);
  const asked = await serveTownTrees(page);
  await gotoAndWaitForMap(page, "/nearby", { suppressAdventure: true });
  // Past the background download's delay.
  await page.waitForFunction(() => townTreePrefetch.due);
  expect(await page.evaluate(() => townTreePrefetch.started)).toBe(false);
  expect(asked.filter((file) => file !== "index.json")).toEqual([]);
});

for (const fontSize of [16, 32]) {
  test(`on a 320px-wide phone with ${fontSize}px text, a town tree's picture covers none of its age and girth words`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await serveTownTrees(page);
    await open(page, "/nearby#towntree=lat5163_lon0~gla:1");
    await page.evaluate((px) => { document.documentElement.style.fontSize = `${px}px`; }, fontSize);
    const card = page.locator("#inspectorBody .tree-measurement-story");
    await expect(card.locator("dt").last()).toHaveText("Girth (estimate)");
    await expect(card.locator(".tree-history img")).toHaveCount(1);
    await waitForUiToSettle(page);
    await expectPictureClearOfText(card);
  });
}
