/**
 * "The walk draws itself": a faint trail on the loading cards, then each card's route drawing from start to end the first time
 * the card is seen. spec/spec-data-rendering.md "Load animations".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const cards = "#inspectorBody .walk-list:not([aria-hidden]) > li";

// What a reader sees of one card: the CSS animations running on it, whether its route is held back, and its badge and text.
const readCard = (li) => ({
  animations: li.getAnimations({ subtree: true }).map((a) => a.animationName).filter((name) => /^walk-(map|route|text|icon-pop)/.test(name || "")).sort(),
  routeHeldBack: Boolean(li.querySelector(".walk-map-route[mask]")),
  badge: Number(getComputedStyle(li.querySelector(".walk-card-icon")).opacity),
  text: Number(getComputedStyle(li.querySelector(".walk-card-foot")).opacity),
});
const look = (card) => card.evaluate(readCard);
const COMPLETE = { animations: [], routeHeldBack: false, badge: 1, text: 1 };

async function openWalks(page, path = "/walks") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => loadedWalks() && loadedTowns());
  await expect(page.locator(cards).first()).toBeVisible();
}

// The loader gives up on walks.json and towns.json after a real 4s (fetchWalks / fetchTowns, js/loader.js), and a slow machine
// can spend that booting and settling while a test holds one of them: the loading cards are then gone before they are measured.
// The give-up is not what these tests cover, so its timer is stretched past the test's own timeout.
const holdBootReadsOpen = (page) => page.addInitScript(() => {
  const real = window.setTimeout;
  window.setTimeout = (fn, ms, ...rest) => real.call(window, fn, ms === 4000 ? 60000 : ms, ...rest);
});

async function holdWalks(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await holdBootReadsOpen(page);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/data/walks.json", async (route) => { await gate; await route.continue(); });
  return release;
}

const trailAnimations = (page) => page.locator(".walks-skeleton .walk-skel-trail path").first()
  .evaluate((path) => path.getAnimations().map((a) => ({ name: a.animationName, repeats: a.effect.getTiming().iterations, state: a.playState })));

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("a trail draws itself on the loading cards, then the walk cards land in the same place", async ({ page }) => {
    const release = await holdWalks(page);
    await page.goto("/places/loughton/walks/");
    const map = page.locator(".walks-skeleton .walk-skel-map").first();
    await expect(map.locator(".walk-skel-trail path")).toBeVisible();
    expect(await trailAnimations(page)).toEqual([{ name: "walk-skel-draw", repeats: Infinity, state: "running" }]);
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    await expect(page.locator(".walks-skeleton")).toContainText("Finding walks");
    await waitForUiToSettle(page);
    const before = await map.boundingBox();
    release();
    await expect(page.locator(cards).first()).toBeVisible();
    await expect(page.locator(".walk-skel-trail")).toHaveCount(0);
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("a card's route draws from its start, then the badge and text arrive, and it ends complete", async ({ page }) => {
    await page.addInitScript(() => {
      // Every draw seen on a route, from inside the page, so nothing depends on catching it between two round trips.
      window.__drawn = [];
      document.addEventListener("animationstart", (event) => { if (event.animationName === "walk-route-draw") window.__drawn.push(parseFloat(event.target.getAnimations()[0].effect.getKeyframes()[0].strokeDashoffset)); }, true);
    });
    await openWalks(page);
    const first = page.locator(cards).first();
    await expect.poll(() => page.evaluate(() => window.__drawn.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__drawn[0]), "starts with none of the route drawn").toBeGreaterThanOrEqual(1);
    await expect.poll(() => look(first)).toEqual(COMPLETE);
  });

  test("a card below the fold waits, and plays when it is first scrolled into view", async ({ page }) => {
    await openWalks(page);
    const last = page.locator(cards).last();
    await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
    expect(await look(last)).toEqual({ animations: [], routeHeldBack: true, badge: 0, text: 0 });
    await page.evaluate(() => {
      window.__lastPlayed = [];
      document.querySelector("#inspectorBody").addEventListener("animationstart", (event) => {
        const li = event.target.closest("li");
        if (li && li === [...li.parentElement.children].at(-1)) window.__lastPlayed.push(event.animationName);
      }, true);
    });
    await last.scrollIntoViewIfNeeded();
    await expect.poll(() => page.evaluate(() => window.__lastPlayed)).toContain("walk-route-draw");
    await expect.poll(() => look(last)).toEqual(COMPLETE);
  });

  test("a card already seen never replays after a redraw or a tab change", async ({ page }) => {
    await openWalks(page, "/places/loughton/walks/");
    const first = page.locator(cards).first();
    await expect.poll(() => look(first)).toEqual(COMPLETE);
    // A redraw from scratch, as a refresh does.
    await page.evaluate(() => { document.querySelector("#inspectorBody").replaceChildren(); selectOverview(); });
    await expect(first).toBeVisible();
    expect(await look(first)).toEqual(COMPLETE);
    const tabs = page.locator("#inspectorBody .town-tabs");
    await tabs.getByRole("link", { name: "Nearby" }).click();
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    await tabs.getByRole("link", { name: "Walks" }).click();
    await expect(first).toBeVisible();
    expect(await look(first)).toEqual(COMPLETE);
  });

  test("a tab switch part-way through the entrance leaves the card complete, sliding out and on return", async ({ page }) => {
    await openWalks(page, "/places/loughton/walks/");
    await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
    // A fresh, slowed entrance, so the tab is certainly pressed while it is still playing.
    await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
    await page.evaluate(() => { walkEntrances.clear(); document.querySelector("#inspectorBody").replaceChildren(); selectOverview(); });
    await expect.poll(() => look(page.locator(cards).first()).then((l) => l.animations.length)).toBeGreaterThan(0);
    // Pressed and read inside the page: the slide is over before a slow runner could look from outside.
    await page.evaluate(`window.__readCard = ${readCard}`);
    const seen = await page.evaluate(() => new Promise((resolve) => {
      const body = document.querySelector("#inspectorBody");
      const card = body.querySelector(".walk-list:not([aria-hidden]) > li");
      const enteringAtClick = card.classList.contains("is-entering") && window.__readCard(card).animations.length > 0;
      new MutationObserver((records, observer) => {
        const outgoing = body.querySelector("[data-tab-slide-layer] .walk-list > li");
        if (!outgoing) return;
        observer.disconnect();
        resolve({ enteringAtClick, outgoing: window.__readCard(outgoing) });
      }).observe(body, { childList: true, subtree: true });
      body.querySelector('.town-tabs [data-town-tab="nearby"]').click();
    }));
    expect(seen).toEqual({ enteringAtClick: true, outgoing: COMPLETE });
    const tabs = page.locator("#inspectorBody .town-tabs");
    await expect(page.locator("#inspectorBody .nearby-walks")).toHaveCount(0);
    await tabs.getByRole("link", { name: "Walks" }).click();
    expect(await look(page.locator(`#inspectorBody > .nearby-walks ${".walk-list > li"}`).first())).toEqual(COMPLETE);
  });

  test("minimising the panel part-way through the entrance does not play it again", async ({ page }) => {
    await openWalks(page, "/places/loughton/walks/");
    await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
    await page.evaluate(() => { walkEntrances.clear(); document.querySelector("#inspectorBody").replaceChildren(); selectOverview(); });
    const first = page.locator(cards).first();
    await expect.poll(() => look(first).then((l) => l.animations.length)).toBeGreaterThan(0);
    await page.evaluate(() => setInspectorMinimized(true));
    await page.evaluate(() => setInspectorMinimized(false));
    expect(await look(first)).toEqual(COMPLETE);
  });

  test("on /walks a card already seen does not play again when the town headings arrive late", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    // The first read fails, so the plain list shows; the retry is the one that brings the towns, later.
    let reads = 0;
    await page.route("**/data/towns.json", async (route) => {
      reads += 1;
      if (reads === 1) return route.abort();
      await gate;
      return route.continue();
    });
    await page.goto("/walks");
    await expect(page.locator(cards).first()).toBeVisible();
    // Boot first: its data work can hold the page for seconds at a time, which would be spent out of a card's own time below.
    await page.waitForFunction(() => loadedWalks() && state.dataLoaded);
    await waitForUiToSettle(page);
    // The first few cards of the plain list are scrolled to and seen.
    const seen = [];
    for (let i = 0; i < 5; i += 1) {
      const card = page.locator(cards).nth(i);
      // Retried: the list is redrawn as boot data lands.
      await expect(async () => {
        await card.scrollIntoViewIfNeeded({ timeout: 1000 });
        expect(await look(card)).toEqual(COMPLETE);
      }).toPass({ timeout: 8000 });
      seen.push(await card.locator("[data-walk-id]").first().getAttribute("data-walk-id"));
    }
    release();
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await waitForUiToSettle(page);
    // No listing of a walk already seen, under any town, is held back or playing again.
    expect(await page.locator(cards).evaluateAll((all, ids) => all
      .filter((li) => ids.includes(li.querySelector("[data-walk-id]").dataset.walkId))
      .filter((li) => li.querySelector(".walk-map-route[mask]") || getComputedStyle(li.querySelector(".walk-card-foot")).opacity !== "1").length, seen)).toBe(0);
  });

  test("on /walks a redraw part-way through the entrance carries on only the listing that was playing", async ({ page }) => {
    await openWalks(page);
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await waitForUiToSettle(page);
    await page.addStyleTag({ content: ":root { --motion-slow: 2000ms !important; }" });
    // All inside the page, so the redraw certainly lands while the entrance is still playing.
    const result = await page.evaluate(() => new Promise((resolve) => {
      const body = document.querySelector("#inspectorBody");
      const listings = (key) => [...body.querySelectorAll(`li[data-walk-enter="${CSS.escape(key)}"]`)];
      const redraw = () => { body.replaceChildren(); selectOverview(); };
      const keys = [...body.querySelectorAll("li[data-walk-enter]")].map((li) => li.dataset.walkEnter);
      const key = keys.find((k) => listings(k).length > 1);
      const observer = new MutationObserver(() => {
        const playing = listings(key).findIndex((li) => li.classList.contains("is-entering"));
        if (playing < 0) return;
        observer.disconnect();
        redraw();
        // The list was just scrolled, so the redraw may wait for the scroll to rest.
        const read = () => {
          if (!listings(key).length) return requestAnimationFrame(read);
          return resolve({
            playing,
            listed: listings(key).length,
            carriedOn: listings(key).flatMap((li, i) => (li.matches(".is-entering, .is-waiting") ? [i] : [])),
          });
        };
        requestAnimationFrame(read);
      });
      observer.observe(body, { subtree: true, attributes: true, attributeFilter: ["class"] });
      walkEntrances.clear();
      redraw();
      listings(key).at(-1).scrollIntoView({ block: "center" });
    }));
    expect(result.listed).toBeGreaterThan(1);
    expect(result.carriedOn).toEqual([result.playing]);
  });

  test("on /walks the first map does not move when the cards land", async ({ page }) => {
    const release = await holdWalks(page);
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedTowns === "function" && loadedTowns());
    const map = page.locator(".walks-skeleton .walk-skel-map").first();
    await expect(map).toBeVisible();
    await waitForUiToSettle(page);
    const before = await map.boundingBox();
    release();
    await expect(page.locator(cards).first()).toBeVisible();
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("on /walks the loading cards stay until the towns land, so the first map does not move", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await holdBootReadsOpen(page);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/towns.json", async (route) => { await gate; await route.continue(); });
    await page.goto("/walks");
    await page.waitForFunction(() => typeof loadedWalks === "function" && loadedWalks() && state.dataLoaded);
    await waitForUiToSettle(page);
    const map = page.locator(".walks-skeleton .walk-skel-map").first();
    await expect(map).toBeVisible();
    await expect(page.locator(cards)).toHaveCount(0);
    const before = await map.boundingBox();
    release();
    await expect(page.locator("#inspectorBody .walks-town-group").first()).toBeVisible();
    await waitForUiToSettle(page);
    const after = await page.locator(`${cards} .walk-card-map`).first().boundingBox();
    for (const side of ["x", "y", "width", "height"]) expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
  });

  test("on /walks the walks still appear when towns.json cannot be read", async ({ page }) => {
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.route("**/data/towns.json", (route) => route.abort());
    await page.goto("/walks");
    await expect(page.locator(cards).first()).toBeVisible();
    await expect(page.locator("#inspectorBody .walks-skeleton, #inspectorBody .walks-town-group")).toHaveCount(0);
  });

  test.describe("on a short landscape screen", () => {
    test.use({ viewport: { width: 740, height: 340 } });

    test("the first walk card in view is shown, not left blank", async ({ page }) => {
      await openWalks(page, "/places/loughton/walks/");
      const first = page.locator(cards).first();
      await waitForUiToSettle(page);
      // Retried: a late boot redraw can replace the card between finding it and reading it.
      await expect(async () => {
        // As much of the first map as a quarter of the short panel, and less than a quarter of the map where the panel is shorter still.
        await first.locator(".walk-card-map").evaluate((map) => {
          const scroller = map.closest(".inspector-scroll");
          const shown = scroller.getBoundingClientRect().bottom - map.getBoundingClientRect().top;
          scroller.scrollTop += 0.25 * Math.min(scroller.clientHeight, map.getBoundingClientRect().height) + 2 - shown;
        }, null, { timeout: 1000 });
        expect(await look(first)).toEqual(COMPLETE);
      }).toPass({ timeout: 8000 });
    });
  });
});

test("under reduced motion the loading trail is still and every card is complete at once", async ({ page }) => {
  const release = await holdWalks(page);
  await page.goto("/places/loughton/walks/");
  await expect(page.locator(".walks-skeleton .walk-skel-trail path").first()).toBeVisible();
  expect(await trailAnimations(page)).toEqual([]);
  release();
  await expect(page.locator(cards).first()).toBeVisible();
  await expect.poll(() => look(page.locator(cards).first())).toEqual(COMPLETE);
  await expect.poll(() => look(page.locator(cards).last())).toEqual(COMPLETE);
});
