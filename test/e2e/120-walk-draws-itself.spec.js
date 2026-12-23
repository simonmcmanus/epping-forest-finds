/**
 * "The walk draws itself": a faint trail on the loading cards, then each card's route drawing from start to end the first time
 * the card is seen. spec/spec-data-rendering.md "Load animations".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

const cards = "#inspectorBody .walk-list:not([aria-hidden]) > li";

// What a reader sees of one card: the CSS animations running on it, whether its route is held back, and its badge and text.
const look = (card) => card.evaluate((li) => ({
  animations: li.getAnimations({ subtree: true }).map((a) => a.animationName).filter((name) => /^walk-(map|route|text|icon-pop)/.test(name || "")).sort(),
  routeHeldBack: Boolean(li.querySelector(".walk-map-route[mask]")),
  badge: Number(getComputedStyle(li.querySelector(".walk-card-icon")).opacity),
  text: Number(getComputedStyle(li.querySelector(".walk-card-foot")).opacity),
}));
const COMPLETE = { animations: [], routeHeldBack: false, badge: 1, text: 1 };

async function openWalks(page, path = "/walks") {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, path);
  await page.waitForFunction(() => loadedWalks() && loadedTowns());
  await expect(page.locator(cards).first()).toBeVisible();
}

async function holdWalks(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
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
