/**
 * The one tab strip on every place, town and walk page: Places | Nearby | Walks, scrolling away with the list.
 * spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

const FIXED_NOW = new Date("2026-06-01T12:00:00Z");
const strip = (page) => page.locator("#inspectorBody .town-tabs");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.clock.setFixedTime(FIXED_NOW);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.evaluate(() => { const card = document.getElementById("consentBanner"); if (card) card.hidden = true; });
}

const PAGES = [
  { name: "the forest Places page", path: "/places/", current: "Places", hrefs: ["/places/", "/nearby", "/walks"] },
  { name: "a town's About page", path: "/places/loughton/", current: "About", hrefs: ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/"] },
  { name: "a town's Nearby page", path: "/places/loughton/nearby/", current: "Nearby", hrefs: ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/"] },
  { name: "a town's Walks page", path: "/places/loughton/walks/", current: "Walks", hrefs: ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/"] },
  { name: "the forest Walks page", path: "/walks", current: "Walks", hrefs: ["/places/", "/nearby", "/walks"] },
];

test.describe("the shared Places, Nearby and Walks tabs", () => {
  for (const one of PAGES) {
    test(`${one.name} shows Places, Nearby, Walks in that order, with the current one marked`, async ({ page }) => {
      await open(page, one.path);
      await expect(strip(page).getByRole("link")).toHaveText([one.path === "/places/" || one.path === "/walks" ? "Places" : "About", "Nearby", "Walks"]);
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(one.current);
      await expect(strip(page).locator(".is-on")).toHaveText(one.current);
      expect(await strip(page).getByRole("link").evaluateAll((links) => links.map((a) => a.getAttribute("href")))).toEqual(one.hrefs);
      await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(1);
    });
  }

  test("the About tab on a town goes to the town's own page; on the forest page it goes to /places/", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await strip(page).getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("About");
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  });

  test("the bar is not pinned: it scrolls off the top with the list", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/nearby/");
    const gap = () => page.evaluate(() => document.querySelector("#inspectorBody .town-tab").getBoundingClientRect().bottom - document.querySelector(".inspector-scroll").getBoundingClientRect().top);
    expect(await gap(), "the bar is in view at rest").toBeGreaterThan(0);
    await page.evaluate(() => { const s = document.querySelector(".inspector-scroll"); s.scrollTop = s.scrollHeight; });
    await expect.poll(gap, "the bar has scrolled away").toBeLessThan(0);
  });

  test("the filter rail stays pinned under the grab area once the bar has scrolled away", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/nearby/");
    await page.evaluate(() => { const s = document.querySelector(".inspector-scroll"); s.scrollTop = s.scrollHeight; });
    await expect.poll(() => page.evaluate(() => document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().top - document.querySelector(".inspector-scroll").getBoundingClientRect().top)).toBeLessThan(40);
  });
});

test.describe("tab strip screen states", () => {
  for (const [label, path, current] of [
    ["forest Places", "/places/", "Places"],
    ["town Places, Loughton", "/places/loughton/", "About"],
    ["town Nearby, Loughton", "/places/loughton/nearby/", "Nearby"],
    ["walk page, Loughton Walks", "/places/loughton/walks/", "Walks"],
    ["walk page, all forest walks", "/walks", "Walks"],
  ]) {
    test(`snapshot: tab strip, ${label}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light" });
      await open(page, path);
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(current);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`tab-strip-${label.replace(/[^a-z]+/gi, "-").toLowerCase()}.png`);
    });
  }
});
