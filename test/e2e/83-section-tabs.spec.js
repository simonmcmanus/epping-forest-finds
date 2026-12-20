/**
 * The shared Nearby | Places | Walks tabs (js/section-tabs.js): the strip on the homepage (Places and Nearby only: walks are gated), the forest places page, a town page,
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
    test(`${path} shows ${path === "/places/loughton/" ? "About | Nearby | Walks" : "Nearby | Places | Walks"} with ${current} current`, async ({ page }) => {
      await open(page, path);
      await expect(strip(page).getByRole("link")).toHaveText(path === "/places/loughton/" ? ["About", "Nearby", "Walks"] : ["Nearby", "Places", "Walks"]);
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(current);
      await expect(strip(page).getByRole("link").nth(path === "/places/loughton/" ? 0 : 1)).toHaveAttribute("href", places);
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
    await expect(page.locator("#inspectorBody .town-row").first()).toBeVisible();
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
    // Nearby sits right of About on a town strip, so its content comes in from the right (direction follows tab order).
    expect(incoming.x, "the new content is still sliding in from the side").toBeGreaterThan(bar.x + 20);
    await page.evaluate(() => window.__slides.forEach((animation) => animation.finish()));
    await expect(layer).toHaveCount(0);
    expect((await page.locator("#inspectorBody > .filter-rail").first().boundingBox()).x).toBe(before.x);
  });

  test("moving between Places, Nearby and Walks keeps the title and the tab strip where they are", async ({ page }) => {
    await open(page, "/places/");
    const title = page.locator("#inspectorTitle");
    const place = async () => ({ title: await title.boundingBox(), strip: await strip(page).boundingBox() });
    const first = await place();
    for (const tab of ["Nearby", "Walks", "Places", "Nearby"]) {
      await strip(page).getByRole("link", { name: tab }).click();
      await expect(strip(page).locator("[aria-current='page']")).toHaveText(tab);
      await waitForUiToSettle(page);
      await expect(title).toHaveText("Epping Forest Finds");
      const now = await place();
      expect(Math.abs(now.title.y - first.title.y), `${tab}: the title has not moved`).toBeLessThanOrEqual(1);
      expect(Math.abs(now.strip.y - first.strip.y), `${tab}: the tab strip has not moved`).toBeLessThanOrEqual(1);
    }
  });

  test("the panel and map follow the address through Places, Nearby and Back/Forward", async ({ page }) => {
    await open(page, "/places/");
    const panel = page.locator("#inspectorBody");
    const showsPlaces = async () => { await expect(page).toHaveURL(/\/places\/$/); await expect(strip(page).locator("[aria-current='page']")).toHaveText("Places"); await expect(panel.locator("[data-forest-panel]")).toHaveCount(1); await expect(page.locator("body")).toHaveClass(/town-choosing/); };
    const showsNearby = async () => { await expect(page).toHaveURL(/\/nearby$/); await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby"); await expect(panel.locator("[data-forest-panel]")).toHaveCount(0); await expect(page.locator("body")).not.toHaveClass(/town-choosing/); };
    await showsPlaces();
    await strip(page).getByRole("link", { name: "Nearby" }).click();
    await showsNearby();
    await strip(page).getByRole("link", { name: "Places" }).click();
    await showsPlaces();
    await strip(page).getByRole("link", { name: "Nearby" }).click();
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
        else await strip(page).getByRole("link", { name: step }).click();
        if (step === "Nearby") {
          await expect(page).toHaveURL(/\/nearby$/);
          await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby");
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
    await open(page, "/nearby");
    const box = await strip(page).boundingBox();
    expect(box.height, "one touch-target row, not a tall block").toBe(44);
    const position = await strip(page).evaluate((el) => getComputedStyle(el).position);
    expect(position).not.toBe("sticky");
  });

  test("the homepage has the Nearby and Places tabs under the header, with no Walks tab (walks are gated)", async ({ page }) => {
    await page.goto("/");
    const tabs = page.locator(".home-tabs");
    await expect(tabs.getByRole("link")).toHaveText(["Nearby", "Places"]);
    await expect(tabs.getByRole("link", { name: "Walks" })).toHaveCount(0);
    const box = await tabs.boundingBox();
    expect(box.height).toBe(44);
    expect(await tabs.evaluate((el) => getComputedStyle(el).position)).not.toBe("sticky");
  });

  test("snapshot: homepage with the Places and Nearby tabs", async ({ page }) => {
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
