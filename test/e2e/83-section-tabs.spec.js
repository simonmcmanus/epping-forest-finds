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
    ["/places/loughton/", "About", "/places/loughton/"],
  ]) {
    test(`${path} shows Places | Nearby | Walks with ${current} current`, async ({ page }) => {
      await open(page, path);
      await expect(strip(page).getByRole("link")).toHaveText([path === "/places/loughton/" ? "About" : "Places", "Nearby", "Walks"]);
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(current);
      await expect(strip(page).getByRole("link").first()).toHaveAttribute("href", places);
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

  test("switching tabs keeps the strip in place while the new content slides in", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/places/loughton/");
    const before = await strip(page).boundingBox();
    // Sample the strip and the new list's left edge across the switch.
    await page.evaluate(() => {
      window.__samples = [];
      const t0 = performance.now();
      const tick = () => {
        const bar = document.querySelector("#inspectorBody .town-tabs");
        const body = document.querySelector("#inspectorBody > .filter-rail, #inspectorBody > .nearby-category-results");
        if (bar && body) window.__samples.push({ bar: Math.round(bar.getBoundingClientRect().left), content: Math.round(body.getBoundingClientRect().left) });
        if (performance.now() - t0 < 2500) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await strip(page).getByRole("link", { name: "Nearby" }).click();
    await page.waitForTimeout(1200);
    const samples = await page.evaluate(() => window.__samples);
    expect(samples.length).toBeGreaterThan(5);
    expect(new Set(samples.map((s) => s.bar)).size).toBe(1);
    expect(samples[0].bar).toBe(Math.round(before.x));
    expect(Math.max(...samples.map((s) => s.content))).toBeGreaterThan(samples[0].bar + 40);
    await expect(page.locator("#inspectorBody > div[inert]")).toHaveCount(0);
  });

  test("with reduced motion the tabs switch without sliding", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/loughton/");
    await page.evaluate(() => { window.__layer = false; new MutationObserver(() => { if (document.querySelector("#inspectorBody > div[inert]")) window.__layer = true; }).observe(document.querySelector("#inspectorBody"), { childList: true }); });
    await strip(page).getByRole("link", { name: "Nearby" }).click();
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby");
    expect(await page.evaluate(() => window.__layer)).toBe(false);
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
