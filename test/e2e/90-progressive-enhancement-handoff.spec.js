/**
 * Progressive-enhancement handoff on generated pages (#993): what a no-JS visitor sees, and what
 * stays put when JS boots or the data fails. See spec/spec-marketing.md "Governing principle".
 */
const { test, expect } = require("@playwright/test");
const businessIndex = require("../../data/business-slugs.json");
const { gotoAndWaitForMap, skipOnboarding } = require("./helpers");

const EXAMPLE = businessIndex.entries.find((e) => e.key === "pubs" && e.slug);
const FIND_PATH = `/find/${EXAMPLE.slug}/`;

async function navState(page) {
  return page.evaluate(() => ({
    current: [...document.querySelectorAll(".inspector-actions [aria-current]")].map((el) => el.id),
    screenActive: [...document.querySelectorAll(".inspector-actions .screen-active")].map((el) => el.id),
  }));
}

test.describe("progressive enhancement handoff", () => {
  // page.route() does not see requests made by the service worker, so keep it out of the way.
  test.use({ serviceWorkers: "block" });

  test("a no-JS visitor never sees the consent card or the Map setup button on a generated page", async ({ browser, baseURL }) => {
    for (const path of [FIND_PATH, "/nearby", "/nearby/pubs/"]) {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      await page.goto(path);
      await expect(page.locator("#consentBanner"), path).toBeHidden();
      await expect(page.locator("#filterToggle"), path).toBeHidden();
      await expect(page.locator("#inspectorBody"), path).toBeVisible();
      await context.close();
    }
  });

  test("a /find/<slug>/ page declares no current nav tab, and boot does not change that", async ({ browser, baseURL, page }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const staticPage = await context.newPage();
    await staticPage.goto(FIND_PATH);
    const before = await navState(staticPage);
    // Back only works with JS, so it stays hidden until boot gives it something to do.
    await expect(staticPage.locator("#inspectorBack")).toBeDisabled();
    await context.close();

    await skipOnboarding(page);
    await gotoAndWaitForMap(page, FIND_PATH);
    expect(before).toEqual({ current: [], screenActive: [] });
    await expect.poll(() => navState(page)).toEqual(before);
  });

  // Map data failures are absorbed per dataset, so the boot catch only runs on an unexpected
  // exception. Inject one right after the data requests start: the first URL query parse in the
  // boot try block throws, once.
  async function failBootOnce(page) {
    await page.addInitScript(() => {
      const RealParams = window.URLSearchParams;
      let armed = false;
      let thrown = false;
      window.URLSearchParams = function (...args) {
        if (armed && !thrown) { thrown = true; window.__injectedBootFailure = true; throw new Error("injected boot failure"); }
        return new RealParams(...args);
      };
      window.URLSearchParams.prototype = RealParams.prototype;
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, ...rest) => {
        if (String(input && input.url || input).includes("business-slugs")) armed = true;
        return realFetch(input, ...rest);
      };
    });
  }

  // Wait for the injected throw, then for the boot catch to finish (it ends the nearby hold and
  // clears the loading overlay).
  async function bootFailureHandled(page) {
    await page.waitForFunction(() => window.__injectedBootFailure === true);
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#loadingOverlay")).toBeHidden();
  }

  test("a failed boot leaves the server-rendered Nearby list in place", async ({ page }) => {
    await skipOnboarding(page);
    await failBootOnce(page);
    await page.goto("/nearby/pubs/");
    await bootFailureHandled(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("#inspectorBody")).not.toContainText("Could not fully load map data");
  });

  test("a failed boot on /find/<slug>/ keeps the server-rendered place content", async ({ page }) => {
    await skipOnboarding(page);
    await failBootOnce(page);
    await page.goto(FIND_PATH);
    await bootFailureHandled(page);
    await expect(page.locator("#inspectorTitle")).toHaveText(EXAMPLE.name);
    await expect(page.locator("#inspectorBody")).not.toContainText("Could not fully load map data");
  });

  test("a failed boot with no server-rendered content shows the error in the panel", async ({ page }) => {
    await skipOnboarding(page);
    await failBootOnce(page);
    await page.goto("/settings");
    await bootFailureHandled(page);
    await expect(page.locator("#inspectorBody")).toContainText("Could not fully load map data");
  });
});
