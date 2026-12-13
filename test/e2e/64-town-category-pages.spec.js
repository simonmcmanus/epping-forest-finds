/**
 * Town category pages (/towns/<town>/<category>/): the app page itself, pre-filtered to one category and
 * restricted to one town. spec/spec-data-rendering.md "Town category pages", spec/spec-marketing.md section 6.8.
 * The generated pages are gitignored build output written once by global-setup.js.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

// Loughton's centre (data/towns.json). The live list is checked with a real location here, which orders it by the
// visitor's distance; the set of places must still be the static list's.
const LOUGHTON_CENTRE = { latitude: 51.6482, longitude: 0.0556 };
const PUBS = "/towns/loughton/pubs/";

async function listed(page) {
  return page.evaluate(() => [...document.querySelectorAll("#inspectorBody .nearest-item .nearest-name")].map((el) => el.textContent.trim()));
}

async function openLive(page, urlPath, { located = false } = {}) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (located) {
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation(LOUGHTON_CENTRE);
  }
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => document.querySelector("#inspectorBody .town-crumb"));
  await waitForUiToSettle(page);
}

test.describe("town category pages", () => {
  test("the page shows the town's places for the category before any script runs", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto(PUBS);
      await expect(page.locator("#inspectorTitle")).toHaveText("Pubs in Loughton");
      await expect(page.locator("#inspectorType")).toHaveText(/^\d+ pubs in the parish$/);
      const names = await listed(page);
      expect(names.length).toBeGreaterThan(3);
      const count = Number((await page.locator("#inspectorType").textContent()).split(" ")[0]);
      expect(names).toHaveLength(count);
      // A way back to the town page, and the distances are from the town centre (no location was asked for).
      await expect(page.getByRole("link", { name: /‹ Loughton/ })).toHaveAttribute("href", "/towns/loughton/");
      await expect(page.locator(".nearest-item .walk-chip").first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("the booted app lists the same places as the page, and the panel does not change at the handoff", async ({ browser, baseURL, page }) => {
    const staticContext = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const staticPage = await staticContext.newPage();
    let staticNames;
    let staticTitle;
    try {
      await staticPage.goto(PUBS);
      staticNames = await listed(staticPage);
      staticTitle = await staticPage.locator("#inspectorTitle").textContent();
    } finally {
      await staticContext.close();
    }
    await openLive(page, PUBS);
    // No location asked or given: the static list is still the one on screen, same heading, same places.
    await expect(page.locator("#inspectorTitle")).toHaveText(staticTitle);
    expect(await listed(page)).toEqual(staticNames);
    await expect(page.locator("#inspectorBody .town-subchip.is-on")).toContainText("Pubs");
    // The static rail has become the live one: a chip is a button now.
    await expect(page.locator("#inspectorBody .rail-ico").first()).toHaveJSProperty("tagName", "BUTTON");
  });

  test("with a real location the live list still has exactly the town's places for the category", async ({ browser, baseURL, page }) => {
    const staticContext = await browser.newContext({ baseURL, javaScriptEnabled: false });
    const staticPage = await staticContext.newPage();
    let staticNames;
    try {
      await staticPage.goto(PUBS);
      staticNames = await listed(staticPage);
    } finally {
      await staticContext.close();
    }
    await openLive(page, PUBS, { located: true });
    await page.waitForFunction(() => typeof hasRealLocation === "function" && hasRealLocation());
    await expect.poll(() => listed(page).then((names) => [...names].sort())).toEqual([...staticNames].sort());
    await expect(page.locator("#inspectorType")).toHaveText(`${staticNames.length} pubs in the parish`);
  });

  test("the breadcrumb takes the reader to the town page itself", async ({ page }) => {
    await openLive(page, PUBS);
    await page.getByRole("link", { name: /‹ Loughton/ }).click();
    await expect(page).toHaveURL(/\/towns\/loughton\/$/);
    // The town page is the standalone page, not the app.
    await expect(page.getByRole("heading", { level: 1, name: "Loughton" })).toBeVisible();
    await expect(page.locator("#mapCanvas")).toHaveCount(0);
  });

  test("a sub-filter chip moves to a sibling category of the same town without reloading the app", async ({ page }) => {
    await openLive(page, PUBS);
    await page.evaluate(() => { window.__noReload = true; });
    await page.locator("#inspectorBody .town-subchip", { hasText: "Restaurants" }).click();
    await expect(page).toHaveURL(/\/towns\/loughton\/restaurants\/$/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Restaurants in Loughton");
    await expect(page.locator("#inspectorBody .town-subchip.is-on")).toContainText("Restaurants");
    expect(await page.evaluate(() => window.__noReload)).toBe(true);
    const count = Number((await page.locator("#inspectorType").textContent()).split(" ")[0]);
    expect(await listed(page)).toHaveLength(count);
  });

  test("a town with nothing in the category says so and links back to the town page", async ({ page }) => {
    await openLive(page, "/towns/high-beach/shops/");
    await expect(page.locator("#inspectorTitle")).toHaveText("Shops in High Beach");
    await expect(page.locator("#inspectorBody .empty")).toContainText("No shops found in High Beach");
    await expect(page.getByRole("link", { name: /‹ High Beach/ })).toHaveAttribute("href", "/towns/high-beach/");
    expect(await listed(page)).toEqual([]);
  });

  test("snapshot: town category page, Loughton pubs", async ({ page }) => {
    await openLive(page, PUBS);
    await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
    await expect(page).toHaveScreenshot("town-category-loughton-pubs.png");
  });

  test("snapshot: town category empty, High Beach shops", async ({ page }) => {
    await openLive(page, "/towns/high-beach/shops/");
    await expect(page.locator("#inspectorBody .empty")).toBeVisible();
    await expect(page).toHaveScreenshot("town-category-empty-high-beach-shops.png");
  });
});
