/**
 * Progressive-enhancement handoff on generated pages (#993): what a no-JS visitor sees, and what
 * stays put when JS boots or the data fails. See spec/spec-marketing.md "Governing principle".
 */
const { test, expect } = require("@playwright/test");
const businessIndex = require("../../data/business-slugs.json");
const { gotoAndWaitForMap, skipOnboarding, mockCowApi, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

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

  test("a no-JS visitor never sees the consent card on a generated page", async ({ browser, baseURL }) => {
    for (const path of [FIND_PATH, "/nearby", "/nearby/pubs/"]) {
      const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
      const page = await context.newPage();
      await page.goto(path);
      await expect(page.locator("#consentBanner"), path).toBeHidden();
      await expect(page.locator("#inspectorBody"), path).toBeVisible();
      await context.close();
    }
  });

  // First visit on bare /nearby: boot reveals the consent card over the server-rendered list.
  test("boot reveals the consent card on bare /nearby and leaves the server list alone", async ({ page }) => {
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.removeItem("forest-finds-onboarding-v1");
      localStorage.removeItem("ff-track-v1");
      localStorage.removeItem("ff-cookie-consent");
    });
    await page.goto("/nearby");
    const before = await page.locator("#inspectorBody .nearest-item").evaluateAll((els) => els.map((el) => el.textContent.trim()));
    expect(before.length).toBeGreaterThan(0);
    await expect(page.locator("#consentBanner")).toBeVisible();
    await page.waitForFunction(() => routerBooting === false);
    const after = await page.locator("#inspectorBody .nearest-item").evaluateAll((els) => els.map((el) => el.textContent.trim()));
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
  });

  // The generated list is real content for search engines and no-JS visitors; while the live list is not ready (the
  // veteran trees are held here) boot must keep it on screen, never swap in a skeleton or an empty list.
  test("boot keeps the server-rendered /nearby list on screen, with no skeleton, until the live list is ready", async ({ page }) => {
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.setItem("ff-tree-adventure-seen-v1", "1");
      window.__bodyStates = [];
      new MutationObserver(() => {
        const body = document.getElementById("inspectorBody");
        if (!body) return;
        window.__bodyStates.push({ skeleton: Boolean(body.querySelector(".nearby-skeleton")), rows: body.querySelectorAll(".nearest-item").length });
      }).observe(document, { childList: true, subtree: true });
    });
    let release = () => {};
    const released = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/trees\/|Veteran_Tree_Register/, async (route) => { await released; await route.continue().catch(() => {}); });
    await page.goto("/nearby");
    const before = await page.locator("#inspectorBody .nearest-item").evaluateAll((els) => els.map((el) => el.textContent.trim()));
    expect(before.length).toBeGreaterThan(0);
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/loading/);
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody .nearby-skeleton")).toHaveCount(0);
    const during = await page.locator("#inspectorBody .nearest-item").evaluateAll((els) => els.map((el) => el.textContent.trim()));
    expect(during.slice(0, 3)).toEqual(before.slice(0, 3));
    release();
    await expect(page.locator('[data-load-step="trees"]')).toHaveClass(/done/);
    const states = await page.evaluate(() => window.__bodyStates);
    expect(states.filter((state) => state.skeleton || state.rows === 0), "the list was never replaced by a skeleton or an empty body").toEqual([]);
  });

  // Records every state of the panel from the first parse, so a flash of skeleton or Nearby over a generated page is caught
  // even if it only lasts a frame. `keep` is the selector of the server-rendered content under test.
  async function watchPanel(page, keep) {
    await page.addInitScript((selector) => {
      window.__panelStates = [];
      new MutationObserver(() => {
        const body = document.getElementById("inspectorBody");
        if (!body || !body.children.length) return;
        window.__panelStates.push({
          kept: Boolean(body.querySelector(selector)),
          skeleton: Boolean(body.querySelector("[class*=skeleton]")),
          nearby: body.querySelectorAll(".nearest-list.overview-list").length > 0,
        });
      }).observe(document, { childList: true, subtree: true });
    }, keep);
  }

  // The towns list on /places/ is the page for crawlers and no-JS visitors: boot must leave it on screen until the live
  // places panel can replace it, never paint a skeleton or Nearby over it.
  test("boot keeps the server-rendered /places/ list on screen, with no skeleton, until the live places panel is ready", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await watchPanel(page, ".towns-index");
    let release = () => {};
    const released = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/towns.json", async (route) => { await released; await route.continue().catch(() => {}); });
    await page.goto("/places/");
    const before = await page.locator("#inspectorBody .towns-index a").evaluateAll((els) => els.map((el) => el.textContent.trim()));
    expect(before.length).toBeGreaterThan(5);
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody .towns-index a")).toHaveCount(before.length);
    await expect(page.locator("#inspectorBody [class*=skeleton], #inspectorBody .nearest-list.overview-list")).toHaveCount(0);
    release();
    await expect(page.locator("#inspectorBody [data-forest-panel]")).toBeVisible();
    const states = await page.evaluate(() => window.__panelStates);
    expect(states.filter((state) => !state.kept && (state.skeleton || state.nearby)), "no skeleton or Nearby list over the towns list").toEqual([]);
  });

  // A walk page's facts and stops are what a crawler indexes; for a beta visitor they stay until the walk screen itself is ready.
  test("boot keeps the server-rendered walk on screen, with no Nearby list over it, until the live walk is ready", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await watchPanel(page, ".walk-static");
    let release = () => {};
    const released = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/walks(-trails)?\.json/, async (route) => { await released; await route.continue().catch(() => {}); });
    await page.goto("/walks/abridge-country-walk/");
    await expect(page.locator("#inspectorBody .walk-static-facts li").first()).toBeVisible();
    await page.waitForFunction(() => routerBooting === false);
    await expect(page.locator("#inspectorBody .walk-static-facts li").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-list.overview-list")).toHaveCount(0);
    release();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Abridge Country Walk");
    const states = await page.evaluate(() => window.__panelStates);
    expect(states.filter((state) => !state.kept && (state.skeleton || state.nearby)), "no skeleton or Nearby list over the walk").toEqual([]);
  });

  // If walks.json cannot be had, the walk's facts and stops are still the page: they stay readable, with Retry beside them.
  test("a failed walks.json leaves the server-rendered walk readable with a retry, not the walks list", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route(/data\/walks(-trails)?\.json/, (route) => route.fulfill({ status: 500, body: "nope" }));
    await page.goto("/walks/abridge-country-walk/");
    await page.waitForFunction(() => routerBooting === false && walksRegistry.settled);
    await expect(page.locator("#inspectorBody .walk-static-facts li").first()).toBeVisible();
    await expect(page.locator("#inspectorBody .walk-static-notice [data-walks-retry]")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/walks/abridge-country-walk/");
  });

  test("Retry after a failed walks.json, with walks now served, opens the walk screen", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
    let serving = false;
    await page.route(/data\/walks(-trails)?\.json/, (route) => (serving ? route.continue() : route.fulfill({ status: 500, body: "nope" })));
    await page.goto("/walks/abridge-country-walk/");
    await page.waitForFunction(() => routerBooting === false && walksRegistry.settled);
    const retry = page.locator("#inspectorBody .walk-static-notice [data-walks-retry]");
    await expect(retry).toBeVisible();
    serving = true;
    await retry.click();
    await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
    await expect(page.locator("#inspectorTitle")).toHaveText("Abridge Country Walk");
    await expect(page.locator("#inspectorBody .walk-static-notice [data-walks-retry]")).toHaveCount(0);
  });

  // Phone: the card shortens the sheet (css/map-ui.css); the first reveal must not animate that as a jump.
  test("the sheet does not animate its height when boot first reveals the consent card", async ({ page, isMobile }) => {
    test.skip(!isMobile, "the sheet only shrinks for the card on a phone");
    await mockCowApi(page);
    await page.addInitScript(() => {
      localStorage.removeItem("forest-finds-onboarding-v1");
      localStorage.removeItem("ff-track-v1");
      localStorage.removeItem("ff-cookie-consent");
      window.__sheetHeights = [];
      const record = () => {
        const sheet = document.getElementById("inspector");
        const banner = document.getElementById("consentBanner");
        if (sheet && banner && !banner.hidden) window.__sheetHeights.push(Math.round(sheet.getBoundingClientRect().height));
      };
      const tick = () => { record(); if (window.__sheetHeights.length < 12) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await page.goto("/nearby");
    await expect(page.locator("#consentBanner")).toBeVisible();
    await page.waitForFunction(() => window.__sheetHeights.length >= 12);
    const heights = await page.evaluate(() => window.__sheetHeights);
    expect(Math.max(...heights) - Math.min(...heights), `sheet heights while the card was up: ${heights}`).toBeLessThanOrEqual(1);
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
  // exception. Inject one: the first URL query parse called directly
  // from boot() throws, once (keyed on the caller so other early callers cannot trigger it).
  async function failBootOnce(page) {
    await page.addInitScript(() => {
      // Record the moment the boot catch writes its error into the panel, so tests assert the
      // contract when it happens rather than whatever screen a slow runner shows later.
      // Observe the whole document from the start: boot can fail before DOMContentLoaded.
      new MutationObserver(() => {
        const body = document.getElementById("inspectorBody");
        if (body && (body.textContent || "").includes("Could not fully load map data")) window.__bootErrorShown = true;
      }).observe(document, { childList: true, subtree: true, characterData: true });
      const RealParams = window.URLSearchParams;
      let thrown = false;
      window.URLSearchParams = function (...args) {
        const caller = (new Error().stack || "").split("\n")[2] || "";
        if (!thrown && /\bat boot \(/.test(caller)) { thrown = true; window.__injectedBootFailure = true; throw new Error("injected boot failure"); }
        return new RealParams(...args);
      };
      window.URLSearchParams.prototype = RealParams.prototype;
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
    expect(await page.evaluate(() => window.__bootErrorShown === true)).toBe(false);
  });

  test("a failed boot on /find/<slug>/ keeps the server-rendered place content", async ({ page }) => {
    await skipOnboarding(page);
    await failBootOnce(page);
    await page.goto(FIND_PATH);
    await bootFailureHandled(page);
    await expect(page.locator("#inspectorTitle")).toHaveText(EXAMPLE.name);
    expect(await page.evaluate(() => window.__bootErrorShown === true)).toBe(false);
  });

  test("snapshot: place landing page, map data failed", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.clock.setFixedTime(new Date("2026-01-15T12:00:00Z"));
    await failBootOnce(page);
    await page.goto(FIND_PATH);
    await bootFailureHandled(page);
    await expect(page.locator("#inspectorTitle")).toHaveText(EXAMPLE.name);
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("place-landing-map-data-failed.png", { fullPage: false, animations: "disabled" });
  });

  test("a failed boot with no server-rendered content shows the error in the panel, and later data does not replace it", async ({ page }) => {
    await skipOnboarding(page);
    // The walker (cow) data arrives after boot has failed; its arrival asks Nearby to render. The routed
    // screen never opened, so that render must not overwrite the error. Wait for the response itself.
    await mockCowApi(page);
    const cowsServed = page.waitForResponse((r) => r.url().includes("/api/cows"));
    await failBootOnce(page);
    await page.goto("/settings");
    await bootFailureHandled(page);
    await page.waitForFunction(() => window.__bootErrorShown === true);
    await cowsServed;
    // The arrival handler runs after the response; let its own work finish before looking.
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody")).toContainText("Could not fully load map data");
    await expect(page.locator("#inspectorBody .nearest-item")).toHaveCount(0);
  });

  test("after a failed boot a tap on the map leaves the error and shows Nearby", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await failBootOnce(page);
    await page.goto("/settings");
    await bootFailureHandled(page);
    await page.waitForFunction(() => window.__bootErrorShown === true);
    // A location fix (boot died before asking for one): the tap then moves the browse anchor.
    await page.evaluate(() => {
      const latitude = 51.6465, longitude = 0.0558;
      state.userLocation = { latitude, longitude, accuracy: 10, point: projectLonLat(longitude, latitude) };
    });
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorBody")).toContainText("Could not fully load map data");
    const box = await page.locator("#mapCanvas").boundingBox();
    // On a phone the sheet covers the lower part of the canvas, so the tap goes on open map above it.
    const sheet = await page.locator("#inspector").boundingBox();
    const tapY = sheet.width >= box.width * 0.9 ? Math.min(box.y + box.height * 0.4, sheet.y - 30) : box.y + box.height * 0.4;
    await page.mouse.click(box.x + box.width / 2, tapY);
    await expect(page.locator("#inspectorBody")).not.toContainText("Could not fully load map data");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  });

  test("after a failed boot the Nearby button still takes the reader to Nearby", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await failBootOnce(page);
    await page.goto("/settings");
    await bootFailureHandled(page);
    await page.waitForFunction(() => window.__bootErrorShown === true);
    await page.locator("#nearbyToggle").click();
    await expect(page.locator("#inspectorBody")).not.toContainText("Could not fully load map data");
    await expect(page.locator("#inspectorTitle")).toHaveText("Epping Forest Finds");
  });
});
