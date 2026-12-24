/**
 * When the Nearby list has no match inside the walking radius but the chosen type has matches outside it, the list
 * says so, counts the ones a wider radius would reach, and offers a button that brings those in
 * (spec/spec-data-rendering.md, "Nearby list: outside your search area").
 */
const { test, expect } = require("@playwright/test");
const { setup, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

test.use({ geolocation: { latitude: 51.6405, longitude: 0.0485, accuracy: 10 }, permissions: ["geolocation"] });

const STATE = "#inspectorBody .nearby-outside-area";

// A one-minute ring around High Beach holds no pub, but pubs sit a few minutes away.
async function pubsOutsideTheRing(page) {
  await page.evaluate(() => {
    setOverviewFilters(["pubs"]);
    applyWalkingRadiusChange(1);
  });
  await waitForUiToSettle(page);
}

// The only cow is about 11 km north of the reader, well past the hour's walk the radius stops at.
async function cowsPastTheWidestRadius(page) {
  await page.evaluate(() => {
    const { latitude, longitude } = state.userLocation;
    state.cows = [{ ...state.cows[0], latitude: latitude + 0.1, longitude, point: projectLonLat(longitude, latitude + 0.1) }];
    setOverviewFilters(["cows"]);
    applyWalkingRadiusChange(10);
  });
  await waitForUiToSettle(page);
}

const TREE_CELL = "chunk-lat5164_lon4.json";
const townTree = (id, longitude) => ({ id, kind: "ordinary", lat: 51.6405, lon: longitude, towns: ["chingford"], species: { latin: "Acer campestre", common: "Field Maple" }, attributes: {} });

// Trees only, a one-minute ring, and one veteran tree `north` degrees away (ten minutes' walk unless told otherwise). The reader stands in a town-tree cell with
// no tree in it; the next cell west, too far for the ring to have asked for it, holds two. `cell` answers a request for either file.
async function treesOutsideTheRing(page, cell, north = 0.006) {
  await page.route(/\/data\/town-trees\//, (route) => {
    const file = route.request().url().split("/data/town-trees/")[1];
    if (file !== "index.json") return cell(route, file);
    return route.fulfill({ json: { version: 1, sources: [], towns: {}, chunks: [
      { key: "lat5164_lon4", count: 0, file: TREE_CELL },
      { key: "lat5164_lon3", count: 2, file: "chunk-lat5164_lon3.json" },
    ] } });
  });
  await setup(page);
  await page.evaluate((north) => {
    const { latitude, longitude } = state.userLocation;
    state.trees = [{ ...state.trees[0], latitude: latitude + north, longitude, point: projectLonLat(longitude, latitude + north) }];
    setOverviewFilters(["trees"]);
    applyWalkingRadiusChange(1);
  }, north);
  await waitForUiToSettle(page);
}

