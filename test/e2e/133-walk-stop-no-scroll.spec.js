/**
 * A walk stop on a phone opens at the sheet's usual height, the route to the stop and the reader visible on the map above it.
 * Pulled up, everything the walker needs is on screen: the sheet does not scroll.
 * spec/spec-data-rendering.md "Walks as quests".
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

// iPhone sizes with their safe-area insets (status bar, home indicator).
const PHONES = [
  { width: 375, height: 667, top: 20, bottom: 0 },
  { width: 390, height: 844, top: 47, bottom: 34 },
  { width: 430, height: 932, top: 59, bottom: 34 },
];
// What cannot fit with the map still showing: a small phone, the longest fact, and a tree with its register facts.
const tooMuch = (phone, state) => phone.width < 390 || state.checkpoint || state.name === "long-fact" || state.name === "tree-stop";
const STATES = [
  { name: "not-reached", walk: "save-the-forest", stop: 0 },
  { name: "in-range", walk: "save-the-forest", stop: 0, stand: true },
  { name: "reward", walk: "save-the-forest", stop: 0, stand: true, checkIn: true },
  { name: "last-stop", walk: "save-the-forest", stop: 2, stand: true },
  { name: "long-fact", walk: "haunted-forest", stop: 1, stand: true },
  { name: "long-fact-reached", walk: "boudica-and-the-hillforts", stop: 1, stand: true, checkIn: true },
  { name: "tree-stop", walk: "veteran-tree-walk", stop: 5, stand: true },
  { name: "long-name", walk: "wanstead-flats-at-war", stop: 1, stand: true },
  { name: "tree-checkpoint", walk: "save-the-forest", checkpoint: true },
];

async function openState(page, phone, state) {
  await page.setViewportSize({ width: phone.width, height: phone.height });
  // The insets reach the page as the native shell injects them (css/base.css --safe-top, --safe-bottom).
  await page.addInitScript(({ top, bottom }) => document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.style.setProperty("--safe-area-inset-top", `${top}px`);
    document.documentElement.style.setProperty("--safe-area-inset-bottom", `${bottom}px`);
  }), phone);
  await skipOnboarding(page);
  await mockCowApi(page);
  // The location and cookie questions are already answered: the sheet keeps its resting height under that card.
  await page.addInitScript(() => { localStorage.setItem("ff-location-v1", "declined"); localStorage.setItem("ff-track-v1", "0"); localStorage.setItem("ff-motion-v1", "declined"); });
  await gotoAndWaitForMap(page, `/walks/${state.walk}`);
  await page.waitForFunction(() => loadedTowns() && loadedWalks() && walkScreen());
  await waitForUiToSettle(page);
  if (state.checkpoint) await page.locator(".walk-stops-section [data-walk-checkpoint]").first().click();
  else await page.evaluate((index) => walkSelectStop(index), state.stop);
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  if (state.stand) {
    const at = await page.evaluate(() => { const s = walkScreen(); const stop = loadedWalkById(s.walkId).stops[s.stopIndex]; return { latitude: stop.lat, longitude: stop.lon }; });
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ ...at, accuracy: 5 });
    await page.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition((p) => { applyLocationFix(p); resolve(); }, resolve, { maximumAge: 0 })));
    await expect(page.getByRole("button", { name: /I'm here/ })).toBeVisible();
  }
  if (state.checkIn) {
    await page.getByRole("button", { name: /I'm here/ }).click();
    await expect(page.locator(".walk-stop-panel [data-walk-next]")).toBeVisible();
  }
  await waitForUiToSettle(page);
}

const measure = (page) => page.evaluate(() => {
  const scroller = document.querySelector("#inspector .inspector-scroll");
  const sheet = document.getElementById("inspector").getBoundingClientRect();
  const panel = document.querySelector(".walk-stop-panel");
  const fact = panel.querySelector(".walk-fact");
  return {
    overflow: scroller.scrollHeight - scroller.clientHeight,
    scroll: scroller.scrollHeight, client: scroller.clientHeight,
    factOverflow: fact ? fact.scrollHeight - fact.clientHeight : 0,
    sheet: Math.round(sheet.height), sheetTop: Math.round(sheet.top),
  };
});

test.describe("walk stop panel fits the phone", () => {
  for (const phone of PHONES) {
    for (const state of STATES) {
      test(`the walk stop panel does not scroll: ${state.name} at ${phone.width}x${phone.height}`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
        await openState(page, phone, state);
        if (state.stand && !state.checkIn) {
          await expect(page.getByRole("button", { name: /I'm here/ }), "the check-in is there without pulling the sheet up").toBeInViewport({ ratio: 1 });
        }
        if (state.checkIn) {
          await expect(page.locator(".walk-stop-panel [data-walk-next]"), "the reward and the next stop show without pulling the sheet up").toBeInViewport({ ratio: 1 });
          await expect(page.locator(".walk-stop-panel .walk-stop-check").first()).toBeInViewport({ ratio: 1 });
        }
        await page.locator("#inspectorDragHandle").press("End");
        await waitForUiToSettle(page);
        if (tooMuch(phone, state)) {
          // More than the screen holds beside the map: the sheet scrolls, and its last line can still be reached (nothing is clipped).
          // Scrolled and measured in one step on each try: the panel is redrawn as the register and checks land.
          await expect.poll(() => page.evaluate(() => {
            const panel = document.querySelector("#inspector .walk-stop-panel");
            const scroller = panel.closest(".inspector-scroll");
            scroller.scrollTop = 1e6;
            return panel.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
          })).toBeLessThanOrEqual(0.5);
        } else {
          await expect.poll(async () => (await measure(page)).overflow, { message: "the sheet's content fits" }).toBeLessThanOrEqual(0);
        }
        expect((await measure(page)).factOverflow, "the whole fact shows").toBeLessThanOrEqual(1);
      });
    }
  }
});

// The route from the reader to the stop, the reader and the stop, against the map left above the sheet.
const routeAboveSheet = (page) => page.evaluate(() => {
  const box = els.canvas.getBoundingClientRect();
  const sheetTop = els.inspector.getBoundingClientRect().top;
  const ratio = pixelRatio();
  const target = selectedCompassTarget();
  const points = [state.userLocation.point, target.point, ...selectedRoutePoints(target)].map((point) => {
    const at = worldToScreen(point);
    return { x: box.left + at.x / ratio, y: box.top + at.y / ratio };
  });
  return {
    hidden: points.filter((p) => p.x < 0 || p.x > window.innerWidth || p.y < 0 || p.y > sheetTop).length,
    // The share of the screen the map has above the sheet.
    map: sheetTop / window.innerHeight,
  };
});

// A walker a few streets from the first stop, so there is a route to draw.
async function openStopFromNearby(page, phone) {
  await page.setViewportSize({ width: phone.width, height: phone.height });
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: 51.652, longitude: 0.062, accuracy: 5 });
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => { localStorage.setItem("ff-track-v1", "0"); localStorage.setItem("ff-motion-v1", "declined"); });
  await gotoAndWaitForMap(page, "/walks/save-the-forest");
  await page.waitForFunction(() => loadedTowns() && loadedWalks() && walkScreen() && hasRealLocation());
  await waitForUiToSettle(page);
  await page.evaluate(() => walkSelectStop(0));
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  await page.waitForFunction(() => state.routingGraphReady && !state.viewportAnimationTo);
  await waitForUiToSettle(page);
}

test.describe("walk stop map", () => {
  for (const phone of PHONES) {
    test(`a stop opens with the route to it and you visible above the sheet at ${phone.width}x${phone.height}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
      await openStopFromNearby(page, phone);
      await expect.poll(async () => (await routeAboveSheet(page)).hidden, { message: "route, stop and you are all above the sheet" }).toBe(0);
      expect((await routeAboveSheet(page)).map, "the map has a good share of the screen").toBeGreaterThan(0.29);
    });
  }

  test("snapshot: walk stop with its route above the sheet", async ({ page }) => {
    // Out of season: the Christmas robin appears on the map from 24 December to 5 January.
    await page.clock.setFixedTime(new Date("2026-06-01T12:00:00Z"));
    await openStopFromNearby(page, { width: page.viewportSize().width, height: page.viewportSize().height });
    await expect(page).toHaveScreenshot("walk-stop-route.png");
  });
});

test.describe("walk stop panel layout", () => {
  for (const phone of [{ width: 360, height: 740, top: 47, bottom: 34 }, { width: 390, height: 844, top: 47, bottom: 34 }]) {
    test(`with three places the heading stays whole and the places share one row at ${phone.width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
      await openState(page, phone, { walk: "boudica-and-the-hillforts", stop: 1 });
      const m = await page.evaluate(() => {
        const places = document.querySelector(".walk-stop-panel .walk-places");
        const heading = places.querySelector("h3");
        const items = [...places.querySelectorAll(".walk-place-item")].map((el) => el.getBoundingClientRect());
        const range = document.createRange();
        range.selectNodeContents(heading);
        return { lines: range.getClientRects().length, count: items.length, tops: new Set(items.map((r) => Math.round(r.top))).size, right: Math.max(...items.map((r) => r.right)), edge: places.getBoundingClientRect().right };
      });
      expect(m.count).toBe(3);
      expect(m.lines, "the heading is one line, not a stack of letters").toBe(1);
      expect(m.tops, "no place wraps onto a second row").toBe(1);
      expect(m.right).toBeLessThanOrEqual(m.edge + 0.5);
    });

    test(`the title's focus outline is clear of the line under it, and no source name breaks, at ${phone.width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
      await openState(page, phone, { walk: "save-the-forest", stop: 0, stand: true });
      const gap = await page.evaluate(() => {
        const bottom = document.querySelector(".walk-stop-title").getBoundingClientRect().bottom;
        return Math.min(...[".walk-stop-sub", ".walk-stop-heading .walk-chip"].map((q) => document.querySelector(q).getBoundingClientRect().top - bottom));
      });
      expect(gap).toBeGreaterThanOrEqual(3.5);
      const wrapped = await page.locator(".walk-stop-panel .sources-row-title").evaluateAll((titles) => titles.filter((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length > 1;
      }).length);
      expect(wrapped, "source domains on one line each").toBe(0);
    });
  }

  test("the stop's number badge is 48px on a 360px phone", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
    await openState(page, { width: 360, height: 740, top: 47, bottom: 34 }, { walk: "save-the-forest", stop: 0 });
    const badge = page.locator(".walk-stop-head .walk-stop-badge");
    await expect(badge).toBeVisible();
    expect(await badge.evaluate((el) => [el.offsetWidth, el.offsetHeight])).toEqual([48, 48]);
  });
});
