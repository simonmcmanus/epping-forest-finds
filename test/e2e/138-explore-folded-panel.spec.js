const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

// /places/ (Explore) on a phone: the map has the room, with the sheet folded to its title and the section tabs. A panel beside
// the map never folds (146-desktop-panel-full.spec.js).
const panel = (page) => page.locator("#inspector");
const tabs = (page) => page.locator("#inspectorBody .town-tabs");
const list = (page) => page.locator("[data-forest-panel]");
const height = (page) => panel(page).evaluate((el) => el.getBoundingClientRect().height);

async function folded(page) {
  await expect(panel(page)).toHaveClass(/\bminimized\b/);
  await expect(page.locator("#inspectorTitle")).toBeInViewport();
  await expect(page.locator("#nearbyToggle")).toBeInViewport({ ratio: 1 });
  await expect(list(page)).toBeHidden();
  await expect(page.locator("#inspectorDragHandle")).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => height(page)).toBeLessThan(160);
}

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(!isMobile, "only a phone's sheet folds");
  await skipOnboarding(page);
});

test("Explore opens folded with the tabs in reach, opens by hand, and folds again on coming back", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  // The question about location rests over the panel until it is answered.
  await page.locator("#consentBannerDecline").click();
  await page.locator("#inspectorDragHandle").click();
  await expect(list(page)).toBeVisible();
  await page.locator('[data-forest-town="epping"]').click();
  await expect(page).toHaveURL(/\/places\/epping\/$/);
  await expect(panel(page)).not.toHaveClass(/\bminimized\b/);
  await page.goBack();
  await folded(page);
  await page.locator("#nearbyToggle").click();
  await expect(page).toHaveURL(/\/nearby$/);
  await expect(panel(page)).not.toHaveClass(/\bminimized\b/);
  await expect.poll(() => height(page)).toBeGreaterThan(300);
});

test("the folded panel of Explore is opened by the keyboard", async ({ page }) => {
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  await page.locator("#inspectorDragHandle").focus();
  await page.keyboard.press("Enter");
  await expect(list(page)).toBeVisible();
});

test("a direct load of /places/ is folded from the first paint", async ({ page }) => {
  await page.addInitScript(() => {
    window.__tallest = 0;
    const look = () => {
      const sheet = document.getElementById("inspector");
      if (sheet) window.__tallest = Math.max(window.__tallest, sheet.getBoundingClientRect().height);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  expect(await page.evaluate(() => window.__tallest)).toBeLessThan(160);
});

test("snapshot: Explore with its panel folded", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/places/");
  await folded(page);
  // The settled Explore screen also covers the choosing-map names and server list.
  // Do not capture the thin loading strip before its last background load has finished.
  await page.waitForFunction(() => loadedTowns());
  await expect(page.locator("body")).toHaveClass(/town-choosing/);
  await expect(page.locator("#inspectorBody .town-tab[data-town-tab='places']")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("explore-folded.png");
});

for (const width of [320, 390]) {
  test(`primary Nearby and Explore are distinct and fit a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    // This verifies destinations and tap-target geometry. Animated transitions have their own tests above.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gotoAndWaitForMap(page, "/places/");
    await folded(page);
    if (await page.locator("#consentBannerDecline").isVisible()) await page.locator("#consentBannerDecline").click();
    const nearby = page.locator("#nearbyToggle"), explore = page.locator("#exploreToggle");
    await expect(explore).toHaveAttribute("href", "/places/");
    await expect(nearby).toHaveAttribute("href", "/nearby");
    await expect(explore).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".inspector-actions > a")).toHaveCount(5);
    for (const screen of ["/places/", "/places/loughton/", "/nearby/search", "/settings"]) {
      await page.evaluate((path) => navigateInApp(path), screen);
      await expect(page).toHaveURL(new RegExp(screen + "$"), { timeout: 30000 });
      const sourceTab = screen.endsWith("search") ? "#searchToggle" : screen === "/settings" ? "#settingsToggle" : "#exploreToggle";
      await expect(page.locator(sourceTab), screen).toHaveAttribute("aria-current", "page");
      await nearby.click();
      await expect(page, `Nearby from ${screen}`).toHaveURL(/\/nearby$/, { timeout: 20000 });
      await expect(panel(page)).not.toHaveClass(/\bminimized\b/);
      await expect(nearby).toHaveAttribute("aria-current", "page");
      await explore.click();
      await expect(page).toHaveURL(/\/places\/$/);
      await folded(page);
      await expect(explore).toHaveAttribute("aria-current", "page");
    }
    // A larger text preference must not make any label escape its own tab, or lose the tap target.
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    const fits = await page.locator(".inspector-actions > a").evaluateAll((tabs) => tabs.map((tab) => {
      const r = tab.getBoundingClientRect(), label = tab.querySelector(".nav-label").getBoundingClientRect();
      return r.width >= 44 && r.height >= 44 && label.left >= r.left - 1 && label.right <= r.right + 1;
    }));
    expect(fits).toEqual([true, true, true, true, true]);
  });
}

for (const beta of [true, false]) {
  test(`global Nearby is uncluttered and Explore and town sections remain correct with Walks beta ${beta ? "on" : "off"}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/features**", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
    await gotoAndWaitForMap(page, "/nearby");
    await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .filter-rail")).toHaveCount(1);
    await page.locator("#exploreToggle").click();
    await expect(page).toHaveURL(/\/places\/$/);
    await expect(panel(page)).toHaveClass(/minimized/);
    if (beta) {
      await expect(tabs(page).getByRole("link")).toHaveText(["Places", "Walks"]);
      await tabs(page).getByRole("link", { name: "Walks" }).click();
      await expect(page).toHaveURL(/\/walks$/);
      await expect(tabs(page).getByRole("link")).toHaveText(["Places", "Walks"]);
      await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Walks");
    } else {
      await expect(tabs(page)).toHaveCount(0);
    }
    await page.evaluate(() => navigateInApp("/places/loughton/"));
    await expect(tabs(page).getByRole("link")).toHaveText(beta ? ["About", "Nearby", "Walks"] : ["About", "Nearby"]);
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(tabs(page)).toHaveCount(0);
    await expect(panel(page)).not.toHaveClass(/minimized/);
  });
}

test("a returning beta member has the Places and Walks tabs on the served Explore page before the app starts", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true, v: 2, at: Date.now() })));
  // The early theme script still runs; the app itself is held back so it cannot create the strip.
  await page.route("**/js/app.js?*", route => route.abort());
  await page.goto("/places/");
  await expect(tabs(page).getByRole("link")).toHaveText(["Places", "Walks"]);
  await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Places");
  await expect(tabs(page).getByRole("link", { name: "Walks" })).toHaveAttribute("href", "/walks");
  await page.goto("/nearby");
  await expect(tabs(page)).toHaveCount(0);
});

