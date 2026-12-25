// @ts-check
// Settings tells an iPhone app reader how to add the "Around you" widget (spec/spec-native.md "iPhone widgets").
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

async function openSettings(page, platform) {
  await skipOnboarding(page);
  await mockCowApi(page);
  if (platform) {
    await page.addInitScript((platform) => {
      window.__FORCE_NATIVE_SHIM__ = { platform, plugins: { ForestWidget: { setState: async () => {} } } };
    }, platform);
  }
  await gotoAndWaitForMap(page, "/settings");
}

const section = (page) => page.locator(".settings-section", { has: page.getByRole("heading", { name: "Widget", exact: true }) });
const row = (page) => section(page).getByText("Add the widget", { exact: true });
const lockSteps = (page) => section(page).getByText(/Customise/);

test.describe("add the widget", () => {
  test("the iPhone app's Settings shows how to add it to the Home Screen and Lock Screen", async ({ page }) => {
    await openSettings(page, "ios");
    await expect(row(page)).toBeVisible();
    await expect(lockSteps(page)).toBeHidden();

    await row(page).click();
    await expect(section(page)).toContainText("Home Screen");
    await expect(section(page)).toContainText("small, medium or large");
    await expect(lockSteps(page)).toBeVisible();

    await row(page).press("Enter");
    await expect(lockSteps(page)).toBeHidden();
  });

  for (const [name, platform] of [["the website", ""], ["the Android app", "android"]]) {
    test(`${name} does not offer it`, async ({ page }) => {
      await openSettings(page, platform);
      await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
      await expect(page.getByText("Add the widget")).toHaveCount(0);
    });
  }

  for (const open of [false, true]) {
    test(`snapshot: add the widget, ${open ? "steps open" : "closed"}`, async ({ page }) => {
      // Tall enough that the whole section is on screen, clear of the tab bar.
      await page.setViewportSize({ width: page.viewportSize().width, height: 1400 });
      await openSettings(page, "ios");
      if (open) await row(page).click();
      await expect(lockSteps(page))[open ? "toBeVisible" : "toBeHidden"]();
      await section(page).scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await expect(section(page)).toHaveScreenshot(`add-widget-${open ? "open" : "closed"}.png`);
    });
  }
});
