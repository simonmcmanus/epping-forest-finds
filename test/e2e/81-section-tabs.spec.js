/**
 * The one tab strip on every place, town and walk page: Places | Nearby | Walks, scrolling away with the list.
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

  const record = (page) => page.evaluate(() => {
    const rec = { ghosts: 0, targets: [] };
    window.__tabRec = rec;
    const describe = (el) => ({
      strip: !!el.closest(".town-tabs") || el.classList.contains("town-tabs"),
      header: !!el.closest(".inspector-title-section"),
      screen: el.classList.contains("inspector-screen"),
      content: !!el.closest("[data-tab-slide-layer]") || !!(el.closest("#inspectorBody") && (document.querySelector("#inspectorBody .town-tabs").compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)),
    });
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args) { rec.targets.push(describe(this)); return original.apply(this, args); };
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && (n.classList.contains("inspector-screen-ghost") || n.querySelector(".inspector-screen-ghost"))) rec.ghosts += 1;
    }).observe(document.querySelector(".inspector-scroll") || document.body, { childList: true, subtree: true });
  });

  const FOREST = { "/places/": "Places", "/nearby": "Nearby", "/walks": "Walks" };
  for (const [from, fromLabel] of Object.entries(FOREST)) {
    for (const [, toLabel] of Object.entries(FOREST).filter(([, label]) => label !== fromLabel)) {
      test(`tapping ${toLabel} on the forest ${fromLabel} page slides only the content: no ghost screen, header and strip stay still`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await open(page, from);
        await record(page);
        await strip(page).getByRole("link", { name: toLabel }).click();
        await expect(strip(page).locator("[aria-current='page']")).toHaveText(toLabel);
        await expect.poll(() => page.evaluate(() => document.querySelector("#inspectorBody [data-tab-slide-layer]") === null && document.getAnimations().every((a) => a.playState !== "running")), "the content slide has settled").toBe(true);
        const rec = await page.evaluate(() => window.__tabRec);
        expect(rec.ghosts, "no whole-screen ghost ever appears").toBe(0);
        expect(rec.targets.filter((t) => t.strip), "the strip is never animated").toHaveLength(0);
        expect(rec.targets.filter((t) => t.header), "the header is never animated").toHaveLength(0);
        expect(rec.targets.filter((t) => t.screen), "the screen itself never slides").toHaveLength(0);
        expect(rec.targets.filter((t) => t.content).length, "the content under the strip slides").toBeGreaterThan(0);
      });
    }
  }

  test("going from a town's Nearby page to the forest Places page is a change of place, so the whole screen still slides", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, "/places/loughton/nearby/");
    await record(page);
    await page.evaluate(() => { history.pushState({}, "", "/places/"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await expect(strip(page).locator("[aria-current='page']")).toHaveText("Places");
    await expect.poll(() => page.evaluate(() => window.__tabRec.ghosts), "a change of place keeps the whole-screen ghost").toBeGreaterThan(0);
  });

  for (const reduced of [false, true]) {
    test(`the selected-state bar ${reduced ? "does not move under reduced motion" : "slides between tab positions"} on a tab change`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
      await setup(page, "/nearby");
      await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby");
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

  for (const reduced of [false, true]) {
    test(`the walking-radius pill in the panel header ${reduced ? "changes instantly under reduced motion" : "fades after the tabs animate"} between Nearby and Walks`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
      await page.route("**/api/community/overlay", (route) => route.abort("failed"));
      await setup(page, "/nearby");
      const pill = page.locator("#inspectorHeaderAction [data-action='toggle-radius']");
      const host = page.locator("#inspectorHeaderAction");
      await expect(pill).toBeVisible();
      const fading = () => host.evaluate((el) => el.getAnimations().length > 0);
      // Every opacity animation the header action host is given, recorded from before the first click.
      await page.evaluate(() => {
        window.__pillAnims = [];
        const original = Element.prototype.animate;
        Element.prototype.animate = function (keyframes, options) {
          if (this.id === "inspectorHeaderAction") window.__pillAnims.push({ keyframes: JSON.parse(JSON.stringify(keyframes)), delay: options && options.delay || 0, duration: options && options.duration || 0 });
          return original.call(this, keyframes, options);
        };
      });
      const recorded = () => page.evaluate(() => window.__pillAnims);
      await strip(page).getByRole("link", { name: "Walks" }).click();
      await expect(strip(page).locator("[aria-current='page']")).toHaveText("Walks");
      if (reduced) {
        await expect(host).toBeHidden({ timeout: 100 });
        expect(await fading()).toBe(false);
        expect(await recorded(), "no fade under reduced motion").toHaveLength(0);
      } else {
        await expect.poll(async () => (await recorded()).some((a) => a.keyframes.at(-1).opacity === 0), "the pill fades out").toBe(true);
      }
      await expect(host).toBeHidden();
      await expect(host).toBeEmpty();
      await page.evaluate(() => { window.__pillAnims.length = 0; });
      await strip(page).getByRole("link", { name: "Nearby" }).click();
      await expect(strip(page).locator("[aria-current='page']")).toHaveText("Nearby");
      if (reduced) {
        expect(await fading(), "no fade under reduced motion").toBe(false);
        expect(await recorded()).toHaveLength(0);
      } else {
        await expect.poll(async () => (await recorded()).find((a) => a.keyframes.at(-1).opacity === 1)?.delay ?? -1, "the pill fades in after the content slide").toBeGreaterThanOrEqual(280);
      }
      await expect(pill).toBeVisible();
      await expect.poll(fading).toBe(false);
      await expect(host).toHaveCSS("opacity", "1");
    });
  }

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