// The Explore route begins folding before its section tabs are inserted. Sampling the actual
// CSS height transition (rather than just its final class/size) catches a first-frame snap.
// The renderer-independent sheet rule is checked for both intrinsic destinations. Existing
// 137-places-map-3d cases exercise Explore with the actual raised map as well.
for (const beta of [true, false]) {
  test(`Nearby to Explore slides to the peek with Walks ${beta ? "on" : "off"}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.route("**/api/features**", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: beta }) }));
    await page.addInitScript(beta => {
      localStorage.setItem("ff-features-v1", JSON.stringify({ community: beta, v: 2, at: Date.now() }));
      localStorage.setItem("ff-3d-off-v1", "1");
    }, beta);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndWaitForMap(page, "/nearby");
    if (await page.locator("#consentBannerDecline").isVisible()) await page.locator("#consentBannerDecline").click();
    await waitForUiToSettle(page);
    const before = await height(page);
    expect(before).toBeGreaterThan(400);
    const depth = await page.evaluate(() => history.length);
    // Start listening before the physical nav click; at transitionrun the browser has
    // computed an actual height interpolation. Pause just that transition and inspect its
    // computed rectangles at known progress values so CI frame scheduling cannot skip them.
    await page.evaluate(() => {
      window.__exploreFold = null;
      const sheet = document.getElementById("inspector");
      const nav = document.querySelector(".inspector-actions");
      const sample = () => {
        const r = sheet.getBoundingClientRect();
        return { height: r.height, gap: nav.getBoundingClientRect().top - r.bottom };
      };
      const listen = event => {
        if (event.target !== sheet || event.propertyName !== "height") return;
        const animation = sheet.getAnimations().find(a => a.transitionProperty === "height");
        if (!animation) return;
        sheet.removeEventListener("transitionrun", listen);
        animation.pause();
        const duration = animation.effect.getComputedTiming().duration;
        const frames = [0, .22, .44, .72, 1].map(fraction => {
          animation.currentTime = duration * fraction;
          return sample();
        });
        animation.finish();
        window.__exploreFold = frames;
      };
      sheet.addEventListener("transitionrun", listen);
    });
    await page.locator("#exploreToggle").click();
    await expect(page).toHaveURL(/\/places\/$/);
    await page.waitForFunction(() => Array.isArray(window.__exploreFold), null, { timeout: 10000 });
    const frames = await page.evaluate(() => window.__exploreFold);
    await folded(page);
    const after = await height(page);
    expect(frames[0].height).toBeCloseTo(before, 0);
    expect(frames.at(-1).height).toBeCloseTo(after, 0);
    for (let i = 1; i < frames.length; i++) expect(frames[i].height).toBeLessThan(frames[i - 1].height);
    for (const frame of frames) expect(frame.gap).toBeCloseTo(10, 0);
    await expect(tabs(page)).toHaveCount(beta ? 1 : 0);
    expect(after).toBeLessThan(beta ? 160 : 100);
    expect(await page.evaluate(() => history.length)).toBe(depth + 1);
    await page.goBack();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(panel(page)).not.toHaveClass(/minimized/);
    await expect.poll(() => height(page)).toBeCloseTo(before, 0);

    // Another tap before the fold settles must reverse it, not leave the old route or a gap.
    await page.locator("#exploreToggle").click();
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(panel(page)).not.toHaveClass(/minimized/);
    await expect.poll(() => height(page)).toBeCloseTo(before, 0);
    expect(await panel(page).evaluate(el => document.querySelector(".inspector-actions").getBoundingClientRect().top - el.getBoundingClientRect().bottom)).toBeCloseTo(10, 0);

    // Reduced motion reaches the same compact endpoint immediately, without a running transition.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator("#exploreToggle").click();
    await expect(page).toHaveURL(/\/places\/$/);
    await folded(page);
    expect(await height(page)).toBeCloseTo(after, 0);
    expect(await panel(page).evaluate(el => el.getAnimations().some(a => a.transitionProperty === "height"))).toBe(false);

    if (!beta) {
      // The compact title has room for three wrapped lines at 200% on a narrow phone.
      await page.setViewportSize({ width: 320, height: 844 });
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
      await expect.poll(() => panel(page).evaluate(el => {
        const title = el.querySelector("#inspectorTitle").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return box.bottom - title.bottom;
      })).toBeGreaterThanOrEqual(0);
    }
  });
}
