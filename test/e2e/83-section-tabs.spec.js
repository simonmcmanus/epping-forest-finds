/**
 * The shared Nearby | Places | Walks tabs (js/section-tabs.js): the forest places page, a town page,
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
    ["/walks", "Walks", "/places/"],
    ["/places/loughton/", "About", "/places/loughton/"],
  ]) {
    test(`${path} shows ${path === "/places/loughton/" ? "About | Nearby | Walks" : "Places | Walks"} with ${current} current`, async ({ page }) => {
      await open(page, path);
      await expect(strip(page).getByRole("link")).toHaveText(path === "/places/loughton/" ? ["About", "Nearby", "Walks"] : ["Places", "Walks"]);
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(current);
      await expect(strip(page).getByRole("link").nth(0)).toHaveAttribute("href", places);
    });
  }

  test("a feature refresh leaves Search's result tabs in place", async ({ page }) => {
    await open(page, "/nearby");
    await page.locator("#searchToggle").click();
    await page.locator("#mapSearchInput").fill("Turpin");
    const resultTabs = page.locator("#mapSearchResults nav.search-tabs");
    await expect(resultTabs.locator("[data-search-tab='places']")).toBeVisible();
    await expect(resultTabs.locator("[data-search-tab='walks']")).toBeVisible();
    // This is the section-strip sync called when the server's beta answer arrives.
    await page.evaluate(() => syncTownTabsStrip());
    await expect(resultTabs.locator("[data-search-tab='places']")).toBeVisible();
    await expect(resultTabs.locator("[data-search-tab='walks']")).toBeVisible();
    await expect(page.locator("#inspectorBody [data-tab-scope='forest']")).toHaveCount(0);
    await expect(page.locator("#mapSearchInput")).toHaveValue("Turpin");
  });

  test("the forest tabs lead to /nearby, /walks and back to /places/", async ({ page }) => {
    await open(page, "/places/");
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby(\?.*)?$/);
    await expect(strip(page)).toHaveCount(0);
    await page.locator("#exploreToggle").click();
    await strip(page).getByRole("link", { name: "Walks" }).click();
    await expect(page).toHaveURL(/\/walks\/?$/);
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
    await strip(page).getByRole("link", { name: "Places" }).click();
    await expect(page).toHaveURL(/\/places\/?$/);
  });

  test("tapping Places on the bare /nearby landing shows the places list and the map's towns, not the Nearby list", async ({ page }) => {
    await open(page, "/nearby");
    await expect(strip(page)).toHaveCount(0);
    await page.locator("#exploreToggle").click();
    await expect(page).toHaveURL(/\/places\/?$/);
    // Explore arrives folded: the tabs are there, the list is in it.
    await expect(page.locator("#inspector")).toHaveClass(/minimized/);
    await expect(page.locator("#inspectorBody .town-row").first()).toBeAttached();
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Places");
    await expect(page.locator("#inspectorBody .nearest-list.overview-list")).toHaveCount(0);
  });

  test("switching tabs keeps the strip in place while the new content slides in", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "/places/loughton/");
    const before = await strip(page).boundingBox();
    // Freeze every slide part-way (a deterministic frame, no timing): the strip stays, the old content is a layer sliding out, the new slides in.
    await page.evaluate(() => {
      window.__slides = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        const animation = animate.call(this, keyframes, options);
        animation.pause();
        animation.currentTime = 100;
        window.__slides.push(animation);
        return animation;
      };
    });
    await strip(page).getByRole("link", { name: "Nearby" }).click();
    const layer = page.locator("#inspectorBody > div[inert]");
    await expect(layer).toHaveCount(1);
    const bar = await strip(page).boundingBox();
    expect(bar.x).toBe(before.x);
    expect(bar.y).toBe(before.y);
    const incoming = await page.locator("#inspectorBody > .filter-rail, #inspectorBody > .nearby-category-results").first().boundingBox();
    expect(incoming.x, "the new content is still sliding in from the side").toBeGreaterThan(bar.x + 20);
    await page.evaluate(() => window.__slides.forEach((animation) => animation.finish()));
    await expect(layer).toHaveCount(0);
    expect((await page.locator("#inspectorBody > .filter-rail").first().boundingBox()).x).toBe(before.x);
  });

  test("global Nearby has no secondary tabs; Explore offers Places and Walks", async ({ page }) => {
    await open(page, "/nearby");
    await expect(strip(page)).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(1);
    await page.locator("#exploreToggle").click();
    await expect(strip(page).getByRole("link")).toHaveText(["Places", "Walks"]);
    await strip(page).getByRole("link", { name: "Walks" }).click();
    await expect(page).toHaveURL(/\/walks$/);
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
    await page.locator("#nearbyToggle").click();
    await expect(strip(page)).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(1);
  });

  test("the panel and map follow the address through Places, Nearby and Back/Forward", async ({ page }) => {
    await open(page, "/places/");
    const panel = page.locator("#inspectorBody");
    const showsPlaces = async () => { await expect(page).toHaveURL(/\/places\/$/); await expect(strip(page).locator("[aria-current='page']")).toHaveText("Places"); await expect(panel.locator("[data-forest-panel]")).toHaveCount(1); await expect(page.locator("body")).toHaveClass(/town-choosing/); };
    const showsNearby = async () => { await expect(page).toHaveURL(/\/nearby$/); await expect(strip(page)).toHaveCount(0); await expect(panel.locator("[data-forest-panel]")).toHaveCount(0); await expect(page.locator("body")).not.toHaveClass(/town-choosing/); };
    await showsPlaces();
    await page.locator("#nearbyToggle").click();
    await showsNearby();
    await page.locator("#exploreToggle").click();
    await showsPlaces();
    await page.locator("#nearbyToggle").click();
    await showsNearby();
    await page.goBack();
    await showsPlaces();
    await page.goBack();
    await showsNearby();
    await page.goForward();
    await showsPlaces();
    await page.reload();
    await waitForUiToSettle(page);
    await showsPlaces();
  });

  for (const [label, start, steps] of [
    ["from the walks page through Places", "/walks", ["Places", "Nearby"]],
    ["from the town page through Explore the forest", "/places/loughton/", ["explore", "Nearby"]],
    ["round the three tabs", "/places/", ["Walks", "Places", "Nearby", "Walks", "Nearby"]],
  ]) {
    test(`a plain tap on Nearby shows Nearby at its own address ${label}`, async ({ page }) => {
      await open(page, start);
      for (const step of steps) {
        if (step === "explore") await page.locator(".list-cta-link[data-explore-forest]").click();
        else if (step === "Nearby") await page.locator("#nearbyToggle").click();
        else if (step === "Places" && !await strip(page).count()) await page.locator("#exploreToggle").click();
        else { if (step === "Walks" && !await strip(page).count()) await page.locator("#exploreToggle").click(); await strip(page).getByRole("link", { name: step }).click(); }
        if (step === "Nearby") {
          await expect(page).toHaveURL(/\/nearby$/);
          await expect(strip(page)).toHaveCount(0);
          await expect(page.locator("#inspectorBody [data-forest-panel]")).toHaveCount(0);
          await expect(page.locator("body")).not.toHaveClass(/town-choosing/);
          await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(1);
        } else if (step === "Places" || step === "explore") {
          await expect(page).toHaveURL(/\/places\/$/);
          await expect(page.locator("#inspectorBody [data-forest-panel]")).toHaveCount(1);
        } else {
          await expect(page).toHaveURL(/\/walks$/);
          await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
        }
      }
    });
  }

  test("with reduced motion the tabs switch without sliding", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/places/loughton/");
    await page.evaluate(() => { window.__layer = false; new MutationObserver(() => { if (document.querySelector("#inspectorBody > div[inert]")) window.__layer = true; }).observe(document.querySelector("#inspectorBody"), { childList: true }); });
    await strip(page).getByRole("link", { name: "Nearby" }).click();
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby");
    expect(await page.evaluate(() => window.__layer)).toBe(false);
  });

  test("the tab strip is one 44px touch row and scrolls away with the content", async ({ page }) => {
    await open(page, "/walks");
    // The map can be calm before the Walks panel's strip is rebuilt. Measure the visible, current strip.
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
    await expect(strip(page)).toBeVisible();
    await expect.poll(async () => (await strip(page).boundingBox())?.height ?? null, {
      message: "one touch-target row, not a tall block",
    }).toBe(44);
    const position = await strip(page).evaluate((el) => getComputedStyle(el).position);
    expect(position).not.toBe("sticky");
  });

  test("the homepage has no section tabs, and has its own story of what there is to find", async ({ page }) => {
    await page.goto("/");
    // The page has to be there for the tabs' absence to mean anything.
    await expect(page.getByRole("heading", { level: 1, name: /Your guide to Epping\sForest/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Looking for a bit of nature?" })).toBeAttached();
    await expect(page.getByRole("navigation", { name: "Epping Forest sections" })).toHaveCount(0);
  });

  for (const [name, path] of [["forest places page", "/places/"], ["Nearby page", "/nearby"], ["town page", "/places/loughton/"]]) {
    test(`snapshot: ${name} with the shared tabs`, async ({ page }) => {
      await open(page, path);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot(`section-tabs-${path.replace(/\W+/g, "-").replace(/^-|-$/g, "")}.png`);
    });
  }
});
