/**
 * The walk sheet keeps a keyboard user's focus when the screen is rebuilt a moment after an action
 * (spec/spec-data-rendering.md "Walks as quests", focus).
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

async function openForestWalk(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/places/loughton/walks/");
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
  await page.locator('#inspectorBody .walk-card[data-walk-id="save-the-forest"]').click();
  await expect(page.locator("#inspectorBody .walk-detail")).toBeVisible();
}

test.describe("walk sheet focus after a late rebuild", () => {
  test("keyboard: a rebuild a few frames after an action leaves focus in the walk sheet", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).focus();
    // The action and the rebuild run in the page, so the rebuild lands a few frames after the action however busy the machine is.
    const where = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      document.activeElement.click();
      for (let i = 0; i < 4; i += 1) await frame();
      const before = document.activeElement;
      renderWalkScreen({ inPlace: true });
      for (let i = 0; i < 2; i += 1) await frame();
      return {
        replaced: !before.isConnected,
        inSheet: document.activeElement !== document.body && Boolean(document.activeElement.closest("#inspector")),
      };
    });
    expect(where.replaced, "the rebuild replaced the control that had focus").toBe(true);
    expect(where.inSheet, "focus is inside the sheet").toBe(true);
  });

  test("keyboard: once the reader leaves the walk, dropped focus is not moved on the next screen", async ({ page }) => {
    await openForestWalk(page);
    await page.getByRole("button", { name: "Start the walk" }).focus();
    const onPage = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      document.activeElement.click();
      history.go(-2);
      while (walkScreen()) await frame();
      for (let i = 0; i < 4; i += 1) await frame();
      document.activeElement.blur();
      els.inspectorBody.append(document.createElement("span"));
      for (let i = 0; i < 2; i += 1) await frame();
      return document.activeElement === document.body;
    });
    expect(onPage, "focus stays where it was left").toBe(true);
  });
});
