// @ts-check
// The search index (every named tree, place, path and road, normalised for matching) is the most expensive thing
// Search needs, and Search is not open at boot. It used to be built as soon as the map first drew, over whatever
// had arrived, and again as each dataset landed. It is now built in idle time once every dataset has arrived (or
// failed), or when Search opens, whichever is first. spec/spec-data-fetching.md "Search index timing".
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap } = require("./helpers");

test("the search index is not built while map data is still arriving, then is built once it has arrived", async ({ page }) => {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await page.route("**/data/local-roads.geojson", async (route) => { await released; await route.continue(); });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await page.waitForFunction(() => state.dataLoaded === true && loadStepStatus.get("places") === "done");
  expect(await page.evaluate(() => loadStepStatus.get("roads"))).toBe("loading");

  // Count builds, and run the idle preparation again now, while roads are still arriving. Its last step is the walks warm-up,
  // so once that has run, the step that would build the index has run too (no waiting on a timer).
  await page.evaluate(() => {
    window.__indexBuilds = 0;
    window.__prepareDone = false;
    const build = buildSearchIndex;
    buildSearchIndex = function () { window.__indexBuilds += 1; return build.apply(this, arguments); };
    const warm = warmWalksPage;
    warmWalksPage = function () { try { return warm.apply(this, arguments); } finally { window.__prepareDone = true; } };
    prepareNavScreensWhenIdle();
  });
  await page.waitForFunction(() => window.__prepareDone === true, null, { timeout: 15_000 });
  expect(await page.evaluate(() => window.__indexBuilds), "no index is built over partial data").toBe(0);

  release();
  await page.waitForFunction(() => loadStepStatus.get("roads") === "done");
  await page.waitForFunction(() => window.__indexBuilds > 0, null, { timeout: 15_000 });
});

test("opening Search with data still arriving still shows a working Search", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby");
  await page.evaluate(() => { _searchIndex = null; });
  await page.evaluate(() => openSearchScreen());
  expect(await page.evaluate(() => _searchIndex !== null), "Search builds the index itself when opened first").toBe(true);
});
