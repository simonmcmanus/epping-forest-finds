// @ts-check
/**
 * Walking with the compass on, a nudge stops the map following. Once the reader has left the screen alone and walked on, the
 * map goes back to them by itself, as if they had tapped Recentre (spec/spec.md, "Camera behavior"). In every other case the
 * map stays where they put it.
 */
const { test, expect } = require("@playwright/test");
const { openNearby, waitForFrames } = require("./helpers");

const START = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: START, permissions: ["geolocation"] });

const north = (metres) => ({ ...START, latitude: START.latitude + metres / 111320 });
const panned = (page) => page.evaluate(() => state.freePan);
const you = (page) => page.evaluate(() => worldToScreen(state.userLocation.point));

test.beforeEach(async ({ page }) => {
  // The page's clock runs as usual and can be moved on: the quiet spell is waited out without waiting.
  await page.addInitScript(() => {
    const now = performance.now.bind(performance);
    let ahead = 0;
    performance.now = () => now() + ahead;
    window.__passTime = (ms) => {
      ahead += ms;
      state.compassLastEventAt = performance.now();
    };
  });
});

const passSeconds = (page, seconds) => page.evaluate((ms) => window.__passTime(ms), seconds * 1000);

/** A live compass that is not turning (or none), with the map settled on the walker. */
async function openMap(page, { compass = true } = {}) {
  const box = await openNearby(page, { headingUp: compass });
  if (compass) {
    await page.evaluate(() => {
      setInterval(() => { state.compassLastEventAt = performance.now(); }, 50);
      alignHeadingUpNavigationViewport({ force: true, animate: false });
    });
  }
  await waitForFrames(page, 5);
  return box;
}

async function nudge(page, box) {
  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.25 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i += 1) await page.mouse.move(from.x - 20 * i, from.y - 12 * i);
  await page.mouse.up();
  expect(await panned(page), "the nudge took the map off the walker").toBe(true);
}

/** Stands `metres` north of the start: each fix is handled by the app before the next. */
async function fixAt(page, context, ...distances) {
  for (const metres of distances) {
    const place = north(metres);
    await context.setGeolocation(place);
    await page.waitForFunction((lat) => Math.abs(state.rawUserLocation.latitude - lat) < 1e-9, place.latitude);
  }
  await waitForFrames(page, 3);
}

test("after a nudge the map goes back to the walker once they have left it alone and walked on", async ({ page, context }) => {
  const box = await openMap(page);
  const anchor = await you(page);
  const button = page.getByRole("button", { name: "Recentre map" });
  await nudge(page, box);
  await fixAt(page, context, 30, 32);
  expect(await panned(page), "walked on, but only just touched").toBe(true);
  await expect(button).toBeVisible();

  await passSeconds(page, 11);
  const away = await page.evaluate(() => ({ ...state.viewport }));
  await fixAt(page, context, 40, 42);
  await expect(button).toBeHidden();
  expect(await panned(page)).toBe(false);
  await expect.poll(async () => {
    const at = await you(page);
    return Math.hypot(at.x - anchor.x, at.y - anchor.y);
  }, { message: "the You dot is back where the map holds it" }).toBeLessThan(6);
  expect(await page.evaluate((from) => state.viewport.tx !== from.tx, away)).toBe(true);
});

test("someone standing still is never pulled away from what they are looking at", async ({ page, context }) => {
  const box = await openMap(page);
  await nudge(page, box);
  for (const wander of [6, -8, 12, -5]) {
    await passSeconds(page, 20);
    await fixAt(page, context, wander);
  }
  expect(await panned(page), "GPS wander is not walking").toBe(true);
  await fixAt(page, context, 40, 3);
  expect(await panned(page), "nor is one stray fix").toBe(true);
});

test("a north-up map stays where it was dragged however far the reader walks", async ({ page, context }) => {
  const box = await openMap(page, { compass: false });
  await nudge(page, box);
  await passSeconds(page, 30);
  await fixAt(page, context, 40, 60, 80);
  expect(await panned(page)).toBe(true);
});

