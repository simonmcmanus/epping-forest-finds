// @ts-check
// On a category landing (/nearby/trees/) the filter rail is the page's own lens: picking another chip changes the
// chip's pressed state, the address bar and the map/list together, and Back returns to the landing.
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const FOREST_LOCATION = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: FOREST_LOCATION, permissions: ["geolocation"] });

const icon = (page, key) => page.locator(`#inspectorBody .rail-ico[data-rail-key="${key}"]`);
const chip = (page, key) => page.locator(`#inspectorBody .rail-chip[data-rail-sub="${key}"]`);
const filters = (page) => page.evaluate(() => state.overviewFilters.slice().sort().join());
const path = (page) => page.evaluate(() => window.location.pathname + window.location.search);

/** Kinds the map shows right now (every place of the active filters), and the names the Nearby list shows. */
const kindsOnMap = (page) => page.evaluate(() => Array.from(new Set(allEntriesForActiveFilters().map((e) => e.kind))));
const listNames = (page) => page.locator(".nearest-list .nearest-item").evaluateAll((rows) => rows.map((row) => row.textContent.trim().split("\n")[0].trim()));

async function open(page, url) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, url);
  await waitForUiToSettle(page);
}

test.describe("picking filters on a category landing", () => {
  test("Cows then Ponds & streams on /nearby/trees/ update the chip, the URL and the map together", async ({ page }) => {
    await open(page, "/nearby/trees/");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");

    await chip(page, "cows").click();
    await waitForUiToSettle(page);
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
    expect(await filters(page)).toBe("cows,trees");
    expect(await path(page)).toMatch(/^\/nearby\?.*show=trees,cows$/);
    await expect.poll(() => listNames(page)).toContain("Hilda");
    await expect(page.locator(".rail-ico.is-on .rail-n-val")).toHaveText("2");

    await chip(page, "ponds_streams").click();
    await waitForUiToSettle(page);
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "true");
    expect(await filters(page)).toBe("cows,ponds_streams,trees");
    // Trees + Cows + Ponds & streams is the whole Nature group, so the address is the group's page.
    expect(await path(page)).toBe("/nearby/nature/");
    await expect.poll(() => kindsOnMap(page)).toEqual(expect.arrayContaining(["ponds_streams", "tree"]));
    await expect(page.locator(".rail-ico.is-on .rail-n-val")).toHaveText("3");

    await page.goBack();
    await waitForUiToSettle(page);
    expect(await filters(page)).toBe("cows,trees");
    await expect(page.locator(".rail-ico.is-on .rail-n-val")).toHaveText("2");
    await page.goBack();
    await waitForUiToSettle(page);
    expect(await filters(page)).toBe("trees");
    expect(await path(page)).toBe("/nearby/trees/");
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "false");
  });

  test("selecting one subfilter on its own writes that subfilter's landing URL", async ({ page }) => {
    await open(page, "/nearby/trees/");
    await chip(page, "cows").click();
    await waitForUiToSettle(page);
    await chip(page, "trees").click();
    await waitForUiToSettle(page);
    expect(await filters(page)).toBe("cows");
    expect(await path(page)).toBe("/nearby/cows/");
    await expect(chip(page, "cows")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => Array.from(new Set(await listNames(page)))).toEqual(["Hilda", "Nellie"]);
  });
  test("Ponds & streams on /nearby/trees/ selects its chip, names the set in the URL, shows water on the map, one history entry per pick, and is kept as the reader's set", async ({ page }) => {
    await open(page, "/nearby/trees/");
    const before = await page.evaluate(() => history.length);
    await chip(page, "ponds_streams").click();
    await waitForUiToSettle(page);
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".rail-ico.is-on .rail-n-val")).toHaveText("2");
    expect(await path(page)).toMatch(/^\/nearby\?.*show=trees,ponds_streams$/);
    expect(await filters(page)).toBe("ponds_streams,trees");
    await expect.poll(() => kindsOnMap(page)).toEqual(expect.arrayContaining(["ponds_streams", "tree"]));
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    // A rail pick is saved on a landing as on plain Nearby: a reload of plain Nearby keeps it.
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(FILTER_STATE_KEY)).filters.slice().sort().join());
    expect(saved).toBe("ponds_streams,trees");
    await page.goBack();
    await waitForUiToSettle(page);
    expect(await path(page)).toBe("/nearby/trees/");
    await expect(chip(page, "ponds_streams")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "trees")).toHaveAttribute("aria-pressed", "true");
  });
});