test.describe("Nearby: outside your search area, with town trees not loaded", () => {
  const LOADING = "Loading public and protected trees…";

  /** Keeps the reader's own cell from arriving until it is let go. */
  function heldCell() {
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    return { release, cell: async (route) => { await released; await route.fulfill({ json: { trees: [] } }); } };
  }
  const farCell = (route, file) => route.fulfill({ json: { trees: file === TREE_CELL ? [] : [townTree("gla:1", 0.0399), townTree("gla:2", 0.0398)] } });

  test("nothing is said to be missing while the trees round the reader are still loading", async ({ page }) => {
    const { release, cell } = heldCell();
    try {
      await treesOutsideTheRing(page, cell);
      await expect(page.locator("#inspectorBody .town-trees-note")).toHaveText(LOADING);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await expect(page.locator("#inspectorBody")).not.toContainText("found nearby");
      await expect(page.locator("#inspectorBody")).not.toContainText("search area");
    } finally {
      release();
    }
    await expect(page.locator(STATE)).toContainText("No trees found nearby.");
  });

  test("a wider radius whose trees have not loaded is offered without a count, or a claim that the tree named is the closest", async ({ page }) => {
    await treesOutsideTheRing(page, farCell);
    const block = page.locator(STATE);
    await expect(block.locator("p")).toHaveText(/^No trees found nearby\. One is \d+\s?m away, outside your search area\.$/);
    await block.getByRole("button", { name: /^Search \d+ min$/ }).click();
    await expect(page.locator(STATE)).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item", { hasText: "Field Maple" })).toHaveCount(2);
  });

  test("a tree past the widest radius is not called the closest while nearer trees have not loaded", async ({ page }) => {
    await treesOutsideTheRing(page, farCell, 0.1);
    const block = page.locator(STATE);
    await expect(block).toHaveText(/^No trees found nearby\. One is 11(\.\d)?\s?km away, outside your search area\.$/);
    await expect(block.getByRole("button")).toHaveCount(0);
  });

  test("snapshot: nearby list with the closest tree outside the search area while trees load", async ({ page }) => {
    const { release, cell } = heldCell();
    try {
      await treesOutsideTheRing(page, cell);
      await expect(page.locator("#inspectorBody .town-trees-note")).toHaveText(LOADING);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("nearby-outside-search-area-trees-loading.png");
    } finally {
      release();
    }
  });

  test("snapshot: nearby list offering a wider radius whose trees have not loaded", async ({ page }) => {
    await treesOutsideTheRing(page, farCell);
    await expect(page.locator(STATE)).toContainText("One is");
    await expect(page.locator(STATE).getByRole("button")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-outside-search-area-trees-unknown.png");
  });
});

test.describe("Nearby: outside your search area", () => {
  test.beforeEach(async ({ page }) => { await setup(page); });

  test("counts the matches outside the search area, and the button brings in that many", async ({ page }) => {
    await pubsOutsideTheRing(page);
    const block = page.locator(STATE);
    await expect(block).toBeVisible();
    await expect(block).toContainText(/^No pubs and bars found nearby\./);
    const text = await block.locator("p").innerText();
    const [, count] = /(\d+) (?:pub or bar is|pubs and bars are) outside your search area\.$/.exec(text) || [];
    expect(Number(count), text).toBeGreaterThan(0);
    const button = block.getByRole("button", { name: /^Search \d+ min$/ });
    await expect(button).toBeVisible();
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await button.click();
    await waitForUiToSettle(page);
    await expect(page.locator(STATE)).toHaveCount(0);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBeGreaterThan(1);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item.out-of-radius")).toHaveCount(0);
    // The heading counts what the wider radius holds: the number the sentence promised.
    await expect(page.locator("#inspectorType")).toContainText(new RegExp(`^${count} Pubs and bars around`));
  });

  test("matches past the widest walking radius give their distance, with no Search button that would find nothing", async ({ page }) => {
    await cowsPastTheWidestRadius(page);
    const block = page.locator(STATE);
    await expect(block).toHaveText(/^No cows found nearby\. The closest is 11(\.\d)?\s?km away, outside your search area\.$/i);
    await expect(block.getByRole("button")).toHaveCount(0);
  });

  test("a list with matches inside the radius shows no outside-your-search-area state", async ({ page }) => {
    await page.evaluate(() => { setOverviewFilters(["pubs"]); applyWalkingRadiusChange(30); });
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator(STATE)).toHaveCount(0);
  });

  test("snapshot: nearby list with matches only outside the search area", async ({ page }) => {
    await pubsOutsideTheRing(page);
    await expect(page.locator(STATE)).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-outside-search-area.png");
  });

  test("snapshot: nearby list with matches only past the widest walking radius", async ({ page }) => {
    await cowsPastTheWidestRadius(page);
    await expect(page.locator(STATE)).toContainText("The closest is");
    await expect(page.locator(STATE).getByRole("button")).toHaveCount(0);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-past-widest-radius.png");
  });
});
