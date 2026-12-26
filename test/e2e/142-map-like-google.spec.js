// @ts-check
const { test, expect } = require("@playwright/test");
const { useSourcePlaces, openNearby, waitForFrames, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

// The map behaves as people expect from Google Maps: twist to rotate, pinch to zoom everywhere, a north button,
// the pointer button back to you and your compass heading, and nothing moving the map back by itself.
test.beforeEach(async ({ page }) => { await useSourcePlaces(page); });
const HERE = { latitude: 51.665, longitude: 0.045, accuracy: 10 };
test.use({ geolocation: HERE, permissions: ["geolocation"] });

// Two fingers about the middle of the upper map: spread (px) and angle (degrees clockwise) over a few moves.
const fingers = (page, { from = 120, to = 120, turn = 0 } = {}) => page.evaluate(([a, b, deg]) => {
  const canvas = els.canvas;
  const box = canvas.getBoundingClientRect();
  const mid = { x: box.left + box.width / 2, y: box.top + box.height * 0.3 };
  const send = (type, id, spread, angle) => {
    const side = id === 1 ? -0.5 : 0.5;
    const rad = angle * Math.PI / 180;
    canvas.dispatchEvent(new PointerEvent(type, { pointerId: 7000 + id, pointerType: "touch", isPrimary: id === 1, bubbles: true,
      clientX: mid.x + side * spread * Math.cos(rad), clientY: mid.y + side * spread * Math.sin(rad) }));
  };
  for (const id of [1, 2]) send("pointerdown", id, a, 0);
  for (let i = 1; i <= 8; i++) for (const id of [1, 2]) send("pointermove", id, a + (b - a) * i / 8, deg * i / 8);
  for (const id of [1, 2]) send("pointerup", id, b, deg);
}, [from, to, turn]);

// The compass bearing at the top of the screen, read from where two points of ground are drawn.
const bearingUp = (page) => page.evaluate(() => {
  const here = state.userLocation.point;
  const at = worldToScreenFlat(here);
  const north = worldToScreenFlat({ x: here.x, y: here.y - 100 });
  const onScreen = Math.atan2(north.x - at.x, at.y - north.y) * 180 / Math.PI;
  return Math.round((360 - onScreen) % 360) % 360;
});
const pointer = (page) => page.locator("#recentreMapButton");
const north = (page) => page.getByRole("button", { name: "Face north" });
const userOnScreen = (page) => page.evaluate(() => worldToScreen(state.userLocation.point));

test("a two-finger twist rotates the map and turns compass heading off until the pointer button", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await fingers(page, { turn: 52 });
  await waitForFrames(page, 4);
  // Twisting clockwise by 52 degrees, less the slop, carries the bearing at the top anticlockwise.
  await expect.poll(() => bearingUp(page)).toBe(50);
  await page.evaluate(() => { state.compassHeading = 200; state.compassHeadingTarget = 200; requestDraw(); });
  await waitForFrames(page, 6);
  expect(await bearingUp(page)).toBe(50);
  await pointer(page).click();
  await expect.poll(() => bearingUp(page)).toBe(200);
  await expect(pointer(page)).toBeHidden();
});

test("a twist rotates the map with no compass, and a plain pinch never does", async ({ page }) => {
  await openNearby(page);
  await fingers(page, { from: 100, to: 160, turn: 8 });
  await waitForFrames(page, 4);
  expect(await bearingUp(page)).toBe(0);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await pointer(page).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
});

const camera = (page) => page.evaluate(() => ({ ...state.viewport }));
const settled = async (page) => {
  await page.waitForFunction(() => !state.viewportAnimationTo && !state.headingUpEntryAnim, null, { timeout: 15000 });
  await waitForUiToSettle(page);
};

