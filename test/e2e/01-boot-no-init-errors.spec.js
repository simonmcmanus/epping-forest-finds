// @ts-check
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi } = require("./helpers");

test.describe("Fresh load", () => {
  test("boots the map without start-up script errors", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await skipOnboarding(page);
    await mockCowApi(page);
    await page.goto("/app.html");
    await page.waitForFunction(() => typeof state !== "undefined" && state.dataLoaded === true && !!state.bounds, null, { timeout: 15000 });
    expect(errors.filter((m) => /before initialization/.test(m))).toEqual([]);
  });
});
