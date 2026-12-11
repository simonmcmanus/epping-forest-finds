// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw, waitForUiToSettle } = require("./helpers");

// Fires the event Chromium raises when the app can be installed, with a stubbed prompt.
async function offerInstall(page) {
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    window.__installPrompts = 0;
    event.prompt = () => { window.__installPrompts += 1; return Promise.resolve(); };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(event);
  });
}

test.describe("Install button", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page);
    await expect(page.locator(".inspector-tools")).toBeAttached();
  });

  test("is hidden until the browser offers installation", async ({ page }) => {
    await expect(page.locator("#installButton")).toBeHidden();
    await expect(page.locator(".inspector-tools")).toHaveClass(/tools-empty/);
  });

  test("appears when the browser offers installation, opens its prompt and goes once chosen", async ({ page }) => {
    await offerInstall(page);
    const button = page.locator("#installButton");
    await expect(button).toBeVisible();
    await expect(page.locator(".inspector-tools")).not.toHaveClass(/tools-empty/);
    await button.click();
    await expect.poll(() => page.evaluate(() => window.__installPrompts)).toBe(1);
    await expect(button).toBeHidden();
    await expect(page.locator(".inspector-tools")).toHaveClass(/tools-empty/);
  });

  test("goes away when the app gets installed", async ({ page }) => {
    await offerInstall(page);
    await expect(page.locator("#installButton")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.locator("#installButton")).toBeHidden();
    await expect(page.locator(".inspector-tools")).toHaveClass(/tools-empty/);
  });

  test("keeps keyboard focus on the Nearby heading when Enter on Install hides the button", async ({ page }) => {
    await offerInstall(page);
    const button = page.locator("#installButton");
    await expect(button).toBeVisible();
    await button.focus();
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.__installPrompts)).toBe(1);
    await expect(button).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toBeFocused();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });

  test("keeps keyboard focus on the Nearby heading when the app gets installed while Install is focused", async ({ page }) => {
    await offerInstall(page);
    await page.locator("#installButton").focus();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.locator("#installButton")).toBeHidden();
    await expect(page.locator("#inspectorTitle")).toBeFocused();
  });

  test("the Install button is a comfortable touch target", async ({ page }) => {
    await offerInstall(page);
    const box = await page.locator("#installButton").boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test("snapshot: nearby tools row with the Install button", async ({ page }) => {
    await offerInstall(page);
    await expect(page.locator("#installButton")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-install-button-shown.png", { fullPage: false });
  });

  test("snapshot: nearby tools row without the Install button", async ({ page }) => {
    await expect(page.locator("#installButton")).toBeHidden();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("nearby-install-button-hidden.png", { fullPage: false });
  });
});

test.describe("Install button when already installed", () => {
  test("stays hidden in a standalone window", async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) => (/display-mode:\s*standalone/.test(query)
        ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
        : original(query));
    });
    await setup(page);
    await offerInstall(page);
    await expect(page.locator("#installButton")).toBeHidden();
  });
});
