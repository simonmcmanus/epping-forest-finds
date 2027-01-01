// @ts-check
// Resizing the sheet on a walk refits the whole route into the map left above it. spec/spec-data-rendering.md "Walks as quests".
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 393, height: 851 }, permissions: ["geolocation"], geolocation: { latitude: 51.63, longitude: 0.09 } });

async function settled(page) {
  await page.waitForFunction(() => !state.viewportAnimationTo, null, { timeout: 15000 });
  await waitForUiToSettle(page);
}

/** How much of the walk's drawn route, in height, fills the map above the sheet, and whether any of it is hidden. */
function routeInView(page) {
  return page.evaluate(() => {
    const walk = loadedWalkById(state.selected.walkId);
    const ys = walkRoutePoints(walk).map(([lon, lat]) => worldToScreen(projectLonLat(lon, lat)));
    const ratio = pixelRatio();
    const box = els.canvas.getBoundingClientRect();
    const sheetTop = els.inspector.getBoundingClientRect().top;
    const points = ys.map((p) => ({ x: box.left + p.x / ratio, y: box.top + p.y / ratio }));
    return {
      hidden: points.filter((p) => p.x < 0 || p.x > window.innerWidth || p.y < 0 || p.y > sheetTop).length,
      scale: state.viewport.scale,
    };
  });
}

async function openWalk(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/nearby");
  await page.locator("#exploreToggle").click();
  await page.locator("#inspectorBody .town-tabs").getByRole("link", { name: "Walks", exact: true }).first().click();
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
  await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
  await settled(page);
}

async function dragSheet(page, dy) {
  const handle = await page.locator("#inspectorDragHandle").boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 6 });
  await page.mouse.up();
}

for (const [how, resize] of /** @type {const} */ ([
  ["dragged", (page) => dragSheet(page, -190)],
  ["resized from the keyboard", async (page) => {
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("End");
  }],
])) {
  test(`on a walk the route refits into the map left when the sheet is ${how}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
    await openWalk(page);
    const before = await routeInView(page);
    expect(before.hidden, "the whole route is above the sheet to begin with").toBe(0);

    await resize(page);
    await settled(page);

    await expect.poll(async () => (await routeInView(page)).hidden).toBe(0);
    expect((await routeInView(page)).scale, "the walk is zoomed out to the smaller map").toBeLessThan(before.scale * 0.9);
  });
}

/**
 * How far, at worst, the zoom strays from a plain ease over the camera move that `act` starts. The move is timed by the
 * clock, so a slow runner draws only a frame or two of it: the clock is stopped and stepped one frame at a time.
 * `page.clock.install()` comes before the page loads.
 */
async function worstEaseGap(page, act) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  // On every frame of a plain ease the zoom is exactly where the easing puts it; the journey's arc pulls it back from there.
  await page.evaluate(() => {
    const gaps = /** @type {any} */ (window).easeGaps = [];
    const sample = () => {
      const from = state.viewportAnimationFrom;
      const to = state.viewportAnimationTo;
      if (from && to) gaps.push(Math.abs(1 - state.viewport.scale / zoomAlongTween(from.scale, to.scale, _viewportTweenEased)));
      requestAnimationFrame(sample);
    };
    sample();
  });
  await act();
  const landed = () => page.evaluate(() => /** @type {any} */ (window).easeGaps.length > 0 && !state.viewportAnimationTo);
  while (!(await landed())) await page.clock.runFor(16);
  await page.clock.resume();
  await settled(page);
  const gaps = await page.evaluate(() => /** @type {any} */ (window).easeGaps);
  expect(gaps.length, "the camera eased there over many frames").toBeGreaterThan(5);
  return Math.max(...gaps);
}

test("growing the sheet on a walk zooms and slides as one plain ease, not the pull-back of a journey", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
  await page.clock.install();
  await openWalk(page);
  await page.locator("#inspectorDragHandle").focus();
  await page.keyboard.press("End");
  await settled(page);

  expect(await worstEaseGap(page, () => page.keyboard.press("Home"))).toBeLessThan(0.01);
});

test("resizing the window on a walk refits the route as one plain ease, not the pull-back of a journey", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "a phone-sized walk screen");
  await page.clock.install();
  await openWalk(page);
  const before = await routeInView(page);

  expect(await worstEaseGap(page, () => page.setViewportSize({ width: 393, height: 600 }))).toBeLessThan(0.01);

  expect((await routeInView(page)).scale, "the walk is zoomed out to the smaller window").toBeLessThan(before.scale * 0.9);
});

test("after the reader pans the walk map, dragging the sheet leaves the map where they put it", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
  await openWalk(page);
  const viewport = () => page.evaluate(() => ({ ...state.viewport }));
  const framed = await viewport();
  const sheet = await page.locator("#inspector").boundingBox();
  await page.mouse.move(200, sheet.y - 150);
  await page.mouse.down();
  await page.mouse.move(140, sheet.y - 90, { steps: 6 });
  await page.mouse.up();
  await settled(page);
  const panned = await viewport();
  expect(panned.tx, "the drag moved the map").not.toBe(framed.tx);

  await dragSheet(page, -190);
  await settled(page);

  expect((await page.locator("#inspector").boundingBox()).height, "the sheet grew").toBeGreaterThan(sheet.height + 100);
  expect(await viewport()).toEqual(panned);
});