test("on a walk, \"Back to the walk\" undoes a twist and frames the route again", async ({ page }) => {
  await openNearby(page);
  await page.getByRole("link", { name: "Walks", exact: true }).first().click();
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
  await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
  await settled(page);
  const framed = await camera(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.getByRole("button", { name: "Back to the walk" }).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await settled(page);
  await expect(page.getByRole("button", { name: "Back to the walk" })).toBeHidden();
  const back = await camera(page);
  expect(back.scale / framed.scale).toBeCloseTo(1, 1);
  expect(Math.hypot(back.tx - framed.tx, back.ty - framed.ty)).toBeLessThan(8);
  expect(await page.evaluate(() => state.userHeading)).toBeNull();
});

test("on a town, the way back pill undoes a twist", async ({ page }) => {
  await openNearby(page);
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await expect(page.locator("#inspectorTitle")).toContainText(/loughton/i);
  await settled(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.getByRole("button", { name: "Back to Loughton" }).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(page.getByRole("button", { name: "Back to Loughton" })).toBeHidden();
  expect(await page.evaluate(() => state.userHeading)).toBeNull();
});

test("a map turned on Nearby still offers the way back once a town is opened", async ({ page }) => {
  await openNearby(page);
  await fingers(page, { turn: -102 });
  await expect.poll(() => bearingUp(page)).toBe(90);
  await page.evaluate(() => navigateInApp("/places/loughton/"));
  await page.getByRole("button", { name: "Back to Loughton" }).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(page.getByRole("button", { name: "Back to Loughton" })).toBeHidden();
});

test("on a selected place, the pointer button turns compass heading back on", async ({ page }) => {
  await openNearby(page, { headingUp: true });
  await page.locator(".nearest-item").first().click();
  await page.waitForFunction(() => selectedCompassTarget() && state.routingGraphReady);
  await settled(page);
  // Following the route, nothing floats over it; turning the map brings the buttons.
  await expect(north(page)).toBeHidden();
  await fingers(page, { turn: 52 });
  await expect(north(page)).toBeVisible();
  await expect(pointer(page)).toBeVisible();
  await pointer(page).click();
  await expect.poll(() => page.evaluate(() => state.userHeading)).toBeNull();
  await expect.poll(() => bearingUp(page)).toBe(90);
});

test("a right-drag rotates the map", { tag: "@desktop" }, async ({ page, isMobile }) => {
  test.skip(isMobile, "mouse gesture");
  const box = await openNearby(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(box.x + box.width / 2 - 180, box.y + box.height / 3, { steps: 6 });
  await page.mouse.up({ button: "right" });
  await expect.poll(() => bearingUp(page)).toBe(90);
});

test("the north button faces north, keeps the place, and leaves compass heading off until the pointer button", async ({ page }) => {
  await openNearby(page);
  await expect(north(page)).toBeHidden();
  await page.evaluate(() => {
    state.compassHeading = 90; state.compassHeadingTarget = 90; state.compassLastEventAt = performance.now();
    alignHeadingUpNavigationViewport({ force: true });
  });
  await expect(north(page)).toBeVisible();
  const before = await userOnScreen(page);
  await north(page).click();
  await expect.poll(() => bearingUp(page)).toBe(0);
  await expect(north(page)).toBeHidden();
  const after = await userOnScreen(page);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(6);
  await page.evaluate(() => { showCompassCalibrationPrompt(); });
  await expect(page.locator("#compassCalibrationBanner")).toBeHidden();
  await pointer(page).click();
  await expect.poll(() => bearingUp(page)).toBe(90);
});

test("a pinch on Nearby zooms the map and leaves the walking distance alone", async ({ page }) => {
  await openNearby(page);
  const before = await page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes }));
  await fingers(page, { from: 100, to: 200 });
  await waitForFrames(page, 4);
  const after = await page.evaluate(() => ({ scale: state.viewport.scale, minutes: state.walkingDistanceMinutes }));
  expect(after.scale).toBeGreaterThan(before.scale * 1.5);
  expect(after.minutes).toBe(before.minutes);
});

test("a nudged map stays where it was left however far the walker goes", async ({ page, context }) => {
  await page.clock.install();
  await openNearby(page, { headingUp: true });
  await fingers(page, { from: 100, to: 130 });
  await expect(pointer(page)).toBeVisible();
  await page.clock.runFor(15000);
  for (const step of [1, 2, 3]) {
    const y = await page.evaluate(() => state.userLocation.point.y);
    await context.setGeolocation({ ...HERE, latitude: HERE.latitude + 0.0006 * step });
    await expect.poll(async () => { await page.clock.runFor(1000); return page.evaluate(() => state.userLocation.point.y); }).not.toBe(y);
  }
  await page.clock.runFor(3000);
  await expect(pointer(page)).toBeVisible();
});

test("snapshot: nearby map rotated by hand, with the north and pointer buttons", { tag: "@desktop" }, async ({ page }) => {
  await openNearby(page);
  await page.evaluate(() => { beginFreePan(); setUserHeading(60); schedulePanSettle(); });
  await expect(north(page)).toBeVisible();
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
  await expect(page).toHaveScreenshot("nearby-rotated-by-hand.png");
});
