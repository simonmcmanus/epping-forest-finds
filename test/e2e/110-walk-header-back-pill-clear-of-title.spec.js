/**
 * On a walk stage the "Walks" back pill never overlaps the walk title, is a quiet neutral chip (not the accent blue), and the
 * title is not focused or selected when the stage opens. spec/spec-data-rendering.md "Walks as quests".
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

test("the Walks back pill clears the walk title and the title is not selected on a stage", async ({ page }) => {
  await skipOnboarding(page);
  await mockCowApi(page);
  await gotoAndWaitForMap(page, "/walks/save-the-forest");
  await page.waitForFunction(() => loadedWalks());
  await waitForUiToSettle(page);
  await page.locator("[data-walk-stop='0']").click();
  await expect(page.locator(".walk-stop-panel")).toBeVisible();
  await waitForUiToSettle(page);

  const pill = await page.locator(".panel-header .town-crumb-link").boundingBox();
  const title = await page.locator("#inspectorTitle").boundingBox();
  const overlaps = pill.x < title.x + title.width && pill.x + pill.width > title.x && pill.y < title.y + title.height && pill.y + pill.height > title.y;
  expect(overlaps, "the pill and the title do not overlap").toBe(false);

  const state = await page.evaluate(() => ({
    selected: String(getSelection()),
    titleFocused: document.activeElement === document.getElementById("inspectorTitle") || document.getElementById("inspectorTitle").contains(document.activeElement),
    pillColour: getComputedStyle(document.querySelector(".panel-header .town-crumb-link")).color,
    ink: getComputedStyle(document.documentElement).getPropertyValue("--tile-name-ink").trim(),
  }));
  expect(state.selected, "no text is selected").toBe("");
  expect(state.titleFocused, "the title is not focused").toBe(false);
  expect(state.pillColour, "the pill is not the bright link blue").not.toMatch(/^rgb\(\s*(0|[0-9]{1,2}),\s*\d+,\s*2[0-9]{2}\)/);
});
