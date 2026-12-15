/**
 * The shared Places | Nearby | Walks tabs (js/section-tabs.js): the same strip on the homepage, the forest places page, a town page,
 * the forest-wide Nearby screen and /walks. Not sticky: it scrolls away with the content.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}
const strip = (page) => page.locator("#inspectorBody .town-tabs");

test.describe("the shared section tabs", () => {
  for (const [path, current, places] of [
    ["/places/", "Places", "/places/"],
    ["/nearby", "Nearby", "/places/"],
    ["/walks", "Walks", "/places/"],
    ["/places/loughton/", "Places", "/places/loughton/"],
  ]) {
    test(`${path} shows Places | Nearby | Walks with ${current} current`, async ({ page }) => {
      await open(page, path);
      await expect(strip(page).getByRole("link")).toHaveText(["Places", "Nearby", "Walks"]);
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(current);
      await expect(strip(page).getByRole("link", { name: "Places" })).toHaveAttribute("href", places);
    });
  }

  test("the forest tabs lead to /nearby, /walks and back to /places/", async ({ page }) => {
    await open(page, "/places/");
    await strip(page).getByRole("link", { name: "Nearby" }).click();
    await expect(page).toHaveURL(/\/nearby(\?.*)?$/);
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby");
    await strip(page).getByRole("link", { name: "Walks" }).click();
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
    await strip(page).getByRole("link", { name: "Places" }).click();
    await expect(page).toHaveURL(/\/places\/?$/);
  });

  test("tapping Places on the bare /nearby landing shows the places list and the map's towns, not the Nearby list", async ({ page }) => {
    await open(page, "/nearby");
    await strip(page).getByRole("link", { name: "Places" }).click();
    await expect(page).toHaveURL(/\/places\/?$/);
    await expect(page.locator("#inspectorBody .forest-place-btn").first()).toBeVisible();
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Places");
    await expect(page.locator("#inspectorBody .nearest-list.overview-list")).toHaveCount(0);
  });

  test("the tab strip is short and scrolls away with the content", async ({ page }) => {
    await open(page, "/nearby");
    const box = await page.locator("#inspectorBody .town-tab").first().boundingBox();
    expect(box.height).toBeLessThanOrEqual(40);
    const position = await strip(page).evaluate((el) => getComputedStyle(el).position);
    expect(position).not.toBe("sticky");
  });

  test("the homepage has the same three tabs under the header, in the same order", async ({ page }) => {
    await page.goto("/");
    const tabs = page.locator(".home-tabs");
    await expect(tabs.getByRole("link")).toHaveText(["Places", "Nearby", "Walks"]);
    await expect(tabs.getByRole("link", { name: "Walks" })).toHaveAttribute("href", "/walks");
    const box = await tabs.locator("a").first().boundingBox();
    expect(box.height).toBeLessThanOrEqual(40);
    expect(await tabs.evaluate((el) => getComputedStyle(el).position)).not.toBe("sticky");
  });

  test("snapshot: homepage with the Places, Nearby and Walks tabs", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".home-tabs")).toBeVisible();
    await expect(page).toHaveScreenshot("home-section-tabs.png");
  });

  for (const [name, path] of [["forest places page", "/places/"], ["Nearby page", "/nearby"], ["Walks page", "/walks"], ["town page", "/places/loughton/"]]) {
    test(`snapshot: ${name} with the shared tabs`, async ({ page }) => {
      await open(page, path);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`section-tabs-${path.replace(/\W+/g, "-").replace(/^-|-$/g, "")}.png`);
    });
  }
});