test("a selected place's map stays where it was dragged however far the reader walks", async ({ page, context }) => {
  const box = await openMap(page);
  await page.locator("#inspectorBody .nearest-item").first().click();
  await expect.poll(() => page.evaluate(() => selectedNavigationHeadingUpActive() && state.viewportAnimationTo == null)).toBe(true);
  await nudge(page, box);
  await passSeconds(page, 30);
  await fixAt(page, context, 40, 60, 80);
  expect(await panned(page)).toBe(true);
});

test("a spot being browsed keeps its map: Recentre there does not lead back to the walker", async ({ page, context }) => {
  const box = await openMap(page);
  await page.evaluate(() => setNearbyAnchor(51.667, 0.047, projectLonLat(0.047, 51.667)));
  await expect.poll(() => page.evaluate(() => Boolean(state.nearbyAnchor) && state.viewportAnimationTo == null)).toBe(true);
  await waitForFrames(page, 5);
  await nudge(page, box);
  await passSeconds(page, 30);
  await fixAt(page, context, 40, 60, 80);
  expect(await panned(page)).toBe(true);
});

test("touching the screen again, the list included, starts the wait and the walk over", async ({ page, context }) => {
  const box = await openMap(page);
  await nudge(page, box);
  await passSeconds(page, 8);
  await fixAt(page, context, 40, 42);
  await page.locator("#inspectorBody").dispatchEvent("wheel", { deltaY: 40 });
  await passSeconds(page, 8);
  await fixAt(page, context, 80, 82);
  expect(await panned(page), "16 s after the nudge, 8 s after the touch").toBe(true);
  await page.locator("#inspectorBody").dispatchEvent("wheel", { deltaY: 40 });
  await passSeconds(page, 12);
  await fixAt(page, context, 84, 86);
  expect(await panned(page), "quiet, but hardly moved since the touch").toBe(true);
  await fixAt(page, context, 125, 127);
  expect(await panned(page)).toBe(false);
});

test("a list row replaced under a finger does not leave the screen counted as touched", async ({ page, context }) => {
  const box = await openMap(page);
  await nudge(page, box);
  const row = page.locator("#inspectorBody .nearest-item").first();
  const at = await row.boundingBox();
  const touch = await context.newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x + at.width / 2, y: at.y + 12 }] });
  await passSeconds(page, 11);
  await fixAt(page, context, 40, 42);
  expect(await panned(page), "a resting finger holds the map").toBe(true);
  // The list is rebuilt meanwhile and the row under the finger goes, so the end of the touch never reaches the page.
  await row.evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await passSeconds(page, 11);
  await fixAt(page, context, 80, 82);
  await expect.poll(() => panned(page), "the finger has gone").toBe(false);
});

test("losing the heading, or leaving the app, calls it off for that pan", async ({ page, context }) => {
  const box = await openMap(page);
  await nudge(page, box);
  await page.evaluate(() => {
    dropCompassHeading();
    // The sensor comes back.
    state.compassHeading = 90;
    state.compassHeadingTarget = 90;
  });
  await passSeconds(page, 30);
  await fixAt(page, context, 40, 60);
  expect(await panned(page), "after the heading was lost").toBe(true);

  await page.getByRole("button", { name: "Recentre map" }).click();
  await expect.poll(() => page.evaluate(() => !state.freePan && state.viewportAnimationTo == null)).toBe(true);
  await nudge(page, box);
  await page.evaluate(() => {
    let visibility = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    document.dispatchEvent(new Event("visibilitychange"));
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    state.compassHeading = 90;
    state.compassHeadingTarget = 90;
  });
  await passSeconds(page, 30);
  await fixAt(page, context, 100, 120);
  expect(await panned(page), "after the app was left").toBe(true);
});

test("with reduced motion the map goes back in one step", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const box = await openMap(page);
  await nudge(page, box);
  await passSeconds(page, 11);
  await page.evaluate(() => {
    const move = moveCamera;
    window.__eases = 0;
    window.moveCamera = (...args) => { window.__eases += 1; return move(...args); };
  });
  await fixAt(page, context, 40, 42);
  await expect.poll(() => panned(page)).toBe(false);
  expect(await page.evaluate(() => window.__eases), "no eased camera move").toBe(0);
});
