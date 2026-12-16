/**
 * The phone bottom sheet rests at one height on every screen and state, so moving between the top-level
 * screens never animates its height. A dragged height holds until a screen change, not an in-screen change.
 * spec/spec-data-rendering.md "Town sheet and Walks" (sheet height), css/map-ui.css.
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test.use({ viewport: { width: 390, height: 844 } });

async function boot(page, path) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await gotoAndWaitForMap(page, path);
  await waitForUiToSettle(page);
}

const sheetHeight = (page) => page.locator("#inspector").evaluate((el) => Math.round(el.getBoundingClientRect().height));
const settledSheetHeight = async (page) => {
  await waitForUiToSettle(page);
  return sheetHeight(page);
};
const cardUp = (page, up) => page.evaluate((hidden) => { const c = document.getElementById("consentBanner"); if (c) c.hidden = hidden; }, !up);

test.describe("one resting sheet height", () => {
  test("Nearby, Search, Settings, Community, choosing a town and the first-run card all share one sheet height", async ({ page }) => {
    await boot(page, "/nearby");
    await cardUp(page, false);
    const withCard = await settledSheetHeight(page);
    await cardUp(page, true);
    const nearby = await settledSheetHeight(page);
    expect(withCard, "the first-run card does not change the sheet").toBe(nearby);
    expect(nearby / 844, "about half the screen").toBeGreaterThan(0.45);
    expect(nearby / 844).toBeLessThan(0.55);
    for (const id of ["searchToggle", "settingsToggle", "reportToggle", "nearbyToggle"]) {
      await page.locator(`#${id}`).click();
      await waitForUiToSettle(page);
      expect(await settledSheetHeight(page), id).toBe(nearby);
    }
    await page.evaluate(() => navigateInApp("/places/"));
    await waitForUiToSettle(page);
    await page.evaluate(() => { if (!state.townChoosing) openTownPicker(); });
    await page.waitForFunction(() => state.townChoosing === true);
    expect(await settledSheetHeight(page), "choosing a town").toBe(nearby);
    await cardUp(page, false);
    expect(await settledSheetHeight(page), "choosing a town under the card").toBe(nearby);
    await cardUp(page, true);
    await waitForUiToSettle(page);
    const frame = await page.evaluate(() => {
      const dpr = pixelRatio();
      const open = bestVisibleCanvasRect({ assumeInspectorOpen: true });
      const ys = allTownsFitPoints().map((point) => worldToScreen(point).y / dpr);
      return { minY: Math.min(...ys), maxY: Math.max(...ys), openTop: open.y / dpr, openBottom: (open.y + open.height) / dpr };
    });
    const sheetTop = (await page.locator("#inspector").boundingBox()).y;
    expect(frame.minY, "the towns sit inside the open map").toBeGreaterThanOrEqual(frame.openTop - 1);
    expect(frame.maxY, "the towns sit above the sheet").toBeLessThanOrEqual(Math.min(frame.openBottom, sheetTop) + 1);
  });

  test("a dragged sheet height returns to the default on a screen change and survives an in-screen change", async ({ page }) => {
    await boot(page, "/nearby");
    const rest = await settledSheetHeight(page);
    await page.locator("#inspectorDragHandle").focus();
    await page.keyboard.press("End");
    await expect(page.locator("#inspectorDragHandle")).toHaveAttribute("aria-valuenow", "85");
    const dragged = await settledSheetHeight(page);
    expect(dragged).toBeGreaterThan(rest + 80);
    await page.locator("#inspectorBody").evaluate((el) => { el.scrollTop = 40; });
    await waitForUiToSettle(page);
    expect(await settledSheetHeight(page), "scrolling keeps the dragged height").toBe(dragged);
    await page.locator("#settingsToggle").click();
    await waitForUiToSettle(page);
    expect(await settledSheetHeight(page), "a screen change returns to the default").toBe(rest);
  });
});
