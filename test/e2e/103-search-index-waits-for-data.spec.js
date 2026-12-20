// @ts-check
// The search index (every named tree, place, path and road, normalised for matching) is the most expensive thing
// Search needs, and Search is not open at boot. It used to be built as soon as the map first drew, over whatever
// had arrived, and again as each dataset landed. It is now built in idle time once every dataset has arrived (or
// failed), or when Search opens, whichever is first. spec/spec-data-fetching.md "Boot work".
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

  // Longer than the idle callbacks' own two second bound: anything meant to run at boot has run by now.
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => _searchIndex === null), "no index is built over partial data").toBe(true);

  release();
  await page.waitForFunction(() => loadStepStatus.get("roads") === "done");
  await page.waitForFunction(() => _searchIndex !== null, null, { timeout: 15_000 });
});

test("opening Search with data still arriving still shows a working Search", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby");
  await page.evaluate(() => { _searchIndex = null; });
  await page.evaluate(() => openSearchScreen());
  expect(await page.evaluate(() => _searchIndex !== null), "Search builds the index itself when opened first").toBe(true);
});
