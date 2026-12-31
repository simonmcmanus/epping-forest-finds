/**
 * The one tab strip on every place, town and walk page: Nearby | Places | Walks on the forest and About | Nearby | Walks on a town, scrolling away with the list.
 * spec/spec-data-rendering.md "Place page tabs".
 */

const { test, expect } = require("@playwright/test");
const { setup, skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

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
  { name: "the forest Places page", path: "/places/", current: "Places", hrefs: ["/places/", "/walks"] },
  { name: "a town's About page", path: "/places/loughton/", current: "About", hrefs: ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/"] },
  { name: "a town's Nearby page", path: "/places/loughton/nearby/", current: "Nearby", hrefs: ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/"] },
  { name: "a town's Walks page", path: "/places/loughton/walks/", current: "Walks", hrefs: ["/places/loughton/", "/places/loughton/nearby/", "/places/loughton/walks/"] },
  { name: "the forest Walks page", path: "/walks", current: "Walks", hrefs: ["/places/", "/walks"] },
];

test.describe("the shared Nearby, Places and Walks tabs", () => {
  // One app start: each page after the first is reached inside the running app.
  test("each forest and town page shows its tabs in order, with the current one marked", async ({ page }) => {
    await open(page, PAGES[0].path);
    for (const [index, one] of PAGES.entries()) {
      await test.step(`${one.name} shows its tabs in order (Nearby, Places, Walks on the forest; About, Nearby, Walks on a town), with the current one marked`, async () => {
        if (index > 0) {
          await page.evaluate((next) => navigateInApp(next), one.path);
          await page.waitForFunction((next) => location.pathname === next, one.path);
          await waitForUiToSettle(page);
        }
        await expect(strip(page).getByRole("link")).toHaveText(one.path === "/places/" || one.path === "/walks" ? ["Places", "Walks"] : ["About", "Nearby", "Walks"]);
        await expect(strip(page).locator("[aria-current='page']")).toHaveText(one.current);
        await expect(strip(page).locator(".is-on")).toHaveText(one.current);
        expect(await strip(page).getByRole("link").evaluateAll((links) => links.map((a) => a.getAttribute("href")))).toEqual(one.hrefs);
        await expect(page.locator("#inspectorBody .town-tabs")).toHaveCount(1);
      });
    }
  });

  test("the About tab on a town goes to the town's own page; on the forest page it goes to /places/", async ({ page }) => {
    await open(page, "/places/loughton/nearby/");
    await strip(page).getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/places\/loughton\/$/);
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("About");
    await expect(page.locator("#inspectorBody .town-about")).toBeVisible();
  });

  // These assert slides, so they run with motion on (the suite default is reduced motion).
  test.describe("with motion on", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    const record = (page) => page.evaluate(() => {
      const rec = { ghosts: 0, targets: [] };
      window.__tabRec = rec;
      const describe = (el) => ({
        strip: !!el.closest(".town-tabs") || el.classList.contains("town-tabs"),
        header: !!el.closest(".inspector-title-section"),
        screen: el.classList.contains("inspector-screen"),
        content: !!el.closest("[data-tab-slide-layer]") || !!(el.closest("#inspectorBody") && ((document.querySelector("#inspectorBody .town-tabs")?.compareDocumentPosition(el) || 0) & Node.DOCUMENT_POSITION_FOLLOWING)),
      });
      const original = Element.prototype.animate;
      // The selected bar slides along the strip as the tab's ::before; that is the strip's own marker, not the strip or its content moving.
      Element.prototype.animate = function (...args) { if (!(args[1] && args[1].pseudoElement && this.classList.contains("town-tab"))) rec.targets.push(describe(this)); return original.apply(this, args); };
      new MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && (n.classList.contains("inspector-screen-ghost") || n.querySelector(".inspector-screen-ghost"))) rec.ghosts += 1;
      }).observe(document.querySelector(".inspector-scroll") || document.body, { childList: true, subtree: true });
    });

    const FOREST = { "/places/": "Places", "/nearby": "Nearby", "/walks": "Walks" };
    // Each tap starts on the page the last one landed on, so one app start covers all six moves.
    test("tapping between the forest tabs slides only the content, whichever two tabs: no ghost screen, header and strip stay still", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "/places/");
      let fromLabel = "Places";
      for (const toLabel of ["Walks", "Places", "Walks", "Places"]) {
        await test.step(`tapping ${toLabel} on the forest ${fromLabel} page slides only the content: no ghost screen, header and strip stay still`, async () => {
          await waitForUiToSettle(page);
          await expect(strip(page).locator("[aria-current='page']")).toHaveText(fromLabel);
          await record(page);
          await strip(page).getByRole("link", { name: toLabel }).click();
          await expect(strip(page).locator("[aria-current='page']")).toHaveText(toLabel);
          await expect.poll(() => page.evaluate(() => document.querySelector("#inspectorBody [data-tab-slide-layer]") === null && !document.getAnimations().some((a) => a.playState === "running" && a.effect.getComputedTiming().iterations !== Infinity && !a.animationName?.startsWith("walk-"))), "the content slide has settled").toBe(true);
          const rec = await page.evaluate(() => window.__tabRec);
          expect(rec.ghosts, "no whole-screen ghost ever appears").toBe(0);
          expect(rec.targets.filter((t) => t.strip), "the strip is never animated").toHaveLength(0);
          expect(rec.targets.filter((t) => t.header), "the header is never animated").toHaveLength(0);
          expect(rec.targets.filter((t) => t.screen), "the screen itself never slides").toHaveLength(0);
          expect(rec.targets.filter((t) => t.content).length, "the content under the strip slides").toBeGreaterThan(0);
        });
        fromLabel = toLabel;
      }
    });

    test("leaving a town for the forest pages is a change of place, so the whole screen still slides", async ({ page }) => {
      // Back from a directly opened town lands on Explore, whose Places/Walks strip differs from the town's.
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, "/places/loughton/nearby/");
      await record(page);
      await page.locator("#inspectorBack").click();
      await expect(page).toHaveURL(/\/places\/$/);
      await expect(strip(page).getByRole("link")).toHaveText(["Places", "Walks"]);
      await expect(page.locator("#exploreToggle")).toHaveAttribute("aria-current", "page");
      await expect.poll(() => page.evaluate(() => window.__tabRec.ghosts), "a change of place keeps the whole-screen ghost").toBeGreaterThan(0);
    });
  });

  for (const reduced of [false, true]) {
    test(`the selected-state bar ${reduced ? "does not move under reduced motion" : "slides between tab positions"} on a tab change`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
      await setup(page, "/places/");
      await expect(strip(page).locator("[aria-current='page']")).toHaveText("Places");
      await page.evaluate(() => {
        window.__barAnims = [];
        const original = Element.prototype.animate;
        Element.prototype.animate = function (keyframes, options) {
          if (options && options.pseudoElement === "::before") window.__barAnims.push(JSON.parse(JSON.stringify(keyframes)));
          return original.call(this, keyframes, options);
        };
      });
      expect(await page.evaluate(() => window.__barAnims), "no bar slide before any tab change").toHaveLength(0);
      await strip(page).getByRole("link", { name: "Walks" }).click();
      await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
      if (reduced) {
        expect(await page.evaluate(() => window.__barAnims)).toHaveLength(0);
      } else {
        await expect.poll(() => page.evaluate(() => window.__barAnims.length)).toBe(1);
        const [frames] = await page.evaluate(() => window.__barAnims);
        expect(frames[0].left, "starts from the old tab's position").not.toBe(frames[1].left);
      }
    });
  }

  test("Nearby carries no walking-radius chip, in the header or the body, on Nearby or Walks", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 10 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby");
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
    await expect(page.locator("#inspectorHeaderAction")).toBeHidden();
    await page.locator("#exploreToggle").click();
    await strip(page).getByRole("link", { name: "Walks" }).click();
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
    await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
    await page.locator("#nearbyToggle").click();
    await expect(strip(page)).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await expect(page.locator("[data-action='toggle-radius']")).toHaveCount(0);
  });

  test("the tab bar scrolls off with the list and the filter rail stays pinned below the grab area", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/nearby/");
    await test.step("the bar is not pinned: it scrolls off the top with the list", async () => {
      const gap = () => page.evaluate(() => document.querySelector("#inspectorBody .town-tab").getBoundingClientRect().bottom - document.querySelector(".inspector-scroll").getBoundingClientRect().top);
      expect(await gap(), "the bar is in view at rest").toBeGreaterThan(0);
      await page.evaluate(() => { const s = document.querySelector(".inspector-scroll"); s.scrollTop = s.scrollHeight; });
      await expect.poll(gap, "the bar has scrolled away").toBeLessThan(0);
    });
    await test.step("the filter rail stays pinned under the grab area once the bar has scrolled away", async () => {
      await page.evaluate(() => { const s = document.querySelector(".inspector-scroll"); s.scrollTop = s.scrollHeight; });
      await expect.poll(() => page.evaluate(() => document.querySelector("#inspectorBody .filter-rail").getBoundingClientRect().top - document.querySelector(".inspector-scroll").getBoundingClientRect().top)).toBeLessThan(40);
    });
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
