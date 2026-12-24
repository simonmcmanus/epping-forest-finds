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
    // Animation frames are stamped by the same clock. Left behind it, every camera move under way when the app looks for
    // stuck animations (every 10 s) counts as stuck and is cut short.
    const nextFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => nextFrame((stamp) => callback(stamp + ahead));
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
  const rowBox = await row.boundingBox();
  const at = { x: rowBox.x + rowBox.width / 2, y: rowBox.y + 12 };
  const touch = await context.newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at }] });
  await passSeconds(page, 11);
  await fixAt(page, context, 40, 42);
  expect(await panned(page), "a resting finger holds the map").toBe(true);
  // The list is rebuilt meanwhile and the row under the finger goes, so the end of the touch never reaches the page.
  // The finger slides before it lifts: a tap would open the place.
  await row.evaluate((el) => el.replaceWith(el.cloneNode(true)));
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x - 60, y: at.y }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await passSeconds(page, 11);
  await fixAt(page, context, 80, 82);
  await expect.poll(() => panned(page), "the finger has gone").toBe(false);
  expect(await page.evaluate(() => state.selected), "still on Nearby").toBeNull();
});

test("choosing a place while the map is on its way back to the walker ends on that place", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const box = await openMap(page);
  // Everything that moves the map, its pins or its ring has finished; anything named here is still going. The ring starts
  // to come back a moment after the camera lands, so it is waited for at full strength, not just "not fading". The pins'
  // pause is only read: markerGroupingPaused() would end a stuck one, and hide it from this test.
  const settled = () => expect.poll(() => page.evaluate(() => Object.entries({
    camera: state.viewportAnimationTo != null || state.viewportAnimationFrame != null || state.selectionTransition.viewportPending,
    glide: Boolean(state.locationGlide), heading: state.headingUpEntryAnim != null, pins: _markerPauseSources.size > 0, ring: walkingRingOpacity() !== 1,
  }).filter(([, busy]) => busy).map(([what]) => what)), { timeout: 20000 }).toEqual([]);
  const framing = async () => {
    await settled();
    await waitForFrames(page, 5);
    return page.evaluate(() => {
      const rect = bestVisibleCanvasRect();
      const place = worldToScreen(state.selected.item.point);
      const { x, y } = worldToScreen(state.userLocation.point);
      return {
        at: [state.selected.item.latitude, state.selected.item.longitude], scale: state.viewport.scale, place, you: { x, y }, free: state.freePan, ring: walkingRingOpacity(), mapHeight: rect.height,
        inView: place.x >= rect.x && place.x <= rect.x + rect.width && place.y >= rect.y && place.y <= rect.y + rect.height,
      };
    });
  };
  await nudge(page, box);
  await passSeconds(page, 11);
  await fixAt(page, context, 30);
  // A place whose name is in the list once. Each fix can re-sort the list, so its row is always found by that name.
  const names = await page.locator("#inspectorBody .nearest-item .nearest-name").allTextContents();
  const name = names.find((candidate) => names.filter((other) => other === candidate).length === 1);
  expect(name, `a name that is in the list once: ${names.join(", ")}`).toBeTruthy();
  // The row is tapped on the first frame of the camera's move back, not whenever a later round trip gets there.
  const tap = page.evaluate((wanted) => new Promise((resolve) => {
    const tick = () => {
      // On the ahead view a walk back is the view's own ease, not a camera tween: either is the map on its way.
      const moving = state.viewportAnimationTo != null || Boolean(state.aheadTransition && !state.aheadTransition.anchorOnly);
      if (state.freePan || !moving) return requestAnimationFrame(tick);
      const listed = [...document.querySelectorAll("#inspectorBody .nearest-item .nearest-name")];
      const matches = listed.filter((el) => el.textContent === wanted);
      if (matches.length === 1) matches[0].closest(".nearest-item").click();
      resolve({ tapped: matches.map((el) => el.textContent), listed: listed.map((el) => el.textContent) });
    };
    tick();
  }), name);
  await fixAt(page, context, 32);
  const { tapped, listed } = await tap;
  expect(tapped, `one row to tap for "${name}" in: ${listed.join(", ")}`).toEqual([name]);
  await expect(page.locator("#inspectorTitle")).toContainText(name);
  const seen = await framing();
  expect(seen, "the map is on the chosen place").toMatchObject({ free: false, inView: true });
  await expect(page.getByRole("button", { name: "Recentre map" })).toBeHidden();

  // Back on Nearby the ring and pins are there, and choosing the same place with nothing else moving frames it the same way.
  await page.locator("#nearbyToggle").click();
  await settled();
  // The pins are drawn on a frame after the pause ends, so they are waited for.
  await expect.poll(() => page.evaluate(() => ({ ring: walkingRingOpacity(), pins: _drawnMarkerSpecs.length > 0, free: state.freePan }))).toEqual({ ring: 1, pins: true, free: false });
  const sameName = page.locator(".nearest-name").and(page.getByText(name, { exact: true }));
  await page.locator("#inspectorBody .nearest-item").filter({ has: sameName }).click();
  await expect(page.locator("#inspectorTitle")).toContainText(name);
  const usual = await framing();
  expect(usual.at, "the same place").toEqual(seen.at);
  expect(seen.ring).toBe(usual.ring);
  expect(Math.abs(seen.scale / usual.scale - 1)).toBeLessThan(0.02);
  // Across the screen both are where they usually are. Up and down, the walker's height is held while the compass is live
  // until it would move by more than 12% of the free map's height (spec/spec-data-rendering.md, "The anchor's own screen
  // placement is damped separately from the scale fit"), so the whole picture may sit that much higher or lower.
  const off = (key) => ({ x: seen[key].x - usual[key].x, y: seen[key].y - usual[key].y });
  const [place, walker] = [off("place"), off("you")];
  expect(Math.abs(place.x), "the place, across the screen").toBeLessThan(8);
  expect(Math.abs(walker.x), "the walker, across the screen").toBeLessThan(8);
  expect(Math.abs(walker.y), "the walker's height, within the hold").toBeLessThanOrEqual(0.12 * usual.mapHeight);
  expect(Math.abs(place.y - walker.y), "the place moves up or down with the walker").toBeLessThan(8);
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
