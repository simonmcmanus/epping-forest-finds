// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, FIXTURE_TREE, waitForUiToSettle } = require("./helpers");

// The entrance on the first open of a visit to Nearby (js/entrance.js; spec/spec-data-rendering.md, "First-load entrance").
// Every animation it starts has the id "entrance"; <html data-entrance> says "full" or "short" while it runs, then "done".

// A reader standing at High Beach, so the list, the walking ring and their dot are all there. (helpers' setup() is not
// used: it takes the default location away after boot, which empties the list.)
const HIGH_BEACH = { latitude: 51.6561, longitude: 0.0362, accuracy: 8 };
async function open(page, path = "/nearby") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto(path);
  await page.waitForFunction(() => state.dataLoaded);
}

// Records what the page animates for the entrance: the element's id or class and the properties moved.
async function recordEntrance(page) {
  await page.addInitScript(() => {
    window.__entrance = [];
    const real = Element.prototype.animate;
    Element.prototype.animate = function animate(frames, options) {
      const animation = real.call(this, frames, options);
      if (options && options.id === "entrance") {
        window.__entrance.push({
          target: this.id || (this.tagName === "LI" ? "row" : String(this.className)),
          props: [...new Set((Array.isArray(frames) ? frames : [frames]).flatMap((frame) => Object.keys(frame)))],
        });
      }
      return animation;
    };
  });
}
const played = (page) => page.evaluate(() => window.__entrance);
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.id === "entrance" && a.playState === "running").length);
const html = (page) => page.locator("html");

async function expectNormalState(page) {
  await expect(html(page)).toHaveAttribute("data-entrance", "done", { timeout: 15_000 });
  expect(await running(page)).toBe(0);
  for (const selector of ["#mapCanvas", "#overlayCanvas"]) await expect(page.locator(selector)).toHaveCSS("clip-path", "none");
  await expect(page.locator("#inspector")).toHaveCSS("translate", "none");
  const row = page.locator("#inspectorBody .nearest-list > li").first();
  await expect(row).toHaveCSS("opacity", "1");
  await expect(row).toHaveCSS("translate", "none");
  await expect(page.locator("#inspectorTitle")).toHaveCSS("opacity", "1");
}

test.describe("First-load entrance", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" }, permissions: ["geolocation"], geolocation: HIGH_BEACH });

  test("the first open of a visit brings the screen in, ends in the normal state and is not replayed on return", { tag: "@desktop" }, async ({ page }) => {
    await recordEntrance(page);
    await open(page);
    await expectNormalState(page);
    const first = await played(page);
    const moved = (target, prop) => first.some((entry) => entry.target === target && entry.props.includes(prop));
    expect(moved("inspector", "translate")).toBe(true);
    expect(moved("mapCanvas", "clipPath")).toBe(true);
    expect(moved("inspectorTitle", "translate")).toBe(true);
    expect(moved("inspectorTitleEmoji", "rotate")).toBe(true);
    expect(moved("row", "opacity")).toBe(true);

    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/settings/);
    await page.locator("#nearbyToggle").click();
    await expect(page).toHaveURL(/nearby/);
    await waitForUiToSettle(page);
    expect((await played(page)).length).toBe(first.length);
  });

  test("a tap during the entrance finishes it at once and still does its job", async ({ page }) => {
    await recordEntrance(page);
    // Stretched timing, so the tap certainly lands while the entrance is running.
    await page.addInitScript(() => {
      const style = document.createElement("style");
      style.textContent = ":root{--motion-entrance:20000ms !important;--motion-screen:10000ms !important}";
      new MutationObserver((_, observer) => {
        if (document.head) { document.head.prepend(style); observer.disconnect(); }
      }).observe(document, { childList: true, subtree: true });
    });
    await open(page);
    await expect(html(page)).toHaveAttribute("data-entrance", "full");
    expect(await running(page)).toBeGreaterThan(0);
    await page.locator("#settingsToggle").click();
    await expect(page).toHaveURL(/settings/);
    await expect(html(page)).toHaveAttribute("data-entrance", "done");
    expect(await running(page)).toBe(0);
    await expect(page.locator("#mapCanvas")).toHaveCSS("clip-path", "none");
  });

  test("a later open in the same visit only raises the panel and drops the pins", async ({ page }) => {
    await recordEntrance(page);
    await open(page);
    await expectNormalState(page);
    await page.reload();
    await expectNormalState(page);
    expect((await played(page)).map((entry) => entry.target)).toEqual(["inspector"]);
  });

  test("a link to a place, tree or search opens without an entrance", async ({ page }) => {
    await recordEntrance(page);
    await open(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await waitForUiToSettle(page);
    await expect(html(page)).not.toHaveAttribute("data-entrance", /.*/);
    await page.goto("/nearby/search?q=oak");
    await waitForUiToSettle(page);
    await expect(html(page)).not.toHaveAttribute("data-entrance", /.*/);
    expect(await played(page)).toEqual([]);
  });
});

test("with reduced motion there is no entrance", async ({ page }) => {
  await recordEntrance(page);
  await open(page);
  await waitForUiToSettle(page);
  await expect(html(page)).not.toHaveAttribute("data-entrance", /.*/);
  expect(await played(page)).toEqual([]);
});
