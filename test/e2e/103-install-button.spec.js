/**
 * The Install button appears only once the browser offers installation (spec/spec.md "Core UX", issue #1064).
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, waitForUiToSettle, settleMapIconsAndDraw } = require("./helpers");

async function openNearby(page) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.goto("/nearby");
  await expect(page.locator("#loadingOverlay")).toBeHidden();
  await waitForUiToSettle(page);
}

// A stand-in for the browser's BeforeInstallPromptEvent: it is cancelable, and prompt() resolves userChoice.
async function offerInstall(page) {
  await page.evaluate(() => {
    window.__installPrompted = 0;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    event.prompt = () => { window.__installPrompted += 1; return Promise.resolve(); };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(event);
  });
}

test("the Install button stays hidden until the browser offers installation", async ({ page }) => {
  await openNearby(page);
  await expect(page.locator("#installButton")).toBeHidden();
});

test("the Install button appears when the browser offers installation, and opens the install prompt when tapped", async ({ page }) => {
  await openNearby(page);
  await offerInstall(page);
  const button = page.locator("#installButton");
  await expect(button).toBeVisible();
  await button.click();
  expect(await page.evaluate(() => window.__installPrompted)).toBe(1);
  // The offer is spent once used, so the button goes away.
  await expect(button).toBeHidden();
});

for (const project of ["mobile", "desktop"]) {
  test(`snapshot: nearby with the Install button offered (${project})`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== project, `${project} run`);
    await openNearby(page);
    await offerInstall(page);
    await expect(page.locator("#installButton")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(`nearby-install-button-${project}.png`);
  });
}
