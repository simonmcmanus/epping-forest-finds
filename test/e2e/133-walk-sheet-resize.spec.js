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

for (const [how, resize] of /** @type {const} */ ([
  ["dragged", async (page) => {
    const handle = await page.locator("#inspectorDragHandle").boundingBox();
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 190, { steps: 6 });
    await page.mouse.up();
  }],
  ["resized from the keyboard", async (page) => {
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("End");
  }],
])) {
  test(`on a walk the route refits into the map left when the sheet is ${how}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile", "the bottom sheet is a phone layout");
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.getByRole("link", { name: "Walks", exact: true }).first().click();
    await page.waitForFunction(() => loadedWalks());
    await waitForUiToSettle(page);
    await page.locator(".walk-card[data-walk-id='save-the-forest']").first().click();
    await expect(page.locator("#inspectorTitle")).toContainText(/save the forest/i);
    await settled(page);
    const before = await routeInView(page);
    expect(before.hidden, "the whole route is above the sheet to begin with").toBe(0);

    await resize(page);
    await settled(page);

    await expect.poll(async () => (await routeInView(page)).hidden).toBe(0);
    expect((await routeInView(page)).scale, "the walk is zoomed out to the smaller map").toBeLessThan(before.scale * 0.9);
  });
}
